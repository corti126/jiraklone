-- =============================================================================
-- TaskFlow / JiraKlone — BORRADOR de Row Level Security para Supabase
-- =============================================================================
--
--   ESTADO: BORRADOR PARA REVISIÓN. NO APLICAR.
--   No se ejecutó contra ninguna base. Todo el script está envuelto en
--   BEGIN ... ROLLBACK: aunque se ejecute por error, no persiste nada.
--   Cambiar ROLLBACK por COMMIT solo después de la revisión conjunta.
--
--   Marcas:
--     [VERIFICAR-n]  depende del resultado de la consulta de verificación n
--                    (sección 0). Si el resultado difiere, esa parte cambia.
--     [DECISIÓN]     requiere una decisión explícita antes de aplicar.
--
--   Supuestos tomados de packages/db/schema.prisma (no de la base real):
--     - Todas las tablas viven en el schema "public".
--     - Los ids son uuid (@db.Uuid, etapa 4), igual que auth.uid(): se comparan
--       sin conversión de tipos.
--     - Las columnas se llaman como los campos de Prisma (no hay @map de campo):
--       algunas son camelCase y van entre comillas ("createdAt", "createdBy").
--     - Roles de workspace en MAYÚSCULAS ('OWNER','ADMIN','MEMBER','GUEST'),
--       como los escribe la API (workspaces.ts:92). [VERIFICAR-6]
--
-- =============================================================================
-- 0. VERIFICACIONES PREVIAS (solo lectura; ejecutar y guardar los resultados)
-- =============================================================================
--
-- [VERIFICAR-1] ¿Existen las tablas? ¿Quién es el dueño? ¿RLS ya habilitado?
--   select c.relname, pg_get_userbyid(c.relowner) as owner,
--          c.relrowsecurity, c.relforcerowsecurity
--   from pg_class c join pg_namespace n on n.oid = c.relnamespace
--   where n.nspname = 'public' and c.relkind = 'r' order by 1;
--
-- [VERIFICAR-2] Políticas existentes (este borrador asume que NO hay ninguna).
--   select schemaname, tablename, policyname, roles, cmd, qual, with_check
--   from pg_policies where schemaname = 'public';
--
-- [VERIFICAR-3] Atributos de los roles (¿postgres tiene BYPASSRLS?).
--   select rolname, rolsuper, rolbypassrls, rolcanlogin
--   from pg_roles where rolname in ('postgres','anon','authenticated','service_role');
--
-- [VERIFICAR-4] Privilegios de anon/authenticated sobre las tablas (PostgREST).
--   select grantee, table_name, string_agg(privilege_type, ',' order by privilege_type)
--   from information_schema.role_table_grants
--   where table_schema = 'public' and grantee in ('anon','authenticated')
--   group by 1, 2 order by 2, 1;
--
-- [VERIFICAR-5] Schemas expuestos por la Data API (Dashboard → Settings → API →
--   "Exposed schemas"). Si "public" NO está expuesto, el riesgo de PostgREST
--   desaparece y la sección 1 pasa a ser defensa en profundidad.
--
-- [VERIFICAR-6] Valores reales de role en workspace_member (¿mayúsculas?).
--   select role, count(*) from public.workspace_member group by role;
--
-- [VERIFICAR-7] Tipo real de las columnas id / user_id (¿text o uuid?).
--   select table_name, column_name, data_type from information_schema.columns
--   where table_schema = 'public' and column_name in ('id','user_id','workspace_id')
--   order by 1, 2;
--
-- [VERIFICAR-8] ¿Existe _prisma_migrations en public? (solo si se usó prisma migrate)
--
-- =============================================================================

begin;

-- =============================================================================
-- 1. OPCIÓN A (recomendada): bloquear el acceso directo vía PostgREST
-- =============================================================================
-- La autorización real la hace Express. Esta sección impide que la anon key
-- (pública, incluida en el bundle del frontend) lea o escriba las tablas por
-- https://<ref>.supabase.co/rest/v1/<tabla>.
--
-- RLS habilitado SIN políticas para anon/authenticated = denegación total para
-- esos roles. Los roles con BYPASSRLS y el dueño de la tabla no se ven afectados.
-- [VERIFICAR-1] Si alguna tabla no existe todavía, quitarla de la lista.

alter table public.profile            enable row level security;
alter table public.workspace          enable row level security;
alter table public.workspace_member   enable row level security;
alter table public.project            enable row level security;
alter table public.project_status     enable row level security;
alter table public.issue              enable row level security;
alter table public.issue_comment      enable row level security;
alter table public.issue_label        enable row level security;
alter table public.issue_label_issue  enable row level security;
alter table public.activity_log       enable row level security;
alter table public.notification       enable row level security;
-- [VERIFICAR-8] Solo si existe:
-- alter table public._prisma_migrations enable row level security;

-- Segunda barrera: retirar privilegios de tabla a los roles de la Data API.
-- [VERIFICAR-4] Ajustar a los privilegios que realmente existan.
revoke all on
  public.profile, public.workspace, public.workspace_member, public.project,
  public.project_status, public.issue, public.issue_comment, public.issue_label,
  public.issue_label_issue, public.activity_log, public.notification
from anon, authenticated;

-- Evitar que tablas FUTURAS creadas por el rol de migraciones hereden grants.
-- [VERIFICAR-1] "postgres" debe ser el rol que crea las tablas (el dueño).
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;

-- =============================================================================
-- 2. ROL DEDICADO PARA LA API (mínimo privilegio)  [DECISIÓN]
-- =============================================================================
-- Hoy DATABASE_URL usa "postgres" (apps/api/.env.example). Propuesta: la API usa
-- un rol propio sin DDL; "postgres" queda solo para migraciones (URL aparte).
--
-- [VERIFICAR-3] Si no se puede otorgar BYPASSRLS (en Supabase "postgres" no es
-- superusuario), se usan políticas explícitas TO taskflow_api (abajo).
-- La contraseña NO va en este archivo: se define en el Dashboard o con
-- \password desde psql, y se guarda solo en el gestor de secretos.

-- create role taskflow_api with login noinherit;           -- [DECISIÓN] nombre
-- -- \password taskflow_api                                -- fuera del repo
-- grant usage on schema public to taskflow_api;
-- grant select, insert, update, delete on
--   public.profile, public.workspace, public.workspace_member, public.project,
--   public.project_status, public.issue, public.issue_comment, public.issue_label,
--   public.issue_label_issue, public.activity_log, public.notification
-- to taskflow_api;
--
-- -- Con RLS habilitado y sin BYPASSRLS, el rol necesita una política por tabla:
-- do $$
-- declare t text;
-- begin
--   foreach t in array array['profile','workspace','workspace_member','project',
--     'project_status','issue','issue_comment','issue_label','issue_label_issue',
--     'activity_log','notification']
--   loop
--     execute format(
--       'create policy api_full_access on public.%I as permissive for all
--          to taskflow_api using (true) with check (true)', t);
--   end loop;
-- end $$;
--
-- Conexión: con el pooler de Supabase (Supavisor) el usuario suele tener la forma
-- "taskflow_api.<project_ref>". [VERIFICAR en Dashboard → Connect]
-- members.ts usa SELECT ... FOR UPDATE: requiere privilegio UPDATE en workspace
-- (incluido arriba).

-- =============================================================================
-- 3. OPCIÓN B (NO aplicar ahora): RLS por usuario para acceso directo
-- =============================================================================
-- Solo tiene sentido si el frontend va a consultar Supabase directamente o si
-- la API propagará la identidad (set_config('request.jwt.claims', ..., true) +
-- set local role authenticated dentro de cada transacción). [DECISIÓN]
-- Queda comentada entera. Replica la matriz de permisos de Express.
--
-- Por qué funciones SECURITY DEFINER: una política sobre workspace_member que
-- consulta workspace_member produce recursión infinita (error 42P17). Las
-- funciones se ejecutan con los privilegios del dueño y evitan la recursión.
-- Van en un schema NO expuesto por la Data API.
--
-- create schema if not exists private;
--
-- create or replace function private.workspace_role_level(ws uuid)
-- returns int
-- language sql stable security definer set search_path = ''
-- as $$
--   select case wm.role
--            when 'OWNER' then 3 when 'ADMIN' then 2
--            when 'MEMBER' then 1 when 'GUEST' then 0 end
--   from public.workspace_member wm
--   join public.workspace w on w.id = wm.workspace_id
--   where wm.workspace_id = ws
--     and wm.user_id = (select auth.uid())
--     and wm.is_active and w.is_active
-- $$;
-- -- NULL = no es miembro activo. Uso: private.workspace_role_level(x) >= 1
--
-- create or replace function private.project_workspace(p uuid)
-- returns uuid language sql stable security definer set search_path = ''
-- as $$ select workspace_id from public.project where id = p and is_active $$;
--
-- create or replace function private.issue_workspace(i uuid)
-- returns uuid language sql stable security definer set search_path = ''
-- as $$
--   select p.workspace_id from public.issue iss
--   join public.project p on p.id = iss.project_id
--   where iss.id = i and p.is_active
-- $$;
--
-- revoke all on function private.workspace_role_level(uuid),
--   private.project_workspace(uuid), private.issue_workspace(uuid) from public;
-- grant execute on function private.workspace_role_level(uuid),
--   private.project_workspace(uuid), private.issue_workspace(uuid) to authenticated;
--
-- -- workspace: ver si miembro activo; crear cualquier autenticado (como dueño);
-- -- modificar/borrar solo OWNER. (No hay ruta de edición de workspace en la API.)
-- create policy ws_select on public.workspace for select to authenticated
--   using (private.workspace_role_level(id) >= 0);
-- create policy ws_insert on public.workspace for insert to authenticated
--   with check ("createdBy" = (select auth.uid()));
-- create policy ws_update on public.workspace for update to authenticated
--   using (private.workspace_role_level(id) >= 3) with check (private.workspace_role_level(id) >= 3);
-- create policy ws_delete on public.workspace for delete to authenticated
--   using (private.workspace_role_level(id) >= 3);
-- -- [DECISIÓN] Crear el workspace y la membresía OWNER deben ser atómicos:
-- -- hacerlo por RPC (función) y no con dos INSERT desde el cliente.
--
-- -- workspace_member: SOLO lectura vía PostgREST. Las reglas de escritura
-- -- (último OWNER, escalada de roles, FOR UPDATE) quedan en la API.
-- create policy wm_select on public.workspace_member for select to authenticated
--   using (private.workspace_role_level(workspace_id) >= 0);
--
-- -- project: GUEST+ lee, MEMBER+ crea, ADMIN+ edita, OWNER borra (= Express)
-- create policy project_select on public.project for select to authenticated
--   using (private.workspace_role_level(workspace_id) >= 0);
-- create policy project_insert on public.project for insert to authenticated
--   with check (private.workspace_role_level(workspace_id) >= 1);
-- create policy project_update on public.project for update to authenticated
--   using (private.workspace_role_level(workspace_id) >= 2)
--   with check (private.workspace_role_level(workspace_id) >= 2);
-- create policy project_delete on public.project for delete to authenticated
--   using (private.workspace_role_level(workspace_id) >= 3);
--
-- -- project_status: GUEST+ lee, ADMIN+ escribe (= Express)
-- create policy status_select on public.project_status for select to authenticated
--   using (private.workspace_role_level(private.project_workspace(project_id)) >= 0);
-- create policy status_write on public.project_status for all to authenticated
--   using (private.workspace_role_level(private.project_workspace(project_id)) >= 2)
--   with check (private.workspace_role_level(private.project_workspace(project_id)) >= 2);
--
-- -- issue: GUEST+ lee, MEMBER+ crea y edita, OWNER borra.
-- -- [DECISIÓN] Express limita status_id/assignee_id a ADMIN+ y el soft delete a
-- -- OWNER; RLS no restringe columnas: haría falta un trigger BEFORE UPDATE.
-- create policy issue_select on public.issue for select to authenticated
--   using (private.workspace_role_level(private.project_workspace(project_id)) >= 0);
-- create policy issue_insert on public.issue for insert to authenticated
--   with check (private.workspace_role_level(private.project_workspace(project_id)) >= 1);
-- create policy issue_update on public.issue for update to authenticated
--   using (private.workspace_role_level(private.project_workspace(project_id)) >= 1)
--   with check (private.workspace_role_level(private.project_workspace(project_id)) >= 1);
-- create policy issue_delete on public.issue for delete to authenticated
--   using (private.workspace_role_level(private.project_workspace(project_id)) >= 3);
--
-- -- issue_comment: GUEST+ lee; MEMBER+ comenta como sí mismo; el autor edita/borra
-- create policy comment_select on public.issue_comment for select to authenticated
--   using (private.workspace_role_level(private.issue_workspace(issue_id)) >= 0);
-- create policy comment_insert on public.issue_comment for insert to authenticated
--   with check (author_id = (select auth.uid())
--               and private.workspace_role_level(private.issue_workspace(issue_id)) >= 1);
-- create policy comment_update on public.issue_comment for update to authenticated
--   using (author_id = (select auth.uid()))
--   with check (author_id = (select auth.uid()));
-- create policy comment_delete on public.issue_comment for delete to authenticated
--   using (author_id = (select auth.uid())
--          or private.workspace_role_level(private.issue_workspace(issue_id)) >= 2);
--
-- -- issue_label_issue: visible/escribible según el issue
-- create policy label_link_select on public.issue_label_issue for select to authenticated
--   using (private.workspace_role_level(private.issue_workspace(issue_id)) >= 0);
-- create policy label_link_write on public.issue_label_issue for all to authenticated
--   using (private.workspace_role_level(private.issue_workspace(issue_id)) >= 1)
--   with check (private.workspace_role_level(private.issue_workspace(issue_id)) >= 1);
--
-- -- issue_label: desde la etapa 4 tiene workspace_id (D5); se acota por workspace.
-- create policy label_select on public.issue_label for select to authenticated
--   using (private.workspace_role_level(workspace_id) >= 0);
-- create policy label_write on public.issue_label for all to authenticated
--   using (private.workspace_role_level(workspace_id) >= 2)
--   with check (private.workspace_role_level(workspace_id) >= 2);   -- [DECISIÓN] quién gestiona etiquetas
--
-- -- notification: cada usuario ve y marca como leídas solo las suyas
-- create policy notif_select on public.notification for select to authenticated
--   using (user_id = (select auth.uid()));
-- create policy notif_update on public.notification for update to authenticated
--   using (user_id = (select auth.uid()))
--   with check (user_id = (select auth.uid()));
--
-- -- activity_log: issue_id es opcional y entity_id es polimórfico; no hay forma
-- -- fiable de acotar las filas sin issue. Sin política = denegado. [DECISIÓN]
--
-- -- profile: uno mismo y co-miembros de algún workspace activo; editar solo el propio
-- create policy profile_select on public.profile for select to authenticated
--   using (id = (select auth.uid()) or exists (
--     select 1 from public.workspace_member mine
--     join public.workspace_member other on other.workspace_id = mine.workspace_id
--     where mine.user_id = (select auth.uid()) and mine.is_active
--       and other.user_id = profile.id and other.is_active));
--   -- Nota: esta subconsulta lee workspace_member con los permisos del que
--   -- consulta; funciona porque wm_select lo permite para sus workspaces.
-- create policy profile_update on public.profile for update to authenticated
--   using (id = (select auth.uid())) with check (id = (select auth.uid()));
--
-- Para la opción B también habría que REVERTIR el "revoke ... from authenticated"
-- de la sección 1 y otorgar solo los privilegios que cada política necesita.

-- =============================================================================
-- 4. COMPROBACIÓN DENTRO DE LA TRANSACCIÓN (antes del ROLLBACK)
-- =============================================================================
-- Si se ejecuta en una base de prueba, estas consultas muestran el efecto antes
-- de deshacerlo:
--   select relname, relrowsecurity from pg_class c join pg_namespace n
--     on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r';
--   set local role anon;  select count(*) from public.issue;  reset role;
--   -- esperado tras la sección 1: "permission denied for table issue"

rollback;   -- [DECISIÓN] cambiar a COMMIT solo tras la revisión conjunta

-- =============================================================================
-- 5. REVERSIÓN (si alguna vez se aplica la sección 1)
-- =============================================================================
-- alter table public.<tabla> disable row level security;   -- por cada tabla
-- grant select, insert, update, delete on public.<tabla> to authenticated;  -- solo si se decide
-- alter default privileges for role postgres in schema public
--   grant all on tables to anon, authenticated;   -- vuelve al valor por defecto de Supabase
