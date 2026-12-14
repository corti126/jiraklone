# Guía de Seguridad Estricta: Gestión de Credenciales (TaskFlow + Supabase)

## 1. Supabase Client SDK - Diferenciación de Claves

### publishableKey (anon/public)
```typescript
import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.SUPABASE_URL
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY  // publishableKey

const publicClient = createClient(supabaseUrl, supabseAnonKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
})

// ÚSOS PERMITIDOS:
// ✅ Lectura de datos públicos
// ✅ Login con email/password/ OAuth providers
// ❌ NO para escritura (create/update/delete)
// ❌ NO para admin functions (pg_cron, migrations)
// ❌ NO para RLS bypass
```

### secretKey (service_role) - PENDING USER REVISION
```typescript
const supabaseServiceRole = process.env.SUPABASE_SERVICE_ROLE_KEY  // secretKey

const serviceClient = createClient(supabaseUrl, supabaseServiceRole, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  }
})

// ÚSOS PERMITIDOS:
// ✅ Operaciones de escritura
// ✅ Migrations
// ✅ RLS bypass (solo para operaciones administrativas estrictamente controladas)
// ⚠️ RO TO EXPOSER EN CLIENT-SIDE CÓDIGO
```

### Pattern recomendado en producción:
```typescript
// En backend server.ts
export const getSupabaseClients = () => ({
  public: createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_ANON_KEY
  ),
  service: createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY // NO en production variables
  )
})

// En Prisma: usar connection pooler con credenciales limitadas (ver sección 4)
```

---

## 2. Authentication - Estrategia Session vs BYPASS RLS

### ¿BYPASSRLS es recomendado? ❌ NO

**Razones:**
- BYPASSRLS = bypass de seguridad, no una estrategia legítima
- Compromete la RLS (Row Level Security) diseñada por Supabase
- Crea vulnerabilidad a inyección SQL vía RLS bypass
- Solo usar si es el único camino hacia funciones admin

### Alternativas Legítimas:

#### A. Auth.js con Session Strategy (Recomendado ✅)
```typescript
// auth.ts - NextAuth / Auth.js
import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.SUPABASE_URL
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY  // Suficiente para auth callbacks!

export const authConfig = {
  pages: {
    signIn: '/login',
  },
  providers: [
    EmailPassword({
      async authorize(credentials) {
        // Usar client ANÓN (no service_role) - es suficiente y seguro
        const { data, error } = await supabase.auth.signInWithOtp({
          email: credentials.email,
          options: {
            shouldCreateUser: true,
            data: { ... }
          }
        })
      }
    }),
    // OAuth providers también con client anon
  ]
}

// Hooks de session middleware:
export const auth = createRouteHandler({})
export const authConfig = {...}

// En cada handler inyectar claims del user
```

#### B. Prisma Client + Row Level Security (RLS) en DB
```typescript
// strategy-rls.ts
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: process.env.DATABASE_URL, // Usar connection string normal de Supabase
      provider: 'postgresql',
      // NO usar sessionPoolerString con superuser aquí
    }
  }
})

// El DB user usado por RLS debe tener permisos restringidos (no superuser)
// Ver sección 4 para configuración de Prisma
```

#### C. Middleware Express + Auth Claims Injection
```typescript
// middleware/auth.ts
import { verifyAuthClaims } from '@/auth/claims'

export const authMiddleware = async (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1]
  if (!token) return res.status(401).json({ error: 'No token provided' })

  try {
    // Validar claims del JWT
    const userClaims = await verifyAuthClaims(token, supabaseUrl, supabaseAnonKey)
    
    // Inyectar claims en el contexto
    req.userClaims = {
      userId: userClaims.id,
      projectId: userClaims.project_id?.scope || null,  // scoping opcional
      roles: userClaims.roles
    }
    
    next()
  } catch (error) {
    res.status(403).json({ error: 'Token invalido o expirado' })
  }
}

// Usar en rutas:
app.get('/api/projects/:id', authMiddleware, async (req, res) => {
  // req.userClaims.projectId scopa automáticamente el acceso
  const prisma = new PrismaClient()
  const projects = await prisma.project.findMany({ where: { id: req.params.id } })
})
```

#### D. Auth.js Integration con Scoped Access Tokens
```typescript
// auth-scoped.ts - Auth.js + Supabase integration
import { createClient } from '@supabase/supabase-js'
import { PrismaClient } from '@prisma/client'

const supabaseUrl = process.env.SUPABASE_URL
const anonKey = process.env.SUPABASE_ANON_KEY

// Token scoped a un proyecto específico (opcional para multi-tenant)
const createScopedAuth = async (userId: string, projectId: string | null) => {
  const claims = await supabase.auth.getUser(userId).then(r => r.data.session.user?.raw_user_meta_data)

  return {
    userId,
    projectId: projectId || null,  // scoping opcional
    roles: claims?.roles || []
  }
}
```

---

## 3. JWT Claims - Qué Incluir para RLS Policies

### Datos mínimos requeridos en JWT:
```typescript
interface JWTClaims {
  id: string          // user_id - REQUERIDO para RLS policies
  email: string       // Identificador único del usuario
  aud: string         // aud = app_name (validación de token)
  role?: string       // admin/user/builder (opcional pero recomendado)
  project_id?: string // scoping opcional para multi-tenant
  scopes?: string[]   // ['read', 'write', 'admin'] - RLS policy
  created_at: string  // Timestamps para auditing
}
```

### Claims opcionales según caso de uso:
```typescript
interface JWTCustomClaims extends JWTClaims {
  orgId?: string              // Para estructuras organizativas
  tenantId?: string           // Multi-tenant isolation
  ip_address?: string         // Para auditoría de seguridad
  mfa_verified?: boolean      // Control de acceso por factores
}

// Supabase Auth User con claims custom:
{
  id: 'uuid-user-id'
  aud: 'your-app-name'
  role: 'user'
  created_at: '2024-01-01T00:00:00Z'
  updated_at: '2024-01-01T00:00:00Z'
}

// Extension en Supabase:
/* 
  En tabla auth.users agregar:
  -> custom_fields JSONB con roles y scopes
*/
```

### RLS Policy ejemplo usando claims:
```sql
-- Polity que permite acceso basado en JWT claims
CREATE POLICY "Users can access their own projects"
  ON projects FOR SELECT
  USING (auth.uid() = auth.user_id);

CREATE POLICY "Users can only access scoped projects"
  ON projects FOR ALL
  USING (auth.uid() IN (
    SELECT user_id FROM project_members WHERE project_id = projects.id
  ));
```

---

## 4. Prisma - Configuración de Conexión a Supabase PostgreSQL

### connectionPoolerString vs Postgres Directo

#### A. sessionPoolerString para desarrollo/producción normal ✅
```typescript
// .env (production normal)
DATABASE_URL="postgresql://postgres:YOUR_PASSWORD@host.docker.internal:5432/postgres?connectionLimit=10&idle_timeout=1800"

// En Prisma config:
prisma: {
  datasources: {
    db: {
      url: process.env.DATABASE_URL,
      provider: 'postgresql',
      connectionLimit: 10,  // Para pooler
      idle_timeout: 30  // en minutos
    }
  }
}
```

#### B. Evitar conexión como superuser ⚠️ NO RECOMENDADO
```typescript
// ❌ LO QUE NO HACER (seguridad comprometida)
DATABASE_URL="postgresql://postgres:ADMIN_PASSWORD@host:5432/postgres?sslmode=require"
// Conectado con usuario postgres = superuser

// Problemas:
// - Acceso directo a cualquier tabla sin RLS
// - Posibilidad de bypass de políticas
// - Vulnerable a inyecciones
```

### Configuración Correcta de Prisma + Supabase:

#### Opción 1: Usar conexión directa con usuario restringido
```typescript
// .env (correcto)
DATABASE_URL="postgresql://supabase_db_user:RESTRICTED_PASSWORD@host.docker.internal:5432/postgres?sslmode=require&connectionLimit=10"

// Supabase provee un DB user con permisos limitados para RLS
// No usar el superuser postgres directamente
```

#### Opción 2: Usar connection pooling de Supabase Edge Functions
```typescript
// Si usas Edge Functions en Supabase, usa sessionPoolerString proporcionado
export const DATABASE_URL = process.env.EDGEBASE_DATABASE_URL || 
                          `postgresql://postgres:${process.env.DB_PASSWORD}@host.docker.internal:5432/postgres?connectionLimit=10`

// En production, Supabase recomienda usar el connection pooler interno
```

### Prisma Schema con RLS compatibility:
```prisma
model Project {
  id          String   @id @default(uuid())
  name        String
  ownerId     String   // user_id en auth.users para referencia
  role        String?  // 'owner', 'admin', 'member'
  
  members    Member[]
}

model Member {
  projectId  String
  userId     String    // Link to auth.users.id
  role       String    // Admin/User/Viewer
  
  @@id([projectId, userId])
  
  // RLS Policy en DB:
  // CREATE POLICY "User can access own members" ON members FOR ALL 
  // USING (auth.uid() = auth.users.user_id AND members.userId IN (SELECT id FROM auth.users WHERE email = auth.email()))
}
```

---

## 5. Secrets Management - Environment Variables vs Provider

### Comparación de Opciones:

| Método | Seguridad | Usabilidad | Recomendación |
|--------|-----------|------------|---------------|
| `.env` file | ❌ Baja (git exposure) | ✅ Alta | Solo desarrollo local |
| `process.env` + CI secrets | ⚠️ Media | ✅ Alta | Production - usar con carencia |
| AWS Secrets Manager | ✅ Alta | ⚠️ Media | Enterprise con AWS |
| HashiCorp Vault | ✅ Muy alta | ⚠️ Baja | Enterprise crítico |
| Azure Key Vault | ✅ Alta | ✅ Alta | Azure entornos |
| GCP Secret Manager | ✅ Alta | ✅ Alta | Google Cloud |
| Vercel Secrets | ✅ Media | ✅ Alta | Serverless/Next.js |

### Configuración Recomendada:

#### Local Development (.env):
```bash
# .env.local (no agregar a git)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...  # publishableKey
SUPABASE_SERVICE_ROLE_KEY=eyJhbGci...  # secretKey - SOLO LOCAL DEV

DATABASE_URL="postgresql://supabase_db_user:PASSWORD@host.docker.internal:5432/postgres?sslmode=require&connectionLimit=10"
```

#### Production (CI/CD secrets):
```bash
# GitHub Actions / GitLab CI
- name: Set Secrets
  run: |
    echo "SUPABASE_ANON_KEY=$SUPABASE_ANON_KEY" >> $GITHUB_ENV
    echo "DATABASE_URL=$DATABASE_URL" >> $GITHUB_ENV

# NO commit SUPABASE_SERVICE_ROLE_KEY en production variables
```

#### Vercel (Serverless):
```bash
# vercel.json
{
  "functions": {
    "api/**/*.ts": {
      "maxDuration": 60,
      "memory": 1024
    }
  },
  "env": {
    "SUPABASE_URL": "@SUPABASE_URL",
    "SUPABASE_ANON_KEY": "@SUPABASE_ANON_KEY"
    // NO SUPABASE_SERVICE_ROLE_KEY en production variables de Vercel
  }
}
```

### Vault Integration (si se requiere):
```typescript
// vault.ts - HashiCorp Vault example
export const getVaultSecret = async (secretName: string) => {
  const response = await fetch('https://vault.internal.vault.io/v1/secret/data/prod/' + secretName, {
    method: 'POST',
    headers: {
      'X-Vault-Token': process.env.VAULT_TOKEN,
    }
  })
  
  return JSON.parse(await response.text()).data.data.value
}

// Usar en inicialización de app para rotación automática
```

---

## 6. RLS Strategies - Alternativas Reales (NO BYPASSRLS)

### Strategy A: Prisma Client + Row Level Security en DB ✅ RECOMENDADO
```typescript
// strategy-a.ts - Prisma con RLS nativo de Supabase

import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

// Configuración de RLS en Supabase:
/*
-- En extension PostgreSQL pg_cron o similar
CREATE POLICY "Users can access their projects" ON projects FOR ALL USING (
  auth.uid() IN (SELECT user_id FROM project_members WHERE project_id = projects.id)
) WITH CHECK (
  -- Permitir solo insertar si usuario tiene permiso
  auth.uid() IN (SELECT user_id FROM project_members WHERE project_id = NEW.project_id)
)

-- Para crear:
CREATE POLICY "Users can create own projects" ON projects FOR INSERT 
WITH CHECK (auth.uid() IS NOT NULL)
*/

// En Prisma, usar para operaciones:
export const getProjects = async (userId: string) => {
  return prisma.project.findMany({
    where: {
      id: { in: await getUserProjectIds(userId) } // RLS en DB filtra automáticamente
    },
  })
}

// Ventaja: Seguridad a nivel de base de datos, incluso si backend es comprometido
```

### Strategy B: Middleware Express + Auth Claims Injection ✅ RECOMENDADO PARA EXPRESS/FASTAPI
```typescript
// strategy-b.ts - Middleware con claims injection

import { verifyToken } from '@/auth/token'

export const authMiddleware = async (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1]
  
  if (!token) return res.status(401).json({ error: 'No authorization provided' })
  
  try {
    const decoded = await verifyToken(token, process.env.SUPABASE_URL)
    req.authClaims = {
      userId: decoded.id,
      projectId: decoded.payload.custom_claims?.project_id, // opcional scoping
      scopes: decoded.payload.custom_claims?.scopes || ['read']
    }
    next()
  } catch (error) {
    res.status(401).json({ error: 'Token inválido o expirado' })
  }
}

// Usar en rutas:
app.get('/api/projects', authMiddleware, async (req, res) => {
  // req.authClaims.userId usado para RLS queries
  const projects = await prisma.project.findMany({
    where: {
      id: { in: await getAccessibleProjectIds(req.authClaims.userId) } // Opcional scoping
    },
  })
})

// Para JWT con Supabase Auth:
// En login callback, crear token custom:
const createJWT = (session: Session) => {
  return new Promise((resolve) => {
    const jwtClient = new jose.SignJWT({ 
      ...session.user, 
      project_id: session.user.project_scoped ? session.user.project_id : null 
    })
    
    // Usar supabase auth para crear token con claims custom
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('24h')  // Token short-lived (24h máximo)
    .sign(textEncoder.encode(process.env.JWT_SECRET))
    
    resolve(jwt)
  })
}
```

### Strategy C: Auth.js + Scoped Access Tokens ✅ RECOMENDADO PARA NEXT/REACT
```typescript
// strategy-c.ts - Auth.js + Supabase integración

import { createClient } from '@supabase/supabase-js'
import NextAuth from 'next-auth'

const supabaseUrl = process.env.SUPABASE_URL!
const anonKey = process.env.SUPABASE_ANON_KEY!  // publishableKey Suficiente

export const authOptions = {
  pages: { signIn: '/login' },
  providers: [
    EmailPassword({
      async authorize(credentials) {
        const supabase = createClient(supabaseUrl, anonKey)
        // Usar solo client ANON para auth callbacks - seguro!
        const { data } = await supabase.auth.signInWithOtp({
          email: credentials.email as string,
          options: { shouldCreateUser: true }
        })
        return data.user ? { id: data.user.id, name: data.user.email } : null
      }
    }),
  ],
  callbacks: {
    session: async ({ token, session }) => {
      // Inyectar claims del user en session para RLS
      if (token.sub && token.role) {
        session.user = {
          ...session.user,
          userId: token.sub,
          role: token.role,  // Custom claim
          projectId: token.project_id, // Opcional scoping
        }
      }
      return session
    },
    authorized: async ({ auth: { user }, req }) => {
      // Control de acceso middleware para Next.js App Router
      if (!user) return false
      const claims = req.auth?.claims  // Claims del JWT
      return true  // Dejar pasar si claims son válidos
    }
  }
}

export default authOptions

// Usar en componentes:
'use client'

import { useSession } from 'next-auth/react'

function ProjectList() {
  const session = useSession()
  
  if (session.data?.user.role !== 'owner') {
    // Solo owner puede ver todos los proyectos
    const projects = /* queries filtradas por RLS */
  }
}
```

### Comparación de Estrategias:

| Strategy | Caso de Uso | Seguridad | Complejidad | Recomendado Para |
|----------|-------------|-----------|--------------|------------------|
| A - Prisma + RLS DB | Aplicaciones backend tradicionales | ⭐⭐⭐⭐⭐ | Media | Next.js API routes, Express/Node backend |
| B - Middleware Claims | Microservicios REST | ⭐⭐⭐⭐ | Baja | Next.js App Router, Express/Node |
| C - Auth.js Scoped | SPA React/Next.js frontend + backend | ⭐⭐⭐⭐⭐ | Alta | Frontend React con Auth.js |

---

## Resumen Ejecutivo - Decisiones Rápidas

### Para empezar hoy mismo:

1. **Credenciales**: Usar `publishableKey` en client-side, `secretKey` solo en server
2. **Auth**: Auth.js con strategy session (Strategy C) o Prisma + RLS (Strategy A)
3. **JWT Claims**: `id`, `email`, `aud`, opcional `role`/`project_id` para scoping
4. **Prisma**: Usar connection string normal de Supabase con user restringido (NO superuser)
5. **Secrets**: `.env.local` para dev, CI secrets para prod (HashiCorp Vault si es enterprise)
6. **RLS Strategy**: 
   - Desarrollo: Strategy A (Prisma + RLS nativo)
   - Producción multi-tenant: Strategy C (Auth.js + scoped tokens)
   - Microservicios: Strategy B (Middleware con claims injection)

### PENDING USER REVISION: secretKey usage en production

**DECISIÓN REQUERIDA:** ¿Usar `SUPABASE_SERVICE_ROLE_KEY` en variables de entorno de producción?

- **SÍ**: Solo si tienes controles estrictos (IP allowlist, logging, monitoring)
- **NO**: Usar Prisma + RLS nativo de Supabase para todas las operaciones

**Recomendación oficial:** NO exponer secretKey en production sin justificación técnica y controles adicionales.
