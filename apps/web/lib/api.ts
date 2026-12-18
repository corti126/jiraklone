import { API_BASE_URL } from './config';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';

/**
 * Error de la API ya traducido para mostrar al usuario. `raw` conserva el texto original
 * (en inglés) para el log; `status` 0 es un fallo de red.
 */
export class ApiError extends Error {
  constructor(public status: number, message: string, public raw?: string) {
    super(message);
  }
}

/** true si el recurso no existe o el usuario no tiene acceso (pantalla "no disponible"). */
export const isMissingOrForbidden = (e: unknown) => e instanceof ApiError && (e.status === 403 || e.status === 404);

// Por el campo `error` de la API (estable). El `detail` solo se usa para longitudes y casos puntuales.
const BY_ERROR: Record<string, string> = {
  'Insufficient permissions': 'No tenés permisos para esta acción.',
  'Access denied': 'No tenés acceso a este recurso.',
  'Not authorized': 'No tenés permisos para esta acción.',
  'Workspace isolation violation detected': 'No tenés acceso a este recurso.',
  'Self-promotion not allowed': 'No podés subir tu propio rol.',
  'Cannot modify OWNER': 'No se puede modificar al propietario.',
  'Cannot modify ADMIN': 'No podés modificar a un administrador.',
  'Cannot modify OWNER or ADMIN': 'No podés modificar a propietarios ni administradores.',
  'Cannot assign OWNER role': 'El rol de propietario no se puede asignar.',
  'Cannot remove last OWNER': 'El workspace tiene que conservar al menos un propietario.',
  'Not found': 'No existe o no tenés acceso.',
  'Workspace not found': 'El workspace no existe o no tenés acceso.',
  'Project not found': 'El proyecto no existe o no tenés acceso.',
  'Issue not found': 'El issue no existe, fue archivado o no tenés acceso.',
  'Status not found': 'El estado no existe.',
  'Member not found': 'La persona ya no es miembro del workspace.',
  'User not found': 'No hay ninguna cuenta con ese email que haya iniciado sesión en JiraKlone.',
  'Profile not found': 'No se encontró el perfil.',
  'Comment not found': 'El comentario ya no existe.',
  'Label not found': 'La label ya no existe.',
  'Notification not found': 'La notificación ya no existe.',
  'Conflict': 'Ya existe un elemento con esos datos o está en uso.',
  'Slug already exists': 'Ya existe un elemento con ese identificador.',
  'Slug already exists in this workspace': 'Ya existe un proyecto con ese identificador en el workspace.',
  'User already a member': 'Esa persona ya es miembro del workspace.',
  'Duplicate status': 'Ya existe un estado con ese nombre.',
  'Duplicate label': 'Ya existe una label con ese nombre.',
  'Status in use': 'El estado tiene issues: movelos a otra columna antes de borrarlo.',
  'Project already archived': 'El proyecto ya estaba archivado.',
  'Issue already archived': 'El issue ya estaba archivado.',
  'Invalid project key': 'La clave debe empezar con una letra y tener hasta 10 letras o números (p. ej. WEB, API2).',
  'Project key is required': 'Ingresá una clave para el proyecto.',
  'Name is required': 'Ingresá un nombre.',
  'Invalid name': 'El nombre es demasiado largo',
  'Invalid slug': 'El identificador solo admite minúsculas, números y guiones.',
  'Invalid theme_color': 'Color inválido.',
  'Invalid color': 'Color inválido.',
  'Title is required': 'Ingresá un título.',
  'Title too long': 'El título es demasiado largo',
  'Invalid description': 'La descripción es demasiado larga',
  'Invalid priority': 'Prioridad inválida.',
  'Invalid status': 'El estado no pertenece a este proyecto.',
  'Invalid assignee': 'La persona asignada ya no es miembro del workspace.',
  'Status name is required': 'Ingresá un nombre para el estado.',
  'Status name too long': 'El nombre del estado es demasiado largo',
  'Comment content is required': 'Escribí un comentario.',
  'Comment too long': 'El comentario es demasiado largo',
  'Too many labels': 'Un issue admite hasta 50 labels.',
  'Invalid label': 'Alguna label ya no existe.',
  'Label name is required (max 50 characters)': 'Ingresá un nombre para la label (hasta 50 caracteres).',
  'Invalid role': 'Rol inválido.',
  'Invalid token': 'Tu sesión expiró. Volvé a iniciar sesión.',
  'No authentication token': 'Tu sesión expiró. Volvé a iniciar sesión.',
  'Too many requests': 'Hiciste demasiadas acciones seguidas.',
  'Authentication temporarily unavailable': 'No se pudo verificar tu sesión en este momento. Probá de nuevo en unos segundos.',
  'Issue archived': 'El issue está archivado: restauralo antes de editarlo.',
  'Project archived': 'El proyecto está archivado: restauralo antes de editarlo.',
};

const BY_STATUS: Record<number, string> = {
  400: 'Revisá los datos ingresados.',
  401: 'Tu sesión expiró. Volvé a iniciar sesión.',
  403: 'No tenés permisos para esta acción.',
  404: 'No existe o no tenés acceso.',
  409: 'Ya existe un elemento con esos datos o está en uso.',
  429: 'Hiciste demasiadas acciones seguidas.',
};

/** Mensaje en español para una respuesta de error de la API. */
export function translateApiError(status: number, error?: string, detail?: string, retryAfter?: string | null): string {
  if (status === 403 && detail && /can only assign issues to themselves/.test(detail)) return 'Solo podés asignarte issues a vos mismo.';
  let msg = (error && BY_ERROR[error]) || BY_STATUS[status] || (status >= 500 ? 'Error del servidor. Probá de nuevo en unos segundos.' : 'No se pudo completar la acción.');
  const max = detail?.match(/Max (\d+)/i) ?? detail?.match(/at most (\d+)/i);
  if (max && !msg.endsWith('.')) msg += ` (máximo ${max[1]} caracteres).`;
  else if (!msg.endsWith('.')) msg += '.';
  if (status === 429) {
    const secs = Number(retryAfter);
    msg += Number.isFinite(secs) && secs > 0 ? ` Esperá ${secs} s y probá de nuevo.` : ' Esperá un momento y probá de nuevo.';
  }
  return msg;
}

/** Errores de Supabase Auth (login/registro) en español. */
export function translateAuthError(message?: string): string {
  const m = message ?? '';
  if (/invalid login credentials/i.test(m)) return 'Email o contraseña incorrectos.';
  if (/email not confirmed/i.test(m)) return 'Tenés que confirmar tu email antes de iniciar sesión.';
  if (/already registered|already exists/i.test(m)) return 'Ya existe una cuenta con ese email. Iniciá sesión.';
  if (/password should be at least/i.test(m)) return 'La contraseña es demasiado corta.';
  if (/weak|pwned|easy to guess/i.test(m)) return 'Esa contraseña es demasiado débil. Elegí otra.';
  if (/rate limit|too many|after \d+ seconds/i.test(m)) return 'Demasiados intentos. Esperá un momento y probá de nuevo.';
  if (/invalid.*email|email.*invalid/i.test(m)) return 'El email no es válido.';
  if (/failed to fetch|network/i.test(m)) return 'No se pudo conectar. Revisá tu conexión y probá de nuevo.';
  return 'No se pudo completar la operación. Probá de nuevo.';
}

let redirectingToLogin = false;
/** Logout voluntario: las peticiones en vuelo sin token no deben mostrar "sesión expirada". */
let loggingOut = false;
export function markLoggingOut() { loggingOut = true; }
/** Sesión vencida o revocada: cerrar la sesión local y volver al login con aviso. */
async function expireSession() {
  if (redirectingToLogin || loggingOut || typeof window === 'undefined') return;
  redirectingToLogin = true;
  await getSupabaseClient().auth.signOut().catch(() => undefined);
  window.location.assign('/login?expired=1');
}

/**
 * Llamada autenticada al backend Express. Toma el access token vigente de la sesión
 * de supabase-js (que lo refresca solo) y lo envía como Bearer.
 */
export async function apiFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  if (!isSupabaseConfigured()) throw new ApiError(0, 'La aplicación no está configurada (Supabase).');
  const { data } = await getSupabaseClient().auth.getSession();
  const token = data.session?.access_token;
  if (token) loggingOut = false; // volvió a iniciar sesión sin recargar
  if (!token) {
    void expireSession();
    throw new ApiError(401, BY_STATUS[401]);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch (e) {
    throw new ApiError(0, 'No se pudo conectar con el servidor. Revisá tu conexión y probá de nuevo.', String(e));
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; detail?: string };
  if (!res.ok) {
    const raw = [json.error, json.detail].filter(Boolean).join(': ') || `HTTP ${res.status}`;
    console.warn(`[api] ${init.method ?? 'GET'} ${path} → ${res.status}`, raw);
    if (res.status === 401) void expireSession();
    throw new ApiError(res.status, translateApiError(res.status, json.error, json.detail, res.headers.get('Retry-After')), raw);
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
  resolved_at?: string | null;
  due_date?: string | null; // ISO; el día es lo que importa (columna DATE)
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
  due?: { id: string; key: string; title: string; priority: Priority; project_id: string; assignee_id: string | null; due_date: string }[]; // opcional: API anterior al vencimiento
  activity: Activity[];
}

/** Fecha local del usuario como YYYY-MM-DD (no UTC: "hoy" es el día del usuario). */
export function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** Estado de un vencimiento respecto de hoy. Acepta "YYYY-MM-DD" o ISO completo. */
export function dueState(due?: string | null, today = localDay()): 'overdue' | 'today' | 'upcoming' | null {
  if (!due) return null;
  const day = due.slice(0, 10);
  return day < today ? 'overdue' : day === today ? 'today' : 'upcoming';
}
/** "18 dic" para mostrar un vencimiento (se lee como fecha, sin zona horaria). */
export const formatDue = (due: string) => new Date(`${due.slice(0, 10)}T12:00:00`).toLocaleDateString('es', { day: 'numeric', month: 'short' });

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
