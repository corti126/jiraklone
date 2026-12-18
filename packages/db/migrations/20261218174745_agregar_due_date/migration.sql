-- =============================================================================
-- Migración 20261218174745_agregar_due_date
-- Generada OFFLINE por packages/db/scripts/migraciones/nueva-migracion.mjs
--   base:    schema-snapshots/20261214000000_init.prisma
--   destino: schema-snapshots/20261218174745_agregar_due_date.prisma (copia de schema.prisma)
--
-- ESTADO: BORRADOR. Antes de sellar:
--   1. Completar la Parte 2 (objetos que Prisma no administra).
--   2. node packages/db/scripts/migraciones/revisar-migraciones.mjs
--   3. node packages/db/scripts/migraciones/verificar-pglite.mjs
--   4. node packages/db/scripts/migraciones/revisar-migraciones.mjs --sellar 20261218174745_agregar_due_date
-- Una vez sellada (y sobre todo una vez aplicada) NO se edita: se crea otra migración.
-- Procedimiento: docs/MIGRACIONES-FLUJO-OFFLINE.md
-- =============================================================================

-- Atomicidad: Prisma 7 no envuelve la migración en una transacción. BEGIN/COMMIT
-- explícitos garantizan "todo o nada" (regla R10). No agregar otro BEGIN/COMMIT.
BEGIN;

-- =============================================================================
-- Parte 1: generada por Prisma (prisma migrate diff --from-schema --to-schema)
-- =============================================================================
-- AlterTable
ALTER TABLE "issue" ADD COLUMN     "due_date" DATE;

-- =============================================================================
-- Parte 2: SQL manual (objetos que Prisma no administra)
--   - Tablas nuevas: REVOKE a anon/authenticated, RLS, GRANT y política para taskflow_api.
--   - Columnas role/priority: si cambian los valores válidos, recrear el CHECK
--     (workspace_member_role_check / issue_priority_check) en esta misma migración.
--   - Nunca: borrar profile_id_auth_users_fkey, DISABLE RLS, DROP POLICY, GRANT a
--     anon/authenticated, REVOKE a taskflow_api, CONCURRENTLY, VACUUM.
-- =============================================================================
-- (sin tablas nuevas)

COMMIT;
