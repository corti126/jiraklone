/**
 * Notificaciones internas del usuario autenticado. Montado en /api/notifications.
 * Cada usuario solo ve y modifica las suyas (filtro por user_id = sub del JWT).
 *
 * GET   /             últimas 30 + cantidad sin leer
 * PATCH /:id/read     marcar una como leída
 * POST  /read-all     marcar todas como leídas
 */
import { Router, Request, Response } from 'express';
import prisma from '@taskflow/db';
import { authMiddleware } from '../middleware/auth';
import { isUuid } from '../lib/ids';

interface AuthenticatedRequest extends Request {
  userId?: string;
}

const router = Router();
const internalError = (res: Response, error: unknown) =>
  res.status(500).json({
    error: 'Internal server error',
    detail: process.env.NODE_ENV === 'development' ? String(error) : undefined,
  });

router.get('/', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const [notifications, unread] = await Promise.all([
      prisma.notification.findMany({
        where: { user_id: userId },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: {
          id: true, type: true, content: true, is_read: true, createdAt: true, issue_id: true,
          issue: { select: { project_id: true, workspace_id: true } },
        },
      }),
      prisma.notification.count({ where: { user_id: userId, is_read: false } }),
    ]);
    return res.json({ notifications, unread });
  } catch (error) {
    return internalError(res, error);
  }
});

router.patch('/:id/read', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = (req.params as Record<string, string>).id;
    if (!isUuid(id)) return res.status(404).json({ error: 'Notification not found' });
    const result = await prisma.notification.updateMany({
      where: { id, user_id: req.userId! },
      data: { is_read: true, read_at: new Date() },
    });
    if (result.count === 0) return res.status(404).json({ error: 'Notification not found' });
    return res.json({ message: 'Notification marked as read' });
  } catch (error) {
    return internalError(res, error);
  }
});

router.post('/read-all', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await prisma.notification.updateMany({
      where: { user_id: req.userId!, is_read: false },
      data: { is_read: true, read_at: new Date() },
    });
    return res.json({ updated: result.count });
  } catch (error) {
    return internalError(res, error);
  }
});

export default router;
