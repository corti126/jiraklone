/**
 * Comentarios, labels y actividad de un issue.
 * Montado en /api/workspaces/:workspaceId/projects/:projectId/issues/:issueId
 *
 * GET    /comments              GUEST+
 * POST   /comments              MEMBER+   { content }
 * DELETE /comments/:commentId   autor, o OWNER/ADMIN
 * PUT    /labels                MEMBER+   { label_ids: string[] }  (reemplaza el conjunto)
 * GET    /activity              GUEST+
 *
 * Aislamiento: el issue se busca por id + project_id + workspace_id del miembro autenticado.
 */
import { Router, Request, Response } from 'express';
import { randomUUID } from 'crypto';
import prisma from '@taskflow/db';
import { authMiddleware } from '../middleware/auth';
import { workspaceMemberMiddleware, WorkspaceRole } from '../middleware/workspace';
import { isUuid } from '../lib/ids';
import { notifyUsers, recordActivity } from '../lib/activity';

interface AuthenticatedRequest extends Request {
  userId?: string;
  workspaceMember?: { id: string; workspace_id: string; user_id: string; role: WorkspaceRole; is_active: boolean };
}

const router = Router({ mergeParams: true });
const param = (req: Request, name: string) => {
  const v = (req.params as Record<string, string | undefined>)[name];
  return typeof v === 'string' ? v : undefined;
};
const MODERATORS: WorkspaceRole[] = ['OWNER', 'ADMIN'];
const internalError = (res: Response, error: unknown) =>
  res.status(500).json({
    error: 'Internal server error',
    detail: process.env.NODE_ENV === 'development' ? String(error) : undefined,
  });

async function findIssue(req: AuthenticatedRequest) {
  const workspaceId = req.workspaceMember?.workspace_id;
  const projectId = param(req, 'projectId');
  const issueId = param(req, 'issueId');
  if (!workspaceId || !isUuid(projectId) || !isUuid(issueId)) return null;
  return prisma.issue.findFirst({
    where: { id: issueId, project_id: projectId, workspace_id: workspaceId, is_active: true, project: { is_active: true } },
    select: { id: true, issue_number: true, title: true, assignee_id: true, created_by_id: true, workspace_id: true, project_id: true, project: { select: { project_key: true } } },
  });
}
const notFound = (res: Response) => res.status(404).json({ error: 'Issue not found' });

const authorSelect = { select: { id: true, email: true, full_name: true, avatar_url: true } } as const;

router.get('/comments', authMiddleware, workspaceMemberMiddleware('GUEST'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const issue = await findIssue(req);
    if (!issue) return notFound(res);
    const comments = await prisma.issueComment.findMany({
      where: { issue_id: issue.id },
      orderBy: { createdAt: 'asc' },
      take: 500,
      select: { id: true, content: true, is_edited: true, createdAt: true, author: authorSelect },
    });
    return res.json({ comments });
  } catch (error) {
    return internalError(res, error);
  }
});

router.post('/comments', authMiddleware, workspaceMemberMiddleware('MEMBER'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content) return res.status(400).json({ error: 'Comment content is required' });
    if (content.length > 5000) return res.status(400).json({ error: 'Comment too long', detail: 'Max 5000 characters' });
    const issue = await findIssue(req);
    if (!issue) return notFound(res);
    const actorId = req.workspaceMember!.user_id;
    const comment = await prisma.issueComment.create({
      data: { id: randomUUID(), issue_id: issue.id, author_id: actorId, content },
      select: { id: true, content: true, is_edited: true, createdAt: true, author: authorSelect },
    });
    const key = `${issue.project.project_key}-${issue.issue_number}`;
    await recordActivity({ workspaceId: issue.workspace_id, actorId, entityType: 'comment', entityId: comment.id, issueId: issue.id, action: 'commented', changed: { key, title: issue.title, project_id: issue.project_id } });
    await notifyUsers(issue.workspace_id, [issue.assignee_id, issue.created_by_id], actorId, { type: 'comment', content: `Nuevo comentario en ${key}: ${issue.title}`, issueId: issue.id, entityType: 'comment', entityId: comment.id });
    return res.status(201).json({ comment });
  } catch (error) {
    return internalError(res, error);
  }
});

router.delete('/comments/:commentId', authMiddleware, workspaceMemberMiddleware('GUEST'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const issue = await findIssue(req);
    if (!issue) return notFound(res);
    const commentId = param(req, 'commentId');
    const comment = isUuid(commentId)
      ? await prisma.issueComment.findFirst({ where: { id: commentId, issue_id: issue.id }, select: { id: true, author_id: true } })
      : null;
    if (!comment) return res.status(404).json({ error: 'Comment not found' });
    const member = req.workspaceMember!;
    if (comment.author_id !== member.user_id && !MODERATORS.includes(member.role)) {
      return res.status(403).json({ error: 'Insufficient permissions', detail: 'Only the author, OWNER or ADMIN can delete a comment' });
    }
    await prisma.issueComment.delete({ where: { id: comment.id } });
    return res.json({ message: 'Comment deleted' });
  } catch (error) {
    return internalError(res, error);
  }
});

router.put('/labels', authMiddleware, workspaceMemberMiddleware('MEMBER'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const raw = req.body?.label_ids;
    if (!Array.isArray(raw) || raw.some((id) => typeof id !== 'string')) {
      return res.status(400).json({ error: 'label_ids must be an array of ids' });
    }
    const labelIds = [...new Set(raw as string[])];
    if (labelIds.length > 50) return res.status(400).json({ error: 'Too many labels', detail: 'Max 50 labels per issue' });
    const issue = await findIssue(req);
    if (!issue) return notFound(res);
    // Solo labels del mismo workspace (además lo garantiza la FK compuesta).
    const valid = labelIds.every(isUuid)
      ? await prisma.issueLabel.findMany({ where: { id: { in: labelIds }, workspace_id: issue.workspace_id }, select: { id: true } })
      : [];
    if (valid.length !== labelIds.length) {
      return res.status(400).json({ error: 'Invalid label', detail: 'Every label must belong to this workspace' });
    }
    const ops = [prisma.issueLabelIssue.deleteMany({ where: { issue_id: issue.id } })];
    if (labelIds.length > 0) {
      ops.push(prisma.issueLabelIssue.createMany({ data: labelIds.map((label_id) => ({ issue_id: issue.id, label_id, workspace_id: issue.workspace_id })) }));
    }
    await prisma.$transaction(ops);
    await recordActivity({ workspaceId: issue.workspace_id, actorId: req.workspaceMember!.user_id, entityType: 'issue', entityId: issue.id, issueId: issue.id, action: 'labels_changed', changed: { key: `${issue.project.project_key}-${issue.issue_number}`, title: issue.title, project_id: issue.project_id, label_ids: labelIds } });
    return res.json({ label_ids: labelIds });
  } catch (error) {
    return internalError(res, error);
  }
});

router.get('/activity', authMiddleware, workspaceMemberMiddleware('GUEST'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const issue = await findIssue(req);
    if (!issue) return notFound(res);
    const activity = await prisma.activityLog.findMany({
      where: { issue_id: issue.id, scope: issue.workspace_id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, action: true, entity_type: true, changed_fields: true, old_values: true, createdAt: true, actor: authorSelect },
    });
    return res.json({ activity });
  } catch (error) {
    return internalError(res, error);
  }
});

export default router;
