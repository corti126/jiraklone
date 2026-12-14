import { API_BASE_URL } from './config';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';

/**
 * Llamada autenticada al backend Express. Toma el access token vigente de la sesión
 * de supabase-js (que lo refresca solo) y lo envía como Bearer.
 */
export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function apiFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  if (!isSupabaseConfigured()) throw new ApiError(0, 'Supabase no está configurado');
  const { data } = await getSupabaseClient().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError(401, 'Sesión no iniciada');

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (json as { detail?: string; error?: string }).detail || (json as { error?: string }).error;
    throw new ApiError(res.status, msg || `HTTP ${res.status}`);
  }
  return json as T;
}

export interface Workspace { id: string; name: string; slug: string; user_role: string }
export interface Project { id: string; name: string; project_key: string; description?: string | null }
export interface Status { id: string; name: string; color?: string | null; position: number }
export interface Issue {
  id: string;
  issue_number: number;
  title: string;
  description?: string | null;
  status_id: string | null;
  priority: 'low' | 'medium' | 'high' | 'urgent';
}

export const PRIORITIES: Issue['priority'][] = ['low', 'medium', 'high', 'urgent'];
export const canManage = (role?: string) => role === 'OWNER' || role === 'ADMIN';
