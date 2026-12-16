import { defineConfig, devices } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

/**
 * Config compartida de Playwright.
 * - stack=false (playwright.config.ts): e2e/.env, la web/API locales usan sus .env de siempre.
 * - stack=true (playwright.local.config.ts): e2e/.env.stack.local, que genera `npm run e2e:local:setup`
 *   y apunta web, API y cuenta de prueba al Supabase LOCAL. Nunca reutiliza servidores ya abiertos:
 *   uno levantado a mano leería apps/web/.env.local y apps/api/.env (producción).
 */
const readEnv = (f: string) => (existsSync(f) ? parseEnv(readFileSync(f, 'utf8')) : {});

/** Refs de Supabase de producción que usan la web y la API cuando arrancan con sus .env de siempre. */
function productionRefs(): string[] {
  const api = readEnv('apps/api/.env');
  const web = readEnv('apps/web/.env.local');
  const webHost = web.NEXT_PUBLIC_SUPABASE_URL ? new URL(web.NEXT_PUBLIC_SUPABASE_URL).hostname : '';
  const refs = [api.SUPABASE_PROJECT_REF, webHost.endsWith('.supabase.co') ? webHost.split('.')[0] : ''];
  return [...new Set(refs.map((r) => r?.trim()).filter((r): r is string => !!r))];
}

const AUTH_VARS = ['E2E_EMAIL', 'E2E_PASSWORD', 'E2E_REGISTER_EMAIL'];

export function e2eConfig(envFile: string, stack = false) {
  const prodRefs = productionRefs();
  if (stack) {
    if (!existsSync(envFile)) throw new Error(`Falta ${envFile}: corré primero "npm run e2e:local:setup".`);
    // Las variables del archivo pisan a las del proceso, y nada puede apuntar fuera de loopback.
    Object.assign(process.env, parseEnv(readFileSync(envFile, 'utf8')));
    for (const k of ['E2E_BASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_API_URL', 'SUPABASE_LOCAL_AUTH_URL', 'DATABASE_URL']) {
      const v = process.env[k];
      if (!v || !['127.0.0.1', 'localhost'].includes(new URL(v).hostname)) {
        throw new Error(`${k} no apunta a localhost/127.0.0.1: el E2E local no corre contra otro entorno.`);
      }
    }
    // Ningún valor que heredan web, API y tests puede mencionar el ref de producción ni un host de Supabase cloud.
    for (const [k, v] of Object.entries(process.env)) {
      if (v && (prodRefs.some((r) => v.includes(r)) || /supabase\.(co|com)\b/.test(v))) {
        throw new Error(`${k} apunta a Supabase de producción: el E2E local se cancela.`);
      }
    }
  } else {
    if (existsSync(envFile)) process.loadEnvFile(envFile);
    // Fuera del stack local, web y API usan los .env de producción (o el sitio desplegado): las pruebas
    // autenticadas escribirían datos reales. Se quitan las credenciales y esos specs quedan omitidos.
    const remote = !(process.env.E2E_BASE_URL?.trim() || 'http://localhost:3000').startsWith('http://localhost');
    if ((prodRefs.length > 0 || remote) && AUTH_VARS.some((k) => process.env[k])) {
      for (const k of AUTH_VARS) delete process.env[k];
      console.warn('[e2e] Se detectó el entorno de producción: pruebas autenticadas omitidas. Usá npm run test:e2e:local.');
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
    // En local levanta (o reutiliza, salvo en stack) la API y la web en modo dev.
    webServer: local
      ? [
          // En stack la API corre con tsx (dev) para no depender de un dist/ compilado antes.
          { command: `npm run ${stack ? 'dev' : 'start'} -w @taskflow/api`, url: 'http://localhost:5000/health', reuseExistingServer: !stack, timeout: 120_000 },
          { command: 'npm run dev -w @taskflow/web', url: baseURL, reuseExistingServer: !stack, timeout: 180_000 },
        ]
      : undefined,
  });
}
