import { describe, expect, it } from 'vitest';
import { toDueDate } from './issues';

describe('toDueDate', () => {
  it('acepta YYYY-MM-DD y lo guarda a medianoche UTC', () => {
    expect(toDueDate('2026-12-18')?.toISOString()).toBe('2026-12-18T00:00:00.000Z');
  });
  it('rechaza fechas inexistentes, otros formatos y no-strings', () => {
    for (const v of ['2026-02-30', '2026-12-18T10:00:00Z', '18/12/2026', '', 20261218, null]) expect(toDueDate(v)).toBeNull();
  });
});
