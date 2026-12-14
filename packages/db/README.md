# @taskflow/db - Prisma ORM para TaskFlow (Prisma 7)

## Setup ✅

1. Copiar `.env.example` a `.env.local`  
2. Ejecutar `npx prisma generate --schema=./packages/db/schema.prisma` para generar cliente TypeScript
3. El schema está en modo auditoría/lectura - NO requiere migraciones ni conexión DB real en desarrollo

## Configuración Prisma 7

- **Schema:** `schema.prisma` (12 modelos, sin `@relation`)
- **Config:** `prisma.config.ts` (datasource separado)
- **Modo:** Lectura/Auditoría (sin migraciones en desarrollo)

## Archivos del Paquete

```
packages/db/
├── schema.prisma                    # Schema corregido para Prisma 7
├── prisma.config.ts                 # Configuración datasource Prisma 7
├── README.md                        # Este archivo
└── README_SCHEMA.md                 # Documentación detallada del schema
```

## Notas Importantes

- ✅ **Sin `@relation`** - Prisma infiere relaciones automáticamente
- ✅ **Join tables explícitas** para many-to-many (`IssueLabelIssue`)
- ✅ **Modo auditoría/lectura** - Sin migraciones ni DB real en desarrollo  
- ✅ **Schema válido** - Confirmado con `npx prisma validate`

## Uso en Aplicación

```typescript
import { PrismaClient } from '@taskflow/db/prisma';
const prisma = new PrismaClient();

// Ejemplo de consulta (modo lectura)
const issues = await prisma.issue.findMany({
  include: {
    comments: true,
    labels: true
  }
});
```

## Validación

```bash
npx prisma validate --schema=./packages/db/schema.prisma
# Resultado: The schema at packages\db\schema.prisma is valid 🚀
```

## Referencias

- [Prisma 7 Release Notes](https://www.prisma.io/blog/prisma-7-release)  
- [Migración a Prisma 7 - Guía Oficial](https://www.prisma.io/docs/guides/migrate-to-v7)
