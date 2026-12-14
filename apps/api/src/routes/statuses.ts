/**
 * TaskFlow - Rutas de Statuses (Express)
 * Gestión de estados del workflow personalizados para proyectos.
 *
 * Reglas de negocio:
 *   • Cada proyecto tiene un workflow_schema con estados definidos.
 *   • Los statuses son personalizados por proyecto.
 *   • OWNER y ADMIN pueden gestionar los estados.
 */

import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { workspaceMemberMiddleware, WorkspaceRole } from '../middleware/workspace';
import prisma from '@taskflow/db';
import { randomUUID } from 'crypto';
import { isUuid } from '../lib/ids';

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
}

const router = Router({ mergeParams: true });

// Roles que pueden gestionar estados
const CAN_MANAGE_STATUSES: WorkspaceRole[] = ['OWNER', 'ADMIN'];

function extractParamId(req: Request, paramName: string): string | undefined {
  const val = req.params[paramName];
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val[0];
  return undefined;
}

/**
 * GET /api/workspaces/:workspaceId/projects/:projectId/statuses
 * Listar estados del workflow de un proyecto.
 * Requiere membresía activa en el workspace.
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

      // Verificar aislamiento de workspace
      if (workspaceId !== req.workspaceMember?.workspace_id) {
        return res.status(403).json({
          error: 'Workspace isolation violation detected',
        });
      }

      const project = isUuid(projectId) ? await prisma.project.findFirst({
        where: {
          id: projectId,
          workspace_id: workspaceId,
          is_active: true,
        },
        select: {
          id: true,
          name: true,
          project_key: true,
        },
      }) : null;

      if (!project) {
        return res.status(404).json({
          error: 'Project not found',
          detail: 'The project does not exist in this workspace or is archived',
        });
      }

      // Filas de project_status (las mismas que crea el POST). Antes devolvía
      // workflow_schema, que el POST nunca actualiza (pendiente #1, resuelto para el Kanban).
      const statuses = await prisma.projectStatus.findMany({
        where: { project_id: project.id },
        orderBy: [{ position: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, display_name: true, color: true, position: true, is_default: true },
      });

      return res.json({
        statuses,
        project_key: project.project_key,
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
 * POST /api/workspaces/:workspaceId/projects/:projectId/statuses
 * Crear un estado personalizado para un proyecto.
 * Requiere rol OWNER o ADMIN en el workspace.
 */
router.post(
  '/',
  authMiddleware,
  workspaceMemberMiddleware('ADMIN'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const projectId = extractParamId(req, 'projectId');
      const requesterRole = req.workspaceMember?.role;

      if (!workspaceId || !projectId) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      // Verificar que el usuario es ADMIN u OWNER (no MEMBER o GUEST)
      const canManage = CAN_MANAGE_STATUSES.includes(requesterRole as WorkspaceRole);
      if (!canManage) {
        return res.status(403).json({
          error: 'Insufficient permissions',
          detail: `Only OWNER and ADMIN roles can manage statuses`,
        });
      }

      // Verificar aislamiento de workspace
      if (workspaceId !== req.workspaceMember?.workspace_id) {
        return res.status(403).json({
          error: 'Workspace isolation violation detected',
        });
      }

      const project = isUuid(projectId) ? await prisma.project.findFirst({
        where: {
          id: projectId,
          workspace_id: workspaceId,
          is_active: true,
        },
      }) : null;

      if (!project) {
        return res.status(404).json({
          error: 'Project not found',
          detail: 'The project does not exist in this workspace or is archived',
        });
      }

      const { name, color } = req.body;

      if (!name || typeof name !== 'string' || name.trim().length === 0) {
        return res.status(400).json({
          error: 'Status name is required',
        });
      }

      try {
        const status = await prisma.projectStatus.create({
          data: {
            id: randomUUID(),
            project_id: projectId,
            name: name.trim(),
            color: color || '#10b981', // default green
            position: Number.isInteger(req.body.position) && req.body.position >= 0 ? req.body.position : 0,
          } as any,
          select: {
            id: true,
            project_id: true,
            name: true,
            color: true,
            position: true,
          },
        });

        return res.status(201).json({
          status,
        });
      } catch (error: any) {
        if (error.code === 'P2002') {
          // Error duplicado (si hay unique constraint en nombre u otro campo)
          return res.status(409).json({
            error: 'Duplicate status',
            detail: 'A status with this name already exists in the project',
          });
        }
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
 * GET /api/workspaces/:workspaceId/projects/:projectId/statuses/:statusId
 * Obtener detalles de un estado específico.
 */
router.get(
  '/:statusId',
  authMiddleware,
  workspaceMemberMiddleware('GUEST'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const projectId = extractParamId(req, 'projectId');
      const statusId = extractParamId(req, 'statusId');

      if (!workspaceId || !projectId || !statusId) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      // Verificar aislamiento de workspace
      if (workspaceId !== req.workspaceMember?.workspace_id) {
        return res.status(403).json({
          error: 'Workspace isolation violation detected',
        });
      }

      // Aislamiento real: el status debe pertenecer al proyecto Y el proyecto al
      // workspace del solicitante (evita IDOR entre workspaces).
      const status = isUuid(statusId) && isUuid(projectId) ? await prisma.projectStatus.findFirst({
        where: {
          id: statusId,
          project_id: projectId,
          project: { workspace_id: workspaceId, is_active: true },
        },
        select: {
          id: true,
          project_id: true,
          name: true,
          color: true,
          position: true,
        },
      }) : null;

      if (!status) {
        return res.status(404).json({
          error: 'Status not found',
        });
      }

      return res.json({
        status,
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
 * PATCH /api/workspaces/:workspaceId/projects/:projectId/statuses/:statusId
 * Actualizar un estado.
 */
router.patch(
  '/:statusId',
  authMiddleware,
  workspaceMemberMiddleware('ADMIN'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const projectId = extractParamId(req, 'projectId');
      const statusId = extractParamId(req, 'statusId');
      const requesterRole = req.workspaceMember?.role;

      if (!workspaceId || !projectId || !statusId) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      // Verificar permisos
      const canManage = CAN_MANAGE_STATUSES.includes(requesterRole as WorkspaceRole);
      if (!canManage) {
        return res.status(403).json({
          error: 'Insufficient permissions',
        });
      }

      // Verificar aislamiento de workspace
      if (workspaceId !== req.workspaceMember?.workspace_id) {
        return res.status(403).json({
          error: 'Workspace isolation violation detected',
        });
      }

      // Aislamiento real: el status debe pertenecer al proyecto Y el proyecto al
      // workspace del solicitante (evita IDOR entre workspaces).
      const status = isUuid(statusId) && isUuid(projectId) ? await prisma.projectStatus.findFirst({
        where: {
          id: statusId,
          project_id: projectId,
          project: { workspace_id: workspaceId, is_active: true },
        },
      }) : null;

      if (!status) {
        return res.status(404).json({
          error: 'Status not found',
        });
      }

      const updateData: any = {};

      if (req.body.name !== undefined) {
        updateData.name = req.body.name.trim();
      }
      if (req.body.color !== undefined) {
        updateData.color = req.body.color;
      }
      if (req.body.position !== undefined) {
        updateData.position = req.body.position as number;
      }

      const updated = await prisma.projectStatus.update({
        where: { id: statusId },
        data: updateData,
        select: {
          id: true,
          name: true,
          color: true,
          position: true,
        },
      });

      return res.json({
        status: updated,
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
 * DELETE /api/workspaces/:workspaceId/projects/:projectId/statuses/:statusId
 * Eliminar un estado (soft delete eliminando el registro).
 */
router.delete(
  '/:statusId',
  authMiddleware,
  workspaceMemberMiddleware('ADMIN'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const projectId = extractParamId(req, 'projectId');
      const statusId = extractParamId(req, 'statusId');

      if (!workspaceId || !projectId || !statusId) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      // Verificar aislamiento de workspace
      if (workspaceId !== req.workspaceMember?.workspace_id) {
        return res.status(403).json({
          error: 'Workspace isolation violation detected',
        });
      }

      // Aislamiento real: el status debe pertenecer al proyecto Y el proyecto al
      // workspace del solicitante (evita IDOR entre workspaces).
      const status = isUuid(statusId) && isUuid(projectId) ? await prisma.projectStatus.findFirst({
        where: {
          id: statusId,
          project_id: projectId,
          project: { workspace_id: workspaceId, is_active: true },
        },
      }) : null;

      if (!status) {
        return res.status(404).json({
          error: 'Status not found',
        });
      }

      // Un status con issues no se puede borrar (FK NO ACTION en issue.status_id).
      const inUse = await prisma.issue.count({ where: { status_id: statusId } });
      if (inUse > 0) {
        return res.status(409).json({
          error: 'Status in use',
          detail: 'Move or delete the issues in this status before deleting it',
        });
      }

      await prisma.projectStatus.delete({
        where: { id: statusId },
      });

      return res.json({
        message: 'Status deleted successfully',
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
