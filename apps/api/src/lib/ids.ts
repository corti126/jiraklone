/**
 * Validación de identificadores.
 *
 * Todas las columnas id/FK del schema son `uuid` (@db.Uuid). Si se envía a
 * PostgreSQL un valor que no es un UUID, la consulta falla con 22P02
 * (Prisma P2007) y la API respondería 500.
 *
 * Regla de la API: un id con formato inválido no puede existir, así que se trata
 * igual que un id inexistente. Los handlers usan `isUuid(x) ? await lookup : null`
 * y conservan exactamente la respuesta que ya daban para "no existe".
 *
 * Se acepta solo la forma canónica 8-4-4-4-12 (la que generan crypto.randomUUID()
 * y Supabase Auth). PostgreSQL acepta otras variantes (sin guiones, con llaves);
 * rechazarlas aquí es más estricto y nunca deja pasar un valor inválido.
 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}
