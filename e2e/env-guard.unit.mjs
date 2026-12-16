// node --test e2e/env-guard.unit.mjs (npm run test:e2e:guard). Valores ficticios: nada real.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertIsolatedEnv, PRODUCTION_REF } from './env-guard.mjs';

const STG = 'abcdefghijklmnopqrst';
const staging = (over = {}) => ({
  E2E_BASE_URL: 'http://localhost:3000', E2E_EMAIL: 'e2e@example.com', E2E_PASSWORD: 'x',
  SUPABASE_PROJECT_REF: STG, NEXT_PUBLIC_SUPABASE_URL: `https://${STG}.supabase.co`, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
  DATABASE_URL: `postgresql://postgres.${STG}:pw@aws-0-x.pooler.supabase.com:6543/postgres`,
  NEXT_PUBLIC_API_URL: 'http://localhost:5000', ...over,
});
const stack = (over = {}) => ({
  E2E_BASE_URL: 'http://localhost:3000', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_API_URL: 'http://localhost:5000',
  SUPABASE_LOCAL_AUTH_URL: 'http://127.0.0.1:54321/auth/v1', DATABASE_URL: 'postgresql://u:p@127.0.0.1:54322/postgres', ...over,
});

test('staging válido pasa', () => assert.doesNotThrow(() => assertIsolatedEnv('staging', staging(), [])));
test('staging con el ref de producción falla aunque no haya .env locales', () => {
  assert.throws(() => assertIsolatedEnv('staging', staging({
    SUPABASE_PROJECT_REF: PRODUCTION_REF, NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_REF}.supabase.co`,
  }), []), /PRODUCCIÓN/);
});
test('staging con un ref de producción leído de los .env locales falla', () => {
  assert.throws(() => assertIsolatedEnv('staging', staging(), [STG]), /PRODUCCIÓN/);
});
test('staging: web y API en proyectos distintos falla', () => {
  assert.throws(() => assertIsolatedEnv('staging', staging({ NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_REF}.supabase.co` }), []));
});
test('staging: DATABASE_URL de otro proyecto falla', () => {
  assert.throws(() => assertIsolatedEnv('staging', staging({ DATABASE_URL: `postgresql://postgres.${PRODUCTION_REF}:pw@h/postgres` }), []), /DATABASE_URL/);
});
test('staging: cualquier variable heredada con el ref de producción falla', () => {
  assert.throws(() => assertIsolatedEnv('staging', staging({ OTRA: `https://${PRODUCTION_REF}.supabase.co` }), []), /OTRA/);
});
test('staging: faltan variables', () => assert.throws(() => assertIsolatedEnv('staging', staging({ E2E_PASSWORD: '' }), []), /E2E_PASSWORD/));
test('staging: API remota o issuer local falla', () => {
  assert.throws(() => assertIsolatedEnv('staging', staging({ NEXT_PUBLIC_API_URL: 'https://api.example.com' }), []));
  assert.throws(() => assertIsolatedEnv('staging', staging({ SUPABASE_LOCAL_AUTH_URL: 'http://127.0.0.1:54321/auth/v1' }), []));
});
test('stack válido pasa y uno con Supabase cloud falla', () => {
  assert.doesNotThrow(() => assertIsolatedEnv('stack', stack(), []));
  assert.throws(() => assertIsolatedEnv('stack', stack({ X: 'https://otro.supabase.co' }), []), /cloud/);
  assert.throws(() => assertIsolatedEnv('stack', stack({ DATABASE_URL: 'postgresql://u:p@db.example.com/postgres' }), []), /DATABASE_URL/);
});
test('modo desconocido falla', () => assert.throws(() => assertIsolatedEnv('prod', {}, [])));
