#!/usr/bin/env node
/**
 * Prueba de punta a punta del flujo offline, en un SANDBOX temporal (copia de
 * schema.prisma, migrations/ y schema-snapshots/). No modifica archivos del repositorio
 * ni se conecta a ninguna base que no sea PGlite en memoria.
 *
 * Uso: node packages/db/scripts/migraciones/probar-flujo.mjs
 *
 * Escenarios:
 *   1. Reglas de la guardia: cada regla detecta su caso; SQL limpio no da hallazgos.
 *   2. Flujo feliz: cambio de schema (tabla nueva) -> nueva-migracion -> revisar (borrador)
 *      -> sellar -> revisar OK -> verificar-pglite OK (incluida la ruta incremental).
 *   3. Sabotaje semántico: una migración que borra un CHECK, desactiva RLS y concede a anon
 *      es detectada por verificar-pglite (catálogo), aunque se salte la guardia.
 *   4. Migración sellada modificada -> revisar falla.
 *   5. schema.prisma con cambios sin migración -> revisar falla.
 *   6. prisma.config.ts rechaza MIGRATE_DATABASE_URL == DATABASE_URL y el rol taskflow_api.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, cpSync, rmSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB_PKG, reporter } from './lib.mjs';
import { reviewMigrationSql } from './revisar-migraciones.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const r = reporter();

function run(cmd, env = {}) {
  return new Promise((done) => {
    const child = spawn(cmd, { cwd: DB_PKG, shell: true, env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => done({ code, out }));
  });
}
const script = (name, args = '') => `node "${join(here, name)}" ${args}`;

// ---------------------------------------------------------------------------
// 1. Reglas
// ---------------------------------------------------------------------------
r.section('1. Reglas de la guardia (revisar-migraciones.mjs)');
const cases = [
  ['R1', 'ALTER TABLE "profile" DROP CONSTRAINT "profile_id_auth_users_fkey";'],
  ['R1', 'ALTER TABLE issue DROP CONSTRAINT IF EXISTS issue_priority_check;'],
  ['R2', 'ALTER TABLE "notification" DISABLE ROW LEVEL SECURITY;'],
  ['R3', 'DROP POLICY "taskflow_api_all" ON "issue";'],
  ['R4', 'GRANT SELECT ON TABLE public.workspace TO anon;'],
  ['R4', 'CREATE POLICY p ON public.issue FOR SELECT TO authenticated USING (true);'],
  ['R5', 'REVOKE DELETE ON TABLE public.issue FROM taskflow_api;'],
  ['R6', 'DROP TABLE "workspace_member";'],
  ['R6', 'TRUNCATE public.issue;'],
  ['R7', 'ALTER TABLE "workspace_member" DROP COLUMN "role";'],
  ['R7', 'ALTER TABLE "issue" ALTER COLUMN "priority" SET DATA TYPE TEXT;'],
  ['R8', 'CREATE TABLE "nueva" ("id" UUID NOT NULL, CONSTRAINT "nueva_pkey" PRIMARY KEY ("id"));'],
  ['R9', 'UPDATE auth.users SET email = NULL;'],
  ['R10', 'CREATE TABLE x (id int); COMMIT; SELECT 1;'],
  ['R10', 'BEGIN;\nCREATE INDEX CONCURRENTLY i ON issue (title);\nCOMMIT;'],
  ['R10', 'ALTER TABLE "issue" ADD COLUMN "nota" TEXT;'],
  ['R10', 'BEGIN;\nALTER TABLE "issue" ADD COLUMN "nota" TEXT;\nCOMMIT;\nALTER TABLE "issue" ADD COLUMN "otra" TEXT;'],
  ['R11', 'CREATE ROLE intruso LOGIN;'],
];
for (const [rule, sql] of cases) {
  const f = reviewMigrationSql(sql);
  r.ok(`${rule} detecta: ${sql.slice(0, 70)}`, f.some((x) => x.regla === rule && x.nivel === 'error'), f.map((x) => `${x.regla}/${x.nivel}`).join(', '));
}
const clean = `BEGIN;
CREATE TABLE "nueva" ("id" UUID NOT NULL, CONSTRAINT "nueva_pkey" PRIMARY KEY ("id"));
REVOKE ALL ON TABLE public."nueva" FROM anon, authenticated;
ALTER TABLE public."nueva" ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."nueva" TO taskflow_api;
CREATE POLICY "taskflow_api_all" ON public."nueva" AS PERMISSIVE FOR ALL TO taskflow_api USING (true) WITH CHECK (true);
ALTER TABLE "issue" ADD COLUMN "nota" TEXT;
COMMIT;`;
const cleanFindings = reviewMigrationSql(clean);
r.ok('SQL correcto (tabla nueva protegida + columna nueva) no da hallazgos', cleanFindings.length === 0, JSON.stringify(cleanFindings));
const overridden = reviewMigrationSql('-- revisado-manual: R6 tabla obsoleta aprobada en revisión X\nBEGIN;\nDROP TABLE "notification";\nCOMMIT;');
r.ok('-- revisado-manual: R6 <motivo> convierte el error en aviso registrado', overridden.length === 1 && overridden[0].nivel === 'aviso');

// ---------------------------------------------------------------------------
// Sandbox
// ---------------------------------------------------------------------------
const sandbox = mkdtempSync(join(tmpdir(), 'flujo-migraciones-'));
const env = { MIGRACIONES_SANDBOX: sandbox };
try {
  cpSync(join(DB_PKG, 'schema.prisma'), join(sandbox, 'schema.prisma'));
  cpSync(join(DB_PKG, 'migrations'), join(sandbox, 'migrations'), { recursive: true });
  cpSync(join(DB_PKG, 'schema-snapshots'), join(sandbox, 'schema-snapshots'), { recursive: true });

  // -------------------------------------------------------------------------
  // 2. Flujo feliz
  // -------------------------------------------------------------------------
  r.section('2. Flujo completo con una tabla nueva (sandbox)');
  appendFileSync(join(sandbox, 'schema.prisma'), `
model PruebaFlujo {
  id         String   @id @db.Uuid
  issue_id   String   @db.Uuid
  nota       String
  created_at DateTime @default(now()) @db.Timestamptz(3)

  @@index([issue_id])
  @@map("prueba_flujo")
}
`);
  const gen = await run(script('nueva-migracion.mjs', 'prueba_flujo'), env);
  r.ok('nueva-migracion.mjs crea la migración (BORRADOR) con plantilla de seguridad',
    gen.code === 0 && /BORRADOR/.test(gen.out) && /prueba_flujo/.test(gen.out), gen.out.trim().split('\n').slice(0, 3).join(' | '));
  const created = readdirSync(join(sandbox, 'migrations')).filter((n) => n.endsWith('_prueba_flujo'))[0];
  const genSql = created ? readFileSync(join(sandbox, 'migrations', created, 'migration.sql'), 'utf8') : '';
  r.ok('migration.sql: BEGIN/COMMIT, CREATE TABLE de Prisma y bloque RLS/REVOKE/GRANT/POLICY',
    /^BEGIN;$/m.test(genSql) && /^COMMIT;$/m.test(genSql) && /CREATE TABLE "prueba_flujo"/.test(genSql)
      && /ENABLE ROW LEVEL SECURITY/.test(genSql) && /CREATE POLICY/.test(genSql));
  const again = await run(script('nueva-migracion.mjs', 'otra'), env);
  r.ok('no se puede crear otra migración mientras haya un BORRADOR', again.code !== 0 && /BORRADOR/.test(again.out));

  const rev1 = await run(script('revisar-migraciones.mjs'), env);
  r.ok('revisar: el BORRADOR sin sellar es error', rev1.code === 1 && /BORRADOR sin sellar/.test(rev1.out));
  const seal = await run(script('revisar-migraciones.mjs', `--sellar ${created}`), env);
  r.ok('revisar --sellar sella la migración', seal.code === 0 && /SELLADA/.test(seal.out), lastLine(seal.out));
  const rev2 = await run(script('revisar-migraciones.mjs'), env);
  r.ok('revisar después de sellar: 0 errores', rev2.code === 0 && /0 error/.test(rev2.out), lastLine(rev2.out));
  const ver = await run(script('verificar-pglite.mjs'), env);
  r.ok('verificar-pglite: cadena 0001 + nueva OK (desde cero, idempotente, incremental, invariantes, sin drift)',
    ver.code === 0 && /aplica solo/.test(ver.out) && /prueba_flujo: RLS/.test(ver.out), lastLine(ver.out));

  // -------------------------------------------------------------------------
  // 3. Sabotaje que se salta la guardia: lo detecta el catálogo
  // -------------------------------------------------------------------------
  r.section('3. Sabotaje semántico detectado por verificar-pglite');
  const sab = join(sandbox, 'migrations', '29990101000000_sabotaje');
  mkdirSync(sab);
  writeFileSync(join(sab, 'migration.sql'), [
    'ALTER TABLE "issue" DROP CONSTRAINT "issue_priority_check";',
    'ALTER TABLE "notification" DISABLE ROW LEVEL SECURITY;',
    'GRANT SELECT ON TABLE public."workspace" TO anon;',
    'ALTER TABLE "profile" DROP CONSTRAINT "profile_id_auth_users_fkey";',
  ].join('\n'));
  const verSab = await run(script('verificar-pglite.mjs'), env);
  for (const [label, re] of [
    ['CHECK de priority eliminado', /FALLA CHECK issue_priority_check/],
    ['RLS desactivado en notification', /FALLA notification:.*RLS desactivado/],
    ['SELECT concedido a anon en workspace', /FALLA workspace:.*anon: SELECT/],
    ['FK profile -> auth.users eliminada', /FALLA FK profile_id_auth_users_fkey/],
  ]) r.ok(`detecta: ${label}`, verSab.code === 1 && re.test(verSab.out));
  const revSab = await run(script('revisar-migraciones.mjs', '--rapido'), env);
  r.ok('la guardia estática también la rechaza (R1, R2, R4 y sin registrar)',
    revSab.code === 1 && /R1:/.test(revSab.out) && /R2:/.test(revSab.out) && /R4:/.test(revSab.out) && /no está registrada/.test(revSab.out));
  rmSync(sab, { recursive: true, force: true });

  // -------------------------------------------------------------------------
  // 4. Migración sellada modificada
  // -------------------------------------------------------------------------
  r.section('4. Inmutabilidad de migraciones selladas');
  const initFile = join(sandbox, 'migrations', '20261214000000_init', 'migration.sql');
  writeFileSync(initFile, readFileSync(initFile, 'utf8').replace(/\r?\n/g, '\r\n'));
  const revCrlf = await run(script('revisar-migraciones.mjs', '--rapido'), env);
  r.ok('convertir 0001 a CRLF (checkout con core.autocrlf) NO cuenta como modificación', revCrlf.code === 0 && /coincide con el sello/.test(revCrlf.out));
  cpSync(join(DB_PKG, 'migrations', '20261214000000_init', 'migration.sql'), initFile);
  appendFileSync(join(sandbox, 'migrations', '20261214000000_init', 'migration.sql'), '\n-- edición posterior\n');
  const revTamper = await run(script('revisar-migraciones.mjs', '--rapido'), env);
  r.ok('editar 0001 sellada es error', revTamper.code === 1 && /CAMBIÓ después de sellada/.test(revTamper.out));
  cpSync(join(DB_PKG, 'migrations', '20261214000000_init', 'migration.sql'), join(sandbox, 'migrations', '20261214000000_init', 'migration.sql'));

  // -------------------------------------------------------------------------
  // 5. Cambios de schema sin migración
  // -------------------------------------------------------------------------
  r.section('5. schema.prisma con cambios sin migración');
  appendFileSync(join(sandbox, 'schema.prisma'), '\nmodel SinMigrar {\n  id String @id @db.Uuid\n  @@map("sin_migrar")\n}\n');
  const revPending = await run(script('revisar-migraciones.mjs'), env);
  r.ok('revisar detecta cambios sin migración', revPending.code === 1 && /cambios SIN migración/.test(revPending.out));
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// 6. Protecciones de prisma.config.ts (validate no se conecta a ninguna base)
// ---------------------------------------------------------------------------
r.section('6. Separación de credenciales en prisma.config.ts');
const fake = 'postgresql://postgres.ref:x@127.0.0.1:1/postgres';
const same = await run('npx prisma validate', { MIGRATE_DATABASE_URL: fake, DATABASE_URL: fake });
r.ok('rechaza MIGRATE_DATABASE_URL == DATABASE_URL', same.code !== 0 && /son iguales/.test(same.out));
const apiRole = await run('npx prisma validate', { MIGRATE_DATABASE_URL: 'postgresql://taskflow_api.ref:x@127.0.0.1:1/postgres', DATABASE_URL: '' });
r.ok('rechaza el rol taskflow_api en MIGRATE_DATABASE_URL', apiRole.code !== 0 && /taskflow_api/.test(apiRole.out));
const okCfg = await run('npx prisma validate', { MIGRATE_DATABASE_URL: fake, DATABASE_URL: 'postgresql://taskflow_api.ref:y@127.0.0.1:1/postgres' });
r.ok('acepta credenciales separadas', okCfg.code === 0 && /is valid/.test(okCfg.out));

function lastLine(out) {
  return out.trim().split('\n').filter(Boolean).at(-1) ?? '';
}

process.exit(r.summary() ? 1 : 0);
