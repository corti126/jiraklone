import { sendError } from '../lib/http';
/**
 * TaskFlow - Rutas de Workspaces (Express)
 * Gestión de workspaces y membresía inicial (OWNER).
 */

import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { workspaceMemberMiddleware, WorkspaceRole } from '../middleware/workspace';
import prisma from '@taskflow/db';
import { randomBytes, randomUUID } from 'crypto';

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

/**
 * POST /api/workspaces
 * Crear un nuevo workspace.
 * El usuario autenticado se asigna como OWNER mediante una transacción.
 * No se acepta owner_id desde el frontend.
 */
router.post(
  '/',
  authMiddleware,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.userId;

      if (!userId) {
        return res.status(401).json({
          error: 'No authentication token',
          detail: 'User ID not found in token',
        });
      }

      const { name, slug, icon_url, theme_color, settings } = req.body;

      if (!name || typeof name !== 'string' || name.trim().length === 0) {
        return res.status(400).json({
          error: 'Name is required',
          detail: 'Provide a valid workspace name',
        });
      }
      if (name.trim().length > 100) return res.status(400).json({ error: 'Invalid name', detail: 'Max 100 characters' });
      if (slug !== undefined && slug !== null && slug !== '' && !(typeof slug === 'string' && /^[a-z0-9-]{1,50}$/.test(slug))) {
        return res.status(400).json({ error: 'Invalid slug', detail: 'Use up to 50 lowercase letters, digits or hyphens' });
      }
      if (theme_color !== undefined && theme_color !== null && theme_color !== '' && !(typeof theme_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(theme_color))) {
        return res.status(400).json({ error: 'Invalid theme_color', detail: 'Use #RRGGBB' });
      }
      if (icon_url !== undefined && icon_url !== null && !(typeof icon_url === 'string' && icon_url.length <= 500)) {
        return res.status(400).json({ error: 'Invalid icon_url', detail: 'Max 500 characters' });
      }

      // El slug es único en toda la plataforma: el generado lleva un sufijo aleatorio para que
      // dos equipos puedan usar el mismo nombre sin chocar ni revelar que el otro existe.
      const base = name.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'workspace';
      const workspaceSlug = slug || `${base}-${randomBytes(4).toString('hex')}`;
      const workspaceId = randomUUID();

      try {
        // Transacción: crear workspace y membresía OWNER del creador
        const result = await prisma.$transaction(async (tx) => {
          const workspace = await tx.workspace.create({
            data: {
              id: workspaceId,
              name: name.trim(),
              slug: workspaceSlug,
              icon_url: icon_url || null,
              theme_color: theme_color || null,
              settings: settings || {},
              is_active: true,
              createdBy: userId,
            },
            select: {
              id: true,
              name: true,
              slug: true,
              is_active: true,
              createdAt: true,
            },
          });

          await tx.workspaceMember.create({
            data: {
              id: randomUUID(),
              workspace_id: workspace.id,
              user_id: userId,
              role: 'OWNER',
              is_active: true,
            },
          });

          return workspace;
        });

        return res.status(201).json({
          workspace: result,
          user_role: 'OWNER',
        });
      } catch (error: any) {
        if (error.code === 'P2002') {
          return res.status(409).json({
            error: 'Slug already exists',
            detail: 'A workspace with this slug already exists',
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
 * GET /api/workspaces
 * Listar workspaces donde el usuario tiene membresía activa.
 * Incluye el rol del usuario en cada workspace.
 */
router.get(
  '/',
  authMiddleware,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.userId;

      if (!userId) {
        return res.status(401).json({
          error: 'No authentication token',
          detail: 'User ID not found in token',
        });
      }

      const memberships = await prisma.workspaceMember.findMany({
        where: {
          user_id: userId,
          is_active: true,
        },
        include: {
          workspace: {
            select: {
              id: true,
              name: true,
              slug: true,
              icon_url: true,
              theme_color: true,
              is_active: true,
              createdAt: true,
            },
          },
        },
        orderBy: {
          joined_at: 'desc',
        },
      });

      const workspaces = memberships.map((m) => ({
        id: m.workspace.id,
        name: m.workspace.name,
        slug: m.workspace.slug,
        icon_url: m.workspace.icon_url,
        theme_color: m.workspace.theme_color,
        is_active: m.workspace.is_active,
        createdAt: m.workspace.createdAt,
        user_role: m.role,
        user_is_active: m.is_active,
      }));

      return res.json({
        workspaces,
        count: workspaces.length,
      });
    } catch (error) {
      return sendError(res, error);
    }
  }
);

/**
 * GET /api/workspaces/:workspaceId
 * Obtener detalles de un workspace.
 * Exige membresía activa del usuario solicitante.
 * (El parámetro se llama :workspaceId para que workspaceMemberMiddleware lo lea;
 *  la URL pública no cambia.)
 */
router.get(
  '/:workspaceId',
  authMiddleware,
  workspaceMemberMiddleware('GUEST'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      return res.json({
        workspace: req.workspace,
        user_role: req.workspaceMember?.role,
      });
    } catch (error) {
      return sendError(res, error);
    }
  }
);

export default router;
