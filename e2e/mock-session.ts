import { Page } from '@playwright/test';

/**
 * Sesión falsa para las pruebas con API simulada: Supabase queda bloqueado y supabase-js lee
 * un token falso de localStorage. No inicia sesión ni toca datos reales.
 */
export async function useFakeSession(page: Page, me: { id: string; email: string }) {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600 * 24;
  const access_token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: me.id, email: me.email, exp, aud: 'authenticated' })}.firma`;
  const session = {
    access_token, refresh_token: 'refresh-falso', token_type: 'bearer', expires_in: 86400, expires_at: exp,
    user: { id: me.id, email: me.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
  };
  await page.route(/supabase\.(co|in)/, (r) => r.abort());
  await page.addInitScript((s) => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      return /^sb-.*-auth-token$/.test(key) ? JSON.stringify(s) : get.call(this, key);
    };
  }, session);
}
