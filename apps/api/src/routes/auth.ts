/**
 * TaskFlow - Rutas de autenticación (Express)
 * Endpoint protegido para obtener/crear el perfil del usuario autenticado.
 */

import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import prisma from '@taskflow/db';

interface AuthenticatedRequest extends Request {
  userId?: string;
  email?: string;
  user?: {
    id: string;
    email?: string;
    role?: string;
  };
}

const router = Router();

/**
 * GET /api/auth/me
 * Retorna el perfil del usuario autenticado.
 * Si el Profile no existe, lo crea automáticamente con los datos del JWT.
 * No permite modificar el ID ni asignar roles desde el frontend.
 * Requiere que el JWT contenga un email válido.
 */
router.get('/me', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.userId;
    const email = req.email;

    if (!userId) {
      return res.status(401).json({
        error: 'No authentication token',
        detail: 'User ID not found in token',
      });
    }

    // El email es obligatorio en Supabase Auth (email/password).
    // Si falta, responder con error controlado en lugar de crear un Profile con email vacío.
    if (!email || typeof email !== 'string' || email.trim().length === 0) {
      return res.status(400).json({
        error: 'Email missing from token',
        detail: 'The authentication token does not contain a valid email',
      });
    }

    // Upsert atómico: crear si no existe, actualizar solo email si ya existe.
    // Nunca se permite modificar el id ni el role_base desde este endpoint.
    const profile = await prisma.profile.upsert({
      where: { id: userId },
      update: {
        email: email,
      },
      create: {
        id: userId,
        email: email,
        role_base: 'user',
      },
      select: {
        id: true,
        email: true,
        full_name: true,
        avatar_url: true,
        role_base: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return res.json({
      user: {
        id: profile.id,
        email: profile.email,
        full_name: profile.full_name,
        avatar_url: profile.avatar_url,
        role_base: profile.role_base,
      },
      authenticated: true,
    });
  } catch (error) {
    return res.status(500).json({
      error: 'Internal server error',
      detail: process.env.NODE_ENV === 'development' ? String(error) : undefined,
    });
  }
});

export default router;
