/**
 * TaskFlow - Construcción de la aplicación Express (sin abrir puerto).
 *
 * Se separa de index.ts para poder probar la app real con HTTP en tests
 * sin efectos secundarios (listen, dotenv).
 */

import express, { ErrorRequestHandler } from 'express';
import cors, { CorsOptions } from 'cors';
import authRoutes from './routes/auth';
import workspacesRoutes from './routes/workspaces';
import membersRoutes from './routes/members';
import projectsRoutes from './routes/projects';
import issuesRoutes from './routes/issues';
import statusesRoutes from './routes/statuses';
import issueExtrasRoutes from './routes/issueExtras';
import workspaceExtrasRoutes from './routes/workspaceExtras';
import notificationsRoutes from './routes/notifications';

/**
 * Lee la allowlist de orígenes CORS desde CORS_ALLOWED_ORIGINS
 * (lista separada por comas, p. ej. "http://localhost:3000,https://app.example.com").
 */
export function parseAllowedOrigins(raw: string | undefined = process.env.CORS_ALLOWED_ORIGINS): string[] {
  return (raw ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

export function createApp(allowedOrigins: string[] = parseAllowedOrigins()) {
  const app = express();

  if (allowedOrigins.length === 0 && process.env.NODE_ENV !== 'test') {
    console.warn('[api] CORS_ALLOWED_ORIGINS está vacío: se rechazarán todas las peticiones de navegador con origen cruzado.');
  }

  const corsOptions: CorsOptions = {
    origin(origin, callback) {
      // Sin cabecera Origin: petición no originada en navegador (curl, server-to-server).
      // CORS no aplica; la autorización la sigue exigiendo el JWT.
      if (!origin) {
        callback(null, true);
        return;
      }
      // Origen no permitido: no se envían cabeceras CORS y el navegador bloquea la respuesta.
      callback(null, allowedOrigins.includes(origin));
    },
  };

  app.use(cors(corsOptions));
  app.use(express.json());

  // Health check
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'TaskFlow API Backend',
      timestamp: new Date().toISOString(),
    });
  });

  // Rutas. Los routers anidados usan Router({ mergeParams: true }) para leer
  // :workspaceId / :projectId del prefijo de montaje.
  app.use('/api/auth', authRoutes);
  app.use('/api/workspaces', workspacesRoutes);
  app.use('/api/workspaces', membersRoutes);
  app.use('/api/workspaces/:workspaceId/projects', projectsRoutes);
  app.use('/api/workspaces/:workspaceId/projects/:projectId/statuses', statusesRoutes);
  app.use('/api/workspaces/:workspaceId/projects/:projectId/issues', issuesRoutes);
  app.use('/api/workspaces/:workspaceId/projects/:projectId/issues/:issueId', issueExtrasRoutes);
  app.use('/api/workspaces/:workspaceId', workspaceExtrasRoutes);
  app.use('/api/notifications', notificationsRoutes);

  // 404
  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Manejador de errores (Express v5). Los errores 5xx no exponen el mensaje
  // interno fuera de development.
  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const isDevelopment = process.env.NODE_ENV === 'development';
    console.error('Error:', err);
    res.status(status).json({
      error: status < 500 || isDevelopment
        ? (err?.message || 'Request error')
        : 'Internal server error',
      details: isDevelopment ? String(err?.stack) : undefined,
    });
  };
  app.use(errorHandler);

  return app;
}
