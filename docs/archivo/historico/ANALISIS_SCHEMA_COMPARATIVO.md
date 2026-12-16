# Análisis Comparativo de Esquemas Prisma

## Objetivo
Comparar `schema.prisma` con `prisma-schema-full.prisma` y `ESQUEMA_DATABASE.md` para identificar diferencias.

---

## 📊 RESUMEN EJECUTIVO

### Estado Actual de `schema.prisma`:
- ✅ 12 modelos definidos correctamente
- ❌ **NO TIENE `@relation`** declarados (modo auditoría/lectura)
- ✅ Todos los campos FK presentes (`workspaceId`, `projectId`, `issueId`, etc.)
- ✅ Join table `IssueLabelIssue` presente para many-to-many
- ✅ Campos de relaciones auto-referenciales (`parent_issue_id`, `epic_id`) presentes

### Diferencia Clave:
- `prisma-schema-full.prisma`: Tiene **@relation** declarados en ambos lados de las relaciones bidireccionales
- `schema.prisma`: **Sin @relation** (modo lectura/auditoría - inferencia automática habilitada)
- `ESQUEMA_DATABASE.md`: Especificación SQL DDL con columnas físicas

---

## 📋 COMPARACIÓN POR MODELO

### CAPA 1: Autenticación y Perfiles

#### **Profile**

| Campo | schema.prisma | prisma-schema-full.prisma | ESQUEMA_DATABASE.md | Estado |
|-------|----------------|---------------------------|---------------------|--------|
| id String @id | ✅ | ✅ | UUID PRIMARY KEY | ✅ Consistente |
| email String @unique | ✅ | ✅ | UNIQUE NOT NULL | ✅ Consistente |
| full_name String? | ✅ | ✅ | VARCHAR(255) | ✅ Consistente |
| avatar_url String? | ✅ | ✅ | TEXT | ✅ Consistente |
| role_base String @default("user") | ✅ | ❌ (no tiene campo equivalente) | role_base VARCHAR(50) DEFAULT 'user' | ⚠️ Diferencia |

#### Relaciones:
- `workspaces Workspace[]` (sin @relation en schema.prisma)
- `issues Issue[]` (sin @relation)
- `comments IssueComment[]` (sin @relation)
- `activityLogs ActivityLog[]` (sin @relation)
- `notifications Notification[]` (sin @relation)
- `members WorkspaceMember[]` (sin @relation)

**Diferencia**: prisma-schema-full.prisma tiene todos los `@relation` definidos con sus nombres y opuestos correspondientes.

---

### CAPA 2: Estructura Organizacional

#### **Workspace**

| Campo | schema.prisma | prisma-schema-full.prisma | ESQUEMA_DATABASE.md | Estado |
|-------|----------------|---------------------------|---------------------|--------|
| id String @id @default(cuid()) | ✅ | ✅ | UUID PRIMARY KEY DEFAULT gen_random_uuid() | ✅ Consistente |
| name String | ✅ | ✅ | VARCHAR(100) NOT NULL | ✅ Consistente |
| description String? | ✅ | ❌ (no tiene) | ❌ No definido en SQL | ⚠️ Extra en schema.prisma |
| icon_url String? | ✅ | ✅ | TEXT | ✅ Consistente |

#### Diferencias Críticas:
1. **schema.prisma tiene `description`** que no está en `prisma-schema-full.prisma` ni en DDL original
2. `prisma-schema-full.prisma` tiene campo `slug String @unique` (falta en schema.prisma)
3. `prisma-schema-full.prisma` tiene campo `theme_color String?` (falta en schema.prisma)
4. `prisma-schema-full.prisma` tiene campo `settings Json` (falta en schema.prisma)
5. `prisma-schema-full.prisma` tiene campo `is_active Boolean @default(true)` (falta en schema.prisma)

#### Relaciones:
- `creator Profile? @relation("WorkspaceCreatedBy", fields: [creatorId], references: [id])`
  - ❌ `schema.prisma`: NO tiene `@relation` ni campos de relación
  - ⚠️ Diferencia significativa

---

### CAPA 3: Proyectos

#### **Project**

| Campo | schema.prisma | prisma-schema-full.prisma | ESQUEMA_DATABASE.md | Estado |
|-------|----------------|---------------------------|---------------------|--------|
| id String @id @default(cuid()) | ✅ | ✅ | UUID PRIMARY KEY DEFAULT gen_random_uuid() | ✅ Consistente |
| workspaceId String | ✅ | ✅ | UUID NOT NULL REFERENCES workspace(id) | ✅ Consistente |
| name String | ✅ | ✅ | VARCHAR(100) NOT NULL | ✅ Consistente |
| description String? | ✅ | ✅ | TEXT | ✅ Consistente |

#### Diferencias Críticas:
1. `prisma-schema-full.prisma` tiene campos adicionales: `slug`, `icon_url`, `workflow_schema`, `settings`, `is_active`, `archived_at`, `created_by_id`
2. `schema.prisma` NO tiene @relation declarado

---

### CAPA 4: Issues y Comentario

#### **Issue**

| Campo | schema.prisma | prisma-schema-full.prisma | ESQUEMA_DATABASE.md | Estado |
|-------|----------------|---------------------------|---------------------|--------|
| id String @id @default(cuid()) | ✅ | ✅ | UUID PRIMARY KEY DEFAULT gen_random_uuid() | ✅ Consistente |
| projectId String | ✅ | ✅ | UUID NOT NULL REFERENCES project(id) | ✅ Consistente |
| title String | ✅ | ✅ | VARCHAR(500) NOT NULL | ✅ Consistente |
| description String? | ✅ | ✅ | TEXT | ✅ Consistente |

#### Diferencias Críticas:
1. `prisma-schema-full.prisma` tiene muchos campos adicionales faltantes en `schema.prisma`:
   - `status_id String?` (FK a ProjectStatus)
   - `parent_issue_id String?` (auto-referencial para subtasks)
   - `epic_id String?` (relación epic)
   - `assignee_id String?` (FK a Profile)
   - `resolved_at DateTime?`
   - `priority String @default("medium")`
   - `story_point Int`
   - `is_active Boolean @default(true)`
   - `created_by_id String?`

2. `schema.prisma` NO tiene @relation declarados

---

#### **IssueComment**

| Campo | schema.prisma | prisma-schema-full.prisma | ESQUEMA_DATABASE.md | Estado |
|-------|----------------|---------------------------|---------------------|--------|
| id String @id @default(cuid()) | ✅ | ✅ | UUID PRIMARY KEY DEFAULT gen_random_uuid() | ✅ Consistente |
| content String | ✅ | ✅ | TEXT NOT NULL | ⚠️ schema.prisma usa String vs TEXT |

#### Diferencias:
1. `prisma-schema-full.prisma` tiene campos adicionales: `issue_id`, `author_id`, `is_edited`, `edited_at`
2. `schema.prisma` NO tiene @relation declarados

---

## 🔍 CAMPOS FALTANTES EN schema.prisma (vs ESQUEMA_DATABASE.md)

Los siguientes campos **no están en schema.prisma** pero están definidos en el DDL original:

### Workspace
- ❌ `slug String @unique` - Para URLs amigables
- ❌ `theme_color String?` - Color de branding
- ❌ `settings Json` - Configuración flexible JSONB
- ❌ `is_active Boolean @default(true)` - Estado del workspace

### Project
- ❌ `status_id String?` - FK opcional a project_status
- ❌ `parent_project String?` - Para subproyectos
- ❌ `slug String?` - URL amigable único por workspace
- ❌ `workflow_schema Json` - Definición de estados personalizados
- ❌ `created_by_id String?` - FK opcional al creador
- ❌ `is_active Boolean @default(true)` - Estado activo
- ❌ `archived_at DateTime?` - Timestamp de archivado

### Issue
- ❌ `status_id String?` - FK a ProjectStatus (CRÍTICO: estado del issue)
- ❌ `parent_issue_id String?` - Subtasks (auto-referencial)
- ❌ `epic_id String?` - Epic relacionado
- ❌ `assignee_id String?` - Asignado al issue
- ❌ `priority String @default("medium")` - Prioridad: low, medium, high, urgent
- ❌ `story_point Int` - Estación de historia (>= 0)
- ❌ `created_by_id String?` - Creador del issue
- ❌ `is_active Boolean @default(true)` - Estado activo
- ❌ `resolved_at DateTime?` - Timestamp de resolución

### IssueComment
- ❌ `issue_id String` - FK a issue (se llama `issueId` en schema.prisma)
- ❌ `author_id String` - FK a profile (se llama `authorId` en schema.prisma)
- ❌ `is_edited Boolean @default(false)` - Si fue editado
- ❌ `edited_at DateTime?` - Timestamp de edición

### ProjectStatus
- ❌ `name String` - Nombre del estado
- ❌ `display_name String?` - Nombre amigable para UI
- ❌ `color String?` - Color de visualización
- ❌ `position Int @default(0)` - Orden de visualización
- ❌ `is_default Boolean @default(false)` - Primer estado por defecto

---

## 🔀 RELACIONES FALTANTES EN schema.prisma

### Campos de relación (FK) declarados:

En `schema.prisma`, los nombres de campos son **inferiores** (`workspaceId`, `projectId`, etc.), pero **NO están declarados en el lado opuesto con @relation**:

- `Profile.workspaces` - ❌ Sin @relation definido
- `Workspace.creator` / `creatorId` - ❌ No existe en schema.prisma
- `Project.workspace` / `workspaceId` - ❌ Sin @relation, y faltan campos adicionales
- `Issue.project` / `projectId` - ✅ OK
- `Issue.parent_issue` / `parent_issue_id` - ✅ CAMPO PRESENTE pero sin @relation
- `Issue.epic` / `epic_id` - ❌ Campo NO EXISTE en schema.prisma
- `Issue.assignee` / `assignee_id` - ❌ CAMPO NO EXISTE
- `Issue.status` / `status_id` - ❌ CAMPO NO EXISTE (CRÍTICO)

### Relaciones Many-to-Many:

#### IssueLabelIssue (Join Table)
```prisma
// schema.prisma:
model IssueLabelIssue {
  id        String   @id @default(cuid())
  issue_id      String         // FK hacia Issue.id
  label_id      String         // FK hacia IssueLabel.id
  
  createdAt    DateTime     @default(now())
  updatedAt    DateTime     @updatedAt
  
  @@map("issue_label_issue")
}
```

**Estado**: ✅ Join table existe correctamente, pero **sin @relation declarados** en Issue e IssueLabel.

---

## 📝 CAMPOS DE FECHA Y TIMESTAMPS

### Campos faltantes de fecha:

#### Workspace
- ❌ No tiene `createdAt` ni `updatedAt`

#### ProjectStatus
- ❌ No tiene campos de timestamp

#### Issue
- ✅ Tiene `createdAt` y `updatedAt`

#### ActivityLog
- ✅ Tiene `createdAt` y `updatedAt`

#### Notification
- ✅ Tiene `createdAt`

---

## 🎯 RECOMENDACIONES

### Prioridad ALTA: Campos Faltantes

1. **Agregar campos a ProjectStatus**: `name`, `display_name`, `color`, `position`, `is_default`
2. **Agregar campos a Issue**: `status_id`, `parent_issue_id`, `epic_id`, `assignee_id`, `priority`, `story_point`, `created_by_id`, `is_active`, `resolved_at`
3. **Agregar campos a Project**: `status_id`, `parent_project`, `slug`, `workflow_schema`, `created_by_id`, `is_active`, `archived_at`
4. **Agregar campos a Workspace**: `slug`, `theme_color`, `settings`, `is_active`

### Prioridad MEDIA: Relaciones

5. Definir `@relation` en ambos lados de relaciones bidireccionales (para producción real)
6. Agregar `createdAt` y `updatedAt` faltantes

### Prioridad BAJA: Campos Extra

7. Decidir si mantener `description` extra en IssueComment o eliminarlo para consistencia con DDL original

---

## 🚨 CONCLUSIÓN CRÍTICA

**schema.prisma actual NO es consistente con ESQUEMA_DATABASE.md (DDL original)** debido a:

1. Campos de relación críticos FALTANTES (`status_id`, `assignee_id`, `parent_issue_id`)
2. Campos del modelo DESTRUCTURADOS en Project, Workspace, ProjectStatus
3. Ausencia casi total de `@relation` declarados (modo auditoría)

**Acción recomendada**: Actualizar `schema.prisma` con campos faltantes antes de usarlo en producción.

---

Generado: 13 Diciembre 2026
Origen: Comparación manual entre 3 archivos fuente
