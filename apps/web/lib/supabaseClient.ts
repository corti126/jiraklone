import { createClient, SupabaseClient } from '@supabase/supabase-js';

/**
 * Cliente Supabase del navegador (única autenticación del proyecto: Supabase Auth).
 *
 * - Usa SOLO la clave pública anon/publishable. Nunca la service_role.
 * - Las variables NEXT_PUBLIC_* se incrustan en el bundle en build: deben
 *   referenciarse de forma literal (process.env.NEXT_PUBLIC_...).
 * - Se crea de forma perezosa para que el build/prerender no falle si faltan
 *   las variables; en ese caso la UI muestra un error de configuración.
 * - supabase-js gestiona la sesión (persistencia, refresh automático del token).
 */

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const SUPABASE_CONFIG_ERROR =
  'Supabase no está configurado: defina NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY.';

let client: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export function getSupabaseClient(): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error(SUPABASE_CONFIG_ERROR);
  }
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return client;
}
