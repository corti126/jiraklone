# Preparación previa al lanzamiento

**Fecha:** 16/12/2026 · Sin push, deploy, migraciones ni cambios en servicios externos. Todas las
comprobaciones remotas de este documento fueron de **solo lectura**.

## 1. Los 12 commits pendientes

`git log origin/main..HEAD` (`origin/main` = `7684915`, recién traído con `git fetch`):

| Commit | Contenido | Origen |
|---|---|---|
| `dc94ab2` | Guarda de producción y E2E de staging | entrega 2 |
| `9a12e7b` | Kanban: foco estable, mover sin arrastrar, errores por campo | entrega 3 |
| `b60aab3` | Informe sprint 3.2 | entrega 3 |
| `ab792e3` | Borrado de componentes y paquete `ui` sin uso | entrega 5 |
| `a35257b` | Contraste WCAG | entrega 5 |
| `7240c0b` | Formularios de miembros y labels | entrega 5 |
| `64efea6` | Informe entrega 5 | entrega 5 |
| `bd831d6` | fix(api): JWKS 503, miembros, archivados | **cierre del MVP** |
| `924d95b` | feat(web): ajustes del proyecto, archivados, fixes del tablero | **cierre del MVP** |
| `05cf440` | perf(api): log de actividad, código muerto | **cierre del MVP** |
| `75f44eb` | chore: archivar documentos viejos, scripts rotos | **cierre del MVP** |
| `e52a1c6` | docs: README, arquitectura, staging, go-live | **cierre del MVP** |

Revisión del diff completo (78 archivos, +2529 / −1339):
- **Archivos sensibles:** ninguno. No hay `.env` (solo `.example`), ni claves, ni `signing_keys.json`, ni
  `.vercel/`, ni reportes, capturas o resultados de Playwright.
- **Contenido:** búsqueda de JWT, `postgres://usuario:contraseña@`, `sb_secret_`, `service_role` y claves
  privadas. Solo aparecen valores ficticios de tests (`u:p@127.0.0.1`, `pw@h`) y marcadores en documentos
  históricos (`PASSWORD`, `YOUR_PASSWORD`).
- **Inesperados:** ninguno. Los únicos cambios fuera de `apps/`, `e2e/` y `docs/` son `package.json` (scripts),
  `package-lock.json` (solo se quitan las 2 entradas de `@taskflow/ui`) y las configs de Playwright.
- No cambian `packages/db/`, `render.yaml` ni `supabase/`.

## 2. Compatibilidad con la base de datos actual

**No hay migraciones nuevas ni cambios de schema.** `packages/db/migrations` solo tiene `20261214000000_init`,
y `schema.prisma`, `migrations/` y `render.yaml` no cambian ni desde lo desplegado (`d66d6fd`) ni en los
12 commits.

Verificación de producción en solo lectura (`supabase.mjs verificar` y `leer`, ambos con `BEGIN READ ONLY`):
- `_prisma_migrations`: solo `20261214000000_init`, terminada y vigente.
- 11 tablas, 42 índices, 23 FK; CHECK de rol y prioridad; FK `profile → auth.users`.
- RLS en todas las tablas; `anon`/`authenticated` sin acceso; `taskflow_api` solo DML, sin
  `BYPASSRLS`/`SUPERUSER`/`CREATEROLE`, sin `CREATE` en `public`. **21/21 OK.**

Lo que el código nuevo usa de la base, comprobado contra la migración aplicada:

| Cambio | Columna o restricción | En producción |
|---|---|---|
| Borrar status deja sin status a los archivados | `issue.status_id` nullable, FK NO ACTION | sí |
| Reactivar miembro | `workspace_member.invited_by`, `joined_at`, unique `(workspace_id, user_id)` | sí |
| Restaurar/archivar proyecto | `project.archived_at` nullable | sí |
| Variables de entorno de la API | `NODE_ENV`, `PORT`, `CORS_ALLOWED_ORIGINS`, `SUPABASE_PROJECT_REF`, `DATABASE_URL` | iguales a las de hoy |

Además, el test "todas las consultas que emiten los handlers son válidas para el Prisma Client generado"
pasa con el schema de esa migración. **Conclusión: el código nuevo es compatible con la base actual sin
intervención en Supabase.**

Hallazgo nuevo de la lectura: los *default privileges* del rol `postgres` en `public` dan a `anon` y
`authenticated` `TRUNCATE`, `REFERENCES`, `TRIGGER` y `MAINTAIN` (`Dxtm`) sobre **tablas futuras**, y los de
`supabase_admin` dan todo. No afecta a las tablas actuales (verificadas sin acceso), pero una tabla nueva
quedaría con esos permisos hasta que su migración haga el `REVOKE`. Confirma la necesidad de B5 del checklist
antes de cualquier migración futura que cree tablas.

## 3. Disparadores automáticos de deploy

| Servicio | Configuración | Evidencia | ¿Un push a `main` despliega? |
|---|---|---|---|
| Vercel | Proyecto `jiraklone`, **Git: Not connected**, Root Directory `.` (relativo a `apps/web`), Node 26.x | `vercel project inspect` | **No.** Solo despliega `vercel --prod` desde `apps/web`. |
| Render | Servicio conectado a GitHub (registra deployments en el repo); `render.yaml` con `autoDeploy: false` | Único deployment en GitHub: `d66d6fd` el 14/12 23:35 UTC. Después hubo pushes (`fc83eec` el 15/12 00:04 UTC y los commits hasta `7684915`) sin ningún deploy nuevo | **No**, con evidencia indirecta. No pude ver el panel de Render: confirmalo en Settings → Build & Deploy → Auto-Deploy = "No" antes del push |
| GitHub Actions | Sin workflows | `actions/workflows` → 0 | No |
| Webhooks del repo | Ninguno visible | `repos/.../hooks` → vacío | No |

Riesgo residual: si alguien cambiara Auto-Deploy en el panel de Render, el próximo push desplegaría la API.
Y con un Blueprint, un "Manual Sync" aplica `render.yaml` (que lo deja en `false`).

Estado real de producción descubierto al revisar:
- **API:** corre `d66d6fd`, el **primer commit del repo**. No tiene la Fase 2, el sprint 3.1 (permisos,
  validación, rate limiting) ni nada posterior. Comprobado también por comportamiento: `POST .../MEMBERS`
  sin token → 401 (el middleware viejo).
- **Web:** un único deploy de producción, de hace 2 días (`jiraklone-h8sx451cf-...vercel.app`), hecho con la
  CLI desde la copia local de ese momento. No se puede saber el commit exacto.

## 4. Build reproducible

Clon limpio de `HEAD` en una carpeta temporal, con los mismos comandos que Render: `npm ci --include=dev` y
`npm run build -w @taskflow/api`, más el build de la web con variables ficticias.

Resultado: `npm ci` sin errores (el lockfile es consistente tras quitar `@taskflow/ui`), build de la API OK con
`apps/api/dist/index.js` generado (lo que ejecuta `start`), build de la web OK. El npm local (11) avisa que
bloquea el `preinstall` de `prisma`; no afectó el build, y Render usa el npm de Node 22.

## 5. Staging: recursos y procedimiento

### Recursos necesarios

| Recurso | Para qué | Costo | Lo crea |
|---|---|---|---|
| Proyecto Supabase `jiraklone-staging` (Free) | Auth, Postgres, RLS reales y separados | 0 (el plan Free permite 2 proyectos activos por organización; hoy usás 1) | vos |
| Contraseña de `postgres` de staging y de `taskflow_api` de staging | Migrar y conectar la API | — | vos, en tu gestor de contraseñas |
| Email de prueba que recibas | Cuenta E2E de staging | 0 | vos |
| Docker Desktop | Ya instalado (solo para el E2E local) | 0 | — |
| Opcional: segundo servicio Render + entorno Preview de Vercel | Probar también los builds desplegados | 0 en planes gratuitos | vos |

### Procedimiento reproducible (staging con web y API locales)

Los pasos con ⚠ tocan servicios externos y los hacés vos. Los demás son locales.

1. ⚠ Crear `jiraklone-staging` en Supabase (misma región que producción, `us-east-2`). Anotar el ref.
2. ⚠ Auth: Site URL y Redirect URLs `http://localhost:3000`; Confirm email activado; anónimos desactivados.
3. ⚠ SQL Editor de staging: ejecutar `packages/db/scripts/operaciones/01-crear-rol-taskflow-api.sql`, y
   definir la contraseña de `taskflow_api` sin guardarla en archivos.
4. ⚠ SQL Editor de staging, **antes** de migrar (cierra el hallazgo de la sección 2 desde el inicio):
   ```sql
   ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
   ```
5. ⚠ Migración, desde una terminal nueva, con la URL solo en memoria:
   ```powershell
   $env:MIGRATE_DATABASE_URL = Read-Host "URL postgres de STAGING (pooler, sesión, 5432)"
   if ($env:MIGRATE_DATABASE_URL -match 'sppvxfdocxfyqznbvhss') { throw 'Es PRODUCCIÓN: abortado' }
   cd packages\db
   npx prisma migrate status
   npx prisma migrate deploy
   npx prisma migrate status
   cd ..\..
   Remove-Item Env:MIGRATE_DATABASE_URL
   ```
6. ⚠ Crear la cuenta de prueba en Auth → Users con "Auto Confirm User".
7. Local: `copy e2e\.env.staging.example e2e\.env.staging.local` y completarlo (ref, `DATABASE_URL` con
   `taskflow_api` de staging, URL y anon key de staging, `E2E_EMAIL`, `E2E_PASSWORD`).
8. Local: `npm run test:e2e:guard` (10/10) y después `npm run test:e2e:staging`. La config aborta si algo
   apunta a producción.
9. Verificaciones manuales contra staging:
   - Con la anon key de staging, `GET https://<ref>.supabase.co/rest/v1/issue?select=id` → 401 `42501`.
   - `npm run dev` con los `.env` de staging cargados en el shell y una cuenta nueva: registrarse, recibir el
     email y confirmar que el link lleva a `http://localhost:3000`.
   - Login, crear workspace, recargar (sesión persiste), cerrar sesión.
10. Limpieza: borrar desde el SQL Editor de staging los workspaces "E2E …" y "Ajustes E2E …" de la cuenta de
    prueba, o eliminar el proyecto de staging entero. Nunca en producción.

El script `supabase.mjs` **no** se usa con staging: lee siempre `packages/db/.env` y `apps/api/.env`, que
apuntan a producción.

## 6. Backups y monitoreo: configurado vs probado

| Ítem | Configurado | Probado | Nota |
|---|---|---|---|
| Health check de Render (`/health`) | sí (`render.yaml`) | sí: 200 hoy | Solo dice que el proceso responde; no prueba la base |
| Monitoreo externo / alertas | **no** | no | Sin aviso si la API cae |
| Logs de errores | sí (logs de Render, `[api] error interno`, `[auth]`) | no revisados | Retención según el plan gratuito |
| Backups de Supabase | **desconocido** | **no** | La documentación oficial de Supabase se contradice sobre los backups diarios del plan Free, y recomienda que los proyectos Free exporten sus datos con `supabase db dump` y guarden copias fuera de la plataforma. No pude ver el panel |
| Backup propio (`pg_dump`) | sí: `scripts/backup/dump-produccion.sh` | **sí, 16/12** | Restauración local con datos idénticos por hash: `docs/BACKUP-Y-RECUPERACION.md` |
| Restauración | documentada | **sí, en local** | La recuperación real en producción no se ensayó (requiere decisión) |

Recomendado antes del lanzamiento (tus pasos):
1. Mirar Database → Backups en el panel de producción y anotar qué hay.
2. Hacer un dump manual con tu credencial de `postgres` (solo lectura sobre los datos):
   `npx supabase db dump --db-url "<URL de postgres>" -f backup-schema.sql` y con `--data-only` para los
   datos. Guardarlo fuera del repo.
3. Probar la restauración de ese dump en el Supabase **local** (`npx supabase db reset` y luego `psql`), no en
   producción.

## 7. Rollback

**Antes de desplegar**, anotar lo que hoy está en producción:
- API: deploy `dep-dcg7qdo473hc739a1ov0` (commit `d66d6fd`).
- Web: `https://jiraklone-h8sx451cf-santitati1204-gmailcoms-projects.vercel.app`.

| Servicio | Cómo | Límite |
|---|---|---|
| API (Render) | Panel → Events/Deploys → el deploy anterior → "Rollback to this deploy". Reusa el artefacto anterior | En plan Free, Render guarda solo los 2 deploys previos más recientes para rollback instantáneo; si no está, "Manual Deploy" del commit `d66d6fd`. Hacer rollback desde el panel desactiva el auto-deploy (ya está desactivado) |
| Web (Vercel) | Panel → Deployments → deploy anterior → "Instant Rollback", o `vercel rollback <url>` desde `apps/web` | En Hobby solo se puede volver al deploy de producción inmediatamente anterior: el de la tabla de arriba |
| Base | No hace falta: no hay cambios de schema | Un rollback de código no deshace datos escritos por el código nuevo (p. ej. un miembro que salió del workspace o un status borrado) |

Orden: si falla solo la web, rollback de la web. Si falla la API, rollback de la API y después de la web (la
web nueva espera los mensajes de la API nueva, pero funciona con la vieja salvo textos nuevos).

Compatibilidad cruzada durante el lanzamiento:
- Web vieja + API nueva (entre el paso 2 y 3): la web vieja no usa los endpoints de ajustes; lo nuevo es más
  estricto (archivados → 409, JWKS → 503) y la web vieja muestra esos casos como error genérico. Ventana corta,
  aceptable.
- Web nueva + API vieja (`d66d6fd`): **evitarlo.** La API vieja no tiene muchas validaciones, ni el resumen
  del workspace del sprint 2. Por eso la API va primero.

## 8. Procedimiento de lanzamiento (cuando lo autorices)

1. Confirmar en Render: Auto-Deploy = No; variables sin `MIGRATE_DATABASE_URL`. Confirmar en Supabase:
   Site URL `https://jiraklone.vercel.app`.
2. Backup manual (sección 6) y anotar los identificadores de rollback (sección 7).
3. `git push origin main`. Verificar en Render y en Vercel que **no** arrancó ningún deploy.
4. Render → Manual Deploy → "Deploy latest commit". Esperar "Live". Verificar `GET /health` → 200 y
   `POST /api/workspaces/<uuid>/MEMBERS` sin token → 401.
5. Desde `apps/web`: `vercel --prod`. Verificar el deploy nuevo en `vercel ls`.
6. Verificación funcional de `docs/GO-LIVE-CHECKLIST.md` con tu cuenta (sin E2E automático).
7. Si algo falla, rollback de la sección 7.

## 9. Riesgos pendientes

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Salto grande en la API: de `d66d6fd` a `HEAD` (Fase 2, sprints 3.1 a 3.3 y este cierre) | Comportamiento nuevo en producción probado solo en local | Sin cambios de schema; E2E local completo; rollback disponible |
| Sin staging | Primer contacto con Supabase real del código nuevo es producción | Staging opcional (sección 5) antes del deploy |
| Backups sin verificar | Pérdida de datos irreversible ante un error | Dump manual y prueba de restauración local antes del deploy |
| Auto-Deploy de Render no visto en el panel | Un push podría desplegar | Confirmar en el panel antes del push |
| Default privileges abiertos para tablas futuras | Tabla nueva con permisos a `anon` | B5 antes de la próxima migración que cree tablas |
| Rollback de Vercel solo un nivel atrás (Hobby) | Si se hacen dos deploys seguidos, no se vuelve al original con un clic | Desplegar la web una sola vez; o redeploy del commit anterior |
| Arranque en frío de Render (~28 s) | Primera carga lenta | Aceptado o monitor externo |
| Contraseña de la cuenta E2E de producción sin rotar | Exposición de una cuenta de prueba | Rotarla (manual) |

Fuentes de las limitaciones de plataforma: [Supabase · Database Backups](https://supabase.com/docs/guides/platform/backups),
[Render · Rollbacks](https://render.com/docs/rollbacks), [Render · How to rollback a broken deployment](https://render.com/articles/how-to-rollback-a-broken-deployment-quickly),
[Vercel · Instant Rollback](https://vercel.com/docs/instant-rollback).
