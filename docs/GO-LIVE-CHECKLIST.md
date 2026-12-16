# Checklist de lanzamiento (go-live)

**Fecha:** 16/12/2026 · **Rama:** `main` local, 13 commits por delante de `origin/main` (sin push). Preparación final: [PREPARACION-LANZAMIENTO.md](PREPARACION-LANZAMIENTO.md).

Convención: ✅ hecho y verificado (con evidencia) · 📝 solo documentado o preparado · ⬜ pendiente.
Nada de este documento se marca ✅ por estar escrito: solo por haberlo comprobado.

## Estado actual

| Área | Estado | Evidencia |
|---|---|---|
| Frontend (Vercel) | ✅ en línea, ⬜ desactualizado | `/login` → 200. Un solo deploy de producción (hace 2 días, por CLI); Git no conectado. |
| API (Render) | ✅ en línea, ⬜ muy desactualizada | `/health` → 200 tras ~28 s en frío. Corre `d66d6fd`, el primer commit del repo (único deployment registrado en GitHub). |
| CORS en producción | ✅ | Preflight desde `https://jiraklone.vercel.app` → 204 con `Access-Control-Allow-Origin`; desde otro origen → sin cabecera. |
| RLS y grants | ✅ | Con la anon key, `rest/v1/issue`, `profile` y `workspace` → 401 `42501` (permiso denegado). |
| Confirmación de email | ✅ activa | `auth/v1/settings`: `mailer_autoconfirm=false`. |
| Usuarios anónimos | ✅ desactivados | `auth/v1/settings`: `anonymous_users=false`. Además la API los rechaza desde `bd831d6`. |
| Registro abierto | ⚠ sí | `disable_signup=false`. Es lo esperado para una app pública de portfolio; ver riesgos. |
| Migraciones | ✅ 0001 aplicada (14/12) | No hay migraciones nuevas en este cierre: los cambios son solo de código. |
| Tests | ✅ | Ver "Tests" abajo. |
| Staging | ⬜ no existe | Preparado en `docs/STAGING.md`. |

## A. Lo que Claude preparó localmente

- ✅ Correcciones de seguridad y funcionales con tests (`bd831d6`, `924d95b`, `05cf440`).
- ✅ Suites en verde: API 177, web 35, guardas 10, E2E simulado 12 (+3 omitidas), E2E local 14 (+1 omitida),
  typecheck de web y API, build de web, API y db.
- ✅ La guarda de producción del E2E funciona (`npm run test:e2e:guard`, 10/10).
- 📝 README, arquitectura con diagramas, staging, este checklist, lista de capturas.
- 📝 Variables de entorno documentadas por nombre (README, `.env.example`).

## B. Requieren tu autorización

| # | Acción | Orden | Riesgo |
|---|---|---|---|
| B1 | `git push origin main` (13 commits) | 1 | Bajo: Vercel no tiene Git conectado y Render no desplegó ante pushes anteriores; confirmar Auto-Deploy = No en el panel antes. Ver PREPARACION-LANZAMIENTO.md §3. |
| B2 | Deploy manual de la API en Render (Manual Deploy → último commit) | 2 | Medio: cambia reglas de la API (archivados devuelven 409, 503 si el JWKS cae, salir del workspace). Compatible con la web actual. |
| B3 | Deploy de la web (`vercel --prod` desde `apps/web`) | 3, después de B2 | Bajo: la web nueva usa los mensajes y endpoints que ya existen en la API nueva. Desplegarla antes que la API solo deja sin traducir los textos nuevos. |
| B4 | Crear el proyecto Supabase de staging y aplicarle la migración | independiente | Ninguno sobre producción si se siguen los pasos de `docs/STAGING.md`. |
| B5 | `ALTER DEFAULT PRIVILEGES ... REVOKE ALL ON TABLES FROM anon, authenticated` en producción | antes de cualquier migración futura que cree tablas | Bajo. Evita que una tabla nueva quede abierta a PostgREST hasta que su migración haga el REVOKE. |
| B6 | Migración con índice `activity_log (scope, createdAt)` y uniques de columna y label | cuando haya datos que lo justifiquen | Requiere revisar duplicados antes; no es urgente a esta escala. |

## C. Requieren credenciales o intervención manual

- ⬜ Cambiar la contraseña de la cuenta de prueba E2E de producción (pendiente desde el sprint 3.1) y
  actualizar `e2e/.env`.
- ⬜ Confirmar en Render que `MIGRATE_DATABASE_URL` **no** está entre las variables del servicio.
- ⬜ Confirmar en Supabase producción: Site URL `https://jiraklone.vercel.app` y Redirect URLs con esa URL
  (el registro no manda `emailRedirectTo`: el link de confirmación usa la Site URL).
- ✅ Backup manual probado el 16/12: dump de `public` y `auth` restaurado en local con datos idénticos por hash ([BACKUP-Y-RECUPERACION.md](BACKUP-Y-RECUPERACION.md)). ⬜ Backups automáticos de Supabase: sin verificar en el panel. ⬜ Repetir el dump justo antes del deploy y cifrar la carpeta.
- ⬜ Tomar las capturas de `docs/CAPTURAS.md` con datos de demostración.

## D. Implican riesgo o cambios en producción

- B2 y B3 (deploys). Rollback abajo.
- B5 y B6 (SQL en la base de producción). Rollback: B5 se revierte con `ALTER DEFAULT PRIVILEGES ... GRANT`;
  B6 con una migración inversa (drop de índices).
- Cualquier limpieza de datos de prueba en producción (workspace "Prueba MVP"): **no** hacerla sin decidirlo
  antes; se conservó a propósito para las capturas.

## Variables de entorno

| Servicio | Variables | Notas |
|---|---|---|
| Render | `NODE_ENV=production`, `NODE_VERSION=22`, `SUPABASE_PROJECT_REF`, `DATABASE_URL` (taskflow_api), `CORS_ALLOWED_ORIGINS=https://jiraklone.vercel.app` | Sin `MIGRATE_DATABASE_URL`, sin `SUPABASE_LOCAL_AUTH_URL`, sin `service_role` |
| Vercel | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Las `NEXT_PUBLIC_*` quedan en el bundle: solo valores públicos |
| Operador | `MIGRATE_DATABASE_URL` | Solo en la terminal durante una migración autorizada |

## Dominios
- Web: `jiraklone.vercel.app` (sin dominio propio). API: `jiraklone-api.onrender.com`.
- Si se agrega un dominio propio: sumarlo a `CORS_ALLOWED_ORIGINS`, a Site URL y a Redirect URLs.

## Health checks y monitoreo
- ✅ Render usa `/health` como health check.
- ⬜ No hay monitoreo externo. Opción gratuita: un monitor HTTP (p. ej. UptimeRobot) sobre `/health` cada
  5 min, que además reduce los arranques en frío. Requiere crear una cuenta (tu decisión).
- Errores: los 5xx quedan en los logs de Render con `[api] error interno`; los 503 de JWKS con `[auth]`.

## Backup y recuperación
- Datos: backup manual con `scripts/backup/dump-produccion.sh` y restauración probada (ver
  `docs/BACKUP-Y-RECUPERACION.md`). Los backups automáticos del plan de Supabase siguen sin verificar.
- Código: el repo en GitHub. Configuración: `render.yaml`; las variables viven en los paneles.

## Verificación posterior al deploy

1. `GET https://jiraklone-api.onrender.com/health` → 200.
2. Login en `https://jiraklone.vercel.app` con tu cuenta personal → dashboard sin errores.
3. Abrir un tablero, mover una tarjeta con el selector y recargar: la tarjeta sigue en la columna nueva.
4. "Ajustes del proyecto" abre (solo OWNER/ADMIN) y lista las columnas.
5. Abrir un issue, escribir en la descripción y cerrar: tiene que pedir confirmación.
6. Notificaciones: la campana carga sin error.
7. Desde la consola del navegador no aparecen errores ni 401 inesperados.
No correr el E2E autenticado contra producción.

## Rollback

Detalle, identificadores de los deploys actuales y límites de cada plataforma en
[PREPARACION-LANZAMIENTO.md §7](PREPARACION-LANZAMIENTO.md#7-rollback). Resumen: Render → "Rollback to this
deploy" (plan Free: solo los 2 deploys previos); Vercel → "Instant Rollback" (Hobby: solo el deploy de
producción inmediatamente anterior). Sin cambios de schema, la base no necesita rollback.
