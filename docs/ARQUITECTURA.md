# Arquitectura de JiraKlone

Documento vigente (diciembre de 2026). Describe el código que está en `main`. Los diseños anteriores
están en `docs/archivo/historico/` y no reflejan el sistema actual.

## 1. Arquitectura general

```mermaid
flowchart LR
  U[Navegador] -->|HTTPS| W["Web · Next.js 16 App Router<br/>Vercel"]
  U -->|"login / registro<br/>supabase-js"| A["Supabase Auth<br/>JWT ES256"]
  W -. "solo JS en el navegador:<br/>no hay rutas de servidor propias" .- U
  U -->|"fetch + Authorization: Bearer"| API["API · Express 5<br/>Render"]
  API -->|"JWKS (claves públicas)"| A
  API -->|"Prisma 7 + adapter-pg<br/>rol taskflow_api"| DB[("PostgreSQL<br/>Supabase")]
  A --- DB
```

| Pieza | Dónde | Qué hace |
|---|---|---|
| Web | `apps/web` (Next.js 16, React 19) | Interfaz. Todas las páginas son de cliente: la sesión la maneja `supabase-js` en el navegador y los datos vienen de la API. No accede a PostgreSQL. |
| API | `apps/api` (Express 5, TypeScript compilado con `tsc`) | Única capa con lógica de negocio y acceso a datos. Verifica el JWT, la membresía y el rol en cada petición. |
| Datos | `packages/db` (`@taskflow/db`) | Única instancia de `PrismaClient` (Prisma 7 con `@prisma/adapter-pg`). Schema canónico: `packages/db/schema.prisma`. |
| Auth | Supabase Auth | Registro, login, refresh y confirmación de email. Emite JWT firmados con ES256. |
| Base | PostgreSQL de Supabase | 11 tablas con RLS activo, entre ellas `profile`, cuyo id es el de `auth.users`. |

## 2. Flujo de autenticación

```mermaid
sequenceDiagram
  participant B as Navegador (supabase-js)
  participant S as Supabase Auth
  participant API as API Express
  participant DB as PostgreSQL
  B->>S: signInWithPassword(email, contraseña)
  S-->>B: access_token (JWT ES256, ~1 h) + refresh_token
  Note over B: supabase-js guarda la sesión y renueva el token solo
  B->>API: GET /api/auth/me · Authorization: Bearer <token>
  API->>S: JWKS (solo si el kid no está en caché)
  S-->>API: clave pública
  API->>API: verifica firma ES256, iss, aud=authenticated, exp, kid; rechaza anónimos
  API->>DB: upsert profile (id = sub del token)
  API-->>B: perfil
  Note over B,API: 401 → la web cierra sesión y va a /login?expired=1<br/>503 (JWKS caído) → error temporal, la sesión se conserva
```

- El usuario sale del claim `sub`, nunca de un campo que mande el frontend.
- La API no usa `service_role` ni el secreto JWT: solo claves públicas (JWKS).
- `SUPABASE_LOCAL_AUTH_URL` permite apuntar el issuer a un Supabase local, pero solo si es `http://` a
  loopback. En un entorno desplegado no puede desviar la verificación.

## 3. Comunicación frontend / API

```mermaid
flowchart TB
  P["Página (cliente)"] --> F["apiFetch (lib/api.ts)"]
  F -->|"token vigente de getSession()"| R["/api/... Express"]
  R --> AM["authMiddleware<br/>JWT + rate limit por usuario"]
  AM --> WM["workspaceMemberMiddleware(rol mínimo)<br/>workspaceId solo de la URL"]
  WM --> H["Handler: consultas acotadas a workspace y proyecto"]
  H --> E["sendError: Prisma → 400/404/409; 5xx sin detalles"]
  F -->|"error"| T["Traducción al español<br/>(lib/api.ts)"]
```

- CORS por allowlist (`CORS_ALLOWED_ORIGINS`).
- Rate limit por usuario verificado: 300 lecturas y 60 escrituras por minuto, y 10 altas de miembro
  cada 10 minutos. Los contadores son en memoria (Render corre una instancia).
- Roles por workspace: `OWNER > ADMIN > MEMBER > GUEST`. Resumen:

| Acción | Rol mínimo |
|---|---|
| Ver workspace, proyectos, issues, comentarios | GUEST |
| Crear proyectos e issues, comentar, editar issues | MEMBER (un MEMBER solo se asigna a sí mismo) |
| Mover tarjetas, gestionar columnas y labels, editar proyectos, agregar miembros | ADMIN |
| Archivar y restaurar issues y proyectos, cambiar roles de ADMIN | OWNER |
| Salir del workspace | cualquiera (el último OWNER no puede) |

## 4. Acceso a PostgreSQL

```mermaid
flowchart LR
  API["API (Render)"] -->|"DATABASE_URL<br/>rol taskflow_api: solo DML, NOBYPASSRLS"| PG[("PostgreSQL")]
  CLI["Prisma CLI / scripts de migración<br/>(máquina del dueño)"] -->|"MIGRATE_DATABASE_URL<br/>owner, solo para migrar"| PG
  REST["PostgREST con la anon key"] -->|"anon / authenticated:<br/>REVOKE ALL + RLS sin políticas"| PG
  PG -->|"política taskflow_api_all USING (true)"| API
```

- `taskflow_api` tiene `SELECT/INSERT/UPDATE/DELETE` y pasa por RLS con una política explícita. No tiene
  DDL, `TRUNCATE` ni `BYPASSRLS`. La migración 0001 aborta si el rol tuviera privilegios de más.
- `anon` y `authenticated` no tienen permisos sobre las tablas: la anon key publicada en el frontend no
  sirve para leer datos por PostgREST.
- La autorización real (quién ve qué) la hace la API. RLS es la segunda barrera contra el acceso directo.
- Las migraciones se generan offline desde snapshots (`docs/MIGRACIONES-FLUJO-OFFLINE.md`) y no se
  ejecutan en el build ni en el arranque de Render.

## 5. Modelo de entidades principal

```mermaid
erDiagram
  PROFILE ||--o{ WORKSPACE_MEMBER : "pertenece"
  WORKSPACE ||--o{ WORKSPACE_MEMBER : "tiene"
  WORKSPACE ||--o{ PROJECT : "contiene"
  WORKSPACE ||--o{ ISSUE_LABEL : "define"
  PROJECT ||--o{ PROJECT_STATUS : "columnas"
  PROJECT ||--o{ ISSUE : "contiene"
  PROJECT_STATUS |o--o{ ISSUE : "estado"
  ISSUE ||--o{ ISSUE_COMMENT : "tiene"
  ISSUE ||--o{ ISSUE_LABEL_ISSUE : "etiquetado"
  ISSUE_LABEL ||--o{ ISSUE_LABEL_ISSUE : "aplica"
  PROFILE |o--o{ ISSUE : "asignado"
  PROFILE ||--o{ NOTIFICATION : "recibe"
  ISSUE |o--o{ NOTIFICATION : "sobre"
  ISSUE |o--o{ ACTIVITY_LOG : "registra"

  PROFILE { uuid id PK "= auth.users.id" string email UK }
  WORKSPACE_MEMBER { uuid workspace_id string role "OWNER|ADMIN|MEMBER|GUEST" bool is_active }
  PROJECT { uuid workspace_id string project_key "único por workspace" bool is_active }
  ISSUE { uuid project_id int issue_number "único por proyecto" string priority bool is_active }
```

Detalles que conviene saber:
- Claves foráneas compuestas `(id, workspace_id)` en `issue` y en `issue_label_issue`: la base impide
  asociar una label de otro workspace a un issue.
- Proyectos e issues se archivan (soft delete). Un archivado solo admite restaurarse; editarlo da 409.
- El número de issue se asigna con `SELECT ... FOR UPDATE` sobre el proyecto y el unique
  `(project_id, issue_number)` como respaldo.
- Altas y bajas de miembros bloquean la fila del workspace, así que no hay carrera con "el último OWNER".
- La actividad y las notificaciones se escriben después de la operación principal: si fallan, se pierde
  el registro, no el dato.

## 6. Decisiones técnicas

| Decisión | Por qué | Costo aceptado |
|---|---|---|
| API Express separada en vez de Server Actions o PostgREST directo | Toda la autorización en un lugar, probada con tests HTTP reales | Un servicio más que desplegar; arranque en frío del plan gratuito de Render |
| JWT verificado por JWKS (ES256) | No guardar secretos de firma en la API; rotación de claves automática | Depende de que el JWKS responda (caído → 503, la sesión se conserva) |
| Rol `taskflow_api` con RLS en vez de `service_role` | Privilegio mínimo: sin DDL ni bypass de RLS | Las políticas son `USING (true)`: RLS no filtra por usuario, eso lo hace la API |
| Migraciones offline con snapshots | La FK `profile → auth.users` rompe `prisma migrate dev` (P4002) | Paso manual y revisado para cada migración |
| Rate limit en memoria | Una sola instancia; sin infraestructura extra | Con varias instancias habría que pasar a un store compartido |
| Sin posiciones de tarjeta dentro de una columna | Alcance del MVP | Las tarjetas se ordenan por fecha de creación |
