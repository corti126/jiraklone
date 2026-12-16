# Staging de JiraKlone

**Estado (16/12/2026): preparado en el repositorio, sin crear.** No existe un proyecto Supabase de staging
ni servicios de staging en Vercel o Render. Crear cualquiera de ellos requiere autorización del dueño.

El objetivo es un entorno completamente separado de producción para probar Auth, RLS, CORS, variables y el
E2E autenticado con datos descartables.

## Opción recomendada: Supabase de staging + web y API locales

Es la que ya soporta el repo (`npm run test:e2e:staging`) y no cuesta nada más que un segundo proyecto
Supabase gratuito. Web y API corren en tu máquina contra el Supabase de staging. Prueba todo lo que
importa (Auth real, JWKS real, RLS y grants reales, migraciones reales) salvo el build de Vercel/Render.

Una opción más completa (web en Vercel Preview y API en un segundo servicio de Render) está al final, como
paso opcional.

## Paso a paso (lo hacés vos; cada paso marcado ⚠ es una operación externa)

1. ⚠ **Crear el proyecto** en el panel de Supabase: nombre `jiraklone-staging`, plan Free, la misma región
   que producción. Anotar el project ref (20 caracteres) y guardar la contraseña de `postgres` en tu
   gestor de contraseñas.
2. ⚠ **Auth → URL Configuration:** Site URL `http://localhost:3000`, Redirect URLs `http://localhost:3000`.
   **Auth → Providers → Email:** "Confirm email" activado. **Anonymous sign-ins:** desactivado.
3. ⚠ **Crear el rol de la API.** En el SQL Editor de staging, ejecutar
   `packages/db/scripts/operaciones/01-crear-rol-taskflow-api.sql` y después definir la contraseña sin
   escribirla en archivos (`\password taskflow_api` desde psql, o `ALTER ROLE ... PASSWORD` en el SQL
   Editor y luego cerrar la pestaña).
4. ⚠ **Migración 0001 en staging** (no en producción). En una terminal nueva:
   ```powershell
   $env:MIGRATE_DATABASE_URL = Read-Host "URL de postgres de STAGING (Supavisor, modo sesión 5432)"
   cd packages\db
   npx prisma migrate status
   npx prisma migrate deploy
   npx prisma migrate status
   Remove-Item Env:MIGRATE_DATABASE_URL
   ```
   Antes de pegar la URL, comprobá que el host contiene el ref de **staging**. `prisma.config.ts` rechaza
   que la URL use `taskflow_api` o que coincida con `DATABASE_URL`.
5. ⚠ **Cuenta de prueba:** registrarla desde la app local apuntada a staging (paso 6) o crearla en
   Auth → Users con "Auto Confirm User". Usar un email solo para pruebas.
6. **Archivo local** (ignorado por git):
   ```powershell
   copy e2e\.env.staging.example e2e\.env.staging.local
   ```
   Completar `SUPABASE_PROJECT_REF`, `DATABASE_URL` (rol `taskflow_api` de staging),
   `NEXT_PUBLIC_SUPABASE_URL` (`https://<ref>.supabase.co`), `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
   `E2E_EMAIL` y `E2E_PASSWORD`.
7. **Correr el E2E** (puertos 3000 y 5000 libres):
   ```powershell
   npm run test:e2e:staging
   ```
   La config aborta antes de levantar nada si el ref es el de producción, si la URL de Supabase no
   coincide con el ref, si `DATABASE_URL` no contiene el ref de staging o si web/API no son localhost.

## Qué se verifica en staging

| Punto | Cómo |
|---|---|
| Issuer y JWKS | La API deriva ambos de `SUPABASE_PROJECT_REF`; un login real tiene que pasar `/api/auth/me` |
| Database URL | `DATABASE_URL` con `taskflow_api`; `node packages/db/scripts/operaciones/supabase.mjs` **no** se usa en staging porque lee los `.env` de producción |
| RLS y grants | Con la anon key de staging, `GET https://<ref>.supabase.co/rest/v1/issue` debe devolver error de permisos, no filas |
| CORS | `CORS_ALLOWED_ORIGINS=http://localhost:3000`; desde otro origen el navegador bloquea la respuesta |
| Site URL y redirects | El email de confirmación de una cuenta nueva tiene que llevar a `http://localhost:3000` |
| Cookies y sesión | supabase-js guarda la sesión en `localStorage` del navegador (no hay cookies propias); probar recarga, logout y expiración |
| Flujos autenticados | `flujo-principal`, `ajustes-proyecto`, `issue-drawer` y `miembros-labels` contra datos reales |

## Limpieza

Cada corrida crea workspaces "E2E …" y "Ajustes E2E …" de la cuenta de prueba (no hay endpoint para
borrar workspaces). En staging se pueden borrar desde el SQL Editor filtrando por nombre y por el id de la
cuenta de prueba, o recrear el proyecto. Nunca hacerlo en producción.

## Opcional: staging desplegado

- ⚠ Render: segundo servicio desde `render.yaml` con otro nombre, `SUPABASE_PROJECT_REF` de staging,
  `DATABASE_URL` de staging y `CORS_ALLOWED_ORIGINS` con la URL de preview de Vercel.
- ⚠ Vercel: variables de entorno del entorno **Preview** con la URL de la API de staging y el Supabase
  de staging; agregar esa URL de preview a Redirect URLs de Supabase staging.
- Riesgo: si las variables de Preview quedan apuntando a producción, un deploy de preview escribiría en
  la base real. Revisar los tres `NEXT_PUBLIC_*` antes de cada preview.
