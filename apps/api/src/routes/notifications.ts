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
import { sendError } from '../lib/http';

interface AuthenticatedRequest extends Request {
  userId?: string;
}

const router = Router();

router.get('/', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    // Solo notificaciones sin issue o de workspaces donde el usuario sigue siendo miembro
    // activo: quien sale de un workspace deja de ver títulos de sus issues.
    const memberships = await prisma.workspaceMember.findMany({
      where: { user_id: userId, is_active: true },
      select: { workspace_id: true },
    });
    const visible = {
      user_id: userId,
      OR: [{ issue_id: null }, { issue: { workspace_id: { in: memberships.map((m) => m.workspace_id) } } }],
    };
    const [notifications, unread] = await Promise.all([
      prisma.notification.findMany({
        where: visible,
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: {
          id: true, type: true, content: true, is_read: true, createdAt: true, issue_id: true,
          issue: { select: { project_id: true, workspace_id: true } },
        },
      }),
      prisma.notification.count({ where: { ...visible, is_read: false } }),
    ]);
    return res.json({ notifications, unread });
  } catch (error) {
    return sendError(res, error);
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
    return sendError(res, error);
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
    return sendError(res, error);
  }
});

export default router;
