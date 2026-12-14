-- =============================================================================
-- Operaciones: rol de ejecución de la API (taskflow_api)
-- Se ejecuta UNA vez por entorno, ANTES de la migración 0001_init, con un rol que
-- pueda crear roles (en Supabase: postgres desde el SQL Editor).
--
-- ESTADO: solo ejecutado en el ensayo local con PGlite. NO ejecutado en Supabase.
--
-- La contraseña NUNCA va en este archivo ni en el repositorio. Después de crear el
-- rol, definirla de forma interactiva (psql: \password taskflow_api) o desde el
-- gestor de secretos, y usarla solo en DATABASE_URL del servidor (Render).
-- =============================================================================

CREATE ROLE taskflow_api
  LOGIN
  NOINHERIT       -- no hereda privilegios de roles a los que se lo agregue
  NOSUPERUSER
  NOCREATEDB
  NOCREATEROLE
  NOREPLICATION
  NOBYPASSRLS;    -- RLS le aplica; la migración aborta si tuviera BYPASSRLS

-- [VERIFICAR en Supabase] con qué usuario se conecta a través de Supavisor
-- (formato habitual: taskflow_api.<project_ref>) y el límite de conexiones del plan.
