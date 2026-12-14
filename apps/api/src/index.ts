/**
 * TaskFlow - Express API Server (punto de entrada)
 *
 * dotenv/config debe ser el PRIMER import: @taskflow/db lee DATABASE_URL al
 * cargarse y auth.ts lee SUPABASE_PROJECT_REF. Se carga el .env del directorio
 * de trabajo (apps/api al ejecutar los scripts del workspace).
 */

import 'dotenv/config';
import { createApp } from './app';

const PORT = Number(process.env.PORT) || 5000;

const app = createApp();

app.listen(PORT, () => {
  console.log(`TaskFlow API escuchando en el puerto ${PORT} (entorno: ${process.env.NODE_ENV || 'development'})`);
  console.log('Rutas: /health, /api/auth/me, /api/workspaces[/:workspaceId[/members|/projects[/:projectId[/statuses|/issues]]]]');
});

export default app;
