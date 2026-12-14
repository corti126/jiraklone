-- =============================================================================
-- Preludio del ensayo local (PGlite): simula lo MÍNIMO de Supabase que necesita
-- la migración 0001_init. NO es Supabase: ver limitaciones en
-- docs/ENSAYO-MIGRACION-0001.md.
-- =============================================================================

-- Roles de PostgREST (en Supabase ya existen, NOLOGIN).
CREATE ROLE anon NOLOGIN NOINHERIT;
CREATE ROLE authenticated NOLOGIN NOINHERIT;

-- Comportamiento por defecto de Supabase que la migración debe neutralizar:
-- anon/authenticated tienen USAGE en public y reciben privilegios sobre las tablas
-- que crea postgres en public.
GRANT USAGE ON SCHEMA public TO anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON TABLES TO anon, authenticated;

-- Stub de Supabase Auth: solo la columna que referencia la FK de profile.
CREATE SCHEMA auth;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  email text
);
