/**
 * TaskFlow - Middleware de autenticación JWT Express (OBLIGATORIO)
 * Valida JWT emitido por Supabase Auth usando JWKS (claves asimétricas ES256).
 * NO Auth.js. NO service_role_key para validar tokens de usuario.
 *
 * Evidencia de configuración del proyecto Supabase (sppvxfdocxfyqznbvhss):
 * - GET https://sppvxfdocxfyqznbvhss.supabase.co/auth/v1/.well-known/jwks.json
 *   retorna {"alg":"ES256","crv":"P-256","kty":"EC",...}
 * - Por tanto, los JWT se firman con ES256 (clave elíptica asimétrica).
 * - HS256 y RS256 NO son válidos para este proyecto.
 *
 * Se valida:
 *   • Firma mediante JWKS (resolución por kid, rotación automática de claves)
 *   • Algoritmo ES256 exclusivamente
 *   • Issuer: https://<proyecto>.supabase.co/auth/v1
 *   • Audience: authenticated
 *   • Expiración (exp) – verificada automáticamente por jsonwebtoken
 *
 * El identificador de usuario se obtiene del claim "sub" (estándar OIDC),
 * nunca de un campo enviado por el frontend.
 */

import { Request, Response, NextFunction } from 'express';
import { verify, JwtPayload } from 'jsonwebtoken';
import { JwksClient } from 'jwks-rsa';

// ==========================================
// Configuración de Supabase Auth (desde SUPABASE_PROJECT_REF)
// ==========================================

const SUPABASE_AUDIENCE = 'authenticated';
const ALGORITHMS: Array<'ES256'> = ['ES256'];

// Un project ref de Supabase es alfanumérico en minúsculas; se valida para no
// construir URLs de issuer/JWKS arbitrarias a partir de la configuración.
const PROJECT_REF_PATTERN = /^[a-z0-9]+$/;
// Los kid de Supabase son UUID; se acota el formato para no consultar JWKS con basura.
const KID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;



interface SupabaseAuthConfig {
  issuer: string;
  jwksClient: JwksClient;
}

let cachedAuthConfig: SupabaseAuthConfig | null = null;

/**
 * Issuer de Supabase Auth: SUPABASE_LOCAL_AUTH_URL (solo Supabase local de E2E, p. ej.
 * http://127.0.0.1:54321/auth/v1) o, si no está, el derivado de SUPABASE_PROJECT_REF.
 * El override solo acepta loopback para que nunca pueda desviar la verificación en un
 * entorno desplegado. Devuelve null si la configuración falta o es inválida.
 */
export function resolveSupabaseIssuer(env: NodeJS.ProcessEnv = process.env): string | null {
  const localUrl = env.SUPABASE_LOCAL_AUTH_URL?.trim();
  if (localUrl) {
    try {
      const url = new URL(localUrl);
      const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
      return loopback && url.protocol === 'http:' ? localUrl.replace(/\/+$/, '') : null;
    } catch {
      return null;
    }
  }
  const projectRef = env.SUPABASE_PROJECT_REF?.trim();
  if (!projectRef || !PROJECT_REF_PATTERN.test(projectRef)) {
    return null;
  }
  return `https://${projectRef}.supabase.co/auth/v1`;
}

/**
 * Configuración de verificación (issuer + JWKS).
 * Se resuelve en la primera petición (después de que dotenv cargó el entorno)
 * y se cachea; el cliente JWKS cachea las claves públicas y soporta rotación por kid.
 */
export function getSupabaseAuthConfig(): SupabaseAuthConfig | null {
  const issuer = resolveSupabaseIssuer();
  if (!issuer) {
    return null;
  }
  if (!cachedAuthConfig || cachedAuthConfig.issuer !== issuer) {
    cachedAuthConfig = {
      issuer,
      jwksClient: new JwksClient({
        jwksUri: `${issuer}/.well-known/jwks.json`,
        cache: true,
        rateLimit: true,
      }),
    };
  }
  return cachedAuthConfig;
}

// ==========================================
// Tipos
// ==========================================

type JWTPayload = {
  sub: string;           // Identificador del usuario (Supabase auth.users.uid)
  email?: string;
  role?: string;
  aud?: string | string[];
  iss?: string;
  exp?: number;
  iat?: number;
} & JwtPayload;

interface AuthenticatedRequest extends Request {
  userId?: string;
  email?: string;
  user?: {
    id: string;
    email?: string;
    role?: string;
  };
}

// ==========================================
// Middleware de autenticación JWT
// ==========================================

export async function authMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        error: 'No authentication token',
        detail: 'Provide Bearer token in Authorization header',
      });
      return;
    }

    const token = authHeader.slice(7); // quitar "Bearer "

    const authConfig = getSupabaseAuthConfig();
    if (!authConfig) {
      // Error de configuración del servidor, no del cliente: no se acepta ningún token.
      console.error('[auth] SUPABASE_PROJECT_REF (o SUPABASE_LOCAL_AUTH_URL) no está definida o es inválida.');
      res.status(500).json({
        error: 'Authentication not configured',
        detail: 'The server cannot verify tokens',
      });
      return;
    }
    const { issuer, jwksClient } = authConfig;

    // jsonwebtoken envuelve los errores del callback de clave: se marca aparte si el JWKS no respondió.
    let jwksUnavailable = false;
    const payload = await new Promise<JWTPayload>((resolve, reject) => {
      verify(
        token,
        (header: any, callback: (err: Error | null, key?: string) => void) => {
          const kid = header.kid;
          if (typeof kid !== 'string' || !KID_PATTERN.test(kid)) {
            return callback(new Error('Token sin kid válido en el encabezado'), undefined);
          }

          jwksClient.getSigningKey(kid, (err, key) => {
            if (err && err.name !== 'SigningKeyNotFoundError') {
              jwksUnavailable = true;
              return callback(new Error(`JWKS no disponible: ${err.name}`), undefined);
            }
            if (err || !key) {
              return callback(
                new Error(`No se encontró clave pública para kid: ${kid}`),
                undefined
              );
            }
            const signingKey = key.getPublicKey();
            callback(null, signingKey);
          });
        },
        {
          algorithms: ALGORITHMS,
          issuer,
          audience: SUPABASE_AUDIENCE,
        },
        (err, decoded) => {
          if (err) {
            reject(jwksUnavailable ? Object.assign(err, { jwksUnavailable: true }) : err);
          } else if (!decoded) {
            reject(new Error('Token sin payload válido'));
          } else {
            resolve(decoded as JWTPayload);
          }
        }
      );
    });

    // Usuarios anónimos de Supabase: la app exige una cuenta con email.
    if (payload.is_anonymous === true) {
      res.status(401).json({ error: 'Invalid token', detail: 'Anonymous sessions are not allowed' });
      return;
    }

    // El sub es el identificador canónico del usuario en Supabase Auth
    req.userId = payload.sub;
    req.email = payload.email;
    req.user = {
      id: payload.sub,
      email: payload.email,
      role: payload.role,
    };

    // Límite por usuario verificado (lo configura createApp): con el sub del token
    // ya validado nadie puede gastar el cupo de otra persona.
    const sessionLimit = req.app?.locals?.sessionLimit as ((rq: Request, rs: Response, nx: NextFunction) => void) | undefined;
    if (sessionLimit) return sessionLimit(req, res, next);
    next();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // 503 y no 401: el frontend cierra la sesión ante un 401, y una caída del JWKS no debe desloguear a todos.
    if ((error as { jwksUnavailable?: boolean })?.jwksUnavailable) {
      console.error('[auth]', message);
      res.status(503).json({ error: 'Authentication temporarily unavailable', detail: 'Try again in a moment' });
      return;
    }
    res.status(401).json({
      error: 'Invalid token',
      detail: 'Token expired or invalid - re-authenticate',
      ...(process.env.NODE_ENV === 'development' ? { reason: message } : {}),
    });
  }
}

// ==========================================
// Middleware de verificación de permisos por rol
// NOTA: este rol proviene del JWT de Supabase, NO de WorkspaceMember.
// Los roles de workspace se verifican a nivel de servicio tras consultar Prisma.
// ==========================================

export function permissionMiddleware(requiredRole = 'member') {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const userRole = req.user?.role;

    if (!userRole) {
      return res.status(403).json({
        error: 'Insufficient permissions',
        detail: 'User role not found in token',
      });
    }

    const roleHierarchy = ['guest', 'member', 'admin', 'owner'];
    const userIndex = roleHierarchy.indexOf(userRole);
    const requiredIndex = roleHierarchy.indexOf(requiredRole);

    if (userIndex === -1 || requiredIndex > userIndex) {
      return res.status(403).json({
        error: 'Insufficient permissions',
        required_role: requiredRole,
        current_role: userRole,
      });
    }

    next();
  };
}
