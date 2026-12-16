# Cierre del MVP: auditoría, seguridad, calidad y preparación de lanzamiento

**Fecha:** 16/12/2026 · **Rama:** `main` local · Sin push, deploy ni migraciones remotas.

## 1. Estado inicial

- `main` 7 commits por delante de `origin/main` (`7684915`): `dc94ab2`, `9a12e7b`, `b60aab3`, `ab792e3`,
  `a35257b`, `7240c0b`, `64efea6`. Árbol limpio.
- Suites en verde al empezar: API 169, web 35, guardas 10, E2E simulado 12 (+2 omitidas), E2E local 13
  (+1 omitida), typecheck sin errores.
- Producción en línea (web 200; API 200 tras ~28 s de arranque en frío), con código anterior a esos commits.
- `.env` presentes solo por nombre (no se leyeron valores salvo la anon key pública, usada para una consulta
  de solo lectura a producción que comprobó RLS). Ningún `.env` está versionado.
- Documentación dispersa en la raíz con diseños obsoletos (Auth.js, `service_role`), sin README.

## 2. Funcionalidades auditadas

Revisión de lectura completa de web y API más pruebas E2E reales contra Supabase local.

| Área | Resultado |
|---|---|
| Registro, login, logout, persistencia, renovación de token, rutas protegidas, sesión expirada | Implementado y con E2E |
| Recuperación de contraseña | **No implementada** (fuera de alcance de este cierre; limitación documentada) |
| Workspaces: crear, listar, cambiar, roles | Implementado. Renombrar y archivar: la API no lo tiene |
| Proyectos: crear, clave única | Implementado. **Editar y archivar: la API existía sin UI → agregada** |
| Columnas | Solo "crear por defecto". **Agregar, renombrar, reordenar y borrar → agregado** |
| Issues: crear, editar, archivar, responsable, prioridad, estado, labels, comentarios, actividad, filtros | Implementado. **Restaurar archivados: sin UI → agregada** |
| Kanban: drag and drop, teclado y táctil (selector), rollback optimista, vacíos, límite de 100 | Implementado. Orden manual dentro de la columna: no existe (decisión de alcance) |
| Dashboard y resumen | Implementado con carga, vacío y error |
| Notificaciones | Implementado (últimas 30, polling cada 60 s) |
| UX: modales accesibles, confirmaciones, contraste, 375 px | Implementado; un defecto de modales altos corregido |

## 3 y 4. Defectos encontrados y corregidos

| # | Defecto | Severidad | Estado |
|---|---|---|---|
| F1 | Kanban: una respuesta vieja de filtros podía pisar la nueva | Medio | Corregido (`924d95b`) |
| F2 | Un fallo al refiltrar reemplazaba todo el tablero por la pantalla de error | Medio | Corregido |
| F3 | Guardar el título del issue borraba la descripción sin guardar | Medio | Corregido |
| F4 | Cerrar el detalle descartaba descripción y comentario sin avisar | Medio | Corregido: pide confirmación |
| F5 | Proyectos y columnas sin gestión desde la UI | Medio | Corregido: "Ajustes del proyecto" |
| F6 | Issues archivados imposibles de restaurar desde la UI | Medio | Corregido |
| F7 | Columnas por defecto: un fallo a mitad dejaba la UI desfasada y bloqueaba el reintento | Bajo | Corregido |
| F8 | Modales más altos que la pantalla: el botón Cerrar quedaba inalcanzable (lo encontró el E2E nuevo) | Medio | Corregido |
| F9 | Status con solo issues archivados imposible de borrar | Alto (revisión de base) | Corregido (`bd831d6`) |
| F10 | Un miembro quitado no se podía volver a agregar (409 falso) | Medio | Corregido |
| F11 | Ningún miembro podía salir de un workspace | Medio | Corregido (API + botón) |
| F12 | Scripts rotos: `db:migrate`, `docker:*`, `lint` | Bajo | Corregidos o quitados |
| — | Recuperar contraseña, renombrar workspace, editar labels, orden de tarjetas | — | No corregido: funcionalidad nueva, documentado como limitación |

## 5. Hallazgos de seguridad

Revisión con agentes de solo lectura (`security-reviewer`, `database-reviewer`, `code-reviewer`) y
verificación propia del código. **No hubo hallazgos críticos.** El alto fue de integridad (F9).

| # | Hallazgo | Severidad | Estado |
|---|---|---|---|
| S1 | El límite de altas por email se evadía con `/MEMBERS` (Express no distingue mayúsculas) | Medio | Corregido + test |
| S2 | Un fallo del JWKS (caída o límite de consultas, provocable con tokens de `kid` falsos) respondía 401 y la web deslogueaba a todos | Medio | Corregido: 503, `kid` validado antes de consultar JWKS + tests |
| S3 | Alta sin consentimiento y sin poder salir (spam de notificaciones) | Medio | Mitigado: salir del workspace (F11) |
| S4 | Un MEMBER podía editar issues archivados; los proyectos archivados aceptaban cambios | Medio/Bajo | Corregido: 409, solo se restauran + tests |
| S5 | Restaurar un proyecto dejaba `archived_at` puesto | Bajo | Corregido |
| S6 | Sesiones anónimas de Supabase aceptadas por la API | Bajo | Corregido (además están desactivadas en Supabase) |
| S7 | El log de actividad copiaba descripciones de hasta 20 000 caracteres (feed de varios MB) | Bajo | Corregido (`05cf440`) |
| S8 | Enumeración de cuentas por 404/409 en el alta de miembros | Bajo | **Aceptado** (ver abajo) |
| S9 | Default privileges para tablas futuras | Medio | Documentado, requiere SQL en producción (B5) |
| S10 | Sin unique en nombre de columna ni de label (duplicados por carrera) | Bajo | Documentado, requiere migración (B6) |
| S11 | 403 vs 404 inconsistentes para proyecto inexistente en algunas rutas de issues | Bajo | Documentado (cambia contrato) |
| S12 | Mensaje "Slug already exists" también para clave duplicada | Bajo | Documentado |
| S13 | Ciclos `parent_issue_id`/`epic_id`; cambio de `project_key` por API | Bajo | Documentado |
| S14 | Sin `helmet` ni `Cache-Control: no-store`; sin control de concurrencia optimista en PATCH | Bajo | Documentado |

**Decisión sobre 404/409 en el alta de miembros (pendiente de la entrega 5):** recomiendo **mantener el
contrato**. Para enumerar hace falta ser OWNER/ADMIN de un workspace, cada cuenta tiene un tope de 10
intentos cada 10 minutos (ya no evadible por mayúsculas) y crear cuentas nuevas exige confirmar un email
(verificado en producción). La UI ya muestra un mensaje neutro. Igualar las respuestas obligaría a cambiar
el contrato y empeoraría el flujo para el dueño, que es el único usuario real. No hizo falta pedirte la
decisión; si preferís cerrarlo del todo, el cambio es chico.

Verificado en producción (solo lectura): CORS solo para `https://jiraklone.vercel.app`; la anon key recibe
`42501` en `issue`, `profile` y `workspace`; confirmación de email activa; anónimos desactivados.

## 6. Rendimiento

- Sin N+1: las rutas usan `select` acotados y `groupBy`; listados con `take` (issues 100, comentarios 500,
  actividad 50–100, notificaciones 30).
- Corregido: el payload del log de actividad (S7).
- Medido: bundle de la web, los tres chunks más grandes pesan 68 KB, 72 KB y 47 KB gzip (React, Next y
  supabase-js); 1,1 MB sin comprimir en total. No hay imágenes. No se optimizó más: no hay un problema medible.
- Documentado sin cambiar (requiere migración y no es medible a esta escala): índice
  `activity_log (scope, createdAt)`, índice de listado de issues por fecha.
- Arranque en frío de Render (~28 s medido) es el mayor tiempo de carga real; se resuelve con plan pago o un
  monitor externo (decisión tuya).

## 7. Tests ejecutados (resultados exactos de la corrida final)

| Suite | Resultado |
|---|---|
| API (`vitest`) | 177 pasaron (antes 169: +11 nuevas, −3 de código muerto eliminado) |
| Web (`vitest`) | 35 pasaron |
| Typecheck API y web | 0 errores |
| Build (`npm run build`: db, API, web) | OK |
| Guardas E2E (`test:e2e:guard`) | 10/10 |
| E2E sin sesión + API simulada (`test:e2e`) | 12 pasaron, 3 omitidas (las autenticadas, a propósito) |
| E2E autenticado contra Supabase **local** en Docker (`test:e2e:local`) | 14 pasaron, 1 omitida (registro real) |

Nuevo: `e2e/ajustes-proyecto.spec.ts` (aviso de cambios sin guardar, archivar y restaurar, columnas, 409 al
borrar una columna con issues, 375 px sin scroll horizontal, archivar proyecto).
No ejecutado: E2E contra producción (prohibido) y contra staging (no existe). Solo Chromium.
Limpieza de datos: cada corrida local crea workspaces de prueba en el Supabase local; `npx supabase stop
--no-backup` los borra. No se tocó ningún dato fuera del stack local.

## 8. Commits locales de este cierre

1. `bd831d6` fix(api): harden auth outages, membership and archived-entity rules
2. `924d95b` feat(web): project settings, archived issues and board reliability fixes
3. `05cf440` perf(api): keep issue descriptions out of the activity log; remove dead code
4. `75f44eb` chore: archive obsolete phase 1-2 docs and remove broken scripts
5. docs: README, arquitectura, staging, go-live, capturas y este informe

`git diff --check` limpio en cada commit; ningún `.env`, reporte de Playwright ni captura versionados.

## 9–12. Estado de Git, documentación, staging y producción

- **Git:** `main` 12 commits por delante de `origin/main`, árbol limpio, sin push.
- **Documentación nueva:** `README.md`, `docs/ARQUITECTURA.md` (5 diagramas), `docs/STAGING.md`,
  `docs/GO-LIVE-CHECKLIST.md`, `docs/CAPTURAS.md`, este informe. Históricos en `docs/archivo/historico/`.
- **Staging:** no existe; todo preparado (guardas, config, pasos exactos).
- **Producción:** en línea y sana, pero desactualizada respecto de `main`.

## 13. Operaciones que requieren tu autorización

Detalle, orden y riesgos en `docs/GO-LIVE-CHECKLIST.md` (B1–B6): push, deploy de API y web, staging,
`ALTER DEFAULT PRIVILEGES`, migración de índices. Manuales: rotar la contraseña de la cuenta E2E de
producción, revisar Site URL, variables de Render y backups.

## 14. Riesgos pendientes

- Producción corre código viejo hasta que se despliegue (las correcciones de este cierre no están en línea).
- Sin staging, el primer contacto del código nuevo con Supabase real sería producción. Mitigación: los
  cambios no tocan el schema y el E2E local usa la misma migración, Auth y RLS.
- Sin monitoreo ni backups verificados.
- Tablas futuras sin REVOKE por defecto (B5).

## 15. Próxima acción concreta

Autorizar el push (B1) y el deploy de la API seguido del de la web (B2, B3), y correr la verificación
posterior del checklist. En paralelo, si querés staging, crear el proyecto Supabase siguiendo
`docs/STAGING.md`.

## Porcentajes

- **Finalización funcional del MVP: 90 %.** Todas las funciones núcleo (cuentas, workspaces y roles,
  proyectos, columnas, issues completos, Kanban accesible, resumen, notificaciones) están implementadas y
  cubiertas por 14 E2E reales contra Supabase local y 212 tests unitarios/HTTP. Falta lo que un usuario sí
  extrañaría: recuperar contraseña, renombrar workspaces y ordenar tarjetas dentro de una columna.
- **Preparación para producción: 70 %.** A favor (verificado): producción en línea, CORS, RLS, grants,
  confirmación de email y anónimos comprobados; deploy reproducible (`render.yaml`, migraciones offline,
  rollback documentado); suites verdes. En contra: lo desplegado no tiene las últimas correcciones, no hay
  staging, no hay monitoreo ni backups verificados, Site URL y variables de Render sin confirmar, y la
  contraseña de la cuenta E2E de producción sigue sin rotar.
