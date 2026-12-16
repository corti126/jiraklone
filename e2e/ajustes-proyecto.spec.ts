import { expect, test } from '@playwright/test';

/**
 * Ajustes del proyecto contra la API y Supabase reales (solo stack local o staging):
 * aviso al cerrar el detalle con cambios sin guardar, archivar y restaurar un issue,
 * columnas (agregar, renombrar, reordenar, borrar) y archivar el proyecto.
 * Crea su propio workspace "Ajustes E2E <fecha>" (no hay endpoint para borrarlo).
 */
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.describe('Ajustes del proyecto', () => {
  test.skip(!email || !password, 'Falta E2E_EMAIL / E2E_PASSWORD (cuenta de prueba confirmada)');

  test('columnas, archivados y archivar proyecto', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('pageerror', (e) => consoleErrors.push(e.message));
    const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');

    await page.goto('/login');
    await page.getByLabel('Email').fill(email!);
    await page.getByLabel('Contraseña').fill(password!);
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.getByRole('button', { name: 'Nuevo workspace' }).click();
    await page.getByLabel('Nombre').fill(`Ajustes E2E ${stamp}`);
    await page.getByRole('button', { name: 'Crear', exact: true }).click();
    await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/);
    const workspaceUrl = page.url();

    await page.getByRole('button', { name: 'Nuevo proyecto' }).click();
    await page.getByLabel('Nombre').fill('Proyecto ajustes');
    await page.getByLabel('Clave').fill('AJE');
    await page.getByRole('button', { name: 'Crear proyecto' }).click();
    await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
    await page.getByRole('button', { name: /Crear To Do/ }).click();
    const todo = page.getByTestId('column-To Do');
    await todo.getByRole('button', { name: 'Agregar issue en To Do' }).click();
    await todo.getByLabel('Título del nuevo issue').fill('Issue a archivar');
    await todo.getByRole('button', { name: 'Crear', exact: true }).click();
    const card = todo.getByRole('article', { name: /AJE-1/ });
    await expect(card).toBeVisible();

    // Cerrar el detalle con una descripción sin guardar pide confirmación; Cancelar conserva el texto.
    await card.click();
    const drawer = page.getByRole('dialog', { name: 'Issue AJE-1' });
    await drawer.getByLabel('Descripción').fill('Borrador sin guardar');
    await drawer.getByRole('button', { name: 'Cerrar' }).click();
    const discard = page.getByRole('alertdialog', { name: 'Descartar cambios' });
    await expect(discard).toBeVisible();
    await discard.getByRole('button', { name: 'Cancelar' }).click();
    await expect(drawer.getByLabel('Descripción')).toHaveValue('Borrador sin guardar');

    // Archivar el issue (OWNER) y restaurarlo desde los ajustes.
    await drawer.getByRole('button', { name: 'Archivar' }).click();
    await page.getByRole('alertdialog', { name: 'Archivar AJE-1' }).getByRole('button', { name: 'Archivar' }).click();
    await expect(drawer).toBeHidden();
    await expect(todo.getByRole('article')).toHaveCount(0);

    await page.getByRole('button', { name: 'Ajustes del proyecto' }).click();
    const settings = page.getByRole('dialog', { name: 'Ajustes del proyecto' });
    const archived = settings.locator('section', { has: page.getByRole('heading', { name: 'Issues archivados' }) });
    await expect(archived.getByText('Issue a archivar')).toBeVisible();
    await archived.getByRole('button', { name: 'Restaurar' }).click();
    await expect(archived.getByText('No hay issues archivados.')).toBeVisible();

    // Columnas: agregar, renombrar, subir y borrar.
    await settings.getByLabel('Nombre de la nueva columna').fill('QA');
    await settings.getByRole('button', { name: 'Agregar' }).click();
    await expect(settings.getByLabel('Nombre de la columna QA')).toBeVisible();
    await settings.getByLabel('Nombre de la columna QA').fill('Revisión');
    await settings.getByLabel('Nombre de la columna QA').press('Enter');
    await expect(settings.getByLabel('Nombre de la columna Revisión')).toBeVisible();
    await settings.getByRole('button', { name: 'Subir Revisión' }).click();
    await expect(settings.getByRole('button', { name: 'Bajar Revisión' })).toBeEnabled();
    await expect(settings.getByRole('button', { name: 'Bajar Done' })).toBeDisabled(); // Done quedó última
    await settings.getByRole('button', { name: 'Borrar Revisión' }).click();
    await page.getByRole('alertdialog', { name: 'Borrar la columna Revisión' }).getByRole('button', { name: 'Borrar columna' }).click();
    await expect(settings.getByLabel('Nombre de la columna Revisión')).toHaveCount(0);

    // Una columna con issues activos no se borra (409 explicado).
    await settings.getByRole('button', { name: 'Borrar To Do' }).click();
    await page.getByRole('alertdialog', { name: 'Borrar la columna To Do' }).getByRole('button', { name: 'Borrar columna' }).click();
    await expect(settings.getByText(/movelos a otra columna/)).toBeVisible();

    await settings.getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByTestId('column-To Do').getByRole('article', { name: /AJE-1/ })).toBeVisible();

    // Móvil (375 px): los ajustes entran sin scroll horizontal.
    await page.setViewportSize({ width: 375, height: 740 });
    await page.getByRole('button', { name: 'Ajustes del proyecto' }).click();
    await expect(settings).toBeVisible();
    const overflow = await settings.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: 'e2e/capturas/11-ajustes-proyecto-mobile.png' });

    // Archivar el proyecto vuelve al resumen del workspace y el proyecto ya no aparece.
    await settings.getByRole('button', { name: 'Archivar proyecto' }).click();
    await page.getByRole('alertdialog', { name: 'Archivar Proyecto ajustes' }).getByRole('button', { name: 'Archivar proyecto' }).click();
    await expect(page).toHaveURL(workspaceUrl);
    await expect(page.getByText('Sin proyectos todavía')).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});
