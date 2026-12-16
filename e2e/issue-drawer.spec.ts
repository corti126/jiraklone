import { expect, Page, Route, test } from '@playwright/test';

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

function fakeSession() {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600 * 24;
  const access_token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: ME.id, email: ME.email, exp, aud: 'authenticated' })}.firma`;
  return {
    access_token, refresh_token: 'refresh-falso', token_type: 'bearer', expires_in: 86400, expires_at: exp,
    user: { id: ME.id, email: ME.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: now },
  };
}

interface MockState { comments: { id: string; content: string; createdAt: string; is_edited: boolean; author: typeof ME }[]; issue: Record<string, unknown> }

async function mockApi(page: Page, opts: { delayComment?: number; failTitle?: boolean } = {}) {
  const state: MockState = {
    comments: [],
    issue: { id: I1, issue_number: 1, title: 'Issue simulado', description: 'Descripción inicial', status_id: S1, assignee_id: null, priority: 'medium', is_active: true, createdAt: now, updatedAt: now, resolved_at: null },
  };
  const calls = { postComment: 0, patch: 0 };
  // Nada sale hacia Supabase: la sesión se resuelve desde localStorage.
  await page.route(/supabase\.(co|in)/, (r) => r.abort());
  await page.addInitScript((session) => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      return /^sb-.*-auth-token$/.test(key) ? JSON.stringify(session) : get.call(this, key);
    };
  }, fakeSession());

  const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('http://localhost:5000/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const m = req.method();
    const ws = `/api/workspaces/${W}`;
    const pr = `${ws}/projects/${P}`;
    if (path === '/api/auth/me') return json(route, { user: ME });
    if (path === '/api/notifications') return json(route, { notifications: [], unread: 0 });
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
    if (path === `${pr}/issues/${I1}` && m === 'PATCH') {
      calls.patch++;
      const body = req.postDataJSON() as Record<string, unknown>;
      if (opts.failTitle && 'title' in body) return json(route, { error: 'Insufficient permissions', detail: 'X cannot change issue title' }, 403);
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
