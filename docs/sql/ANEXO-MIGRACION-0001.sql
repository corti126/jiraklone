-- =============================================================================
-- ANEXO MANUAL a la migración inicial 0001_init
-- ESTADO (etapa 5): INCORPORADO a
--   packages/db/migrations/20261214000000_init/migration.sql (parte 2.1 y 2.2)
-- y ensayado en PGlite (docs/ENSAYO-MIGRACION-0001.md). Este archivo queda como
-- registro de las decisiones; NO se ejecuta por separado. La fuente de verdad es
-- migration.sql. NO aplicado en Supabase.
--
-- Prisma no modela restricciones CHECK ni FKs hacia tablas fuera de los modelos
-- del schema (auth.users).
--
-- Decisiones: docs/DISENO-SCHEMA-ETAPA4.md (D4 y D6).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- D4. Roles de workspace
-- Valores verificados en el código (etapa 4):
--   - API: WorkspaceRole = 'OWNER' | 'ADMIN' | 'MEMBER' | 'GUEST'
--     (middleware/workspace.ts ROLE_HIERARCHY; routes/members.ts ASSIGNABLE_ROLES
--     y MODIFIABLE_ROLES; routes/workspaces.ts escribe 'OWNER' al crear).
--   - POST/PATCH de members rechazan cualquier otro valor antes de escribir.
-- -----------------------------------------------------------------------------
ALTER TABLE "workspace_member" ADD CONSTRAINT "workspace_member_role_check"
  CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST'));

-- -----------------------------------------------------------------------------
-- D4. Prioridad de issues
-- Contrato: ESQUEMA_DATABASE.md (CHECK original) y comentario de schema.prisma.
-- La API valida el mismo conjunto (routes/issues.ts, ISSUE_PRIORITIES) en POST y
-- PATCH; ausente o vacía en POST => 'medium' (default de la columna).
-- Si se cambia el contrato, hay que cambiar ambos lugares a la vez.
-- -----------------------------------------------------------------------------
ALTER TABLE "issue" ADD CONSTRAINT "issue_priority_check"
  CHECK ("priority" IN ('low', 'medium', 'high', 'urgent'));

-- -----------------------------------------------------------------------------
-- D6. profile.id -> auth.users.id, SIN cascada
-- NO ACTION: borrar un usuario de Supabase Auth que todavía tiene profile FALLA.
-- Es intencional: obliga a pasar por el proceso de baja de cuentas (transferir
-- ownership, desactivar membresías, borrar o anonimizar el profile) antes de
-- borrar el usuario de Auth. Ver la estrategia en docs/DISENO-SCHEMA-ETAPA4.md.
-- NO ACTION (y no RESTRICT) permite que ese proceso borre profile y usuario en
-- la misma transacción sin depender del orden de las sentencias.
--
-- Requisitos y riesgos [VERIFICAR en el ensayo de la etapa 2]:
--   - Solo existe en Supabase: en la shadow database o en un PostgreSQL local
--     hace falta un stub de auth.users (prisma.config.ts -> migrations.initShadowDb).
--   - Prisma no conoce esta FK: revisar cada migración futura generada con
--     `migrate diff` por si propone eliminarla (DROP CONSTRAINT).
--   - Ambas columnas son uuid desde D1.
-- -----------------------------------------------------------------------------
ALTER TABLE "profile" ADD CONSTRAINT "profile_id_auth_users_fkey"
  FOREIGN KEY ("id") REFERENCES auth.users ("id")
  ON DELETE NO ACTION ON UPDATE NO ACTION;
