# Prisma Schema - TaskFlow (Prisma 7)

## Estado del Projecto ✅

- **Schema:** `schema.prisma` - Definición completa de modelo de datos
- **Configuración:** `prisma.config.ts` - Configuración datasource para Prisma 7
- **Modo:** Lectura/Auditoría (sin migraciones ni conexión a DB real en desarrollo)

## Estructura del Schema

### Entidades (12 modelos totales)

#### Capa 1: Autenticación y Perfiles
- `Profile` - Extension de usuarios Supabase

#### Capa 2: Workspaces y Membresías  
- `Workspace` - Espacios de trabajo compartidos
- `WorkspaceMember` - Miembros con roles y estado

#### Capa 3: Proyectos y Status
- `Project` - Proyectos dentro de un workspace
- `ProjectStatus` - Estados del flujo (open, in_progress, done, etc.)

#### Capa 4: Issues y Comentarios
- `Issue` - Tareas, bugs y stories
- `IssueComment` - Comentarios en issues
- `IssueLabel` - Etiquetas para issues

#### Capa 5: Relaciones Many-to-Many
- `IssueLabelIssue` - Join table entre IssueLabel e Issue

#### Capa 6: Auditoría y Notificaciones
- `ActivityLog` - Historial de actividad del sistema
- `Notification` - Notificaciones push para usuarios

#### Capa 7: Invitaciones
- `WorkspaceInvitation` - Invitaciones a workspaces

## Relaciones

### One-to-Many (inferido automáticamente)
Prisma infiere las relaciones automáticamente sin necesidad de `@relation`. Solo se necesitan los campos definidos con el mismo tipo en ambos lados.

### Many-to-Many
Usa tablas join explícitas (`IssueLabelIssue`) sin necesidad de `@relation` en la tabla join.

## Validación

Para validar el schema:
```bash
npx prisma validate --schema=./packages/db/schema.prisma
```

## Configuración

El datasource se configura en `prisma.config.ts`, no en `schema.prisma`.

En Prisma 7, la configuración del datasource está separada para permitir múltiples data sources por proyecto.

## Uso en Aplicación

### Importar Prisma Client:
```typescript
import { PrismaClient } from '@taskflow/db/prisma';
const prisma = new PrismaClient();
```

### Ejemplo de consulta (modo lectura):
```typescript
// Leer todos los issues con sus etiquetas
const issuesWithLabels = await prisma.issue.findMany({
  include: {
    comments: true,
    labelIssues: {
      include: {
        label: true
      }
    },
    parentIssue: true,
    epic: true
  }
});
```

## Notas Importantes

1. **Sin `@relation`:** Todos los atributos de relación eliminados para Prisma 7
2. **Modo lectura:** No se realizan migraciones ni escrituras en desarrollo
3. **Join tables explícitas:** Many-to-many usa tablas join como `IssueLabelIssue`
4. **Campo único por tabla:** Cada campo opuesto tiene un nombre claro para evitar ambigüedad

## Archivos del Directorio

- `schema.prisma` - Definición del esquema (12 modelos)
- `prisma.config.ts` - Configuración datasource y cliente
- `README_SCHEMA.md` - Esta documentación
