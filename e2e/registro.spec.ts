import { expect, test } from '@playwright/test';

/**
 * Registro de una cuenta nueva hasta la pantalla "Revisá tu email".
 * La confirmación del email NO se automatiza: requiere leer una bandeja real y la
 * confirmación sigue activa en producción. Por eso este test solo corre si se define
 * E2E_REGISTER_EMAIL (cada corrida crea un usuario sin confirmar y envía un email).
 */
const registerEmail = process.env.E2E_REGISTER_EMAIL;

test('registro: validaciones del formulario', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('Email').fill('no-es-un-email');
  await page.getByLabel('Contraseña', { exact: true }).fill('corta');
  await page.getByLabel('Repetir contraseña').fill('otra');
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByText('Ingresá tu nombre.')).toBeVisible();
  await expect(page.getByText('Ingresá un email válido.')).toBeVisible();
  await expect(page.getByText('Mínimo 8 caracteres.')).toBeVisible();
  await expect(page.getByText('Las contraseñas no coinciden.')).toBeVisible();
});

test('registro: cuenta nueva queda pendiente de confirmación', async ({ page }) => {
  test.skip(!registerEmail, 'E2E_REGISTER_EMAIL no definido: no se crean cuentas en Supabase');
  const password = `E2e-${crypto.randomUUID()}`;
  await page.goto('/register');
  await page.getByLabel('Nombre').fill('Cuenta E2E');
  await page.getByLabel('Email').fill(registerEmail!);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByLabel('Repetir contraseña').fill(password);
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByRole('heading', { name: 'Revisá tu email' })).toBeVisible();
});

test('rutas protegidas redirigen a /login sin sesión', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
});
