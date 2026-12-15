/**
 * TaskFlow - Rutas de Proyectos (Express)
 * Gestión de proyectos dentro de workspaces.
 *
 * Reglas de negocio:
 *   • Un proyecto pertenece a un workspace (FK workspace_id).
 *   * El slug es único dentro de un workspace (@@unique([workspace_id, slug])).
 *   • Solo miembros activos del workspace pueden ver/crear/editar/eliminar proyectos.
 *   • OWNER y ADMIN pueden crear, editar y eliminar proyectos.
 *   • MEMBER y GUEST solo pueden leer.
 *   • El creador del proyecto se registra en created_by_id (viene del JWT, no del frontend).
 */

import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { workspaceMemberMiddleware, WorkspaceRole } from '../middleware/workspace';
import prisma from '@taskflow/db';
import { randomUUID } from 'crypto';
import { isUuid } from '../lib/ids';
import { recordActivity } from '../lib/activity';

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

// Roles que pueden crear proyectos
const CAN_CREATE_PROJECT: WorkspaceRole[] = ['OWNER', 'ADMIN', 'MEMBER'];
// Roles que pueden editar/eliminar proyectos
const CAN_MANAGE_PROJECT: WorkspaceRole[] = ['OWNER', 'ADMIN'];

function extractParamId(req: Request, paramName: string): string | undefined {
  const val = req.params[paramName];
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val[0];
  return undefined;
}

/**
 * POST /api/workspaces/:workspaceId/projects
 * Crear un nuevo proyecto dentro de un workspace.
 * Requiere membresía activa (OWNER, ADMIN o MEMBER).
 * El created_by_id se obtiene del JWT, no del frontend.
 */
router.post(
  '/',
  authMiddleware,
  workspaceMemberMiddleware('MEMBER'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const requesterUserId = req.userId;
      const requesterRole = req.workspaceMember?.role;

      if (!workspaceId || !requesterUserId || !requesterRole) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      const canCreate = CAN_CREATE_PROJECT.includes(requesterRole as WorkspaceRole);
      if (!canCreate) {
        return res.status(403).json({
          error: 'Insufficient permissions',
          detail: `${requesterRole} cannot create projects`,
        });
      }

      const { name, slug, project_key, description, icon_url, settings } = req.body;

      if (!name || typeof name !== 'string' || name.trim().length === 0) {
        return res.status(400).json({
          error: 'Name is required',
          detail: 'Provide a valid project name',
        });
      }

      if (!project_key || typeof project_key !== 'string' || project_key.trim().length === 0) {
        return res.status(400).json({
          error: 'Project key is required',
          detail: 'Provide a project key (e.g., WEB, API, MOBILE)',
        });
      }

      const projectSlug = slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const projectKey = project_key.trim().toUpperCase();
      const projectId = randomUUID();

      try {
        const project = await prisma.project.create({
          data: {
            id: projectId,
            workspace_id: workspaceId,
            name: name.trim(),
            slug: projectSlug,
            project_key: projectKey,
            description: description || null,
            icon_url: icon_url || null,
            settings: settings || {},
            is_active: true,
            created_by_id: requesterUserId,
          },
          select: {
            id: true,
            workspace_id: true,
            name: true,
            slug: true,
            project_key: true,
            description: true,
            icon_url: true,
            settings: true,
            is_active: true,
            archived_at: true,
            created_by_id: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        await recordActivity({
          workspaceId, actorId: requesterUserId, entityType: 'project', entityId: project.id,
          action: 'project_created', changed: { name: project.name, project_key: project.project_key, project_id: project.id },
        });

        return res.status(201).json({
          project,
          user_role: requesterRole,
        });
      } catch (error: any) {
        if (error.code === 'P2002') {
          return res.status(409).json({
            error: 'Slug already exists in this workspace',
            detail: 'A project with this slug already exists in the workspace',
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
 * GET /api/workspaces/:workspaceId/projects
 * Listar proyectos de un workspace.
 * Requiere membresía activa (cualquier rol).
 */
router.get(
  '/',
  authMiddleware,
  workspaceMemberMiddleware('GUEST'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;

      if (!workspaceId) {
        return res.status(400).json({
          error: 'Workspace ID not found',
        });
      }

      const projects = await prisma.project.findMany({
        where: {
          workspace_id: workspaceId,
          is_active: true,
        },
        select: {
          id: true,
          workspace_id: true,
          name: true,
          slug: true,
          project_key: true,
          description: true,
          icon_url: true,
          settings: true,
          is_active: true,
          archived_at: true,
          created_by_id: true,
          createdAt: true,
          updatedAt: true,
          _count: {
            select: {
              issues: true,
              statuses: true,
            },
          },
        },
        orderBy: {
          createdAt: 'desc',
        },
      });

      return res.json({
        projects,
        count: projects.length,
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
 * GET /api/workspaces/:workspaceId/projects/:projectId
 * Obtener detalles de un proyecto.
 * Requiere membresía activa en el workspace.
 */
router.get(
  '/:projectId',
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

      const project = isUuid(projectId) ? await prisma.project.findFirst({
        where: {
          id: projectId,
          workspace_id: workspaceId,
          is_active: true,
        },
        select: {
          id: true,
          workspace_id: true,
          name: true,
          slug: true,
          project_key: true,
          description: true,
          icon_url: true,
          workflow_schema: true,
          settings: true,
          is_active: true,
          archived_at: true,
          created_by_id: true,
          createdAt: true,
          updatedAt: true,
          _count: {
            select: {
              issues: true,
              statuses: true,
            },
          },
        },
      }) : null;

      if (!project) {
        return res.status(404).json({
          error: 'Project not found',
          detail: 'The project does not exist in this workspace or is archived',
        });
      }

      return res.json({
        project,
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
 * PATCH /api/workspaces/:workspaceId/projects/:projectId
 * Actualizar un proyecto.
 * Requiere rol OWNER o ADMIN en el workspace.
 */
router.patch(
  '/:projectId',
  authMiddleware,
  workspaceMemberMiddleware('ADMIN'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const projectId = extractParamId(req, 'projectId');
      const { name, slug, project_key, description, icon_url, settings, is_active, archived_at } = req.body;

      if (!workspaceId || !projectId) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      const project = isUuid(projectId) ? await prisma.project.findFirst({
        where: {
          id: projectId,
          workspace_id: workspaceId,
        },
      }) : null;

      if (!project) {
        return res.status(404).json({
          error: 'Project not found',
        });
      }

      try {
        const updated = await prisma.project.update({
          where: {
            id: projectId,
          },
          data: {
            name: name !== undefined ? name.trim() : undefined,
            slug: slug !== undefined ? slug : undefined,
            project_key: project_key !== undefined ? project_key.trim().toUpperCase() : undefined,
            description: description !== undefined ? description : undefined,
            icon_url: icon_url !== undefined ? icon_url : undefined,
            settings: settings !== undefined ? settings : undefined,
            is_active: is_active !== undefined ? is_active : undefined,
            archived_at: archived_at !== undefined ? archived_at : undefined,
          },
          select: {
            id: true,
            name: true,
            slug: true,
            project_key: true,
            description: true,
            icon_url: true,
            settings: true,
            is_active: true,
            archived_at: true,
            updatedAt: true,
          },
        });

        return res.json({
          project: updated,
        });
      } catch (error: any) {
        if (error.code === 'P2002') {
          return res.status(409).json({
            error: 'Slug already exists in this workspace',
            detail: 'A project with this slug already exists in the workspace',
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
 * DELETE /api/workspaces/:workspaceId/projects/:projectId
 * Eliminar un proyecto (soft delete mediante archived_at).
 * Requiere rol OWNER en el workspace.
 */
router.delete(
  '/:projectId',
  authMiddleware,
  workspaceMemberMiddleware('OWNER'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const projectId = extractParamId(req, 'projectId');

      if (!workspaceId || !projectId) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      const project = isUuid(projectId) ? await prisma.project.findFirst({
        where: {
          id: projectId,
          workspace_id: workspaceId,
        },
      }) : null;

      if (!project) {
        return res.status(404).json({
          error: 'Project not found',
        });
      }

      if (project.archived_at !== null) {
        return res.status(400).json({
          error: 'Project already archived',
        });
      }

      // Verificar que el usuario es OWNER del proyecto o el creador original
      const projectOwnerId = await prisma.workspaceMember.findFirst({
        where: {
          workspace_id: workspaceId,
          user_id: req.userId!,
        },
      });

      if (projectOwnerId?.role !== 'OWNER') {
        return res.status(403).json({
          error: 'Not authorized',
          detail: 'Only OWNER role can delete projects',
        });
      }

      await prisma.project.update({
        where: {
          id: projectId,
        },
        data: {
          archived_at: new Date(),
          is_active: false,
        },
      });

      return res.json({
        message: 'Project archived successfully',
        project_id: projectId,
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
