# TaskFlow Multiworkspace - Diseño del Esquema de Base de Datos

## Resumen Ejecutivo

Este documento describe el esquema de PostgreSQL para un sistema multiworkspace tipo Jira. El diseño sigue una arquitectura de **multi-tenancy completo** con aislamiento por proyecto y extensibilidad mediante extensiones JSONB.

---

## Arquitectura General

```
┌─────────────────────────────────────────────────────────────────┐
│                          SUPABASE AUTH                            │
│                    (users - LECTURA SOLO)                         │
└───────────────────────────────┬─────────────────────────────────┘
                                 │
        ┌────────────────────────┼────────────────────────┐
        ▼                       ▼                        ▼
┌───────────────┐    ┌──────────────────┐   ┌──────────────────┐
│  CAPA 1:      │    │    CAPA 2:       │   │    CAPA 3:       │
│ Autenticación │    │ Estructura       │   │    Proyectos      │
│ & Perfiles    │    │ Organizacional    │   │                   │
└───────────────┘    └──────────────────┘   └──────────────────┘
        │                       │                        │
        ▼                       ▼                        ▼
┌───────────────┐    ┌──────────────────┐   ┌──────────────────┐
│ profile*      │    │ workspace         │   │ project           │
└───────────────┘    └──────────────────┘   └──────────────────┘
                               │                        │
                               ▼                        ▼
        ┌────────────────────────┐     ┌────────────────────────┐
        │  CAPA 3 (CONT.)        │     │    CAPA 4:              │
        │ workspace_member       │     │    Issues/Tareas        │
        └────────────────────────┘     └────────────────────────┘
                                               │                        │
                               ┌───────────────┼───────────────┐      │
                               ▼               ▼               ▼      │
                    ┌──────────────────┐  ┌────────────┐  ┌────────┐│
                    │ project_status   │  │ issue      │  │ issue_comment │
                    └──────────────────┘  └────────────┘  └────────────┘│
                               │               │                        │
                               ▼               ▼                        ▼
        ┌─────────────────────────┐     ┌────────────────────────┐   ┌─────────────┐
        │  CAPA 5: Metadatos      │     │    CAPA 6:             │   │ activity_log│
        │ & Seguimiento           │     │    Notifications        │   └─────────────┘
        └─────────────────────────┘     └────────────────────────┘         │
                                    ┌──────────────┐                    ▼
                                    │  issue_label │                 ┌─────────────┐
                                    └──────────────┘                 │ notification │
                                                                      └─────────────┘

* profile.id = supabase.auth.users.uid (EXTENSIÓN, NO COPIA)
```

---

## DEFINICIÓN DE TABLAS (SQL DDL)

### CAPA 1: Autenticación y Perfiles

#### Tabla `profile`
Extensión de usuarios de Supabase con información adicional.

```sql
-- Extensión de Supabase Auth (LECTURA SOLO - no duplicar credenciales)
-- profile.id corresponde directamente a supabase.auth.users.uid

CREATE TABLE public.profile (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name VARCHAR(255),
    email VARCHAR(255) NOT NULL UNIQUE,
    avatar_url TEXT,
    role_base VARCHAR(50) DEFAULT 'user',  -- admin, user, viewer
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Índices para búsquedas
CREATE INDEX idx_profile_email ON public.profile (email);
CREATE INDEX idx_profile_fullname ON public.profile (full_name);
```

---

### CAPA 2: Estructura Organizacional Multi-tenancy

#### Tabla `workspace`
Contenedor principal de tenancy completo. Cada workspace es un cliente o equipo independiente.

```sql
CREATE TABLE public.workspace (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    
    -- Identificadores
    name VARCHAR(100) NOT NULL,
    slug VARCHAR(50) UNIQUE NOT NULL,  -- Para URLs amigables
    
    -- Branding y configuración visual
    icon_url TEXT,
    theme_color VARCHAR(20),  -- 'blue', 'green', 'purple', etc.
    
    -- Configuración JSONB (flexible)
    settings JSONB DEFAULT '{}',
    
    -- Estado del workspace
    is_active BOOLEAN DEFAULT TRUE,
    
    -- Metadatos
    created_by UUID REFERENCES profile(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Índices recomendados
CREATE UNIQUE INDEX idx_workspace_slug ON public.workspace (slug);
CREATE INDEX idx_workspace_active ON public.workspace (is_active);
```

#### Tabla `workspace_member`
Miembros con roles y permisos granulares por workspace.

```sql
CREATE TABLE public.workspace_member (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    
    -- Relaciones
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
    
    -- Roles y permisos
    role VARCHAR(50) NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'guest')),
    permissions JSONB DEFAULT '{}',  -- Ej: {"can_create_project": true, "can_manage_settings": false}
    
    -- Estado
    is_active BOOLEAN DEFAULT TRUE,
    
    -- Metadatos de entrada al workspace
    invited_by UUID REFERENCES profile(id) ON DELETE SET NULL,
    joined_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    
    INDEX idx_workspace_member_user ON user_id (user_id),
    INDEX idx_workspace_member_workspace ON user_id (workspace_id)
);

-- Constraint de unicidad para evitar duplicados
CREATE UNIQUE INDEX idx_workspace_member_unique 
ON public.workspace_member (workspace_id, user_id);
```

---

### CAPA 3: Proyectos

#### Tabla `project`
Proyectos dentro del workspace. Cada proyecto tiene su propio workflow.

```sql
CREATE TABLE public.project (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    
    -- Relaciones de tenancy
    workspace_id UUID NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
    
    -- Información básica
    name VARCHAR(100) NOT NULL,
    slug VARCHAR(50),  -- Único por workspace (no global)
    description TEXT,
    icon_url TEXT,
    
    -- Configuración de workflow del proyecto
    workflow_schema JSONB DEFAULT '{}',  -- Define: nombre_de_etapa_1, nombre_de_etapa_2, etc.
    settings JSONB DEFAULT '{}',
    
    -- Estado y metadatos
    is_active BOOLEAN DEFAULT TRUE,
    archived_at TIMESTAMP WITH TIME ZONE,
    created_by_id UUID REFERENCES profile(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    
    -- Slug único por workspace
    CONSTRAINT project_workspace_slug_unique UNIQUE (workspace_id, slug)
);

-- Índices recomendados
CREATE INDEX idx_project_workspace_on_active 
ON public.project (workspace_id, is_active);
CREATE INDEX idx_project_slug_on_workspace 
ON public.project (slug) WHERE workspace_id IS NOT NULL;
```

#### Tabla `project_status`
Estados de workflow específicos del proyecto. **Cada proyecto tiene sus propios estados**.

```sql
CREATE TABLE public.project_status (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    
    -- Relación con proyecto (estados son exclusivos por proyecto)
    project_id UUID NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    
    -- Configuración del estado
    name VARCHAR(50) NOT NULL,  -- 'To Do', 'In Progress', 'Review', 'Done' o personalizados
    display_name VARCHAR(100),  -- Nombre amigable para UI
    color VARCHAR(20),  -- '#FF0000', etc.
    position INTEGER NOT NULL,  -- Orden de visualización (1, 2, 3...)
    is_default BOOLEAN DEFAULT FALSE,  -- Primer estado por defecto
    
    CONSTRAINT valid_position CHECK (position >= 0)
);

-- Índices recomendados
CREATE INDEX idx_project_status_project 
ON public.project_status (project_id, position);
CREATE INDEX idx_project_status_is_default 
ON public.project_status (project_id) WHERE is_default IS TRUE;
```

---

### CAPA 4: Tareas/Issues

#### Tabla `issue`
Tareas/issues con workflow personalizado por proyecto.

```sql
CREATE TABLE public.issue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    
    -- Relaciones de tenancy y workflow
    project_id UUID NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    status_id UUID REFERENCES project_status(id) ON DELETE RESTRICT,
    
    -- Relación auto-referencial: padre/hijos (subtasks)
    parent_issue_id UUID REFERENCES issue(id) ON DELETE SET NULL,
    
    -- Relación auto-referencial: epic (opcional)
    epic_id UUID REFERENCES issue(id) ON DELETE SET NULL,
    
    -- Información del issue
    title VARCHAR(500) NOT NULL,
    description TEXT,
    
    -- Asignación y fechas
    assignee_id UUID REFERENCES profile(id) ON DELETE SET NULL,
    
    -- Prioridad
    priority VARCHAR(20) DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    story_point INTEGER CHECK (story_point >= 0),
    
    -- Metadatos de creación
    created_by_id UUID REFERENCES profile(id) ON DELETE SET NULL,
    is_active BOOLEAN DEFAULT TRUE,
    resolved_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Índices CRÍTICOS para rendimiento
CREATE INDEX idx_issue_project_status 
ON public.issue (project_id, status_id);  -- Busca rápida por proyecto y estado

CREATE INDEX idx_issue_assignee 
ON public.issue (assignee_id) WHERE assignee_id IS NOT NULL;  -- Issue sin asignar vs con asignado

CREATE INDEX idx_issue_parent 
ON public.issue (parent_issue_id) WHERE parent_issue_id IS NOT NULL;  -- Subtasks por padre
```

#### Tabla `issue_comment`
Comentarios en issues.

```sql
CREATE TABLE public.issue_comment (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    
    -- Relaciones
    issue_id UUID NOT NULL REFERENCES issue(id) ON DELETE CASCADE,
    author_id UUID NOT NULL REFERENCES profile(id),
    
    -- Contenido del comentario
    content TEXT NOT NULL,
    
    -- Metadatos de publicación
    is_edited BOOLEAN DEFAULT FALSE,
    edited_at TIMESTAMP WITH TIME ZONE,
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Índices recomendados
CREATE INDEX idx_comment_issue 
ON public.issue_comment (issue_id, created_at DESC);
```

---

### CAPA 5: Metadatos y Seguimiento

#### Tabla `issue_label`
Etiquetas relacionales muchos-a-muchos (relación flexible).

```sql
-- OPCIÓN A: Etiquetas definidas globalmente (recomendado)
CREATE TABLE public.issue_label (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    
    -- Información de la etiqueta
    name VARCHAR(50) NOT NULL,
    color VARCHAR(20),
    description TEXT,
    
    -- Configuración adicional JSONB
    metadata JSONB DEFAULT '{}',  -- Ej: {"category": "bug", "team": "frontend"}
    
    INDEX idx_issue_label_name ON issue_label (name)
);

-- Relación muchos-a-muchos entre issues y labels
CREATE TABLE public.issue_label_issue (
    issue_id UUID NOT NULL REFERENCES issue(id) ON DELETE CASCADE,
    label_id UUID NOT NULL REFERENCES issue_label(id) ON DELETE CASCADE,
    
    PRIMARY KEY (issue_id, label_id),
    
    INDEX idx_rel_issue ON issue_id (issue_id),
    INDEX idx_rel_label ON label_id (label_id)
);

-- OPCIÓN B: Etiquetas JSONB inline (siempre en labels JSONB del issue)
-- Para máxima flexibilidad sin consultas relacionales extra
```

#### Tabla `activity_log`
Historial de cambios para auditoría y notificaciones.

```sql
CREATE TABLE public.activity_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    
    -- Relación al entidad cambiada
    entity_type VARCHAR(50) NOT NULL,  -- 'issue', 'comment', 'project'
    entity_id UUID NOT NULL,
    scope TEXT,  -- Opcional: 'workspace_member' o ''
    
    -- FK opcional a Issue (auditoría de cambios en issues)
    issue_id UUID REFERENCES issue(id) ON DELETE SET NULL,
    
    -- Detalle del cambio
    action VARCHAR(50) NOT NULL,  -- 'create', 'update', 'assign', 'delete_status'
    changed_fields JSONB NOT NULL,  -- Campos modificados: {"title": "nuevo valor"}
    old_values JSONB DEFAULT '{}',  -- Valores anteriores
    
    -- Actor del cambio
    actor_id UUID REFERENCES profile(id) ON DELETE SET NULL,
    
    -- Metadatos de temporalidad
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Índices para búsquedas eficientes
CREATE INDEX idx_activity_entity 
ON public.activity_log (entity_type, entity_id, created_at DESC);
CREATE INDEX idx_activity_action 
ON public.activity_log (action) WHERE entity_type = 'issue';
```

#### Tabla `notification`
Notificaciones para usuarios.

```sql
CREATE TABLE public.notification (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    
    -- Relación al usuario
    user_id UUID NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
    
    -- FK opcional a Issue (relación 1:N: una notificación referencia un issue)
    issue_id UUID REFERENCES issue(id) ON DELETE SET NULL,
    
    -- Contenido de la notificación
    type VARCHAR(50) NOT NULL,  -- 'issue_assigned', 'comment_received', 'project_updated'
    entity_type VARCHAR(50),  -- 'issue', 'project'
    entity_id UUID,
    
    content TEXT NOT NULL,
    
    -- Estado de lectura
    is_read BOOLEAN DEFAULT FALSE,
    read_at TIMESTAMP WITH TIME ZONE,
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Índices recomendados
CREATE INDEX idx_notification_user_unread 
ON public.notification (user_id) WHERE is_read IS FALSE;
```

---

## RELACIONES Y RESTRICCIONES

### Diagrama de Relaciones en Texto

```
profile.id ─────┬─────────┐
                │         │
                ▼         ▼
         workspace_member.id   profile.id
                │         │
                │         └──────────► project.created_by
                │                     issue.assignee_id, issue.created_by
                │
                ▼
         workspace.id ◄──┐                    activity_log.actor_id
                         │
                         ▼
                 project.id ◄─────────────► issue.parent_issue_id
                   │                      (subtasks)
                   │                      epic_id
                   │
         ┌─────────┴────────────┐        project_status.project_id
         │                      │
         ▼                      ▼
   workspace_member id    project_status.project_id
                         └──────────► issue.status_id
                                   
issue.id ◄─────────────────────────────────────────► self.id (parent_issue_id)
           │                    activity_log.entity_id (entity_type='issue')
           │
issue_comment.issue_id ─────┐                              notification.entity_id
                            │
    issue_comment.author_id ────► profile.id
```

### Restricciones de Integridad

1. **Cascada en Tenancy:**
   - `workspace_member` al workspace → onDelete CASCADE
   - `project` al workspace → onDelete CASCADE
   - `issue` al proyecto → onDelete CASCADE
   
2. **Soft Delete para Issues:**
   - No usar DELETE directo, sino establecer `resolved_at` y `is_active = FALSE`
   
3. **Restricción de Estado por Proyecto:**
   - Foreign key a `project_status` asegura que cada issue use estados válidos DE SU PROYECTO
   - Al cambiar project_id, el status_id debe actualizarse manualmente

---

## POLÍTICAS RLS (Row Level Security)

### Principios Generales

1. **Isolación por Workspace:** Cada usuario solo ve datos de sus workspaces asignados.
2. **Aislamiento por Proyecto:** Proyectos son visibles según membership en workspace padre.
3. **Granularidad de Roles:** owner > admin > member > guest para permisos internos al workspace.

### Políticas Base (Para Definir en Supabase)

```sql
-- POLICIA: usuarios ven solo sus workspaces
CREATE POLICY "workspaces_by_membership" ON workspace
    FOR SELECT USING (
        EXISTS (SELECT 1 FROM workspace_member 
                WHERE workspace_member.workspace_id = workspace.id
                  AND workspace_member.user_id = auth.uid()
                  AND workspace_member.is_active = TRUE)
    );

-- POLICIA: miembros pueden escribir en sus workspaces según rol
CREATE POLICY "workspaces_by_membership_with_write" ON workspace
    FOR ALL USING (
        EXISTS (SELECT 1 FROM workspace_member 
                WHERE workspace_member.workspace_id = workspace.id
                  AND workspace_member.user_id = auth.uid()
                  AND workspace_member.is_active = TRUE)
    );

-- POLICIA: issues del workspace visible según membership
CREATE POLICY "issues_by_workspace_membership" ON issue
    FOR ALL USING (
        EXISTS (SELECT 1 FROM workspace 
                w JOIN project p ON w.id = p.workspace_id
                JOIN workspace_member wm ON w.id = wm.workspace_id
                WHERE p.id = issue.project_id
                  AND wm.user_id = auth.uid()
                  AND wm.is_active = TRUE
                  AND w.is_active = TRUE)
    );

-- POLICIA: project_status no visible directamente (join vía project)
CREATE POLICY "project_status_selectable" ON project_status
    FOR SELECT USING (
        EXISTS (SELECT 1 FROM project 
                WHERE id = project_status.project_id
                  AND workspace_id IN (
                      SELECT workspace_id FROM workspace_member
                      WHERE user_id = auth.uid()
                  ))
    );
```

### Permisos Granulares por Rol en workspace_member

Definir políticas condicionales basadas en `role` y `permissions JSONB`:

| Rol | Puede Crear Projects | Puede Editar Issues | Puede Eliminar | Acceso Full Settings |
|-----|---------------------|--------------------|----------------|----------------------|
| owner | ✓ | ✓ | ✓ (con confirmación) | ✓ |
| admin | ✓ | ✓ | ✓ | ✗ |
| member | ✓ | ✓ (solo propias) | ✗ | ✗ |
| guest | ✗ | read-only | ✗ | ✗ |

### Matriz de Permisos de Gestión de Miembros de Workspace

Los roles se obtienen de `workspace_member` vía Prisma, nunca del JWT de Supabase.
Un usuario puede tener roles diferentes en distintos workspaces.

| Acción | OWNER | ADMIN | MEMBER | GUEST |
|--------|-------|-------|--------|-------|
| Agregar MEMBER | ✓ | ✓ | ✗ | ✗ |
| Agregar GUEST | ✓ | ✓ | ✗ | ✗ |
| Agregar ADMIN | ✓ | ✗ | ✗ | ✗ |
| Agregar OWNER | ✗* | ✗ | ✗ | ✗ |
| Modificar MEMBER | ✓ | ✓ | ✗ | ✗ |
| Modificar GUEST | ✓ | ✓ | ✗ | ✗ |
| Modificar ADMIN | ✓ | ✗ | ✗ | ✗ |
| Modificar OWNER | ✓ | ✗ | ✗ | ✗ |
| Eliminar MEMBER | ✓ | ✓ | ✗ | ✗ |
| Eliminar GUEST | ✓ | ✓ | ✗ | ✗ |
| Eliminar ADMIN | ✓ | ✗ | ✗ | ✗ |
| Eliminar OWNER | ✓ | ✗ | ✗ | ✗ |
| Autoelevar privilegios | ✗ | ✗ | ✗ | ✗ |
| Dejar workspace sin OWNER | ✗ | ✗ | ✗ | ✗ |

*\* OWNER solo se asigna al crear el workspace (el creador se convierte en OWNER). No existe endpoint para asignar OWNER posteriormente.*

#### Protección del Último OWNER

Las operaciones PATCH y DELETE de miembros usan una transacción interactiva de Prisma con bloqueo `SELECT ... FOR UPDATE` sobre la fila del workspace. Esto garantiza que bajo concurrencia real nunca quede el workspace sin OWNER activo.

**Flujo de protección:**
1. Iniciar transacción interactiva (`prisma.$transaction`)
2. `SELECT ... FOR UPDATE` sobre la fila del workspace (bloqueo exclusivo)
3. Contar OWNER activos dentro de la transacción bloqueada
4. Verificar que la operación no dejaría 0 OWNER
5. Ejecutar cambio de rol o soft delete dentro de la misma transacción
6. Confirmar transacción

---

## CONSIDERACIONES DE RENDIMIENTO

### Índices Recomendados Adicionales

```sql
-- Para búsqueda de issues por proyecto y estado (filtro común)
CREATE INDEX idx_issue_project_status_composite 
ON public.issue (project_id, status_id, created_at DESC);

-- Para filtrar issues sin asignado vs con asignado
CREATE INDEX idx_issue_unassigned ON public.issue (created_at DESC) 
WHERE assignee_id IS NULL AND is_active = TRUE;

-- Para notificaciones recientes
CREATE INDEX idx_notification_user_recent 
ON public.notification (user_id, created_at DESC);

-- Para actividad log reciente por tipo de entidad
CREATE INDEX idx_activity_entity_action_time 
ON public.activity_log (entity_type, entity_id, action) 
WHERE created_at > NOW() - INTERVAL '24 hours';
```

### Patrones de Consulta Óptimos

1. **Listar issues de un proyecto:**
   ```sql
   SELECT i.*, ps.name as status_name, ps.color
   FROM issue i
   JOIN project_status ps ON ps.id = i.status_id
   WHERE i.project_id = ?
     AND i.is_active = TRUE
   ORDER BY i.created_at DESC;
   ```

2. **Buscar issues por asignado:**
   ```sql
   SELECT * FROM issue 
   WHERE assignee_id = ?
     AND is_active = TRUE;
   -- Usa índice idx_issue_assignee
   ```

---

## CONSIDERACIONES DE CONCURRENCIA

### Gestión de IDs Únicos

1. **UUIDs para todos los registros principales:**
   - `gen_random_uuid()` genera UUID v4 con baja probabilidad de colisión
   - Más rápido que generar IDs únicos secuencialmente
   - No bloquear por concurrentismo de ID generation

2. **Evitar Race Conditions:**
   - Foreign keys con ON DELETE CASCADE evitan huérfanos accidentales
   - `ON DELETE RESTRICT` en project_status previene estado inválido
   
3. **Actualizaciones Concurrentes:**
   - Usar `updated_at` para detectar modificaciones no deseadas
   - Para campos JSONB, usar triggers o application-side validation

### Patrones de Actualización Segura

```sql
-- Update atómico con check de timestamp (patron optimistic locking)
UPDATE issue 
SET title = NEW.title, updated_at = NOW()
WHERE id = ? AND updated_at = EXCLUDED.updated_at;
```

---

## EXTENSIBILIDAD

### Campos JSONB para Flexibilidad

1. **settings en project:** workflow schema personalizado por proyecto
2. **permissions en workspace_member:** permisos adicionales específicos
3. **labels como JSONB:** evita consultas relacionales múltiples
4. **metadata en issue_label:** categorías adicionales sin esquema fijo

### Migración de Supabase Auth

```sql
-- IMPORTANTE: NO DUPLICAR CREDENCIALES
-- Supabase auth.users debe seguir siendo fuente única de credenciales

-- Sincronización desde hooks/postgrest/supabase:
-- 1. Trigger en auth.users → INSERT profile.id, email
-- 2. Perfil se mantiene consistente vía migration o sync jobs
```

---

## CHECKLIST DE IMPLEMENTACIÓN

- [ ] Crear todas las tablas con DDL
- [ ] Aplicar índices recomendados
- [ ] Configurar políticas RLS (revisar por equipo de seguridad)
- [ ] Definir triggers para `updated_at` automático
- [ ] Configurar sync desde auth.users a profile
- [ ] Definir hooks en Supabase Edge Functions si necesario
- [ ] Documentar procedimientos de backup y recovery

---

## DOCUMENTO DE REVISIÓN

**Estado:** Borrador para Revisión del Usuario

**Próximos Pasos:**
1. Validar que el esquema cumple con requirements multi-tenancy
2. Revisar políticas RLS con equipo de seguridad (supabase)
3. Determinar si se necesita tabla separada para epics/user stories
4. Evaluar necesidad de tabla `comment` vs `issue_comment`

**Documentación Relacionada:**
- [Supabase RLS Docs](https://supabase.com/docs/guides/auth/row-level-security)
- [PostgreSQL Indexing Best Practices](https://www.postgresql.org/docs/current/opindex.html)

---

Fin del documento ESQUEMA_DATABASE.md