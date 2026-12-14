#!/usr/bin/env node
/**
 * Auditoría reproducible del comportamiento de Prisma 7 ante migraciones FALLIDAS y de
 * su recuperación con `prisma migrate resolve`. Todo ocurre en PGlite en memoria con
 * copias temporales de las migraciones: no toca el repositorio ni Supabase.
 *
 * Uso: node packages/db/scripts/migraciones/auditoria-fallo.mjs
 *
 * Escenarios (cada uno sobre una base nueva con las migraciones del repo ya aplicadas):
 *   A. Migración SIN transacción explícita que falla: queda aplicada A MEDIAS (Prisma
 *      ejecuta las sentencias de a una). Repetir deploy da P3009; marcarla revertida y
 *      repetir sin limpiar da 42P07. Recuperación: revertir a mano lo aplicado,
 *      resolve --rolled-back, corregir, deploy.
 *   B. Migración con BEGIN/COMMIT que falla: no deja nada. Recuperación: corregir,
 *      resolve --rolled-back, deploy.
 *   C. resolve --applied: marca la migración como aplicada SIN comprobar la base.
 *   D. Editar una migración ya aplicada: cómo lo informa Prisma.
 *   E. resolve sobre una migración aplicada con éxito.
 */
import { mkdtempSync, cpSync, rmSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIGRATIONS_DIR, listMigrations, freshPglite, serve, prisma, configFor, cleanOutput, reporter } from './lib.mjs';

const r = reporter();
const work = mkdtempSync(join(tmpdir(), 'auditoria-fallo-'));
let port = 54350;
const short = (out, n = 2) => cleanOutput(out).split('\n').filter(Boolean).slice(-n).join(' | ').replace(/DbError \{.*/, '').slice(0, 300);
const codeOf = (out) => (out.match(/\bP\d{4}\b/) ?? [''])[0];
const pgCode = (out) => (out.match(/SqlState\(E(\w{5})\)/) ?? [, ''])[1];

/** Base nueva con las migraciones del repo aplicadas, y una copia propia de migrations/. */
async function scenario(label) {
  const dir = join(work, label, 'migrations');
  cpSync(MIGRATIONS_DIR, dir, { recursive: true });
  const db = await freshPglite();
  const p = port++;
  const cfgPath = join(work, label, 'prisma.config.mjs');
  const cli = (...args) => serve(db, p, (url) => {
    writeFileSync(cfgPath, configFor(dir, url));
    return prisma(args, { url, configPath: cfgPath });
  });
  const base = await cli('migrate', 'deploy');
  if (base.code !== 0) throw new Error(`no se pudo aplicar la base en ${label}: ${base.out}`);
  const write = (name, sql) => {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, 'migration.sql'), sql);
  };
  const history = async (name) => (await db.query(
    `SELECT finished_at IS NOT NULL AS terminada, rolled_back_at IS NOT NULL AS revertida
     FROM _prisma_migrations WHERE migration_name = $1 ORDER BY started_at`, [name])).rows.map((h) => `${h.terminada ? 'terminada' : 'fallida'}${h.revertida ? '+revertida' : ''}`);
  const exists = async (table) => (await db.query(`SELECT to_regclass($1) IS NOT NULL AS e`, [`public.${table}`])).rows[0].e;
  return { db, dir, cli, write, history, exists };
}

try {
  // -------------------------------------------------------------------------
  r.section('A. Sin transacción explícita: fallo PARCIAL');
  {
    const s = await scenario('A');
    const name = '29990101000000_sin_transaccion';
    s.write(name, 'CREATE TABLE "prueba_a" ("id" INTEGER);\nCREATE TABLE "prueba_a2" ("id" INTEGER);\nSELECT 1 / 0;\n');
    const d1 = await s.cli('migrate', 'deploy');
    r.ok('deploy falla con P3018 (error 22012 en la migración)', d1.code !== 0 && codeOf(d1.out) === 'P3018' && pgCode(d1.out) === '22012');
    const left = [await s.exists('prueba_a'), await s.exists('prueba_a2')];
    r.ok('las sentencias anteriores al error QUEDARON APLICADAS (prueba_a y prueba_a2 existen)', left.every(Boolean), `prueba_a=${left[0]}, prueba_a2=${left[1]}`);
    r.ok('_prisma_migrations: intento fallido (finished_at NULL, rolled_back_at NULL)', JSON.stringify(await s.history(name)) === '["fallida"]');
    const st = await s.cli('migrate', 'status');
    r.ok('migrate status: exit ≠ 0, nombra la migración fallida y sugiere resolve', st.code !== 0 && st.out.includes(name) && /migrate resolve/.test(st.out));
    const d2 = await s.cli('migrate', 'deploy');
    r.ok('repetir deploy directamente NO es posible: P3009', d2.code !== 0 && codeOf(d2.out) === 'P3009', short(d2.out, 1));
    await s.cli('migrate', 'resolve', '--rolled-back', name);
    const d3 = await s.cli('migrate', 'deploy');
    r.ok('marcarla revertida y repetir SIN limpiar falla: 42P07 (la tabla ya existe)', d3.code !== 0 && pgCode(d3.out) === '42P07');
    r.ok('ese segundo intento queda como otra fila fallida', JSON.stringify(await s.history(name)) === '["fallida+revertida","fallida"]');
    // Recuperación segura: revertir a mano lo aplicado, marcar revertida, corregir, desplegar.
    await s.db.exec('DROP TABLE "prueba_a"; DROP TABLE "prueba_a2";');
    const rs = await s.cli('migrate', 'resolve', '--rolled-back', name);
    s.write(name, 'BEGIN;\nCREATE TABLE "prueba_a" ("id" INTEGER);\nCREATE TABLE "prueba_a2" ("id" INTEGER);\nCOMMIT;\n');
    const d4 = await s.cli('migrate', 'deploy');
    r.ok('limpieza manual + resolve --rolled-back + archivo corregido + deploy: aplicada', rs.code === 0 && d4.code === 0 && (await s.exists('prueba_a')));
    r.ok('historial conserva la traza: 2 intentos revertidos + 1 terminado', JSON.stringify(await s.history(name)) === '["fallida+revertida","fallida+revertida","terminada"]', JSON.stringify(await s.history(name)));
    const st2 = await s.cli('migrate', 'status');
    r.ok('migrate status al día', st2.code === 0 && /up to date/i.test(st2.out));
    await s.db.close();
  }

  // -------------------------------------------------------------------------
  r.section('B. Con BEGIN/COMMIT: fallo ATÓMICO');
  {
    const s = await scenario('B');
    const name = '29990102000000_con_transaccion';
    s.write(name, 'BEGIN;\nCREATE TABLE "prueba_b" ("id" INTEGER);\nCREATE TABLE "prueba_b2" ("id" INTEGER);\nSELECT 1 / 0;\nCOMMIT;\n');
    const d1 = await s.cli('migrate', 'deploy');
    r.ok('deploy falla', d1.code !== 0);
    r.ok('el error informado es genérico ("current transaction is aborted"): la causa real NO aparece',
      /current transaction is aborted/.test(d1.out) && !/division by zero/.test(d1.out), short(d1.out, 2));
    const logs = (await s.db.query('SELECT logs FROM _prisma_migrations WHERE migration_name = $1', [name])).rows[0]?.logs;
    r.ok('_prisma_migrations.logs queda vacío (Prisma no pudo registrar el error dentro de la transacción abortada)', logs == null);
    r.ok('no queda NINGÚN objeto de la migración', !(await s.exists('prueba_b')) && !(await s.exists('prueba_b2')));
    r.ok('_prisma_migrations: intento fallido registrado', JSON.stringify(await s.history(name)) === '["fallida"]');
    const d2 = await s.cli('migrate', 'deploy');
    r.ok('repetir deploy directamente NO es posible: P3009', d2.code !== 0 && codeOf(d2.out) === 'P3009');
    s.write(name, 'BEGIN;\nCREATE TABLE "prueba_b" ("id" INTEGER);\nCREATE TABLE "prueba_b2" ("id" INTEGER);\nCOMMIT;\n');
    const rs = await s.cli('migrate', 'resolve', '--rolled-back', name);
    const d3 = await s.cli('migrate', 'deploy');
    r.ok('archivo corregido + resolve --rolled-back + deploy: aplicada sin limpieza manual', rs.code === 0 && d3.code === 0 && (await s.exists('prueba_b2')));
    r.ok('historial: intento revertido + terminado', JSON.stringify(await s.history(name)) === '["fallida+revertida","terminada"]');
    await s.db.close();
  }

  // -------------------------------------------------------------------------
  r.section('F. Script con bloque DO $$ (como 0001): Prisma lo envía completo');
  {
    const s = await scenario('F');
    const name = '29990104000000_con_bloque_do';
    s.write(name, 'DO $$ BEGIN PERFORM 1; END $$;\nCREATE TABLE "prueba_f" ("id" INTEGER);\nSELECT 1 / 0;\n');
    const d1 = await s.cli('migrate', 'deploy');
    r.ok('deploy falla con P3018 mostrando la causa real (22012)', d1.code !== 0 && codeOf(d1.out) === 'P3018' && pgCode(d1.out) === '22012');
    r.ok('no queda ningún objeto: atómico sin BEGIN/COMMIT (propiedad de la que depende la atomicidad de 0001)', !(await s.exists('prueba_f')));
    r.info('Comportamiento interno de Prisma, no documentado: si cambia en otra versión, este escenario lo detecta.');
    await s.db.close();
  }

  // -------------------------------------------------------------------------
  r.section('C. resolve --applied no verifica la base');
  {
    const s = await scenario('C');
    const name = '29990103000000_completar_a_mano';
    s.write(name, 'BEGIN;\nCREATE TABLE "prueba_c" ("id" INTEGER);\nSELECT 1 / 0;\nCOMMIT;\n');
    await s.cli('migrate', 'deploy');
    r.ok('la migración falló sin dejar objetos', !(await s.exists('prueba_c')));
    const ra = await s.cli('migrate', 'resolve', '--applied', name);
    r.ok('resolve --applied la marca aplicada AUNQUE prueba_c no existe', ra.code === 0 && !(await s.exists('prueba_c')), short(ra.out, 1));
    const st = await s.cli('migrate', 'status');
    r.ok('migrate status dice "up to date": historial y base divergen sin aviso', st.code === 0 && /up to date/i.test(st.out));
    r.info('Conclusión: resolve --applied solo después de aplicar y verificar a mano TODO el SQL de la migración.');
    await s.db.close();
  }

  // -------------------------------------------------------------------------
  r.section('D. Editar una migración ya aplicada');
  {
    const s = await scenario('D');
    const first = listMigrations()[0];
    appendFileSync(join(s.dir, first, 'migration.sql'), '\n-- editada después de aplicada\n');
    const st = await s.cli('migrate', 'status');
    const d = await s.cli('migrate', 'deploy');
    r.info(`migrate status → exit ${st.code}: ${short(st.out, 2)}`);
    r.info(`migrate deploy → exit ${d.code}: ${short(d.out, 2)}`);
    const rows = (await s.db.query('SELECT count(*)::int AS n FROM _prisma_migrations WHERE migration_name = $1', [first])).rows[0].n;
    r.ok('Prisma no vuelve a aplicar la migración editada', rows === 1);
    r.info('La edición no bloquea nada en Prisma: la inmutabilidad la controla revisar-migraciones.mjs (sello SHA-256).');
    await s.db.close();
  }

  // -------------------------------------------------------------------------
  r.section('E. resolve sobre una migración aplicada con éxito');
  {
    const s = await scenario('E');
    const first = listMigrations()[0];
    const rb = await s.cli('migrate', 'resolve', '--rolled-back', first);
    r.ok('resolve --rolled-back sobre una migración terminada es rechazado', rb.code !== 0, `${codeOf(rb.out)} ${short(rb.out, 1)}`);
    const ap = await s.cli('migrate', 'resolve', '--applied', first);
    r.ok('resolve --applied sobre una migración ya aplicada es rechazado', ap.code !== 0, `${codeOf(ap.out)} ${short(ap.out, 1)}`);
    await s.db.close();
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

process.exit(r.summary() ? 1 : 0);
