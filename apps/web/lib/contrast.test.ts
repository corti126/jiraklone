import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Tokens de :root en globals.css: si alguien cambia un color, estos pares no pueden bajar de WCAG 2.2 AA.
const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
const tokens = Object.fromEntries([...root.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));

const color = (c: string) => tokens[c.replace(/^--/, '')] ?? c;
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [x, y] = [luminance(color(a)), luminance(color(b))].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

const TEXT = 4.5, UI = 3;
const pairs: [string, string, number, string][] = [
  ['--text-2', '--surface-2', TEXT, 'texto secundario sobre chips y encabezados de tabla'],
  ['--text-3', '--surface', TEXT, '.tf-faint / placeholder sobre blanco'],
  ['--text-3', '--surface-2', TEXT, 'contador de columna y hover de filas'],
  ['--text-3', '--bg', TEXT, '.tf-faint sobre el fondo de página'],
  ['--text-3', '--accent-soft', TEXT, 'fecha de notificación no leída'],
  ['--text-3', '#fbfbfc', TEXT, 'fechas del panel lateral del issue'],
  ['#ffffff', '--accent', TEXT, 'botón primario'],
  ['#ffffff', '--accent-hover', TEXT, 'botón primario en hover'],
  ['--accent', '--accent-soft', TEXT, 'toggle activo y rol admin'],
  ['--accent', '--surface-2', TEXT, 'link sobre superficie gris'],
  ['--danger', '--surface', TEXT, 'error de campo'],
  ['--danger', '--danger-soft', TEXT, 'botón peligroso en hover'],
  ['--danger', '--surface-2', TEXT, 'prioridad urgente sobre fila en hover'],
  ['#ffffff', '--danger', TEXT, 'contador de notificaciones'],
  ['--sidebar-text', '--sidebar', TEXT, 'ítems del sidebar'],
  ['--sidebar-muted', '--sidebar', TEXT, 'títulos de sección del sidebar'],
  ['--border-control', '--surface', UI, 'borde de input sobre blanco'],
  ['--border-control', '--surface-2', UI, 'borde de input sobre columna Kanban'],
  ['--border-control', '--bg', UI, 'borde de select en la barra de filtros'],
  ['--accent', '--bg', UI, 'contorno de foco sobre el fondo'],
  ['--danger', '--surface', UI, 'borde de input con error'],
];

describe('contraste de tokens (WCAG 2.2 AA)', () => {
  it('lee los tokens de globals.css', () => {
    expect(Object.keys(tokens).length).toBeGreaterThan(15);
    for (const [fg, bg] of pairs) for (const c of [fg, bg]) expect(color(c), c).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it.each(pairs)('%s sobre %s ≥ %d:1 (%s)', (fg, bg, min) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(min);
  });

  it('la fórmula coincide con valores de referencia', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });
});
