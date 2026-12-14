#!/usr/bin/env node
/**
 * Operaciones contra el proyecto Supabase real. Nunca imprime credenciales.
 *
 *   node packages/db/scripts/operaciones/supabase.mjs leer                     (solo lectura, rol de migración)
 *   node packages/db/scripts/operaciones/supabase.mjs crear-rol --autorizado   (ESCRITURA: rol taskflow_api)
 *   node packages/db/scripts/operaciones/supabase.mjs verificar                (solo lectura: invariantes de 0001)
 *   node packages/db/scripts/operaciones/supabase.mjs probar-api               (como taskflow_api; sin escrituras efectivas)
 *
 * Credenciales (gitignored, nunca en el repo):
 *   packages/db/.env  → MIGRATE_DATABASE_URL (postgres, Supavisor modo sesión 5432)
 *   apps/api/.env     → DATABASE_URL (taskflow_api)
 * La contraseña de taskflow_api se envía como verificador SCRAM-SHA-256 calculado aquí:
 * el texto plano no viaja ni queda en los logs del servidor.
 */
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { API_ROLE, checkInvariants, reporter, scalar } from '../migraciones/lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

function envFrom(file, key) {
  const path = join(ROOT, file);
  if (!existsSync(path)) throw new Error(`Falta ${file} (con ${key}).`);
  const line = readFileSync(path, 'utf8').split(/\r?\n/).find((l) => l.startsWith(`${key}=`));
  if (!line) throw new Error(`${file} no define ${key}.`);
  return line.slice(key.length + 1).trim().replace(/^["']|["']$/g, '');
}

/** URL → config de pg. sslmode=require = cifrado como libpq (el CA de Supabase no está en el store de Node). */
function pgConfig(url) {
  const u = new URL(url);
  if (!/supabase\.(co|com)$/.test(u.hostname)) throw new Error(`Host inesperado: ${u.hostname}`);
  if (u.searchParams.get('sslmode') === 'require' && !u.searchParams.has('uselibpqcompat')) u.searchParams.set('uselibpqcompat', 'true');
  return { connectionString: u.toString(), application_name: 'jiraklone-ops' };
}
const describe = (url) => { const u = new URL(url); return `${decodeURIComponent(u.username)}@${u.hostname}:${u.port}`; };

async function withClient(url, fn) {
  const c = new pg.Client(pgConfig(url));
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

function scramVerifier(password) {
  const salt = randomBytes(16);
  const iterations = 4096;
  const salted = pbkdf2Sync(password.normalize('NFKC'), salt, iterations, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}

const cmd = process.argv[2];
const migrateUrl = () => envFrom('packages/db/.env', 'MIGRATE_DATABASE_URL');
const apiUrl = () => envFrom('apps/api/.env', 'DATABASE_URL');

if (cmd === 'leer') {
  const url = migrateUrl();
  console.log(`Conexión (solo lectura): ${describe(url)}`);
  await withClient(url, async (c) => {
    await c.query('BEGIN READ ONLY');
    const q = async (sql, p) => (await c.query(sql, p)).rows;
    console.log('version:', await scalar(c, 'SHOW server_version'));
    console.log('usuario:', JSON.stringify((await q(`SELECT current_user, rolsuper, rolbypassrls, rolcreaterole FROM pg_roles WHERE rolname = current_user`))[0]));
    console.log('REFERENCES sobre auth.users:', await scalar(c, `SELECT has_table_privilege(current_user, 'auth.users', 'REFERENCES')`));
    console.log('roles:', JSON.stringify(await q(`SELECT rolname, rolcanlogin, rolbypassrls FROM pg_roles WHERE rolname IN ('anon','authenticated',$1) ORDER BY 1`, [API_ROLE])));
    console.log('tablas en public:', JSON.stringify((await q(`SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p') ORDER BY 1`)).map((r) => r.relname)));
    console.log('event triggers:', JSON.stringify(await q(`SELECT evtname, evtevent, evtfoid::regproc::text AS fn, evtenabled FROM pg_event_trigger ORDER BY 1`)));
    console.log('default privileges en public:', JSON.stringify(await q(`SELECT pg_get_userbyid(defaclrole) AS owner, defaclobjtype AS tipo, defaclacl::text AS acl FROM pg_default_acl WHERE defaclnamespace='public'::regnamespace`)));
    console.log('max_connections:', await scalar(c, 'SHOW max_connections'));
    await c.query('ROLLBACK');
  });
} else if (cmd === 'crear-rol') {
  if (!process.argv.includes('--autorizado')) throw new Error('Escritura remota: requiere --autorizado (autorización explícita del usuario).');
  const url = migrateUrl();
  const apiPassword = decodeURIComponent(new URL(apiUrl()).password);
  if (apiPassword.length < 24) throw new Error('La contraseña de DATABASE_URL debe tener al menos 24 caracteres.');
  const roleSql = readFileSync(join(ROOT, 'packages/db/scripts/operaciones/01-crear-rol-taskflow-api.sql'), 'utf8');
  console.log(`Conexión (ESCRITURA): ${describe(url)}`);
  await withClient(url, async (c) => {
    await c.query('BEGIN');
    const exists = await scalar(c, 'SELECT count(*)::int FROM pg_roles WHERE rolname = $1', [API_ROLE]);
    if (exists) console.log(`${API_ROLE} ya existe: solo se actualiza la contraseña.`);
    else await c.query(roleSql);
    await c.query(`ALTER ROLE ${API_ROLE} PASSWORD ${c.escapeLiteral(scramVerifier(apiPassword))}`);
    await c.query('COMMIT');
    console.log(JSON.stringify((await c.query(`SELECT rolname, rolcanlogin, rolsuper, rolbypassrls, rolinherit, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = $1`, [API_ROLE])).rows[0]));
  });
} else if (cmd === 'verificar') {
  const url = migrateUrl();
  console.log(`Conexión (solo lectura): ${describe(url)}`);
  const r = reporter();
  await withClient(url, async (c) => {
    await c.query('BEGIN READ ONLY');
    const hist = (await c.query(`SELECT migration_name, finished_at IS NOT NULL AS ok, rolled_back_at IS NULL AS vigente, applied_steps_count FROM public._prisma_migrations ORDER BY started_at`)).rows;
    r.ok('_prisma_migrations: todas terminadas y vigentes', hist.length > 0 && hist.every((h) => h.ok && h.vigente), JSON.stringify(hist));
    const n = await scalar(c, `SELECT count(*)::int FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND relname <> '_prisma_migrations'`);
    r.ok('11 tablas de la aplicación', n === 11, String(n));
    const idx = await scalar(c, `SELECT count(*)::int FROM pg_indexes WHERE schemaname='public'`);
    const fks = await scalar(c, `SELECT count(*)::int FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace`);
    r.info(`índices: ${idx}; FK: ${fks}`);
    await checkInvariants(c, r);
    await c.query('ROLLBACK');
  });
  process.exit(r.summary() ? 1 : 0);
} else if (cmd === 'probar-api') {
  const url = apiUrl();
  console.log(`Conexión como rol de la API: ${describe(url)}`);
  const r = reporter();
  await withClient(url, async (c) => {
    r.ok('current_user = taskflow_api', (await scalar(c, 'SELECT current_user')) === API_ROLE);
    r.ok('puede leer public.workspace (GRANT + política)', Number.isInteger(await scalar(c, 'SELECT count(*)::int FROM public.workspace')));
    for (const [label, sql] of [
      ['no puede crear tablas (sin DDL)', 'CREATE TABLE public.tf_probe (id int)'],
      ['no puede leer auth.users', 'SELECT 1 FROM auth.users LIMIT 1'],
      ['no puede leer _prisma_migrations', 'SELECT 1 FROM public._prisma_migrations LIMIT 1'],
      ['no puede desactivar RLS', 'ALTER TABLE public.workspace DISABLE ROW LEVEL SECURITY'],
    ]) {
      await c.query('BEGIN');
      let denied = false;
      try { await c.query(sql); } catch (e) { denied = e.code === '42501' || /permission denied|must be owner/.test(e.message); }
      await c.query('ROLLBACK');
      r.ok(label, denied);
    }
  });
  process.exit(r.summary() ? 1 : 0);
} else {
  console.log('Uso: supabase.mjs leer | crear-rol --autorizado | verificar | probar-api');
  process.exit(2);
}
