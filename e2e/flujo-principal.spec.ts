import { expect, Page, test } from '@playwright/test';

/**
 * Flujo principal contra la API y Supabase reales:
 * login → workspace → proyecto → columnas → issue → mover (drag & drop) → recargar →
 * comentario → resumen del workspace → vista mobile.
 * Requiere una cuenta de prueba confirmada (E2E_EMAIL / E2E_PASSWORD en e2e/.env).
 * Cada corrida crea un workspace "E2E <fecha>" propio de esa cuenta (no hay endpoint para borrarlo).
 * Falla si la página registra errores de consola o excepciones no capturadas.
 */
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

// Capturas para revisión visual (e2e/capturas, ignorado por git).
const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/capturas/${name}.png`, fullPage: true });

test.describe('Flujo principal', () => {
  test.skip(!email || !password, 'Falta E2E_EMAIL / E2E_PASSWORD (cuenta de prueba confirmada)');

  test('login, workspace, proyecto, issue y Kanban', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));

    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');

    // Login
    await page.goto('/login');
    await page.getByLabel('Email').fill(email!);
    await page.getByLabel('Contraseña').fill(password!);
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Hola');

    // Workspace
    await page.getByRole('button', { name: 'Nuevo workspace' }).click();
    await page.getByLabel('Nombre').fill(`E2E ${stamp}`);
    await page.getByRole('button', { name: 'Crear', exact: true }).click();
    await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`E2E ${stamp}`);
    await expect(page.getByText('Sin proyectos todavía')).toBeVisible();
    await shot(page, '1-workspace-vacio');

    // Proyecto
    await page.getByRole('button', { name: 'Nuevo proyecto' }).click();
    await page.getByLabel('Nombre').fill('Proyecto E2E');
    await page.getByLabel('Clave').fill('E2E');
    await page.getByRole('button', { name: 'Crear proyecto' }).click();
    await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
    const boardUrl = page.url();
    await expect(page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('link', { name: /Proyecto E2E/ })).toBeVisible();

    // Columnas por defecto
    await page.getByRole('button', { name: /Crear To Do/ }).click();
    const todo = page.getByTestId('column-To Do');
    const inProgress = page.getByTestId('column-In Progress');
    await expect(inProgress).toBeVisible();
    await expect(page.getByTestId('column-Done')).toBeVisible();

    // Issue (alta rápida en To Do)
    await todo.getByRole('button', { name: 'Agregar issue en To Do' }).click();
    await todo.getByLabel('Título del nuevo issue').fill('Issue creado por E2E');
    await todo.getByLabel('Prioridad').selectOption('high');
    await todo.getByRole('button', { name: 'Crear', exact: true }).click();
    const card = todo.getByRole('article', { name: /E2E-1: Issue creado por E2E/ });
    await expect(card).toBeVisible();

    // Mover a In Progress (drag & drop) y comprobar que persiste
    const moved = page.waitForResponse((r) => r.request().method() === 'PATCH' && /\/issues\//.test(r.url()));
    await card.dragTo(inProgress);
    expect((await moved).status()).toBe(200);
    await page.reload();
    await expect(page.getByTestId('column-In Progress').getByRole('article', { name: /E2E-1/ })).toBeVisible();
    await expect(page.getByTestId('column-To Do').getByRole('article')).toHaveCount(0);
    await shot(page, '2-kanban');

    // Detalle: comentario publicado (aparece en la lista y el campo queda vacío)
    await page.getByRole('article', { name: /E2E-1/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Issue E2E-1' });
    await expect(drawer.getByText('Todavía no hay comentarios.')).toBeVisible();
    await expect(drawer.getByLabel('Estado')).toHaveValue(/[0-9a-f-]{36}/);
    const posted = page.waitForResponse((r) => r.request().method() === 'POST' && /\/comments$/.test(r.url()));
    await drawer.getByLabel('Nuevo comentario').fill('Comentario E2E');
    await drawer.getByRole('button', { name: 'Comentar' }).click();
    expect((await posted).status()).toBe(201);
    await expect(drawer.locator('.tf-comment-body', { hasText: 'Comentario E2E' })).toBeVisible();
    await expect(drawer.getByLabel('Nuevo comentario')).toHaveValue('');
    await drawer.getByRole('tab', { name: 'Actividad' }).click();
    await expect(drawer.getByText(/comentó en este issue/)).toBeVisible();
    await expect(drawer.getByText(/movió a In Progress este issue/)).toBeVisible();
    await shot(page, '3-detalle-issue');
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(page).not.toHaveURL(/[?&]issue=/);

    // Resumen del workspace con datos
    await page.getByRole('link', { name: 'Inicio', exact: true }).click();
    await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/);
    const projects = page.locator('section', { has: page.getByRole('heading', { name: 'Proyectos' }) });
    await expect(projects.getByRole('link', { name: /Proyecto E2E/ })).toBeVisible();
    const activity = page.locator('section', { has: page.getByRole('heading', { name: 'Actividad reciente' }) });
    await expect(activity.getByText(/comentó en/)).toBeVisible();
    await expect(activity.getByRole('link', { name: /E2E-1/ }).first()).toBeVisible();
    await shot(page, '4-resumen-workspace');

    // Labels: crear en "Miembros y labels" y asignar desde el detalle del issue
    await page.getByRole('link', { name: /^Miembros/ }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Miembros y labels');
    await expect(page.getByRole('table')).toContainText('Propietario');
    await page.getByLabel('Nombre de la label').fill('Bug');
    await page.getByRole('button', { name: 'Crear', exact: true }).click();
    await expect(page.locator('section', { has: page.getByRole('heading', { name: 'Labels' }) }).getByText('Bug')).toBeVisible();
    await shot(page, '4b-miembros-labels');
    await page.goto(boardUrl);
    // Migas de pan en escritorio: jerarquía completa
    const crumbs = page.getByRole('navigation', { name: 'Migas de pan' });
    await expect(crumbs.getByRole('link', { name: 'Workspaces' })).toBeVisible();
    await expect(crumbs.getByRole('link', { name: `E2E ${stamp}` })).toBeVisible();
    await expect(crumbs.getByText('Proyecto E2E', { exact: true })).toBeVisible();
    await page.getByRole('article', { name: /E2E-1/ }).click();
    // Foco: entra al panel, Shift+Tab no lo saca y al cerrar vuelve a la tarjeta
    const labelDrawer = page.getByRole('dialog', { name: 'Issue E2E-1' });
    await expect(labelDrawer).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(labelDrawer.locator(':focus')).toHaveCount(1);
    const labelPut = page.waitForResponse((r) => r.request().method() === 'PUT' && /\/labels$/.test(r.url()));
    await page.getByRole('dialog', { name: 'Issue E2E-1' }).getByRole('button', { name: 'Bug' }).click();
    expect((await labelPut).status()).toBe(200);
    // Cerrar el panel quita ?issue= con una navegación del cliente: esperarla antes de recargar,
    // o la recarga vuelve a abrir el panel desde la URL.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Issue E2E-1' })).toBeHidden();
    await expect(page.getByRole('article', { name: /E2E-1/ })).toBeFocused();
    await expect(page).not.toHaveURL(/[?&]issue=/);
    await page.reload();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('article', { name: /E2E-1/ }).getByText('Bug')).toBeVisible();

    // Archivar un issue (OWNER): desaparece y no vuelve al recargar
    const todoCol = page.getByTestId('column-To Do');
    await todoCol.getByRole('button', { name: 'Agregar issue en To Do' }).click();
    await todoCol.getByLabel('Título del nuevo issue').fill('Issue para archivar');
    await todoCol.getByRole('button', { name: 'Crear', exact: true }).click();
    const toArchive = page.getByRole('article', { name: /E2E-2: Issue para archivar/ });
    await expect(toArchive).toBeVisible();
    // Filtro por label (client-side): con E2E-1 (Bug) y E2E-2 (sin labels)
    await page.getByLabel('Filtrar por label').selectOption({ label: 'Bug' });
    await expect(page.getByRole('article', { name: /E2E-1/ })).toBeVisible();
    await expect(toArchive).toHaveCount(0);
    await page.getByRole('button', { name: 'Limpiar filtros' }).click();
    await expect(page.getByLabel('Filtrar por label')).toHaveValue('');
    await expect(page.getByRole('article')).toHaveCount(2);
    await toArchive.click();
    await page.getByRole('dialog', { name: 'Issue E2E-2' }).getByRole('button', { name: 'Archivar' }).click();
    await page.getByRole('alertdialog', { name: 'Archivar E2E-2' }).getByRole('button', { name: 'Archivar' }).click();
    await expect(toArchive).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Issue E2E-2' })).toBeHidden();
    await expect(page).not.toHaveURL(/[?&]issue=/);
    await page.reload();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('article', { name: /E2E-1/ })).toBeVisible();
    await expect(page.getByRole('article', { name: /E2E-2/ })).toHaveCount(0);
    await page.goto(boardUrl.replace(/\/p\/.*$/, ''));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`E2E ${stamp}`);

    // Mobile: resumen, menú lateral y tablero
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(activity.getByText(/comentó en/)).toBeVisible();
    // Menú cerrado: la barra lateral queda oculta (visibility: hidden), fuera del orden de tabulación
    // y del árbol accesible; por eso se verifica con toBeHidden y no midiendo su posición.
    const sidebar = page.getByRole('complementary', { name: 'Barra lateral' });
    const menuBtn = page.getByRole('button', { name: 'Menú' });
    await expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(sidebar).toBeHidden();
    await shot(page, '5-resumen-mobile');
    await menuBtn.click();
    await expect(menuBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('link', { name: 'Inicio', exact: true })).toBeInViewport();
    await expect.poll(async () => (await sidebar.boundingBox())?.x).toBe(0);
    await page.screenshot({ path: 'e2e/capturas/6-menu-mobile.png' });
    // Escape cierra el menú y devuelve el foco al botón que lo abrió
    await page.keyboard.press('Escape');
    await expect(sidebar).toBeHidden();
    await expect(menuBtn).toBeFocused();
    await expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
    await page.goto(boardUrl);
    await expect(page.getByTestId('column-In Progress').getByRole('article', { name: /E2E-1/ })).toBeVisible();
    // Migas de pan en móvil: por diseño solo queda visible la última (el proyecto actual)
    await expect(crumbs.getByText('Proyecto E2E', { exact: true })).toBeVisible();
    await expect(crumbs.getByRole('link', { name: 'Workspaces', includeHidden: true })).toBeHidden();
    await expect(crumbs.getByRole('link', { name: `E2E ${stamp}`, includeHidden: true })).toBeHidden();
    await shot(page, '7-kanban-mobile');

    expect(consoleErrors, 'errores de consola').toEqual([]);
  });
});
