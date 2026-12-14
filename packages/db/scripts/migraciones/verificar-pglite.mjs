#!/usr/bin/env node
/**
 * Verificación SEMÁNTICA de la cadena completa de migraciones en PGlite (PostgreSQL 17,
 * en memoria, 127.0.0.1) con el CLI real de Prisma. Genérico: sirve para 0001 y para
 * cualquier migración futura. No se conecta a Supabase (lib.mjs bloquea hosts remotos).
 *
 * Uso (desde la raíz):
 *   node packages/db/scripts/migraciones/verificar-pglite.mjs
 *
 * Comprueba:
 *   1. migrate deploy desde cero aplica todas las migraciones.
 *   2. Un segundo migrate deploy no tiene migraciones pendientes; migrate status al día.
 *   3. Aplicación incremental: con N-1 migraciones aplicadas, deploy aplica solo la última.
 *   4. Invariantes de los objetos que Prisma no administra, consultando el catálogo:
 *      FK profile -> auth.users, CHECK de role/priority, RLS, políticas, GRANT/REVOKE en
 *      TODAS las tablas de public (también las nuevas), vistas, secuencias y el rol.
 *   5. Drift: estructura de la base vs schema.prisma, retirando SOLO la FK a auth.users
 *      (Prisma no la puede introspeccionar: P4002). Cualquier otra diferencia es FALLA.
 */
import { mkdtempSync, cpSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkInvariants,
  MIGRATIONS_DIR, SCHEMA, API_ROLE, PUBLIC_ROLES, API_PRIVILEGES, POLICY_NAME, AUTH_FK, CHECKS,
  listMigrations, freshPglite, serve, prisma, configFor, cleanOutput, reporter,
} from './lib.mjs';

const PORT = 54339;
const r = reporter();
const migrations = listMigrations();
const work = mkdtempSync(join(tmpdir(), 'verificar-migraciones-'));

/** Escribe una config temporal que usa `dir` como carpeta de migraciones. */
function writeConfig(dir, url, file) {
  const path = join(work, file);
  writeFileSync(path, configFor(dir, url));
  return path;
}

try {
  // -------------------------------------------------------------------------
  // 1-2. Desde cero, idempotencia y status
  // -------------------------------------------------------------------------
  r.section(`Aplicación desde cero (${migrations.length} migraciones)`);
  const db = await freshPglite();
  await serve(db, PORT, async (url) => {
    const cfg = writeConfig(MIGRATIONS_DIR, url, 'full.config.mjs');
    const d1 = await prisma(['migrate', 'deploy'], { url, configPath: cfg });
    r.ok('migrate deploy aplica todas las migraciones', d1.code === 0 && /successfully applied|No pending/i.test(d1.out),
      cleanOutput(d1.out).split('\n').slice(-1)[0]);
    const d2 = await prisma(['migrate', 'deploy'], { url, configPath: cfg });
    r.ok('segundo migrate deploy: "No pending migrations to apply"', d2.code === 0 && /No pending migrations to apply/.test(d2.out),
      cleanOutput(d2.out).split('\n').slice(-1)[0]);
    const st = await prisma(['migrate', 'status'], { url, configPath: cfg });
    r.ok('migrate status: "Database schema is up to date"', st.code === 0 && /up to date/i.test(st.out),
      cleanOutput(st.out).split('\n').slice(-1)[0]);
  });
  const hist = (await db.query(`SELECT migration_name, finished_at IS NOT NULL AS ok, rolled_back_at IS NULL AS vigente
    FROM _prisma_migrations ORDER BY migration_name`)).rows;
  r.ok('_prisma_migrations: una fila terminada por migración, sin fallidas',
    hist.length === migrations.length && hist.every((h, i) => h.ok && h.vigente && h.migration_name === migrations[i]),
    `${hist.filter((h) => h.ok).length}/${migrations.length}`);

  // -------------------------------------------------------------------------
  // 3. Incremental
  // -------------------------------------------------------------------------
  r.section('Aplicación incremental');
  if (migrations.length < 2) {
    r.info('una sola migración: no hay ruta incremental que probar');
  } else {
    const partial = join(work, 'parcial');
    for (const m of migrations.slice(0, -1)) cpSync(join(MIGRATIONS_DIR, m), join(partial, m), { recursive: true });
    cpSync(join(MIGRATIONS_DIR, 'migration_lock.toml'), join(partial, 'migration_lock.toml'));
    const dbInc = await freshPglite();
    await serve(dbInc, PORT + 1, async (url) => {
      const a = await prisma(['migrate', 'deploy'], { url, configPath: writeConfig(partial, url, 'parcial.config.mjs') });
      r.ok(`deploy de las primeras ${migrations.length - 1}`, a.code === 0, cleanOutput(a.out).split('\n').slice(-1)[0]);
      const b = await prisma(['migrate', 'deploy'], { url, configPath: writeConfig(MIGRATIONS_DIR, url, 'inc.config.mjs') });
      r.ok(`deploy posterior aplica solo ${migrations.at(-1)}`, b.code === 0 && b.out.includes(migrations.at(-1))
        && migrations.slice(0, -1).every((m) => !b.out.includes(`└─ ${m}`)), cleanOutput(b.out).split('\n').slice(-1)[0]);
    });
    await dbInc.close();
  }

  // -------------------------------------------------------------------------
  // 4. Invariantes (catálogo)
  // -------------------------------------------------------------------------
  await checkInvariants(db, r);

  // -------------------------------------------------------------------------
  // 5. Drift
  // -------------------------------------------------------------------------
  r.section('Drift base ↔ schema.prisma');
  await serve(db, PORT + 2, async (url) => {
    const cfg = writeConfig(MIGRATIONS_DIR, url, 'drift.config.mjs');
    const withFk = await prisma(['migrate', 'diff', '--from-config-datasource', '--to-schema', SCHEMA, '--script'], { url, configPath: cfg });
    r.info(`con la FK a auth.users: ${/P4002/.test(withFk.out) ? 'P4002 (esperado: Prisma no introspecciona FKs entre schemas)' : `exit ${withFk.code}`}`);
  });
  // Exclusión explícita y ÚNICA: la FK a auth.users (verificada arriba en el catálogo).
  // IF EXISTS: si una migración la eliminó, la FALLA ya quedó registrada arriba.
  await db.exec(`ALTER TABLE public."${AUTH_FK.table}" DROP CONSTRAINT IF EXISTS "${AUTH_FK.name}"`);
  await serve(db, PORT + 3, async (url) => {
    const cfg = writeConfig(MIGRATIONS_DIR, url, 'drift2.config.mjs');
    const d = await prisma(['migrate', 'diff', '--from-config-datasource', '--to-schema', SCHEMA, '--script', '--exit-code'], { url, configPath: cfg });
    const body = cleanOutput(d.out);
    r.ok('sin drift (excluida solo la FK a auth.users): migración vacía, exit 0', d.code === 0 && /empty migration/.test(body),
      d.code === 0 ? body : `exit ${d.code}:\n${body.split('\n').slice(0, 20).join('\n')}`);
  });
  await db.close();
} finally {
  rmSync(work, { recursive: true, force: true });
}

process.exit(r.summary() ? 1 : 0);
