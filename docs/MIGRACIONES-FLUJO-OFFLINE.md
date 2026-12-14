# Flujo offline de migraciones (decisión D6-bis, opción A)

**Decisión:** todas las migraciones futuras se generan **offline**. Se compara el snapshot
versionado del schema anterior con `schema.prisma`. No se usa `prisma migrate dev` ni base
sombra, porque fallan con **P4002** por la FK `profile → auth.users`. No se agrega `auth` a
`schemas` y la FK no se reemplaza por un trigger.

**Alcance:** infraestructura local. Ningún script de esta carpeta se conecta a Supabase:
- `lib.mjs` (`assertLocalUrl`) bloquea cualquier host que no sea `127.0.0.1` o `localhost`;
- todos los scripts ejecutan el CLI con una URL local o inalcanzable e ignoran las del entorno.

## 1. Archivos

| Ruta | Qué es |
|---|---|
| `packages/db/migrations/<ts>_<nombre>/migration.sql` | Migraciones (las aplica `prisma migrate deploy`) |
| `packages/db/migrations/migration_lock.toml` | Proveedor (`postgresql`) |
| `packages/db/schema-snapshots/<ts>_<nombre>.prisma` | Copia exacta de `schema.prisma` en el momento de cada migración. Es la base del próximo diff |
| `packages/db/schema-snapshots/manifest.json` | Registro de migraciones, con su SHA-256 una vez **selladas** |
| `packages/db/scripts/migraciones/nueva-migracion.mjs` | Genera una migración offline (BORRADOR) |
| `packages/db/scripts/migraciones/revisar-migraciones.mjs` | Guardia estática, integridad y coherencia; con `--sellar`, sella |
| `packages/db/scripts/migraciones/verificar-pglite.mjs` | Verificación semántica en PGlite con el CLI real |
| `packages/db/scripts/migraciones/auditoria-fallo.mjs` | Auditoría reproducible de migraciones fallidas y de `migrate resolve` |
| `packages/db/scripts/migraciones/probar-flujo.mjs` | Prueba de punta a punta del flujo en un sandbox temporal |
| `packages/db/scripts/ensayo-pglite/ensayo.mjs` | Ensayo detallado de 0001 (etapa 5) |

Scripts npm equivalentes (en `packages/db`): `migraciones:nueva`, `migraciones:revisar`,
`migraciones:verificar`, `migraciones:probar-flujo`, `migraciones:auditoria-fallo`.
A propósito, **no existe** ningún script npm que ejecute `migrate deploy`.

## 2. Procedimiento para una migración nueva

Todos los comandos se ejecutan desde la raíz del repositorio. Ninguno necesita credenciales.

1. **Editar `packages/db/schema.prisma`.**
2. **Generar la migración.** El script ejecuta offline `prisma migrate diff --from-schema <último snapshot> --to-schema schema.prisma --script`:
   ```powershell
   node packages/db/scripts/migraciones/nueva-migracion.mjs agregar_x
   ```
   - Crea `migrations/<ts>_agregar_x/migration.sql` en estado **BORRADOR**, la copia del schema en `schema-snapshots/` y la entrada en `manifest.json`.
   - La migración queda envuelta en `BEGIN; … COMMIT;` (ver §5).
   - Por cada tabla nueva agrega una plantilla con REVOKE, RLS, GRANT y política.
   - Para una migración sin cambios de schema (solo SQL manual), usar `--solo-sql`.
   - No se puede crear otra migración mientras haya un BORRADOR.
3. **Completar la Parte 2** con los objetos que Prisma no administra (§3) y revisar la plantilla.
4. **Revisar** (estático):
   ```powershell
   node packages/db/scripts/migraciones/revisar-migraciones.mjs
   ```
   Con un BORRADOR, el resultado esperado es 1 error ("BORRADOR sin sellar"). No debe haber ningún otro.
5. **Verificar** en PGlite con el CLI real (§4):
   ```powershell
   node packages/db/scripts/migraciones/verificar-pglite.mjs
   ```
6. **Sellar.** Registra el SHA-256; desde ese momento el archivo es inmutable:
   ```powershell
   node packages/db/scripts/migraciones/revisar-migraciones.mjs --sellar <ts>_agregar_x
   ```
7. **Volver a ejecutar** `revisar-migraciones.mjs`: tiene que dar **0 errores**. Recién entonces la migración puede proponerse para un despliegue (§7), que requiere autorización explícita.

Si una migración sellada resulta incorrecta, **no se edita**: se crea otra que la corrija.

## 3. Objetos que Prisma no administra

Prisma no los genera, no los compara (`migrate diff` no los ve) y no los protege. Se conservan
con SQL manual. Los vigilan la guardia estática (§3.1) y el verificador (§4).

| Objeto | Definido en | Regla |
|---|---|---|
| FK `profile_id_auth_users_fkey`: `profile(id) → auth.users(id)` ON DELETE/UPDATE NO ACTION | 0001, Parte 2.2 | No se elimina. Es además la causa de P4002 |
| CHECK `workspace_member_role_check` (OWNER, ADMIN, MEMBER, GUEST) | 0001, 2.1 | Si cambian los valores válidos: recrearlo en la misma migración y actualizar `lib.mjs` (`CHECKS`) y la API |
| CHECK `issue_priority_check` (low, medium, high, urgent) | 0001, 2.1 | Ídem |
| `REVOKE ALL` a `anon` y `authenticated` en cada tabla | 0001, 2.3 y 2.4 | Toda tabla nueva lo necesita. Nunca `GRANT` a esos roles |
| RLS activado en cada tabla (y en `_prisma_migrations`) | 0001, 2.4 y 2.5 | Toda tabla nueva lo necesita. Nunca `DISABLE` |
| `GRANT SELECT, INSERT, UPDATE, DELETE` a `taskflow_api` | 0001, 2.6 | Toda tabla nueva lo necesita. Nunca `REVOKE` a `taskflow_api` |
| Política `taskflow_api_all` (`FOR ALL TO taskflow_api USING (true) WITH CHECK (true)`) | 0001, 2.7 | Toda tabla nueva la necesita. Nunca `DROP POLICY` ni `ALTER POLICY` |
| Rol `taskflow_api` | `scripts/operaciones/01-crear-rol-taskflow-api.sql` | Los roles nunca se gestionan en migraciones |

### 3.1 Guardia estática (`revisar-migraciones.mjs`)

| Regla | Qué marca como error |
|---|---|
| R1 | `DROP CONSTRAINT` de la FK o de los CHECK protegidos |
| R2 | `DISABLE ROW LEVEL SECURITY` |
| R3 | `DROP POLICY` o `ALTER POLICY` |
| R4 | `GRANT … TO anon/authenticated/public` y políticas para esos roles |
| R5 | `REVOKE … FROM taskflow_api` |
| R6 | `DROP TABLE` de tablas protegidas, `DROP SCHEMA` y `TRUNCATE` |
| R7 | `DROP COLUMN` o cambio de tipo de `workspace_member.role`, `issue.priority` o `profile.id`. Renombrar tablas da aviso |
| R8 | Tabla nueva a la que le falta alguno de estos: RLS, REVOKE a anon, REVOKE a authenticated, GRANT o política. Las secuencias dan aviso |
| R9 | Referencias a schemas internos de Supabase (`auth`, `storage`, `realtime`, `vault`…), salvo `REFERENCES auth.users` |
| R10 | Falta `BEGIN;` al inicio o `COMMIT;` al final; control de transacción intermedio; `CONCURRENTLY`; `VACUUM` |
| R11 | `CREATE/ALTER/DROP ROLE`. Dan aviso: `ALTER DEFAULT PRIVILEGES`, `SECURITY DEFINER` y `FORCE RLS` |

Además, la guardia revisa dos cosas más:
- **Integridad.** Toda migración debe estar en `manifest.json` y sellada. Si cambia el SHA-256 de una migración sellada o de su snapshot, es **error**, porque puede estar aplicada. Prisma, en cambio, lo ignora en silencio (ver §6, escenario D).
- **Coherencia.**
  - El SQL que Prisma genera entre snapshots consecutivos debe estar contenido en cada `migration.sql`. Así se detectan sentencias generadas que alguien borró a mano.
  - `schema.prisma` no debe tener cambios sin migración.

**Excepción explícita:** una línea `-- revisado-manual: R<n> <motivo>` en la migración convierte
los errores de esa regla en avisos, que quedan en la salida. Se usa solo con revisión humana.

**Límite:** la guardia revisa el texto con expresiones regulares, así que un SQL dinámico
(`EXECUTE format(...)`) puede evadirla. Por eso existe el verificador semántico (§4), que no
depende del texto.

## 4. Probar cada migración con PGlite y el CLI real de Prisma

```powershell
node packages/db/scripts/migraciones/verificar-pglite.mjs
```

Pasos que ejecuta el verificador:

1. **Crea la base.** PGlite 0.4.3 (PostgreSQL 17.5) en memoria, con:
   - el preludio que simula Supabase: `anon`, `authenticated`, privilegios por defecto que conceden `ALL` a esos roles y un stub de `auth.users`;
   - el script de operaciones que crea `taskflow_api`.
2. **Aplica las migraciones.** Sirve la base en `127.0.0.1` con `@electric-sql/pglite-socket` y ejecuta un **`prisma migrate deploy` real** con todas las migraciones.
3. **Comprueba la idempotencia:**
   - un **segundo deploy** (§4.1) y `migrate status`;
   - la **ruta incremental**: en otra base aplica las primeras N−1 migraciones y comprueba que el siguiente deploy aplica solo la última.
4. **Comprueba invariantes en el catálogo**, para **todas** las tablas de `public`, incluidas las nuevas:
   - la FK a `auth.users`: destino, NO ACTION/NO ACTION y validada;
   - los CHECK, con su conjunto exacto de valores;
   - RLS activado;
   - ningún privilegio de tabla ni de columna para anon/authenticated;
   - `taskflow_api` con exactamente SELECT/INSERT/UPDATE/DELETE y su política;
   - ninguna política para anon/authenticated/public;
   - vistas sin SELECT para anon/authenticated;
   - secuencias con USAGE para `taskflow_api`;
   - los atributos del rol `taskflow_api` y la ausencia de CREATE en `public`.
5. **Mide el drift** (§4.2).

`probar-flujo.mjs` demuestra que el verificador detecta un sabotaje aunque la migración se salte
la guardia: CHECK eliminado, RLS desactivado, GRANT a anon y FK eliminada.

### 4.1 Segundo `migrate deploy` sin pendientes

Sobre la misma base, el verificador exige:
- que un segundo `prisma migrate deploy` termine con exit 0 y el texto `No pending migrations to apply.`;
- que `migrate status` diga `Database schema is up to date!`;
- que `_prisma_migrations` tenga exactamente una fila por migración, en orden, terminada y no revertida.

Para comprobarlo a mano sobre una base local:

```powershell
$env:MIGRATE_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:<puerto>/postgres?sslmode=disable"
npx prisma migrate deploy   # segunda vez: "No pending migrations to apply."
npx prisma migrate status   # "Database schema is up to date!"
Remove-Item Env:MIGRATE_DATABASE_URL
```

### 4.2 Diferencias entre el schema Prisma y PostgreSQL

- **Contra una base con la FK a `auth.users`,** `migrate diff --from-config-datasource` da siempre **P4002**. Es esperado, y el verificador lo informa como dato.
- **Medición del drift.** El verificador elimina **solo** esa FK, después de haberla comprobado en el catálogo, y ejecuta `prisma migrate diff --from-config-datasource --to-schema schema.prisma --script --exit-code`.
  - El resultado debe ser `-- This is an empty migration.` con exit 0.
  - **Cualquier** otra sentencia es FALLA y se muestra. No hay más exclusiones.
- **Objetos invisibles para Prisma.** CHECK, RLS, políticas, GRANT y REVOKE no aparecen en ese diff. Su presencia la comprueba el catálogo (§4, punto 4), no el diff.
- **Comparación offline.** `revisar-migraciones.mjs` compara `schema.prisma` con el último snapshot (`--from-schema` / `--to-schema`) y así detecta cambios de schema sin migración.

Contra Supabase (en solo lectura, dentro de un despliegue autorizado) la comparación equivalente
falla con P4002. En su lugar se ejecutan:
- `migrate status`;
- las 8 consultas de verificación de `docs/sql/BORRADOR-RLS.sql` §0;
- a mano, las consultas de catálogo del verificador.

## 5. Atomicidad: por qué `BEGIN; … COMMIT;`

Lo comprobé con `auditoria-fallo.mjs` y Prisma 7.10.1:

- **Sin transacción explícita y sin bloques `DO $$…$$`, Prisma ejecuta las sentencias de a una.** Si una falla, las anteriores **quedan aplicadas** (escenario A).
- **Con `BEGIN; … COMMIT;`, la migración es todo o nada** (escenario B).
- **Con un bloque `$$` en el script,** Prisma lo envía como una sola consulta y PostgreSQL lo ejecuta en una transacción implícita (escenario F).
  - **0001 es atómica por esto:** contiene bloques `DO`.
  - Es un comportamiento interno de Prisma, no documentado. Por eso las migraciones nuevas usan `BEGIN/COMMIT`, que depende solo de la semántica de PostgreSQL.
  - 0001 queda exenta de R10 (`EXENTAS_ATOMICIDAD`). El escenario F detecta si una versión nueva de Prisma cambia ese comportamiento.
- **Costo de `BEGIN/COMMIT`:** cuando algo falla, Prisma informa un error genérico (`current transaction is aborted…`) y `_prisma_migrations.logs` queda vacío, así que **la causa real no aparece**.
  - Para conocerla, hay que ejecutar `verificar-pglite.mjs` (local) o el SQL de la migración en una base de prueba.
  - Es una razón más para verificar siempre en PGlite antes de desplegar.
- **Sentencias que no admiten transacción** (`CREATE INDEX CONCURRENTLY`, `VACUUM`): R10 las prohíbe. Si alguna vez hicieran falta, irían en una migración propia, revisada aparte.

## 6. Migraciones fallidas: cómo identificarlas y recuperarlas

Lo comprobé con `auditoria-fallo.mjs`:

| Escenario | Comportamiento observado |
|---|---|
| A. Falla sin transacción | P3018; **las sentencias previas quedan aplicadas**; queda una fila en `_prisma_migrations` con `finished_at` NULL |
| A. Repetir `deploy` | **P3009**: Prisma no aplica nada mientras haya una migración fallida |
| A. `resolve --rolled-back` y repetir sin limpiar | Falla otra vez (42P07: la tabla ya existe) y deja otra fila fallida |
| B. Falla con `BEGIN/COMMIT` | No queda nada aplicado; el error es genérico y `logs` queda vacío |
| C. `resolve --applied` | Marca la migración como aplicada **sin verificar la base**; `status` dice "up to date" aunque falten objetos |
| D. Editar una migración ya aplicada | Prisma 7 no avisa ni la vuelve a aplicar (`status` y `deploy` dan OK) |
| E. `resolve` sobre una migración terminada | `--rolled-back` da P3012 y `--applied` da P3008: ambos rechazados |

**Una migración fallida nunca se repite directamente.** Procedimiento:

1. **Identificarla.** `npx prisma migrate status` sale con exit ≠ 0, nombra la migración y sugiere `resolve`. Además, en solo lectura:
   ```sql
   SELECT migration_name, started_at, finished_at, rolled_back_at, applied_steps_count, logs
   FROM public._prisma_migrations
   WHERE finished_at IS NULL AND rolled_back_at IS NULL;
   ```
2. **Determinar qué quedó aplicado.**
   - Con `BEGIN/COMMIT` (migraciones nuevas): nada.
   - Sin transacción, o si alguien editó el archivo: inspeccionar el catálogo objeto por objeto contra el SQL de la migración. No asumir nada.
3. **Elegir una sola salida:**
   - **Revertir:**
     1. Deshacer a mano lo que haya quedado aplicado, en una transacción y con revisión.
     2. Comprobar que la base volvió al estado anterior.
     3. Ejecutar `npx prisma migrate resolve --rolled-back <migracion>`.
     4. Corregir el archivo. Como la migración fallida nunca se aplicó, se puede corregir; hay que volver a sellarla.
     5. Ejecutar `deploy`.
   - **Completar:**
     1. Aplicar a mano **todo** el SQL restante.
     2. Verificar en el catálogo que la base coincide con lo que la migración debía dejar.
     3. Recién entonces, ejecutar `npx prisma migrate resolve --applied <migracion>`. `resolve --applied` no comprueba nada (escenario C).
4. **Verificar:** `migrate status` al día, consultas de verificación y consultas de catálogo.
5. **Autorización:** cada `resolve` contra Supabase es una escritura en `_prisma_migrations` y requiere la misma autorización explícita que un despliegue.

## 7. Credenciales y despliegue remoto

| Variable | La usa | Rol | Conexión | Dónde se configura |
|---|---|---|---|---|
| `MIGRATE_DATABASE_URL` | Solo el CLI de Prisma (`prisma.config.ts`) | `postgres` de Supabase (DDL) | Supavisor en modo **sesión** (5432) | Solo en la terminal del operador, durante un despliegue autorizado. Plantilla: `packages/db/.env.example` |
| `DATABASE_URL` | Solo la API (`packages/db/src/index.ts`) | `taskflow_api` (solo DML) | La del entorno de la API | Render y `apps/api/.env`. Plantilla: `apps/api/.env.example` |

`prisma.config.ts` **rechaza** dos configuraciones (comprobado en `probar-flujo.mjs`, escenario 6):
- que las dos variables sean iguales;
- que `MIGRATE_DATABASE_URL` use el rol `taskflow_api`.

El CLI no lee `DATABASE_URL`.

**`prisma migrate deploy` contra Supabase:**
- **Requiere autorización explícita** en cada ocasión, y solo cuando:
  - la migración está sellada;
  - `revisar-migraciones.mjs` da 0 errores;
  - `verificar-pglite.mjs` da 0 fallas.
- **Nunca forma parte del arranque ni del build de la API en Render.** `start` es `node dist/index.js`. No hay que agregar `prisma migrate deploy` a `start`, `build`, `postinstall`, `prestart` ni al comando de arranque del servicio. Render no tiene `MIGRATE_DATABASE_URL`.
- **Se ejecuta desde la terminal del operador** (o desde un job de CI manual con aprobación), con `MIGRATE_DATABASE_URL` en el entorno solo durante ese comando:
  ```powershell
  npx prisma migrate status
  npx prisma migrate deploy
  npx prisma migrate status
  ```
  Después se ejecutan las verificaciones de §4.2.
- **Antes del primer despliegue:** crear `taskflow_api` con el script de operaciones (con la contraseña fuera del repo) y resolver los `[VERIFICAR]` de `docs/ENSAYO-MIGRACION-0001.md`.

## 8. Verificaciones reproducibles

| Comando | Qué prueba | Resultado al cerrar esta etapa |
|---|---|---|
| `node packages/db/scripts/migraciones/revisar-migraciones.mjs` | Guardia, sello y coherencia del repo | 0 errores, 0 avisos |
| `node packages/db/scripts/migraciones/verificar-pglite.mjs` | Cadena real de migraciones en PGlite | 24/24 |
| `node packages/db/scripts/migraciones/probar-flujo.mjs` | Flujo completo en sandbox y casos negativos | 38/38 |
| `node packages/db/scripts/migraciones/auditoria-fallo.mjs` | Fallos y `migrate resolve` | 26/26 |
| `node packages/db/scripts/ensayo-pglite/ensayo.mjs` | Ensayo detallado de 0001 | 147/147, 3 avisos |

## 9. Riesgos pendientes

1. **La atomicidad de 0001 depende de un comportamiento no documentado de Prisma:** el envío del script completo cuando contiene `$$`.
   - Lo verifiqué con Prisma 7.10.1 en PGlite, y el escenario F lo vigila.
   - No es un defecto, porque 0001 es atómica. Pero hay que volver a ejecutar `auditoria-fallo.mjs` al actualizar Prisma y **antes** de desplegar 0001.
2. **Supavisor no está ensayado.** Con `BEGIN/COMMIT`, un fallo deja la conexión en una transacción abortada que se revierte al cerrarse. En modo sesión debería comportarse igual que una conexión directa: **[VERIFICAR]**. Nunca migrar por el modo transacción (6543).
3. **La guardia es heurística.** El SQL dinámico puede evadirla. El verificador cubre el estado final, pero no reemplaza la revisión humana de cada migración.
4. **El sello no impide editar archivos: solo lo detecta.** Si alguien edita una migración y vuelve a sellarla a mano en `manifest.json`, solo la revisión de código en git lo evita, y todavía no hay commits.
5. **Dependencias no declaradas.** `@electric-sql/pglite` y `@electric-sql/pglite-socket` llegan de forma transitiva con `prisma` (`@prisma/dev`). Si Prisma las retira, los scripts de PGlite dejan de funcionar.
6. **El script raíz `db:migrate`** (en el `package.json` de la raíz) apunta a un script inexistente de `@taskflow/db` y falla con "missing script". No lo modifiqué. Conviene eliminarlo o redirigirlo a `migraciones:revisar`, para que nadie lo asocie con un despliegue.
7. **Privilegios por defecto de Supabase para tablas futuras.** Cada tabla nueva se protege en su propia migración (R8 + verificador), pero no hay `ALTER DEFAULT PRIVILEGES … REVOKE`. Es una decisión pendiente.
8. **Errores ocultos con `BEGIN/COMMIT`** (§5): en remoto, la causa de un fallo no queda registrada en `_prisma_migrations.logs`.
9. **Finales de línea.** El repo tiene `core.autocrlf=true` y no tiene `.gitattributes`.
   - El sello ya normaliza CRLF→LF (`lib.mjs`, probado en `probar-flujo.mjs`).
   - Pero Prisma guarda en `_prisma_migrations.checksum` el hash del archivo tal como lo lee: un checkout en CRLF desde el que se despliegue daría otro checksum. Prisma 7.10.1 no lo reporta (escenario D); otras versiones podrían.
   - Recomendación, pendiente de tu decisión porque es configuración del repositorio: un `.gitattributes` con `packages/db/migrations/** text eol=lf` y `packages/db/schema-snapshots/** text eol=lf`, **antes del primer commit**.
