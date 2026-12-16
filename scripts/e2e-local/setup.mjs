#!/usr/bin/env node
/**
 * Prepara el Supabase LOCAL (Supabase CLI + Docker) para el E2E autenticado:
 *   1. Genera una clave ES256 local (supabase/signing_keys.json) si falta: la API solo acepta ES256 vía JWKS.
 *   2. `supabase start`.
 *   3. Crea el rol taskflow_api y aplica las migraciones con `prisma migrate deploy` (mismo camino que producción).
 *   4. Crea la cuenta de prueba confirmada.
 *   5. Escribe e2e/.env.stack.local (ignorado por git) con todo lo que necesitan web, API y Playwright.
 *
 * Nunca lee ni usa credenciales de producción; aborta si algo no apunta a loopback.
 * Uso: npm run e2e:local:setup   (idempotente: se puede correr varias veces)
 */
import { execSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import pg from 'pg';

const ENV_OUT = 'e2e/.env.stack.local';
const KEYS = 'supabase/signing_keys.json';

const run = (cmd, opts = {}) => execSync(cmd, { stdio: 'inherit', ...opts });
const isLoopback = (u) => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(u).hostname);

// 1. Clave de firma local (mismo formato que `supabase gen signing-key --algorithm ES256`)
if (!existsSync(KEYS)) {
  const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
  const key = { kty: 'EC', kid: randomUUID(), use: 'sig', key_ops: ['sign', 'verify'], alg: 'ES256', ext: true, ...jwk };
  writeFileSync(KEYS, JSON.stringify([key], null, 2));
  console.log(`Clave ES256 local creada en ${KEYS}`);
}

// 2. Stack local
run('npx supabase start');
const status = parseEnv(execSync('npx supabase status -o env', { encoding: 'utf8' }));
const apiUrl = status.API_URL;
const dbUrl = status.DB_URL;
const anonKey = status.ANON_KEY;
const serviceKey = status.SERVICE_ROLE_KEY;
if (!apiUrl || !dbUrl || !anonKey || !serviceKey) throw new Error('`supabase status -o env` no devolvió API_URL/DB_URL/ANON_KEY/SERVICE_ROLE_KEY');
if (!isLoopback(apiUrl) || !isLoopback(dbUrl)) throw new Error(`El stack no es local (${new URL(apiUrl).host}); abortando.`);

// Valores del .env previo: la contraseña de la cuenta y la del rol siguen valiendo entre corridas.
const prev = existsSync(ENV_OUT) ? parseEnv(readFileSync(ENV_OUT, 'utf8')) : {};
const apiRolePassword = (prev.DATABASE_URL && decodeURIComponent(new URL(prev.DATABASE_URL).password)) || randomBytes(18).toString('base64url');

// 3. Rol de la API + migraciones
const client = new pg.Client({ connectionString: dbUrl });
await client.connect();
await client.query(`DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'taskflow_api') THEN
    CREATE ROLE taskflow_api LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;`);
await client.query(`ALTER ROLE taskflow_api PASSWORD '${apiRolePassword}'`); // base64url: sin comillas
await client.end();

const apiDbUrl = new URL(dbUrl);
apiDbUrl.username = 'taskflow_api';
apiDbUrl.password = apiRolePassword;
// DATABASE_URL vacía: prisma.config.ts compara ambas URLs y no debe heredar la de otro lado.
run('npx prisma migrate deploy', { cwd: 'packages/db', env: { ...process.env, MIGRATE_DATABASE_URL: dbUrl, DATABASE_URL: '' } });

// 4. Cuenta de prueba
const email = prev.E2E_EMAIL || 'e2e@jiraklone.test';
const password = prev.E2E_PASSWORD || randomBytes(12).toString('base64url');
const res = await fetch(`${apiUrl}/auth/v1/admin/users`, {
  method: 'POST',
  headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password, email_confirm: true }),
});
if (!res.ok && res.status !== 422) throw new Error(`No se pudo crear la cuenta de prueba: ${res.status} ${await res.text()}`);
if (!res.ok) {
  // Ya existía (p. ej. se borró e2e/.env.stack.local): se le fija la contraseña nueva en la base local.
  const admin = new pg.Client({ connectionString: dbUrl });
  await admin.connect();
  await admin.query("UPDATE auth.users SET encrypted_password = extensions.crypt($1, extensions.gen_salt('bf')) WHERE email = $2", [password, email]);
  await admin.end();
}
console.log(res.ok ? `Cuenta de prueba creada: ${email}` : `Cuenta de prueba ya existía (contraseña actualizada): ${email}`);

// 5. Entorno para web + API + Playwright
const web = 'http://localhost:3000';
const vars = {
  E2E_BASE_URL: web,
  E2E_EMAIL: email,
  E2E_PASSWORD: password,
  NODE_ENV: 'development',
  PORT: '5000',
  CORS_ALLOWED_ORIGINS: web,
  DATABASE_URL: apiDbUrl.toString(),
  SUPABASE_LOCAL_AUTH_URL: `${apiUrl}/auth/v1`,
  NEXT_PUBLIC_APP_URL: web,
  NEXT_PUBLIC_API_URL: 'http://localhost:5000',
  NEXT_PUBLIC_SUPABASE_URL: apiUrl,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
};
writeFileSync(ENV_OUT, `# Generado por scripts/e2e-local/setup.mjs. Solo Supabase local; no commitear.\n${Object.entries(vars).map(([k, v]) => `${k}=${v}`).join('\n')}\n`);
console.log(`\nListo: ${ENV_OUT}. Corré: npm run test:e2e:local`);
