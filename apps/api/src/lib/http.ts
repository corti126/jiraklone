import type { Response } from 'express';

/**
 * Respuesta de error de un catch de ruta. Los errores de datos de Prisma son del
 * cliente (valor demasiado largo, duplicado, referencia en uso), no un 500.
 */
export function sendError(res: Response, error: unknown) {
  const code = (error as { code?: unknown })?.code;
  const name = (error as { name?: unknown })?.name;
  if (code === 'P2000' || name === 'PrismaClientValidationError') {
    // Puede ser un dato del cliente o una consulta mal armada: dejar rastro en el log.
    console.warn('[api] entrada rechazada por Prisma:', code ?? name);
    return res.status(400).json({ error: 'Invalid input', detail: 'A value has the wrong type or is too long' });
  }
  if (code === 'P2002') return res.status(409).json({ error: 'Conflict', detail: 'A resource with these values already exists' });
  if (code === 'P2003') return res.status(409).json({ error: 'Conflict', detail: 'The resource is referenced by other data' });
  if (code === 'P2025') return res.status(404).json({ error: 'Not found' });
  console.error('[api] error interno:', error);
  return res.status(500).json({
    error: 'Internal server error',
    detail: process.env.NODE_ENV === 'development' ? String(error) : undefined,
  });
}
