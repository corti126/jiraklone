/**
 * TaskFlow - Rutas de Miembros de Workspace (Express)
 * Gestión de miembros, roles y autorización dentro de un workspace.
 *
 * PROTECCIÓN DEL ÚLTIMO OWNER (corrección crítica de auditoría):
 *   Todas las operaciones que pueden degradar o desactivar un OWNER
 *   (PATCH y DELETE) adquieren un bloqueo SELECT ... FOR UPDATE sobre
 *   la fila del workspace dentro de una transacción interactiva de Prisma.
 *   Esto garantiza que dos solicitudes concurrentes no puedan dejar el
 *   workspace sin OWNER activo.
 */

import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { workspaceMemberMiddleware, WorkspaceRole } from '../middleware/workspace';
import prisma from '@taskflow/db';
import { randomUUID } from 'crypto';
import { isUuid } from '../lib/ids';
import { sendError } from '../lib/http';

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

const router = Router();

// Roles que un solicitante puede asignar a nuevos miembros (POST)
const ASSIGNABLE_ROLES: Record<WorkspaceRole, WorkspaceRole[]> = {
  OWNER: ['ADMIN', 'MEMBER', 'GUEST'],
  ADMIN: ['MEMBER', 'GUEST'],
  MEMBER: [],
  GUEST: [],
};

// Roles que un solicitante puede modificar en miembros existentes (PATCH)
const MODIFIABLE_ROLES: Record<WorkspaceRole, WorkspaceRole[]> = {
  OWNER: ['ADMIN', 'MEMBER', 'GUEST'],
  ADMIN: ['MEMBER', 'GUEST'],
  MEMBER: [],
  GUEST: [],
};

// Roles que un solicitante puede modificar en sí mismo
const SELF_MODIFIABLE_ROLES: Record<WorkspaceRole, WorkspaceRole[]> = {
  OWNER: [], // OWNER no puede degradarse a sí mismo si es el último
  ADMIN: [], // ADMIN no puede autoelevarse
  MEMBER: [],
  GUEST: [],
};

function extractParamId(req: Request, paramName: string): string | undefined {
  const val = req.params[paramName];
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val[0];
  return undefined;
}

/**
 * Bloquea la fila del workspace con SELECT ... FOR UPDATE dentro de una
 * transacción interactiva de Prisma. Retorna el workspace bloqueado.
 */
async function lockWorkspace(tx: any, workspaceId: string) {
  const result = await tx.$queryRawUnsafe(
    `SELECT id FROM "workspace" WHERE id = $1 FOR UPDATE`,
    workspaceId
  );
  if (!result || result.length === 0) {
    throw new Error('WORKSPACE_NOT_FOUND');
  }
  return result[0];
}

/**
 * Cuenta OWNER activos dentro de una transacción ya bloqueada.
 */
async function countActiveOwners(tx: any, workspaceId: string): Promise<number> {
  const result = await tx.$queryRawUnsafe(
    `SELECT COUNT(*)::int AS count FROM "workspace_member" WHERE "workspace_id" = $1 AND "role" = 'OWNER' AND "is_active" = TRUE`,
    workspaceId
  );
  return Number(result?.[0]?.count ?? 0);
}

/**
 * GET /api/workspaces/:workspaceId/members
 * Cualquier miembro activo (GUEST+) puede listar miembros.
 */
router.get(
  '/:workspaceId/members',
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

      const members = await prisma.workspaceMember.findMany({
        where: {
          workspace_id: workspaceId,
          is_active: true,
        },
        include: {
          profile: {
            select: {
              id: true,
              email: true,
              full_name: true,
              avatar_url: true,
              role_base: true,
            },
          },
        },
        // Prisma exige un array para ordenar por más de un campo; el objeto con
        // dos claves lanzaba PrismaClientValidationError (500 en cualquier base real).
        // Nota: 'role' ordena alfabéticamente (ADMIN, GUEST, MEMBER, OWNER), no por jerarquía.
        orderBy: [{ role: 'asc' }, { joined_at: 'asc' }],
      });

      return res.json({
        members: members.map((m) => ({
          id: m.id,
          user_id: m.user_id,
          workspace_id: m.workspace_id,
          role: m.role,
          is_active: m.is_active,
          joined_at: m.joined_at,
          invited_by: m.invited_by,
          profile: m.profile,
        })),
        count: members.length,
      });
    } catch (error) {
      return sendError(res, error);
    }
  }
);

/**
 * POST /api/workspaces/:workspaceId/members
 * Agregar miembro.
 *   OWNER: puede agregar MEMBER, GUEST, ADMIN.
 *   ADMIN: puede agregar MEMBER, GUEST. No ADMIN ni OWNER.
 *   No se puede asignar OWNER mediante este endpoint.
 */
router.post(
  '/:workspaceId/members',
  authMiddleware,
  workspaceMemberMiddleware('GUEST'),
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

      const requesterRoleTyped = requesterRole as WorkspaceRole;
      const assignable = ASSIGNABLE_ROLES[requesterRoleTyped];

      if (!assignable || assignable.length === 0) {
        return res.status(403).json({
          error: 'Insufficient permissions',
          detail: `${requesterRoleTyped} cannot add members`,
        });
      }

      const { user_id: bodyUserId, email: bodyEmail, role: targetRole = 'MEMBER' } = req.body;

      // Alternativa a user_id: email de un usuario que ya inició sesión al menos una vez
      // (tiene profile). No se crean cuentas ni invitaciones por email.
      let targetUserId: unknown = bodyUserId;
      if (!targetUserId && typeof bodyEmail === 'string' && bodyEmail.trim()) {
        const byEmail = await prisma.profile.findFirst({
          // Coincidencia exacta (Supabase guarda el email en minúsculas). Sin ILIKE: '_' y '%'
          // en un email no deben actuar como comodines.
          where: { email: bodyEmail.trim().toLowerCase() },
          select: { id: true },
        });
        if (!byEmail) {
          return res.status(404).json({
            error: 'User not found',
            detail: 'No user with that email has signed in to JiraKlone yet',
          });
        }
        targetUserId = byEmail.id;
      }

      if (!targetUserId || typeof targetUserId !== 'string') {
        return res.status(400).json({
          error: 'user_id is required',
          detail: 'Provide the user ID (or email) of the member to add',
        });
      }

      if (!ASSIGNABLE_ROLES.OWNER.includes(targetRole as WorkspaceRole)) {
        return res.status(400).json({
          error: 'Invalid role',
          detail: `Allowed roles: ${ASSIGNABLE_ROLES.OWNER.join(', ')}`,
        });
      }

      // No se puede asignar OWNER mediante este endpoint
      if (targetRole === 'OWNER') {
        return res.status(403).json({
          error: 'Cannot assign OWNER role',
          detail: 'OWNER role cannot be assigned via member invitation endpoint',
        });
      }

      // El solicitante no puede asignar un rol que no está en su lista asignable
      if (!assignable.includes(targetRole as WorkspaceRole)) {
        return res.status(403).json({
          error: 'Insufficient permissions',
          detail: `${requesterRoleTyped} cannot assign role ${targetRole}`,
        });
      }

      // Validar que el usuario objetivo exista
      const targetProfile = isUuid(targetUserId) ? await prisma.profile.findUnique({
        where: { id: targetUserId },
        select: { id: true, email: true },
      }) : null;

      if (!targetProfile) {
        return res.status(404).json({
          error: 'User not found',
          detail: 'The specified user does not have a profile',
        });
      }

      // Verificar que el target no sea ya miembro activo de este workspace
      const existingMembership = await prisma.workspaceMember.findUnique({
        where: {
          workspace_id_user_id: {
            workspace_id: workspaceId,
            user_id: targetUserId,
          },
        },
      });

      if (existingMembership && existingMembership.is_active) {
        return res.status(409).json({
          error: 'User already a member',
          detail: 'The user is already an active member of this workspace',
        });
      }

      try {
        // Ex miembro (soft delete): se reactiva la fila; un create chocaría con el unique (workspace_id, user_id).
        if (existingMembership) {
          const membership = await prisma.workspaceMember.update({
            where: { id: existingMembership.id },
            data: { is_active: true, role: targetRole as WorkspaceRole, invited_by: requesterUserId ?? null, joined_at: new Date() },
            include: { profile: { select: { id: true, email: true, full_name: true, avatar_url: true } } },
          });
          return res.status(201).json({
            member: {
              id: membership.id,
              user_id: membership.user_id,
              workspace_id: membership.workspace_id,
              role: membership.role,
              is_active: membership.is_active,
              joined_at: membership.joined_at,
              invited_by: membership.invited_by,
              profile: (membership as any).profile,
            },
          });
        }

        const createData: any = {
          id: randomUUID(),
          workspace: { connect: { id: workspaceId } },
          profile: { connect: { id: targetUserId } },
          role: targetRole as WorkspaceRole,
          is_active: true,
        };

        if (requesterUserId) {
          createData.invitedBy = { connect: { id: requesterUserId } };
        }

        const membership = await prisma.workspaceMember.create({
          data: createData,
          include: {
            profile: {
              select: {
                id: true,
                email: true,
                full_name: true,
                avatar_url: true,
              },
            },
          },
        });

        return res.status(201).json({
          member: {
            id: membership.id,
            user_id: membership.user_id,
            workspace_id: membership.workspace_id,
            role: membership.role,
            is_active: membership.is_active,
            joined_at: membership.joined_at,
            invited_by: membership.invited_by,
            profile: (membership as any).profile,
          },
        });
      } catch (error: any) {
        if (error.code === 'P2002') {
          return res.status(409).json({
            error: 'User already a member',
            detail: 'The user is already a member of this workspace',
          });
        }
        throw error;
      }
    } catch (error) {
      return sendError(res, error);
    }
  }
);

/**
 * PATCH /api/workspaces/:workspaceId/members/:userId
 * Cambiar rol de un miembro.
 *   OWNER: puede modificar MEMBER, GUEST, ADMIN. No puede asignar OWNER.
 *   ADMIN: puede modificar MEMBER, GUEST. No ADMIN ni OWNER.
 *   No puede dejar el workspace sin OWNER activo.
 *   Protección contra condición de carrera: bloqueo SELECT ... FOR UPDATE.
 */
router.patch(
  '/:workspaceId/members/:userId',
  authMiddleware,
  workspaceMemberMiddleware('GUEST'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const requesterUserId = req.userId;
      const requesterRole = req.workspaceMember?.role;
      const targetUserId = extractParamId(req, 'userId');
      const { role: newRole } = req.body;

      // OWNER se rechaza más abajo con su propio mensaje; cualquier otro valor fuera del contrato es 400.
      if (newRole !== 'OWNER' && !ASSIGNABLE_ROLES.OWNER.includes(newRole as WorkspaceRole)) {
        return res.status(400).json({
          error: 'Invalid role',
          detail: `Allowed roles: ${ASSIGNABLE_ROLES.OWNER.join(', ')}`,
        });
      }

      if (!workspaceId || !requesterUserId || !requesterRole || !targetUserId) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      const requesterRoleTyped = requesterRole as WorkspaceRole;
      const modifiable = MODIFIABLE_ROLES[requesterRoleTyped];

      if (!modifiable || modifiable.length === 0) {
        return res.status(403).json({
          error: 'Insufficient permissions',
          detail: `${requesterRoleTyped} cannot modify member roles`,
        });
      }

      // No se puede asignar OWNER mediante este endpoint
      if (newRole === 'OWNER') {
        return res.status(403).json({
          error: 'Cannot assign OWNER role',
          detail: 'OWNER role cannot be assigned via member modification endpoint',
        });
      }

      // El solicitante no puede asignar un rol que no está en su lista modificable
      if (!modifiable.includes(newRole as WorkspaceRole)) {
        return res.status(403).json({
          error: 'Insufficient permissions',
          detail: `${requesterRoleTyped} cannot assign role ${newRole}`,
        });
      }

      // Autoelevación: un solicitante no puede cambiar su propio rol a uno superior
      if (targetUserId === requesterUserId) {
        const requesterLevel = { GUEST: 0, MEMBER: 1, ADMIN: 2, OWNER: 3 }[requesterRoleTyped];
        const targetLevel = { GUEST: 0, MEMBER: 1, ADMIN: 2, OWNER: 3 }[newRole as WorkspaceRole] ?? -1;
        if (targetLevel > requesterLevel) {
          return res.status(403).json({
            error: 'Self-promotion not allowed',
            detail: 'You cannot elevate your own role',
          });
        }
      }

      // Transacción interactiva con bloqueo SELECT ... FOR UPDATE
      try {
        await prisma.$transaction(async (tx) => {
          // 1. Bloquear la fila del workspace
          await lockWorkspace(tx, workspaceId);

          // 2. Obtener membresía del target dentro de la transacción bloqueada
          const targetMembership = isUuid(targetUserId) ? await tx.workspaceMember.findUnique({
            where: {
              workspace_id_user_id: {
                workspace_id: workspaceId,
                user_id: targetUserId,
              },
            },
          }) : null;

          if (!targetMembership || !targetMembership.is_active) {
            throw new Error('MEMBER_NOT_FOUND');
          }

          // 3. ADMIN no puede modificar OWNER ni ADMN existente
          if (requesterRoleTyped !== 'OWNER') {
            if (targetMembership.role === 'OWNER') {
              throw new Error('CANNOT_MODIFY_OWNER');
            }
            if (targetMembership.role === 'ADMIN') {
              throw new Error('CANNOT_MODIFY_ADMIN');
            }
          }

          // 4. No permitir degradar al último OWNER
          if (
            targetMembership.role === 'OWNER' &&
            newRole !== 'OWNER'
          ) {
            const ownerCount = await countActiveOwners(tx, workspaceId);
            if (ownerCount <= 1) {
              throw new Error('CANNOT_REMOVE_LAST_OWNER');
            }
          }

          // 5. No permitir que un OWNER se degrade a sí mismo si es el último
          if (
            targetUserId === requesterUserId &&
            requesterRoleTyped === 'OWNER' &&
            newRole !== 'OWNER'
          ) {
            const ownerCount = await countActiveOwners(tx, workspaceId);
            if (ownerCount <= 1) {
              throw new Error('CANNOT_REMOVE_LAST_OWNER');
            }
          }

          // 6. Ejecutar el cambio de rol dentro de la misma transacción
          await tx.workspaceMember.update({
            where: {
              workspace_id_user_id: {
                workspace_id: workspaceId,
                user_id: targetUserId,
              },
            },
            data: {
              role: newRole as WorkspaceRole,
            },
          });
        });

        // Obtener el miembro actualizado fuera de la transacción para incluir profile
        const updated = await prisma.workspaceMember.findUnique({
          where: {
            workspace_id_user_id: {
              workspace_id: workspaceId,
              user_id: targetUserId,
            },
          },
          include: {
            profile: {
              select: {
                id: true,
                email: true,
                full_name: true,
                avatar_url: true,
              },
            },
          },
        });

        if (!updated) {
          return res.status(404).json({
            error: 'Member not found',
          });
        }

        return res.json({
          member: {
            id: updated.id,
            user_id: updated.user_id,
            workspace_id: updated.workspace_id,
            role: updated.role,
            is_active: updated.is_active,
            profile: (updated as any).profile,
          },
        });
      } catch (txError: any) {
        const message = txError.message;
        if (message === 'MEMBER_NOT_FOUND') {
          return res.status(404).json({
            error: 'Member not found',
            detail: 'The user is not an active member of this workspace',
          });
        }
        if (message === 'CANNOT_MODIFY_OWNER') {
          return res.status(403).json({
            error: 'Cannot modify OWNER',
            detail: 'Only OWNER can modify the OWNER role',
          });
        }
        if (message === 'CANNOT_MODIFY_ADMIN') {
          return res.status(403).json({
            error: 'Cannot modify ADMIN',
            detail: 'ADMIN cannot modify the ADMIN role',
          });
        }
        if (message === 'CANNOT_REMOVE_LAST_OWNER') {
          return res.status(403).json({
            error: 'Cannot remove last OWNER',
            detail: 'Workspace must have at least one active OWNER',
          });
        }
        if (message === 'WORKSPACE_NOT_FOUND') {
          return res.status(404).json({
            error: 'Workspace not found',
          });
        }
        throw txError;
      }
    } catch (error) {
      return sendError(res, error);
    }
  }
);

/**
 * DELETE /api/workspaces/:workspaceId/members/:userId
 * Eliminar miembro (soft delete).
 *   OWNER: puede eliminar MEMBER, GUEST, ADMIN.
 *   ADMIN: no puede eliminar ADMIN ni OWNER.
 *   No puede dejar el workspace sin OWNER activo.
 *   Protección contra condición de carrera: bloqueo SELECT ... FOR UPDATE.
 */
router.delete(
  '/:workspaceId/members/:userId',
  authMiddleware,
  workspaceMemberMiddleware('GUEST'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const workspaceId = req.workspaceMember?.workspace_id;
      const requesterUserId = req.userId;
      const requesterRole = req.workspaceMember?.role;
      const targetUserId = extractParamId(req, 'userId');

      if (!workspaceId || !requesterUserId || !requesterRole || !targetUserId) {
        return res.status(400).json({
          error: 'Missing required data',
        });
      }

      const requesterRoleTyped = requesterRole as WorkspaceRole;
      const modifiable = MODIFIABLE_ROLES[requesterRoleTyped];

      // Cualquiera puede salir del workspace (quitarse a sí mismo); quitar a otros depende del rol.
      const leaving = targetUserId === requesterUserId;
      if (!leaving && (!modifiable || modifiable.length === 0)) {
        return res.status(403).json({
          error: 'Insufficient permissions',
          detail: `${requesterRoleTyped} cannot remove members`,
        });
      }

      // Transacción interactiva con bloqueo SELECT ... FOR UPDATE
      try {
        await prisma.$transaction(async (tx) => {
          // 1. Bloquear la fila del workspace
          await lockWorkspace(tx, workspaceId);

          // 2. Obtener membresía del target dentro de la transacción bloqueada
          const targetMembership = isUuid(targetUserId) ? await tx.workspaceMember.findUnique({
            where: {
              workspace_id_user_id: {
                workspace_id: workspaceId,
                user_id: targetUserId,
              },
            },
          }) : null;

          if (!targetMembership || !targetMembership.is_active) {
            throw new Error('MEMBER_NOT_FOUND');
          }

          // 3. OWNER no puede eliminarse a sí mismo si es el último
          if (targetUserId === requesterUserId && requesterRoleTyped === 'OWNER') {
            const ownerCount = await countActiveOwners(tx, workspaceId);
            if (ownerCount <= 1) {
              throw new Error('CANNOT_REMOVE_LAST_OWNER');
            }
          }

          // 4. No permitir eliminar al último OWNER
          if (targetMembership.role === 'OWNER') {
            const ownerCount = await countActiveOwners(tx, workspaceId);
            if (ownerCount <= 1) {
              throw new Error('CANNOT_REMOVE_LAST_OWNER');
            }
          }

          // 5. ADMIN no puede eliminar ADMIN ni OWNER (salvo a sí mismo)
          if (requesterRoleTyped !== 'OWNER' && !leaving) {
            if (targetMembership.role === 'OWNER' || targetMembership.role === 'ADMIN') {
              throw new Error('CANNOT_MODIFY_OWNER_OR_ADMIN');
            }
          }

          // 6. Ejecutar soft delete dentro de la misma transacción
          await tx.workspaceMember.update({
            where: {
              workspace_id_user_id: {
                workspace_id: workspaceId,
                user_id: targetUserId,
              },
            },
            data: {
              is_active: false,
            },
          });
        });

        return res.json({
          message: 'Member removed successfully',
          user_id: targetUserId,
        });
      } catch (txError: any) {
        const message = txError.message;
        if (message === 'MEMBER_NOT_FOUND') {
          return res.status(404).json({
            error: 'Member not found',
            detail: 'The user is not an active member of this workspace',
          });
        }
        if (message === 'CANNOT_REMOVE_LAST_OWNER') {
          return res.status(403).json({
            error: 'Cannot remove last OWNER',
            detail: 'Workspace must have at least one active OWNER',
          });
        }
        if (message === 'CANNOT_MODIFY_OWNER_OR_ADMIN') {
          return res.status(403).json({
            error: 'Cannot modify OWNER or ADMIN',
            detail: 'Only OWNER can remove OWNER or ADMIN members',
          });
        }
        if (message === 'WORKSPACE_NOT_FOUND') {
          return res.status(404).json({
            error: 'Workspace not found',
          });
        }
        throw txError;
      }
    } catch (error) {
      return sendError(res, error);
    }
  }
);

export default router;
