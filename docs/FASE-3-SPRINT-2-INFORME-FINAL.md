# Sprint 3.2 — Informe final (entregas 2 y 3, E2E de staging)

Fecha: 2026-12-15. Rama `main`. Sin push, deploy ni migraciones. Sin E2E autenticado contra producción.

## Commits

| Commit | Contenido |
|---|---|
| `cac0b2b` | Entrega 2: panel de detalle (ya existía; se re-verificó, no se duplicó) |
| `dc94ab2` | Preparación de E2E contra staging y guarda de producción reforzada |
| `9a12e7b` | Entrega 3: foco estable en Kanban, mover sin arrastrar, errores por campo, diálogo de confirmación |
| (este informe) | Documentación |

`7684915` (Supabase local en Docker) es anterior a esta tanda.

## Qué se implementó

**Entrega 3** (detalle en `docs/FASE-3-SPRINT-2-UX.md` §6)
- Foco del Kanban por `data-issue-id`: vuelve a la tarjeta aunque cambie de columna o de título; si ya no existe va a `#contenido`.
- Selector "Mover a…" por tarjeta (teclado y táctil), con foco que sigue a la tarjeta y anuncio para lector de pantalla.
- Movimientos independientes del `busy` global, error por movimiento que nombra el issue, aviso del tope de 100.
- Formularios de workspace y proyecto con validación en cliente y errores por campo accesibles.
- `useConfirm()`: diálogo accesible que reemplaza los 4 `window.confirm`.

**E2E de staging** (detalle en `docs/E2E-SUPABASE-LOCAL.md`)
- `npm run test:e2e:staging` con `e2e/.env.staging.local` (ignorado por git) y `e2e/.env.staging.example` (solo nombres).
- Guarda en `e2e/env-guard.mjs` que lanza error (no avisa) si el ref es el de producción, si web, API o base apuntan a proyectos distintos o si cualquier variable heredada menciona producción. El ref de producción es una constante pública, así que funciona sin los `.env` locales (CI).
- Servidores siempre nuevos en staging y en stack local.
- La config por defecto (`npm run test:e2e`) ya no corre nunca las pruebas autenticadas: antes, sin los `.env` de producción (p. ej. en CI) y con credenciales en el shell, las corría y podía reutilizar un servidor abierto a mano.

## Defectos encontrados y corregidos
1. Foco del Kanban dependía del título (pendiente de la entrega 2).
2. Modales con un campo `autoFocus` no devolvían el foco al botón que los abrió; en StrictMode además se perdía el `autoFocus`.
3. El error de "Nuevo workspace" se mostraba detrás del modal.
4. El error de un movimiento se borraba con el siguiente y mover bloqueaba el alta rápida.
5. Revisión de código: confirmar archivar o borrar mientras se guardaba el título no hacía nada; dos movimientos fallidos en desorden dejaban la tarjeta mal; `<select>` dentro de un elemento arrastrable en Firefox; promesa de confirmación que podía quedar colgada.
6. Guarda de E2E: sin los `.env` locales la config por defecto no protegía.

## Resultados exactos (última corrida)

| Suite | Resultado |
|---|---|
| Tests de web (`npm test -w apps/web`) | 6/6 |
| Tests de la API (`npm test -w apps/api`) | 169/169 |
| `tsc` web / API | OK / OK |
| Build web / API | OK / OK |
| Guardas de E2E (`npm run test:e2e:guard`) | 10/10 |
| E2E sin sesión + API simulada (`npm run test:e2e`) | 10 passed, 2 skipped (autenticadas, a propósito) |
| E2E autenticado contra Supabase **local** en Docker (`npm run test:e2e:local`) | 11 passed, 1 skipped (alta real, a propósito) |
| `git diff --check` | sin problemas |

## No ejecutado y por qué
- E2E autenticado contra staging: no existe el proyecto de staging. Crearlo, migrarlo y dar de alta la cuenta de prueba requiere autorización. Lo verificado son las guardas (10 pruebas y un `--list` con un archivo que apuntaba a producción, que abortó antes de levantar nada).
- E2E autenticado contra producción: prohibido. No se corrió.
- `registro.spec.ts` (alta real): omitido a propósito en todos los modos.
- Firefox y WebKit: Playwright corre solo Chromium.

## Pendiente
Ver la lista de `docs/FASE-3-SPRINT-2-UX.md` §6. En resumen: nombre accesible completo de la tarjeta, columnas en `vh`, formularios de Miembros y labels, contraste de `--text-3` sobre `--surface-2`, mensajes crudos que no son `ApiError` y la limpieza de código legado (entrega 5).

## Cómo retomar
1. `git log --oneline -5` y leer `docs/FASE-3-SPRINT-2-UX.md` §6 "Pendiente".
2. Verificación local segura: `npm test --workspaces --if-present`, `npm run test:e2e`, `npm run test:e2e:guard`.
3. Autenticado, solo local: `npm run e2e:local:setup` y luego `npm run test:e2e:local` (Docker abierto, puertos 3000 y 5000 libres).
4. Staging: cuando exista el proyecto, completar `e2e/.env.staging.local` y correr `npm run test:e2e:staging`.

**Próxima tarea recomendada:** entrega 5 (limpieza). Hay que borrar `components/ui/*` salvo `ErrorBoundary`, `components/Layout/*`, `hooks/WorkspaceContext.tsx` y `hooks/useWorkspace.ts`, todos confirmados sin uso. Además conviene corregir el contraste de `--text-3` y llevar los errores por campo a Miembros y labels. Es trabajo chico, con bajo riesgo y fácil de probar con la suite simulada.
