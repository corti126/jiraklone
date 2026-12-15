import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';

// Credenciales de la cuenta de prueba: e2e/.env (ignorado por git; ver e2e/.env.example).
if (existsSync('e2e/.env')) process.loadEnvFile('e2e/.env');

// Un valor vacío (E2E_BASE_URL= en e2e/.env) cuenta como no definido: con ?? quedaba '' y
// page.goto('/login') fallaba con 'Cannot navigate to invalid URL'.
const baseURL = process.env.E2E_BASE_URL?.trim() || 'http://localhost:3000';
new URL(baseURL); // falla temprano y con un mensaje claro si la URL es inválida
const local = baseURL.startsWith('http://localhost');

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'e2e/report' }]],
  outputDir: 'e2e/results',
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure', locale: 'es-AR' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // En local levanta (o reutiliza) la API compilada y la web en modo dev.
  webServer: local
    ? [
        { command: 'npm run start -w @taskflow/api', url: 'http://localhost:5000/health', reuseExistingServer: true, timeout: 120_000 },
        { command: 'npm run dev -w @taskflow/web', url: baseURL, reuseExistingServer: true, timeout: 180_000 },
      ]
    : undefined,
});
