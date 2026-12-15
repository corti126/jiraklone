import type { RequestHandler } from 'express';

/**
 * Límite de peticiones por ventana fija, por usuario autenticado (req.userId). Se
 * aplica después de verificar el JWT: detrás del proxy de Render la IP puede ser
 * compartida entre usuarios, y un token nuevo no debe reiniciar el contador.
 *
 * shortcut: contadores en memoria de un solo proceso (Render corre una instancia);
 * pasar a un store compartido (Redis) si la API escala a varias instancias.
 */
export function rateLimit(max: number, windowMs: number): RequestHandler {
  const hits = new Map<string, { count: number; reset: number }>();
  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 50_000) {
      for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
      if (hits.size > 50_000) hits.clear(); // tokens basura en masa: no crecer sin límite
    }
    const key = (req as { userId?: string }).userId ?? `ip:${req.ip}`;
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
      return res.status(429).json({ error: 'Too many requests', detail: 'Try again later' });
    }
    next();
  };
}
