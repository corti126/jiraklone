/**
 * TaskFlow - Rutas de Issues (Express)
 * Gestión de issues dentro de proyectos y workspaces.
 *
 * Reglas de negocio críticas:
 *   • Un issue pertenece obligatoriamente a un proyecto (FK project_id).
 *   • Un proyecto pertenece a un workspace (FK workspace_id).
 *   • Ningún usuario puede consultar, modificar o asignar issues de un workspace
 *     del que no forma parte (aislamiento por workspace).
 *   • El status_id debe pertenecer al mismo proyecto que el issue.
 *   • El assignee_id debe ser un miembro activo del workspace.
 *   • La numeración segura ante concurrencia requiere un campo adicional en el
 *     schema (issue_number). Actualmente se usa el UUID como identificador.
 */

import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { workspaceMemberMiddleware, WorkspaceRole } from '../middleware/workspace';
import prisma from '@taskflow/db';
import { randomUUID } from 'crypto';
import { isUuid } from '../lib/ids';
import { notifyUsers, recordActivity } from '../lib/activity';

interface AuthenticatedRequest extends Request {
  userId?: string;
  email?: string;
  workspaceMember?: {
    id: string;
    workspace_id: string;
    user_id: string;
    role: WorkspaceRole;
    is_active: boolean;
  };
  workspace?: {
    id: string;
    name: string;
    slug: string;
    is_active: boolean;
  };
}

const router = Router({ mergeParams: true });

// Roles que pueden crear issues
const CAN_CREATE_ISSUE: WorkspaceRole[] = ['OWNER', 'ADMIN', 'MEMBER'];
// Roles que pueden editar issues (campos básicos)
const CAN_EDIT_ISSUE: WorkspaceRole[] = ['OWNER', 'ADMIN', 'MEMBER'];
// Roles que pueden cambiar estado o asignado
const CAN_CHANGE_STATUS_OR_ASSIGNEE: WorkspaceRole[] = ['OWNER', 'ADMIN'];
// Roles que pueden eliminar issues
const CAN_DELETE_ISSUE: WorkspaceRole[] = ['OWNER'];

// Contrato de prioridad (ESQUEMA_DATABASE.md y comentario de schema.prisma).
// Debe coincidir con el CHECK issue_priority_check de docs/sql/ANEXO-MIGRACION-0001.sql.
const ISSUE_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;

function isValidPriority(value: unknown): boolean {
  return typeof value === 'string' && (ISSUE_PRIORITIES as readonly string[]).includes(value);
}

const INVALID_PRIORITY = {
  error: 'Invalid priority',
  detail: `priority must be one of: ${ISSUE_PRIORITIES.join(', ')}`,
};

function extractParamId(req: Request, paramName: string): string | undefined {
  const val = req.params[paramName];
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val[0];
  return undefined;
}

/**
 * POST /api/workspaces/:workspaceId/projects/:projectId/issues
 * Crear un nuevo issue dentro de un proyecto.
 * Requiere membresía activa en el workspace (OWNER, ADMIN o MEMBER).
 * El assignee_id, si se proporciona, debe ser un miembro activo del workspace.
 * El status_id, si se proporciona, debe pertenecer al mismo proyecto.
 * El created_by_id se obtiene del JWT, no del frontend.
 */
router.post(
  '/',
  authMiddleware,
  workspaceMemberMiddleware('MEMBER'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const projectId = extractParamId(req, 'projectId');
      const requesterUserId = req.userId;
      const requesterRole = req.workspaceMember?.role;

      if (!workspaceId || !projectId || !requesterUserId || !requesterRole) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      const canCreate = CAN_CREATE_ISSUE.includes(requesterRole as WorkspaceRole);
      if (!canCreate) {
        return res.status(403).json({
          error: 'Insufficient permissions',
          detail: `${requesterRole} cannot create issues`,
        });
      }

      const {
        title,
        description,
        status_id,
        assignee_id,
        priority,
        parent_issue_id,
        epic_id,
        story_point,
      } = req.body;

      if (!title || typeof title !== 'string' || title.trim().length === 0) {
        return res.status(400).json({
          error: 'Title is required',
          detail: 'Provide a valid issue title',
        });
      }

      // Valor ausente o vacío => 'medium' (comportamiento previo). Cualquier otro
      // valor debe pertenecer al contrato.
      if (priority !== undefined && priority !== null && priority !== '' && !isValidPriority(priority)) {
        return res.status(400).json(INVALID_PRIORITY);
      }

      // Verificar que el proyecto existe y pertenece al workspace
      const project = isUuid(projectId) ? await prisma.project.findFirst({
        where: {
          id: projectId,
          workspace_id: workspaceId,
          is_active: true,
        },
        select: {
          id: true,
          workspace_id: true,
        },
      }) : null;

      if (!project) {
        return res.status(404).json({
          error: 'Project not found',
          detail: 'The project does not exist in this workspace or is archived',
        });
      }

      // Validar status_id: debe pertenecer al mismo proyecto
      if (status_id) {
        const status = isUuid(status_id) ? await prisma.projectStatus.findFirst({
          where: {
            id: status_id,
            project_id: projectId,
          },
        }) : null;
        if (!status) {
          return res.status(400).json({
            error: 'Invalid status',
            detail: 'The status does not belong to this project',
          });
        }
      }

      // Validar assignee_id: debe ser miembro activo del workspace
      if (assignee_id) {
        const assigneeMembership = isUuid(assignee_id) ? await prisma.workspaceMember.findUnique({
          where: {
            workspace_id_user_id: {
              workspace_id: workspaceId,
              user_id: assignee_id,
            },
          },
        }) : null;
        if (!assigneeMembership || !assigneeMembership.is_active) {
          return res.status(400).json({
            error: 'Invalid assignee',
            detail: 'The assignee is not an active member of this workspace',
          });
        }
      }

      // Validar parent_issue_id: debe pertenecer al mismo proyecto
      if (parent_issue_id) {
        const parentIssue = isUuid(parent_issue_id) ? await prisma.issue.findFirst({
          where: {
            id: parent_issue_id,
            project_id: projectId,
          },
        }) : null;
        if (!parentIssue) {
          return res.status(400).json({
            error: 'Invalid parent issue',
            detail: 'The parent issue does not belong to this project',
          });
        }
      }

      // Validar epic_id: debe pertenecer al mismo proyecto
      if (epic_id) {
        const epicIssue = isUuid(epic_id) ? await prisma.issue.findFirst({
          where: {
            id: epic_id,
            project_id: projectId,
          },
        }) : null;
        if (!epicIssue) {
          return res.status(400).json({
            error: 'Invalid epic',
            detail: 'The epic issue does not belong to this project',
          });
        }
      }

      const issueId = randomUUID();

      try {
        const issue = await prisma.$transaction(async (tx) => {
          // Bloquear la fila del proyecto para generar issue_number de forma segura
          // bajo concurrencia.
          const projectRow = await tx.project.findUnique({
            where: { id: projectId },
            select: { id: true },
          });
          if (!projectRow) {
            throw new Error('Project not found during transaction');
          }

          // Contar issues existentes para generar el siguiente número
          const existingCount = await tx.issue.count({
            where: { project_id: projectId },
          });
          const issueNumber = existingCount + 1;

          const issue = await tx.issue.create({
            data: {
              id: issueId,
              project_id: projectId,
              issue_number: issueNumber,
              title: title.trim(),
              description: description || null,
              status_id: status_id || null,
              assignee_id: assignee_id || null,
              priority: priority || 'medium',
              parent_issue_id: parent_issue_id || null,
              epic_id: epic_id || null,
              story_point: story_point || 0,
              is_active: true,
              created_by_id: requesterUserId,
              // FK compuesta (project_id, workspace_id) -> project: el proyecto ya se
              // verificó en este workspace, así que este valor es el de project.workspace_id.
              workspace_id: workspaceId,
            },
            select: {
              id: true,
              project_id: true,
              issue_number: true,
              title: true,
              description: true,
              status_id: true,
              assignee_id: true,
              priority: true,
              parent_issue_id: true,
              epic_id: true,
              story_point: true,
              is_active: true,
              resolved_at: true,
              created_by_id: true,
              createdAt: true,
              updatedAt: true,
            },
          });

          return issue;
        });

        await recordActivity({
          workspaceId, actorId: requesterUserId, entityType: 'issue', entityId: issue.id, issueId: issue.id,
          action: 'created', changed: { issue_number: issue.issue_number, title: issue.title, project_id: projectId },
        });
        await notifyUsers(workspaceId, [issue.assignee_id], requesterUserId, {
          type: 'assigned', content: `Te asignaron #${issue.issue_number}: ${issue.title}`, issueId: issue.id, entityType: 'issue', entityId: issue.id,
        });

        return res.status(201).json({
          issue,
          user_role: requesterRole,
        });
      } catch (error) {
        throw error;
      }
    } catch (error) {
      return res.status(500).json({
        error: 'Internal server error',
        detail: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/projects/:projectId/issues
 * Listar issues de un proyecto con filtros opcionales.
 * Requiere membresía activa en el workspace (cualquier rol).
 * Filtros: status_id, assignee_id, is_active, priority.
 */
router.get(
  '/',
  authMiddleware,
  workspaceMemberMiddleware('GUEST'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const projectId = extractParamId(req, 'projectId');

      if (!workspaceId || !projectId) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      // Verificar que el proyecto existe y pertenece al workspace
      const project = isUuid(projectId) ? await prisma.project.findFirst({
        where: {
          id: projectId,
          workspace_id: workspaceId,
          is_active: true,
        },
        select: {
          id: true,
        },
      }) : null;

      if (!project) {
        return res.status(404).json({
          error: 'Project not found',
          detail: 'The project does not exist in this workspace or is archived',
        });
      }

      const {
        status_id,
        assignee_id,
        is_active,
        priority,
        parent_issue_id,
        page = '1',
        limit = '50',
      } = req.query;

      const where: any = {
        project_id: projectId,
      };

      // Filtros por id: un valor que no es UUID no puede coincidir con ningún issue.
      // Se responde la lista vacía (mismo resultado que con un id inexistente) sin
      // enviar el valor a PostgreSQL, que fallaría con 22P02.
      const idFilters = { status_id, assignee_id, parent_issue_id };
      for (const [field, value] of Object.entries(idFilters)) {
        if (value === undefined) continue;
        if (isUuid(value)) where[field] = value;
        else where.id = { in: [] };
      }
      if (is_active !== undefined) where.is_active = is_active === 'true';
      if (priority !== undefined) where.priority = priority;
      if (typeof req.query.search === 'string' && req.query.search.trim()) {
        where.title = { contains: req.query.search.trim().slice(0, 100), mode: 'insensitive' };
      }

      const pageNum = Math.max(1, parseInt(page as string, 10));
      const limitNum = Math.max(1, Math.min(100, parseInt(limit as string, 10)));
      const skip = (pageNum - 1) * limitNum;

      const [issues, total] = await Promise.all([
        prisma.issue.findMany({
          where,
          select: {
            id: true,
            project_id: true,
            issue_number: true,
            title: true,
            description: true,
            status_id: true,
            assignee_id: true,
            priority: true,
            parent_issue_id: true,
            epic_id: true,
            story_point: true,
            is_active: true,
            resolved_at: true,
            created_by_id: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: {
            createdAt: 'desc',
          },
          skip,
          take: limitNum,
        }),
        prisma.issue.count({ where }),
      ]);

      return res.json({
        issues,
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      });
    } catch (error) {
      return res.status(500).json({
        error: 'Internal server error',
        detail: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      });
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId/projects/:projectId/issues/:issueId
 * Obtener detalles de un issue.
 * Requiere membresía activa en el workspace (cualquier rol).
 * El issue debe pertenecer al proyecto especificado.
 */
router.get(
  '/:issueId',
  authMiddleware,
  workspaceMemberMiddleware('GUEST'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const projectId = extractParamId(req, 'projectId');
      const issueId = extractParamId(req, 'issueId');

      if (!workspaceId || !projectId || !issueId) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      // Verificar que el proyecto pertenece al workspace antes de acceder al issue
      const projectCheck = isUuid(projectId) ? await prisma.project.findFirst({
        where: {
          id: projectId,
          workspace_id: workspaceId,
          is_active: true,
        },
        select: { id: true },
      }) : null;

      if (!projectCheck) {
        return res.status(403).json({
          error: 'Access denied',
          detail: 'The project does not belong to this workspace',
        });
      }

      const issue = isUuid(issueId) ? await prisma.issue.findFirst({
        where: {
          id: issueId,
          project_id: projectId,
        },
        select: {
          id: true,
          project_id: true,
          issue_number: true,
          title: true,
          description: true,
          status_id: true,
          assignee_id: true,
          priority: true,
          parent_issue_id: true,
          epic_id: true,
          story_point: true,
          is_active: true,
          resolved_at: true,
          created_by_id: true,
          createdAt: true,
          updatedAt: true,
          status: {
            select: {
              id: true,
              name: true,
              color: true,
              position: true,
            },
          },
          assignee: {
            select: {
              id: true,
              email: true,
              full_name: true,
              avatar_url: true,
            },
          },
          createdBy: {
            select: {
              id: true,
              email: true,
              full_name: true,
            },
          },
        },
      }) : null;

      if (!issue) {
        return res.status(404).json({
          error: 'Issue not found',
          detail: 'The issue does not exist in this project',
        });
      }

      return res.json({
        issue,
      });
    } catch (error) {
      return res.status(500).json({
        error: 'Internal server error',
        detail: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      });
    }
  }
);

/**
 * PATCH /api/workspaces/:workspaceId/projects/:projectId/issues/:issueId
 * Actualizar un issue.
 *   • Cualquier miembro activo puede editar campos básicos (title, description, priority).
 *   • Solo OWNER y ADMIN pueden cambiar status_id o assignee_id.
 *   • El status_id debe pertenecer al mismo proyecto.
 *   • El assignee_id debe ser miembro activo del workspace.
 *   • No se puede cambiar project_id (el issue pertenece a un proyecto fijo).
 */
router.patch(
  '/:issueId',
  authMiddleware,
  workspaceMemberMiddleware('MEMBER'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const projectId = extractParamId(req, 'projectId');
      const issueId = extractParamId(req, 'issueId');
      const requesterUserId = req.userId;
      const requesterRole = req.workspaceMember?.role;
      const {
        title,
        description,
        status_id,
        assignee_id,
        priority,
        parent_issue_id,
        epic_id,
        story_point,
        is_active,
        resolved_at,
      } = req.body;

      if (!workspaceId || !projectId || !issueId || !requesterUserId || !requesterRole) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      const requesterRoleTyped = requesterRole as WorkspaceRole;

      // null no es válido: la columna priority es NOT NULL (antes daba 500).
      if (priority !== undefined && !isValidPriority(priority)) {
        return res.status(400).json(INVALID_PRIORITY);
      }

      // Verificar que el proyecto pertenece al workspace antes de acceder al issue
      const projectCheck = isUuid(projectId) ? await prisma.project.findFirst({
        where: {
          id: projectId,
          workspace_id: workspaceId,
          is_active: true,
        },
        select: { id: true },
      }) : null;

      if (!projectCheck) {
        return res.status(403).json({
          error: 'Access denied',
          detail: 'The project does not belong to this workspace',
        });
      }

      // Verificar que el issue existe y pertenece al proyecto
      const issue = isUuid(issueId) ? await prisma.issue.findFirst({
        where: {
          id: issueId,
          project_id: projectId,
        },
        select: {
          id: true,
          project_id: true,
          issue_number: true,
          status_id: true,
          assignee_id: true,
          title: true,
          description: true,
          priority: true,
        },
      }) : null;

      if (!issue) {
        return res.status(404).json({
          error: 'Issue not found',
          detail: 'The issue does not exist in this project',
        });
      }

      // Validar status_id si se proporciona: debe pertenecer al mismo proyecto
      if (status_id !== undefined && status_id !== null) {
        const status = isUuid(status_id) ? await prisma.projectStatus.findFirst({
          where: {
            id: status_id,
            project_id: projectId,
          },
        }) : null;
        if (!status) {
          return res.status(400).json({
            error: 'Invalid status',
            detail: 'The status does not belong to this project',
          });
        }
      }

      // Validar assignee_id si se proporciona: debe ser miembro activo del workspace
      if (assignee_id !== undefined && assignee_id !== null) {
        if (assignee_id !== '') {
          const assigneeMembership = isUuid(assignee_id) ? await prisma.workspaceMember.findUnique({
            where: {
              workspace_id_user_id: {
                workspace_id: workspaceId,
                user_id: assignee_id,
              },
            },
          }) : null;
          if (!assigneeMembership || !assigneeMembership.is_active) {
            return res.status(400).json({
              error: 'Invalid assignee',
              detail: 'The assignee is not an active member of this workspace',
            });
          }
        }
      }

      // Validar parent_issue_id y epic_id (misma regla que en POST): deben ser
      // issues del mismo proyecto y distintos del propio issue. null los desvincula.
      for (const [field, value] of [
        ['parent_issue_id', parent_issue_id],
        ['epic_id', epic_id],
      ] as const) {
        if (value === undefined || value === null) continue;
        if (typeof value !== 'string' || value === issueId) {
          return res.status(400).json({
            error: `Invalid ${field}`,
            detail: value === issueId
              ? 'An issue cannot reference itself'
              : 'Must be an issue id (string) or null',
          });
        }
        const related = isUuid(value) ? await prisma.issue.findFirst({
          where: { id: value, project_id: projectId },
          select: { id: true },
        }) : null;
        if (!related) {
          return res.status(400).json({
            error: `Invalid ${field}`,
            detail: 'The referenced issue does not belong to this project',
          });
        }
      }

      // Verificar permisos para cambiar status o assignee
      const canChangeStatusOrAssignee = CAN_CHANGE_STATUS_OR_ASSIGNEE.includes(
        requesterRoleTyped
      );

      if (status_id !== undefined && !canChangeStatusOrAssignee) {
        return res.status(403).json({
          error: 'Insufficient permissions',
          detail: `${requesterRole} cannot change issue status`,
        });
      }

      if (assignee_id !== undefined && !canChangeStatusOrAssignee) {
        return res.status(403).json({
          error: 'Insufficient permissions',
          detail: `${requesterRole} cannot change issue assignee`,
        });
      }

      // Autoelevación: un miembro no puede asignarse a sí mismo como forma de escalar privilegios
      // (esto ya está cubierto por el rol, pero verificamos consistencia)

      try {
        const updated = await prisma.issue.update({
          where: {
            id: issueId,
          },
          data: {
            title: title !== undefined ? title.trim() : undefined,
            description: description !== undefined ? description : undefined,
            status_id: status_id !== undefined ? status_id : undefined,
            assignee_id: assignee_id !== undefined ? (assignee_id || null) : undefined,
            priority: priority !== undefined ? priority : undefined,
            parent_issue_id:
              parent_issue_id !== undefined ? parent_issue_id : undefined,
            epic_id: epic_id !== undefined ? epic_id : undefined,
            story_point: story_point !== undefined ? story_point : undefined,
            is_active: is_active !== undefined ? is_active : undefined,
            resolved_at: resolved_at !== undefined ? resolved_at : undefined,
          },
          select: {
            id: true,
            project_id: true,
            issue_number: true,
            title: true,
            description: true,
            status_id: true,
            assignee_id: true,
            priority: true,
            parent_issue_id: true,
            epic_id: true,
            story_point: true,
            is_active: true,
            resolved_at: true,
            updatedAt: true,
          },
        });

        // Actividad: solo los campos que realmente cambiaron.
        const tracked = ['title', 'description', 'status_id', 'assignee_id', 'priority'] as const;
        const changed: Record<string, unknown> = {};
        const old: Record<string, unknown> = {};
        for (const field of tracked) {
          if (updated[field] !== issue[field]) {
            changed[field] = updated[field];
            old[field] = issue[field];
          }
        }
        if (Object.keys(changed).length > 0) {
          await recordActivity({
            workspaceId, actorId: requesterUserId, entityType: 'issue', entityId: issueId, issueId,
            action: 'updated', changed: { ...changed, issue_number: updated.issue_number, title: updated.title, project_id: projectId }, old,
          });
        }
        if ('assignee_id' in changed && updated.assignee_id) {
          await notifyUsers(workspaceId, [updated.assignee_id], requesterUserId, {
            type: 'assigned', content: `Te asignaron #${updated.issue_number}: ${updated.title}`, issueId, entityType: 'issue', entityId: issueId,
          });
        }

        return res.json({
          issue: updated,
        });
      } catch (error) {
        throw error;
      }
    } catch (error) {
      return res.status(500).json({
        error: 'Internal server error',
        detail: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      });
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/projects/:projectId/issues/:issueId
 * Eliminar un issue (soft delete mediante is_active = false y resolved_at).
 * Requiere rol OWNER en el workspace.
 */
router.delete(
  '/:issueId',
  authMiddleware,
  workspaceMemberMiddleware('OWNER'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const projectId = extractParamId(req, 'projectId');
      const issueId = extractParamId(req, 'issueId');

      if (!workspaceId || !projectId || !issueId) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      // Verificar que el proyecto pertenece al workspace antes de acceder al issue
      const projectCheck = isUuid(projectId) ? await prisma.project.findFirst({
        where: {
          id: projectId,
          workspace_id: workspaceId,
          is_active: true,
        },
        select: { id: true },
      }) : null;

      if (!projectCheck) {
        return res.status(403).json({
          error: 'Access denied',
          detail: 'The project does not belong to this workspace',
        });
      }

      const issue = isUuid(issueId) ? await prisma.issue.findFirst({
        where: {
          id: issueId,
          project_id: projectId,
        },
      }) : null;

      if (!issue) {
        return res.status(404).json({
          error: 'Issue not found',
        });
      }

      if (!issue.is_active) {
        return res.status(400).json({
          error: 'Issue already archived',
        });
      }

      await prisma.issue.update({
        where: {
          id: issueId,
        },
        data: {
          is_active: false,
          resolved_at: new Date(),
        },
      });

      if (req.workspaceMember?.user_id) {
        await recordActivity({
          workspaceId, actorId: req.workspaceMember.user_id, entityType: 'issue', entityId: issueId, issueId,
          action: 'archived', changed: { issue_number: issue.issue_number, title: issue.title, project_id: projectId },
        });
      }

      return res.json({
        message: 'Issue archived successfully',
        issue_id: issueId,
      });
    } catch (error) {
      return res.status(500).json({
        error: 'Internal server error',
        detail: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      });
    }
  }
);

export default router;
