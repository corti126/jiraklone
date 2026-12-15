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
export type Priority = 'low' | 'medium' | 'high' | 'urgent';
export interface Issue {
  id: string;
  issue_number: number;
  title: string;
  description?: string | null;
  status_id: string | null;
  assignee_id?: string | null;
  priority: Priority;
  is_active?: boolean;
  createdAt?: string;
  updatedAt?: string;
}
export interface PersonRef { id: string; email: string; full_name?: string | null; avatar_url?: string | null }
export interface Member { id: string; user_id: string; role: string; joined_at: string; profile: PersonRef }
export interface Label { id: string; name: string; color: string | null }
export interface Comment { id: string; content: string; createdAt: string; is_edited: boolean; author: PersonRef }
export interface Activity {
  id: string;
  action: string;
  entity_type: string;
  issue_id?: string | null;
  changed_fields: Record<string, unknown>;
  old_values?: Record<string, unknown>;
  createdAt: string;
  actor: PersonRef | null;
}
export interface Notification {
  id: string; type: string; content: string; is_read: boolean; createdAt: string; issue_id: string | null;
  issue: { project_id: string; workspace_id: string } | null;
}
export interface WorkspaceSummary {
  totals: { projects: number; issues: number; open: number; done: number; members: number; assigned_to_me: number };
  by_priority: Record<Priority, number>;
  projects: (Project & { total: number; done: number })[];
  my_issues: { id: string; key: string; title: string; priority: Priority; project_id: string; status: string | null }[];
  activity: Activity[];
}

export const PRIORITIES: Priority[] = ['urgent', 'high', 'medium', 'low'];
export const PRIORITY_LABEL: Record<Priority, string> = { urgent: 'Urgente', high: 'Alta', medium: 'Media', low: 'Baja' };
export const ROLES = ['OWNER', 'ADMIN', 'MEMBER', 'GUEST'] as const;
export const canManage = (role?: string) => role === 'OWNER' || role === 'ADMIN';
/** Contrato de la API: MEMBER crea y edita issues; solo OWNER/ADMIN cambian estado o asignado. */
export const canEditIssues = (role?: string) => role === 'OWNER' || role === 'ADMIN' || role === 'MEMBER';
export const canMoveIssues = canManage;

export const personName = (p?: PersonRef | null) => (p ? p.full_name?.trim() || p.email.split('@')[0] : 'Alguien');

export function timeAgo(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return 'recién';
  if (diff < 3600) return `hace ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `hace ${Math.floor(diff / 3600)} h`;
  if (diff < 86400 * 7) return `hace ${Math.floor(diff / 86400)} d`;
  return new Date(iso).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
}

const FIELD_LABEL: Record<string, string> = {
  title: 'el título', description: 'la descripción', status_id: 'el estado', assignee_id: 'el asignado', priority: 'la prioridad',
};

/** Texto legible de una entrada de actividad. statusName resuelve ids de estado si se conocen. */
export function describeActivity(
  a: Activity,
  statusName?: (id: string) => string | undefined,
  projectKey?: (projectId: string) => string | undefined,
): { verb: string; target: string } {
  const c = a.changed_fields ?? {};
  const key = c.project_id ? projectKey?.(String(c.project_id)) : undefined;
  const target = c.key ? String(c.key) : c.issue_number ? (key ? `${key}-${c.issue_number}` : `#${c.issue_number}`) : String(c.name ?? '');
  const title = c.title ? ` · ${c.title}` : '';
  switch (a.action) {
    case 'created': return { verb: 'creó', target: target + title };
    case 'commented': return { verb: 'comentó en', target: target + title };
    case 'archived': return { verb: 'archivó', target: target + title };
    case 'labels_changed': return { verb: 'cambió las labels de', target: target + title };
    case 'project_created': return { verb: 'creó el proyecto', target: `${c.name ?? ''} (${c.project_key ?? ''})` };
    case 'updated': {
      const fields = Object.keys(a.old_values ?? {}).filter((f) => f in FIELD_LABEL);
      if (fields.length === 1 && fields[0] === 'status_id') {
        const to = c.status_id ? statusName?.(String(c.status_id)) : undefined;
        return { verb: to ? `movió a ${to}` : 'cambió el estado de', target: target + title };
      }
      if (fields.length === 1 && fields[0] === 'priority') {
        return { verb: `cambió la prioridad a ${PRIORITY_LABEL[c.priority as Priority] ?? c.priority} en`, target: target + title };
      }
      const what = fields.map((f) => FIELD_LABEL[f]).join(', ') || 'datos';
      return { verb: `actualizó ${what} de`, target: target + title };
    }
    default: return { verb: a.action, target };
  }
}
