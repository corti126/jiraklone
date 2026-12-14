# Diseño del schema – Etapa 4 (decisiones D1–D8)

Estado: **aplicado en `packages/db/schema.prisma`**. **No hay migración generada ni aplicada.**
Las restricciones que Prisma no modela están en `docs/sql/ANEXO-MIGRACION-0001.sql`
(tampoco aplicado ni probado).

## 1. Decisiones aplicadas

| # | Decisión | Cómo quedó |
|---|---|---|
| D1 | Ids y FKs como UUID | Las 36 columnas id/FK (incluye `activity_log.entity_id` y `notification.entity_id`) son `@db.Uuid`. La API genera ids con `crypto.randomUUID()` (UUID v4 canónico) y `profile.id` es el `sub` del JWT de Supabase (uuid). La API trata un id mal formado como inexistente (`apps/api/src/lib/ids.ts`); ver §3. |
| D2 | Fechas como `TIMESTAMPTZ(3)` | Los 16 campos `DateTime`. |
| D3 | Índices de FK | +10 índices aprobados: `workspace_member(user_id)`, `workspace_member(invited_by)`, `project(created_by_id)`, `project_status(project_id)`, `issue(created_by_id)`, `issue(status_id)`, `issue_comment(author_id)`, `activity_log(actor_id)`, `activity_log(issue_id)`, `notification(issue_id)`. Se quitó `issue_label_issue(issue_id)` (lo cubre la PK). Las FKs nuevas de D5/D7 también tienen índice: `workspace(createdBy)`, `issue(epic_id)`, `issue_label(workspace_id, name)` (reemplaza al índice global `issue_label(name)`). |
| D4 | CHECK de roles y prioridad | Roles: `OWNER`, `ADMIN`, `MEMBER`, `GUEST` (verificado contra todo el código de la API). Prioridad: `low`, `medium`, `high`, `urgent` (contrato de `ESQUEMA_DATABASE.md`), validada ahora en la API (POST y PATCH de issues → 400 `Invalid priority`). Ambos CHECK están en el anexo SQL. |
| D5 | `workspace_id` en `issue_label` y aislamiento issue↔label | Ver §2. |
| D6 | FK `profile.id → auth.users.id` sin CASCADE | `ON DELETE NO ACTION` en el anexo SQL (Prisma no puede modelar FKs hacia el schema `auth` sin incluirlo, y no debe incluirlo). Estrategia de baja de cuentas: §5. |
| D7 | FKs de `epic_id` y `workspace.createdBy` | `issue.epic_id → issue(id) ON DELETE SET NULL`; `workspace.createdBy → profile(id) ON DELETE SET NULL`. Ninguna introduce cascadas destructivas. |
| D8 | Un único schema | Se eliminaron `packages/db/prisma-schema.prisma` (3 modelos obsoletos: User/Project/Issue) y `packages/db/prisma-schema-full.prisma` (12 modelos). Ningún script, import ni configuración los usaba; solo los citaba `ANALISIS_SCHEMA_COMPARATIVO.md` (informe histórico). El modelo `WorkspaceInvitation` de `prisma-schema-full` **no** se incorporó (no aprobado, sin uso en el código). |

## 2. Mecanismo de D5: FKs compuestas

Para que la base **garantice** que un issue y una etiqueta asociados pertenecen al mismo
workspace, sin triggers:

1. `issue_label.workspace_id` (nuevo) → `workspace(id)` ON DELETE CASCADE.
2. `issue.workspace_id` (nuevo). FK compuesta `issue(project_id, workspace_id) → project(id, workspace_id)`:
   el valor no puede diferir del workspace del proyecto. La API lo completa al crear
   (`routes/issues.ts`, con el workspace ya verificado; ignora cualquier `workspace_id` del body).
3. `issue_label_issue.workspace_id` (nuevo) participa en dos FKs compuestas:
   `(issue_id, workspace_id) → issue(id, workspace_id)` y
   `(label_id, workspace_id) → issue_label(id, workspace_id)`.
   Una fila con issue y etiqueta de workspaces distintos no puede existir.
4. Destinos únicos necesarios: `@@unique([id, workspace_id])` en `project`, `issue` e `issue_label`.

**Alternativa descartada:** un trigger en `issue_label_issue`. Evita la columna redundante
`issue.workspace_id`, pero Prisma no lo conoce (no aparece en el schema ni se puede validar
con `prisma validate`) y hay que mantenerlo a mano. Se puede revertir a esa opción antes de
generar la migración si se prefiere no tener `issue.workspace_id`.

Efecto secundario útil: `issue.workspace_id` simplifica RLS (opción B) y las consultas por workspace.

## 3. Ids mal formados en la API

PostgreSQL rechaza un valor no-UUID en una columna `uuid` con `22P02`; `@prisma/adapter-pg`
lo traduce a `P2007` y el handler respondería **500**. Antes (TEXT) ese id simplemente no existía.

Regla aplicada: un id con formato inválido recibe **exactamente la misma respuesta que un UUID
inexistente**, y nunca se envía a la base. Implementación: `isUuid(x) ? await lookup : null`
en las 27 búsquedas que reciben ids del cliente, y en el filtro de `GET .../issues` un id de filtro
mal formado devuelve la lista vacía (como un id inexistente). Ningún código de estado cambió.

## 4. Revisión de ON DELETE / ON UPDATE

Todas las FKs: `ON UPDATE CASCADE` (la API nunca modifica ids ni `project.workspace_id`).
Si alguien cambiara `project.workspace_id` a mano, la cascada llega a `issue.workspace_id` y
la FK de etiquetas bloquea el cambio si el issue tiene etiquetas del workspace anterior (correcto).

| Borrado de… | Efecto | ¿Lo hace la API? |
|---|---|---|
| `auth.users` | **Falla** si existe `profile` (NO ACTION, D6) | No |
| `profile` | CASCADE: `workspace_member`, `issue_comment` (**destruye comentarios**), `notification`. SET NULL: `invited_by`, `project.created_by_id`, `issue.assignee_id`, `issue.created_by_id`, `activity_log.actor_id`, `workspace.createdBy` | No |
| `workspace` | CASCADE: miembros, proyectos (→ statuses, issues → comentarios, enlaces de etiquetas), etiquetas (→ enlaces) | No |
| `project` | CASCADE: statuses e issues | No (archiva: `is_active=false`, `archived_at`) |
| `issue` | CASCADE: comentarios, enlaces de etiquetas. SET NULL: hijos (`parent_issue_id`), issues del epic (`epic_id`), notificaciones, activity | No (soft delete) |
| `project_status` | **Falla** si hay issues que lo usan (NO ACTION) | Sí: hoy responde 500 (pendiente funcional) |
| `issue_label` | CASCADE: enlaces | No hay endpoint |

- **Cambio aplicado:** `issue.status_id` pasó de `Restrict` a `NoAction`. Ambos impiden borrar un
  status en uso. La justificación original era que `RESTRICT` podía hacer fallar el borrado en
  cascada de un proyecto según el orden de las cascadas.
  **Resultado del ensayo (etapa 5): NO se confirmó.** En PostgreSQL 17.5 (PGlite) el borrado de un
  proyecto con issues funcionó con `RESTRICT` en los dos órdenes posibles de los triggers de RI.
  `NO ACTION` se mantiene porque es equivalente para este caso y no depende de ese orden, pero el
  argumento de "evitar un fallo de cascada" no está demostrado. Ver `docs/ENSAYO-MIGRACION-0001.md`.
- **Ciclos:** no hay ciclos de CASCADE. Las autorreferencias de `issue` (padre, epic) son SET NULL.
  `workspace ↔ profile`: `workspace.createdBy` SET NULL y `workspace_member.user_id` CASCADE, sin ciclo.
- **Cascada destructiva preexistente (no introducida en esta etapa):** borrar un `profile` borra
  sus comentarios y sus membresías (y puede dejar workspaces sin OWNER). Con D6 eso solo puede
  ocurrir dentro del proceso de baja de cuentas. Ver §5 y pendientes.

## 5. Estrategia de baja de cuentas (D6) – propuesta, NO implementada

Principio: ningún borrado en Supabase Auth puede dejar datos inconsistentes. La FK
`NO ACTION` hace que el borrado directo de un usuario (Dashboard o Admin API) falle mientras
exista su `profile`.

Proceso propuesto (un endpoint o una función de operaciones, en una transacción):

1. **Bloqueo por ownership.** Para cada workspace donde el usuario es OWNER activo, bloquear la
   fila (`SELECT … FOR UPDATE`, como `members.ts`) y contar OWNERs activos. Si es el único,
   **rechazar la baja** hasta que se transfiera la propiedad o el workspace se archive/borre
   explícitamente. Requiere un endpoint de transferencia de ownership, que hoy **no existe**
   (PATCH de members no permite asignar OWNER).
2. **Membresías:** desactivar (`is_active = false`) en lugar de borrar, para conservar el historial.
3. **Profile:** elegir una de dos opciones **[DECISIÓN]**:
   - (a) **Anonimizar** (email `deleted+<id>@invalid`, nombre y avatar nulos) y **no** borrar el
     usuario de Auth, sino deshabilitarlo (ban). Conserva comentarios y auditoría.
   - (b) **Borrar** profile y usuario de Auth. Antes hay que cambiar `issue_comment.author_id`
     a nullable + `SET NULL` (hoy CASCADE borraría los comentarios), y algo equivalente para
     `notification`.
4. **Usuario de Auth:** borrar o deshabilitar requiere la Admin API (service role key). El backend
   hoy **no** usa `SUPABASE_SERVICE_ROLE_KEY`; introducirla es una decisión de seguridad aparte
   (alternativa: Edge Function o paso manual de operaciones).
5. Registrar la baja en `activity_log`.

## 6. Pendientes y decisiones abiertas

- Elegir (a) o (b) en §5 y crear el endpoint de transferencia de ownership.
- `issue_comment.author_id` CASCADE (destruye comentarios al borrar un profile).
- Borrar un status en uso responde 500 (debería ser 409).
- `apps/web/hooks/WorkspaceContext.tsx` tipa `role` en minúsculas (`'owner' | …`) pero la API
  devuelve mayúsculas; `permissionMiddleware` (código muerto) también usa minúsculas.
- ¿Nombres de etiqueta únicos por workspace? (`@@unique([workspace_id, name])`, no aplicado).
- Defaults `gen_random_uuid()` en la base para inserts fuera de la API (no aplicado; la API
  siempre envía el id).
- `docs/sistema/schema-changes.md` y `ANALISIS_SCHEMA_COMPARATIVO.md` describen schemas que ya
  no existen: archivar.
