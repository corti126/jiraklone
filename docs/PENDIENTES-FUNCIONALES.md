# Pendientes funcionales detectados (no corregidos)

Registro separado de la etapa 5 (migración inicial). **Ninguno de estos puntos se corrigió**: son
refactors funcionales o decisiones de producto que quedan fuera del alcance de la migración.
Cada uno indica si cambia un contrato y quién decide.

| # | Pendiente | Evidencia | ¿Cambia contrato? | Decide |
|---|---|---|---|---|
| 1 | ~~`WorkspaceContext` tipa los roles en minúsculas~~ **Resuelto:** el archivo no tenía uso y se borró (Fase 3, entrega 5) | — | — | — |
| 2 | ~~`return res.status(201)` duplicado~~ **Resuelto:** ya no existe (verificado en el cierre del MVP) | — | — | — |
| 3 | ~~Documentos con schemas inexistentes~~ **Resuelto:** movidos a `docs/archivo/historico/` (cierre del MVP) | — | — | — |
| 4 | ~~Borrar un status en uso responde 500~~ **Resuelto:** 409 por conteo previo y, ante una carrera, P2003 → 409 vía `lib/http.ts` (Fase 3, sprint 1) | `apps/api/src/routes/statuses.ts` | — | — |
| 5 | Baja de cuentas: la FK `profile → auth.users` (NO ACTION) bloquea borrar usuarios con profile; falta el proceso (anonimizar o borrar profile) y el endpoint de transferencia de ownership | `docs/DISENO-SCHEMA-ETAPA4.md` §5 | Sí (endpoint nuevo) | Vos |
| 6 | Comentarios huérfanos: `issue_comment.author_id` es CASCADE; borrar un profile borra sus comentarios | `schema.prisma` (IssueComment.author) | Sí (schema: SET NULL o anonimizar) | Vos |
| 7 | ~~`permissionMiddleware` muerto~~ **Resuelto:** eliminado con sus tests (`05cf440`) | — | — | — |
| 8 | ~~`prisma.config.ts` usa `DATABASE_URL` para el CLI~~ **Resuelto (etapa 6):** `MIGRATE_DATABASE_URL` separada | `packages/db/prisma.config.ts` | — | — |
| 9 | Privilegios por defecto para tablas futuras (`ALTER DEFAULT PRIVILEGES ... REVOKE` a anon/authenticated) no incluidos | `docs/ENSAYO-MIGRACION-0001.md` §7 | No | Vos |
| 10 | ~~Flujo de migraciones futuras (P4002)~~ **Resuelto (etapa 6):** flujo offline | `docs/MIGRACIONES-FLUJO-OFFLINE.md` | — | — |
| 12 | ~~Script raíz `db:migrate` roto~~ **Resuelto:** reemplazado por `db:migraciones:revisar` (`05cf440`) | — | — | — |
| 11 | Índices compuestos para las 3 FKs compuestas (aviso del linter de Supabase) | `docs/ENSAYO-MIGRACION-0001.md` §6 | Sí (schema) | Vos |

Copias recuperables de los schemas eliminados en la etapa 4: `docs/archivo/schemas-eliminados-etapa4/`
(extensión `.txt`, no se cargan como schemas activos).
| 13 | Índice `activity_log (scope, createdAt)` y uniques de columna `(project_id, name)` y label `(workspace_id, lower(name))` | Revisión de base del cierre del MVP | Sí (migración) | Vos; ver `docs/GO-LIVE-CHECKLIST.md` B6 |
| 14 | Cambiar `project_key` por API deja claves viejas en actividad y notificaciones | `routes/projects.ts` (PATCH) | No | La UI ya no ofrece cambiarla; la API lo sigue permitiendo |
| 15 | `parent_issue_id`/`epic_id` admiten ciclos A→B→A | `routes/issues.ts` | No | Sin impacto: la UI no recorre jerarquías |
