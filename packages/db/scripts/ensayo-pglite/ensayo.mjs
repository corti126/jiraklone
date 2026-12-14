#!/usr/bin/env node
/**
 * Ensayo local de la migración 0001_init con PGlite (PostgreSQL 17 en WASM, en memoria).
 *
 * Uso (desde la raíz del repo):
 *   node packages/db/scripts/ensayo-pglite/ensayo.mjs [ruta-resultado.json]
 *
 * Qué hace:
 *   1. Crea una base PGlite EN MEMORIA (nada se escribe en disco ni en red externa).
 *   2. Aplica el preludio (roles anon/authenticated, stub auth.users, privilegios por
 *      defecto estilo Supabase) y el script de operaciones que crea taskflow_api.
 *   3. Sirve esa base por 127.0.0.1 con @electric-sql/pglite-socket y ejecuta el CLI
 *      real de Prisma contra ella: migrate deploy, migrate status, segundo deploy y
 *      migrate diff (drift).
 *   4. Verifica estructura, integridad (D4, D5, D6, D7, ON DELETE) y seguridad
 *      (anon, authenticated, taskflow_api, RLS).
 *   5. Ensaya la atomicidad: una copia de la migración que falla al final no debe
 *      dejar tablas creadas.
 *
 * Nunca usa las URLs del entorno: ejecuta el CLI con MIGRATE_DATABASE_URL = URL local del ensayo.
 * Dependencias: @electric-sql/pglite y @electric-sql/pglite-socket llegan como
 * dependencias transitivas de prisma (@prisma/dev). No están declaradas en ningún
 * package.json: si Prisma deja de incluirlas, este script dejará de funcionar.
 */
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dbPkg = resolve(here, '..', '..');
const prelude = readFileSync(join(here, 'preludio-supabase-simulado.sql'), 'utf8');
const createRole = readFileSync(join(dbPkg, 'scripts', 'operaciones', '01-crear-rol-taskflow-api.sql'), 'utf8');
const migrationDir = join(dbPkg, 'migrations');
const migrationSql = readFileSync(join(migrationDir, '20261214000000_init', 'migration.sql'), 'utf8');
const PORT = 54329;
const LOCAL_URL = `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres?sslmode=disable`;

const TABLES = [
  'profile', 'workspace', 'workspace_member', 'project', 'project_status', 'issue',
  'issue_comment', 'issue_label', 'issue_label_issue', 'activity_log', 'notification',
];

// ---------------------------------------------------------------------------
// Registro de resultados
// ---------------------------------------------------------------------------
const results = [];
let section = '';
const setSection = (name) => { section = name; };
// AVISO: observación que no hace fallar el ensayo pero se informa siempre.
const warnings = [];
function warn(name, clean, detail = '') {
  if (clean) return record(name, true, 'sin observaciones');
  warnings.push({ section, name, detail });
  console.log(`  AVISO [${section}] ${name} — ${detail}`);
}

// Rol efectivo para las pruebas: SET ROLE cambia current_user, que es contra el que
// PostgreSQL comprueba privilegios, RLS y propiedad. Limitación de PGlite (verificada):
// session_user es SIEMPRE postgres (superusuario), incluso con la opción username, y
// SET SESSION AUTHORIZATION no se puede revertir. Por eso "volver a postgres" desde
// taskflow_api no se puede ensayar aquí; se comprueba en el catálogo con pg_has_role.
const actAs = (db, r) => db.exec(`SET ROLE ${r}`);
const backToOwner = (db) => db.exec('RESET ROLE');

function record(name, pass, detail = '') {
  results.push({ section, name, pass, detail });
  console.log(`${pass ? '  OK ' : '  FALLA'} [${section}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function expectOk(db, name, sql, params) {
  try {
    await db.query(sql, params);
    record(name, true);
  } catch (e) {
    record(name, false, `error inesperado ${e.code}: ${e.message}`);
  }
}

async function expectError(db, name, sql, code, params) {
  try {
    await db.query(sql, params);
    record(name, false, `se esperaba error ${code} y la sentencia se ejecutó`);
  } catch (e) {
    record(name, e.code === code, `${e.code}: ${e.message}`);
  }
}

async function scalar(db, sql, params) {
  const r = await db.query(sql, params);
  return Object.values(r.rows[0] ?? {})[0];
}

// Ejecuta fn dentro de una transacción que SIEMPRE se revierte.
async function inRollback(db, fn) {
  await db.exec('BEGIN');
  try {
    await fn();
  } finally {
    await db.exec('ROLLBACK');
  }
}

// ---------------------------------------------------------------------------
// CLI de Prisma contra la base servida por socket
// ---------------------------------------------------------------------------
function prisma(args, { configPath } = {}) {
  return new Promise((done) => {
    const fullArgs = ['prisma', ...args, ...(configPath ? ['--config', configPath] : [])];
    const child = spawn('npx', fullArgs, {
      cwd: dbPkg,
      shell: process.platform === 'win32',
      // El CLI lee MIGRATE_DATABASE_URL (prisma.config.ts); DATABASE_URL se quita para
      // que no pueda coincidir con la local ni filtrarse una URL real del entorno.
      env: (({ DATABASE_URL, ...rest }) => ({ ...rest, MIGRATE_DATABASE_URL: LOCAL_URL, PRISMA_HIDE_UPDATE_MESSAGE: '1' }))(process.env),
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => done({ code, out: out.trim() }));
  });
}

async function serve(db, fn) {
  const server = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1' });
  await server.start();
  try {
    return await fn();
  } finally {
    await server.stop();
  }
}

async function freshDb() {
  const db = new PGlite();
  await db.exec(prelude);
  await db.exec(createRole);
  return db;
}

// ---------------------------------------------------------------------------
// 1. Aplicación con el CLI real de Prisma
// ---------------------------------------------------------------------------
const db = await freshDb();
const cli = {};
await serve(db, async () => {
  cli.deploy1 = await prisma(['migrate', 'deploy']);
  cli.status = await prisma(['migrate', 'status']);
  cli.deploy2 = await prisma(['migrate', 'deploy']);
  cli.diff = await prisma(['migrate', 'diff', '--from-config-datasource', '--to-schema', 'schema.prisma', '--script']);
});

setSection('CLI Prisma');
record('migrate deploy (1ª) termina sin error', cli.deploy1.code === 0, lastLines(cli.deploy1.out));
record('migrate status: base al día', cli.status.code === 0 && /up to date/i.test(cli.status.out), lastLines(cli.status.out));
record('migrate deploy (2ª): nada pendiente', cli.deploy2.code === 0 && /No pending migrations/i.test(cli.deploy2.out), lastLines(cli.deploy2.out));
const cleanOut = (o) => o.split('\n').filter((l) => !/^Loaded Prisma config|^Prisma schema loaded|^\s*$/.test(l)).join('\n');
// Con la FK profile -> auth.users, Prisma no puede introspeccionar la base (P4002:
// referencia entre schemas sin `auth` en `schemas`). Se informa tal cual: NO es un
// resultado aceptable para el flujo de drift, es una limitación que exige decisión.
warn('migrate diff base → schema.prisma con la FK a auth.users', cli.diff.code === 0, cleanOut(cli.diff.out));

// Drift del resto de la estructura: misma migración en otra base, retirando SOLO la
// FK a auth.users (único objeto que impide la introspección). Exclusión explícita.
{
  const dbDrift = await freshDb();
  const r = await serve(dbDrift, () => prisma(['migrate', 'deploy']));
  await dbDrift.exec('ALTER TABLE profile DROP CONSTRAINT profile_id_auth_users_fkey');
  cli.diffSinAuth = await serve(dbDrift, () =>
    prisma(['migrate', 'diff', '--from-config-datasource', '--to-schema', 'schema.prisma', '--script', '--exit-code']));
  record('drift sin la FK a auth.users: base == schema.prisma (exit 0, migración vacía)',
    r.code === 0 && cli.diffSinAuth.code === 0, cleanOut(cli.diffSinAuth.out));
  await dbDrift.close();
}

// Flujo de migraciones FUTURAS: `migrate diff --from-migrations` aplica las migraciones
// en una base sombra y la introspecciona. La sombra necesita el preludio (roles y
// auth.users) y luego choca con la misma FK entre schemas.
{
  const work = mkdtempSync(join(tmpdir(), 'ensayo-sombra-'));
  const shadow = await freshDb();
  const SHADOW_PORT = PORT + 1;
  const server = new PGLiteSocketServer({ db: shadow, port: SHADOW_PORT, host: '127.0.0.1' });
  await server.start();
  try {
    const config = join(work, 'prisma.config.mjs');
    writeFileSync(config, `export default ${JSON.stringify({
      schema: join(dbPkg, 'schema.prisma'),
      migrations: { path: migrationDir },
      datasource: { url: LOCAL_URL, shadowDatabaseUrl: LOCAL_URL.replace(String(PORT), String(SHADOW_PORT)) },
    })};\n`);
    cli.diffFuturo = await prisma(['migrate', 'diff', '--from-migrations', migrationDir, '--to-schema', 'schema.prisma', '--script'], { configPath: config });
    warn('migrate diff --from-migrations (base sombra) para generar migraciones futuras',
      cli.diffFuturo.code === 0, cleanOut(cli.diffFuturo.out).split('\n').slice(-3).join(' | '));
  } finally {
    await server.stop();
    await shadow.close();
    rmSync(work, { recursive: true, force: true });
  }
}

function lastLines(text, n = 2) {
  return text.split('\n').filter(Boolean).slice(-n).join(' | ');
}

// ---------------------------------------------------------------------------
// 2. Estructura
// ---------------------------------------------------------------------------
setSection('Estructura');
const tables = (await db.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows.map((r) => r.tablename);
record('11 tablas de la aplicación + _prisma_migrations', TABLES.every((t) => tables.includes(t)) && tables.length === 12, tables.join(', '));

const migRow = (await db.query(`SELECT migration_name, finished_at IS NOT NULL AS done, rolled_back_at FROM _prisma_migrations`)).rows;
record('_prisma_migrations registra 0001_init aplicada', migRow.length === 1 && migRow[0].done && !migRow[0].rolled_back_at, JSON.stringify(migRow));

const fks = (await db.query(`
  SELECT c.conrelid::regclass::text AS tabla, c.conname,
         c.confrelid::regclass::text AS destino,
         (SELECT string_agg(a.attname, ',' ORDER BY k.ord) FROM unnest(c.conkey) WITH ORDINALITY k(att, ord)
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.att) AS columnas,
         c.confdeltype AS del, c.confupdtype AS upd
  FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
  WHERE c.contype = 'f' AND n.nspname = 'public' ORDER BY 1, 2`)).rows;
const fk = (tabla, columnas) => fks.find((f) => f.tabla === tabla && f.columnas === columnas);
record('23 FKs en public (22 de Prisma + profile → auth.users)', fks.length === 23, `${fks.length} FKs`);

// Las 19 relaciones originales (antes de la etapa 4), ahora algunas compuestas.
const originales = [
  ['workspace_member', 'workspace_id'], ['workspace_member', 'user_id'], ['workspace_member', 'invited_by'],
  ['project', 'workspace_id'], ['project', 'created_by_id'], ['project_status', 'project_id'],
  ['issue', 'parent_issue_id'], ['issue', 'assignee_id'], ['issue', 'created_by_id'],
  ['issue', 'project_id,workspace_id'], ['issue', 'status_id'],
  ['issue_comment', 'issue_id'], ['issue_comment', 'author_id'],
  ['issue_label_issue', 'issue_id,workspace_id'], ['issue_label_issue', 'label_id,workspace_id'],
  ['activity_log', 'actor_id'], ['activity_log', 'issue_id'],
  ['notification', 'user_id'], ['notification', 'issue_id'],
];
const faltan = originales.filter(([t, c]) => !fk(t, c));
record('las 19 relaciones originales existen', faltan.length === 0, faltan.length ? `faltan: ${JSON.stringify(faltan)}` : '19/19');
const nuevas = [['workspace', 'createdBy', 'n'], ['issue', 'epic_id', 'n'], ['issue_label', 'workspace_id', 'c'], ['profile', 'id', 'a']];
for (const [t, c, del] of nuevas) {
  const f = fk(t, c);
  record(`FK nueva ${t}(${c}) → ${f?.destino ?? '?'} ON DELETE ${f?.del}`, !!f && f.del === del);
}
record('issue(project_id,workspace_id) → project compuesta, CASCADE', fk('issue', 'project_id,workspace_id')?.destino === 'project' && fk('issue', 'project_id,workspace_id')?.del === 'c');
record('issue.status_id → project_status NO ACTION', fk('issue', 'status_id')?.del === 'a');
record('profile.id → auth.users NO ACTION / NO ACTION', fk('profile', 'id')?.destino === 'auth.users' && fk('profile', 'id')?.upd === 'a');

const idx = (await db.query(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`)).rows.map((r) => r.indexname);
const d3 = [
  'workspace_member_user_id_idx', 'workspace_member_invited_by_idx', 'project_created_by_id_idx',
  'project_status_project_id_idx', 'issue_created_by_id_idx', 'issue_status_id_idx',
  'issue_comment_author_id_idx', 'activity_log_actor_id_idx', 'activity_log_issue_id_idx', 'notification_issue_id_idx',
];
record('los 10 índices de D3 existen', d3.every((i) => idx.includes(i)), d3.filter((i) => !idx.includes(i)).join(', ') || '10/10');
record('índice redundante issue_label_issue_issue_id_idx eliminado', !idx.includes('issue_label_issue_issue_id_idx'));
for (const u of ['project_id_workspace_id_key', 'issue_id_workspace_id_key', 'issue_label_id_workspace_id_key']) {
  record(`índice único ${u} (destino de FK compuesta)`, idx.includes(u));
}

// Cobertura de FKs por índices (en la tabla que referencia).
//  - Criterio D3: existe un índice cuya PRIMERA columna es la primera columna de la FK.
//  - Criterio estricto (el del linter de Supabase "unindexed foreign keys"): las primeras
//    columnas del índice son TODAS las columnas de la FK. Se informa como AVISO.
const fkSinIndice = (strict) => db.query(`
  SELECT c.conname
  FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
  WHERE c.contype = 'f' AND n.nspname = 'public'
    AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid
      AND ${strict
        ? '(i.indkey::int2[])[0:array_length(c.conkey,1)-1] @> c.conkey'
        : '(i.indkey::int2[])[0] = c.conkey[1]'})`).then((r) => r.rows.map((x) => x.conname));
const sinIndice = await fkSinIndice(false);
record('toda FK tiene un índice que empieza por su primera columna (D3)', sinIndice.length === 0, sinIndice.join(', ') || '23/23');
const sinIndiceEstricto = await fkSinIndice(true);
warn('FKs compuestas sin índice que cubra TODAS sus columnas (criterio del linter de Supabase)',
  sinIndiceEstricto.length === 0, sinIndiceEstricto.join(', '));

const checks = (await db.query(`SELECT conname FROM pg_constraint WHERE contype = 'c' AND connamespace = 'public'::regnamespace ORDER BY 1`)).rows.map((r) => r.conname);
record('CHECK de role y priority', checks.includes('workspace_member_role_check') && checks.includes('issue_priority_check'), checks.join(', '));

const cols = (await db.query(`
  SELECT table_name, column_name, data_type FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'`)).rows;
const idCols = cols.filter((c) => /(^id$|_id$|^invited_by$|^createdBy$)/.test(c.column_name));
record('todas las columnas id/FK son uuid', idCols.every((c) => c.data_type === 'uuid'), `${idCols.length} columnas; no uuid: ${idCols.filter((c) => c.data_type !== 'uuid').map((c) => `${c.table_name}.${c.column_name}`).join(', ') || 'ninguna'}`);
const tsCols = cols.filter((c) => c.data_type.startsWith('timestamp'));
record('todas las fechas son timestamptz', tsCols.every((c) => c.data_type === 'timestamp with time zone'), `${tsCols.length} columnas`);

const otherSchemas = (await db.query(`
  SELECT n.nspname, count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname NOT IN ('public','pg_catalog','information_schema','pg_toast') GROUP BY 1`)).rows;
record('fuera de public solo existe lo del preludio (auth.users)', otherSchemas.every((r) => r.nspname === 'auth'), JSON.stringify(otherSchemas));

// ---------------------------------------------------------------------------
// 3. Datos base (como postgres, dueño de las tablas)
// ---------------------------------------------------------------------------
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const id = {
  u1: U(1), u2: U(2), u3: U(3), u4: U(4), ghost: U(999),
  wa: U(101), wb: U(102), wc: U(103),
  pa: U(201), pb: U(202),
  sa: U(301), sb: U(302),
  ia: U(401), ib: U(402), epic: U(403), child: U(404),
  la: U(501), lb: U(502),
};
await db.exec(`
  INSERT INTO auth.users (id, email) VALUES ('${id.u1}','u1@x'),('${id.u2}','u2@x'),('${id.u3}','u3@x'),('${id.u4}','u4@x');
  INSERT INTO profile (id, email, "updatedAt") VALUES ('${id.u1}','u1@x',now()),('${id.u2}','u2@x',now()),('${id.u3}','u3@x',now());
  INSERT INTO workspace (id, name, slug, "createdBy", "updatedAt") VALUES
    ('${id.wa}','A','a','${id.u1}',now()), ('${id.wb}','B','b','${id.u2}',now()), ('${id.wc}','C','c','${id.u3}',now());
  INSERT INTO workspace_member (id, workspace_id, user_id, role) VALUES
    ('${U(601)}','${id.wa}','${id.u1}','OWNER'), ('${U(602)}','${id.wb}','${id.u2}','OWNER');
  INSERT INTO project (id, workspace_id, name, project_key, "updatedAt") VALUES
    ('${id.pa}','${id.wa}','PA','PA',now()), ('${id.pb}','${id.wb}','PB','PB',now());
  INSERT INTO project_status (id, project_id, name) VALUES ('${id.sa}','${id.pa}','To Do'), ('${id.sb}','${id.pb}','To Do');
  INSERT INTO issue (id, project_id, workspace_id, issue_number, title, status_id, "updatedAt") VALUES
    ('${id.ia}','${id.pa}','${id.wa}',1,'IA','${id.sa}',now()), ('${id.ib}','${id.pb}','${id.wb}',1,'IB','${id.sb}',now());
  INSERT INTO issue_label (id, workspace_id, name) VALUES ('${id.la}','${id.wa}','bug'), ('${id.lb}','${id.wb}','bug');
`);

// ---------------------------------------------------------------------------
// 4. Pruebas D5 (issue ↔ label por workspace)
// ---------------------------------------------------------------------------
setSection('D5');
await expectOk(db, '1. issue y label del mismo workspace → permitido',
  `INSERT INTO issue_label_issue (issue_id, label_id, workspace_id) VALUES ($1,$2,$3)`, [id.ia, id.la, id.wa]);
await expectError(db, '2a. label de otro workspace (workspace_id del issue) → rechazado',
  `INSERT INTO issue_label_issue (issue_id, label_id, workspace_id) VALUES ($1,$2,$3)`, '23503', [id.ia, id.lb, id.wa]);
await expectError(db, '2b. issue de otro workspace (workspace_id de la label) → rechazado',
  `INSERT INTO issue_label_issue (issue_id, label_id, workspace_id) VALUES ($1,$2,$3)`, '23503', [id.ia, id.lb, id.wb]);
await expectError(db, '3. issue inexistente → rechazado',
  `INSERT INTO issue_label_issue (issue_id, label_id, workspace_id) VALUES ($1,$2,$3)`, '23503', [id.ghost, id.la, id.wa]);
await expectError(db, '4. label inexistente → rechazado',
  `INSERT INTO issue_label_issue (issue_id, label_id, workspace_id) VALUES ($1,$2,$3)`, '23503', [id.ia, id.ghost, id.wa]);
await expectError(db, 'issue con workspace_id distinto al de su proyecto → rechazado',
  `INSERT INTO issue (id, project_id, workspace_id, issue_number, title, "updatedAt") VALUES ($1,$2,$3,9,'x',now())`, '23503', [U(499), id.pa, id.wb]);
await expectError(db, 'mover un issue etiquetado a otro workspace (UPDATE) → rechazado',
  `UPDATE issue SET workspace_id = $1 WHERE id = $2`, '23503', [id.wb, id.ia]);
await expectError(db, 'cambiar project.workspace_id con issues etiquetados → rechazado (la cascada choca con la FK de label)',
  `UPDATE project SET workspace_id = $1 WHERE id = $2`, '23503', [id.wb, id.pa]);

setSection('D5 borrados');
await inRollback(db, async () => {
  await db.query(`DELETE FROM issue_label WHERE id = $1`, [id.la]);
  const n = await scalar(db, `SELECT count(*)::int FROM issue_label_issue WHERE issue_id = $1`, [id.ia]);
  record('5a. borrar label → enlace borrado (CASCADE)', n === 0, `enlaces restantes: ${n}`);
});
await inRollback(db, async () => {
  await db.query(`DELETE FROM issue WHERE id = $1`, [id.ia]);
  const n = await scalar(db, `SELECT count(*)::int FROM issue_label_issue WHERE label_id = $1`, [id.la]);
  record('5b. borrar issue → enlace borrado, label intacta', n === 0 && (await scalar(db, `SELECT count(*)::int FROM issue_label WHERE id = $1`, [id.la])) === 1);
});
await inRollback(db, async () => {
  await db.query(`DELETE FROM workspace WHERE id = $1`, [id.wa]);
  const rest = await scalar(db, `SELECT (SELECT count(*) FROM project WHERE workspace_id = $1) + (SELECT count(*) FROM issue WHERE workspace_id = $1)
    + (SELECT count(*) FROM issue_label WHERE workspace_id = $1) + (SELECT count(*) FROM issue_label_issue WHERE workspace_id = $1)
    + (SELECT count(*) FROM workspace_member WHERE workspace_id = $1)`, [id.wa]);
  record('5c. borrar workspace → proyectos, statuses, issues, labels, enlaces y miembros en cascada', Number(rest) === 0, `filas restantes: ${rest}`);
  const otro = await scalar(db, `SELECT count(*)::int FROM issue WHERE workspace_id = $1`, [id.wb]);
  record('5c. el otro workspace no se ve afectado', otro === 1);
});

// ---------------------------------------------------------------------------
// 5. Reglas de borrado y relaciones (D6, D7, NO ACTION)
// ---------------------------------------------------------------------------
setSection('Borrados');
await expectError(db, 'borrar un status en uso → rechazado (NO ACTION)', `DELETE FROM project_status WHERE id = $1`, '23503', [id.sa]);
await inRollback(db, async () => {
  await db.query(`DELETE FROM project WHERE id = $1`, [id.pa]);
  record('borrar un proyecto con issues que usan sus statuses → permitido (cascada)', true);
});
// Contraste RESTRICT vs NO ACTION. Al borrar un proyecto, PostgreSQL dispara dos
// cascadas (project -> project_status y project -> issue). Con RESTRICT, si la de
// project_status se ejecuta ANTES que la de issue, el status todavía está referenciado
// y RESTRICT aborta. Qué cascada va primero depende del orden de los triggers internos
// de RI (nombres derivados de OIDs), es decir, del orden en que se crearon las FKs.
// Se ensayan ambos órdenes recreando las FKs dentro de transacciones revertidas.
const STATUS_FK = (rule) => `ALTER TABLE issue DROP CONSTRAINT issue_status_id_fkey;
  ALTER TABLE issue ADD CONSTRAINT issue_status_id_fkey FOREIGN KEY (status_id) REFERENCES project_status(id) ON DELETE ${rule} ON UPDATE CASCADE;`;
const RECREATE = {
  issue: `ALTER TABLE issue DROP CONSTRAINT issue_project_id_workspace_id_fkey;
    ALTER TABLE issue ADD CONSTRAINT issue_project_id_workspace_id_fkey FOREIGN KEY (project_id, workspace_id) REFERENCES project(id, workspace_id) ON DELETE CASCADE ON UPDATE CASCADE;`,
  status: `ALTER TABLE project_status DROP CONSTRAINT project_status_project_id_fkey;
    ALTER TABLE project_status ADD CONSTRAINT project_status_project_id_fkey FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE ON UPDATE CASCADE;`,
};
// La FK recreada en último lugar recibe el OID más alto.
const ORDERS = { 'recreada issue y luego status': ['issue', 'status'], 'recreada status y luego issue': ['status', 'issue'] };
for (const [label, recreate] of Object.entries(ORDERS)) {
  for (const rule of ['RESTRICT', 'NO ACTION']) {
    await inRollback(db, async () => {
      await db.exec(STATUS_FK(rule));
      for (const fkName of recreate) await db.exec(RECREATE[fkName]);
      const triggers = (await db.query(`SELECT (SELECT conname FROM pg_constraint WHERE oid = tgconstraint) AS fk
        FROM pg_trigger WHERE tgrelid = 'project'::regclass AND tgisinternal
          AND tgfoid = 'pg_catalog."RI_FKey_cascade_del"'::regproc ORDER BY tgname`)).rows.map((t) => t.fk);
      let outcome;
      try {
        await db.exec('SAVEPOINT s');
        await db.query(`DELETE FROM project WHERE id = $1`, [id.pa]);
        outcome = 'permitido';
      } catch (e) {
        outcome = String(e.code);
        await db.exec('ROLLBACK TO SAVEPOINT s');
      }
      const name = `borrar proyecto con issues (${rule}; ${label}; triggers: ${triggers.join(' → ')})`;
      if (rule === 'NO ACTION') record(name, outcome === 'permitido', outcome);
      else record(`${name} — observación`, true, outcome === 'permitido' ? 'RESTRICT no falló en este orden' : `RESTRICT falló con ${outcome}`);
    });
  }
}
await inRollback(db, async () => {
  await db.exec(`INSERT INTO issue (id, project_id, workspace_id, issue_number, title, "updatedAt") VALUES
    ('${id.epic}','${id.pa}','${id.wa}',10,'Epic',now());
    INSERT INTO issue (id, project_id, workspace_id, issue_number, title, epic_id, parent_issue_id, "updatedAt") VALUES
    ('${id.child}','${id.pa}','${id.wa}',11,'Hijo','${id.epic}','${id.epic}',now());`);
  await db.query(`DELETE FROM issue WHERE id = $1`, [id.epic]);
  const r = (await db.query(`SELECT epic_id, parent_issue_id FROM issue WHERE id = $1`, [id.child])).rows[0];
  record('borrar epic/padre → hijo conserva fila con epic_id y parent_issue_id NULL (SET NULL)', r && r.epic_id === null && r.parent_issue_id === null);
});
setSection('D6 auth.users');
await expectError(db, 'profile sin usuario en auth.users → rechazado',
  `INSERT INTO profile (id, email, "updatedAt") VALUES ($1,'g@x',now())`, '23503', [id.ghost]);
await expectError(db, 'borrar usuario de auth con profile → rechazado (NO ACTION)', `DELETE FROM auth.users WHERE id = $1`, '23503', [id.u3]);
await expectError(db, 'cambiar auth.users.id referenciado → rechazado', `UPDATE auth.users SET id = $1 WHERE id = $2`, '23503', [U(998), id.u3]);
await inRollback(db, async () => {
  await db.query(`DELETE FROM profile WHERE id = $1`, [id.u3]);
  const ws = (await db.query(`SELECT "createdBy" FROM workspace WHERE id = $1`, [id.wc])).rows[0];
  record('D7: borrar profile creador → workspace se conserva con createdBy NULL', ws && ws.createdBy === null);
  await db.query(`DELETE FROM auth.users WHERE id = $1`, [id.u3]);
  record('borrar profile y luego su usuario de auth en la misma transacción → permitido', true);
});
await expectOk(db, 'usuario de auth sin profile se puede borrar', `DELETE FROM auth.users WHERE id = $1`, [id.u4]);

setSection('D4 CHECK');
for (const role of ['OWNER', 'ADMIN', 'MEMBER', 'GUEST']) {
  await inRollback(db, () => expectOk(db, `role ${role} aceptado`,
    `INSERT INTO workspace_member (id, workspace_id, user_id, role) VALUES ($1,$2,$3,$4)`, [U(650), id.wb, id.u1, role]));
}
for (const role of ['owner', 'SUPERADMIN', '']) {
  await expectError(db, `role '${role}' rechazado`,
    `INSERT INTO workspace_member (id, workspace_id, user_id, role) VALUES ($1,$2,$3,$4)`, '23514', [U(651), id.wb, id.u1, role]);
}
for (const priority of ['low', 'medium', 'high', 'urgent']) {
  await inRollback(db, () => expectOk(db, `priority ${priority} aceptada`, `UPDATE issue SET priority = $1 WHERE id = $2`, [priority, id.ia]));
}
for (const priority of ['critical', 'HIGH']) {
  await expectError(db, `priority '${priority}' rechazada`, `UPDATE issue SET priority = $1 WHERE id = $2`, '23514', [priority, id.ia]);
}
record('priority por defecto es medium', (await scalar(db, `SELECT priority FROM issue WHERE id = $1`, [id.ib])) === 'medium');

// ---------------------------------------------------------------------------
// 6. Seguridad
// ---------------------------------------------------------------------------
setSection('RLS y políticas');
const rls = (await db.query(`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
  WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1`)).rows;
const rlsOff = rls.filter((r) => !r.relrowsecurity).map((r) => r.relname);
record('RLS habilitado en las 11 tablas y en _prisma_migrations', rlsOff.length === 0, rlsOff.length ? `sin RLS: ${rlsOff}` : `${rls.length} tablas`);
record('FORCE RLS desactivado (el dueño postgres no queda sujeto; documentado)', rls.every((r) => !r.relforcerowsecurity));
const pols = (await db.query(`SELECT tablename, policyname, roles::text AS roles, cmd, permissive, qual, with_check FROM pg_policies WHERE schemaname = 'public'`)).rows;
record('11 políticas, una por tabla, solo para taskflow_api, FOR ALL', pols.length === 11
  && TABLES.every((t) => pols.some((p) => p.tablename === t))
  && pols.every((p) => p.roles === '{taskflow_api}' && p.cmd === 'ALL' && p.permissive === 'PERMISSIVE'), `${pols.length} políticas`);
record('ninguna política para anon/authenticated/public', !pols.some((p) => /anon|authenticated|public/.test(p.roles)));

const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
async function privileges(role, table) {
  const out = {};
  for (const p of PRIVS) out[p] = await scalar(db, `SELECT has_table_privilege($1, $2, $3)`, [role, `public.${table}`, p]);
  return out;
}

for (const role of ['anon', 'authenticated']) {
  setSection(`Seguridad ${role}`);
  let withPriv = [];
  for (const t of [...TABLES, '_prisma_migrations']) {
    const p = await privileges(role, t);
    if (Object.values(p).some(Boolean)) withPriv.push(`${t}:${PRIVS.filter((k) => p[k]).join('/')}`);
  }
  record(`${role} no tiene ningún privilegio sobre las 12 tablas`, withPriv.length === 0, withPriv.join('; ') || 'ninguno');
  await actAs(db, role);
  try {
    for (const t of TABLES) {
      await expectError(db, `${role} SELECT ${t} → denegado`, `SELECT * FROM "${t}" LIMIT 1`, '42501');
    }
    await expectError(db, `${role} SELECT _prisma_migrations → denegado`, `SELECT * FROM _prisma_migrations`, '42501');
    await expectError(db, `${role} INSERT workspace_member como OWNER → denegado`,
      `INSERT INTO workspace_member (id, workspace_id, user_id, role) VALUES ($1,$2,$3,'OWNER')`, '42501', [U(660), id.wa, id.u2]);
    await expectError(db, `${role} UPDATE issue → denegado`, `UPDATE issue SET title = 'x'`, '42501');
    await expectError(db, `${role} DELETE project → denegado`, `DELETE FROM project`, '42501');
    await expectError(db, `${role} SELECT auth.users → denegado`, `SELECT * FROM auth.users`, '42501');
  } finally {
    await backToOwner(db);
  }
  // Defensa en profundidad: aunque alguien vuelva a conceder SELECT, RLS sin política devuelve 0 filas.
  await inRollback(db, async () => {
    await db.exec(`GRANT SELECT ON workspace, issue TO ${role}; SET LOCAL ROLE ${role};`);
    const n = await scalar(db, `SELECT (SELECT count(*) FROM workspace) + (SELECT count(*) FROM issue)`);
    record(`${role} con SELECT re-concedido por error → RLS devuelve 0 filas`, Number(n) === 0, `filas visibles: ${n}`);
  });
}

setSection('Seguridad taskflow_api');
const role = (await db.query(`SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication, rolinherit, rolcanlogin FROM pg_roles WHERE rolname = 'taskflow_api'`)).rows[0];
record('taskflow_api: sin SUPERUSER, BYPASSRLS, CREATEROLE, CREATEDB ni REPLICATION; LOGIN; NOINHERIT',
  !role.rolsuper && !role.rolbypassrls && !role.rolcreaterole && !role.rolcreatedb && !role.rolreplication && !role.rolinherit && role.rolcanlogin, JSON.stringify(role));
const memberOf = (await db.query(`SELECT r.rolname FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member WHERE u.rolname = 'taskflow_api'`)).rows;
record('taskflow_api no es miembro de ningún rol', memberOf.length === 0, JSON.stringify(memberOf));
for (const target of ['postgres', 'anon', 'authenticated']) {
  record(`taskflow_api no puede asumir el rol ${target} (pg_has_role MEMBER/USAGE = false)`,
    !(await scalar(db, `SELECT pg_has_role('taskflow_api', $1, 'MEMBER') OR pg_has_role('taskflow_api', $1, 'USAGE')`, [target])));
}
let wrong = [];
for (const t of TABLES) {
  const p = await privileges('taskflow_api', t);
  const expected = { SELECT: true, INSERT: true, UPDATE: true, DELETE: true, TRUNCATE: false, REFERENCES: false, TRIGGER: false };
  for (const k of PRIVS) if (p[k] !== expected[k]) wrong.push(`${t}.${k}=${p[k]}`);
}
record('taskflow_api: exactamente SELECT/INSERT/UPDATE/DELETE en las 11 tablas', wrong.length === 0, wrong.join(', ') || 'ok');
record('taskflow_api sin privilegios sobre _prisma_migrations', Object.values(await privileges('taskflow_api', '_prisma_migrations')).every((v) => !v));
record('taskflow_api sin CREATE en el schema public', !(await scalar(db, `SELECT has_schema_privilege('taskflow_api','public','CREATE')`)));

await actAs(db, 'taskflow_api');
try {
  await expectOk(db, 'taskflow_api SELECT con RLS → ve todas las filas', `SELECT * FROM workspace`);
  record('taskflow_api ve los 3 workspaces (política USING true)', (await scalar(db, `SELECT count(*)::int FROM workspace`)) === 3);
  await expectOk(db, 'taskflow_api INSERT workspace',
    `INSERT INTO workspace (id, name, slug, "createdBy", "updatedAt") VALUES ($1,'D','d',$2,now())`, [U(104), id.u1]);
  await expectOk(db, 'taskflow_api INSERT workspace_member',
    `INSERT INTO workspace_member (id, workspace_id, user_id, role) VALUES ($1,$2,$3,'OWNER')`, [U(670), U(104), id.u1]);
  await expectOk(db, 'taskflow_api INSERT project / status / issue / label / enlace', `
    WITH p AS (INSERT INTO project (id, workspace_id, name, project_key, "updatedAt") VALUES ('${U(204)}','${U(104)}','PD','PD',now()) RETURNING id),
         s AS (INSERT INTO project_status (id, project_id, name) SELECT '${U(304)}', id, 'To Do' FROM p RETURNING id)
    SELECT 1`);
  await expectOk(db, 'taskflow_api INSERT issue con priority válida',
    `INSERT INTO issue (id, project_id, workspace_id, issue_number, title, status_id, priority, "updatedAt") VALUES ($1,$2,$3,1,'T',$4,'high',now())`, [U(405), U(204), U(104), U(304)]);
  await expectOk(db, 'taskflow_api INSERT label y enlace', `
    WITH l AS (INSERT INTO issue_label (id, workspace_id, name) VALUES ('${U(505)}','${U(104)}','x') RETURNING id)
    INSERT INTO issue_label_issue (issue_id, label_id, workspace_id) SELECT '${U(405)}', id, '${U(104)}' FROM l`);
  await expectOk(db, 'taskflow_api INSERT issue_comment',
    `INSERT INTO issue_comment (id, issue_id, author_id, content) VALUES ($1,$2,$3,'hola')`, [U(701), U(405), id.u1]);
  await expectOk(db, 'taskflow_api INSERT activity_log', `INSERT INTO activity_log (id, issue_id, entity_type, entity_id, action, actor_id) VALUES ($1,$2,'issue',$2,'create',$3)`, [U(702), U(405), id.u1]);
  await expectOk(db, 'taskflow_api INSERT notification', `INSERT INTO notification (id, user_id, type, content, issue_id) VALUES ($1,$2,'x','y',$3)`, [U(703), id.u1, U(405)]);
  await expectOk(db, 'taskflow_api UPDATE issue', `UPDATE issue SET title = 'T2' WHERE id = $1`, [U(405)]);
  await expectOk(db, 'taskflow_api SELECT ... FOR UPDATE (lockWorkspace de members.ts)', `SELECT id FROM "workspace" WHERE id = $1 FOR UPDATE`, [U(104)]);
  await expectOk(db, 'taskflow_api COUNT de OWNERs (SQL crudo de members.ts)',
    `SELECT COUNT(*)::int AS count FROM "workspace_member" WHERE "workspace_id" = $1 AND "role" = 'OWNER' AND "is_active" = TRUE`, [U(104)]);
  await expectOk(db, 'taskflow_api upsert de profile (auth.ts)',
    `INSERT INTO profile (id, email, "updatedAt") VALUES ($1,'u4b@x',now()) ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email`, [id.u1]);
  await expectOk(db, 'taskflow_api INSERT status sin uso', `INSERT INTO project_status (id, project_id, name) VALUES ($1,$2,'Done')`, [U(305), U(204)]);
  await expectOk(db, 'taskflow_api DELETE status sin uso', `DELETE FROM project_status WHERE id = $1`, [U(305)]);
  await expectOk(db, 'taskflow_api DELETE notification', `DELETE FROM notification WHERE id = $1`, [U(703)]);
  await expectError(db, 'taskflow_api sigue sujeto a los CHECK', `UPDATE issue SET priority = 'critical' WHERE id = $1`, '23514', [U(405)]);
  await expectError(db, 'taskflow_api sigue sujeto a la FK compuesta D5',
    `INSERT INTO issue_label_issue (issue_id, label_id, workspace_id) VALUES ($1,$2,$3)`, '23503', [U(405), id.la, U(104)]);
  // DDL y operaciones de administración
  await expectError(db, 'taskflow_api CREATE TABLE → denegado', `CREATE TABLE public.intruso (x int)`, '42501');
  await expectError(db, 'taskflow_api ALTER TABLE ADD COLUMN → denegado', `ALTER TABLE profile ADD COLUMN x int`, '42501');
  await expectError(db, 'taskflow_api ALTER TABLE DISABLE RLS → denegado', `ALTER TABLE issue DISABLE ROW LEVEL SECURITY`, '42501');
  await expectError(db, 'taskflow_api DROP POLICY → denegado', `DROP POLICY "taskflow_api_all" ON issue`, '42501');
  await expectError(db, 'taskflow_api CREATE POLICY → denegado', `CREATE POLICY p ON issue FOR SELECT TO anon USING (true)`, '42501');
  await expectError(db, 'taskflow_api DROP TABLE → denegado', `DROP TABLE notification`, '42501');
  await expectError(db, 'taskflow_api TRUNCATE → denegado', `TRUNCATE issue_comment`, '42501');
  // PostgreSQL no da error si quien hace GRANT no tiene "grant option": avisa y no
  // concede nada. Se comprueba el EFECTO, no el error.
  try {
    await db.query(`GRANT SELECT ON issue TO anon`);
  } catch {
    // también sería aceptable que fallara
  }
  record('taskflow_api GRANT SELECT a anon → no concede nada (sin grant option)',
    (await scalar(db, `SELECT has_table_privilege('anon','public.issue','SELECT')`)) === false);
  record('current_user es taskflow_api durante las pruebas', (await scalar(db, `SELECT current_user::text`)) === 'taskflow_api');
  await expectError(db, 'taskflow_api CREATE ROLE → denegado', `CREATE ROLE intruso`, '42501');
  await expectError(db, 'taskflow_api SELECT auth.users → denegado', `SELECT * FROM auth.users`, '42501');
  await expectError(db, 'taskflow_api SELECT _prisma_migrations → denegado', `SELECT * FROM _prisma_migrations`, '42501');

} finally {
  await backToOwner(db);
}
await db.close();

// ---------------------------------------------------------------------------
// 7. Atomicidad: una migración que falla al final no deja objetos a medias
// ---------------------------------------------------------------------------
setSection('Atomicidad');
{
  const work = mkdtempSync(join(tmpdir(), 'ensayo-0001-'));
  try {
    const migs = join(work, 'migrations');
    cpSync(migrationDir, migs, { recursive: true });
    writeFileSync(join(migs, '20261214000000_init', 'migration.sql'),
      migrationSql + '\n-- Fallo provocado por el ensayo\nSELECT 1 / 0;\n');
    const config = join(work, 'prisma.config.mjs');
    writeFileSync(config, `export default ${JSON.stringify({
      schema: join(dbPkg, 'schema.prisma'),
      migrations: { path: migs },
      datasource: { url: LOCAL_URL },
    })};\n`);
    const db2 = await freshDb();
    const res = await serve(db2, () => prisma(['migrate', 'deploy'], { configPath: config }));
    record('migrate deploy con fallo al final → termina con error', res.code !== 0, lastLines(res.out, 3));
    const left = (await db2.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`)).rows.map((r) => r.tablename);
    record('ninguna tabla de la aplicación quedó creada (todo o nada)', left.length === 0, left.join(', ') || 'ninguna');
    const pol = await scalar(db2, `SELECT count(*)::int FROM pg_policies`);
    record('ninguna política quedó creada', pol === 0);
    const hist = (await db2.query(`SELECT migration_name, finished_at, rolled_back_at, logs IS NOT NULL AS has_logs FROM _prisma_migrations`)).rows;
    record('_prisma_migrations registra el intento fallido (bloquea nuevos deploy hasta resolverlo)', hist.length === 1 && hist[0].finished_at === null, JSON.stringify(hist));
    await db2.close();
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Resumen
// ---------------------------------------------------------------------------
const failed = results.filter((r) => !r.pass);
console.log(`\nResultado: ${results.length - failed.length}/${results.length} comprobaciones OK, ${failed.length} fallidas, ${warnings.length} avisos.`);
const outPath = process.argv[2];
if (outPath) {
  writeFileSync(outPath, JSON.stringify({ fecha: new Date().toISOString(), cli, results, warnings }, null, 2));
  console.log(`Detalle: ${pathToFileURL(resolve(outPath)).href}`);
}
process.exit(failed.length === 0 ? 0 : 1);
