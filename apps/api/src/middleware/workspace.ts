/**
 * TaskFlow - Middleware de autorización por membresía de workspace (OBLIGATORIO)
 *
 * Verifica la membresía REAL del usuario en un workspace consultando WorkspaceMember
 * a través de Prisma. NO utiliza el rol del JWT de Supabase.
 *
 * Roles válidos: OWNER > ADMIN > MEMBER > GUEST
 */

import { Request, Response, NextFunction } from 'express';
import prisma from '@taskflow/db';
import { isUuid } from '../lib/ids';


type WorkspaceRole = 'OWNER' | 'ADMIN' | 'MEMBER' | 'GUEST';

const ROLE_HIERARCHY: Record<WorkspaceRole, number> = {
  GUEST: 0,
  MEMBER: 1,
  ADMIN: 2,
  OWNER: 3,
};

interface AuthenticatedRequest extends Request {
  userId?: string;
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

/**
 * Extrae el workspaceId EXCLUSIVAMENTE del parámetro de ruta :workspaceId.
 * Nunca se lee del body ni de la query: la autorización no puede depender de
 * un valor que el cliente elige libremente fuera de la URL del recurso.
 * Los routers anidados deben usar Router({ mergeParams: true }).
 */
function extractWorkspaceId(req: AuthenticatedRequest): string | undefined {
  const paramWorkspaceId = req.params.workspaceId;
  if (typeof paramWorkspaceId === 'string' && paramWorkspaceId.length > 0) {
    return paramWorkspaceId;
  }
  return undefined;
}

/**
 * Middleware de autorización por membresía de workspace.
 */
export function workspaceMemberMiddleware(requiredRole: WorkspaceRole = 'MEMBER') {
  return async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const userId = req.userId;

      if (!userId) {
        res.status(401).json({
          error: 'No authentication token',
          detail: 'User ID not found in request',
        });
        return;
      }

      const workspaceId = extractWorkspaceId(req);

      if (!workspaceId) {
        res.status(400).json({
          error: 'Workspace ID not provided',
          detail: 'Provide workspace ID in route parameters or request body',
        });
        return;
      }

      const membership = isUuid(workspaceId) ? await prisma.workspaceMember.findUnique({
        where: {
          workspace_id_user_id: {
            workspace_id: workspaceId,
            user_id: userId,
          },
        },
        include: {
          workspace: {
            select: {
              id: true,
              name: true,
              slug: true,
              is_active: true,
            },
          },
        },
      }) : null;

      if (!membership) {
        res.status(403).json({
          error: 'Insufficient permissions',
          detail: 'User is not a member of this workspace',
        });
        return;
      }

      if (!membership.is_active || !membership.workspace.is_active) {
        res.status(403).json({
          error: 'Insufficient permissions',
          detail: 'Workspace membership is not active',
        });
        return;
      }

      const userRole = membership.role as WorkspaceRole;
      const userLevel = ROLE_HIERARCHY[userRole];
      const requiredLevel = ROLE_HIERARCHY[requiredRole];

      if (userLevel === undefined || userLevel < requiredLevel) {
        res.status(403).json({
          error: 'Insufficient permissions',
          detail: `Required role: ${requiredRole}, current role: ${userRole}`,
          required_role: requiredRole,
          current_role: userRole,
        });
        return;
      }

      req.workspaceMember = {
        id: membership.id,
        workspace_id: membership.workspace_id,
        user_id: membership.user_id,
        role: userRole,
        is_active: membership.is_active,
      };

      req.workspace = {
        id: membership.workspace.id,
        name: membership.workspace.name,
        slug: membership.workspace.slug,
        is_active: membership.workspace.is_active,
      };

      next();
    } catch (error) {
      res.status(500).json({
        error: 'Internal server error',
        detail: process.env.NODE_ENV === 'development' ? String(error) : undefined,
      });
    }
  };
}

export { WorkspaceRole, ROLE_HIERARCHY };
