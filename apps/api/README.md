# TaskFlow - Express API Backend (OBLIGATORIO)

## Arquitectura

- **Express v5.3+** REST backend separado
- JWT validation de Supabase Auth en middleware
- RLS policies segunda capa en PostgreSQL
- Prisma ORM para acceso a datos

## Flujo Autorizado

1. Frontend Next.js llama API Express (`/api/*`)
2. Express valida JWT de Supabase Auth
3. Verifica permissions y memberships
4. Prisma consulta PostgreSQL (RLS aplica)
5. Respuesta devuelta a frontend

## Rutas Principales (TBD)

- `/api/projects` - CRUD proyectos
- `/api/issues` - CRUD issues
- `/api/auth` - Webhooks supabase
