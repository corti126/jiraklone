import { describe, expect, it } from 'vitest';
import { ApiError, translateApiError } from './api';
import { labelServerError, memberServerError, validateLabelName, validateMemberEmail } from './forms';

const apiError = (status: number, error: string, detail?: string) =>
  new ApiError(status, translateApiError(status, error, detail), [error, detail].filter(Boolean).join(': '));

describe('validateMemberEmail', () => {
  it('exige un email con forma válida', () => {
    expect(validateMemberEmail('   ')).toBe('Ingresá el email de la persona.');
    expect(validateMemberEmail('ana')).toMatch(/email válido/);
    expect(validateMemberEmail('ana@empresa')).toMatch(/email válido/);
    expect(validateMemberEmail(' Ana@Empresa.com ')).toBeUndefined();
  });
});

describe('validateLabelName', () => {
  const existing = [{ name: 'Bug' }];
  it('exige nombre, respeta el máximo de la API y detecta duplicados sin distinguir mayúsculas', () => {
    expect(validateLabelName('  ', existing)).toBe('Ingresá un nombre para la label.');
    expect(validateLabelName('x'.repeat(51), existing)).toMatch(/hasta 50/);
    expect(validateLabelName(' bug ', existing)).toBe('Ya existe una label con ese nombre.');
    expect(validateLabelName('frontend', existing)).toBeUndefined();
  });
});

describe('memberServerError', () => {
  it('lleva cada error del servidor a su campo', () => {
    expect(memberServerError(apiError(409, 'User already a member'))).toEqual({ email: 'Esa persona ya es miembro del workspace.' });
    expect(memberServerError(apiError(400, 'Invalid role', 'Allowed roles: ADMIN, MEMBER, GUEST'))).toEqual({ role: 'Rol inválido.' });
  });

  it('el 404 no confirma si la cuenta existe', () => {
    const msg = memberServerError(apiError(404, 'User not found', 'No user with that email has signed in to JiraKlone yet'))?.email ?? '';
    expect(msg).toMatch(/Revisá que esté bien escrito/);
    expect(msg).not.toMatch(/no hay ninguna cuenta/i);
  });

  it('permisos, sesión y red quedan como error general', () => {
    expect(memberServerError(apiError(403, 'Insufficient permissions'))).toBeNull();
    expect(memberServerError(apiError(401, 'Invalid token'))).toBeNull();
    expect(memberServerError(new ApiError(0, 'Sin conexión'))).toBeNull();
  });
});

describe('labelServerError', () => {
  it('lleva cada error del servidor a su campo', () => {
    expect(labelServerError(apiError(409, 'Duplicate label', 'A label with this name already exists'))).toEqual({ name: 'Ya existe una label con ese nombre.' });
    expect(labelServerError(apiError(400, 'Label name is required (max 50 characters)'))).toEqual({ name: 'Ingresá un nombre para la label (hasta 50 caracteres).' });
    expect(labelServerError(apiError(400, 'Invalid color', 'Use #RRGGBB'))).toEqual({ color: 'Color inválido.' });
    expect(labelServerError(apiError(403, 'Insufficient permissions'))).toBeNull();
  });
});
