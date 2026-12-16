import { ApiError } from './api';

/**
 * Validación por campo de Miembros y labels: mismas reglas que la API
 * (routes/members.ts y routes/workspaceExtras.ts) para avisar antes de enviar,
 * y traducción de los errores del servidor al campo que corresponde.
 */

export type MemberField = 'email' | 'role';
export type LabelField = 'name' | 'color';
export type FieldErrors<F extends string> = Partial<Record<F, string>>;

export const LABEL_NAME_MAX = 50; // routes/workspaceExtras.ts

// Solo forma básica: la API busca coincidencia exacta del email normalizado.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateMemberEmail(email: string): string | undefined {
  const v = email.trim();
  if (!v) return 'Ingresá el email de la persona.';
  if (!EMAIL.test(v)) return 'Ingresá un email válido, p. ej. nombre@empresa.com.';
  return undefined;
}

export function validateLabelName(name: string, existing: { name: string }[]): string | undefined {
  const v = name.trim();
  if (!v) return 'Ingresá un nombre para la label.';
  if (v.length > LABEL_NAME_MAX) return `El nombre admite hasta ${LABEL_NAME_MAX} caracteres.`;
  // La API compara sin distinguir mayúsculas.
  if (existing.some((l) => l.name.toLowerCase() === v.toLowerCase())) return 'Ya existe una label con ese nombre.';
  return undefined;
}

const raw = (e: unknown) => (e instanceof ApiError ? e.raw ?? '' : '');

/**
 * Error del servidor al agregar un miembro → campo. El 404 no confirma si la cuenta existe:
 * el mensaje cubre por igual un email mal escrito y una cuenta que nunca inició sesión.
 */
export function memberServerError(e: unknown): FieldErrors<MemberField> | null {
  if (!(e instanceof ApiError)) return null;
  if (e.status === 404 && /^User not found/.test(raw(e))) {
    return { email: 'No se pudo agregar con ese email. Revisá que esté bien escrito y que la persona haya iniciado sesión en JiraKlone al menos una vez.' };
  }
  if (e.status === 409) return { email: e.message };
  if (e.status === 400 && /^Invalid role/.test(raw(e))) return { role: e.message };
  return null;
}

export function labelServerError(e: unknown): FieldErrors<LabelField> | null {
  if (!(e instanceof ApiError)) return null;
  if (e.status === 409 || /^Label name is required/.test(raw(e))) return { name: e.message };
  if (/^Invalid color/.test(raw(e))) return { color: e.message };
  return null;
}
