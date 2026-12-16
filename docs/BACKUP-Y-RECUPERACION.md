# Backup y recuperación de la base de producción

**Probado el 16/12/2026:** dump de producción en solo lectura y restauración completa en un PostgreSQL local
aislado, con datos idénticos verificados por hash. Este documento no contiene credenciales ni datos.

## Qué se respalda

| Archivo | Contenido | Por qué |
|---|---|---|
| `public.dump` | Schema `public` completo: 11 tablas de la app + `_prisma_migrations`, índices, FKs, CHECK, RLS, políticas, grants y datos | Es toda la aplicación |
| `auth.dump` | Schema `auth` de Supabase (estructura y datos: usuarios, identidades, sesiones) | `profile.id` tiene FK a `auth.users`: sin las cuentas, los perfiles no se pueden restaurar y nadie podría iniciar sesión |
| `counts-prod.txt` | Filas por tabla en producción al momento del dump | Para comparar después de restaurar |
| `SHA256SUMS.txt` | Hash de los dos dumps | Detectar corrupción o cambios del archivo |

Formato: `pg_dump -Fc` (custom, comprimido), PostgreSQL 17.12, igual que producción.

**Qué no incluye:** los roles del cluster (`taskflow_api` se recrea con
`packages/db/scripts/operaciones/01-crear-rol-taskflow-api.sql` y su contraseña sale de tu gestor), la
configuración de Auth del panel (Site URL, providers) ni Storage (la app no lo usa).

## Seguridad del backup

- `auth.dump` contiene emails, **hashes de contraseñas y tokens de sesión**. Tratarlo como un secreto.
- Se guarda en `D:\Backups\jiraklone\<fecha>\`, fuera del repositorio (el script aborta si el destino está
  dentro del repo o si la carpeta ya tiene archivos). Nunca subirlo a GitHub ni a ningún servicio.
- Recomendado: cifrarlo (BitLocker en D:, o un `.7z` con AES-256 y contraseña en tu gestor) y guardar una
  copia en otro disco.

## Cómo generar un backup

Requisitos: Docker Desktop abierto y `packages/db/.env` con `MIGRATE_DATABASE_URL` (rol de migración de
producción). No hace falta instalar PostgreSQL: se usa `pg_dump` 17 de la imagen de Supabase que ya usa el
E2E local.

```powershell
bash scripts/backup/dump-produccion.sh                      # D:/Backups/jiraklone/<fecha>
bash scripts/backup/dump-produccion.sh "D:/Backups/jiraklone/2026-12-20-antes-del-deploy"
```

El script lee la URL sin imprimirla, comprueba que sea la de producción, hace los dos dumps y guarda conteos
(con `BEGIN READ ONLY`) y hashes. `pg_dump` solo lee: no hay escrituras en la base.

## Cómo probar la restauración (sin tocar producción)

Todo ocurre en un contenedor local nuevo, en el puerto 55432 de loopback, separado del Supabase del E2E.

```bash
B="D:/Backups/jiraklone/2026-12-16"         # carpeta del backup
IMG=public.ecr.aws/supabase/postgres:17.12.0.006
P=$(node -e "console.log(require('crypto').randomBytes(18).toString('hex'))")

# 1. Contenedor aislado (el backup se monta de solo lectura)
MSYS_NO_PATHCONV=1 docker run -d --name jiraklone-restore-test -p 127.0.0.1:55432:5432 \
  -e POSTGRES_PASSWORD="$P" -v "$B:/backup:ro" $IMG
docker exec jiraklone-restore-test pg_isready -U postgres -h 127.0.0.1   # repetir hasta "accepting connections"

# 2. Base vacía, rol de la API y extensiones
C="docker exec -i jiraklone-restore-test psql -U supabase_admin -h 127.0.0.1 -v ON_ERROR_STOP=1"
$C -d postgres -c "create database jiraklone_restore"
$C -d postgres < packages/db/scripts/operaciones/01-crear-rol-taskflow-api.sql
$C -d jiraklone_restore -c 'create schema if not exists extensions; create extension if not exists "uuid-ossp" schema extensions; create extension if not exists pgcrypto schema extensions;'

# 3. Restaurar: primero auth (por la FK de profile), después public sin recrear el schema
MSYS_NO_PATHCONV=1 docker exec jiraklone-restore-test pg_restore -U supabase_admin -h 127.0.0.1 -d jiraklone_restore --exit-on-error /backup/auth.dump
MSYS_NO_PATHCONV=1 docker exec jiraklone-restore-test sh -c 'pg_restore -l /backup/public.dump | grep -vE " SCHEMA - public " > /tmp/public.list && pg_restore -U supabase_admin -h 127.0.0.1 -d jiraklone_restore --exit-on-error -L /tmp/public.list /backup/public.dump'
```

Verificación: comparar los conteos con `counts-prod.txt` y revisar estructura (ver "Evidencia"). Al terminar,
el contenedor se puede apagar con `docker stop jiraklone-restore-test` (y borrarlo con
`docker rm jiraklone-restore-test` cuando ya no haga falta; no se hizo en la prueba).

## Recuperación real (si producción pierde datos)

Esto **sí** escribe en producción: requiere tu decisión explícita en el momento, y conviene hacerlo con la API
detenida (Render → Suspend) para que no entren escrituras a mitad de camino.

1. Hacer primero un dump del estado actual (aunque esté dañado) con el script, en otra carpeta.
2. Elegir el destino:
   - **Proyecto Supabase nuevo** (recomendado): crear el proyecto, el rol `taskflow_api` con su contraseña,
     restaurar `auth.dump` y `public.dump` como en la prueba (con la URL del proyecto nuevo y el rol
     `postgres`), y cambiar en Render `SUPABASE_PROJECT_REF` y `DATABASE_URL`, y en Vercel las
     `NEXT_PUBLIC_SUPABASE_*`. Ventaja: el proyecto dañado queda intacto para comparar.
   - **El mismo proyecto:** vaciar solo las tablas afectadas (`TRUNCATE ... CASCADE`, revisando antes qué
     arrastra) y cargar sus datos con `pg_restore --data-only --disable-triggers -t <tabla> public.dump`
     (`--clean` no se puede combinar con `--data-only`). Las cuentas (`auth`) no se tocan si no se perdieron.
     Ensayarlo antes en el contenedor local.
3. Correr `node packages/db/scripts/operaciones/supabase.mjs verificar` (solo lectura) contra el destino:
   tiene que dar 21/21.
4. Reanudar la API y hacer la verificación posterior de `docs/GO-LIVE-CHECKLIST.md`.

Punto de recuperación: el último backup. Hoy no hay backups automáticos verificados (ver
`docs/PREPARACION-LANZAMIENTO.md` §6), así que conviene correr el script antes de cada deploy y con
regularidad mientras haya datos que importen.

## Evidencia de la prueba del 16/12/2026

Herramientas: `pg_dump`/`pg_restore`/`psql` 17.12 de `public.ecr.aws/supabase/postgres:17.12.0.006` (imagen
ya presente). Origen: producción, rol de migración vía Supavisor en modo sesión. Destino: contenedor nuevo
`jiraklone-restore-test`, base `jiraklone_restore`.

| Comprobación | Producción | Restaurado |
|---|---|---|
| `pg_restore -l`: archivos válidos | `public.dump` 58 KB (12 TABLE DATA, 24 TABLE, 30 INDEX, 23 FK, 11 POLICY); `auth.dump` 113 KB (27 TABLE DATA) | — |
| Filas por tabla (12 de `public` + `auth.users` + `auth.identities`) | ver `counts-prod.txt` | **idénticas** (diff vacío) |
| Hash MD5 del contenido de cada tabla de `public` y de `auth.users` | `hash-prod.txt` | **idéntico** en las 13 (diff vacío) |
| Tablas / índices / FK en `public` | 12 / 42 / 23 (igual que `supabase.mjs verificar`) | 12 / 42 / 23 |
| FK sin validar | — | 0 |
| CHECK de rol y prioridad | 2 | 2 |
| RLS / políticas | 12 tablas / 11 | 12 tablas / 11 |
| `_prisma_migrations` | `20261214000000_init` | `20261214000000_init`, terminada |
| FK `profile → auth.users` | presente | presente |
| Grants de `anon`/`authenticated` en `public` | 0 | 0 (y `anon` recibe "permission denied" al leer `issue`) |
| Grants de `taskflow_api` | SELECT, INSERT, UPDATE, DELETE | iguales; `SET ROLE taskflow_api` lee los 16 issues |
| Integridad: issues sin proyecto, miembros sin perfil, perfiles sin cuenta, números de issue duplicados | — | 0 / 0 / 0 / 0; numeración consistente |

Datos al momento del backup: 10 workspaces, 10 proyectos, 30 columnas, 16 issues, 9 comentarios, 7 labels,
53 entradas de actividad, 2 cuentas.

El script del repositorio se probó además en una segunda carpeta (`2026-12-16-prueba-script`): mismos
conteos, y se negó a escribir sobre la carpeta del primer backup.

Nota: en la primera corrida, `PGOPTIONS=default_transaction_read_only` no llega a través de Supavisor (la
sesión mostró `transaction_read_only = off`); esa conexión solo ejecutó `SELECT`. El script final usa
`BEGIN READ ONLY` explícito para los conteos, que sí aplica.
