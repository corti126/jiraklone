import { describe, expect, it } from 'vitest';
import { dueState, localDay, translateApiError, translateAuthError } from './api';

describe('translateApiError', () => {
  it('traduce por el campo error de la API', () => {
    expect(translateApiError(403, 'Insufficient permissions', 'MEMBER cannot create projects')).toBe('No tenés permisos para esta acción.');
    expect(translateApiError(404, 'Project not found')).toBe('El proyecto no existe o no tenés acceso.');
    expect(translateApiError(409, 'User already a member')).toBe('Esa persona ya es miembro del workspace.');
  });

  it('agrega el máximo de caracteres del detail', () => {
    expect(translateApiError(400, 'Title too long', 'Max 500 characters')).toBe('El título es demasiado largo (máximo 500 caracteres).');
    expect(translateApiError(400, 'Invalid description', 'Must be null or a string of at most 20000 characters'))
      .toBe('La descripción es demasiado larga (máximo 20000 caracteres).');
  });

  it('cae al mensaje por status y nunca devuelve inglés', () => {
    expect(translateApiError(400, 'Invalid parent issue')).toBe('Revisá los datos ingresados.');
    expect(translateApiError(500, 'Internal server error')).toBe('Error del servidor. Probá de nuevo en unos segundos.');
    expect(translateApiError(418)).toBe('No se pudo completar la acción.');
  });

  it('429 usa Retry-After', () => {
    expect(translateApiError(429, 'Too many requests', 'Try again later', '42')).toBe('Hiciste demasiadas acciones seguidas. Esperá 42 s y probá de nuevo.');
    expect(translateApiError(429, 'Too many requests', undefined, null)).toBe('Hiciste demasiadas acciones seguidas. Esperá un momento y probá de nuevo.');
  });

  it('caso puntual: MEMBER solo se asigna a sí mismo', () => {
    expect(translateApiError(403, 'Insufficient permissions', 'MEMBER can only assign issues to themselves')).toBe('Solo podés asignarte issues a vos mismo.');
  });
});

describe('translateAuthError', () => {
  it('traduce los errores de Supabase Auth', () => {
    expect(translateAuthError('Invalid login credentials')).toBe('Email o contraseña incorrectos.');
    expect(translateAuthError('User already registered')).toBe('Ya existe una cuenta con ese email. Iniciá sesión.');
    expect(translateAuthError('For security purposes, you can only request this after 30 seconds.')).toBe('Demasiados intentos. Esperá un momento y probá de nuevo.');
    expect(translateAuthError('something unexpected')).toBe('No se pudo completar la operación. Probá de nuevo.');
  });
});

describe('dueState / localDay', () => {
  it('compara contra el día local, no UTC', () => {
    expect(localDay(new Date(2026, 11, 18, 23, 30))).toBe('2026-12-18'); // 23:30 local sigue siendo el 18
    const today = '2026-12-18';
    expect(dueState('2026-12-17T00:00:00.000Z', today)).toBe('overdue');
    expect(dueState('2026-12-18', today)).toBe('today');
    expect(dueState('2026-12-19', today)).toBe('upcoming');
    expect(dueState(null, today)).toBeNull();
  });
});
