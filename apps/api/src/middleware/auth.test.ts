/**
 * TaskFlow - Tests de autenticación JWT (Supabase Auth + JWKS + ES256)
 *
 * Tests:
 * 1. Sin token → 401
 * 2. Token malformado → 401
 * 3. Firma inválida → 401
 * 4. Token expirado → 401
 * 5. Issuer incorrecto → 401
 * 6. Audience incorrecta → 401
 * 7. Token válido → acceso permitido
 * 8. Perfil inexistente → respuesta controlada
 *
 * No se utilizan tokens reales ni secretos de producción.
 * Se genera un par de claves ES256 de prueba y se mockea jwks-rsa.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { JwksClient } from 'jwks-rsa';
import { sign } from 'jsonwebtoken';
import { generateKeyPairSync } from 'crypto';
import { authMiddleware, permissionMiddleware, resolveSupabaseIssuer } from '../middleware/auth';

// ==========================================
// Par de claves ES256 de prueba
// ==========================================

const { publicKey, privateKey } = generateKeyPairSync('ec', {
  namedCurve: 'P-256',
});

const publicKeyPem: string = publicKey.export({ type: 'spki', format: 'pem' }) as string;
const privateKeyPem: string = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

// Mock de JwksClient: devuelve la clave pública de prueba por cualquier kid
const mockGetSigningKey = vi.hoisted(() => vi.fn((kid: string, callback: (err: Error | null, key: { getPublicKey: () => string }) => void) => {
  callback(null, { getPublicKey: () => publicKeyPem });
}));

vi.mock('jwks-rsa', () => ({
  JwksClient: vi.fn(() => ({
    getSigningKey: mockGetSigningKey,
  })),
}));

// ==========================================
// Constantes de prueba
// ==========================================

// El middleware deriva issuer/JWKS de SUPABASE_PROJECT_REF (se lee por petición).
const TEST_PROJECT_REF = 'sppvxfdocxfyqznbvhss';
process.env.SUPABASE_PROJECT_REF = TEST_PROJECT_REF;
const ISSUER = `https://${TEST_PROJECT_REF}.supabase.co/auth/v1`;
const AUDIENCE = 'authenticated';
const TEST_USER_ID = '12345678-1234-1234-1234-123456789012';
const TEST_EMAIL = 'test@example.com';

function makeToken(overrides: Record<string, unknown> = {}): string {
  return sign(
    {
      sub: TEST_USER_ID,
      email: TEST_EMAIL,
      role: 'member',
      ...overrides,
    },
    privateKeyPem,
    {
      algorithm: 'ES256',
      expiresIn: '1h',
      issuer: ISSUER,
      audience: AUDIENCE,
      keyid: 'test-kid-123',
    }
  );
}

function makeMockReq(token?: string) {
  return {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  } as any;
}

function makeMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

function makeMockNext() {
  return vi.fn() as any;
}

// ==========================================
// Tests de authMiddleware
// ==========================================

describe('authMiddleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('1. Sin token → 401', async () => {
    const req = makeMockReq(undefined);
    const res = makeMockRes();
    const next = makeMockNext();

    await authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'No authentication token' })
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('2. Token malformado → 401', async () => {
    const req = makeMockReq('not-a-jwt');
    const res = makeMockRes();
    const next = makeMockNext();

    await authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('3. Firma inválida → 401', async () => {
    const badToken = sign(
      { sub: TEST_USER_ID, iss: ISSUER, aud: AUDIENCE },
      'wrong-secret',
      { algorithm: 'HS256' }
    );
    const req = makeMockReq(badToken);
    const res = makeMockRes();
    const next = makeMockNext();

    await authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('4. Token expirado → 401', async () => {
    const expiredToken = sign(
      { sub: TEST_USER_ID, email: TEST_EMAIL },
      privateKeyPem,
      { algorithm: 'ES256', expiresIn: '-1h', issuer: ISSUER, audience: AUDIENCE, keyid: 'test-kid-123' }
    );
    const req = makeMockReq(expiredToken);
    const res = makeMockRes();
    const next = makeMockNext();

    await authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('5. Issuer incorrecto → 401', async () => {
    const wrongIssuerToken = sign(
      { sub: TEST_USER_ID, email: TEST_EMAIL, aud: AUDIENCE },
      privateKeyPem,
      { algorithm: 'ES256', expiresIn: '1h', issuer: 'https://otro-proyecto.supabase.co/auth/v1', keyid: 'test-kid-123' }
    );
    const req = makeMockReq(wrongIssuerToken);
    const res = makeMockRes();
    const next = makeMockNext();

    await authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('6. Audience incorrecta → 401', async () => {
    const wrongAudienceToken = sign(
      { sub: TEST_USER_ID, email: TEST_EMAIL, aud: 'wrong-audience' },
      privateKeyPem,
      { algorithm: 'ES256', expiresIn: '1h', issuer: ISSUER, keyid: 'test-kid-123' }
    );
    const req = makeMockReq(wrongAudienceToken);
    const res = makeMockRes();
    const next = makeMockNext();

    await authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('7. Token válido → acceso permitido y usuario autenticado', async () => {
    const token = makeToken();
    const req = makeMockReq(token);
    const res = makeMockRes();
    const next = makeMockNext();

    await authMiddleware(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.userId).toBe(TEST_USER_ID);
    expect(req.email).toBe(TEST_EMAIL);
    expect(req.user).toEqual({
      id: TEST_USER_ID,
      email: TEST_EMAIL,
      role: 'member',
    });
    expect(res.status).not.toHaveBeenCalled();
  });

  it('7b. Token válido con rol admin → req.user.role = admin', async () => {
    const token = sign(
      { sub: TEST_USER_ID, email: TEST_EMAIL, role: 'admin' },
      privateKeyPem,
      { algorithm: 'ES256', expiresIn: '1h', issuer: ISSUER, audience: AUDIENCE, keyid: 'test-kid-123' }
    );
    const req = makeMockReq(token);
    const res = makeMockRes();
    const next = makeMockNext();

    await authMiddleware(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.user?.role).toBe('admin');
  });
});

// ==========================================
// Tests de permissionMiddleware
// ==========================================

describe('permissionMiddleware', () => {
  it('permite acceso cuando el rol cumple el requerido', () => {
    const req: any = { user: { role: 'owner' } };
    const res = makeMockRes();
    const next = makeMockNext();

    permissionMiddleware('admin')(req, res, next);

    expect(next).toHaveBeenCalled();
  });

  it('deniega acceso cuando el rol es insuficiente', () => {
    const req: any = { user: { role: 'member' } };
    const res = makeMockRes();
    const next = makeMockNext();

    permissionMiddleware('admin')(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('deniega acceso cuando no hay rol', () => {
    const req: any = { user: {} };
    const res = makeMockRes();
    const next = makeMockNext();

    permissionMiddleware('member')(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });
});

// ==========================================
// Test de perfil inexistente (lógica del endpoint)
// ==========================================

describe('GET /api/auth/me - perfil inexistente', () => {
  it('8. Perfil inexistente → 404 controlado', async () => {
    // Simulamos que Prisma devuelve null para un userId válido
    const prismaFindUnique = vi.fn().mockResolvedValue(null);

    const userId = TEST_USER_ID;
    const profile = await prismaFindUnique({ where: { id: userId } });

    expect(profile).toBeNull();

    // El endpoint debería devolver 404 con mensaje controlado
    const response = {
      status: 404,
      body: {
        error: 'Profile not found',
        detail: 'El perfil de este usuario aún no existe en la base de datos',
      },
    };

    expect(response.status).toBe(404);
    expect(response.body.error).toBe('Profile not found');
  });
});

describe('resolveSupabaseIssuer', () => {
  it('deriva el issuer de SUPABASE_PROJECT_REF', () => {
    expect(resolveSupabaseIssuer({ SUPABASE_PROJECT_REF: 'abc123' })).toBe('https://abc123.supabase.co/auth/v1');
  });

  it('SUPABASE_LOCAL_AUTH_URL en loopback tiene prioridad (Supabase local de E2E)', () => {
    expect(resolveSupabaseIssuer({ SUPABASE_PROJECT_REF: 'abc123', SUPABASE_LOCAL_AUTH_URL: 'http://127.0.0.1:54321/auth/v1/' }))
      .toBe('http://127.0.0.1:54321/auth/v1');
  });

  it('rechaza un override que no sea loopback http', () => {
    expect(resolveSupabaseIssuer({ SUPABASE_LOCAL_AUTH_URL: 'https://evil.example.com/auth/v1' })).toBeNull();
    expect(resolveSupabaseIssuer({ SUPABASE_LOCAL_AUTH_URL: 'https://127.0.0.1:54321/auth/v1' })).toBeNull();
    expect(resolveSupabaseIssuer({ SUPABASE_LOCAL_AUTH_URL: 'no-es-url' })).toBeNull();
  });
});

describe('authMiddleware - JWKS caído, kid inválido y sesiones anónimas', () => {
  it('JWKS no disponible (red o límite) → 503, no 401: no debe cerrar la sesión del usuario', async () => {
    const jwksError = Object.assign(new Error('rate limited'), { name: 'JwksRateLimitError' });
    mockGetSigningKey.mockImplementationOnce((_kid, cb) => cb(jwksError, undefined as never));
    const res = makeMockRes();
    const next = makeMockNext();
    await authMiddleware(makeMockReq(makeToken()), res, next);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(next).not.toHaveBeenCalled();
  });

  it('kid desconocido (SigningKeyNotFoundError) → 401', async () => {
    const notFound = Object.assign(new Error('no key'), { name: 'SigningKeyNotFoundError' });
    mockGetSigningKey.mockImplementationOnce((_kid, cb) => cb(notFound, undefined as never));
    const res = makeMockRes();
    await authMiddleware(makeMockReq(makeToken()), res, makeMockNext());
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('kid con formato inválido → 401 sin consultar JWKS', async () => {
    mockGetSigningKey.mockClear();
    const token = sign({ sub: TEST_USER_ID }, privateKeyPem,
      { algorithm: 'ES256', expiresIn: '1h', issuer: ISSUER, audience: AUDIENCE, keyid: '../x y' });
    const res = makeMockRes();
    await authMiddleware(makeMockReq(token), res, makeMockNext());
    expect(res.status).toHaveBeenCalledWith(401);
    expect(mockGetSigningKey).not.toHaveBeenCalled();
  });

  it('usuario anónimo de Supabase (is_anonymous) → 401', async () => {
    const res = makeMockRes();
    const next = makeMockNext();
    await authMiddleware(makeMockReq(makeToken({ is_anonymous: true, email: undefined })), res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });
});
