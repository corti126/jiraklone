# JiraKlone

Gestor de proyectos al estilo Jira, hecho de punta a punta como proyecto Full Stack: workspaces con roles,
proyectos con tablero Kanban, issues con prioridad, responsable, labels, comentarios y actividad, y
notificaciones. Lo uso para organizar mis propios proyectos.

- Web: https://jiraklone.vercel.app
- API: https://jiraklone-api.onrender.com/health (plan gratuito de Render: la primera petición tras un
  rato inactivo tarda ~30 s en despertar)

> Estado: MVP funcional. El código de `main` local puede estar por delante de lo desplegado; ver
> [docs/GO-LIVE-CHECKLIST.md](docs/GO-LIVE-CHECKLIST.md).

## Qué problema resuelve

Necesitaba un lugar propio para ordenar tareas de varios proyectos sin depender de un SaaS, y a la vez
un proyecto que muestre en una entrevista cómo se resuelven de verdad la autenticación, la autorización
por roles, la integridad de datos y las pruebas en una aplicación web completa.

## Funcionalidades

- **Cuentas:** registro con confirmación de email, login, logout, sesión persistente con renovación
  automática del token, rutas protegidas y aviso de sesión expirada.
- **Workspaces:** crear, listar y cambiar de workspace; miembros con roles OWNER, ADMIN, MEMBER y GUEST;
  agregar por email a alguien que ya tiene cuenta; cambiar roles; quitar miembros; salir del workspace.
- **Proyectos:** crear con clave única (`WEB`, `API2`…), editar nombre y descripción, archivar.
- **Columnas:** crear las de por defecto, agregar, renombrar, reordenar y borrar.
- **Issues:** alta rápida en cualquier columna, numeración por proyecto (`WEB-12`), título, descripción,
  prioridad, estado, responsable, labels, comentarios, historial de actividad, archivar y restaurar.
- **Kanban:** arrastrar y soltar con el mouse; mover con teclado o pantalla táctil desde un selector
  en cada tarjeta; actualización optimista que se revierte si la API falla; anuncios para lector de
  pantalla.
- **Filtros:** búsqueda por título, prioridad, label y "asignados a mí".
- **Resumen del workspace:** totales, avance por proyecto, prioridades, mis issues y actividad reciente.
- **Notificaciones:** asignaciones y comentarios, marcar como leídas, ir al issue.
- **Accesibilidad:** contraste WCAG 2.2 AA verificado por tests, navegación por teclado, foco visible,
  diálogos con foco atrapado y confirmación en acciones destructivas.

## Stack

| Capa | Tecnología |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript, CSS propio (sin framework de UI) |
| Backend | Express 5, TypeScript, `jsonwebtoken` + `jwks-rsa` |
| Datos | PostgreSQL (Supabase), Prisma 7 con `@prisma/adapter-pg` |
| Auth | Supabase Auth (JWT ES256) |
| Tests | Vitest (API y web), Playwright (E2E), Supabase CLI en Docker para el E2E autenticado |
| Deploy | Vercel (web), Render (API), Supabase (Auth y base) |
| Monorepo | npm workspaces |

## Arquitectura

```mermaid
flowchart LR
  U[Navegador] -->|HTTPS| W["Next.js<br/>Vercel"]
  U -->|"login · supabase-js"| A["Supabase Auth"]
  U -->|"Bearer JWT"| API["Express 5<br/>Render"]
  API -->|JWKS| A
  API -->|"Prisma · rol taskflow_api"| DB[("PostgreSQL<br/>RLS")]
```

El navegador se autentica con Supabase y llama a la API con el access token. La API verifica la firma
con las claves públicas de Supabase (JWKS), comprueba la membresía y el rol en el workspace de la URL y
recién entonces consulta la base con un rol de privilegio mínimo. El frontend nunca habla con
PostgreSQL. Diagramas de autenticación, flujo de peticiones, acceso a datos y modelo de entidades en
[docs/ARQUITECTURA.md](docs/ARQUITECTURA.md).

## Estructura del monorepo

```
apps/
  api/         Express 5: routes/, middleware/ (auth, workspace), lib/ (rate limit, errores, actividad)
  web/         Next.js: app/ (páginas), components/, hooks/AuthContext, lib/api.ts (cliente y errores)
packages/
  db/          schema.prisma, migraciones, snapshots y scripts del flujo offline de migraciones
e2e/           Playwright: specs, guardas de entorno, configs local/staging
scripts/       e2e-local/setup.mjs (Supabase local para el E2E)
supabase/      config.jsonc del Supabase local (Docker)
docs/          arquitectura, seguridad, migraciones, E2E, informes y checklist de lanzamiento
render.yaml    Blueprint del servicio de la API
```

## Modelo de datos

`profile` (1:1 con `auth.users`) · `workspace` · `workspace_member` (rol, activo) · `project` (clave
única por workspace) · `project_status` (columnas) · `issue` (número único por proyecto) ·
`issue_comment` · `issue_label` y `issue_label_issue` · `notification` · `activity_log`.
Claves foráneas compuestas impiden mezclar datos de workspaces distintos. Proyectos e issues se
archivan en vez de borrarse. Detalle en [docs/ARQUITECTURA.md §5](docs/ARQUITECTURA.md#5-modelo-de-entidades-principal).

## Seguridad

- JWT ES256 verificado por JWKS: algoritmo fijo, issuer, audience, expiración y `kid` validados. Sesiones
  anónimas rechazadas. Si el JWKS no responde, la API devuelve 503 y la web no cierra la sesión.
- Autorización en cada ruta: el workspace sale solo de la URL, cada consulta se acota a workspace y
  proyecto, y los ids que llegan en el body (estado, responsable, labels, padre) se validan contra el
  mismo proyecto o workspace. Hay tests de IDOR entre workspaces.
- Roles con reglas explícitas: nadie asigna OWNER por API, un ADMIN no toca a otro ADMIN, el último
  OWNER no puede irse, y las carreras se evitan con `SELECT ... FOR UPDATE`.
- Base: RLS en todas las tablas, `anon`/`authenticated` sin permisos, la API usa `taskflow_api` (solo
  DML, sin `BYPASSRLS`). Nunca `service_role`.
- Rate limiting por usuario y límite específico para altas de miembros por email.
- Errores 5xx sin detalles internos; errores de Prisma mapeados a 400/404/409.
- Frontend: solo variables `NEXT_PUBLIC_*` (URL y anon key de Supabase, URL de la API); sin
  `dangerouslySetInnerHTML` ni redirecciones abiertas.

Auditoría y riesgos aceptados: [docs/FASE-4-CIERRE-MVP.md](docs/FASE-4-CIERRE-MVP.md).

## Instalación local

Requisitos: Node 22+ (el proyecto declara `>=20`), npm, y Docker Desktop solo para el E2E autenticado.

```powershell
npm install
copy apps\api\.env.example apps\api\.env
copy apps\web\.env.example apps\web\.env.local
```

### Variables de entorno (solo nombres)

| Archivo | Variables |
|---|---|
| `apps/api/.env` | `NODE_ENV`, `PORT`, `CORS_ALLOWED_ORIGINS`, `SUPABASE_PROJECT_REF`, `DATABASE_URL` (rol `taskflow_api`) |
| `apps/web/.env.local` | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (`NEXT_PUBLIC_APP_URL` existe en el ejemplo pero el código no la usa) |
| `packages/db/.env` | `MIGRATE_DATABASE_URL` (solo para el CLI de migraciones; nunca en Render) |
| `e2e/.env.stack.local` | la genera `npm run e2e:local:setup` |

Los `.env` están en `.gitignore`. Nunca se suben al repositorio.

### Ejecutar

```powershell
npm run dev:api   # API en http://localhost:5000
npm run dev:web   # Web en http://localhost:3000
npm run dev       # ambas
```

## Tests

```powershell
npm test                    # Vitest: API (tests HTTP reales con base en memoria) y web
npm run test:e2e:guard      # tests de las guardas que impiden correr E2E contra producción
npm run test:e2e            # Playwright sin sesión + API simulada (nunca usa credenciales)
npm run e2e:local:setup     # levanta Supabase local en Docker y crea la cuenta de prueba
npm run test:e2e:local      # Playwright autenticado contra el Supabase local
npm run build               # build de db, API y web
```

El E2E autenticado **nunca** corre contra producción: la config local aborta si alguna URL no es
loopback o si cualquier variable menciona el proyecto de producción. Detalle en
[docs/E2E-SUPABASE-LOCAL.md](docs/E2E-SUPABASE-LOCAL.md).

## Despliegue

- **API (Render):** Blueprint `render.yaml`, `autoDeploy: false`. Build `npm ci --include=dev && npm run
  build -w @taskflow/api`, start `npm run start -w @taskflow/api`, health check `/health`. Secretos
  cargados a mano en el panel.
- **Web (Vercel):** se despliega con la CLI de Vercel desde `apps/web`.
- **Base (Supabase):** migraciones aplicadas a mano con el flujo offline
  ([docs/MIGRACIONES-FLUJO-OFFLINE.md](docs/MIGRACIONES-FLUJO-OFFLINE.md)); nunca en el build.
- Staging y pasos de lanzamiento: [docs/STAGING.md](docs/STAGING.md) y
  [docs/GO-LIVE-CHECKLIST.md](docs/GO-LIVE-CHECKLIST.md).

## Limitaciones conocidas

- No hay recuperación de contraseña desde la app.
- No hay invitaciones por email: solo se puede agregar a alguien que ya se registró (fuera del alcance
  a propósito; es una app personal).
- Las tarjetas no tienen orden manual dentro de una columna (se ordenan por fecha).
- El tablero muestra hasta 100 issues por consulta; para más hay que filtrar.
- No se pueden renombrar ni archivar workspaces, ni editar labels o comentarios (la API no lo tiene).
- El rate limit vive en memoria: con más de una instancia de la API habría que moverlo a un store
  compartido.
- Render en plan gratuito: arranque en frío de ~30 s.
- No hay linter configurado: el control estático es TypeScript en modo estricto.

## Documentación

- [Arquitectura y decisiones técnicas](docs/ARQUITECTURA.md)
- [Cierre del MVP: auditoría, seguridad, tests y estado](docs/FASE-4-CIERRE-MVP.md)
- [Checklist de lanzamiento](docs/GO-LIVE-CHECKLIST.md) · [Staging](docs/STAGING.md)
- [E2E con Supabase local](docs/E2E-SUPABASE-LOCAL.md) · [Migraciones](docs/MIGRACIONES-FLUJO-OFFLINE.md)
- [Capturas para el portfolio](docs/CAPTURAS.md)
- Informes de sprints anteriores: `docs/FASE-3-*.md`; documentos históricos en `docs/archivo/historico/`.
