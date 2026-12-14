-- =============================================================================
-- Migración inicial 0001_init de TaskFlow / JiraKlone
--
-- Parte 1 (generada): `prisma migrate diff --from-empty --to-schema schema.prisma --script`
--   (Prisma 7.10.1). No editar a mano: regenerar si cambia schema.prisma.
-- Parte 2 (manual): objetos que Prisma no modela (CHECK, FK a auth.users, REVOKE,
--   RLS, GRANT y políticas). Decisiones: docs/DISENO-SCHEMA-ETAPA4.md y
--   docs/ENSAYO-MIGRACION-0001.md.
--
-- Requisitos previos (se comprueban abajo; si falta alguno, la migración aborta
-- sin crear nada):
--   - Roles anon y authenticated (los crea Supabase).
--   - Rol taskflow_api, sin SUPERUSER ni BYPASSRLS
--     (packages/db/scripts/operaciones/01-crear-rol-taskflow-api.sql).
--   - Tabla auth.users (Supabase Auth).
--
-- Aplicar SOLO con `prisma migrate deploy` y la conexión del dueño de las tablas.
-- Nunca `migrate dev`, `migrate reset` ni `db push` contra Supabase.
-- =============================================================================

-- Parte 0: comprobación de requisitos previos
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'Requisito previo: faltan los roles anon/authenticated de Supabase';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'taskflow_api') THEN
    RAISE EXCEPTION 'Requisito previo: falta el rol taskflow_api (scripts/operaciones/01-crear-rol-taskflow-api.sql)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'taskflow_api' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'taskflow_api no debe tener SUPERUSER ni BYPASSRLS: RLS no le aplicaría';
  END IF;
  IF to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'Requisito previo: falta la tabla auth.users (Supabase Auth)';
  END IF;
END $$;

-- =============================================================================
-- Parte 1: generada por Prisma
-- =============================================================================
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "profile" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "full_name" TEXT,
    "avatar_url" TEXT,
    "role_base" TEXT NOT NULL DEFAULT 'user',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspace" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "slug" VARCHAR(50) NOT NULL,
    "icon_url" TEXT,
    "theme_color" TEXT,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "workspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspace_member" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" VARCHAR(50) NOT NULL,
    "permissions" JSONB NOT NULL DEFAULT '{}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "invited_by" UUID,
    "joined_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workspace_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "slug" VARCHAR(50),
    "project_key" VARCHAR(10) NOT NULL,
    "description" TEXT,
    "icon_url" TEXT,
    "workflow_schema" JSONB NOT NULL DEFAULT '{}',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_status" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "display_name" TEXT,
    "color" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "is_default" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "project_status_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue" (
    "id" UUID NOT NULL,
    "issue_number" INTEGER NOT NULL,
    "parent_issue_id" UUID,
    "title" VARCHAR(500) NOT NULL,
    "description" TEXT,
    "assignee_id" UUID,
    "priority" TEXT NOT NULL DEFAULT 'medium',
    "epic_id" UUID,
    "story_point" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "resolved_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "project_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "status_id" UUID,

    CONSTRAINT "issue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_comment" (
    "id" UUID NOT NULL,
    "issue_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "is_edited" BOOLEAN NOT NULL DEFAULT false,
    "edited_at" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "issue_comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_label" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "color" TEXT,
    "description" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "issue_label_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_label_issue" (
    "issue_id" UUID NOT NULL,
    "label_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,

    CONSTRAINT "issue_label_issue_pkey" PRIMARY KEY ("issue_id","label_id")
);

-- CreateTable
CREATE TABLE "activity_log" (
    "id" UUID NOT NULL,
    "issue_id" UUID,
    "entity_type" VARCHAR(50) NOT NULL,
    "entity_id" UUID NOT NULL,
    "scope" TEXT,
    "action" VARCHAR(50) NOT NULL,
    "changed_fields" JSONB NOT NULL DEFAULT '{}',
    "old_values" JSONB NOT NULL DEFAULT '{}',
    "actor_id" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" VARCHAR(50) NOT NULL,
    "entity_type" TEXT,
    "entity_id" UUID,
    "issue_id" UUID,
    "content" TEXT NOT NULL,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "profile_email_key" ON "profile"("email");

-- CreateIndex
CREATE UNIQUE INDEX "workspace_slug_key" ON "workspace"("slug");

-- CreateIndex
CREATE INDEX "workspace_createdBy_idx" ON "workspace"("createdBy");

-- CreateIndex
CREATE INDEX "workspace_member_user_id_idx" ON "workspace_member"("user_id");

-- CreateIndex
CREATE INDEX "workspace_member_invited_by_idx" ON "workspace_member"("invited_by");

-- CreateIndex
CREATE UNIQUE INDEX "workspace_member_workspace_id_user_id_key" ON "workspace_member"("workspace_id", "user_id");

-- CreateIndex
CREATE INDEX "project_created_by_id_idx" ON "project"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_workspace_id_slug_key" ON "project"("workspace_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "project_workspace_id_project_key_key" ON "project"("workspace_id", "project_key");

-- CreateIndex
CREATE UNIQUE INDEX "project_id_workspace_id_key" ON "project"("id", "workspace_id");

-- CreateIndex
CREATE INDEX "project_status_project_id_idx" ON "project_status"("project_id");

-- CreateIndex
CREATE INDEX "issue_parent_issue_id_idx" ON "issue"("parent_issue_id");

-- CreateIndex
CREATE INDEX "issue_assignee_id_idx" ON "issue"("assignee_id");

-- CreateIndex
CREATE INDEX "issue_project_id_status_id_idx" ON "issue"("project_id", "status_id");

-- CreateIndex
CREATE INDEX "issue_status_id_idx" ON "issue"("status_id");

-- CreateIndex
CREATE INDEX "issue_created_by_id_idx" ON "issue"("created_by_id");

-- CreateIndex
CREATE INDEX "issue_epic_id_idx" ON "issue"("epic_id");

-- CreateIndex
CREATE UNIQUE INDEX "issue_project_id_issue_number_key" ON "issue"("project_id", "issue_number");

-- CreateIndex
CREATE UNIQUE INDEX "issue_id_workspace_id_key" ON "issue"("id", "workspace_id");

-- CreateIndex
CREATE INDEX "issue_comment_issue_id_createdAt_idx" ON "issue_comment"("issue_id", "createdAt");

-- CreateIndex
CREATE INDEX "issue_comment_author_id_idx" ON "issue_comment"("author_id");

-- CreateIndex
CREATE INDEX "issue_label_workspace_id_name_idx" ON "issue_label"("workspace_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "issue_label_id_workspace_id_key" ON "issue_label"("id", "workspace_id");

-- CreateIndex
CREATE INDEX "issue_label_issue_label_id_idx" ON "issue_label_issue"("label_id");

-- CreateIndex
CREATE INDEX "activity_log_entity_type_entity_id_createdAt_idx" ON "activity_log"("entity_type", "entity_id", "createdAt");

-- CreateIndex
CREATE INDEX "activity_log_action_idx" ON "activity_log"("action");

-- CreateIndex
CREATE INDEX "activity_log_actor_id_idx" ON "activity_log"("actor_id");

-- CreateIndex
CREATE INDEX "activity_log_issue_id_idx" ON "activity_log"("issue_id");

-- CreateIndex
CREATE INDEX "notification_user_id_is_read_idx" ON "notification"("user_id", "is_read");

-- CreateIndex
CREATE INDEX "notification_issue_id_idx" ON "notification"("issue_id");

-- AddForeignKey
ALTER TABLE "workspace" ADD CONSTRAINT "workspace_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "profile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_member" ADD CONSTRAINT "workspace_member_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_member" ADD CONSTRAINT "workspace_member_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_member" ADD CONSTRAINT "workspace_member_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "profile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project" ADD CONSTRAINT "project_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project" ADD CONSTRAINT "project_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "profile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_status" ADD CONSTRAINT "project_status_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue" ADD CONSTRAINT "issue_parent_issue_id_fkey" FOREIGN KEY ("parent_issue_id") REFERENCES "issue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue" ADD CONSTRAINT "issue_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "profile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue" ADD CONSTRAINT "issue_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "profile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue" ADD CONSTRAINT "issue_epic_id_fkey" FOREIGN KEY ("epic_id") REFERENCES "issue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue" ADD CONSTRAINT "issue_project_id_workspace_id_fkey" FOREIGN KEY ("project_id", "workspace_id") REFERENCES "project"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue" ADD CONSTRAINT "issue_status_id_fkey" FOREIGN KEY ("status_id") REFERENCES "project_status"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_comment" ADD CONSTRAINT "issue_comment_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_comment" ADD CONSTRAINT "issue_comment_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_label" ADD CONSTRAINT "issue_label_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_label_issue" ADD CONSTRAINT "issue_label_issue_issue_id_workspace_id_fkey" FOREIGN KEY ("issue_id", "workspace_id") REFERENCES "issue"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_label_issue" ADD CONSTRAINT "issue_label_issue_label_id_workspace_id_fkey" FOREIGN KEY ("label_id", "workspace_id") REFERENCES "issue_label"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "profile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =============================================================================
-- Parte 2: SQL manual (Prisma no modela estos objetos)
-- =============================================================================

-- 2.1 CHECK (D4). Deben coincidir con la API:
--     roles: middleware/workspace.ts ROLE_HIERARCHY; prioridad: routes/issues.ts ISSUE_PRIORITIES.
ALTER TABLE "workspace_member" ADD CONSTRAINT "workspace_member_role_check"
  CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST'));
ALTER TABLE "issue" ADD CONSTRAINT "issue_priority_check"
  CHECK ("priority" IN ('low', 'medium', 'high', 'urgent'));

-- 2.2 profile.id -> auth.users.id SIN cascada (D6). Borrar un usuario de Auth que
--     todavía tiene profile falla: obliga a pasar por el proceso de baja de cuentas.
ALTER TABLE "profile" ADD CONSTRAINT "profile_id_auth_users_fkey"
  FOREIGN KEY ("id") REFERENCES auth.users ("id")
  ON DELETE NO ACTION ON UPDATE NO ACTION;

-- 2.3 Cerrar la Data API (PostgREST). Supabase concede por defecto privilegios a
--     anon/authenticated sobre lo que se crea en public: se retiran en la MISMA
--     migración que crea las tablas.
REVOKE ALL ON TABLE
  "profile", "workspace", "workspace_member", "project", "project_status", "issue",
  "issue_comment", "issue_label", "issue_label_issue", "activity_log", "notification"
FROM anon, authenticated;

-- 2.4 Historial de Prisma: _prisma_migrations también se crea en public y recibiría
--     los mismos privilegios por defecto. Prisma la crea antes de ejecutar este
--     archivo; si no existe (ejecución fuera de Prisma) no se hace nada.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public._prisma_migrations FROM anon, authenticated';
    EXECUTE 'ALTER TABLE public._prisma_migrations ENABLE ROW LEVEL SECURITY';
  END IF;
END $$;

-- 2.5 RLS en las 11 tablas. anon y authenticated no tienen políticas: aunque alguien
--     les vuelva a conceder privilegios, RLS les sigue denegando todas las filas.
ALTER TABLE "profile"           ENABLE ROW LEVEL SECURITY;
ALTER TABLE "workspace"         ENABLE ROW LEVEL SECURITY;
ALTER TABLE "workspace_member"  ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project"           ENABLE ROW LEVEL SECURITY;
ALTER TABLE "project_status"    ENABLE ROW LEVEL SECURITY;
ALTER TABLE "issue"             ENABLE ROW LEVEL SECURITY;
ALTER TABLE "issue_comment"     ENABLE ROW LEVEL SECURITY;
ALTER TABLE "issue_label"       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "issue_label_issue" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "activity_log"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification"      ENABLE ROW LEVEL SECURITY;

-- 2.6 Rol de ejecución de Express: solo DML. Sin TRUNCATE, REFERENCES, TRIGGER ni DDL.
--     SELECT ... FOR UPDATE (routes/members.ts) requiere UPDATE, incluido aquí.
GRANT USAGE ON SCHEMA public TO taskflow_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "profile", "workspace", "workspace_member", "project", "project_status", "issue",
  "issue_comment", "issue_label", "issue_label_issue", "activity_log", "notification"
TO taskflow_api;

-- 2.7 Políticas para taskflow_api. IMPORTANTE: dan acceso a TODAS las filas.
--     RLS NO protege las consultas de Express: la autorización por workspace y rol
--     está en authMiddleware + workspaceMemberMiddleware + handlers. RLS aquí solo
--     hace explícito qué rol puede leer cada tabla (una tabla nueva sin política
--     falla de forma visible en la API en vez de quedar abierta).
CREATE POLICY "taskflow_api_all" ON "profile"           AS PERMISSIVE FOR ALL TO taskflow_api USING (true) WITH CHECK (true);
CREATE POLICY "taskflow_api_all" ON "workspace"         AS PERMISSIVE FOR ALL TO taskflow_api USING (true) WITH CHECK (true);
CREATE POLICY "taskflow_api_all" ON "workspace_member"  AS PERMISSIVE FOR ALL TO taskflow_api USING (true) WITH CHECK (true);
CREATE POLICY "taskflow_api_all" ON "project"           AS PERMISSIVE FOR ALL TO taskflow_api USING (true) WITH CHECK (true);
CREATE POLICY "taskflow_api_all" ON "project_status"    AS PERMISSIVE FOR ALL TO taskflow_api USING (true) WITH CHECK (true);
CREATE POLICY "taskflow_api_all" ON "issue"             AS PERMISSIVE FOR ALL TO taskflow_api USING (true) WITH CHECK (true);
CREATE POLICY "taskflow_api_all" ON "issue_comment"     AS PERMISSIVE FOR ALL TO taskflow_api USING (true) WITH CHECK (true);
CREATE POLICY "taskflow_api_all" ON "issue_label"       AS PERMISSIVE FOR ALL TO taskflow_api USING (true) WITH CHECK (true);
CREATE POLICY "taskflow_api_all" ON "issue_label_issue" AS PERMISSIVE FOR ALL TO taskflow_api USING (true) WITH CHECK (true);
CREATE POLICY "taskflow_api_all" ON "activity_log"      AS PERMISSIVE FOR ALL TO taskflow_api USING (true) WITH CHECK (true);
CREATE POLICY "taskflow_api_all" ON "notification"      AS PERMISSIVE FOR ALL TO taskflow_api USING (true) WITH CHECK (true);
