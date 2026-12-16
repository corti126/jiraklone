import { defineConfig, devices } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { assertIsolatedEnv, AUTH_VARS } from './env-guard.mjs';

/**
 * Config compartida de Playwright. Tres modos:
 * - default (playwright.config.ts): sin sesión y con API simulada. Nunca corre las pruebas autenticadas.
 * - stack (playwright.local.config.ts): e2e/.env.stack.local, que genera `npm run e2e:local:setup`;
 *   web, API y cuenta de prueba contra el Supabase LOCAL (Docker).
 * - staging (playwright.staging.config.ts): e2e/.env.staging.local, escrito a mano; web y API locales
 *   contra un proyecto Supabase de staging. Ver docs/E2E-SUPABASE-LOCAL.md.
 * stack y staging nunca reutilizan servidores ya abiertos: uno levantado a mano leería
 * apps/web/.env.local y apps/api/.env (producción).
 */
export type E2EMode = 'default' | 'stack' | 'staging';

const readEnv = (f: string) => (existsSync(f) ? parseEnv(readFileSync(f, 'utf8')) : {});

/** Refs de Supabase que usan la web y la API cuando arrancan con sus .env de siempre (producción). */
function localProductionRefs(): string[] {
  const api = readEnv('apps/api/.env');
  const web = readEnv('apps/web/.env.local');
  let webHost = '';
  try { webHost = web.NEXT_PUBLIC_SUPABASE_URL ? new URL(web.NEXT_PUBLIC_SUPABASE_URL).hostname : ''; } catch { /* URL inválida: sin ref */ }
  const refs = [api.SUPABASE_PROJECT_REF, webHost.endsWith('.supabase.co') ? webHost.split('.')[0] : ''];
  return [...new Set(refs.map((r) => r?.trim()).filter((r): r is string => !!r))];
}

export function e2eConfig(envFile: string, mode: E2EMode = 'default') {
  const isolated = mode !== 'default';
  if (isolated) {
    const hint = mode === 'stack' ? 'corré primero "npm run e2e:local:setup"' : 'copiá e2e/.env.staging.example y completalo';
    if (!existsSync(envFile)) throw new Error(`Falta ${envFile}: ${hint}.`);
    // Las variables del archivo pisan a las del proceso; después se valida todo lo que heredan web, API y tests.
    Object.assign(process.env, parseEnv(readFileSync(envFile, 'utf8')));
    if (mode === 'staging') delete process.env.E2E_REGISTER_EMAIL; // el alta real no corre en staging
    assertIsolatedEnv(mode, process.env, localProductionRefs());
  } else {
    if (existsSync(envFile)) process.loadEnvFile(envFile);
    // Web y API arrancan con sus .env de siempre (producción) o reutilizan un servidor abierto a mano:
    // las pruebas autenticadas escribirían datos reales. Se quitan sus credenciales y quedan omitidas.
    if (AUTH_VARS.some((k) => process.env[k])) {
      for (const k of AUTH_VARS) delete process.env[k];
      console.warn('[e2e] Pruebas autenticadas omitidas en la config por defecto. Usá npm run test:e2e:local o test:e2e:staging.');
    }
  }

  // Un valor vacío (E2E_BASE_URL= en e2e/.env) cuenta como no definido: con ?? quedaba '' y
  // page.goto('/login') fallaba con 'Cannot navigate to invalid URL'.
  const baseURL = process.env.E2E_BASE_URL?.trim() || 'http://localhost:3000';
  new URL(baseURL); // falla temprano y con un mensaje claro si la URL es inválida
  const local = baseURL.startsWith('http://localhost');

  return defineConfig({
    testDir: './e2e', // rutas relativas al archivo de config de la raíz
    timeout: 60_000,
    expect: { timeout: 15_000 },
    fullyParallel: false,
    workers: 1,
    reporter: [['list'], ['html', { open: 'never', outputFolder: 'e2e/report' }]],
    outputDir: 'e2e/results',
    use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure', locale: 'es-AR' },
    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
    // En local levanta (o reutiliza, solo en default) la API y la web en modo dev.
    webServer: local
      ? [
          // En stack/staging la API corre con tsx (dev) para no depender de un dist/ compilado antes.
          { command: `npm run ${isolated ? 'dev' : 'start'} -w @taskflow/api`, url: 'http://localhost:5000/health', reuseExistingServer: !isolated, timeout: 120_000 },
          { command: 'npm run dev -w @taskflow/web', url: baseURL, reuseExistingServer: !isolated, timeout: 180_000 },
        ]
      : undefined,
  });
}
