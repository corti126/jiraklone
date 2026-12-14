/**
 * TaskFlow API - Tests de integración HTTP reales.
 *
 * Qué es REAL en estos tests:
 *   - La app Express completa (createApp): montaje de routers, mergeParams, CORS,
 *     404 y manejador de errores.
 *   - authMiddleware: verificación criptográfica real de JWT ES256 con jsonwebtoken
 *     (issuer, audience, expiración, firma).
 *   - workspaceMemberMiddleware y todos los handlers de rutas (lógica de autorización).
 *   - Peticiones HTTP reales contra un servidor escuchando en un puerto efímero
 *     (fetch nativo de Node; no se usa supertest para no añadir dependencias).
 *
 * Qué se sustituye:
 *   - jwks-rsa: devuelve la clave pública de un par ES256 generado en el test
 *     (evita la llamada de red a Supabase; la firma se sigue verificando).
 *   - @taskflow/db: una base EN MEMORIA que evalúa de verdad los filtros `where`
 *     de Prisma usados por los handlers (igualdad, clave compuesta y filtros por
 *     relación como `project: { workspace_id }`). Así el aislamiento entre
 *     workspaces se comprueba contra datos, no contra respuestas preprogramadas.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { once } from 'events';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { sign } from 'jsonwebtoken';

// ==========================================
// Claves ES256 de prueba + mock de jwks-rsa
// ==========================================

const keys = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { generateKeyPairSync } = require('crypto') as typeof import('crypto');
  return generateKeyPairSync('ec', {
    namedCurve: 'P-256',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
});

vi.mock('jwks-rsa', () => ({
  JwksClient: vi.fn(() => ({
    getSigningKey: (kid: string, cb: (err: Error | null, key?: { getPublicKey: () => string }) => void) => {
      if (kid !== 'test-kid') {
        cb(new Error('unknown kid'));
        return;
      }
      cb(null, { getPublicKey: () => keys.publicKey });
    },
  })),
}));

// ==========================================
// Base de datos en memoria que evalúa filtros `where`
// ==========================================

const fakeDb = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  type Where = Record<string, unknown>;
  const tables: Record<string, Row[]> = {};
  // Relaciones many-to-one usadas en filtros/include: campo -> [modelo, fk]
  const relations: Record<string, Record<string, [string, string]>> = {
    projectStatus: { project: ['project', 'project_id'] },
    issue: { project: ['project', 'project_id'] },
    workspaceMember: { workspace: ['workspace', 'workspace_id'], profile: ['profile', 'user_id'] },
    project: { workspace: ['workspace', 'workspace_id'] },
  };
  // Relaciones one-to-many para _count: campo -> [modelo, fk en el hijo]
  const counts: Record<string, Record<string, [string, string]>> = {
    project: { issues: ['issue', 'project_id'], statuses: ['projectStatus', 'project_id'] },
  };
  // `data: { relacion: { connect: { id } } }` -> columna FK (como hace Prisma)
  const connects: Record<string, Record<string, string>> = {
    workspaceMember: { workspace: 'workspace_id', profile: 'user_id', invitedBy: 'invited_by' },
  };
  // Restricciones @id / @unique / @@unique de schema.prisma (lanzan P2002 como Prisma)
  const uniques: Record<string, string[][]> = {
    profile: [['id'], ['email']],
    workspace: [['id'], ['slug']],
    workspaceMember: [['id'], ['workspace_id', 'user_id']],
    project: [['id'], ['workspace_id', 'slug'], ['workspace_id', 'project_key']],
    projectStatus: [['id']],
    issue: [['id'], ['project_id', 'issue_number']],
  };
  // Registro de todas las consultas que hacen los handlers. Al final de la suite
  // se validan contra el Prisma Client REAL (ver "Validación de consultas Prisma").
  const calls: { model: string; method: string; args: unknown }[] = [];

  const isPlainObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);

  function matches(model: string, row: Row, where: Where | undefined): boolean {
    if (!where) return true;
    return Object.entries(where).every(([key, expected]) => {
      if (expected === undefined) return true;
      if (key === 'workspace_id_user_id' && isPlainObject(expected)) {
        return row.workspace_id === expected.workspace_id && row.user_id === expected.user_id;
      }
      const rel = relations[model]?.[key];
      if (rel && isPlainObject(expected)) {
        const [relModel, fk] = rel;
        const related = (tables[relModel] ?? []).find((r) => r.id === row[fk]);
        return related !== undefined && matches(relModel, related, expected);
      }
      if (isPlainObject(expected) && Object.keys(expected).length === 1 && Array.isArray(expected.in)) {
        return expected.in.includes(row[key]);
      }
      if (isPlainObject(expected)) {
        throw new Error(`fakeDb: filtro no soportado ${model}.${key}=${JSON.stringify(expected)}`);
      }
      return row[key] === expected;
    });
  }

  function shape(model: string, row: Row, args: { select?: Where; include?: Where }): Row {
    const out: Row = { ...row };
    const extra = { ...(args.select ?? {}), ...(args.include ?? {}) };
    for (const [key, val] of Object.entries(extra)) {
      if (key === '_count' && isPlainObject(val) && isPlainObject(val.select)) {
        const c: Row = {};
        for (const child of Object.keys(val.select)) {
          const [childModel, fk] = counts[model][child];
          c[child] = (tables[childModel] ?? []).filter((r) => r[fk] === row.id).length;
        }
        out._count = c;
      } else if (relations[model]?.[key] && val) {
        const [relModel, fk] = relations[model][key];
        out[key] = (tables[relModel] ?? []).find((r) => r.id === row[fk]) ?? null;
      }
    }
    return out;
  }

  function stripUndefined(data: Row): Row {
    return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  }

  function resolveConnects(model: string, data: Row): Row {
    const out: Row = {};
    for (const [key, val] of Object.entries(data)) {
      if (isPlainObject(val) && isPlainObject(val.connect)) {
        const fk = connects[model]?.[key];
        if (!fk) throw new Error(`fakeDb: connect no soportado ${model}.${key}`);
        out[fk] = val.connect.id;
      } else {
        out[key] = val;
      }
    }
    return out;
  }

  function assertUnique(model: string, candidate: Row, ignore?: Row) {
    for (const fields of uniques[model] ?? []) {
      if (fields.some((f) => candidate[f] === undefined || candidate[f] === null)) continue;
      const clash = (tables[model] ?? []).find(
        (r) => r !== ignore && fields.every((f) => r[f] === candidate[f])
      );
      if (clash) {
        throw Object.assign(new Error(`Unique constraint failed on the fields: (${fields.join(', ')})`), {
          code: 'P2002',
          meta: { target: fields },
        });
      }
    }
  }

  // Columnas uuid (@db.Uuid en schema.prisma): id, *_id, invited_by, createdBy.
  // PostgreSQL rechaza un valor que no es UUID con 22P02, que Prisma traduce a P2007
  // (adapter-pg: mapDriverError). La base simulada hace lo mismo, así un handler
  // que envíe un id mal formado a la base falla aquí igual que fallaría en producción.
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const isUuidColumn = (key: string) =>
    key === 'id' || key.endsWith('_id') || key === 'invited_by' || key === 'createdBy';
  function assertUuidValues(value: unknown, key?: string): void {
    if (typeof value === 'string' && key !== undefined && isUuidColumn(key) && !UUID_RE.test(value)) {
      throw Object.assign(new Error(`Invalid input value: invalid input syntax for type uuid: "${value}"`), {
        code: 'P2007',
      });
    }
    if (Array.isArray(value)) value.forEach((v) => assertUuidValues(v, key));
    else if (isPlainObject(value)) {
      for (const [k, v] of Object.entries(value)) {
        // Operadores ({ in: [...] }, { connect: { id } }) heredan la columna del padre.
        assertUuidValues(v, k === 'in' ? key : k);
      }
    }
  }

  function record<A extends unknown[], R>(model: string, method: string, fn: (...a: A) => R) {
    return (...a: A): R => {
      const args = a[0] as { where?: unknown; data?: unknown } | undefined;
      assertUuidValues(args?.where);
      assertUuidValues(args?.data);
      // Solo se registran (y se revalidan al final) las consultas que una base real aceptaría.
      calls.push({ model, method, args: structuredClone(a[0]) });
      return fn(...a);
    };
  }

  function makeModel(model: string) {
    const rows = () => (tables[model] ??= []);
    const ops = {
      findUnique: async (args: { where: Where; select?: Where; include?: Where }) => {
        const row = rows().find((r) => matches(model, r, args.where));
        return row ? shape(model, row, args) : null;
      },
      findFirst: async (args: { where: Where; select?: Where; include?: Where }) => {
        const row = rows().find((r) => matches(model, r, args.where));
        return row ? shape(model, row, args) : null;
      },
      findMany: async (args: { where?: Where; select?: Where; include?: Where; skip?: number; take?: number } = {}) => {
        const found = rows().filter((r) => matches(model, r, args.where));
        const start = args.skip ?? 0;
        const end = args.take !== undefined ? start + args.take : undefined;
        return found.slice(start, end).map((r) => shape(model, r, args));
      },
      count: async (args: { where?: Where } = {}) => rows().filter((r) => matches(model, r, args.where)).length,
      create: async (args: { data: Row; select?: Where; include?: Where }) => {
        const now = new Date();
        const row: Row = { createdAt: now, updatedAt: now, ...stripUndefined(resolveConnects(model, args.data)) };
        assertUnique(model, row);
        rows().push(row);
        return shape(model, row, args);
      },
      update: async (args: { where: Where; data: Row; select?: Where; include?: Where }) => {
        const row = rows().find((r) => matches(model, r, args.where));
        if (!row) throw Object.assign(new Error('Record not found'), { code: 'P2025' });
        const changes = stripUndefined(resolveConnects(model, args.data));
        assertUnique(model, { ...row, ...changes }, row);
        Object.assign(row, changes, { updatedAt: new Date() });
        return shape(model, row, args);
      },
      delete: async (args: { where: Where }) => {
        const idx = rows().findIndex((r) => matches(model, r, args.where));
        if (idx === -1) throw Object.assign(new Error('Record not found'), { code: 'P2025' });
        return rows().splice(idx, 1)[0];
      },
    };
    return Object.fromEntries(
      Object.entries(ops).map(([method, fn]) => [method, record(model, method, fn as (...a: unknown[]) => unknown)])
    ) as typeof ops;
  }

  // SQL crudo: solo las dos sentencias exactas de routes/members.ts. Cualquier otra
  // sentencia lanza error, para que un cambio de SQL no pase desapercibido.
  // NOTA: el bloqueo FOR UPDATE no se emula (no hay concurrencia en estos tests).
  const RAW_LOCK_WORKSPACE = 'SELECT id FROM "workspace" WHERE id = $1 FOR UPDATE';
  const RAW_COUNT_OWNERS =
    'SELECT COUNT(*)::int AS count FROM "workspace_member" WHERE "workspace_id" = $1 AND "role" = \'OWNER\' AND "is_active" = TRUE';
  async function queryRawUnsafe(sql: string, ...params: unknown[]) {
    // En las dos sentencias $1 es workspace.id / workspace_member.workspace_id (uuid).
    assertUuidValues({ workspace_id: params[0] });
    if (sql === RAW_LOCK_WORKSPACE) {
      return (tables.workspace ?? []).filter((w) => w.id === params[0]).map((w) => ({ id: w.id }));
    }
    if (sql === RAW_COUNT_OWNERS) {
      const count = (tables.workspaceMember ?? []).filter(
        (m) => m.workspace_id === params[0] && m.role === 'OWNER' && m.is_active === true
      ).length;
      return [{ count }];
    }
    throw new Error(`fakeDb: SQL crudo no soportado: ${sql}`);
  }

  const client = {
    profile: makeModel('profile'),
    workspace: makeModel('workspace'),
    workspaceMember: makeModel('workspaceMember'),
    project: makeModel('project'),
    projectStatus: makeModel('projectStatus'),
    issue: makeModel('issue'),
    $queryRawUnsafe: queryRawUnsafe,
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(client),
  };

  return {
    client,
    tables,
    calls,
    reset(seed: Record<string, Row[]>) {
      for (const key of Object.keys(tables)) delete tables[key];
      for (const [model, list] of Object.entries(seed)) tables[model] = list.map((r) => ({ ...r }));
    },
  };
});

vi.mock('@taskflow/db', () => ({ default: fakeDb.client, prisma: fakeDb.client }));

// La app se importa DESPUÉS de definir los mocks (vi.mock se eleva).
import { createApp } from './app';

// ==========================================
// Datos de prueba: dos workspaces aislados
// ==========================================

const PROJECT_REF = 'testref';
const ISSUER = `https://${PROJECT_REF}.supabase.co/auth/v1`;
const ALLOWED_ORIGIN = 'http://localhost:3000';

const USERS = {
  ownerA: '20000000-0000-4000-8000-0000000000a1',
  adminA: '20000000-0000-4000-8000-0000000000a2',
  memberA: '20000000-0000-4000-8000-0000000000a3',
  guestA: '20000000-0000-4000-8000-0000000000a4',
  adminB: '20000000-0000-4000-8000-0000000000b2',
  outsider: '20000000-0000-4000-8000-0000000000e0',
  // Tiene profile pero no pertenece a ningún workspace (candidato a ser agregado)
  newcomer: '20000000-0000-4000-8000-0000000000e1',
  // Ex miembro de ws A: membresía existente con is_active = false
  formerA: '20000000-0000-4000-8000-0000000000a5',
};

// Todas las columnas id/FK son uuid (@db.Uuid). Prefijo por tipo de entidad:
// 1 workspace, 2 usuario, 3 proyecto, 4 status, 5 issue, 6 membresía, 9 inexistente.
const ID = {
  wsA: '10000000-0000-4000-8000-00000000000a',
  wsB: '10000000-0000-4000-8000-00000000000b',
  projA: '30000000-0000-4000-8000-0000000000a1',
  projA2: '30000000-0000-4000-8000-0000000000a2',
  projB: '30000000-0000-4000-8000-0000000000b1',
  statusA: '40000000-0000-4000-8000-0000000000a1',
  statusB: '40000000-0000-4000-8000-0000000000b1',
  issueA1: '50000000-0000-4000-8000-0000000000a1',
  issueA2: '50000000-0000-4000-8000-0000000000a2',
  issueA2x: '50000000-0000-4000-8000-0000000000a3',
  issueB1: '50000000-0000-4000-8000-0000000000b1',
  memberOwner2: '60000000-0000-4000-8000-0000000000ff',
  // UUID válido que no existe en ninguna tabla (prueba la búsqueda real).
  missing: '90000000-0000-4000-8000-000000000000',
};
// Id con formato inválido: no debe llegar nunca a la base (22P02 -> 500).
const MALFORMED = 'no-es-un-uuid';

function seed() {
  const ws = (id: string) => ({ id, name: id, slug: id, is_active: true });
  let memberSeq = 0;
  const member = (workspace_id: string, user_id: string, role: string) => ({
    id: `60000000-0000-4000-8000-${String(++memberSeq).padStart(12, '0')}`,
    workspace_id, user_id, role, is_active: true,
  });
  fakeDb.reset({
    profile: Object.values(USERS).map((id) => ({ id, email: `${id}@example.com`, full_name: id, role_base: 'user' })),
    workspace: [ws(ID.wsA), ws(ID.wsB)],
    workspaceMember: [
      member(ID.wsA, USERS.ownerA, 'OWNER'),
      member(ID.wsA, USERS.adminA, 'ADMIN'),
      member(ID.wsA, USERS.memberA, 'MEMBER'),
      member(ID.wsA, USERS.guestA, 'GUEST'),
      member(ID.wsB, USERS.adminB, 'ADMIN'),
      { ...member(ID.wsA, USERS.formerA, 'MEMBER'), is_active: false },
    ],
    project: [
      { id: ID.projA, workspace_id: ID.wsA, name: 'A', slug: 'a', project_key: 'A', is_active: true, workflow_schema: {}, settings: {} },
      { id: ID.projA2, workspace_id: ID.wsA, name: 'A2', slug: 'a2', project_key: 'A2', is_active: true, workflow_schema: {}, settings: {} },
      { id: ID.projB, workspace_id: ID.wsB, name: 'B', slug: 'b', project_key: 'B', is_active: true, workflow_schema: {}, settings: {} },
    ],
    projectStatus: [
      { id: ID.statusA, project_id: ID.projA, name: 'To Do', color: '#111', position: 0 },
      { id: ID.statusB, project_id: ID.projB, name: 'Secret B', color: '#222', position: 0 },
    ],
    issue: [
      { id: ID.issueA1, project_id: ID.projA, workspace_id: ID.wsA, issue_number: 1, title: 'A1', is_active: true, priority: 'medium', story_point: 0 },
      { id: ID.issueA2, project_id: ID.projA, workspace_id: ID.wsA, issue_number: 2, title: 'A2', is_active: true, priority: 'medium', story_point: 0 },
      { id: ID.issueA2x, project_id: ID.projA2, workspace_id: ID.wsA, issue_number: 1, title: 'Otro proyecto', is_active: true, priority: 'medium', story_point: 0 },
      { id: ID.issueB1, project_id: ID.projB, workspace_id: ID.wsB, issue_number: 1, title: 'B1', is_active: true, priority: 'medium', story_point: 0 },
    ],
  });
}

function tokenFor(sub: string, overrides: Record<string, unknown> = {}, kid = 'test-kid'): string {
  return sign(
    { sub, email: `${sub}@example.com`, role: 'authenticated', ...overrides },
    keys.privateKey,
    { algorithm: 'ES256', expiresIn: '1h', issuer: ISSUER, audience: 'authenticated', keyid: kid }
  );
}

// ==========================================
// Servidor HTTP real
// ==========================================

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  process.env.SUPABASE_PROJECT_REF = PROJECT_REF;
  server = createApp([ALLOWED_ORIGIN]).listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.close();
  await once(server, 'close');
});

beforeEach(() => {
  seed();
});

type ApiResponse = { status: number; body: Record<string, unknown>; headers: Headers };

async function api(
  method: string,
  path: string,
  options: { user?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<ApiResponse> {
  const headers: Record<string, string> = { ...options.headers };
  const token = options.token ?? (options.user ? tokenFor(options.user) : undefined);
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {}, headers: res.headers };
}

const statusRow = (id: string) => fakeDb.tables.projectStatus.find((s) => s.id === id);
const issueRow = (id: string) => fakeDb.tables.issue.find((i) => i.id === id);

// ==========================================
// 1. Montaje de rutas
// ==========================================

describe('Montaje de rutas', () => {
  it('GET /health responde 200', async () => {
    const res = await api('GET', '/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('projects se sirve en /api/workspaces/:workspaceId/projects', async () => {
    const res = await api('GET', `/api/workspaces/${ID.wsA}/projects`, { user: USERS.memberA });
    expect(res.status).toBe(200);
    const ids = (res.body.projects as Array<{ id: string; _count: unknown }>).map((p) => p.id).sort();
    expect(ids).toEqual([ID.projA, ID.projA2]);
  });

  it('la URL con prefijo duplicado ya no existe (404)', async () => {
    const res = await api('GET', `/api/workspaces/${ID.wsA}/projects/${ID.wsA}/projects`, { user: USERS.memberA });
    expect(res.status).toBe(404);
  });

  it('statuses se sirve en /api/workspaces/:workspaceId/projects/:projectId/statuses/:statusId', async () => {
    const res = await api('GET', `/api/workspaces/${ID.wsA}/projects/${ID.projA}/statuses/${ID.statusA}`, { user: USERS.guestA });
    expect(res.status).toBe(200);
    expect((res.body.status as { id: string }).id).toBe(ID.statusA);
  });

  it('issues se sirve en /api/workspaces/:workspaceId/projects/:projectId/issues', async () => {
    const res = await api('GET', `/api/workspaces/${ID.wsA}/projects/${ID.projA}/issues`, { user: USERS.guestA });
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
  });

  it('el montaje antiguo /api/issues/... ya no existe (404)', async () => {
    const res = await api('GET', `/api/issues/${ID.wsA}/projects/${ID.projA}/issues`, { user: USERS.guestA });
    expect(res.status).toBe(404);
  });

  it('GET /api/workspaces/:workspaceId devuelve el workspace al miembro', async () => {
    const res = await api('GET', `/api/workspaces/${ID.wsA}`, { user: USERS.guestA });
    expect(res.status).toBe(200);
    expect((res.body.workspace as { id: string }).id).toBe(ID.wsA);
    expect(res.body.user_role).toBe('GUEST');
  });

  it('ruta inexistente devuelve 404 JSON', async () => {
    const res = await api('GET', '/api/no-existe');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Not found');
  });
});

// ==========================================
// 2. Autenticación (JWT ES256 real)
// ==========================================

describe('Autenticación', () => {
  it('sin token → 401', async () => {
    const res = await api('GET', `/api/workspaces/${ID.wsA}/projects`);
    expect(res.status).toBe(401);
  });

  it('token firmado con otra clave → 401', async () => {
    const { generateKeyPairSync } = await import('crypto');
    const other = generateKeyPairSync('ec', {
      namedCurve: 'P-256',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const forged = sign({ sub: USERS.ownerA }, other.privateKey, {
      algorithm: 'ES256', expiresIn: '1h', issuer: ISSUER, audience: 'authenticated', keyid: 'test-kid',
    });
    const res = await api('GET', `/api/workspaces/${ID.wsA}/projects`, { token: forged });
    expect(res.status).toBe(401);
  });

  it('token de otro proyecto Supabase (issuer distinto) → 401', async () => {
    const res = await api('GET', `/api/workspaces/${ID.wsA}/projects`, {
      token: sign({ sub: USERS.ownerA }, keys.privateKey, {
        algorithm: 'ES256', expiresIn: '1h', issuer: 'https://otro.supabase.co/auth/v1', audience: 'authenticated', keyid: 'test-kid',
      }),
    });
    expect(res.status).toBe(401);
  });

  it('token expirado → 401', async () => {
    const res = await api('GET', `/api/workspaces/${ID.wsA}/projects`, {
      token: sign({ sub: USERS.ownerA }, keys.privateKey, {
        algorithm: 'ES256', expiresIn: '-1m', issuer: ISSUER, audience: 'authenticated', keyid: 'test-kid',
      }),
    });
    expect(res.status).toBe(401);
  });

  it('sin SUPABASE_PROJECT_REF el servidor rechaza todo token (500, no acepta)', async () => {
    const saved = process.env.SUPABASE_PROJECT_REF;
    delete process.env.SUPABASE_PROJECT_REF;
    try {
      const res = await api('GET', `/api/workspaces/${ID.wsA}/projects`, { user: USERS.ownerA });
      expect(res.status).toBe(500);
      expect(res.body.error).toBe('Authentication not configured');
    } finally {
      process.env.SUPABASE_PROJECT_REF = saved;
    }
  });
});

// ==========================================
// 3. Autorización por workspace
// ==========================================

describe('Autorización por membresía de workspace', () => {
  it('usuario sin membresía → 403', async () => {
    const res = await api('GET', `/api/workspaces/${ID.wsA}/projects`, { user: USERS.outsider });
    expect(res.status).toBe(403);
  });

  it('workspace_id en el body NO concede acceso a otro workspace (sin fallback)', async () => {
    // adminA intenta crear un proyecto en ws B enviando workspace_id de ws A en el body.
    const res = await api('POST', `/api/workspaces/${ID.wsB}/projects`, {
      user: USERS.adminA,
      body: { workspace_id: ID.wsA, name: 'Intruso', project_key: 'INT' },
    });
    expect(res.status).toBe(403);
    expect(fakeDb.tables.project.some((p) => p.name === 'Intruso')).toBe(false);
  });

  it('GUEST no puede crear proyectos → 403', async () => {
    const res = await api('POST', `/api/workspaces/${ID.wsA}/projects`, {
      user: USERS.guestA,
      body: { name: 'X', project_key: 'X' },
    });
    expect(res.status).toBe(403);
  });

  it('MEMBER no puede editar proyectos (requiere ADMIN) → 403', async () => {
    const res = await api('PATCH', `/api/workspaces/${ID.wsA}/projects/${ID.projA}`, {
      user: USERS.memberA,
      body: { name: 'Renombrado' },
    });
    expect(res.status).toBe(403);
  });

  it('proyecto de otro workspace no es visible desde el propio → 404', async () => {
    const res = await api('GET', `/api/workspaces/${ID.wsA}/projects/${ID.projB}`, { user: USERS.ownerA });
    expect(res.status).toBe(404);
  });
});

// ==========================================
// 4. Projects: validaciones y creación
// ==========================================

describe('Projects', () => {
  it('POST sin name → 400', async () => {
    const res = await api('POST', `/api/workspaces/${ID.wsA}/projects`, { user: USERS.memberA, body: { project_key: 'K' } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Name is required');
  });

  it('POST sin project_key → 400', async () => {
    const res = await api('POST', `/api/workspaces/${ID.wsA}/projects`, { user: USERS.memberA, body: { name: 'Nuevo' } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Project key is required');
  });

  it('POST válido → 201; workspace_id sale de la URL y created_by_id del token', async () => {
    const res = await api('POST', `/api/workspaces/${ID.wsA}/projects`, {
      user: USERS.memberA,
      body: { name: 'Nuevo', project_key: 'new', theme_color: 'red', created_by_id: 'otro' },
    });
    expect(res.status).toBe(201);
    const project = res.body.project as Record<string, unknown>;
    expect(project.workspace_id).toBe(ID.wsA);
    expect(project.project_key).toBe('NEW');
    expect(project.created_by_id).toBe(USERS.memberA);
    // theme_color no existe en el modelo Project: se ignora, no se persiste.
    const stored = fakeDb.tables.project.find((p) => p.id === project.id);
    expect(stored && 'theme_color' in stored).toBe(false);
  });
});

// ==========================================
// 5. Statuses: IDOR entre workspaces
// ==========================================

describe('Statuses - aislamiento entre workspaces (IDOR)', () => {
  const foreign = `/api/workspaces/${ID.wsA}/projects/${ID.projB}/statuses/${ID.statusB}`;

  it('GET de un status de otro workspace → 404', async () => {
    const res = await api('GET', foreign, { user: USERS.adminA });
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('Secret B');
  });

  it('PATCH de un status de otro workspace → 404 y no se modifica', async () => {
    const res = await api('PATCH', foreign, { user: USERS.adminA, body: { name: 'Hackeado' } });
    expect(res.status).toBe(404);
    expect(statusRow(ID.statusB)?.name).toBe('Secret B');
  });

  it('DELETE de un status de otro workspace → 404 y no se elimina', async () => {
    const res = await api('DELETE', foreign, { user: USERS.adminA });
    expect(res.status).toBe(404);
    expect(statusRow(ID.statusB)).toBeDefined();
  });

  it('el ADMIN legítimo de ws B sí puede editar y borrar su status', async () => {
    const base = `/api/workspaces/${ID.wsB}/projects/${ID.projB}/statuses/${ID.statusB}`;
    const patch = await api('PATCH', base, { user: USERS.adminB, body: { name: 'Renombrado' } });
    expect(patch.status).toBe(200);
    expect(statusRow(ID.statusB)?.name).toBe('Renombrado');

    const del = await api('DELETE', base, { user: USERS.adminB });
    expect(del.status).toBe(200);
    expect(statusRow(ID.statusB)).toBeUndefined();
  });

  it('MEMBER no puede editar statuses de su propio workspace → 403', async () => {
    const res = await api('PATCH', `/api/workspaces/${ID.wsA}/projects/${ID.projA}/statuses/${ID.statusA}`, {
      user: USERS.memberA,
      body: { name: 'X' },
    });
    expect(res.status).toBe(403);
    expect(statusRow(ID.statusA)?.name).toBe('To Do');
  });

  it('GET lista devuelve las filas de project_status del proyecto (no workflow_schema) y no las de otro workspace', async () => {
    const res = await api('GET', `/api/workspaces/${ID.wsA}/projects/${ID.projA}/statuses`, { user: USERS.guestA });
    expect(res.status).toBe(200);
    const statuses = res.body.statuses as Array<{ id: string; name: string }>;
    expect(statuses.map((s) => s.id)).toEqual([ID.statusA]);
  });

  it('POST con position la respeta; sin position usa 0', async () => {
    const url = `/api/workspaces/${ID.wsA}/projects/${ID.projA}/statuses`;
    const withPos = await api('POST', url, { user: USERS.adminA, body: { name: 'Done', position: 2 } });
    expect(withPos.status).toBe(201);
    expect((withPos.body.status as { position: number }).position).toBe(2);
    const noPos = await api('POST', url, { user: USERS.adminA, body: { name: 'Doing', position: -1 } });
    expect((noPos.body.status as { position: number }).position).toBe(0);
  });

  it('DELETE de un status con issues → 409 y no se borra', async () => {
    fakeDb.tables.issue.find((i) => i.id === ID.issueA1)!.status_id = ID.statusA;
    const res = await api('DELETE', `/api/workspaces/${ID.wsA}/projects/${ID.projA}/statuses/${ID.statusA}`, { user: USERS.adminA });
    expect(res.status).toBe(409);
    expect(statusRow(ID.statusA)).toBeDefined();
  });
});

// ==========================================
// 6. Issues: referencias entre proyectos
// ==========================================

describe('Issues - PATCH de parent_issue_id / epic_id', () => {
  const issueUrl = `/api/workspaces/${ID.wsA}/projects/${ID.projA}/issues/${ID.issueA1}`;

  it('parent_issue_id de otro workspace → 400 y no se guarda', async () => {
    const res = await api('PATCH', issueUrl, { user: USERS.memberA, body: { parent_issue_id: ID.issueB1 } });
    expect(res.status).toBe(400);
    expect(issueRow(ID.issueA1)?.parent_issue_id).toBeUndefined();
  });

  it('epic_id de otro proyecto del mismo workspace → 400', async () => {
    const res = await api('PATCH', issueUrl, { user: USERS.memberA, body: { epic_id: ID.issueA2x } });
    expect(res.status).toBe(400);
  });

  it('un issue no puede ser su propio padre → 400', async () => {
    const res = await api('PATCH', issueUrl, { user: USERS.memberA, body: { parent_issue_id: ID.issueA1 } });
    expect(res.status).toBe(400);
  });

  it('parent_issue_id del mismo proyecto → 200 y se guarda', async () => {
    const res = await api('PATCH', issueUrl, { user: USERS.memberA, body: { parent_issue_id: ID.issueA2 } });
    expect(res.status).toBe(200);
    expect(issueRow(ID.issueA1)?.parent_issue_id).toBe(ID.issueA2);
  });

  it('issue de otro workspace no es accesible → 403/404', async () => {
    const res = await api('PATCH', `/api/workspaces/${ID.wsA}/projects/${ID.projB}/issues/${ID.issueB1}`, {
      user: USERS.ownerA,
      body: { title: 'x' },
    });
    expect([403, 404]).toContain(res.status);
    expect(issueRow(ID.issueB1)?.title).toBe('B1');
  });
});

// ==========================================
// 7. CORS
// ==========================================

describe('CORS por allowlist', () => {
  it('origen permitido recibe Access-Control-Allow-Origin', async () => {
    const res = await api('GET', '/health', { headers: { Origin: ALLOWED_ORIGIN } });
    expect(res.headers.get('access-control-allow-origin')).toBe(ALLOWED_ORIGIN);
  });

  it('origen no permitido no recibe cabeceras CORS', async () => {
    const res = await api('GET', '/health', { headers: { Origin: 'http://evil.example' } });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
});

// ==========================================
// 8. Members — contrato ACTUAL de routes/members.ts
// ==========================================
// Estos tests fijan el comportamiento que el código tiene hoy (no definen uno
// nuevo). Los marcados "COMPORTAMIENTO ACTUAL" documentan decisiones o defectos
// abiertos (ver docs/PROPUESTA-MIDDLEWARES-Y-MEMBERS.md); si se decide cambiarlos,
// el test debe actualizarse a la vez que el código.

const memberRow = (workspaceId: string, userId: string) =>
  fakeDb.tables.workspaceMember.find((m) => m.workspace_id === workspaceId && m.user_id === userId);

describe('Members - GET /api/workspaces/:workspaceId/members', () => {
  it('GUEST lista solo los miembros ACTIVOS de su workspace, con profile', async () => {
    const res = await api('GET', `/api/workspaces/${ID.wsA}/members`, { user: USERS.guestA });
    expect(res.status).toBe(200);
    const members = res.body.members as { user_id: string; workspace_id: string; profile: { email: string } }[];
    expect(members.map((m) => m.user_id).sort()).toEqual(
      [USERS.adminA, USERS.guestA, USERS.memberA, USERS.ownerA].sort()
    );
    expect(members.every((m) => m.workspace_id === ID.wsA)).toBe(true);
    expect(members.find((m) => m.user_id === USERS.ownerA)?.profile.email).toBe(`${USERS.ownerA}@example.com`);
    expect(res.body.count).toBe(4);
  });

  it('no expone miembros de otro workspace ni a no miembros', async () => {
    expect((await api('GET', `/api/workspaces/${ID.wsA}/members`, { user: USERS.adminB })).status).toBe(403);
    expect((await api('GET', `/api/workspaces/${ID.wsA}/members`, { user: USERS.outsider })).status).toBe(403);
  });

  it('un miembro desactivado pierde el acceso', async () => {
    expect((await api('GET', `/api/workspaces/${ID.wsA}/members`, { user: USERS.formerA })).status).toBe(403);
  });
});

describe('Members - POST (agregar miembro)', () => {
  const add = (user: string, body: unknown, ws = ID.wsA) =>
    api('POST', `/api/workspaces/${ws}/members`, { user, body });

  it('OWNER agrega un ADMIN → 201; invited_by y workspace salen del token y de la URL', async () => {
    const res = await add(USERS.ownerA, { user_id: USERS.newcomer, role: 'ADMIN', workspace_id: ID.wsB });
    expect(res.status).toBe(201);
    const row = memberRow(ID.wsA, USERS.newcomer);
    expect(row).toMatchObject({ role: 'ADMIN', is_active: true, invited_by: USERS.ownerA });
    expect(memberRow(ID.wsB, USERS.newcomer)).toBeUndefined();
  });

  it('sin role → MEMBER por defecto', async () => {
    expect((await add(USERS.adminA, { user_id: USERS.newcomer })).status).toBe(201);
    expect(memberRow(ID.wsA, USERS.newcomer)?.role).toBe('MEMBER');
  });

  it('ADMIN no puede agregar otro ADMIN → 403', async () => {
    expect((await add(USERS.adminA, { user_id: USERS.newcomer, role: 'ADMIN' })).status).toBe(403);
    expect(memberRow(ID.wsA, USERS.newcomer)).toBeUndefined();
  });

  it('MEMBER y GUEST no pueden agregar miembros → 403', async () => {
    expect((await add(USERS.memberA, { user_id: USERS.newcomer, role: 'GUEST' })).status).toBe(403);
    expect((await add(USERS.guestA, { user_id: USERS.newcomer, role: 'GUEST' })).status).toBe(403);
    expect(memberRow(ID.wsA, USERS.newcomer)).toBeUndefined();
  });

  it('un ADMIN de otro workspace no puede agregar miembros a ws A → 403', async () => {
    expect((await add(USERS.adminB, { user_id: USERS.newcomer, role: 'MEMBER' })).status).toBe(403);
    expect(memberRow(ID.wsA, USERS.newcomer)).toBeUndefined();
  });

  it('COMPORTAMIENTO ACTUAL: role OWNER se rechaza con 400 (la rama 403 de members.ts:208 es inalcanzable)', async () => {
    const res = await add(USERS.ownerA, { user_id: USERS.newcomer, role: 'OWNER' });
    expect(res.status).toBe(400);
    expect(memberRow(ID.wsA, USERS.newcomer)).toBeUndefined();
  });

  it('roles inválidos o en minúsculas → 400', async () => {
    expect((await add(USERS.ownerA, { user_id: USERS.newcomer, role: 'admin' })).status).toBe(400);
    expect((await add(USERS.ownerA, { user_id: USERS.newcomer, role: 'SUPERADMIN' })).status).toBe(400);
  });

  it('falta user_id → 400; profile inexistente → 404', async () => {
    expect((await add(USERS.ownerA, { role: 'MEMBER' })).status).toBe(400);
    expect((await add(USERS.ownerA, { user_id: ID.missing, role: 'MEMBER' })).status).toBe(404);
  });

  it('usuario que ya es miembro activo → 409', async () => {
    expect((await add(USERS.ownerA, { user_id: USERS.memberA, role: 'GUEST' })).status).toBe(409);
    expect(memberRow(ID.wsA, USERS.memberA)?.role).toBe('MEMBER');
  });

  it('COMPORTAMIENTO ACTUAL (defecto conocido): reincorporar a un miembro desactivado → 409 y sigue inactivo', async () => {
    const res = await add(USERS.ownerA, { user_id: USERS.formerA, role: 'MEMBER' });
    expect(res.status).toBe(409);
    expect(memberRow(ID.wsA, USERS.formerA)?.is_active).toBe(false);
  });
});

describe('Members - PATCH (cambiar rol)', () => {
  const patch = (user: string, target: string, role: unknown, ws = ID.wsA) =>
    api('PATCH', `/api/workspaces/${ws}/members/${target}`, { user, body: { role } });

  it('OWNER promueve MEMBER → ADMIN', async () => {
    const res = await patch(USERS.ownerA, USERS.memberA, 'ADMIN');
    expect(res.status).toBe(200);
    expect(memberRow(ID.wsA, USERS.memberA)?.role).toBe('ADMIN');
  });

  it('ADMIN cambia MEMBER → GUEST', async () => {
    expect((await patch(USERS.adminA, USERS.memberA, 'GUEST')).status).toBe(200);
    expect(memberRow(ID.wsA, USERS.memberA)?.role).toBe('GUEST');
  });

  it('nadie puede asignar OWNER → 403', async () => {
    expect((await patch(USERS.ownerA, USERS.adminA, 'OWNER')).status).toBe(403);
    expect(memberRow(ID.wsA, USERS.adminA)?.role).toBe('ADMIN');
  });

  it('ADMIN no puede promover a ADMIN ni tocar a un OWNER → 403', async () => {
    expect((await patch(USERS.adminA, USERS.memberA, 'ADMIN')).status).toBe(403);
    expect((await patch(USERS.adminA, USERS.ownerA, 'MEMBER')).status).toBe(403);
    expect(memberRow(ID.wsA, USERS.memberA)?.role).toBe('MEMBER');
    expect(memberRow(ID.wsA, USERS.ownerA)?.role).toBe('OWNER');
  });

  it('ADMIN no puede cambiar su propio rol (ni degradarse) → 403', async () => {
    expect((await patch(USERS.adminA, USERS.adminA, 'MEMBER')).status).toBe(403);
    expect(memberRow(ID.wsA, USERS.adminA)?.role).toBe('ADMIN');
  });

  it('MEMBER y GUEST no pueden cambiar roles → 403', async () => {
    expect((await patch(USERS.memberA, USERS.guestA, 'MEMBER')).status).toBe(403);
    expect((await patch(USERS.guestA, USERS.guestA, 'MEMBER')).status).toBe(403);
    expect(memberRow(ID.wsA, USERS.guestA)?.role).toBe('GUEST');
  });

  it('el único OWNER no puede degradarse → 403 y sigue OWNER', async () => {
    const res = await patch(USERS.ownerA, USERS.ownerA, 'ADMIN');
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Cannot remove last OWNER');
    expect(memberRow(ID.wsA, USERS.ownerA)?.role).toBe('OWNER');
  });

  it('con dos OWNER activos, un OWNER puede degradar al otro', async () => {
    fakeDb.tables.workspaceMember.push({
      id: ID.memberOwner2, workspace_id: ID.wsA, user_id: USERS.newcomer, role: 'OWNER', is_active: true,
    });
    expect((await patch(USERS.ownerA, USERS.newcomer, 'ADMIN')).status).toBe(200);
    expect(memberRow(ID.wsA, USERS.newcomer)?.role).toBe('ADMIN');
  });

  it('objetivo inexistente, inactivo o de otro workspace → 404 sin cambios', async () => {
    expect((await patch(USERS.ownerA, ID.missing, 'MEMBER')).status).toBe(404);
    expect((await patch(USERS.ownerA, USERS.formerA, 'GUEST')).status).toBe(404);
    expect((await patch(USERS.ownerA, USERS.adminB, 'GUEST')).status).toBe(404);
    expect(memberRow(ID.wsB, USERS.adminB)?.role).toBe('ADMIN');
  });

  it('un ADMIN de otro workspace no puede cambiar roles en ws A → 403', async () => {
    expect((await patch(USERS.adminB, USERS.memberA, 'GUEST')).status).toBe(403);
    expect(memberRow(ID.wsA, USERS.memberA)?.role).toBe('MEMBER');
  });

  it('COMPORTAMIENTO ACTUAL: rol inválido → 403 (en POST el mismo caso da 400)', async () => {
    expect((await patch(USERS.ownerA, USERS.memberA, 'admin')).status).toBe(403);
    expect((await patch(USERS.ownerA, USERS.memberA, undefined)).status).toBe(403);
    expect(memberRow(ID.wsA, USERS.memberA)?.role).toBe('MEMBER');
  });
});

describe('Members - DELETE (desactivar miembro)', () => {
  const remove = (user: string, target: string, ws = ID.wsA) =>
    api('DELETE', `/api/workspaces/${ws}/members/${target}`, { user });

  it('OWNER desactiva a un MEMBER (soft delete) y el miembro pierde el acceso', async () => {
    const res = await remove(USERS.ownerA, USERS.memberA);
    expect(res.status).toBe(200);
    expect(memberRow(ID.wsA, USERS.memberA)?.is_active).toBe(false);
    expect((await api('GET', `/api/workspaces/${ID.wsA}/projects`, { user: USERS.memberA })).status).toBe(403);
  });

  it('OWNER puede desactivar a un ADMIN', async () => {
    expect((await remove(USERS.ownerA, USERS.adminA)).status).toBe(200);
    expect(memberRow(ID.wsA, USERS.adminA)?.is_active).toBe(false);
  });

  it('ADMIN desactiva a un GUEST', async () => {
    expect((await remove(USERS.adminA, USERS.guestA)).status).toBe(200);
    expect(memberRow(ID.wsA, USERS.guestA)?.is_active).toBe(false);
  });

  it('ADMIN no puede desactivar al OWNER ni a sí mismo → 403', async () => {
    expect((await remove(USERS.adminA, USERS.ownerA)).status).toBe(403);
    expect((await remove(USERS.adminA, USERS.adminA)).status).toBe(403);
    expect(memberRow(ID.wsA, USERS.ownerA)?.is_active).toBe(true);
    expect(memberRow(ID.wsA, USERS.adminA)?.is_active).toBe(true);
  });

  it('el único OWNER no puede desactivarse → 403', async () => {
    const res = await remove(USERS.ownerA, USERS.ownerA);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Cannot remove last OWNER');
    expect(memberRow(ID.wsA, USERS.ownerA)?.is_active).toBe(true);
  });

  it('COMPORTAMIENTO ACTUAL: MEMBER y GUEST no pueden salir del workspace por sí mismos → 403', async () => {
    expect((await remove(USERS.memberA, USERS.memberA)).status).toBe(403);
    expect((await remove(USERS.guestA, USERS.guestA)).status).toBe(403);
    expect(memberRow(ID.wsA, USERS.memberA)?.is_active).toBe(true);
  });

  it('objetivo inexistente, ya inactivo o de otro workspace → 404 sin cambios', async () => {
    expect((await remove(USERS.ownerA, ID.missing)).status).toBe(404);
    expect((await remove(USERS.ownerA, USERS.formerA)).status).toBe(404);
    expect((await remove(USERS.ownerA, USERS.adminB)).status).toBe(404);
    expect(memberRow(ID.wsB, USERS.adminB)?.is_active).toBe(true);
  });

  it('un ADMIN de otro workspace no puede desactivar miembros de ws A → 403', async () => {
    expect((await remove(USERS.adminB, USERS.guestA)).status).toBe(403);
    expect(memberRow(ID.wsA, USERS.guestA)?.is_active).toBe(true);
  });
});

// ==========================================
// 8b. Contrato del schema: ids UUID, priority y workspace_id del issue
// ==========================================
// Regla: un id con formato inválido recibe EXACTAMENTE la misma respuesta que un
// UUID válido inexistente, y nunca se envía a la base (la base simulada lanza
// P2007 como PostgreSQL si llega uno; el handler respondería 500).

describe('Ids con formato inválido → misma respuesta que un id inexistente', () => {
  const expectSame = async (
    method: string,
    malformedPath: string,
    missingPath: string,
    options: { user: string; body?: unknown; malformedBody?: unknown }
  ) => {
    const malformed = await api(method, malformedPath, { user: options.user, body: options.malformedBody ?? options.body });
    const missing = await api(method, missingPath, { user: options.user, body: options.body });
    expect(malformed.status).not.toBe(500);
    expect(malformed.status).toBe(missing.status);
    expect(malformed.body).toEqual(missing.body);
    return malformed;
  };
  const p = `/api/workspaces/${ID.wsA}/projects`;

  it('workspaceId → 403 (como un workspace del que no se es miembro)', async () => {
    const res = await expectSame('GET', `/api/workspaces/${MALFORMED}/projects`, `/api/workspaces/${ID.missing}/projects`, {
      user: USERS.memberA,
    });
    expect(res.status).toBe(403);
  });

  it('projectId en projects, statuses e issues', async () => {
    expect((await expectSame('GET', `${p}/${MALFORMED}`, `${p}/${ID.missing}`, { user: USERS.memberA })).status).toBe(404);
    expect((await expectSame('GET', `${p}/${MALFORMED}/statuses`, `${p}/${ID.missing}/statuses`, { user: USERS.memberA })).status).toBe(404);
    expect((await expectSame('GET', `${p}/${MALFORMED}/issues`, `${p}/${ID.missing}/issues`, { user: USERS.memberA })).status).toBe(404);
    expect(
      (await expectSame('GET', `${p}/${MALFORMED}/issues/${ID.issueA1}`, `${p}/${ID.missing}/issues/${ID.issueA1}`, { user: USERS.memberA })).status
    ).toBe(403);
  });

  it('statusId e issueId en GET, PATCH y DELETE', async () => {
    const s = `${p}/${ID.projA}/statuses`;
    const i = `${p}/${ID.projA}/issues`;
    expect((await expectSame('GET', `${s}/${MALFORMED}`, `${s}/${ID.missing}`, { user: USERS.memberA })).status).toBe(404);
    expect((await expectSame('PATCH', `${s}/${MALFORMED}`, `${s}/${ID.missing}`, { user: USERS.adminA, body: { name: 'X' } })).status).toBe(404);
    expect((await expectSame('DELETE', `${s}/${MALFORMED}`, `${s}/${ID.missing}`, { user: USERS.adminA })).status).toBe(404);
    expect((await expectSame('GET', `${i}/${MALFORMED}`, `${i}/${ID.missing}`, { user: USERS.memberA })).status).toBe(404);
    expect((await expectSame('PATCH', `${i}/${MALFORMED}`, `${i}/${ID.missing}`, { user: USERS.memberA, body: { title: 'X' } })).status).toBe(404);
    expect((await expectSame('DELETE', `${i}/${MALFORMED}`, `${i}/${ID.missing}`, { user: USERS.ownerA })).status).toBe(404);
  });

  it('userId de members (PATCH, DELETE) y user_id del body (POST)', async () => {
    const m = `/api/workspaces/${ID.wsA}/members`;
    expect((await expectSame('PATCH', `${m}/${MALFORMED}`, `${m}/${ID.missing}`, { user: USERS.ownerA, body: { role: 'MEMBER' } })).status).toBe(404);
    expect((await expectSame('DELETE', `${m}/${MALFORMED}`, `${m}/${ID.missing}`, { user: USERS.ownerA })).status).toBe(404);
    expect(
      (await expectSame('POST', m, m, { user: USERS.ownerA, body: { user_id: ID.missing }, malformedBody: { user_id: MALFORMED } })).status
    ).toBe(404);
  });

  it('ids del body al crear y editar issues → 400 del campo, sin crear nada', async () => {
    const before = fakeDb.tables.issue.length;
    for (const field of ['status_id', 'assignee_id', 'parent_issue_id', 'epic_id']) {
      const create = await expectSame('POST', `${p}/${ID.projA}/issues`, `${p}/${ID.projA}/issues`, {
        user: USERS.adminA,
        body: { title: 'T', [field]: ID.missing },
        malformedBody: { title: 'T', [field]: MALFORMED },
      });
      expect(create.status).toBe(400);
      const patch = await expectSame('PATCH', `${p}/${ID.projA}/issues/${ID.issueA1}`, `${p}/${ID.projA}/issues/${ID.issueA1}`, {
        user: USERS.adminA,
        body: { [field]: ID.missing },
        malformedBody: { [field]: MALFORMED },
      });
      expect(patch.status).toBe(400);
    }
    expect(fakeDb.tables.issue.length).toBe(before);
  });

  it('filtros por id en GET issues → lista vacía (200), igual que un id inexistente', async () => {
    for (const field of ['status_id', 'assignee_id', 'parent_issue_id']) {
      const res = await expectSame('GET', `${p}/${ID.projA}/issues?${field}=${MALFORMED}`, `${p}/${ID.projA}/issues?${field}=${ID.missing}`, {
        user: USERS.memberA,
      });
      expect(res.status).toBe(200);
      expect(res.body.issues).toEqual([]);
      expect(res.body.total).toBe(0);
    }
    // Un filtro válido sigue funcionando.
    const ok = await api('GET', `${p}/${ID.projA}/issues?status_id=${ID.statusA}`, { user: USERS.memberA });
    expect(ok.status).toBe(200);
  });
});

describe('Issues - contrato de priority (low | medium | high | urgent)', () => {
  const issues = `/api/workspaces/${ID.wsA}/projects/${ID.projA}/issues`;
  const created = (res: ApiResponse) => issueRow((res.body.issue as { id: string }).id);

  it('POST sin priority o vacía → "medium"; valor del contrato → se guarda', async () => {
    expect(created(await api('POST', issues, { user: USERS.memberA, body: { title: 'a' } }))?.priority).toBe('medium');
    expect(created(await api('POST', issues, { user: USERS.memberA, body: { title: 'b', priority: '' } }))?.priority).toBe('medium');
    for (const priority of ['low', 'medium', 'high', 'urgent']) {
      const res = await api('POST', issues, { user: USERS.memberA, body: { title: priority, priority } });
      expect(res.status).toBe(201);
      expect(created(res)?.priority).toBe(priority);
    }
  });

  it('POST con priority fuera del contrato → 400 y no se crea', async () => {
    const before = fakeDb.tables.issue.length;
    for (const priority of ['critical', 'HIGH', 3, ['high']]) {
      const res = await api('POST', issues, { user: USERS.memberA, body: { title: 'x', priority } });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Invalid priority');
    }
    expect(fakeDb.tables.issue.length).toBe(before);
  });

  it('PATCH con priority inválida o null → 400 sin cambios; válida → 200', async () => {
    const url = `${issues}/${ID.issueA1}`;
    for (const priority of ['critical', null, 7]) {
      const res = await api('PATCH', url, { user: USERS.memberA, body: { priority } });
      expect(res.status).toBe(400);
      expect(issueRow(ID.issueA1)?.priority).toBe('medium');
    }
    const ok = await api('PATCH', url, { user: USERS.memberA, body: { priority: 'urgent' } });
    expect(ok.status).toBe(200);
    expect(issueRow(ID.issueA1)?.priority).toBe('urgent');
  });
});

describe('Issues - workspace_id (FK compuesta con project)', () => {
  it('POST guarda el workspace_id del proyecto (no uno enviado en el body)', async () => {
    const res = await api('POST', `/api/workspaces/${ID.wsA}/projects/${ID.projA}/issues`, {
      user: USERS.memberA,
      body: { title: 'ws', workspace_id: ID.wsB },
    });
    expect(res.status).toBe(201);
    expect(issueRow((res.body.issue as { id: string }).id)?.workspace_id).toBe(ID.wsA);
  });
});

// ==========================================
// 9. Validación de consultas Prisma (debe ser el ÚLTIMO bloque del archivo)
// ==========================================
// La base en memoria acepta cualquier forma de consulta, así que no detecta
// argumentos que Prisma rechaza (p. ej. un orderBy con dos claves en un objeto).
// Aquí se reenvía cada consulta registrada durante los tests anteriores al
// Prisma Client REAL apuntado a un host inalcanzable: si la consulta es válida,
// Prisma intenta conectarse y falla con P1001; si es inválida, falla ANTES con
// PrismaClientValidationError. No hay conexión a ninguna base de datos.
// SQL crudo ($queryRawUnsafe) no se valida aquí: Prisma no lo analiza.
// Vitest ejecuta los bloques de un archivo en orden; filtrar con -t deja
// el registro vacío y este test falla a propósito.

describe('Validación de consultas Prisma (cliente real, sin base de datos)', () => {
  it('todas las consultas que emiten los handlers son válidas para el Prisma Client generado', async () => {
    process.env.DATABASE_URL = 'postgresql://validation:validation@127.0.0.1:1/none';
    const actual = await vi.importActual<{ default: unknown }>('@taskflow/db');
    const real = actual.default as Record<string, Record<string, (args: unknown) => Promise<unknown>>> & {
      $disconnect: () => Promise<void>;
    };

    const unique = new Map<string, { model: string; method: string; args: unknown }>();
    for (const call of fakeDb.calls) unique.set(JSON.stringify(call), call);
    expect(unique.size).toBeGreaterThan(0);

    const silence = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const invalid: string[] = [];
    try {
      for (const { model, method, args } of unique.values()) {
        try {
          await real[model][method](args);
          invalid.push(`${model}.${method}: no falló (¿hubo conexión?)`);
        } catch (error) {
          const e = error as { code?: string; constructor: { name: string }; message?: string };
          if (e.code !== 'P1001') {
            const reason = String(e.message).split('\n').filter(Boolean).slice(-1)[0];
            invalid.push(`${model}.${method} → ${e.constructor.name}: ${reason}`);
          }
        }
      }
    } finally {
      silence.mockRestore();
      await real.$disconnect().catch(() => undefined);
    }
    expect(invalid).toEqual([]);
  }, 120_000);
});
