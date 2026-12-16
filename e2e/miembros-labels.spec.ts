import { expect, Page, Route, test } from '@playwright/test';
import { useFakeSession } from './mock-session';

/**
 * Formularios de "Miembros y labels" con la API simulada (page.route): validación por campo,
 * errores del servidor junto al campo, doble envío, confirmación al borrar y vista móvil.
 */
const W = '11111111-1111-4111-8111-111111111111';
const ME = { id: '55555555-5555-4555-8555-555555555555', email: 'owner@example.com', full_name: 'Owner Test' };
const now = new Date().toISOString();

test.skip(!(process.env.E2E_BASE_URL?.trim() || 'http://localhost:3000').startsWith('http://localhost'), 'API simulada solo en local');

async function mockApi(page: Page) {
  const members = [{ id: 'm1', user_id: ME.id, role: 'OWNER', joined_at: now, profile: ME }];
  const labels = [{ id: 'l1', name: 'Bug', color: '#ef4444' }];
  const calls = { postMember: 0, postLabel: 0, deleteLabel: 0 };
  await useFakeSession(page, ME);
  const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));
  await page.route('http://localhost:5000/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const m = req.method();
    const ws = `/api/workspaces/${W}`;
    if (path === '/api/auth/me') return json(route, { user: ME });
    if (path === '/api/notifications') return json(route, { notifications: [], unread: 0 });
    if (path === '/api/workspaces') return json(route, { workspaces: [{ id: W, name: 'WS simulado', slug: 'ws', user_role: 'OWNER' }] });
    if (path === `${ws}/projects`) return json(route, { projects: [] });
    if (path === ws) return json(route, { workspace: { name: 'WS simulado' }, user_role: 'OWNER' });
    if (path === `${ws}/members` && m === 'POST') {
      calls.postMember++;
      const { email, role } = req.postDataJSON() as { email: string; role: string };
      if (email === 'nadie@example.com') return json(route, { error: 'User not found', detail: 'No user with that email has signed in to JiraKlone yet' }, 404);
      if (email === 'owner@example.com') return json(route, { error: 'User already a member' }, 409);
      await wait(400); // deja ver "Agregando…" y probar el doble envío
      const id = `u${members.length + 1}`;
      members.push({ id: `m${members.length + 1}`, user_id: id, role, joined_at: now, profile: { id, email, full_name: 'Persona Nueva' } });
      return json(route, { member: members.at(-1) }, 201);
    }
    if (path === `${ws}/members`) return json(route, { members });
    if (path === `${ws}/labels` && m === 'POST') {
      calls.postLabel++;
      const { name, color } = req.postDataJSON() as { name: string; color: string };
      if (name === 'Carrera') return json(route, { error: 'Duplicate label', detail: 'A label with this name already exists' }, 409);
      await wait(400);
      labels.push({ id: `l${labels.length + 1}`, name, color });
      return json(route, { label: labels.at(-1) }, 201);
    }
    if (path === `${ws}/labels`) return json(route, { labels });
    if (path.startsWith(`${ws}/labels/`) && m === 'DELETE') {
      calls.deleteLabel++;
      labels.splice(labels.findIndex((l) => path.endsWith(`/${l.id}`)), 1);
      return json(route, { message: 'Label deleted' });
    }
    return json(route, { error: 'Not found' }, 404);
  });
  return calls;
}

test('miembros: errores por campo, sin doble envío y sin confirmar cuentas', async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto(`/w/${W}/settings`);
  const form = page.getByRole('form', { name: 'Agregar miembro' });
  const email = form.getByLabel('Email');
  const add = form.getByRole('button', { name: 'Agregar' });

  // Validación local: no llega a la API, el error queda junto al campo y el foco vuelve a él
  await add.click();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(email).toHaveAccessibleDescription(/Ingresá el email de la persona/);
  await expect(email).toBeFocused();
  await email.fill('ana@empresa');
  await email.press('Enter');
  await expect(form.getByText(/email válido/)).toBeVisible();
  expect(calls.postMember).toBe(0);

  // 404 del servidor: mensaje neutro y el valor ingresado se conserva
  await email.fill('nadie@example.com');
  await expect(email).toHaveAttribute('aria-invalid', 'false'); // editar limpia el error
  await add.click();
  await expect(email).toHaveAccessibleDescription(/Revisá que esté bien escrito/);
  await expect(page.getByText(/no hay ninguna cuenta/i)).toHaveCount(0);
  await expect(email).toHaveValue('nadie@example.com');

  // 409: ya es miembro, también junto al campo
  await email.fill('owner@example.com');
  await add.click();
  await expect(email).toHaveAccessibleDescription(/ya es miembro/);

  // Alta correcta con doble envío: una sola petición, estado de carga y aviso de éxito
  await email.fill('nueva@example.com');
  await form.getByLabel('Rol').selectOption('GUEST');
  await email.press('Enter');
  await email.press('Enter');
  await expect(form.getByRole('button', { name: 'Agregando…' })).toBeDisabled();
  await expect(page.getByRole('status')).toContainText('Miembro agregado.');
  await expect(page.getByRole('table')).toContainText('Persona Nueva');
  await expect(email).toHaveValue('');
  await expect(email).toBeFocused();
  expect(calls.postMember).toBe(3);
});

test('labels: validación, colores con teclado y borrado con confirmación', async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto(`/w/${W}/settings`);
  const form = page.getByRole('form', { name: 'Crear label' });
  const name = form.getByLabel('Nombre de la label');
  const create = form.getByRole('button', { name: 'Crear', exact: true });

  await create.click();
  await expect(name).toHaveAccessibleDescription('Ingresá un nombre para la label.');
  await name.fill(' bug ');
  await create.click();
  await expect(name).toHaveAccessibleDescription('Ya existe una label con ese nombre.'); // sin distinguir mayúsculas
  await name.fill('Carrera'); // duplicado que solo detecta el servidor
  await create.click();
  await expect(name).toHaveAccessibleDescription('Ya existe una label con ese nombre.');
  await expect(name).toHaveValue('Carrera');
  expect(calls.postLabel).toBe(1);

  // Colores: una sola parada de Tab y flechas para elegir
  const colors = form.getByRole('radiogroup', { name: 'Color' });
  await colors.getByRole('radio', { checked: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(colors.getByRole('radio', { name: 'Violeta' })).toBeFocused();
  await expect(colors.getByRole('radio', { name: 'Violeta' })).toHaveAttribute('aria-checked', 'true');
  await expect(colors.locator('[tabindex="0"]')).toHaveCount(1);

  await name.fill('Frontend');
  await name.press('Enter');
  await name.press('Enter');
  await expect(page.getByRole('status')).toContainText('Label creada.');
  await expect(page.getByText('Frontend', { exact: true })).toBeVisible();
  expect(calls.postLabel).toBe(2);

  // Borrar: Cancelar no borra; confirmar sí, con aviso
  await page.getByRole('button', { name: 'Borrar label Frontend' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Borrar label' });
  await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  expect(calls.deleteLabel).toBe(0);
  await page.getByRole('button', { name: 'Borrar label Frontend' }).click();
  await page.getByRole('alertdialog', { name: 'Borrar label' }).getByRole('button', { name: 'Borrar' }).click();
  await expect(page.getByRole('status')).toContainText('Label "Frontend" borrada.');
  await expect(page.getByText('Frontend', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Labels', exact: true })).toBeFocused(); // el foco no se pierde con la fila
  expect(calls.deleteLabel).toBe(1);

  // Móvil: sin scroll horizontal
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByRole('complementary', { name: 'Barra lateral' })).toBeHidden(); // menú cerrado tras la transición
  await expect(name).toBeInViewport({ ratio: 0.5 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: 'e2e/capturas/10-miembros-labels-mobile.png', fullPage: true });
});
