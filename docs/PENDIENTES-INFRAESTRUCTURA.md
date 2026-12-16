# Pendientes de infraestructura y credenciales

Separados de los cambios de código. Ninguno se ejecuta desde el repositorio ni por automatización: los hace
el responsable de la cuenta en cada panel. Este documento no contiene valores secretos.

| # | Pendiente | Dónde | Motivo | Estado |
|---|---|---|---|---|
| 1 | Cambiar la contraseña de la cuenta de prueba E2E y actualizar `e2e/.env` | Supabase Auth | Apareció en la salida de una sesión de trabajo (nunca en un commit) | Pendiente |
| 2 | Quitar `MIGRATE_DATABASE_URL` de las variables del servicio web | Render | Solo la usa el CLI de migraciones; la API en producción no la necesita | Pendiente de confirmar |
| 3 | Confirmar que "Confirm email" está activo | Supabase Auth | El alta de miembros confía en el email del perfil | **Verificado 16/12:** `auth/v1/settings` → `mailer_autoconfirm=false` |
| 4 | Revisar si se aceptan usuarios anónimos de Supabase | Supabase Auth | — | **Verificado 16/12:** desactivados en Supabase, y la API los rechaza desde `bd831d6` |
| 5 | Privilegios por defecto para tablas futuras (`ALTER DEFAULT PRIVILEGES`) | Supabase (SQL) | Ver `docs/PENDIENTES-FUNCIONALES.md` #9 | Requiere decisión |
| 6 | Desplegar la Fase 2 y el sprint 3.1 | Render / Vercel | El código local está por delante de producción | Requiere autorización |
| 7 | Confirmar Site URL y Redirect URLs de producción (`https://jiraklone.vercel.app`) | Supabase Auth | El registro no manda `emailRedirectTo`: el link de confirmación usa la Site URL | Pendiente de confirmar |
| 8 | Proyecto de staging | Supabase | Ver `docs/STAGING.md` | Requiere autorización |

Plan completo, orden y rollback: `docs/GO-LIVE-CHECKLIST.md`.
