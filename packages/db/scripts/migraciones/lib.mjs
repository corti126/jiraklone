/**
 * Utilidades comunes del flujo de migraciones OFFLINE (decisión D6-bis, opción A).
 *
 * Reglas de seguridad de todos los scripts de esta carpeta:
 *  - Nunca usan MIGRATE_DATABASE_URL ni DATABASE_URL del entorno: el CLI de Prisma
 *    se ejecuta SIEMPRE con una URL local (PGlite en 127.0.0.1) o con una URL
 *    inalcanzable (modo offline). assertLocalUrl() bloquea cualquier otro host.
 *  - Las bases PGlite viven en memoria y se destruyen al terminar.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const DB_PKG = resolve(here, '..', '..');
// MIGRACIONES_SANDBOX=<dir> redirige schema, migraciones y snapshots a una copia
// (dir/schema.prisma, dir/migrations, dir/schema-snapshots). Lo usa probar-flujo.mjs
// para ensayar el flujo completo sin tocar los archivos del repositorio.
const SANDBOX = process.env.MIGRACIONES_SANDBOX ? resolve(process.env.MIGRACIONES_SANDBOX) : null;
export const SCHEMA = SANDBOX ? join(SANDBOX, 'schema.prisma') : join(DB_PKG, 'schema.prisma');
export const MIGRATIONS_DIR = SANDBOX ? join(SANDBOX, 'migrations') : join(DB_PKG, 'migrations');
export const SNAPSHOTS_DIR = SANDBOX ? join(SANDBOX, 'schema-snapshots') : join(DB_PKG, 'schema-snapshots');
export const MANIFEST = join(SNAPSHOTS_DIR, 'manifest.json');
export const PRELUDE = join(DB_PKG, 'scripts', 'ensayo-pglite', 'preludio-supabase-simulado.sql');
export const ROLE_SCRIPT = join(DB_PKG, 'scripts', 'operaciones', '01-crear-rol-taskflow-api.sql');

/** URL inalcanzable para comandos offline (puerto 1 de loopback). */
export const OFFLINE_URL = 'postgresql://offline:offline@127.0.0.1:1/offline?connect_timeout=1';

// ---------------------------------------------------------------------------
// Objetos que Prisma NO administra y que cada migración debe conservar.
// Fuente: migración 0001 (Parte 2) y docs/MIGRACIONES-FLUJO-OFFLINE.md §3.
// ---------------------------------------------------------------------------
export const API_ROLE = 'taskflow_api';
export const PUBLIC_ROLES = ['anon', 'authenticated'];
export const API_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
export const POLICY_NAME = 'taskflow_api_all';
export const AUTH_FK = { table: 'profile', name: 'profile_id_auth_users_fkey', column: 'id', target: 'auth.users' };
export const CHECKS = [
  { table: 'workspace_member', name: 'workspace_member_role_check', column: 'role', values: ['OWNER', 'ADMIN', 'MEMBER', 'GUEST'] },
  { table: 'issue', name: 'issue_priority_check', column: 'priority', values: ['low', 'medium', 'high', 'urgent'] },
];
export const PROTECTED_CONSTRAINTS = [AUTH_FK.name, ...CHECKS.map((c) => c.name)];

// ---------------------------------------------------------------------------
// Archivos
// ---------------------------------------------------------------------------
/**
 * SHA-256 del contenido con finales de línea normalizados a LF. El repo tiene
 * core.autocrlf=true y no hay .gitattributes: un checkout puede convertir LF -> CRLF y,
 * sin normalizar, toda migración sellada parecería modificada.
 */
export const sha256 = (path) =>
  createHash('sha256').update(readFileSync(path, 'utf8').replace(/\r\n/g, '\n')).digest('hex');

/** Migraciones en orden (directorios con migration.sql). */
export function listMigrations(dir = MIGRATIONS_DIR) {
  return readdirSync(dir)
    .filter((n) => statSync(join(dir, n)).isDirectory() && existsSync(join(dir, n, 'migration.sql')))
    .sort();
}

export function readManifest() {
  if (!existsSync(MANIFEST)) return { version: 1, migraciones: [] };
  return JSON.parse(readFileSync(MANIFEST, 'utf8'));
}

export const snapshotPath = (migration) => join(SNAPSHOTS_DIR, `${migration}.prisma`);

// ---------------------------------------------------------------------------
// CLI de Prisma
// ---------------------------------------------------------------------------
/**
 * Ejecuta `npx prisma ...` en packages/db. `url` es obligatoria y debe ser local u
 * OFFLINE_URL: se valida para que ningún script pueda apuntar a un host remoto.
 */
export function prisma(args, { url, configPath } = {}) {
  assertLocalUrl(url);
  return new Promise((done) => {
    const env = { ...process.env, MIGRATE_DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1' };
    delete env.DATABASE_URL;
    const all = ['prisma', ...args, ...(configPath ? ['--config', configPath] : [])];
    // Un solo string con argumentos entre comillas (shell necesario para npx en Windows).
    const quoted = all.map((a) => (/^[\w./:=@-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`)).join(' ');
    const child = spawn(`npx ${quoted}`, { cwd: DB_PKG, shell: true, env });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => done({ code, out: out.trim() }));
  });
}

export function assertLocalUrl(url) {
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error(`URL inválida para el CLI de Prisma: ${url}`);
  }
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)) {
    throw new Error(`Bloqueado: los scripts de migraciones solo pueden usar bases locales (host=${host}).`);
  }
}

export const cleanOutput = (out) =>
  out.split('\n').filter((l) => !/^Loaded Prisma config|^Prisma schema loaded|^Datasource|^\s*$/.test(l)).join('\n');

/** Diferencia OFFLINE entre dos archivos de schema (no se conecta a ninguna base). */
export async function offlineDiff(fromSchema, toSchema) {
  const args = ['migrate', 'diff', '--to-schema', toSchema, '--script'];
  if (fromSchema) args.push('--from-schema', fromSchema);
  else args.push('--from-empty');
  const r = await prisma(args, { url: OFFLINE_URL });
  if (r.code !== 0) throw new Error(`prisma migrate diff falló:\n${r.out}`);
  const sql = cleanOutput(r.out);
  return { sql, empty: /This is an empty migration/.test(sql) };
}

// ---------------------------------------------------------------------------
// PGlite (dependencia transitiva de prisma: ver docs)
// ---------------------------------------------------------------------------
export async function freshPglite() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(readFileSync(PRELUDE, 'utf8'));
  await db.exec(readFileSync(ROLE_SCRIPT, 'utf8'));
  return db;
}

export async function serve(db, port, fn) {
  const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');
  const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1' });
  await server.start();
  try {
    return await fn(`postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`);
  } finally {
    await server.stop();
  }
}

/** Contenido de un prisma.config.mjs temporal que apunta a otra carpeta de migraciones. */
export function configFor(migrationsPath, url) {
  assertLocalUrl(url);
  return `export default ${JSON.stringify({ schema: SCHEMA, migrations: { path: migrationsPath }, datasource: { url } })};\n`;
}

// ---------------------------------------------------------------------------
// Salida
// ---------------------------------------------------------------------------
export function reporter() {
  const results = [];
  return {
    results,
    section: (s) => console.log(`\n[${s}]`),
    ok: (name, pass, detail = '') => {
      results.push({ name, pass, detail });
      console.log(`  ${pass ? 'OK   ' : 'FALLA'} ${name}${detail ? ` — ${detail}` : ''}`);
      return pass;
    },
    info: (msg) => console.log(`  ·     ${msg}`),
    summary() {
      const failed = results.filter((r) => !r.pass);
      console.log(`\nResultado: ${results.length - failed.length}/${results.length} OK, ${failed.length} fallidas.`);
      return failed.length;
    },
  };
}

/** Primer valor de la primera fila. db: PGlite o pg.Client (ambos exponen query → {rows}). */
export const scalar = async (db, sql, params) => Object.values((await db.query(sql, params)).rows[0] ?? {})[0];

/**
 * Invariantes de catálogo de los objetos que Prisma no administra (FK a auth.users, CHECK,
 * RLS, REVOKE/GRANT, políticas, rol de la API). Solo lectura. Se usa en PGlite
 * (verificar-pglite.mjs) y contra Supabase (operaciones/supabase.mjs).
 */
export async function checkInvariants(db, r) {
  r.section('Objetos que Prisma no administra');
  const fk = (await db.query(`SELECT c.confrelid::regclass::text AS destino, c.confdeltype AS del, c.confupdtype AS upd, c.convalidated AS valida,
      (SELECT array_agg(a.attname::text) FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)) AS cols
    FROM pg_constraint c WHERE c.conname = $1 AND c.conrelid = $2::regclass`, [AUTH_FK.name, `public.${AUTH_FK.table}`])).rows[0];
  r.ok(`FK ${AUTH_FK.name}: ${AUTH_FK.table}(${AUTH_FK.column}) → ${AUTH_FK.target}, NO ACTION/NO ACTION, validada`,
    !!fk && fk.destino === AUTH_FK.target && fk.del === 'a' && fk.upd === 'a' && fk.valida
      && fk.cols.length === 1 && fk.cols[0] === AUTH_FK.column, fk ? JSON.stringify(fk) : 'NO EXISTE');

  for (const c of CHECKS) {
    const def = await scalar(db, `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = $1 AND conrelid = $2::regclass AND contype = 'c'`,
      [c.name, `public.${c.table}`]);
    const literals = def ? [...def.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]).sort() : [];
    r.ok(`CHECK ${c.name} sobre ${c.table}.${c.column} = {${c.values.join(', ')}}`,
      !!def && def.includes(c.column) && JSON.stringify(literals) === JSON.stringify([...c.values].sort()), def ?? 'NO EXISTE');
  }

  const rels = (await db.query(`SELECT c.relname, c.relkind, c.relrowsecurity AS rls FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p','v','m','S','f') ORDER BY c.relname`)).rows;
  const tables = rels.filter((x) => ['r', 'p'].includes(x.relkind));
  r.info(`tablas en public: ${tables.map((t) => t.relname).join(', ')}`);
  const priv = async (role, rel, p) => scalar(db, `SELECT has_table_privilege($1, $2, $3)`, [role, `public."${rel}"`, p]);
  const ALL = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

  for (const t of tables) {
    const isHistory = t.relname === '_prisma_migrations';
    const problems = [];
    if (!t.rls) problems.push('RLS desactivado');
    for (const role of PUBLIC_ROLES) {
      const granted = [];
      for (const p of ALL) if (await priv(role, t.relname, p)) granted.push(p);
      if (granted.length) problems.push(`${role}: ${granted.join('/')}`);
    }
    const colGrants = await scalar(db, `SELECT count(*)::int FROM information_schema.column_privileges
      WHERE table_schema = 'public' AND table_name = $1 AND grantee = ANY($2)`, [t.relname, PUBLIC_ROLES]);
    if (colGrants) problems.push(`${colGrants} privilegios de columna para anon/authenticated`);
    const apiGranted = [];
    for (const p of ALL) if (await priv(API_ROLE, t.relname, p)) apiGranted.push(p);
    const expected = isHistory ? [] : API_PRIVILEGES;
    if (JSON.stringify(apiGranted) !== JSON.stringify(expected)) problems.push(`${API_ROLE}: [${apiGranted}] (esperado [${expected}])`);
    const pols = (await db.query(`SELECT policyname, roles::text AS roles, cmd, permissive, qual, with_check FROM pg_policies
      WHERE schemaname = 'public' AND tablename = $1`, [t.relname])).rows;
    if (pols.some((p) => /\b(anon|authenticated|public)\b/.test(p.roles))) problems.push('política para anon/authenticated/public');
    if (!isHistory) {
      const own = pols.find((p) => p.policyname === POLICY_NAME);
      if (!own || own.roles !== `{${API_ROLE}}` || own.cmd !== 'ALL' || own.permissive !== 'PERMISSIVE') {
        problems.push(`falta la política ${POLICY_NAME} FOR ALL TO ${API_ROLE}`);
      }
    }
    r.ok(`${t.relname}: RLS, sin acceso de anon/authenticated, ${isHistory ? `sin acceso de ${API_ROLE}` : `${API_ROLE} solo DML + política`}`,
      problems.length === 0, problems.join('; '));
  }

  for (const v of rels.filter((x) => ['v', 'm', 'f'].includes(x.relkind))) {
    const open = [];
    for (const role of PUBLIC_ROLES) if (await priv(role, v.relname, 'SELECT')) open.push(role);
    r.ok(`vista/tabla externa ${v.relname}: sin SELECT para anon/authenticated (las vistas no aplican RLS del invocador por defecto)`,
      open.length === 0, open.join(', '));
  }
  for (const s of rels.filter((x) => x.relkind === 'S')) {
    const apiUsage = await scalar(db, `SELECT has_sequence_privilege($1, $2, 'USAGE')`, [API_ROLE, `public."${s.relname}"`]);
    const pub = [];
    for (const role of PUBLIC_ROLES) if (await scalar(db, `SELECT has_sequence_privilege($1, $2, 'USAGE')`, [role, `public."${s.relname}"`])) pub.push(role);
    r.ok(`secuencia ${s.relname}: USAGE para ${API_ROLE}, ninguno para anon/authenticated`, apiUsage && pub.length === 0, pub.join(', '));
  }
  const fns = (await db.query(`SELECT p.proname, p.prosecdef FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace`)).rows;
  if (fns.length) r.info(`funciones en public (revisar EXECUTE y SECURITY DEFINER): ${fns.map((f) => `${f.proname}${f.prosecdef ? ' [DEFINER]' : ''}`).join(', ')}`);

  const role = (await db.query(`SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication FROM pg_roles WHERE rolname = $1`, [API_ROLE])).rows[0];
  const memberOf = await scalar(db, `SELECT count(*)::int FROM pg_auth_members m JOIN pg_roles u ON u.oid = m.member WHERE u.rolname = $1`, [API_ROLE]);
  r.ok(`${API_ROLE}: sin SUPERUSER/BYPASSRLS/CREATEROLE/CREATEDB/REPLICATION, sin membresías`,
    !!role && Object.values(role).every((v) => v === false) && memberOf === 0, JSON.stringify({ ...role, membresias: memberOf }));
  for (const g of [API_ROLE, ...PUBLIC_ROLES]) {
    r.ok(`${g} sin CREATE en el schema public`, !(await scalar(db, `SELECT has_schema_privilege($1, 'public', 'CREATE')`, [g])));
  }

}
