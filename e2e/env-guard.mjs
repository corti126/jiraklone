// Guardas de entorno del E2E. Funciones puras (sin process.env ni archivos) para poder probarlas
// con `npm run test:e2e:guard`. Las usa e2e/playwright.base.ts antes de levantar web y API.

/** Ref del Supabase de producción. No es secreto: es parte de la URL pública del proyecto y ya está
 *  en apps/api/.env.example y render.yaml. Constante para que la guarda funcione sin los .env locales (CI). */
export const PRODUCTION_REF = 'sppvxfdocxfyqznbvhss';

export const AUTH_VARS = ['E2E_EMAIL', 'E2E_PASSWORD', 'E2E_REGISTER_EMAIL'];
const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];
const REF_PATTERN = /^[a-z0-9]{20}$/;

const hostOf = (v) => { try { return new URL(v).hostname; } catch { return ''; } };
const isLoopback = (v) => LOOPBACK.includes(hostOf(v));

/** Falla si algún valor menciona un ref de producción (URLs de API, DB, pooler, Studio...). */
function assertNoProductionValue(env, prodRefs) {
  for (const [k, v] of Object.entries(env)) {
    if (v && prodRefs.some((r) => v.includes(r))) throw new Error(`${k} apunta al Supabase de producción: el E2E se cancela.`);
  }
}

/**
 * Valida el entorno que heredan Playwright, la web y la API. Lanza un Error (nunca solo avisa).
 * - stack: todo a loopback y ningún host de Supabase cloud.
 * - staging: un proyecto Supabase cloud distinto de producción, con web y API locales.
 */
export function assertIsolatedEnv(mode, env, prodRefs) {
  const refs = [...new Set([PRODUCTION_REF, ...prodRefs])];
  if (mode === 'stack') {
    for (const k of ['E2E_BASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_API_URL', 'SUPABASE_LOCAL_AUTH_URL', 'DATABASE_URL']) {
      if (!env[k] || !isLoopback(env[k])) throw new Error(`${k} no apunta a localhost/127.0.0.1: el E2E local no corre contra otro entorno.`);
    }
    for (const [k, v] of Object.entries(env)) {
      if (v && /supabase\.(co|com)\b/.test(v)) throw new Error(`${k} apunta a Supabase cloud: el E2E local se cancela.`);
    }
  } else if (mode === 'staging') {
    const missing = ['E2E_EMAIL', 'E2E_PASSWORD', 'SUPABASE_PROJECT_REF', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'DATABASE_URL']
      .filter((k) => !env[k]?.trim());
    if (missing.length) throw new Error(`Faltan variables de staging: ${missing.join(', ')} (ver e2e/.env.staging.example).`);
    const ref = env.SUPABASE_PROJECT_REF.trim();
    if (!REF_PATTERN.test(ref)) throw new Error('SUPABASE_PROJECT_REF de staging no tiene formato de ref de Supabase.');
    if (refs.includes(ref)) throw new Error('SUPABASE_PROJECT_REF es el proyecto de PRODUCCIÓN: el E2E de staging se cancela.');
    if (hostOf(env.NEXT_PUBLIC_SUPABASE_URL) !== `${ref}.supabase.co`) {
      throw new Error('NEXT_PUBLIC_SUPABASE_URL no es https://<SUPABASE_PROJECT_REF>.supabase.co: web y API usarían proyectos distintos.');
    }
    if (!env.DATABASE_URL.includes(ref)) throw new Error('DATABASE_URL no corresponde al proyecto de staging (debe contener su ref).');
    if (env.SUPABASE_LOCAL_AUTH_URL) throw new Error('SUPABASE_LOCAL_AUTH_URL debe estar vacía en staging.');
    for (const k of ['E2E_BASE_URL', 'NEXT_PUBLIC_API_URL']) {
      if (!env[k] || !isLoopback(env[k])) throw new Error(`${k} debe apuntar a localhost: web y API se levantan en local contra staging.`);
    }
  } else {
    throw new Error(`Modo de E2E desconocido: ${mode}`);
  }
  assertNoProductionValue(env, refs);
}
