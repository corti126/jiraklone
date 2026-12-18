import { expect, Page, Route, test } from '@playwright/test';
import { useFakeSession } from './mock-session';

/**
 * Panel de detalle de issues con la API simulada (page.route): no inicia sesión ni toca datos reales.
 * Supabase queda bloqueado; la sesión es un token falso en localStorage que solo lee supabase-js.
 */
const W = '11111111-1111-4111-8111-111111111111';
const P = '22222222-2222-4222-8222-222222222222';
const S1 = '33333333-3333-4333-8333-333333333331';
const S2 = '33333333-3333-4333-8333-333333333332';
const I1 = '44444444-4444-4444-8444-444444444444';
const ME = { id: '55555555-5555-4555-8555-555555555555', email: 'owner@example.com', full_name: 'Owner Test' };
const now = new Date().toISOString();

test.skip(!(process.env.E2E_BASE_URL?.trim() || 'http://localhost:3000').startsWith('http://localhost'), 'API simulada solo en local');

interface MockState { comments: { id: string; content: string; createdAt: string; is_edited: boolean; author: typeof ME }[]; issue: Record<string, unknown> }

async function mockApi(page: Page, opts: { delayComment?: number; failTitle?: boolean; failMove?: boolean } = {}) {
  const state: MockState = {
    comments: [],
    issue: { id: I1, issue_number: 1, title: 'Issue simulado', description: 'Descripción inicial', status_id: S1, assignee_id: null, priority: 'medium', is_active: true, createdAt: now, updatedAt: now, resolved_at: null },
  };
  const calls = { postComment: 0, patch: 0 };
  await useFakeSession(page, ME);

  const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('http://localhost:5000/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const m = req.method();
    const ws = `/api/workspaces/${W}`;
    const pr = `${ws}/projects/${P}`;
    if (path === '/api/auth/me') return json(route, { user: ME });
    if (path === '/api/notifications') return json(route, { notifications: [], unread: 0 });
    if (path === '/api/workspaces' && m === 'POST') return json(route, { error: 'Invalid name', detail: 'Max 100 characters' }, 400);
    if (path === `${ws}/projects` && m === 'POST') return json(route, { error: 'Invalid project key', detail: 'x' }, 400);
    if (path === `${ws}/summary`) {
      return json(route, { totals: { projects: 1, issues: 1, open: 1, done: 0, members: 1, assigned_to_me: 0 }, by_priority: {}, projects: [{ id: P, name: 'Proyecto simulado', project_key: 'SIM', total: 1, done: 0 }], my_issues: [], activity: [] });
    }
    if (path === '/api/workspaces') return json(route, { workspaces: [{ id: W, name: 'WS simulado', slug: 'ws', user_role: 'OWNER' }] });
    if (path === ws) return json(route, { workspace: { name: 'WS simulado' }, user_role: 'OWNER' });
    if (path === `${ws}/projects`) return json(route, { projects: [{ id: P, name: 'Proyecto simulado', project_key: 'SIM' }] });
    if (path === pr) return json(route, { project: { name: 'Proyecto simulado', project_key: 'SIM' } });
    if (path === `${pr}/statuses`) return json(route, { statuses: [{ id: S1, name: 'To Do', color: '#667085', position: 0 }, { id: S2, name: 'Done', color: '#079455', position: 1 }] });
    if (path === `${ws}/members`) return json(route, { members: [{ id: 'm1', user_id: ME.id, role: 'OWNER', joined_at: now, profile: ME }] });
    if (path === `${ws}/labels`) return json(route, { labels: [] });
    if (path === `${ws}/issue-labels`) return json(route, { items: [] });
    if (path === `${pr}/issues`) return json(route, { issues: [state.issue] });
    if (path === `${pr}/issues/${I1}/activity`) return json(route, { activity: [] });
    if (path === `${pr}/issues/${I1}/comments`) {
      if (m === 'POST') {
        calls.postComment++;
        if (opts.delayComment) await new Promise((res) => setTimeout(res, opts.delayComment));
        const content = (req.postDataJSON() as { content: string }).content;
        state.comments.push({ id: `c${state.comments.length + 1}`, content, createdAt: new Date().toISOString(), is_edited: false, author: ME });
        return json(route, { comment: state.comments.at(-1) }, 201);
      }
      return json(route, { comments: state.comments });
    }
    if (path === `${pr}/issues/${I1}` && m === 'DELETE') {
      state.issue = { ...state.issue, is_active: false };
      return json(route, { message: 'Issue archived' });
    }
    if (path === `${pr}/issues/${I1}` && m === 'PATCH') {
      calls.patch++;
      const body = req.postDataJSON() as Record<string, unknown>;
      if (opts.failTitle && 'title' in body) return json(route, { error: 'Insufficient permissions', detail: 'X cannot change issue title' }, 403);
      if (opts.failMove && 'status_id' in body) return json(route, { error: 'Insufficient permissions' }, 403);
      await new Promise((res) => setTimeout(res, 300)); // deja ver el estado "Guardando…"
      state.issue = { ...state.issue, ...body, updatedAt: new Date().toISOString() };
      return json(route, { issue: state.issue });
    }
    return json(route, { error: 'Not found' }, 404);
  });
  return calls;
}

const openDrawer = async (page: Page) => {
  await page.goto(`/w/${W}/p/${P}`);
  await page.getByRole('article', { name: /SIM-1/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Issue SIM-1' });
  await expect(drawer).toBeVisible();
  return drawer;
};

test('panel de issue: sin comentarios duplicados y con confirmación', async ({ page }) => {
  const calls = await mockApi(page, { delayComment: 600 });
  const drawer = await openDrawer(page);
  await expect(drawer.getByText('Todavía no hay comentarios.')).toBeVisible();

  const box = drawer.getByLabel('Nuevo comentario');
  await box.fill('Comentario simulado');
  await box.press('Control+Enter');
  await box.press('Control+Enter'); // segundo disparo mientras el primero está en curso
  await expect(drawer.getByRole('button', { name: 'Publicando…' })).toBeDisabled();
  await expect(drawer.getByRole('status')).toContainText('Comentario publicado');
  await expect(drawer.locator('.tf-comment-body', { hasText: 'Comentario simulado' })).toHaveCount(1);
  await expect(box).toHaveValue('');
  expect(calls.postComment).toBe(1);
  await page.screenshot({ path: 'e2e/capturas/8-detalle-simulado.png' });

  // Móvil: el panel ocupa el ancho sin scroll horizontal
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(drawer.getByLabel('Estado')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  expect(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: 'e2e/capturas/9-detalle-simulado-mobile.png', fullPage: true });
});

test('panel de issue: guardado de estado, pestañas, fechas y foco', async ({ page }) => {
  const calls = await mockApi(page);
  const drawer = await openDrawer(page);
  await expect(drawer).toBeFocused();

  // Estado: los controles se bloquean mientras guarda y luego se confirma
  await drawer.getByLabel('Estado').selectOption({ label: 'Done' });
  await expect(drawer.getByLabel('Prioridad')).toBeDisabled();
  await expect(drawer.getByRole('status')).toContainText('Estado actualizado');
  await expect(drawer.getByLabel('Prioridad')).toBeEnabled();
  await expect(drawer.getByLabel('Estado')).toHaveValue(S2);
  expect(calls.patch).toBe(1);

  // Pestañas con flechas (patrón tablist)
  const tabComments = drawer.getByRole('tab', { name: /Comentarios/ });
  await tabComments.focus();
  await page.keyboard.press('ArrowRight');
  const tabActivity = drawer.getByRole('tab', { name: 'Actividad' });
  await expect(tabActivity).toBeFocused();
  await expect(tabActivity).toHaveAttribute('aria-selected', 'true');
  await expect(drawer.getByRole('tabpanel', { name: 'Actividad' })).toBeVisible();
  await expect(drawer.getByLabel('Nuevo comentario')).toBeHidden(); // el panel de comentarios queda oculto
  await expect(drawer.getByText('Sin actividad registrada.')).toBeVisible();
  await page.keyboard.press('Home');
  await expect(tabComments).toBeFocused();
  await expect(drawer.getByLabel('Nuevo comentario')).toBeVisible();

  // Escape en el título descarta lo escrito sin guardar
  const title = drawer.getByLabel('Título');
  await title.fill('Título descartado');
  await title.press('Escape');
  await expect(title).toHaveValue('Issue simulado');
  await expect(drawer).toBeVisible();
  expect(calls.patch).toBe(1);

  // Fechas absolutas
  await expect(drawer.locator('dt', { hasText: 'Creado' })).toBeVisible();
  await expect(drawer.locator('dt', { hasText: 'Resuelto' })).toHaveCount(0);

  // Escape cierra y devuelve el foco a la tarjeta
  await drawer.getByRole('button', { name: 'Cerrar' }).focus();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(page.getByRole('article', { name: /SIM-1/ })).toBeFocused();
});

test('kanban: el foco vuelve a la tarjeta por id aunque cambie de columna y de título', async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto(`/w/${W}/p/${P}`);
  const card = page.locator(`[data-issue-id="${I1}"]`);
  await expect(card).toHaveCount(1);
  await card.focus();
  await page.keyboard.press('Enter'); // abrir con teclado
  const drawer = page.getByRole('dialog', { name: 'Issue SIM-1' });
  await expect(drawer).toBeFocused();

  const title = drawer.getByLabel('Título');
  await title.fill('Título cambiado');
  await title.press('Enter');
  await expect(drawer.getByRole('status')).toContainText('Título guardado');
  await drawer.getByLabel('Estado').selectOption({ label: 'Done' }); // la tarjeta se vuelve a montar en otra columna
  await expect(drawer.getByRole('status')).toContainText('Estado actualizado');
  expect(calls.patch).toBe(2);

  await drawer.getByRole('button', { name: 'Cerrar' }).focus();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(card).toHaveCount(1); // sin ids duplicados
  await expect(page.getByTestId('column-Done').locator(`[data-issue-id="${I1}"]`)).toBeFocused();
  await expect(card).toHaveAccessibleName('SIM-1: Título cambiado');
});

test('kanban: si la tarjeta ya no existe, el foco va al contenido principal', async ({ page }) => {
  await mockApi(page);
  const drawer = await openDrawer(page);
  page.on('dialog', () => { throw new Error('No debe usarse window.confirm'); });
  const archive = drawer.getByRole('button', { name: 'Archivar' });
  await archive.click();
  const confirm = page.getByRole('alertdialog', { name: 'Archivar SIM-1' });
  await expect(confirm).toHaveAccessibleDescription('Deja de aparecer en el tablero.');
  await expect(confirm.getByRole('button', { name: 'Cancelar' })).toBeFocused(); // foco en la opción segura
  await page.keyboard.press('Tab');
  await expect(confirm.getByRole('button', { name: 'Archivar' })).toBeFocused(); // el panel no le roba el foco
  await page.keyboard.press('Escape'); // cierra solo la confirmación
  await expect(confirm).toBeHidden();
  await expect(drawer).toBeVisible();
  await expect(archive).toBeFocused();
  await archive.click();
  await confirm.getByRole('button', { name: 'Archivar' }).click();
  await expect(drawer).toBeHidden();
  await expect(page.locator(`[data-issue-id="${I1}"]`)).toHaveCount(0);
  await expect(page.locator('#contenido')).toBeFocused();
});

test('kanban: "Mover a" mueve sin arrastrar, mantiene el foco y lo anuncia', async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto(`/w/${W}/p/${P}`);
  const move = page.getByLabel('Mover SIM-1 a');
  await move.focus();
  await move.selectOption({ label: 'Done' });
  const card = page.getByTestId('column-Done').locator(`[data-issue-id="${I1}"]`);
  await expect(card).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: 'SIM-1 movido a Done' })).toHaveCount(1);
  await expect(page.getByRole('dialog')).toHaveCount(0); // mover no abre el panel
  expect(calls.patch).toBe(1);
  // Espacio abre el panel desde la tarjeta
  await page.keyboard.press(' ');
  await expect(page.getByRole('dialog', { name: 'Issue SIM-1' })).toBeVisible();
});

test('panel de issue: fijar vencimiento lo guarda y la tarjeta lo muestra', async ({ page }) => {
  const calls = await mockApi(page);
  const drawer = await openDrawer(page);
  await drawer.getByLabel('Vencimiento').fill('2020-01-15');
  await expect(drawer.getByText('Vencimiento guardado')).toBeVisible();
  expect(calls.patch).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('article', { name: /SIM-1/ }).getByText(/Vencida/)).toBeVisible();
});

test('sidebar: "Nueva tarea" abre el alta rápida del proyecto y limpia ?new=1', async ({ page }) => {
  await mockApi(page);
  await page.goto(`/w/${W}/p/${P}`);
  const nav = page.getByRole('navigation', { name: 'Navegación principal' });
  await expect(nav.getByRole('link', { name: /Proyecto simulado/ })).toContainText('1'); // contador de abiertos
  await page.getByRole('link', { name: 'Nueva tarea' }).click();
  await expect(page.getByTestId('column-To Do').getByLabel('Título del nuevo issue')).toBeVisible();
  await expect(page).not.toHaveURL(/new=1/);
});

test('kanban: si falla el movimiento la tarjeta vuelve y el error nombra el issue', async ({ page }) => {
  await mockApi(page, { failMove: true });
  await page.goto(`/w/${W}/p/${P}`);
  await page.getByLabel('Mover SIM-1 a').selectOption({ label: 'Done' });
  await expect(page.locator('.tf-alert-error[role=alert]')).toContainText('No se pudo mover SIM-1: No tenés permisos para esta acción.');
  await expect(page.getByTestId('column-To Do').locator(`[data-issue-id="${I1}"]`)).toBeFocused();
  await expect(page.getByLabel('Mover SIM-1 a')).toHaveValue(S1);
  // El movimiento no bloquea el alta rápida
  await page.getByRole('button', { name: 'Agregar issue en To Do' }).click();
  await page.getByLabel('Título del nuevo issue').fill('Otro');
  await expect(page.getByRole('button', { name: 'Crear' })).toBeEnabled();
});

test('formularios: errores por campo accesibles en workspace y proyecto', async ({ page }) => {
  await mockApi(page);
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Nuevo workspace' }).click();
  const wsName = page.getByLabel('Nombre');
  await page.getByRole('button', { name: 'Crear', exact: true }).click();
  await expect(wsName).toHaveAttribute('aria-invalid', 'true');
  await expect(wsName).toHaveAccessibleDescription('Ingresá un nombre.');
  await expect(wsName).toBeFocused();
  await wsName.fill('Nombre');
  await page.getByRole('button', { name: 'Crear', exact: true }).click(); // la API simulada responde "Invalid name"
  await expect(wsName).toHaveAccessibleDescription('El nombre es demasiado largo (máximo 100 caracteres).');
  await expect(page.getByRole('dialog', { name: 'Nuevo workspace' })).toBeVisible(); // el error queda en el modal
  await page.keyboard.press('Escape'); // con autoFocus en el campo, el foco vuelve igual al botón que abrió el modal
  await expect(page.getByRole('dialog', { name: 'Nuevo workspace' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Nuevo workspace' })).toBeFocused();

  await page.goto(`/w/${W}`);
  await page.getByRole('button', { name: 'Nuevo proyecto' }).click();
  await page.getByLabel('Nombre').fill('Proyecto');
  const key = page.getByLabel('Clave');
  await key.fill('1AB');
  await page.getByRole('button', { name: 'Crear proyecto' }).click();
  await expect(key).toHaveAttribute('aria-invalid', 'true');
  await expect(key).toHaveAccessibleDescription(/empezar con una letra/);
  await expect(key).toBeFocused();
  await key.fill('WEB');
  await page.getByRole('button', { name: 'Crear proyecto' }).click(); // la API simulada responde "Invalid project key"
  await expect(key).toHaveAccessibleDescription(/empezar con una letra/);
  await expect(page.getByLabel('Nombre')).toHaveAttribute('aria-invalid', 'false');
});

test('panel de issue: si falla el guardado del título vuelve al valor anterior', async ({ page }) => {
  await mockApi(page, { failTitle: true });
  const drawer = await openDrawer(page);
  const title = drawer.getByLabel('Título');
  await title.fill('Título nuevo');
  await title.press('Enter');
  await expect(drawer.getByRole('alert')).toContainText('No tenés permisos para esta acción.');
  await expect(title).toHaveValue('Issue simulado');
  await drawer.getByRole('button', { name: 'Descartar error' }).click();
  await expect(drawer.getByRole('alert')).toHaveCount(0);
});
