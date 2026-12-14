#!/usr/bin/env node
/**
 * Genera una migración nueva en modo OFFLINE: compara el último snapshot versionado
 * (schema-snapshots/<ultima-migracion>.prisma) con schema.prisma. No se conecta a
 * ninguna base: no usa `migrate dev` ni base sombra (que fallan con P4002 por la FK
 * profile -> auth.users).
 *
 * Uso (desde la raíz del repo):
 *   node packages/db/scripts/migraciones/nueva-migracion.mjs <nombre>
 *   node packages/db/scripts/migraciones/nueva-migracion.mjs <nombre> --solo-sql
 *     (--solo-sql: migración solo con SQL manual, cuando schema.prisma no cambió)
 *
 * Resultado:
 *   - migrations/<timestamp>_<nombre>/migration.sql  (Parte 1 generada + Parte 2 manual)
 *   - schema-snapshots/<timestamp>_<nombre>.prisma   (copia de schema.prisma)
 *   - entrada BORRADOR en schema-snapshots/manifest.json
 * Después: completar la Parte 2, revisar, verificar con PGlite y sellar
 * (ver docs/MIGRACIONES-FLUJO-OFFLINE.md).
 */
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  SCHEMA, MIGRATIONS_DIR, MANIFEST, API_ROLE, API_PRIVILEGES, POLICY_NAME,
  listMigrations, readManifest, snapshotPath, offlineDiff,
} from './lib.mjs';
import { reviewMigrationSql } from './revisar-migraciones.mjs';

const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith('--'));
const soloSql = args.includes('--solo-sql');
if (!name || !/^[a-z0-9_]{3,60}$/.test(name)) {
  console.error('Uso: nueva-migracion.mjs <nombre_en_snake_case> [--solo-sql]');
  process.exit(2);
}

const manifest = readManifest();
const existing = listMigrations();
const last = existing.at(-1);
if (!last) throw new Error('No hay migración base. La primera (0001) ya debe existir.');
const borrador = manifest.migraciones.find((m) => !m.sha256_migracion);
if (borrador) {
  console.error(`Hay una migración en BORRADOR sin sellar (${borrador.migracion}). Sellarla o descartarla antes de crear otra.`);
  process.exit(1);
}
const base = snapshotPath(last);
if (!existsSync(base)) throw new Error(`Falta el snapshot de la última migración: ${base}`);

// Timestamp UTC estrictamente mayor que el de la última migración.
const now = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const lastTs = last.slice(0, 14);
const ts = now > lastTs ? now : String(BigInt(lastTs) + 1n);
const migration = `${ts}_${name}`;

const { sql, empty } = await offlineDiff(base, SCHEMA);
if (empty && !soloSql) {
  console.error(`schema.prisma no cambió respecto de ${last}. Si la migración es solo SQL manual, usar --solo-sql.`);
  process.exit(1);
}
if (!empty && soloSql) {
  console.error('schema.prisma tiene cambios: no usar --solo-sql (la migración debe incluir el SQL de Prisma).');
  process.exit(1);
}

// Plantilla de seguridad para cada tabla nueva (convención de la migración 0001).
const newTables = [...sql.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]);
const securityTemplate = newTables.map((t) => `
-- Tabla nueva "${t}": misma protección que las tablas de 0001 (revisar).
REVOKE ALL ON TABLE public."${t}" FROM anon, authenticated;
ALTER TABLE public."${t}" ENABLE ROW LEVEL SECURITY;
GRANT ${API_PRIVILEGES.join(', ')} ON TABLE public."${t}" TO ${API_ROLE};
CREATE POLICY "${POLICY_NAME}" ON public."${t}" AS PERMISSIVE FOR ALL TO ${API_ROLE} USING (true) WITH CHECK (true);
`).join('');

const content = `-- =============================================================================
-- Migración ${migration}
-- Generada OFFLINE por packages/db/scripts/migraciones/nueva-migracion.mjs
--   base:    schema-snapshots/${last}.prisma
--   destino: schema-snapshots/${migration}.prisma (copia de schema.prisma)
--
-- ESTADO: BORRADOR. Antes de sellar:
--   1. Completar la Parte 2 (objetos que Prisma no administra).
--   2. node packages/db/scripts/migraciones/revisar-migraciones.mjs
--   3. node packages/db/scripts/migraciones/verificar-pglite.mjs
--   4. node packages/db/scripts/migraciones/revisar-migraciones.mjs --sellar ${migration}
-- Una vez sellada (y sobre todo una vez aplicada) NO se edita: se crea otra migración.
-- Procedimiento: docs/MIGRACIONES-FLUJO-OFFLINE.md
-- =============================================================================

-- Atomicidad: Prisma 7 no envuelve la migración en una transacción. BEGIN/COMMIT
-- explícitos garantizan "todo o nada" (regla R10). No agregar otro BEGIN/COMMIT.
BEGIN;

-- =============================================================================
-- Parte 1: generada por Prisma (prisma migrate diff --from-schema --to-schema)
-- =============================================================================
${empty ? '-- (sin cambios de schema: migración solo de SQL manual)\n' : `${sql.trim()}\n`}
-- =============================================================================
-- Parte 2: SQL manual (objetos que Prisma no administra)
--   - Tablas nuevas: REVOKE a anon/authenticated, RLS, GRANT y política para ${API_ROLE}.
--   - Columnas role/priority: si cambian los valores válidos, recrear el CHECK
--     (workspace_member_role_check / issue_priority_check) en esta misma migración.
--   - Nunca: borrar profile_id_auth_users_fkey, DISABLE RLS, DROP POLICY, GRANT a
--     anon/authenticated, REVOKE a ${API_ROLE}, CONCURRENTLY, VACUUM.
-- =============================================================================
${securityTemplate || '-- (sin tablas nuevas)\n'}
COMMIT;
`;

const dir = join(MIGRATIONS_DIR, migration);
mkdirSync(dir, { recursive: false });
writeFileSync(join(dir, 'migration.sql'), content);
copyFileSync(SCHEMA, snapshotPath(migration));
manifest.migraciones.push({
  migracion: migration,
  snapshot: `${migration}.prisma`,
  creada: new Date().toISOString(),
  sha256_migracion: null,
  sha256_snapshot: null,
});
writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`Creada ${relative(process.cwd(), join(dir, 'migration.sql'))} (BORRADOR)`);
console.log(`Snapshot ${relative(process.cwd(), snapshotPath(migration))}`);
if (newTables.length) console.log(`Tablas nuevas con plantilla de seguridad: ${newTables.join(', ')}`);
const findings = reviewMigrationSql(readFileSync(join(dir, 'migration.sql'), 'utf8'));
for (const f of findings) console.log(`  ${f.nivel.toUpperCase()} ${f.regla}: ${f.mensaje}`);
console.log('\nSiguiente paso: completar la Parte 2 y ejecutar revisar-migraciones.mjs y verificar-pglite.mjs.');
