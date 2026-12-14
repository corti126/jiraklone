/**
 * Prisma 7 - Configuración del CLI (prisma validate / generate / migrate).
 *
 * Credenciales SEPARADAS (ver docs/MIGRACIONES-FLUJO-OFFLINE.md §6):
 * - MIGRATE_DATABASE_URL: la usa SOLO este CLI (migrate deploy / status / resolve).
 *   Rol con privilegios de DDL (postgres de Supabase), Supavisor en modo SESIÓN (5432).
 *   Nunca se configura en Render ni en ningún entorno de ejecución de la API.
 * - DATABASE_URL: la usa SOLO la API en tiempo de ejecución (src/index.ts, driver
 *   adapter) con el rol taskflow_api (solo DML). Este archivo NO la lee.
 *
 * - Se usa process.env en lugar de env() de 'prisma/config' porque env() lanza error
 *   si la variable no existe, y `prisma validate` / `prisma generate` / `migrate diff`
 *   offline no necesitan conexión. Los comandos que sí la requieren fallarán con un
 *   error explícito si MIGRATE_DATABASE_URL no está definida.
 * - Prisma 7 no carga .env automáticamente: la variable debe estar en el entorno del
 *   proceso que ejecuta el CLI.
 * - migrate deploy contra Supabase requiere autorización explícita y nunca forma parte
 *   del arranque de la API (Render).
 */

import { defineConfig } from 'prisma/config';

const migrateUrl = process.env.MIGRATE_DATABASE_URL;
const runtimeUrl = process.env.DATABASE_URL;

if (migrateUrl && runtimeUrl && migrateUrl === runtimeUrl) {
  throw new Error(
    'MIGRATE_DATABASE_URL y DATABASE_URL son iguales: las migraciones deben usar el rol de ' +
      'migración y la API el rol taskflow_api. Separar las credenciales.',
  );
}
if (migrateUrl) {
  let user = '';
  try {
    user = decodeURIComponent(new URL(migrateUrl).username);
  } catch {
    throw new Error('MIGRATE_DATABASE_URL no es una URL válida.');
  }
  // En Supavisor el usuario es "<rol>.<project-ref>".
  if (user === 'taskflow_api' || user.startsWith('taskflow_api.')) {
    throw new Error('MIGRATE_DATABASE_URL usa el rol taskflow_api, que no tiene permisos de DDL. Usar el rol de migración.');
  }
}

export default defineConfig({
  schema: './schema.prisma',
  migrations: {
    path: './migrations',
  },
  datasource: {
    url: migrateUrl,
  },
});
