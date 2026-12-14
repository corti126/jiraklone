# Ensayo de la migración inicial `20261214000000_init` (etapa 5)

**Estado:** la migración se aplicó y verificó en una base PGlite **en memoria y local**. **No se
aplicó en Supabase.** No hubo ninguna conexión a Supabase en esta etapa.

| Dato | Valor |
|---|---|
| Migración | `packages/db/migrations/20261214000000_init/migration.sql` (439 líneas) |
| SHA-256 | `cedd66d6eff88a36a8bc3ead805da8f89ef59ddc75519d1338809bc6a37454ae` |
| Lock | `packages/db/migrations/migration_lock.toml` (`provider = "postgresql"`) |
| Motor del ensayo | PGlite 0.4.3 (PostgreSQL 17.5, wasm32) servido con `@electric-sql/pglite-socket` 0.1.3 |
| CLI | Prisma 7.10.1 real (`migrate deploy`, `migrate status`, `migrate diff`) contra `127.0.0.1:54329` |
| Script | `packages/db/scripts/ensayo-pglite/ensayo.mjs` |
| Resultado | **147/147 comprobaciones OK, 0 fallidas, 3 avisos** |

Reproducir (desde la raíz; el script no usa el `DATABASE_URL` del entorno, lo reemplaza por la URL local):

```powershell
node packages/db/scripts/ensayo-pglite/ensayo.mjs
```

## 1. Contenido de la migración

| Parte | Contenido | Origen |
|---|---|---|
| Cabecera | Requisitos y advertencia: aplicar solo con `prisma migrate deploy` | Manual |
| 0 | Bloque `DO` que aborta si faltan `anon`/`authenticated`/`taskflow_api`, si `taskflow_api` tiene SUPERUSER o BYPASSRLS, o si no existe `auth.users` | Manual |
| 1 | 11 `CREATE TABLE`, 30 índices (incluye únicos), 22 FKs | `prisma migrate diff --from-empty --to-schema schema.prisma --script`, sin editar |
| 2.1 | `CHECK` `workspace_member_role_check` (OWNER/ADMIN/MEMBER/GUEST) e `issue_priority_check` (low/medium/high/urgent) | `docs/sql/ANEXO-MIGRACION-0001.sql` |
| 2.2 | FK `profile.id → auth.users.id` ON DELETE NO ACTION ON UPDATE NO ACTION | Anexo (D6) |
| 2.3 | `REVOKE ALL` de las 11 tablas a `anon` y `authenticated` | Manual |
| 2.4 | Si existe `_prisma_migrations`: `REVOKE` a anon/authenticated y RLS activado | Manual |
| 2.5 | `ENABLE ROW LEVEL SECURITY` en las 11 tablas | Manual |
| 2.6 | `GRANT USAGE ON SCHEMA public` y `SELECT, INSERT, UPDATE, DELETE` en las 11 tablas a `taskflow_api` | Manual |
| 2.7 | 11 políticas `taskflow_api_all` (`FOR ALL TO taskflow_api USING (true) WITH CHECK (true)`) | Manual |

**Schemas internos de Supabase:** la migración no crea, altera ni otorga nada en `auth`, `storage`,
`realtime`, `vault` ni `extensions`. Solo **referencia** `auth.users`, en la comprobación
`to_regclass` y en la FK.

Hay un efecto colateral que conviene conocer: crear una FK hacia `auth.users` agrega triggers
internos de integridad referencial **sobre `auth.users`**. Eso tiene dos consecuencias:
- GoTrue no puede borrar un usuario que tiene `profile`. Es justamente lo decidido en D6.
- El rol que ejecuta la migración necesita privilegio `REFERENCES` sobre `auth.users`. **[VERIFICAR en Supabase]** que `postgres` lo tiene.

**Requisitos previos (fuera de la migración):** el rol `taskflow_api` se crea con
`packages/db/scripts/operaciones/01-crear-rol-taskflow-api.sql`, sin contraseña en el repo. Si no
existe, la parte 0 aborta toda la migración.

## 2. Preparación del entorno simulado

El archivo `packages/db/scripts/ensayo-pglite/preludio-supabase-simulado.sql` reproduce lo mínimo de Supabase:
- los roles `anon` y `authenticated` (NOLOGIN), con `GRANT USAGE ON SCHEMA public` a ambos;
- los privilegios por defecto de Supabase (`ALTER DEFAULT PRIVILEGES ... GRANT ALL ON TABLES TO anon, authenticated`), para demostrar que el `REVOKE` de la migración los anula;
- `auth.users (id uuid PRIMARY KEY, email text)`.

Después se ejecuta el script de operaciones que crea `taskflow_api`.

## 3. Resultados

### 3.1 CLI de Prisma, idempotencia y atomicidad

| Prueba | Resultado |
|---|---|
| `migrate deploy` (1ª vez) | ✅ "All migrations have been successfully applied." |
| `migrate status` | ✅ "Database schema is up to date!" |
| `migrate deploy` (2ª vez) | ✅ "No pending migrations to apply." No hace cambios |
| `_prisma_migrations` | ✅ una fila `20261214000000_init`, con `finished_at`, sin rollback |
| Atomicidad: copia de la migración con `SELECT 1/0` al final, en una base nueva | ✅ `deploy` falla y **no queda ninguna tabla ni política**. `_prisma_migrations` registra el intento fallido (`finished_at` NULL), lo que bloquea nuevos `deploy` hasta resolverlo con `migrate resolve` |

**Corrección (etapa 6):** acá había generalizado que "Prisma envía el archivo completo como una
sola consulta". No es así en general. `auditoria-fallo.mjs` mostró que, sin bloques `$$` ni
`BEGIN/COMMIT`, Prisma ejecuta las sentencias de a una y un fallo deja la migración a medias.
0001 es atómica **porque contiene bloques `DO $$…$$`**; en ese caso Prisma envía el script
completo y PostgreSQL lo ejecuta en una transacción implícita. Esto depende de un comportamiento
no documentado de Prisma, vigilado por el escenario F. Las migraciones nuevas usan
`BEGIN; … COMMIT;` (ver `docs/MIGRACIONES-FLUJO-OFFLINE.md` §5).
**[VERIFICAR]** que Supavisor en modo sesión (puerto 5432) se comporta igual. En modo transacción
(puerto 6543) no se debe migrar.

### 3.2 Estructura (21 comprobaciones)

- ✅ 11 tablas de la aplicación + `_prisma_migrations`. Fuera de `public` no hay nada salvo el `auth.users` del preludio.
- ✅ 23 FKs en `public`: 22 de Prisma + `profile → auth.users`.
- ✅ Las 19 relaciones originales existen. Tres de ellas son ahora compuestas: `issue → project`,
  `issue_label_issue → issue` e `issue_label_issue → issue_label`.
- ✅ Relaciones nuevas:
  - `workspace.createdBy → profile` (SET NULL);
  - `issue.epic_id → issue` (SET NULL);
  - `issue_label.workspace_id → workspace` (CASCADE);
  - `profile.id → auth.users` (NO ACTION / NO ACTION).
- ✅ `issue.status_id → project_status` usa NO ACTION.
- ✅ Índices:
  - existen los 10 índices de D3;
  - no existe el índice redundante `issue_label_issue_issue_id_idx`;
  - existen los 3 índices únicos `(id, workspace_id)` que son destino de las FKs compuestas.
- ✅ Toda FK tiene un índice que empieza por su primera columna.
- ✅ Están los CHECK de role y priority.
- ✅ Las 36 columnas id/FK son de tipo `uuid` y las 16 columnas de fecha son `timestamptz`.

### 3.3 Pruebas obligatorias de D5

| # | Prueba | Resultado |
|---|---|---|
| 1 | Issue y label del mismo workspace | ✅ permitido |
| 2a | Label de otro workspace (enlace con el `workspace_id` del issue) | ✅ rechazado: 23503 `issue_label_issue_label_id_workspace_id_fkey` |
| 2b | Issue de otro workspace (enlace con el `workspace_id` de la label) | ✅ rechazado: 23503 `issue_label_issue_issue_id_workspace_id_fkey` |
| 3 | Issue inexistente | ✅ rechazado: 23503 |
| 4 | Label inexistente | ✅ rechazado: 23503 |
| 5a | Borrar label | ✅ sus enlaces se borran (CASCADE) |
| 5b | Borrar issue | ✅ sus enlaces se borran y la label queda |
| 5c | Borrar workspace | ✅ se borran proyectos, statuses, issues, labels, enlaces y miembros; el otro workspace queda intacto |
| extra | Issue con `workspace_id` distinto al de su proyecto | ✅ rechazado: 23503 |
| extra | `UPDATE` que mueve un issue etiquetado a otro workspace | ✅ rechazado: 23503 |
| extra | Cambiar `project.workspace_id` con issues etiquetados | ✅ rechazado: la cascada ON UPDATE choca con la FK de label |

### 3.4 Otras reglas de integridad

| Prueba | Resultado |
|---|---|
| Borrar un status en uso | ✅ rechazado: 23503 (la API hoy lo convierte en 500; ver pendientes) |
| Borrar un proyecto con issues que usan sus statuses | ✅ permitido (cascada) |
| Borrar epic/padre | ✅ el hijo queda con `epic_id` y `parent_issue_id` en NULL |
| Profile sin usuario en `auth.users` | ✅ rechazado: 23503 |
| Borrar un usuario de `auth.users` que tiene profile | ✅ rechazado: 23503 (NO ACTION, D6) |
| Cambiar un `auth.users.id` referenciado | ✅ rechazado: 23503 |
| Borrar el profile creador de un workspace | ✅ el workspace queda con `createdBy` en NULL (D7) |
| Borrar un profile y luego su usuario de auth, en la misma transacción | ✅ permitido |
| Roles | ✅ OWNER/ADMIN/MEMBER/GUEST aceptados; `owner`, `SUPERADMIN` y `''` rechazados (23514) |
| Prioridades | ✅ low/medium/high/urgent aceptadas; `critical` y `HIGH` rechazadas (23514); el default es `medium` |

**Corrección a la etapa 4 (RESTRICT vs NO ACTION).**
- **Lo que dije en la etapa 4:** para justificar el cambio de `Restrict` a `NoAction` en `issue.status_id`, afirmé que `RESTRICT` podía romper el borrado en cascada de un proyecto.
- **Lo que mostró el ensayo:** no lo confirma. Recreé las FKs para forzar los dos órdenes posibles de los triggers de cascada, y el borrado del proyecto funcionó con `RESTRICT` en ambos. `NO ACTION` también funcionó en ambos.
- **Decisión:** se mantiene `NO ACTION`, que protege igual y no depende del orden. Pero el argumento original no está demostrado.
- **Dónde lo corregí:** `docs/DISENO-SCHEMA-ETAPA4.md` §4 y el comentario de `schema.prisma`.

### 3.5 Seguridad

**RLS y políticas (4 comprobaciones):**
- ✅ RLS está activado en las 11 tablas y en `_prisma_migrations`.
- ✅ `FORCE ROW LEVEL SECURITY` está desactivado, así que el dueño (`postgres`) no queda sujeto a RLS. En Supabase, `postgres` además tiene BYPASSRLS.
- ✅ Hay 11 políticas, una por tabla, solo para `taskflow_api`, permisivas y `FOR ALL`.
- ✅ No hay ninguna política para `anon`, `authenticated` ni `public`.

**`anon` y `authenticated` (18 comprobaciones cada uno):**
- ✅ No tienen ningún privilegio sobre las 12 tablas. Los privilegios por defecto estilo Supabase les daban `ALL`, y el `REVOKE` de la migración los anula.
- ✅ `SELECT` en las 11 tablas y en `_prisma_migrations` da 42501.
- ✅ `INSERT` en `workspace_member` como OWNER, `UPDATE issue` y `DELETE project` dan 42501.
- ✅ El acceso a `auth.users` da 42501.
- ✅ Defensa en profundidad: si alguien vuelve a conceder `SELECT` por error, RLS sin política devuelve 0 filas.

**`taskflow_api` (39 comprobaciones):**
- ✅ **Atributos del rol:**
  - no tiene SUPERUSER, BYPASSRLS, CREATEROLE, CREATEDB ni REPLICATION;
  - tiene LOGIN y NOINHERIT;
  - no es miembro de ningún rol;
  - `pg_has_role` confirma que no puede asumir `postgres`, `anon` ni `authenticated`.
- ✅ **Privilegios:**
  - exactamente `SELECT/INSERT/UPDATE/DELETE` en las 11 tablas;
  - sin `TRUNCATE`, `REFERENCES` ni `TRIGGER`;
  - ningún privilegio sobre `_prisma_migrations`;
  - sin `CREATE` en `public`.
- ✅ **Operaciones que hace la API**, ejecutadas con ese rol:
  - ve todas las filas (política `USING (true)`);
  - `INSERT` en las 11 tablas, `UPDATE` y `DELETE`;
  - `SELECT ... FOR UPDATE` (el bloqueo de `members.ts`);
  - el `COUNT` de OWNERs en SQL crudo de `members.ts`;
  - el upsert de profile de `auth.ts`.
- ✅ Sigue sujeto a los CHECK y a la FK compuesta D5.
- ✅ DDL denegado (todos 42501): `CREATE TABLE`, `ALTER TABLE ADD COLUMN`, `DISABLE ROW LEVEL SECURITY`, `CREATE POLICY`, `DROP POLICY`, `DROP TABLE`, `TRUNCATE` y `CREATE ROLE`.
- ✅ `GRANT SELECT ON issue TO anon` no concede nada. PostgreSQL solo emite un aviso; comprobé el efecto con `has_table_privilege`.

**Lo que este resultado NO significa:** RLS no protege las consultas de Express. Las políticas de
`taskflow_api` son `USING (true)`, así que la autorización por workspace sigue estando únicamente en
los middlewares y handlers de la API. Lo que sí hacen RLS y el REVOKE:
- cierran el acceso directo por PostgREST con la anon key;
- limitan el daño si se filtra la contraseña de `taskflow_api`: no puede hacer DDL ni desactivar RLS.

## 4. Limitaciones de PGlite (no reproduce Supabase)

1. **`session_user` siempre es `postgres`, que es superusuario.**
   - Lo verifiqué: incluso con la opción `username`, PGlite mantiene la sesión como `postgres`, y `SET SESSION AUTHORIZATION` no se puede revertir.
   - Por eso las pruebas usan `SET ROLE`, que cambia `current_user`. PostgreSQL evalúa los privilegios, RLS y la propiedad contra `current_user`, así que las pruebas son válidas.
   - Lo que no se pudo ensayar es que `taskflow_api` intente volver a `postgres`. En su lugar, se comprobó en el catálogo con `pg_has_role`.
2. **El `postgres` de PGlite es superusuario; el de Supabase no.** El de Supabase tiene BYPASSRLS y es dueño de `public`, pero no es superusuario. No se probó que pueda:
   - crear la FK hacia `auth.users` (requiere `REFERENCES` sobre esa tabla);
   - conceder privilegios a `taskflow_api`.
3. **`auth.users` es un stub de dos columnas.** El real tiene triggers, índices y políticas propias de GoTrue. No se probó cómo interactúa la FK con las operaciones reales de GoTrue: alta, borrado y anonimización de usuarios.
4. **Sin PostgREST, Supavisor ni el Dashboard.** No se probó:
   - el acceso HTTP con la anon key;
   - la conexión a través del pooler;
   - el formato de usuario `taskflow_api.<project-ref>`.
5. **Sin concurrencia real.** PGlite acepta una sola conexión y el multiplexor del socket serializa. `SELECT ... FOR UPDATE` se ejecutó, pero no se probó su efecto bajo carga concurrente.
6. **Una sola base, en memoria.** No hay `pg_hba`, contraseñas, SSL, extensiones de Supabase (`pgcrypto`, `pg_graphql`, `pg_net`...) ni event triggers de Supabase.
   - **[VERIFICAR]** que ningún event trigger de Supabase vuelva a otorgar permisos a `anon`/`authenticated` después del `REVOKE`; por ejemplo, el que concede privilegios a objetos nuevos para `pg_graphql`.
   - Por eso hay que repetir las 8 consultas de verificación después de migrar.
7. **Versión.** PGlite es PostgreSQL 17.5. **[VERIFICAR]** la versión mayor del proyecto Supabase con `select version();`.

## 5. Diferencias entre Prisma y PostgreSQL (drift)

| Comparación | Resultado |
|---|---|
| Base migrada sin la FK a `auth.users` vs `schema.prisma` (`migrate diff --from-config-datasource --to-schema --exit-code`) | ✅ "This is an empty migration.": sin diferencias |
| Base migrada completa vs `schema.prisma` | ⚠️ **Error P4002**: Prisma no introspecciona una FK hacia otro schema si ese schema no está en `schemas` del datasource |
| `migrate diff --from-migrations` (base sombra, para generar migraciones futuras) | ⚠️ **El mismo P4002**, en la base sombra |
| `schema.prisma` vs `schema.prisma` en modo offline (`--from-schema --to-schema`) | ✅ Funciona sin introspección |

Objetos que Prisma **no administra** y que por eso no aparecen en `migrate diff`:

- **Los dos `CHECK`.** Prisma 7 no los introspecciona ni los compara. No generan drift, pero Prisma tampoco los protege: una migración futura generada por Prisma no los borra ni los recrea.
- **RLS, las 11 políticas, `REVOKE` y `GRANT`.** Son invisibles para Prisma.
- **La FK `profile → auth.users`.** Esta **sí afecta a Prisma** (P4002, ver arriba).

En el ensayo usé una sola exclusión: para medir el drift del resto, retiré **solo** la FK
`profile_id_auth_users_fkey` en una copia de la base. No oculté ninguna otra diferencia.

**Decisión pendiente (D6-bis).** Con la FK a `auth.users`, `prisma migrate dev` y `migrate diff`
contra una base fallan. Opciones:

- **(a) Generar las migraciones futuras en modo offline.** Con `migrate diff --from-schema <schema anterior> --to-schema schema.prisma --script` (verifiqué que funciona), aplicándolas solo con `migrate deploy`.
  - No se usa `migrate dev`.
  - El drift se comprueba como en este ensayo.
- **(b) Agregar `auth` a `schemas` del datasource** (multi-schema de Prisma). Prisma pasaría a introspeccionar el schema `auth` de Supabase y podría intentar gestionarlo, lo que pone en riesgo los datos internos. No lo recomiendo.
- **(c) Reemplazar la FK por un trigger** que valide la existencia en `auth.users`. Prisma deja de ver la referencia entre schemas, pero se pierden la garantía declarativa y el bloqueo del borrado en GoTrue.

**Decidido (etapa 6): opción (a).** Implementación y procedimiento en
`docs/MIGRACIONES-FLUJO-OFFLINE.md`.

## 6. Avisos que no hicieron fallar el ensayo

1. **P4002 en `migrate diff` con la FK a `auth.users`** (sección 5).
2. **P4002 en la base sombra** (sección 5).
3. **Tres FKs compuestas sin un índice que cubra todas sus columnas:**
   - `issue(project_id, workspace_id)`;
   - `issue_label_issue(issue_id, workspace_id)`;
   - `issue_label_issue(label_id, workspace_id)`.

   Cada una tiene un índice que empieza por su primera columna, que es lo que pedía D3 y alcanza para los borrados en cascada. El linter de Supabase ("unindexed foreign keys") podría marcarlas igual. Agregar índices compuestos es un cambio de schema: queda como **decisión pendiente**, sin aplicar.

## 7. Riesgos pendientes antes de un despliegue remoto

1. **P4002:** hay que elegir el flujo de migraciones futuras (D6-bis).
2. **Privilegios del `postgres` de Supabase:** no están verificados ni sobre `auth.users` (`REFERENCES`) ni sobre `public`. Si falta `REFERENCES`, la parte 2.2 falla y, por la atomicidad, no se aplica nada.
3. **Event triggers y privilegios por defecto de Supabase:** podrían volver a conceder acceso a `anon`/`authenticated` sobre tablas nuevas. Hay que:
   - ejecutar las 8 consultas después de migrar;
   - decidir si se agregan `ALTER DEFAULT PRIVILEGES ... REVOKE` para tablas futuras (no incluido).
4. ~~`prisma.config.ts` usa `DATABASE_URL` también para el CLI.~~ **Resuelto (etapa 6):** el CLI usa solo `MIGRATE_DATABASE_URL` y rechaza que sea igual a `DATABASE_URL` o que use `taskflow_api`.
5. **Una migración fallida en remoto** deja en `_prisma_migrations` un registro sin terminar. El procedimiento es corregir y usar `prisma migrate resolve --rolled-back`. Solo lo ensayé localmente.
6. **La FK a `auth.users` bloquea el borrado de usuarios** desde el Dashboard o GoTrue mientras tengan profile. Es lo decidido en D6, pero el proceso de baja de cuentas todavía no existe.
7. **Dependencias del ensayo no declaradas:** `@electric-sql/pglite` y `@electric-sql/pglite-socket` llegan de forma transitiva desde `prisma` (`@prisma/dev`). Si Prisma deja de incluirlas, el script deja de funcionar. No las declaré para no instalar dependencias.

## 8. Confirmación

- No hubo conexión a Supabase ni a ningún PostgreSQL remoto. Todas las bases fueron PGlite en memoria
  en `127.0.0.1`, creadas y destruidas por el script.
- No se ejecutó `migrate deploy` contra Supabase, ni `db push`, `migrate dev` o `migrate reset`.
- No se crearon roles, permisos, políticas ni RLS remotos.
