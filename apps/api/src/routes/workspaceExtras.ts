/**
 * Labels, actividad y resumen de un workspace.
 * Montado en /api/workspaces/:workspaceId
 *
 * GET    /labels              GUEST+
 * POST   /labels              ADMIN+   { name, color? }
 * DELETE /labels/:labelId     ADMIN+
 * GET    /activity            GUEST+   (?limit=, máx. 100)
 * GET    /summary             GUEST+   (proyectos, conteos de issues, asignados a mí, actividad reciente)
 * GET    /issue-labels        GUEST+   (?project_id=) pares issue_id/label_id para pintar el tablero
 */
import { Router, Request, Response } from 'express';
import { randomUUID } from 'crypto';
import prisma from '@taskflow/db';
import { authMiddleware } from '../middleware/auth';
import { workspaceMemberMiddleware, WorkspaceRole } from '../middleware/workspace';
import { isUuid } from '../lib/ids';
import { sendError } from '../lib/http';

interface AuthenticatedRequest extends Request {
  workspaceMember?: { id: string; workspace_id: string; user_id: string; role: WorkspaceRole; is_active: boolean };
}

const router = Router({ mergeParams: true });
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const DONE_STATUS = /^(done|hecho|terminad|cerrad|closed|resuelt)/i;
const actorSelect = { select: { id: true, email: true, full_name: true } } as const;

router.get('/labels', authMiddleware, workspaceMemberMiddleware('GUEST'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const labels = await prisma.issueLabel.findMany({
      where: { workspace_id: req.workspaceMember!.workspace_id },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, color: true },
    });
    return res.json({ labels });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/labels', authMiddleware, workspaceMemberMiddleware('ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const color = req.body?.color;
    if (!name || name.length > 50) return res.status(400).json({ error: 'Label name is required (max 50 characters)' });
    if (color !== undefined && color !== null && !(typeof color === 'string' && HEX_COLOR.test(color))) {
      return res.status(400).json({ error: 'Invalid color', detail: 'Use #RRGGBB' });
    }
    const workspaceId = req.workspaceMember!.workspace_id;
    const existing = await prisma.issueLabel.findFirst({
      where: { workspace_id: workspaceId, name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) return res.status(409).json({ error: 'Duplicate label', detail: 'A label with this name already exists' });
    const label = await prisma.issueLabel.create({
      data: { id: randomUUID(), workspace_id: workspaceId, name, color: color ?? '#6366f1' },
      select: { id: true, name: true, color: true },
    });
    return res.status(201).json({ label });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/labels/:labelId', authMiddleware, workspaceMemberMiddleware('ADMIN'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const labelId = (req.params as Record<string, string>).labelId;
    const workspaceId = req.workspaceMember!.workspace_id;
    const label = isUuid(labelId)
      ? await prisma.issueLabel.findFirst({ where: { id: labelId, workspace_id: workspaceId }, select: { id: true } })
      : null;
    if (!label) return res.status(404).json({ error: 'Label not found' });
    await prisma.issueLabel.delete({ where: { id: label.id } });
    return res.json({ message: 'Label deleted' });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/issue-labels', authMiddleware, workspaceMemberMiddleware('GUEST'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const projectId = req.query.project_id;
    if (projectId !== undefined && !isUuid(projectId)) return res.json({ items: [] });
    const items = await prisma.issueLabelIssue.findMany({
      where: {
        workspace_id: req.workspaceMember!.workspace_id,
        ...(projectId ? { issue: { project_id: projectId as string } } : {}),
      },
      take: 5000,
      select: { issue_id: true, label_id: true },
    });
    return res.json({ items });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/activity', authMiddleware, workspaceMemberMiddleware('GUEST'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const limit = Math.max(1, Math.min(100, parseInt(String(req.query.limit ?? '30'), 10) || 30));
    const activity = await prisma.activityLog.findMany({
      where: { scope: req.workspaceMember!.workspace_id },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { id: true, action: true, entity_type: true, entity_id: true, issue_id: true, changed_fields: true, old_values: true, createdAt: true, actor: actorSelect },
    });
    return res.json({ activity });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/summary', authMiddleware, workspaceMemberMiddleware('GUEST'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { workspace_id: workspaceId, user_id: userId } = req.workspaceMember!;
    const activeIssues = { workspace_id: workspaceId, is_active: true, project: { is_active: true } };
    // Totales con groupBy (exactos sin importar cuántos issues haya); solo las filas
    // de "mis issues" se traen completas, con límite.
    // Vencimientos: atrasados y los de los próximos 8 días (margen para cualquier zona horaria);
    // la web decide qué es "hoy" con la fecha local del usuario.
    const horizon = new Date(Date.now() + 8 * 86_400_000);
    const [projects, statuses, groups, mineRows, activity, members, dueRows] = await Promise.all([
      prisma.project.findMany({
        where: { workspace_id: workspaceId, is_active: true },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: { id: true, name: true, project_key: true, description: true },
      }),
      prisma.projectStatus.findMany({
        where: { project: { workspace_id: workspaceId } },
        select: { id: true, name: true },
      }),
      prisma.issue.groupBy({
        by: ['project_id', 'status_id', 'priority', 'assignee_id'],
        where: activeIssues,
        _count: { _all: true },
      }),
      prisma.issue.findMany({
        where: { ...activeIssues, assignee_id: userId },
        orderBy: { updatedAt: 'desc' },
        take: 50,
        select: { id: true, issue_number: true, title: true, priority: true, project_id: true, status_id: true },
      }),
      prisma.activityLog.findMany({
        where: { scope: workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { id: true, action: true, entity_type: true, issue_id: true, changed_fields: true, old_values: true, createdAt: true, actor: actorSelect },
      }),
      prisma.workspaceMember.count({ where: { workspace_id: workspaceId, is_active: true } }),
      prisma.issue.findMany({
        where: { ...activeIssues, due_date: { not: null, lte: horizon } },
        orderBy: { due_date: 'asc' },
        take: 200,
        select: { id: true, issue_number: true, title: true, priority: true, project_id: true, status_id: true, assignee_id: true, due_date: true },
      }),
    ]);

    const statusName = new Map(statuses.map((st) => [st.id, st.name]));
    const isDone = (statusId: string | null) => !!statusId && DONE_STATUS.test(statusName.get(statusId) ?? '');
    const byPriority: Record<string, number> = { urgent: 0, high: 0, medium: 0, low: 0 };
    const perProject = new Map<string, { total: number; done: number }>();
    let total = 0, done = 0, assignedOpen = 0;
    for (const g of groups) {
      const n = g._count._all;
      const d = isDone(g.status_id);
      total += n;
      if (d) done += n;
      else {
        byPriority[g.priority] = (byPriority[g.priority] ?? 0) + n;
        if (g.assignee_id === userId) assignedOpen += n;
      }
      const p = perProject.get(g.project_id) ?? { total: 0, done: 0 };
      p.total += n;
      if (d) p.done += n;
      perProject.set(g.project_id, p);
    }
    const keyOf = new Map(projects.map((p) => [p.id, p.project_key]));
    const mine = mineRows
      .filter((i) => !isDone(i.status_id))
      .slice(0, 8)
      .map((i) => ({
        id: i.id, key: `${keyOf.get(i.project_id) ?? '?'}-${i.issue_number}`, title: i.title, priority: i.priority,
        project_id: i.project_id, status: i.status_id ? statusName.get(i.status_id) ?? null : null,
      }));

    const due = dueRows
      .filter((i) => !isDone(i.status_id))
      .map((i) => ({
        id: i.id, key: `${keyOf.get(i.project_id) ?? '?'}-${i.issue_number}`, title: i.title, priority: i.priority,
        project_id: i.project_id, assignee_id: i.assignee_id, due_date: i.due_date!.toISOString().slice(0, 10),
      }));

    return res.json({
      totals: { projects: projects.length, issues: total, open: total - done, done, members, assigned_to_me: assignedOpen },
      by_priority: byPriority,
      projects: projects.map((p) => ({ ...p, ...(perProject.get(p.id) ?? { total: 0, done: 0 }) })),
      my_issues: mine,
      due,
      activity,
    });
  } catch (error) {
    return sendError(res, error);
  }
});

export default router;
