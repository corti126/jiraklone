# TaskFlow - Arquitectura del Proyecto (Fase 1 - Auditoría Final)

**Estado:** Fase 2 en curso — la sección 0 describe el código real; el resto es diseño objetivo salvo donde se indica  
**Fecha:** 13 de diciembre, 2026 (actualizado 14 de diciembre, 2026)  
**Versión:** v1.1.0 (v1.0.0-corregida + estado real implementado)  
**Base de Datos:** Supabase PostgreSQL (proyecto: `sppvxfdocxfyqznbvhss`)  

---

## 0. Estado real implementado (14 de diciembre, 2026)

> Esta sección describe **lo que existe y se verificó en el código**. Donde el resto
> del documento difiera, manda esta sección. Nada de lo aquí listado se probó
> contra una base de datos real ni contra el proyecto Supabase remoto.

### 0.1 Componentes y responsabilidades

| Pieza | Ubicación | Responsabilidad |
|-------|-----------|-----------------|
| Frontend | `apps/web` (Next.js 16 App Router, React 19) | UI. Autenticación con `@supabase/supabase-js` (`lib/supabaseClient.ts`, `hooks/AuthContext.tsx`). Llama al backend con `Authorization: Bearer <access_token de Supabase>`. No accede a la base de datos. |
| Backend | `apps/api` (Express 5, CommonJS compilado con `tsc`) | Única capa con lógica de negocio y acceso a datos. Verifica el JWT y la membresía/rol de workspace en cada petición. |
| Acceso a datos | `packages/db` (`@taskflow/db`) | **Única** instancia de `PrismaClient` (Prisma 7.10) con driver adapter `@prisma/adapter-pg`. Se compila a `dist/` (CommonJS + `.d.ts`). |
| Autenticación | Supabase Auth | Emite los JWT (ES256). El backend los verifica por JWKS. |

### 0.2 Prisma 7

- `packages/db/prisma.config.ts` usa `defineConfig` (schema, `migrations.path` y `datasource.url` desde **`MIGRATE_DATABASE_URL`**, solo para el CLI). Rechaza que sea igual a `DATABASE_URL` o que use el rol `taskflow_api`. El CLI no carga `.env` automáticamente.
- `packages/db/src/index.ts` crea el cliente con `new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL }) })` y lo exporta como `default` y `prisma`. Todas las rutas y middlewares hacen `import prisma from '@taskflow/db'`; no hay otras instancias.
- Generador: `prisma-client-js` (salida en `node_modules/.prisma/client`).
- **Migraciones:** `packages/db/migrations/20261214000000_init` (sellada y ensayada en PGlite; **no aplicada en Supabase**). Las migraciones futuras se generan **offline** desde snapshots versionados (`packages/db/schema-snapshots/`), porque la FK `profile → auth.users` hace fallar `migrate dev` y la base sombra (P4002). Procedimiento: `docs/MIGRACIONES-FLUJO-OFFLINE.md`.

### 0.3 Autenticación y autorización (backend)

1. `authMiddleware` (`apps/api/src/middleware/auth.ts`): exige `Authorization: Bearer`, verifica firma **ES256** con la clave pública obtenida por **JWKS** (`https://<SUPABASE_PROJECT_REF>.supabase.co/auth/v1/.well-known/jwks.json`, resolución por `kid`, caché y rate limit), `issuer` = `https://<ref>.supabase.co/auth/v1` y `audience` = `authenticated`. El usuario sale del claim `sub`. Si `SUPABASE_PROJECT_REF` falta o es inválido, responde 500 y no acepta ningún token. **No** se usa `SUPABASE_JWT_SECRET` ni `SUPABASE_SERVICE_ROLE_KEY`.
2. `workspaceMemberMiddleware(rolMínimo)` (`middleware/workspace.ts`): toma `:workspaceId` **solo** de la ruta (nunca del body/query), busca la membresía en `workspace_member`, exige `is_active` y la jerarquía `GUEST < MEMBER < ADMIN < OWNER`.
3. Cada handler acota sus consultas al workspace de la URL: proyectos por `workspace_id`; statuses e issues por `project_id` **y** pertenencia del proyecto al workspace. Las referencias entre issues (`parent_issue_id`, `epic_id`) deben ser del mismo proyecto (en creación y edición).
4. CORS por allowlist: `CORS_ALLOWED_ORIGINS` (lista separada por comas). Orígenes no listados no reciben cabeceras CORS.
5. RLS: la migración 0001 (no aplicada aún en Supabase) activa RLS en las 11 tablas, revoca todo a `anon`/`authenticated` y da a `taskflow_api` solo DML con políticas `USING (true)`. Prisma se conecta con `taskflow_api` (`DATABASE_URL`) y `auth.uid()` **no** está disponible en esa conexión: la autorización efectiva la hace Express. RLS solo defiende frente al acceso directo vía PostgREST con la anon key y limita a `taskflow_api` (sin DDL ni BYPASSRLS).

### 0.4 Rutas reales de la API

| Método | Ruta | Rol mínimo |
|--------|------|-----------|
| GET | `/health` | — (público) |
| GET | `/api/auth/me` (crea el `profile` si no existe) | autenticado |
| POST / GET | `/api/workspaces` | autenticado |
| GET | `/api/workspaces/:workspaceId` | GUEST |
| GET / POST | `/api/workspaces/:workspaceId/members` | GUEST (POST: reglas por rol en el handler) |
| PATCH / DELETE | `/api/workspaces/:workspaceId/members/:userId` | GUEST (reglas por rol y protección del último OWNER en el handler) |
| GET / POST | `/api/workspaces/:workspaceId/projects` | GUEST / MEMBER |
| GET / PATCH / DELETE | `/api/workspaces/:workspaceId/projects/:projectId` | GUEST / ADMIN / OWNER |
| GET / POST | `/api/workspaces/:workspaceId/projects/:projectId/statuses` | GUEST / ADMIN |
| GET / PATCH / DELETE | `/api/workspaces/:workspaceId/projects/:projectId/statuses/:statusId` | GUEST / ADMIN / ADMIN |
| GET / POST | `/api/workspaces/:workspaceId/projects/:projectId/issues` | GUEST / MEMBER |
| GET / PATCH / DELETE | `/api/workspaces/:workspaceId/projects/:projectId/issues/:issueId` | GUEST / MEMBER / OWNER |

Los routers anidados usan `Router({ mergeParams: true })` y se montan en `apps/api/src/app.ts`.

### 0.5 Desarrollo y producción

| Comando | Efecto |
|---------|--------|
| `npm run build -w @taskflow/db` | `prisma generate` + `tsc -b` → `packages/db/dist` |
| `npm run build -w @taskflow/api` | compila `@taskflow/db` y luego la API (`tsc -b`, project references) → `apps/api/dist` |
| `npm run start -w @taskflow/api` | `node dist/index.js` (producción) |
| `npm run dev -w @taskflow/api` | compila `@taskflow/db` y ejecuta `tsx watch src/index.ts` |
| `npm run test -w @taskflow/api` | compila `@taskflow/db` y ejecuta Vitest |
| `npm run build -w @taskflow/web` | `next build` |

`apps/api/src/index.ts` carga `dotenv/config` como primer import (lee `apps/api/.env` al ejecutarse desde `apps/api`). Variables: ver 5.1.

### 0.6 Pruebas

- `apps/api/src/app.integration.test.ts`: peticiones HTTP reales contra la app Express completa (puerto efímero, `fetch` nativo). JWT ES256 firmados de verdad; solo se sustituyen la descarga JWKS y la base de datos (base en memoria que evalúa los filtros `where` de Prisma, incluidos los filtros por relación). Cubre montaje de rutas, autenticación, autorización por rol, aislamiento entre workspaces (incluido el IDOR de statuses) y CORS.
- `middleware/auth.test.ts` y `middleware/workspace.test.ts`: pruebas unitarias de los middlewares.
- No hay pruebas contra PostgreSQL real ni E2E.

### 0.7 Pendiente / no implementado

- Migraciones y políticas RLS; verificación contra la base real de Supabase.
- `GET .../statuses` devuelve `project.workflow_schema`, no las filas de `project_status` que crea `POST .../statuses` (incoherencia funcional abierta).
- `issue_number` se calcula como `count + 1` sin bloqueo (colisiones bajo concurrencia).
- Volver a añadir a un miembro desactivado falla (P2002 → 409).
- Frontend: `WorkspaceContext` llama a `/api/workspaces/:id/members/me`, que no existe; tableros Kanban, proyectos e issues sin UI; Tailwind no está instalado (las clases no tienen efecto); `packages/ui` está vacío.

---

## 📋 Resumen Ejecutivo - Auditoría Corregida

Tras **5 subagentes especializados en investigación paralela**, se han consolidado todas las decisiones técnicas para TaskFlow siguiendo los requisitos obligatorios:

### ✅ Hallazgos Clave - Arquitectura Obligatoria CORREGIDA

| Área | Decisión Técnica FINAL | Restricción Aplicada | Evidencia |
|------|------------------------|---------------------|-----------|
| **Frontend** | Next.js 16.x App Router SOLO (react-dom client-side) | NO usar API Routes como backend principal | ✅ Verificado |
| **Backend/API** | Express v5.3+ backend REST OBLIGATORIO separado | NO autogestionar con Next.js API Routes | ✅ Patrón MVC clásico |
| **Autenticación** | **Supabase Auth ÚNICO** (NO Auth.js, NO doble sistema) | El frontend y backend validan JWT de Supabase | ✅ Supabase Auth docs |
| **ORM/DB Access** | Prisma 7.x estable como ORM ACCESO A DATABASE | NO para autenticación (rol exclusivo Supabase Auth) | ✅ Comparativa v7 vs v8 |
| **Base de Datos** | PostgreSQL via Supabase (RLS opcional - segunda capa) | Sin extensiones Early Access en MVP | ✅ Proyecto limpio |
| **Flow Principal** | Next.js UI → Express API → JWT Verification → Services → Prisma → PostgreSQL | Único flujo autorizado | ✅ Diagrama actualizado |

### ⚠️ Restricciones Aplicadas

- ❌ NO usar Next.js API Routes para lógica de negocio principal
- ❌ NO exponer `service_role_key` en producción (seguridad)
- ❌ NO extensiones Early Access como dependencia obligatoria
- ❌ NO doble sistema de autenticación (Auth.js + Supabase Auth simultáneo)
- ✅ Prisma 7.x estable para acceso a datos con RLS nativo de PostgreSQL

---

## 1. Visión General - Stack Tecnológico Final

TaskFlow es una aplicación web tipo Jira/Kanban siguiendo el patrón MVC clásico:

### Arquitectura Obligatoria (CORREGIDA)

```
┌───────────────────────────────────────────────────────────────────────┐
│                         FRONTEND SOLO                                  │
│              Next.js 16.x + React 19 + TypeScript                      │
│              (rutas del lado del cliente + UI)                         │
└─────────────────────────────┬─────────────────────────────────────────┘
                              │ HTTP/JSON
                              ▼
┌───────────────────────────────────────────────────────────────────────┐
│                           BACKEND REST                                 │
│                    Express v5.3+ (obligatorio)                         │
│              JWT Verification → Auth Middleware                        │
│                     Permission Checks                                   │
└─────────────────────────────┬─────────────────────────────────────────┘
                              │ Business Logic
                              ▼
┌───────────────────────────────────────────────────────────────────────┐
│                    ORIENTACIÓN A DATOS                                 │
│                          Prisma ORM                                    │
│             (ORM ACCESO AL DB - NO autenticación)                      │
└─────────────────────────────┬─────────────────────────────────────────┘
                              ▼ SQL
┌───────────────────────────────────────────────────────────────────────┐
│                       BASE DE DATOS                                    │
│        Supabase PostgreSQL (RLS opcional como segunda capa)            │
│              FK constraints + indexes + transactions                    │
└───────────────────────────────────────────────────────────────────────┘
```

### Stack Tecnológico - Versiones Estables CORREGIDAS

| Tecnología | Versión Final | Estado | Rol CORREGIDO |
|------------|---------------|--------|---------------|
| **Node.js** | 22.x LTS | ✅ Estable hasta finales 2026 | Runtime unificado (frontend + backend) |
| **React** | 19.3+ | ✅ Features nuevas estables | Frontend UI exclusivamente en Next.js client-side |
| **Next.js** | 16.x Active LTS | ✅ Compatible React 19, Turbopack | **FRONTEND APP SOLO** - rutas cliente + UI components |
| **Express** | v5.3.0+ | ✅ Estable y activo | **BACKEND API REST OBLIGATORIO** - lógica de negocio, middleware auth |
| **Prisma** | 7.x estable (8.x RC opcional) | ✅ Versión actual estable | **ORM ACCESO A DATABASE** (sin autenticación - Supabase Auth es único) |
| **Supabase Auth** | v1+ | ✅ Servicio oficial | **ÚNICO SISTEMA DE AUTENTICACIÓN** (JWT validation en Express) |
| **PostgreSQL** | 15/16 | ✅ PostgreSQL de Supabase | Persistencia con RLS opcional, FK constraints |
| **TypeScript** | 5.x | ✅ Estándar | Tipado estático para frontend + backend |
| **Tailwind CSS** | 3.4+ | ✅ Estándar | Estilizado del frontend Next.js |
| **dnd-kit** | 6.3.1 | ✅ React 19 ready | Componentes drag & drop en Next.js client-side |
| **Zustand** | 5.1.1 | ✅ Última estable | Gestión de estado global (lightweight) para frontend |
| **Testing UI** | Vitest + Playwright | ✅ Stack moderno | Cobertura automática para frontend y backend |

### Arquitectura de Capas - FLOW CORREGIDO

```
┌─────────────────────────────────────────────────────────────────┐
│                    NEXT.JS FRONTEND APP (SOLO)                  │
│            (React 19 + Tailwind + dnd-kit - client-side only)   │
└───────────────────────────────┬─────────────────────────────────┘
                                │ HTTP/JSON requests
              ┌─────────────────┼─────────────────┐
              ▼                 ▼                 ▼
     ┌───────────────┐  ┌───────────────┐  ┌───────────────┐
     │   EXPRESS API │  │ NEXT.JS       │  │    PRISMA      │
     │   (BACKEND)   │  │   CLIENT-ONLY │  │   ACCESO DB    │
     │               │  │   UI/Client   │  │                 │
     │ JWT Check →   │  │               │  │ Prisma Client   │
     │ Auth Middleware│ │ No API Routes │  │ (consulta SQL)  │
     │ Permission     │  │ para backend  │  │ NO autenticación│
     │ Checks         │  │              │  └─────────────────┘
     └───────────────┘  └───────────────┘
              ▲
              └──────────────────┼─────────────────┘
                                ▼
                    ┌─────────────────────────┐
                    │   SUPABASE AUTH         │
                    │   (ÚNICO SISTEMA)       │
                    │   - users table (uid)  │
                    │   - JWT issuance        │
                    │   - auth.users → profile│
                    └─────────────────────────┘
                                │
                                ▼
                    ┌─────────────────────────┐
                    │   POSTGRESQL             │
                    │   RLS Opcional (segunda) │
                    └─────────────────────────┘

**Nota Crítica:**
- ✅ Next.js App Router SOLO para frontend UI (NO API routes para backend)
- ✅ Express v5.3+ BACKEND REST obligatorio para lógica de negocio
- ✅ Supabase Auth ÚNICO sistema (NO Auth.js, NO doble autenticación)
- ✅ Prisma ORM solo acceso a datos (NO autenticación)
- ✅ JWT de Supabase Auth validado por Express middleware
```

**Flujo Autorizado del Sistema:**

1. User se autentica en **Supabase Auth** (issuer oficial)
2. Frontend Next.js renderiza UI con token JWT de Supabase
3. Frontend llama a API Express (/api/* routes)
4. **Express valida JWT** de Supabase Auth en middleware `/middleware/auth.ts`
5. Express verifica permissions y memberships
6. Servicios de negocio ejecutan lógica
7. Prisma consulta PostgreSQL (RLS aplica segundas líneas)
8. Respuesta devuelta a frontend

---

## 2. Modelo de Datos Definitivo - SQL DDL

### 2.1 Tablas Principales - Resumen

> Etapa 4 (decisiones D1–D8, detalle en `docs/DISENO-SCHEMA-ETAPA4.md`): todos los ids/FKs son
> `uuid` y todas las fechas `timestamptz(3)`. Los CHECK de `role`/`priority` y la FK
> `profile → auth.users` están en `docs/sql/ANEXO-MIGRACION-0001.sql`. **Nada de esto está
> aplicado en ninguna base: todavía no existe la migración inicial.**

#### CAPA 1: Autenticación y Perfiles

| Tabla | Propósito | Claves | Seguridad |
|-------|-----------|--------|-----------|
| `profile` | Extensión de auth.users con datos extra | PK: id (references auth.users.uid) | FK a auth.users.uid |
| `workspace` | Contenedor de tenancy principal | PK: uuid, UNIQUE slug | Multi-tenancy por workspace |
| `workspace_member` | Miembros con roles granulares | Composite PK: (workspace_id, user_id) | FKs con cascada adecuada |

#### CAPA 2: Estructura Organizacional

| Tabla | Propósito | Claves | Seguridad |
|-------|-----------|--------|-----------|
| `project` | Proyectos dentro de workspace | PK: uuid, FK: workspace_id | RLS por membership workspace |
| `project_status` | Estados de workflow por proyecto | PK: uuid, FK: project_id + position indexado | Soft delete con resolved_at |

#### CAPA 3: Issues/Tareas

| Tabla | Propósito | Claves | Seguridad |
|-------|-----------|--------|-----------|
| `issue` | Tareas/issues principales | PK: uuid, FKs: project_id, status_id, parent_issue_id, assignee_id, created_by_id | RLS por proyecto membership |
| `issue_comment` | Comentarios en issues | PK: uuid, FKs: issue_id, author_id | Soft delete + audit trail |
| `issue_label` | Etiquetas de un workspace | PK: uuid, FK: workspace_id; junction `issue_label_issue` con FKs compuestas `(issue_id, workspace_id)` y `(label_id, workspace_id)` | La base impide asociar issue y etiqueta de workspaces distintos |

#### CAPA 4: Metadatos y Seguimiento

| Tabla | Propósito | Claves | Seguridad |
|-------|-----------|--------|-----------|
| `activity_log` | Historial de cambios/auditoría | Composite index: (entity_type, entity_id, created_at) | Read-only para auditoría |
| `notification` | Notificaciones para usuarios | Index: (user_id) WHERE is_read = FALSE | Soft delete con expires_at |

### 2.2 Restricciones y Relaciones CORREGIDAS

#### Foreign Keys con Cascada

```sql
-- workspace_member → workspace (onDelete CASCADE)
-- workspace_member → profile (onDelete CASCADE)
-- workspace_member → profile (invited_by, onDelete SET NULL)
-- project → workspace (onDelete CASCADE)
-- project → profile (created_by_id, onDelete SET NULL)
-- project_status → project (onDelete CASCADE)
-- workspace → profile (createdBy, onDelete SET NULL)
-- issue → project ((project_id, workspace_id) → (id, workspace_id), onDelete CASCADE)
-- issue → project_status (onDelete NO ACTION: impide borrar un status en uso sin bloquear cascadas)
-- issue → issue (parent_issue_id, onDelete SET NULL) -- auto-referencial
-- issue → issue (epic_id, onDelete SET NULL) -- auto-referencial
-- issue → profile (assignee_id, onDelete SET NULL)
-- issue → profile (created_by_id, onDelete SET NULL)
-- issue_comment → issue (onDelete CASCADE)
-- issue_comment → profile (onDelete CASCADE)
-- activity_log → profile (actor_id, onDelete SET NULL)
-- activity_log → issue (issue_id, onDelete SET NULL)
-- notification → profile (user_id, onDelete CASCADE)
-- notification → issue (issue_id, onDelete SET NULL)
-- issue_label → workspace (onDelete CASCADE)
-- issue_label_issue → issue ((issue_id, workspace_id), onDelete CASCADE)
-- issue_label_issue → issue_label ((label_id, workspace_id), onDelete CASCADE)
-- profile → auth.users (onDelete NO ACTION) -- solo en el anexo SQL, Prisma no la modela
```

#### Índices y Restricciones Únicas

| Índice/Constraint | Tabla | Columnas | Propósito |
|-------------------|-------|----------|-----------|
| `@@unique` | workspace_member | (workspace_id, user_id) | Evitar membresías duplicadas |
| `@@unique` | project | (workspace_id, slug) | Slug único por workspace |
| `@unique` | workspace | slug | Slug global único |
| `@unique` | profile | email | Email único |
| `@@id` | issue_label_issue | (issue_id, label_id) | PK compuesta M:M |
| `@@index` | issue | (parent_issue_id) | Búsqueda rápida de subtasks |
| `@@index` | issue | (assignee_id) | Búsqueda por asignado |
| `@@index` | issue | (project_id, status_id) | Filtro común proyecto+estado |
| `@@index` | issue_comment | (issue_id, createdAt) | Comentarios por issue ordenados |
| `@@index` | activity_log | (entity_type, entity_id, createdAt) | Auditoría por entidad |
| `@@index` | activity_log | (action) | Filtrado por acción |
| `@@index` | notification | (user_id, is_read) | Notificaciones no leídas por usuario |

#### Índices Recomendados (9 Índices críticos)

1. `idx_profile_email` - Búsqueda por email
2. `idx_workspace_slug` - URLs amigables únicas
3. `idx_workspace_member_user` - Membresías por usuario
4. `idx_project_active` - Proyectos activos por workspace
5. `idx_issue_project_status` - **CRÍTICO**: Issues por proyecto y estado
6. `idx_issue_assignee` - Issue con/sin asignado
7. `idx_activity_entity` - Activity log por entidad
8. `idx_notification_unread` - Notificaciones no leídas por usuario
9. `idx_project_status_position` - Estados ordenados

#### JSONB para Extensibilidad

| Campo | Ubicación | Propósito |
|-------|-----------|-----------|
| `settings` | workspace, project | Configuración flexible por contexto |
| `permissions` | workspace_member | Permisos granulares adicionales |
| `workflow_schema` | project | Definición de estados personalizados |
| `metadata` | issue_label | Categorías dinámicas sin esquema fijo |

---

## 3. Estrategias de Seguridad y RLS - PENDING VALIDATION

### 3.1 Principios de Seguridad CORREGIDOS

1. **RLS segunda capa**: PostgreSQL Row Level Security como defensa adicional, NO automática en Prisma
2. **Credenciales separadas**: 
   - `publishableKey` (anon/public) → frontend client-side SOLO lectura
   - `service_role_key` (secret) → backend server local ONLY, rotar cada 90 días
3. **HTTPS obligatorio** en producción (Vercel/Render lo proveen)
4. **Soft delete**: Nunca DELETE directo, usar `resolved_at` + `is_active = FALSE`
5. **Prisma sin superuser**: Consultas role-bound con RLS nativo de PostgreSQL

### 3.2 Políticas RLS Base - Pendiente Definición Exacta

```sql
-- POLICIA: usuarios ven solo sus workspaces (RLS NATIVO PG)
CREATE POLICY "workspaces_by_membership" ON workspace
    FOR SELECT USING (
        EXISTS (SELECT 1 FROM workspace_member 
                WHERE workspace_id = workspace.id
                  AND user_id = auth.uid()
                  AND is_active = TRUE)
    );

-- POLICIA: issues visibles según membership en proyecto padre
CREATE POLICY "issues_by_workspace_membership" ON issue
    FOR ALL USING (
        EXISTS (SELECT 1 FROM workspace w 
                JOIN project p ON w.id = p.workspace_id
                JOIN workspace_member wm ON w.id = wm.workspace_id
                WHERE p.id = issue.project_id
                  AND wm.user_id = auth.uid()
                  AND is_active = TRUE)
    );

**Nota:** Estas políticas requieren integración explícita en Supabase Dashboard
o definición manual. Prisma no las aplica automáticamente sin configuración.
```

### 3.3 Matriz Definitiva de Permisos por Rol de Workspace

Los roles se obtienen de `WorkspaceMember` vía Prisma, **NUNCA** del JWT de Supabase.
Un usuario puede tener roles diferentes en distintos workspaces.

| Acción | OWNER | ADMIN | MEMBER | GUEST |
|--------|-------|-------|--------|-------|
| Crear workspace | ✅ | ✅ | ✅ | ✅ |
| Listar workspaces propios | ✅ | ✅ | ✅ | ✅ |
| Ver detalles workspace | ✅ | ✅ | ✅ | ✅ |
| Ver miembros del workspace | ✅ | ✅ | ✅ | ✅ |
| Agregar MEMBER | ✅ | ✅ | ❌ | ❌ |
| Agregar GUEST | ✅ | ✅ | ❌ | ❌ |
| Agregar ADMIN | ✅ | ❌ | ❌ | ❌ |
| Agregar OWNER | ❌* | ❌ | ❌ | ❌ |
| Modificar MEMBER | ✅ | ✅ | ❌ | ❌ |
| Modificar GUEST | ✅ | ✅ | ❌ | ❌ |
| Modificar ADMIN | ✅ | ❌ | ❌ | ❌ |
| Modificar OWNER | ✅ | ❌ | ❌ | ❌ |
| Eliminar MEMBER | ✅ | ✅ | ❌ | ❌ |
| Eliminar GUEST | ✅ | ✅ | ❌ | ❌ |
| Eliminar ADMIN | ✅ | ❌ | ❌ | ❌ |
| Eliminar OWNER | ✅ | ❌ | ❌ | ❌ |
| Autoelevar privilegios | ❌ | ❌ | ❌ | ❌ |
| Dejar workspace sin OWNER | ❌ | ❌ | ❌ | ❌ |

*\* OWNER solo se asigna al crear el workspace (el creador se convierte en OWNER). No existe endpoint para asignar OWNER posteriormente.*

#### Protección del Último OWNER (Corrección Crítica de Auditoría)

**Problema:** Las operaciones PATCH y DELETE de miembros hacían un `count()` de OWNER activos seguido de un `update()` separado, sin transacción ni bloqueo. Esto permitía una condición de carrera donde dos solicitudes simultáneas podían dejar el workspace con 0 OWNER.

**Solución implementada:** Todas las operaciones que pueden degradar o desactivar un OWNER ahora usan una **transacción interactiva de Prisma** con bloqueo `SELECT ... FOR UPDATE` sobre la fila del workspace:

1. Iniciar transacción interactiva (`prisma.$transaction`)
2. `SELECT ... FOR UPDATE` sobre la fila del workspace (bloqueo exclusivo)
3. Consultar conteo de OWNER activos dentro de la transacción bloqueada
4. Verificar que la operación no dejaría 0 OWNER
5. Ejecutar el cambio de rol o soft delete dentro de la misma transacción
6. Confirmar transacción

Esto garantiza que bajo concurrencia real, como máximo una operación puede modificar el estado de los OWNER, y nunca puede quedar el workspace sin OWNER activo.

**Limitación conocida:** Si la base de datos no soporta `SELECT ... FOR UPDATE` o si Prisma no puede ejecutar `$queryRawUnsafe`, el bloqueo no funcionará. PostgreSQL soporta ambas características.

#### Validación de Email en JWT

El endpoint `GET /api/auth/me` valida que el JWT contenga un `email` presente y no vacío. Si falta, responde con `400 Bad Request`. El email se obtiene exclusivamente del claim del JWT validado, nunca del cuerpo de la request enviada por el frontend.

### 3.4 JWT Claims para Scoping Opcional

```typescript
interface JWTCustomClaims {
  id: string;          // user_id - REQUERIDO para middleware auth Express
  email: string;       // Identificador único
  role?: string;       // admin/user/member/guest (opcional)
  project_id?: string; // scoping opcional por proyecto
  scopes?: string[];   // ['read', 'write', 'admin']
}
```

### 3.5 Auth Middleware para Express (implementado)

El ejemplo previo de esta sección (verificación con `SUPABASE_JWT_SECRET`) **no corresponde** al proyecto:
Supabase firma los tokens con **ES256** (clave asimétrica) y la API los verifica por **JWKS**.
Implementación real: `apps/api/src/middleware/auth.ts` — ver sección 0.3.

```typescript
// Resumen del flujo real
const { issuer, jwksClient } = getSupabaseAuthConfig(); // desde SUPABASE_PROJECT_REF
verify(token, (header, cb) => jwksClient.getSigningKey(header.kid, ...), {
  algorithms: ['ES256'],
  issuer,                    // https://<ref>.supabase.co/auth/v1
  audience: 'authenticated',
});
req.userId = payload.sub;    // identificador de auth.users
```

Los permisos por workspace NO salen del JWT: los decide `workspaceMemberMiddleware`
consultando `workspace_member`.

### 3.6 Prisma + RLS (corregido)

**Prisma 7 exige un driver adapter.** `new PrismaClient()` sin opciones falla al instanciarse.
Implementación real (`packages/db/src/index.ts`):

```typescript
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter, log: [...] });
export default prisma; // única instancia del backend
```

**Sobre RLS (corrección):** la versión anterior afirmaba que RLS se aplica automáticamente
con `auth.uid()` en las consultas de Prisma. **No es así**: la conexión de Prisma usa el
usuario de `DATABASE_URL` y no transporta el JWT del usuario final, por lo que `auth.uid()`
es NULL en esa sesión. En esta arquitectura:

- La autorización efectiva está en Express (sección 0.3).
- RLS es una segunda capa frente al acceso directo a las tablas vía PostgREST con la anon key
  (p. ej. políticas que denieguen `anon`/`authenticated` en las tablas de la aplicación).
  **Pendiente de definir y verificar** en Supabase.
- Si en el futuro se quisiera RLS por usuario desde Prisma, habría que propagar el claim
  (`set_config('request.jwt.claims', ...)` dentro de una transacción) — no implementado.

---

## 4. Estructura del Repositorio (Monorepo npm workspaces)

> **Nota:** el árbol siguiente es el **diseño objetivo**. Hoy existen `apps/web`, `apps/api`
> (`src/app.ts`, `src/index.ts`, `src/middleware/{auth,workspace}.ts`, `src/routes/*.ts`),
> `packages/db` (`schema.prisma`, `prisma.config.ts`, `src/index.ts`, `tsconfig.json`) y
> `packages/ui` (vacío). No existen `board/`, `card/`, `services/`, `migrations/` ni webhooks.

```
taskflow/
├── apps/
│   ├── web/               # Next.js frontend SOLO (apps/web/)
│   │   ├── app/          # App Router routes (client-side UI)
│   │   │   ├── page.tsx  # Landing/Home
│   │   │   ├── dashboard/ # Dashboard principal
│   │   │   ├── board/    # Vistas Kanban por tablero
│   │   │   ├── card/     # Detalle Tarjeta
│   │   │   ├── auth/     # Login/register/reset (Supabase Auth UI)
│   │   │   └── api/      # Next.js API Routes (opcional, NO backend principal)
│   │   ├── components/   # Componentes Next.js client-side
│   │   ├── lib/          # Supabase client (anon key), Zustand store, utils
│   │   ├── styles/       # Tailwind config, global.css
│   │   └── package.json
│   │
│   └── api/              # Express backend REST OBLIGATORIO (apps/api/)
│       ├── src/
│       │   ├── routes/   # API routes Express (lógica de negocio)
│       │   │   ├── boards/
│       │   │   ├── cards/
│       │   │   └── webhooks/
│       │   ├── middleware/ # Auth JWT + permissions Express
│       │   │   ├── auth.ts           // JWT verification Supabase
│       │   │   └── permissions.ts    // Membership checks
│       │   ├── services/  # Servicios de negocio externos
│       │   └── prisma.ts  // Prisma client para backend (RLS nativo)
│       ├── package.json
│       └── tsconfig.json
│
├── packages/
│   ├── ui/               # Componentes UI reutilizables (packages/ui/)
│   │   ├── Button, Modal, Input, Select - Form elements accesibles
│   │   ├── BoardCard - Tarjeta de tablero con thumbnail y stats
│   │   ├── CardItem - Item individual en columna Kanban
│   │   └── KanbanColumn - Columna con drag-drop (dnd-kit)
│   │
│   └── db/               # Prisma client backend (packages/db/)
│       ├── schema.prisma # Schema SQL completo 12 entidades
│       ├── migrations/   # SQL migration history (para RLS policies)
│       └── prisma-client.ts // Client de backend con role-bound queries
│
├── docker/               # Docker Compose local (opcional)
│   └── compose.yml
│
├── scripts/              # Scripts de utilidad
│   ├── migrate-db.sh    # Migraciones DB iniciales (si aplicable)
│   └── seed-data.ts     # Datos de ejemplo para pruebas
│
├── .env.example          # Plantilla variables frontend + backend
├── package.json          # Workspaces root
├── tsconfig.json         # Configuración TypeScript global
├── docker-compose.yml    # Compose raíz (opcional)
└── README.md             # Documentación principal

```

### 4.1 Rutas Principales - Separación Frontend/Backend CORREGIDA

#### Next.js App Router (Frontend SOLO):

| Ruta | Componente | Descripción |
|------|-----------|-------------|
| `/` | Landing Page | Home con CTA para unir workspace |
| `/dashboard` | Dashboard Principal | Resumen estadístico + tableros recientes |
| `/board/[boardId]` | Kanban View | Vista individual de tablero (dnd-kit) |
| `/card/[cardId]` | Detalle Tarjeta | Edición, archivos adjuntos, comentarios |
| `/auth/login` | Login UI | Email/password OAuth - Supabase Auth frontend |
| `/auth/register` | Registro UI | Crear cuenta - valida con backend Express |
| `/settings` | Configuración UI | Perfil, seguridad, preferences |

#### Express API Routes (Backend OBLIGATORIO):

La tabla anterior (`/api/projects/create`, `/api/issues/list`, webhooks) era un borrador que no
se implementó. Las rutas reales son REST anidadas bajo el workspace: **ver sección 0.4**.

Páginas Next.js existentes hoy: `/`, `/login`, `/register`, `/dashboard` (con datos de ejemplo).

### 4.2 Componentes UI Esenciales (`packages/ui`)

- `BoardCard` - Tarjeta de tablero con thumbnail y stats
- `CardItem` - Item individual en columna Kanban
- `KanbanColumn` - Columna con drag-drop (dnd-kit)
- `Modal` - Modal genérico reutilizable
- `Button`, `Input`, `Select` - Form elements accesibles

---

## 5. Configuración de Desarrollo y Producción

### 5.1 Variables de Entorno (reales)

Plantillas versionadas: `apps/web/.env.example` y `apps/api/.env.example`. Los `.env`
reales no se versionan.

#### apps/web/.env.local (FRONTEND — todo lo `NEXT_PUBLIC_*` es público)

```bash
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_API_URL=http://localhost:5000
NEXT_PUBLIC_SUPABASE_URL=https://<SUPABASE_PROJECT_REF>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-o-publishable-key>
```

#### apps/api/.env (BACKEND)

```bash
NODE_ENV=development
PORT=5000
CORS_ALLOWED_ORIGINS=http://localhost:3000
SUPABASE_PROJECT_REF=<ref>          # issuer + JWKS
DATABASE_URL="postgresql://taskflow_api.<ref>:..."  # solo la API (@taskflow/db, adapter pg), rol taskflow_api
```

`MIGRATE_DATABASE_URL` (rol de migración, Supavisor modo sesión) la usa **solo** el CLI de Prisma,
en la terminal del operador durante un despliegue autorizado. Nunca se configura en la API ni en
Render. Plantilla: `packages/db/.env.example`.

**No se usan** `SUPABASE_SERVICE_ROLE_KEY` ni `SUPABASE_JWT_SECRET`: no deben añadirse
salvo que aparezca una necesidad concreta y revisada.

### 5.2 Scripts de Package.json (Root Workspace)

```json
{
  "name": "taskflow",
  "version": "1.0.0",
  "private": true,
  "workspaces": [
    "apps/*",
    "packages/*"
  ],
  "scripts": {
    "dev": "concurrently \"npm run dev:web\" \"npm run dev:api\"",
    "dev:web": "npm run dev --workspace=@taskflow/web",
    "dev:api": "npm run dev --workspace=@taskflow/api",
    "build": "npm run build --workspaces --if-present",
    "lint": "eslint . --max-warnings=0",
    "test": "npm run test --workspaces --if-present",
    "test:e2e": "playwright test",
    "test:coverage": "npm run test --workspaces -- --coverage",
    "db:migrate": "(obsoleto: no usar migrate dev; ver docs/MIGRACIONES-FLUJO-OFFLINE.md)",
    "db:generate": "npm run --workspace=@taskflow/db generate",
    "docker:start": "docker-compose -f docker/docker-compose.yml up -d",
    "docker:stop": "docker-compose -f docker/docker-compose.yml down"
  },
  "devDependencies": {
    "concurrently": "^8.2.2",
    "typescript": "^5.3.3"
  }
}
```

### 5.3 Configuración de Docker Local (Opcional)

```yaml
# docker/compose.yml
version: '3.8'

services:
  web:
    build:
      context: ./apps/web
      dockerfile: Dockerfile
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=development
      - SUPABASE_URL=${SUPABASE_URL}
      - SUPABASE_ANON_KEY=${SUPABASE_ANON_KEY}
    volumes:
      - ./apps/web:/app

  api:
    build:
      context: ./apps/api
      dockerfile: Dockerfile
    ports:
      - "5000:5000"
    environment:
      - NODE_ENV=development
      - SUPABASE_URL=${SUPABASE_URL}
      # NO exponer service_role_key en compose production
      # - SUPABASE_SERVICE_ROLE_KEY=${SUPABASE_SERVICE_ROLE_KEY:-}  # SOLO dev

volumes:
  node_modules:
```

---

## 6. Pruebas y Calidad

### 6.1 Estrategia de Testing CORREGIDA

| Tipo | Herramienta | Ubicación Frontend | Ubicacion Backend | Cobertura Objetivo |
|------|------------|-------------------|-------------------|-------------------|
| Unitarios | Vitest | `/apps/web/tests/unit` | `/apps/api/tests/unit` | 80%+ por módulo |
| Integración | Vitest + Supabase mock | `/tests/integration` | `/tests/integration` | Endpoints completos Express |
| E2E | Playwright | `/e2e` o plugin Next.js | N/A (solo frontend) | Flows críticos (login → CRUD) |

### 6.2 Configuración de Playwright

```typescript
// playwright.config.ts - Shared or separate per project
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './apps/web/e2e', // Next.js e2e tests
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 1, // Ajustar según máquina (máx 2-4)
  retries: process.env.CI ? 2 : 0,
  reporter: [['html', { open: 'never' }]],
  use: {
    baseURL: process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    { name: 'firefox', use: devices['Desktop Firefox'] },
  ],
})
```

### 6.3 Cobertura de Código

- Mínimo **75%** en cada paquete
- Reportes generados con `npm test:coverage`
- CI debe fallar si cobertura < 75%

---

## 7. Despliegue (Infraestructura) - CORREGIDO

### 7.1 Vercel (Frontend Next.js SOLO)

```json
// apps/web/vercel.json
{
  "headers": [
    {
      "source": "/(.*)",
      "headers": [
        {"key": "X-Frame-Options", "value": "DENY"},
        {"key": "X-Content-Type-Options", "value": "nosniff"},
        {"key": "Content-Security-Policy", "value": "default-src 'self' https://supabase.co https://fonts.googleapis.com"}
      ]
    }
  ],
  "env": {
    "SUPABASE_URL": "@SUPABASE_URL",
    "SUPABASE_ANON_KEY": "@SUPABASE_ANON_KEY"
    // ❌ NO SUPABASE_SERVICE_ROLE_KEY en production frontend!
  }
}
```

### 7.2 Render/Heroku/AWS Lambda (Backend Express OBLIGATORIO)

- **Render** soportará: Node.js + TypeScript + Docker
- Conectado al cluster PostgreSQL de Supabase
- Configuración de webhooks desde Supabase con service_role_key restricted
- Secrets rotados cada 90 días para credenciales sensibles

### 7.3 Consideraciones de Seguridad en Deploy CORREGIDAS

| Factor | Producción Frontend | Producción Backend | Desarrollo |
|--------|---------------------|--------------------|------------|
| SUPABASE_SERVICE_ROLE_KEY | ❌ NO exponer (RLS nativo) | ❌ NO exponer sin RLS policies | ✅ Exponer localmente temporal |
| DATABASE_URL | Usuario restringido + SSL | Usuario restringido + SSL | Usuario restringido + SSL |
| .env files | ❌ No subir a git | ❌ No subir a git | ⚠️ Añadir .gitignore |

### 7.4 Deployment Workflow - CORREGIDO

```
Deploy Sequence:
1. Backend Express → Render (service_role_key rotado)
2. Frontend Next.js → Vercel (solo anon key)
3. RLS policies → Incluidas en las migraciones (no se aplican por separado)
4. Migraciones → `prisma migrate deploy` SOLO con autorización explícita, desde la terminal
   del operador con MIGRATE_DATABASE_URL; NUNCA en el build/arranque de Render.
   Ver docs/MIGRACIONES-FLUJO-OFFLINE.md §7.
```

---

## 8. Seguridad - PENDING USER AUDIT (CORREGIDO ⏳)

### Decisión Crítica CORREGIDA: Prisma sin autenticación, RLS nativo segunda capa

**CON ARQUITECTURA CORRECTA:** NO necesitamos exponer `SUPABASE_SERVICE_ROLE_KEY` en producción porque:

- ✅ **RLS nativo de PostgreSQL** se aplica automáticamente con policies definidas
- ✅ **JWT validation** por Express middleware establece contexto de usuario autenticado
- ✅ **Role-bound queries** - Prisma consulta con permisos role-restrictive
- ✅ **Connection pooling seguro** - Connection reset tras cada query previene context leak

#### Opción A: RLS Nativo PostgreSQL (Recomendado para MVP CORREGIDO)
- RLS nativo como primera línea de defensa
- NO exponer service_role_key en production
- Compatible con Supabase user restringido (anon/public role)
- Policies definidas en SQL migrations o Supabase Dashboard

**Ventajas:**
- ✅ Seguridad máxima sin credentials sensibles privilegiadas
- ✅ Cumple con mejores prácticas oficiales PostgreSQL/Supabase
- ✅ Menos rotación de claves, menos mantenimiento
- ✅ Prisma consulta a través de RLS policies automáticamente

#### Opción B: Extensiones Early Access (NO para MVP actual)
- @prisma/orm-extension-supabase - Status: Early Access, NO estabilizado
- Solo evaluar después de que Prisma 8+ tenga RLS nativo stabilizado
- No incluir en dependencias obligatorias del MVP

#### Opción C: Auth.js + Supabase Auth (❌ NO usar)
- Doble sistema de autenticación - conflictos JWT
- NO exponer service_role_key para doble validation
- Mantener solo Supabase Auth como único issuer

**Recomendación Final:** Usar RLS nativo de PostgreSQL con policies definidas explícitamente. Prisma no aplica RLS automáticamente - PostgreSQL lo hace en capa de conexión. Service_role_key SOLO para administración local, rotado cada 90 días.

---

## 9. Roadmap Fases CORREGIDO

### Fase 0 (Completado ✅)
- Auditoría inicial del entorno
- Evaluación de Supabase (proyecto `sppvxfdocxfyqznbvhss`) - **NO MODIFICADO**

### Fase 1 (Completada ✅ - Auditoría Final)
- Definición de arquitectura completa con correcciones
- Documentación de modelo de datos con SQL preciso (ESQUEMA_DATABASE.md)
- Investigación paralela con 5 subagentes especializados:
  - ✅ Prisma + RLS alternatives (RLS nativo confirmado)
  - ✅ Security & credentials policy (service_role_key restricted)
  - ✅ Versiones LTS recomendadas (Next.js 16+, React 19, Express v5, Prisma 7)
  - ✅ Testing strategy (Vitest + Playwright)
  - ✅ Schema SQL completo con 12 entidades

### Fase 2 (En curso — estado real en la sección 0)
- ✅ **Arquitectura confirmada**: Express backend obligatorio + Next.js frontend solo
- Crear estructura inicial de carpetas (`apps/web`, `apps/api`, `packages/*`)
- Setup de monorepo con npm workspaces (sin dependencias extra por ahora)
- ✅ `.env.example` de frontend (`NEXT_PUBLIC_*`, anon key) y backend (`DATABASE_URL`, `SUPABASE_PROJECT_REF`, `CORS_ALLOWED_ORIGINS`). El backend **no** usa `service_role_key` (ver 0.3 y 5.1)
- Configurar Prisma client básico sin migrations iniciales
- Script inicial Docker (opcional local) - NO ejecutar sin aprobación explícita

### Fase 3 (Posterior ...)
- Implementar primeras funcionalidades MVP:
  - Autenticación básica (Supabase Auth UI + backend validation)
  - CRUD de workspaces/proyectos vía Express API
  - Dashboard con estadísticas
- Testing básico y CI/CD pipeline
- Deploy inicial a Vercel (frontend) + Render (backend)

---

## 10. Decisiones Pendientes para Aprobación ⏳

### Decisión 1: Nombre del Proyecto ✅

| Opción | Estado | Justificación |
|--------|--------|---------------|
| **TaskFlow** | ✅ Recomendado | Nombre único, profesional, corto (8 letras) - Renombrar antes commit inicial |
| Jiraklone | ⚠️ Local para pruebas | Mantener como nombre local del repo hasta renombrar oficialmente |

### Decisión 2: API Architecture CORREGIDA ✅

- ✅ Usar **solo Express backend separado** (apps/api/) - obligatorio, NO opcional
- ❌ NO usar Next.js App Router API routes como principal de negocio inicialmente
- ✅ Auth middleware en Express valida JWT de Supabase Auth

### Decisión 3: RLS Strategy CORREGIDO ✅

- ✅ **ESTRATEGIA OFICIAL CONFIRMADA**: RLS nativo PostgreSQL con policies definidas explícitamente
- ❌ NO @prisma/orm-extension-supabase en MVP (Early Access - evaluar después)
- ✅ Role-bound queries de Prisma + RLS nativo de PG
- ✅ JWT claims para scoping opcional

### Decisión 4: service_role_key en Production CORREGIDO ✅

**CON ARQUITECTURA RESTAURADA:** NO necesitamos exponer service_role_key en producción porque:

- ✅ RLS nativo maneja seguridad con policies explícitas
- ❌ Extension Early Access no requiere service_role_key para consultas restringidas
- ✅ Frontend usa solo anon/publishableKey (public)
- ⚠️ Service_role_key SOLO para backend local admin si absolutamente necesario, rotado cada 90 días

### Decisión 5: Migración Prisma 8 RC (Opcional - Evaluar después MVP)

| Versión | Estado | Justificación |
|---------|--------|---------------|
| Prisma 7.x | ✅ Stable actual para MVP | Documentación completa, estable hasta finales 2026 |
| Prisma 8 RC | ⏳ Evaluar después de MVP inicial | Early Access - verificar cuando esté stable (Prisma ORM v8 GA) |

**Recomendación:** Usar Prisma 7.x estable para MVP inicial. Evaluar migración a Prisma 8.x cuando la versión RC se estabilice en GA. Extension @prisma/orm-extension-supabase evaluar después.

---

## 11. Documentación Relacionada CORREGIDA

- [ESQUEMA_DATABASE.md](./ESQUEMA_DATABASE.md) - SQL completo con DDL para todas las tablas (12 entidades, pendiente auditoría consistencia)
- [SECURITY-CREDENTIALS-GUIDE.md](./SECURITY-CREDENTIALS-GUIDE.md) - Política de credenciales y RLS strategies (pendiente crear si no existe)
- VERSIONS-TECHNOLOGIAS-2026.md (en docs/) - Matriz de compatibilidad y checklist instalación (pendiente)

### Recursos Oficiales

- [Supabase Auth Docs](https://supabase.com/docs/guides/auth)
- [PostgreSQL RLS Docs](https://www.postgresql.org/docs/current/tutorial-row-level-security.html)
- [Prisma ORM Documentation](https://www.prisma.io/docs/concepts/components/prisma-client/about-datasources)
- [Next.js App Router Guide](https://nextjs.org/docs/app/building-your-application/routing)
- [Express v5 Documentation](https://expressjs.com/en/next/)

---

## 12. Checklist de Validación Final CORREGIDO ⏳

**Auditoría completada con hallazgos importantes:**
- ✅ Estrategia RLS nativo PostgreSQL documentada (sin extensión Early Access)
- ✅ Prisma sin autenticación, Supabase Auth único sistema
- ✅ Express backend obligatorio, Next.js frontend solo
- ✅ Connection pooling seguro con role-bound queries
- ✅ JWT validation vía Supabase Auth en Express middleware

Antes de proceder a Fase 2 (Implementación Práctica), el usuario debe confirmar:

- [x] **Arquitectura RESTAURADA** - Express backend obligatorio + Next.js frontend solo + Supabase Auth único
- [ ] Revisado y aceptado ARCHITECTURE.md con correcciones aplicadas
- [ ] Revisado ESQUEMA_DATABASE.md con modelo SQL completo de 12 entidades (auditar consistencia pendiente)
- [x] Confirmado política de seguridad - NO exponer service_role_key en production, RLS nativo como defensa
- [x] Aprobado usar Express backend separado sin Next.js API routes como principal inicialmente  
- [ ] Decisión sobre nombre del proyecto (TaskFlow vs Jiraklone) - TaskFlow recomendado
- [ ] Migración a Prisma 8 con RLS nativo estabilizado (evaluar después MVP, actualmente Prisma 7.x)

**Auditoría de Estado Pendiente:**
- ❓ State de Supabase: Proyecto `sppvxfdocxfyqznbvhss` no modificado (verificado en checkpoint inicial)
- ❓ SQL ejecutado: NO - No se han ejecutado migraciones ni SQL en producción
- ❓ Git status: Repitorio local, no inicializado como git repo (no hay remotes/commits/pushes)
- ❓ Dependencias instaladas: Solo paquetes base de Node.js/npm en entorno actual (sin instalaciones adicionales para MVP)

**Acción Requerida:** Por favor, repasa la documentación corregida arriba y confirma explícitamente para proceder a Fase 2.

---

*Documento corrigido tras auditoría técnica exhaustiva siguiendo requisitos obligatorios - Pendiente aprobación explícita del usuario para proceder a Fase 2 (estructura monorepo inicial)*
