# Fase 3 · Sprint 1 (3.1): seguridad y estabilidad

Base: commit `2762a53` (cierre de Fase 2). Sin migraciones ni cambios de schema, RLS o infraestructura.

## Objetivo y criterios de aceptación

| Criterio | Estado |
|---|---|
| Un MEMBER no archiva, restaura ni fija `resolved_at` por `PATCH` (solo OWNER archiva/restaura; OWNER/ADMIN fijan resolución) | Hecho, con test |
| Sin oráculo de membresía: los permisos se verifican antes de validar ids | Hecho, con test |
| Al crear, un MEMBER elige la columna (status inicial) pero solo puede asignarse a sí mismo | Hecho, con test |
| Un ADMIN no archiva ni restaura proyectos por `PATCH` (equivale al `DELETE`, solo OWNER) | Hecho, con test |
| Tipos, longitudes y formatos inválidos responden 400, no 500 | Hecho, con test |
| Errores de datos de Prisma: P2000/validación → 400, P2002/P2003 → 409, P2025 → 404 | Hecho (`lib/http.ts`), con test |
| Rate limiting por usuario verificado: lecturas 300/min, escrituras 60/min, alta de miembros 10 cada 10 min | Hecho (`lib/rateLimit.ts`), con test |
| Notificaciones de workspaces que el usuario dejó no se muestran ni se generan | Hecho, con test |
| Foco del teclado: entra al diálogo, queda atrapado y vuelve al cerrar (IssueDrawer y Modal) | Hecho (`useFocusTrap`), con aserciones E2E |
| `issue_number` sin colisiones bajo concurrencia | Hecho (`FOR UPDATE` + `MAX + 1`) |

## Decisiones

- **Rate limiting sin dependencia nueva.** Contadores en memoria de ventana fija, aplicados al final de
  `authMiddleware` con el `sub` ya verificado (la IP detrás del proxy de Render puede ser compartida, y un
  token nuevo no debe reiniciar el contador). Límite conocido: un solo proceso; con varias instancias hay que
  pasar a un store compartido (Redis).
- **Alta de issues por MEMBER.** El contrato "solo OWNER/ADMIN cambian estado o asignado" se aplica a los
  cambios. Al crear, elegir la columna es parte de crear; asignar a otra persona no.
- **Slug de workspace.** Es único en toda la plataforma. El generado lleva un sufijo aleatorio
  (`equipo-agil-1a2b3c4d`): dos equipos pueden usar el mismo nombre sin chocar ni revelar que el otro existe.
- **Formato de `project_key`.** Una letra y hasta 9 letras o dígitos. Las claves existentes no se tocan.
- **Body ausente.** Express 5 deja `req.body` en `undefined` sin `Content-Type` JSON; se normaliza a `{}`.

## Hallazgos que pasan a otros sprints

| Hallazgo | Prioridad | Sprint |
|---|---|---|
| Alta de miembros directa (sin aceptación) y enumeración de emails; reincorporar a un ex miembro da 409 | Alta | 3.3 (invitaciones con token, vencimiento y aceptación) |
| Ciclos en `parent_issue_id` / `epic_id` (solo se bloquea la autorreferencia) | Baja | Backlog (la UI no usa jerarquías) |
| Respuestas 403 vs 404 inconsistentes para proyecto inexistente entre rutas de issues | Baja | Backlog |
| MEMBER/GUEST no pueden salir solos de un workspace | Baja | 3.3 |
| Nombres de status duplicados y borrar el status por defecto | Baja | Backlog |
| Fallo de red del JWKS responde 401 en vez de 503 | Baja | Backlog |
| Mensajes de error de la API en inglés que la UI muestra tal cual | Media | 3.2 (UX) |

## Verificación

- Tests de API (vitest): 166/166.
- Typecheck API y web; build API y web.
- E2E sin credenciales: 2 passed, 2 skipped (flujo autenticado y registro real).
- El flujo autenticado (incluye las aserciones nuevas de foco) lo ejecuta el usuario: `npm run test:e2e`.
