#!/usr/bin/env node
/**
 * Revisión estática (sin base de datos) de las migraciones de packages/db/migrations.
 *
 * Uso:
 *   node packages/db/scripts/migraciones/revisar-migraciones.mjs            # revisar todo
 *   node packages/db/scripts/migraciones/revisar-migraciones.mjs --sellar <migracion>
 *   node packages/db/scripts/migraciones/revisar-migraciones.mjs --rapido   # sin coherencia con snapshots
 *
 * Comprueba:
 *  A. Reglas sobre el SQL de cada migración: que no elimine ni debilite los objetos que
 *     Prisma no administra (FK profile -> auth.users, CHECK, RLS, políticas, GRANT/REVOKE),
 *     que toda tabla nueva traiga RLS + REVOKE + GRANT + política, que no rompa la
 *     atomicidad (COMMIT, CONCURRENTLY...) y que no toque schemas internos de Supabase.
 *  B. Integridad: cada migración está registrada y SELLADA en schema-snapshots/manifest.json
 *     con su SHA-256. Una migración sellada no se puede modificar (ya pudo aplicarse).
 *  C. Coherencia: el SQL que genera Prisma entre snapshots consecutivos está contenido en
 *     cada migration.sql, y schema.prisma no tiene cambios sin migración.
 *
 * Excepción explícita a una regla de error: una línea en el migration.sql con
 *   -- revisado-manual: R<n> <motivo de al menos 10 caracteres>
 * convierte los errores de esa regla en avisos para esa migración (queda registrado).
 *
 * Es una revisión HEURÍSTICA (expresiones regulares). La comprobación semántica es
 * verificar-pglite.mjs, que aplica las migraciones y consulta el catálogo.
 * Código de salida: 0 sin errores; 1 con errores.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  MIGRATIONS_DIR, SNAPSHOTS_DIR, MANIFEST, SCHEMA, PROTECTED_CONSTRAINTS, API_ROLE,
  listMigrations, readManifest, snapshotPath, sha256, offlineDiff,
} from './lib.mjs';

const APP_TABLES = [
  'profile', 'workspace', 'workspace_member', 'project', 'project_status', 'issue',
  'issue_comment', 'issue_label', 'issue_label_issue', 'activity_log', 'notification',
];
const INTERNAL_SCHEMAS = ['auth', 'storage', 'realtime', 'vault', 'extensions', 'graphql', 'graphql_public',
  'supabase_functions', 'supabase_migrations', 'pgsodium', 'net', 'cron', 'pgbouncer'];

// ---------------------------------------------------------------------------
// Normalización
// ---------------------------------------------------------------------------
function normalize(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/"/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();
}
const withoutDollarBodies = (t) => t.replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/g, ' $$cuerpo$$ ');
const statements = (t) => t.split(';').map((s) => s.trim()).filter(Boolean);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function overrides(sql) {
  const map = new Map();
  for (const m of sql.matchAll(/--\s*revisado-manual:\s*(R\d+)\s+(.{10,})/gi)) map.set(m[1].toUpperCase(), m[2].trim());
  return map;
}

// ---------------------------------------------------------------------------
// A. Reglas sobre el SQL
// ---------------------------------------------------------------------------
/**
 * Migraciones exentas de la exigencia BEGIN/COMMIT de R10 (solo las ya ensayadas):
 * 0001 es atómica porque contiene bloques DO $$...$$ (Prisma la envía completa en una
 * sola consulta); verificado en docs/ENSAYO-MIGRACION-0001.md y auditoria-fallo.mjs.
 */
export const EXENTAS_ATOMICIDAD = new Set(['20261214000000_init']);

/** Devuelve [{ regla, nivel: 'error'|'aviso', mensaje }]. */
export function reviewMigrationSql(sql, opts = {}) {
  const t = normalize(sql);
  const tx = withoutDollarBodies(t);
  const out = [];
  const add = (regla, nivel, mensaje) => out.push({ regla, nivel, mensaje });
  const tables = `(?:public\\.)?(${APP_TABLES.join('|')}|_prisma_migrations)\\b`;

  // R1: constraints protegidas
  for (const c of PROTECTED_CONSTRAINTS) {
    if (new RegExp(`drop constraint (if exists )?${c}\\b`).test(t)) add('R1', 'error', `elimina la constraint protegida ${c}`);
  }
  // R2: desactivar RLS
  if (/disable row level security/.test(t)) add('R2', 'error', 'desactiva RLS (DISABLE ROW LEVEL SECURITY)');
  // R3: políticas eliminadas o modificadas
  if (/\bdrop policy\b/.test(t)) add('R3', 'error', 'elimina una política (DROP POLICY)');
  if (/\balter policy\b/.test(t)) add('R3', 'error', 'modifica una política (ALTER POLICY)');
  // R4: privilegios o políticas para roles de la Data API
  for (const s of statements(t)) {
    if (/^grant\b/.test(s) && /\bto\b[^;]*\b(anon|authenticated|public)\b/.test(s.replace(/^.*?\bto\b/, ' to '))) {
      add('R4', 'error', `concede privilegios a anon/authenticated/public: "${s.slice(0, 120)}"`);
    }
    if (/^create policy\b/.test(s) && /\bto\b[^;]*\b(anon|authenticated|public)\b/.test(s)) {
      add('R4', 'error', `crea una política para anon/authenticated/public: "${s.slice(0, 120)}"`);
    }
    // R5: quitar privilegios al rol de la API
    if (/^revoke\b/.test(s) && new RegExp(`\\bfrom\\b[^;]*\\b${API_ROLE}\\b`).test(s)) {
      add('R5', 'error', `revoca privilegios a ${API_ROLE}: "${s.slice(0, 120)}"`);
    }
  }
  // R6: borrado de tablas protegidas, schema o datos
  for (const m of t.matchAll(new RegExp(`drop table (?:if exists )?${tables}`, 'g'))) {
    add('R6', 'error', `elimina la tabla ${m[1]} (pierde RLS, políticas, GRANT, CHECK y datos)`);
  }
  if (/\bdrop schema\b/.test(t)) add('R6', 'error', 'DROP SCHEMA');
  if (/\btruncate\b/.test(t)) add('R6', 'error', 'TRUNCATE');
  // R7: columnas de las que dependen objetos protegidos
  const protectedColumns = [['workspace_member', 'role'], ['issue', 'priority'], ['profile', 'id']];
  for (const s of statements(t)) {
    for (const [table, col] of protectedColumns) {
      if (!new RegExp(`^alter table (?:only )?(?:if exists )?(?:public\\.)?${table}\\b`).test(s)) continue;
      if (new RegExp(`drop column (if exists )?${col}\\b`).test(s)) add('R7', 'error', `elimina ${table}.${col} (arrastra la constraint protegida)`);
      if (new RegExp(`alter column ${col} (set data )?type\\b`).test(s)) add('R7', 'error', `cambia el tipo de ${table}.${col} (revisar la constraint protegida)`);
    }
    if (/^alter table (?:only )?(?:if exists )?(?:public\.)?(\w+) rename to\b/.test(s)) {
      const m = s.match(/^alter table (?:only )?(?:if exists )?(?:public\.)?(\w+) rename to/);
      if (APP_TABLES.includes(m[1])) add('R7', 'aviso', `renombra la tabla ${m[1]}: actualizar lib.mjs y la documentación de objetos manuales`);
    }
  }
  // R8: tablas nuevas sin seguridad completa
  for (const m of t.matchAll(/create table (?:if not exists )?(?:public\.)?(\w+)/g)) {
    const x = esc(m[1]);
    const needs = [
      [`alter table (?:only )?(?:public\\.)?${x} enable row level security`, 'ENABLE ROW LEVEL SECURITY'],
      [`revoke [^;]* on (?:table )?[^;]*\\b${x}\\b[^;]* from [^;]*\\banon\\b`, 'REVOKE ... FROM anon'],
      [`revoke [^;]* on (?:table )?[^;]*\\b${x}\\b[^;]* from [^;]*\\bauthenticated\\b`, 'REVOKE ... FROM authenticated'],
      [`grant [^;]* on (?:table )?[^;]*\\b${x}\\b[^;]* to [^;]*\\b${API_ROLE}\\b`, `GRANT ... TO ${API_ROLE}`],
      [`create policy [^;]* on (?:public\\.)?${x}\\b[^;]* to [^;]*\\b${API_ROLE}\\b`, `CREATE POLICY ... TO ${API_ROLE}`],
    ];
    const missing = needs.filter(([re]) => !new RegExp(re).test(t)).map(([, label]) => label);
    if (missing.length) add('R8', 'error', `tabla nueva ${m[1]} sin: ${missing.join(', ')}`);
  }
  if (/\bcreate sequence\b|\bserial\b|\bgenerated (always|by default) as identity\b/.test(t)
      && !new RegExp(`grant usage[^;]*sequence[^;]*to[^;]*\\b${API_ROLE}\\b`).test(t)) {
    add('R8', 'aviso', `crea secuencias/identity: ${API_ROLE} necesitará GRANT USAGE sobre ellas`);
  }
  // R9: schemas internos de Supabase (solo se admite REFERENCES auth.users y to_regclass('auth.users'))
  const scrubbed = t
    .replace(/references auth\.users\b/g, ' ')
    .replace(/to_regclass\('auth\.users'\)/g, ' ')
    .replace(/\braise (exception|notice|warning|info) '(?:[^']|'')*'/g, ' '); // textos de mensajes
  for (const s of INTERNAL_SCHEMAS) {
    if (new RegExp(`(^|[^a-z0-9_.])${s}\\.[a-z_]`).test(scrubbed)) add('R9', 'error', `referencia al schema interno de Supabase "${s}"`);
  }
  // R10: atomicidad. Prisma 7 NO aplica una migración como una transacción: sin bloques
  // $$...$$ ejecuta las sentencias de a una y un fallo deja la migración a medias
  // (verificado en auditoria-fallo.mjs). Toda migración nueva debe empezar con BEGIN;
  // y terminar con COMMIT;, sin otro control de transacción en el medio.
  const stmts = statements(tx);
  const isTx = (s) => /^(begin|commit|rollback|end|abort|start transaction|savepoint|release|rollback to)\b/.test(s);
  if (!opts.exentaAtomicidad) {
    if (!/^begin( transaction| work)?$/.test(stmts[0] ?? '')) add('R10', 'error', 'la migración no empieza con BEGIN; (sin transacción explícita Prisma puede aplicarla a medias)');
    if (!/^commit( transaction| work)?$/.test(stmts.at(-1) ?? '')) add('R10', 'error', 'la migración no termina con COMMIT;');
  }
  stmts.forEach((s, i) => {
    const edge = !opts.exentaAtomicidad && (i === 0 || i === stmts.length - 1);
    if (isTx(s) && !edge) add('R10', 'error', `control de transacción intermedio ("${s.slice(0, 40)}"): rompe la atomicidad`);
    if (/^vacuum\b/.test(s)) add('R10', 'error', 'VACUUM no puede ejecutarse dentro de una transacción');
  });
  if (/\bconcurrently\b/.test(tx)) add('R10', 'error', 'CONCURRENTLY no puede ejecutarse dentro de una transacción');
  if (/alter type [^;]* add value/.test(tx)) add('R10', 'aviso', 'ALTER TYPE ... ADD VALUE: el valor nuevo no puede usarse en la misma transacción');
  // R11: roles y privilegios por defecto (se gestionan en scripts de operaciones)
  if (/\b(create|alter|drop) (role|user)\b/.test(tx)) add('R11', 'error', 'gestiona roles: hacerlo en packages/db/scripts/operaciones/');
  if (/\balter default privileges\b/.test(t)) add('R11', 'aviso', 'ALTER DEFAULT PRIVILEGES: revisar a quién afecta');
  if (/\bsecurity definer\b/.test(t)) add('R11', 'aviso', 'función SECURITY DEFINER: se ejecuta con los privilegios del dueño');
  if (/\bforce row level security\b/.test(t)) add('R11', 'aviso', 'FORCE ROW LEVEL SECURITY: afecta al dueño de la tabla');

  // Excepciones explícitas
  const ov = overrides(sql);
  return out.map((f) => (f.nivel === 'error' && ov.has(f.regla)
    ? { ...f, nivel: 'aviso', mensaje: `${f.mensaje} [revisado-manual: ${ov.get(f.regla)}]` }
    : f));
}

// ---------------------------------------------------------------------------
// C. Coherencia con los snapshots
// ---------------------------------------------------------------------------
const normStmts = (sql) => statements(normalize(sql)).filter((s) => !/^create schema if not exists public$/.test(s));

/** Sentencias del diff entre snapshots que NO aparecen en migration.sql. */
export async function missingGeneratedStatements(prevSnapshot, snapshot, migrationSql) {
  const { sql, empty } = await offlineDiff(prevSnapshot, snapshot);
  if (empty) return [];
  const haystack = ` ${normStmts(migrationSql).join(' ; ')} `;
  return normStmts(sql).filter((s) => !haystack.includes(s));
}

// ---------------------------------------------------------------------------
// Programa
// ---------------------------------------------------------------------------
async function main() {
  const args = process.argv.slice(2);
  const sealIdx = args.indexOf('--sellar');
  const toSeal = sealIdx >= 0 ? args[sealIdx + 1] : null;
  const fast = args.includes('--rapido');
  const manifest = readManifest();
  const migrations = listMigrations();
  let errors = 0;
  let warnings = 0;
  const log = (nivel, msg) => {
    if (nivel === 'error') errors++; else if (nivel === 'aviso') warnings++;
    console.log(`  ${nivel === 'error' ? 'ERROR' : nivel === 'aviso' ? 'AVISO' : 'OK   '} ${msg}`);
  };

  console.log(`Revisando ${migrations.length} migración(es) en ${relative(process.cwd(), MIGRATIONS_DIR) || '.'}`);
  let prevSnapshot = null;
  for (const name of migrations) {
    console.log(`\n${name}`);
    const file = join(MIGRATIONS_DIR, name, 'migration.sql');
    const sql = readFileSync(file, 'utf8');

    // A
    const findings = reviewMigrationSql(sql, { exentaAtomicidad: EXENTAS_ATOMICIDAD.has(name) });
    for (const f of findings) log(f.nivel, `${f.regla}: ${f.mensaje}`);
    if (!findings.some((f) => f.nivel === 'error')) log('ok', 'reglas de objetos manuales');

    // B
    const entry = manifest.migraciones.find((m) => m.migracion === name);
    const snap = snapshotPath(name);
    if (!existsSync(snap)) log('error', `falta el snapshot ${relative(process.cwd(), snap)}`);
    if (!entry) {
      log('error', 'no está registrada en manifest.json (crearla con nueva-migracion.mjs)');
    } else if (!entry.sha256_migracion) {
      if (toSeal === name) {
        if (findings.some((f) => f.nivel === 'error')) {
          log('error', 'no se sella: tiene errores de reglas');
        } else {
          entry.sha256_migracion = sha256(file);
          entry.sha256_snapshot = sha256(snap);
          entry.sellada = new Date().toISOString();
          writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
          log('ok', `SELLADA (sha256 ${entry.sha256_migracion.slice(0, 16)}…). Desde ahora es inmutable.`);
        }
      } else {
        log('error', `BORRADOR sin sellar: revisar y ejecutar --sellar ${name}`);
      }
    } else {
      if (sha256(file) !== entry.sha256_migracion) log('error', 'migration.sql CAMBIÓ después de sellada (puede estar aplicada): no editar; crear una migración nueva');
      else log('ok', 'migration.sql coincide con el sello');
      if (existsSync(snap) && sha256(snap) !== entry.sha256_snapshot) log('error', 'el snapshot CAMBIÓ después de sellado');
    }

    // C
    if (!fast && existsSync(snap)) {
      const missing = await missingGeneratedStatements(prevSnapshot, snap, sql);
      if (missing.length) {
        log('error', `${missing.length} sentencia(s) del diff de Prisma (${prevSnapshot ? 'snapshot anterior' : 'vacío'} → snapshot) no están en migration.sql:`);
        for (const s of missing.slice(0, 5)) console.log(`         ${s.slice(0, 140)}`);
      } else {
        log('ok', 'contiene todo el SQL que Prisma genera entre snapshots');
      }
    }
    prevSnapshot = existsSync(snap) ? snap : prevSnapshot;
  }

  for (const entry of manifest.migraciones) {
    if (!migrations.includes(entry.migracion)) log('error', `manifest.json registra ${entry.migracion}, que no existe en migrations/`);
  }

  if (!fast && prevSnapshot) {
    console.log('\nschema.prisma');
    const { empty, sql } = await offlineDiff(prevSnapshot, SCHEMA);
    if (empty) log('ok', 'sin cambios pendientes respecto del último snapshot');
    else {
      log('error', 'schema.prisma tiene cambios SIN migración (ejecutar nueva-migracion.mjs):');
      console.log(sql.split('\n').slice(0, 12).map((l) => `         ${l}`).join('\n'));
    }
  }

  console.log(`\nResultado: ${errors} error(es), ${warnings} aviso(s).`);
  process.exit(errors ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(2); });
}
