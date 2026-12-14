# Pendientes funcionales detectados (no corregidos)

Registro separado de la etapa 5 (migración inicial). **Ninguno de estos puntos se corrigió**: son
refactors funcionales o decisiones de producto que quedan fuera del alcance de la migración.
Cada uno indica si cambia un contrato y quién decide.

| # | Pendiente | Evidencia | ¿Cambia contrato? | Decide |
|---|---|---|---|---|
| 1 | `WorkspaceContext` tipa los roles en minúsculas, pero la API (y el CHECK de la base) usa mayúsculas | `apps/web/hooks/WorkspaceContext.tsx:20` (`'owner' \| 'admin' \| 'member' \| 'guest'`) | No (corrige el frontend al contrato real) | Corrección directa |
| 2 | `return res.status(201)` duplicado: el segundo es código muerto | `apps/api/src/routes/issues.ts:277` y `:282` | No | Corrección directa |
| 3 | `docs/sistema/schema-changes.md` y `ANALISIS_SCHEMA_COMPARATIVO.md` describen schemas que ya no existen | Ambos archivos; el schema canónico es `packages/db/schema.prisma` | No | Archivar en `docs/archivo/` |
| 4 | Borrar un status en uso responde 500: la base rechaza con 23503 (P2003) y el handler no lo distingue | `apps/api/src/routes/statuses.ts:399` (delete) y `:406` (catch genérico); ensayo §3.4 | Sí: 500 → 409 propuesto | Vos |
| 5 | Baja de cuentas: la FK `profile → auth.users` (NO ACTION) bloquea borrar usuarios con profile; falta el proceso (anonimizar o borrar profile) y el endpoint de transferencia de ownership | `docs/DISENO-SCHEMA-ETAPA4.md` §5 | Sí (endpoint nuevo) | Vos |
| 6 | Comentarios huérfanos: `issue_comment.author_id` es CASCADE; borrar un profile borra sus comentarios | `schema.prisma` (IssueComment.author) | Sí (schema: SET NULL o anonimizar) | Vos |
| 7 | `permissionMiddleware` es código muerto y usa roles en minúsculas | `apps/api/src/middleware/auth.ts:193` | No | Eliminar (propuesta en `docs/PROPUESTA-MIDDLEWARES-Y-MEMBERS.md`) |
| 8 | ~~`prisma.config.ts` usa `DATABASE_URL` para el CLI~~ **Resuelto (etapa 6):** `MIGRATE_DATABASE_URL` separada | `packages/db/prisma.config.ts` | — | — |
| 9 | Privilegios por defecto para tablas futuras (`ALTER DEFAULT PRIVILEGES ... REVOKE` a anon/authenticated) no incluidos | `docs/ENSAYO-MIGRACION-0001.md` §7 | No | Vos |
| 10 | ~~Flujo de migraciones futuras (P4002)~~ **Resuelto (etapa 6):** flujo offline | `docs/MIGRACIONES-FLUJO-OFFLINE.md` | — | — |
| 12 | Script raíz `db:migrate` apunta a un script inexistente de `@taskflow/db` | `package.json` (raíz) | No | Eliminar o redirigir a `migraciones:revisar` |
| 11 | Índices compuestos para las 3 FKs compuestas (aviso del linter de Supabase) | `docs/ENSAYO-MIGRACION-0001.md` §6 | Sí (schema) | Vos |

Copias recuperables de los schemas eliminados en la etapa 4: `docs/archivo/schemas-eliminados-etapa4/`
(extensión `.txt`, no se cargan como schemas activos).
