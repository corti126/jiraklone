# E2E autenticado contra Supabase local

El E2E autenticado (`flujo-principal.spec.ts`) crea workspaces, proyectos e issues. Para no escribir en
el Supabase de producción corre contra un Supabase local en Docker (Supabase CLI, `supabase/config.jsonc`).

## Desde cero
1. Instalar y abrir Docker Desktop (Windows: menú Inicio → Docker Desktop). Esperar a que diga
   "Engine running"; `docker info` debe responder sin error.
2. `npm install` en la raíz (instala el CLI `supabase` como devDependency).
3. Cerrar cualquier `npm run dev` de web o API (puertos 3000 y 5000 libres).
4. `npm run e2e:local:setup`: la primera vez descarga las imágenes de Supabase (varios minutos).
5. `npm run test:e2e:local`.

Para empezar con la base vacía: `npx supabase stop --no-backup` y volver al paso 4.

## Uso diario
```powershell
npm run e2e:local:setup   # levanta Supabase local, aplica migraciones, crea la cuenta de prueba
npm run test:e2e:local    # levanta web + API contra el stack local y corre Playwright
npm run e2e:local:stop    # apaga los contenedores (los datos quedan en el volumen de Docker)
```

`e2e:local:setup` es idempotente. Genera (ignorados por git):
- `supabase/signing_keys.json`: clave ES256 local; la API solo acepta tokens ES256 verificados por JWKS.
- `e2e/.env.stack.local`: variables de web, API y Playwright (referencia: `e2e/.env.stack.example`).

## Cómo se aísla de producción
- `playwright.local.config.ts` carga solo `e2e/.env.stack.local` (no `e2e/.env`), que pisa las variables
  del proceso, y aborta si alguna URL no es `localhost`/`127.0.0.1`.
- Web y API se levantan siempre nuevas (`reuseExistingServer: false`): un servidor abierto a mano leería
  `apps/web/.env.local` y `apps/api/.env`, que apuntan a producción. Si los puertos 3000/5000 están
  ocupados, Playwright falla en vez de reutilizarlos.
- Next.js y dotenv no pisan variables que ya están en el entorno, así que ganan las del stack local.
- La API acepta `SUPABASE_LOCAL_AUTH_URL` como issuer solo si es `http://` a loopback (ver
  `resolveSupabaseIssuer` en `apps/api/src/middleware/auth.ts`); en cualquier otro caso usa
  `SUPABASE_PROJECT_REF` como siempre.
- Además aborta si cualquier variable que heredan web, API y tests contiene el ref de producción
  (leído de `apps/api/.env` y `apps/web/.env.local`) o un host `supabase.co`/`supabase.com`.
- Con la config normal (`npm run test:e2e`) se quitan siempre `E2E_EMAIL`, `E2E_PASSWORD` y
  `E2E_REGISTER_EMAIL`: las pruebas autenticadas quedan omitidas aunque estén en el shell o en `e2e/.env`.
  Esa config sí puede reutilizar servidores abiertos a mano, por eso nunca corre nada autenticado.
- El ref de producción es una constante en `e2e/env-guard.mjs` (es público: está en la URL del proyecto y en
  `apps/api/.env.example`), unida a los refs leídos de los `.env` locales. La guarda funciona igual en CI.
- Las guardas están en `e2e/env-guard.mjs` y tienen pruebas propias: `npm run test:e2e:guard`.
- `e2e:local:setup` aplica migraciones solo contra el `DB_URL` de `supabase status` y aborta si no es loopback.
- `registro.spec.ts` (alta real) sigue omitido: no se define `E2E_REGISTER_EMAIL`.

## E2E autenticado contra staging (preparado, sin proyecto todavía)

Hoy no existe un proyecto Supabase de staging. Crearlo, aplicarle las migraciones y dar de alta la cuenta de
prueba queda pendiente de autorización. Cuando exista:

1. `copy e2e\.env.staging.example e2e\.env.staging.local` (ignorado por git) y completarlo.
2. Cerrar cualquier `npm run dev` (puertos 3000 y 5000 libres).
3. `npm run test:e2e:staging`.

`playwright.staging.config.ts` carga solo ese archivo (pisa las variables del shell), levanta web y API
nuevas (`reuseExistingServer: false`) y **aborta antes de arrancar nada** si:
- falta una variable obligatoria;
- `SUPABASE_PROJECT_REF` es el ref de producción (la constante o el de los `.env` locales);
- `NEXT_PUBLIC_SUPABASE_URL` no es `https://<SUPABASE_PROJECT_REF>.supabase.co`;
- `DATABASE_URL` no contiene el ref de staging;
- `SUPABASE_LOCAL_AUTH_URL` tiene valor, o `E2E_BASE_URL` / `NEXT_PUBLIC_API_URL` no son localhost;
- cualquier variable heredada menciona el ref de producción.
`registro.spec.ts` sigue omitido en staging (se borra `E2E_REGISTER_EMAIL`).

No se pudo probar contra un staging real: lo verificado son las guardas (`npm run test:e2e:guard` y un
`--list` con un archivo que apuntaba a producción, que abortó).

## Variables por proceso

| Proceso | Variables | Local (stack) | Staging |
|---|---|---|---|
| Playwright | `E2E_BASE_URL`, `E2E_EMAIL`, `E2E_PASSWORD` (`E2E_REGISTER_EMAIL` opcional, solo stack) | generadas | a mano |
| API (`apps/api`) | `NODE_ENV`, `PORT`, `CORS_ALLOWED_ORIGINS`, `DATABASE_URL` y el issuer: `SUPABASE_LOCAL_AUTH_URL` (stack) o `SUPABASE_PROJECT_REF` (staging) | loopback | ref de staging |
| Web (`apps/web`) | `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | loopback | `https://<ref>.supabase.co` |

Las tres heredan el entorno del proceso de Playwright; Next.js y dotenv no pisan lo que ya está definido.

Studio local: http://127.0.0.1:54323 · emails capturados (Mailpit): http://127.0.0.1:54324
