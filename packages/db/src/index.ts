// TaskFlow - Prisma Client compartido (Prisma 7 + driver adapter pg)
// Única instancia de PrismaClient para todo el backend: importar desde '@taskflow/db'.

import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = process.env.DATABASE_URL;

if (!connectionString && process.env.NODE_ENV !== 'test') {
  // No se lanza error al importar: la conexión es perezosa y la primera query
  // fallará. Se avisa para no depender silenciosamente de las variables PG* por defecto.
  console.warn('[@taskflow/db] DATABASE_URL no está definida: las consultas a la base fallarán.');
}

// En Prisma 7 el adapter es obligatorio. El pool de conexiones lo gestiona pg.
const adapter = new PrismaPg({ connectionString });

const prisma = new PrismaClient({
  adapter,
  log: process.env.NODE_ENV === 'development'
    ? ['query', 'error', 'warn']
    : ['error'],
});

export default prisma;
export { prisma, PrismaClient };
