# Fase 3 · Sprint 3.2 — UX, diseño visual y consistencia

Base: commit `201bb24` (Sprint 3.1). Sin push, deploy ni migraciones. Sin cambios de contrato con la API.

## 1. Auditoría (estado actual)

Fuentes:
- Capturas E2E (escritorio y 390 px).
- Navegador local en las pantallas públicas a 375 px y escritorio.
- Dos auditorías de solo lectura: accesibilidad WCAG 2.2 y estados de interfaz.

Lo que ya funcionaba bien:
- La identidad visual está definida: sidebar oscura, acento índigo, tarjetas blancas, prefijo `tf-`.
- Los textos de la interfaz están en español rioplatense consistente.
- Hay skeletons y estados vacíos (`Empty`) en todas las pantallas.
- Los modales y el drawer atrapan y devuelven el foco.
- El Kanban hace actualización optimista con rollback.
- La UI respeta el contrato de permisos de 3.1.

### Problemas por prioridad

**Alta**
1. Los errores de la API se mostraban en inglés crudo ("Insufficient permissions", "Title too long"). Un fallo de red mostraba "Failed to fetch".
2. Sesión expirada (401): la pantalla quedaba rota con "Token expired or invalid".
3. Un 403/404 de recurso (workspace o proyecto ajeno, borrado o archivado) dejaba el skeleton cargando para siempre y no ofrecía salida.
4. No había `not-found.tsx` ni `error.tsx`: se veía el 404 de Next en inglés. El `ErrorBoundary` raíz usaba clases de Tailwind, que no está instalado, así que aparecía sin estilos.
5. Accesibilidad:
   - Las notificaciones eran `<div onClick>`, inaccesibles por teclado.
   - La sidebar móvil cerrada seguía en el orden de tabulación.
   - El popover no tenía Escape.
   - Todas las pestañas se titulaban "JiraKlone".
6. Contraste:
   - `--text-3` daba 2,6:1 (fechas, claves, contadores).
   - Chips de label con su color sobre su propio tinte: 1,8–4,1:1.
   - Avatares 2,5–4:1.
   - Bordes de inputs 1,5:1.
   - Prioridad "alta" y "baja" por debajo de 3:1.
7. IssueDrawer: doble envío posible en comentar, guardar descripción y selects de estado, prioridad y asignado.

**Media**
8. Kanban:
   - Sin forma de mover tarjetas en táctil (HTML5 DnD) ni atajo visible por teclado.
   - El error de un movimiento lo borra el siguiente.
   - El `busy` global bloquea el quick-add durante un arrastre.
   - El corte en 100 issues no se avisa.
9. IssueDrawer:
   - Sin confirmación "Guardado".
   - Si falla el PATCH, el título no se revierte.
   - Tabs con patrón ARIA incompleto.
   - Los campos de solo lectura están `disabled`, así que no se leen por teclado.
10. Formularios de crear workspace y proyecto: errores solo en un banner. La clave del proyecto se valida solo en el servidor.
11. Mensajes dinámicos sin `aria-live`: guardado, contador de filtros y movimientos.
12. Roles visibles en inglés (OWNER, MEMBER…).
13. Confirmaciones destructivas con `window.confirm`: son consistentes, pero no siguen el estilo de la app.

**Baja**
14. Código legado sin uso:
    - `components/ui/*` (salvo `ErrorBoundary`), `components/Layout/*`, `hooks/WorkspaceContext.tsx`, `hooks/useWorkspace.ts`, `utils/auth`.
    - Alrededor de 90 estilos inline repetidos.
15. Objetivos táctiles chicos (radios de color de 22 px, `tf-link-btn`). Los separadores de las migas se leen en voz alta.
16. Columnas del Kanban con `max-height` en `vh`: con zoom alto quedan casi sin alto.

Fuera de alcance: las fechas de inicio y vencimiento no existen en el schema. Agregarlas requiere una migración, así que no entran en este sprint.

## 2. Propuesta visual

Mantener la identidad actual y corregirla. No se rediseña.
- **Tokens:**
  - `--text-3` pasa a `#667085` (4,8:1). Se agrega `--text-4` solo para decoración.
  - Se agrega `--border-control` (3:1) para el límite de inputs y selects.
  - Prioridades "alta" y "baja" más oscuras. Avatares en tonos 700.
- **Chips de label:** el texto en color de texto normal; el color de la label va en el punto y en el borde.
- **Roles en español:** Propietario, Admin, Miembro, Invitado. El valor técnico queda en `value`, en la clase y en `title`.
- **Estados de pantalla uniformes:**
  - `LoadFailure`: muestra "no existe o no tenés acceso" o un error con Reintentar.
  - `ErrorScreen` para errores de pantalla completa.
  - `not-found` y `error` con el mismo estilo de tarjeta.
- **Alertas:** se agrega `tf-alert-info`. Errores por campo con `.tf-field-error` y borde rojo en `aria-invalid`.

## 3. Plan de entregas

| Entrega | Contenido | Estado |
|---|---|---|
| 1 | Errores en español (API y Supabase Auth), sesión expirada, pantallas "no existe o sin acceso" y Reintentar, `not-found`/`error`, accesibilidad del shell (skip link, `aria-current`, menú móvil, notificaciones), títulos de pestaña, tokens de contraste, roles en español, `prefers-reduced-motion` | **Hecha** |
| 2 | IssueDrawer: sin doble envío, "Guardado", revertir título, tabs ARIA, solo lectura legible, anuncios `aria-live` | **Hecha** |
| 3 | Kanban: botón "Mover a…" (teclado y táctil), errores por movimiento, `busy` por operación, aviso de 100 issues, columnas con zoom y en móvil, tarjeta con nombre accesible completo | **Hecha**, salvo columnas con zoom y nombre accesible completo de la tarjeta (ver §6) |
| 4 | Formularios: errores por campo en los modales de workspace y proyecto, validación de la clave en cliente, confirmaciones con `Modal` en vez de `confirm()` | **Hecha** dentro de la entrega 3, salvo los formularios de Miembros y labels (ver §6) |
| 5 | Limpieza: borrar código legado sin uso, pasar los estilos inline repetidos a clases, objetivos táctiles, verificación final a 375/390/768/1366/1920 | **Hecha en parte** (ver `docs/FASE-3-SPRINT-3-ENTREGA-5.md`): código legado borrado, contraste WCAG 2.2 AA medido y corregido, formularios de Miembros y labels. Quedan los estilos inline, los objetivos táctiles y la verificación en todos los anchos |

## 4. Entrega 1 — detalle

**Qué cambió**
- `lib/api.ts`:
  - `translateApiError(status, error, detail, retryAfter)` traduce por el campo `error` (estable), con fallback por status. Del `detail` solo toma el máximo de caracteres.
  - Un 429 muestra "Esperá N s" a partir de `Retry-After`.
  - Un fallo de red da `ApiError(0, …)`.
  - Un 401 cierra la sesión local y lleva a `/login?expired=1`.
  - El texto original queda en `ApiError.raw` y en `console.warn`.
  - `translateAuthError` cubre login y registro.
  - `isMissingOrForbidden`.
- `lib/api.test.ts`: 6 tests (`npm test -w apps/web`).
- `components/tf.tsx`:
  - `ErrorScreen`, `Unavailable`, `LoadFailure`, `useDocumentTitle`, `ROLE_LABEL`.
  - `Avatar` y `PriorityTag` con nombre accesible. Chips legibles.
  - `AuthFrame` con `<main>` y el panel decorativo con `aria-hidden`.
- `components/AppShell.tsx`:
  - Skip link y `<main id="contenido">`. `aria-current` en la sidebar y en la última miga.
  - Botón de menú con `aria-expanded`, `aria-controls` y Escape.
  - Notificaciones como `<button>`, con "No leída" para lector de pantalla. Popover con Escape, cierre por foco y error visible.
  - Error al cargar proyectos visible.
  - Título de pestaña derivado de las migas.
- Resumen, Kanban y Miembros: el error de carga (`loadError`) va separado del error de acciones y muestra `LoadFailure`. En Miembros, si falla un cambio de rol se recarga para resincronizar el select. Abrir un `?issue=` inexistente cierra el panel.
- `app/layout.tsx` es ahora componente de servidor, con `components/Providers.tsx`. Se agregaron `app/not-found.tsx` y `app/error.tsx`. `ErrorBoundary` usa clases `tf-*`.
- `globals.css`: tokens de contraste, `--border-control`, `.sr-only`, `.tf-skip`, `scroll-padding-top`, `.tf-field-error`, `.tf-alert-info`, sidebar móvil con `visibility: hidden` cuando está cerrada, y `prefers-reduced-motion`.
- Login y registro: errores de Supabase en español, aviso de sesión expirada, errores por campo con `aria-describedby`, foco al primer error y botón de login habilitado.
- E2E: la aserción de rol en Miembros pasa de "OWNER" a "Propietario", porque cambió el texto visible.

**Decisión técnica:** el título de pestaña se fija con `document.title` en un efecto (`useDocumentTitle`). Un `title` en la metadata del layout se aplica después de la hidratación y pisaba el título de la página; se verificó en el navegador.

**Verificación**
- `tsc` de web: OK. Build de web: OK.
- Tests de web: 6/6. Tests de la API: 166/166.
- E2E sin credenciales: 2 passed y 2 skipped.
- Navegador:
  - Título "Crear cuenta · JiraKlone".
  - Aviso de `/login?expired=1`.
  - `/no-existe` responde 404 en español.
  - En registro a 375 px: errores por campo, foco en el primer campo, `aria-describedby` correcto y sin scroll horizontal.

**Pendiente de verificar (requiere sesión):** las pantallas autenticadas solo se pueden ver con el E2E con credenciales, que corre el usuario (`npm run test:e2e`).

**Revisión (`ecc:code-reviewer`):** sin hallazgos CRITICAL ni HIGH. Los dos MEDIUM quedaron corregidos:
- El popover de notificaciones se cerraba en Safari antes del click, porque `relatedTarget` llega en null. Ahora solo se cierra si el foco va a otro elemento.
- Un logout voluntario con una petición en vuelo mostraba "sesión expirada". Se agregó `markLoggingOut()`, que se reinicia al volver a haber sesión.
- LOW aceptado: los 400 sin traducción específica muestran "Revisá los datos ingresados." y el detalle queda en la consola.

**Fallo del E2E autenticado (corregido en la prueba).** El paso móvil del flujo principal medía el borde derecho de la barra lateral con `getByRole('complementary')` + `boundingBox()`. Desde la entrega 1, la barra cerrada queda con `visibility: hidden`: sale del orden de tabulación y del árbol accesible, que es la corrección de accesibilidad buscada.
- En la primera medición la barra todavía animaba su salida (x + ancho = 18,6 px). Desde la siguiente, el locator por rol ya no resolvía y `boundingBox()` esperó hasta el timeout. El trace muestra la espera en `waiting for getByRole('complementary'…)`.
- La captura confirma que la barra estaba cerrada.
- La prueba ahora verifica `toBeHidden()`, que es más estricta: con `visibility: visible` fuera de pantalla fallaría. También verifica `aria-expanded` del botón "Menú" (antes "Abrir menú"), la apertura con x = 0, y que Escape cierra y devuelve el foco.

## 5. Entrega 2 — panel de detalle (IssueDrawer)

Base: commit `a102598` (entrega 1).

**Criterios de aceptación y cómo se cumplen**

| # | Criterio | Implementación |
|---|---|---|
| 1 | Sin envíos duplicados | `run()` con `busyRef`, que corta el doble disparo en el mismo tick, y estado `busy`. Mientras hay una operación, los demás controles quedan deshabilitados: comentar (incluido Ctrl+Enter), descripción, selects, labels, borrar y archivar. Borrar y archivar no piden confirmación si hay otra operación en curso. |
| 2 | Confirmación de guardado | `role="status"` en la cabecera: "Guardando…" y luego "Estado actualizado", "Comentario publicado", etc. El error se muestra con `role="alert"` y se puede descartar. Si el PATCH del título falla, el título vuelve al valor guardado; Escape descarta la edición sin guardar. |
| 3 | Descripción y solo lectura | `maxLength` 20.000 con contador vinculado. Quien no puede editar ve los campos en `readOnly` (antes `disabled`), legibles y alcanzables con teclado. |
| 4 | Fechas | Creado, Actualizado y Resuelto en formato absoluto (`es-AR`), con el tiempo relativo en `title`. No hay fecha de inicio ni de vencimiento en el schema: agregarlas requiere una migración, fuera de alcance. |
| 5 | Comentarios y actividad | Pestañas con el patrón ARIA completo: flechas, Inicio, Fin y `tabindex` rotativo. Error de carga con Reintentar. Comentario con máximo de 5.000 caracteres, marca "(editado)", "Borrar" con nombre accesible y contraste AA. |
| 6 | Labels | Texto legible y check visible cuando están activas (`aria-pressed` se mantiene). |
| 7 | Foco (3.1) | Se conservan la trampa de foco, Escape y el retorno de foco. Nuevo: si la tarjeta cambió de columna y se volvió a montar, el foco vuelve a la tarjeta nueva (`useFocusTrap`). |
| 8 | Kanban | No se tocó `p/[projectId]/page.tsx`. Se mantienen los contratos `onChanged` y `onClose`, y la E2E del flujo principal sigue igual. |

**Archivos fuera de `IssueDrawer.tsx` y su CSS, con justificación**
- `lib/api.ts`: `resolved_at` en el tipo `Issue`. La API ya lo devuelve; hacía falta para mostrar la fecha de resolución.
- `components/tf.tsx`: fallback de retorno de foco en `useFocusTrap`. Sin esto, al cambiar el estado desde el panel el foco se perdía al cerrarlo. El problema existía antes y lo detectó la prueba nueva.
- `e2e/issue-drawer.spec.ts` (nuevo): tres pruebas con la API simulada (`page.route`). No inician sesión ni tocan Supabase: las rutas de Supabase se abortan y la sesión es un token falso en `localStorage`. Corren solo en local y cubren:
  - doble Ctrl+Enter, que hace un solo POST;
  - "Guardando…" y la confirmación;
  - pestañas con teclado y panel oculto;
  - Escape en el título sin guardar;
  - fechas;
  - retorno de foco;
  - error en español con el título revertido;
  - 375 px sin scroll horizontal.

**Revisión `ecc:code-reviewer`:** sin hallazgos CRITICAL. Los dos HIGH están corregidos y con prueba:
- Escape en el título guardaba igual, por el closure del blur.
- `hidden` en un tabpanel con clase `display: grid` no ocultaba el panel.

También se corrigieron dos MEDIUM:
- el título se revertía si había otra operación en curso;
- archivar o borrar pedían confirmación y no hacían nada.

Pendiente (MEDIUM): el retorno de foco busca la tarjeta por `aria-label`, que incluye el título. Si el título cambia en el mismo momento, el foco no vuelve. Lo robusto es un `data-issue-id` en la tarjeta, que corresponde a la entrega 3 (Kanban).

**Verificación**
- `tsc` de web: OK. Build de web: OK.
- Tests de web: 6/6. Tests de la API: 166/166.
- E2E sin credenciales: 5 passed y 2 skipped (las 3 del panel simulado pasan).
- E2E completo contra Supabase local (`npm run test:e2e:local`, ver `docs/E2E-SUPABASE-LOCAL.md`): 6 passed y 1 skipped (alta real, omitida a propósito).
- Capturas de escritorio y móvil revisadas (`e2e/capturas/8-*` y `9-*`, ignoradas por git).

**Siguiente:** la entrega 3 (Kanban) arranca con el `data-issue-id` pendiente.

## 6. Entrega 3 — Kanban, formularios y confirmaciones

Base: commit `cac0b2b` (entrega 2). La entrega 3 incluye también lo central de la entrega 4 (formularios
y confirmaciones), porque la auditoría lo marcó como prioridad alta.

**Auditoría previa (solo lectura, verificada en el código antes de tocarlo)**

| Problema | Estado al empezar |
|---|---|
| Foco del Kanban por `aria-label` (incluye el título) | Confirmado |
| Mover tarjetas sin arrastrar (táctil / teclado) | Confirmado: solo HTML5 DnD |
| Error de un movimiento borrado por el siguiente; `busy` global bloquea el alta rápida | Confirmado |
| Tope de 100 issues sin aviso | Confirmado |
| Formularios de workspace y proyecto sin errores por campo; clave validada solo en el servidor | Confirmado. El error de "Nuevo workspace" quedaba detrás del modal |
| `window.confirm` | Confirmado, 4 usos: archivar issue, borrar comentario, quitar miembro, borrar label |
| Retorno de foco al cerrar un modal con un campo `autoFocus` | **Defecto nuevo encontrado por la prueba**: el foco no volvía al botón que lo abrió |
| Código legado (`components/ui/*` salvo `ErrorBoundary`, `components/Layout/*`, `hooks/WorkspaceContext.tsx`, `hooks/useWorkspace.ts`) | Confirmado sin uso. `utils/auth` ya no existe |
| Contraste: `--text-3` sobre `--surface-2` (~4,47:1) | Confirmado, apenas por debajo de AA |

**Qué cambió**
- **Foco estable** (`components/tf.tsx`, `useFocusTrap`):
  - Cada tarjeta tiene `data-issue-id` (id del issue, único y sin texto visible).
  - El disparador se lee en el primer render. Si es una tarjeta, se guarda su id.
  - Al cerrar: si la tarjeta original sigue montada recibe el foco; si se volvió a montar (cambió de columna) se busca por id; si ya no existe (archivada, filtrada) el foco va a `#contenido`.
  - Se quitó la búsqueda por `aria-label`.
  - Bug corregido: el disparador se leía en el efecto, cuando un hijo con `autoFocus` ya tenía el foco, así que nunca se restauraba. En StrictMode además se pierde el `autoFocus` al correr el efecto dos veces: se recuerda el control enfocado inicialmente.
  - Diálogos anidados: el panel no le roba el foco a un diálogo que está encima.
- **Kanban** (`p/[projectId]/page.tsx`):
  - Selector "Mover SIM-1 a" en cada tarjeta (solo si el rol puede mover y hay más de una columna). Funciona con teclado y en táctil. Al moverse, el foco sigue a la tarjeta en la columna nueva y un `role="status"` anuncia "SIM-1 movido a Done".
  - `moveIssue` ya no usa el `busy` global: no bloquea el alta rápida ni otros movimientos ni borra el error de otro. Si falla, revierte solo esa tarjeta (y solo si sigue donde la dejó ese movimiento) y el error nombra el issue.
  - Espacio también abre la tarjeta. El contador de issues es `aria-live="polite"`.
  - Aviso cuando la lista llega al tope de 100.
- **Formularios** (`dashboard/page.tsx`, `w/[workspaceId]/page.tsx`):
  - Validación en cliente con las reglas de la API (`/^[A-Z][A-Z0-9]{0,9}$/` para la clave). Errores por campo con `aria-invalid`, `aria-describedby` y foco al primer error.
  - Los errores de la API sobre nombre o clave se muestran en su campo; el resto, en un `role="alert"` dentro del modal.
  - Mientras crea: Cancelar, Escape y clic en el fondo no cierran; `aria-busy` en el formulario.
  - La clave sugerida ya no empieza con un número.
- **Confirmaciones** (`useConfirm` en `tf.tsx`): diálogo `alertdialog` con el estilo de la app, en un portal por encima del panel, foco inicial en Cancelar, Escape cierra solo la confirmación. Reemplaza los 4 `window.confirm` (`IssueDrawer.tsx`, `settings/page.tsx`).

**Revisión (`ecc:react-reviewer`)**: sin hallazgos HIGH. Tres MEDIUM corregidos:
- confirmar archivar o borrar mientras el blur del título guardaba no hacía nada en silencio: ahora avisa;
- dos movimientos seguidos de la misma tarjeta que fallaban en desorden la dejaban en la columna equivocada;
- `draggable={false}` en el selector (Firefox no abre un `<select>` dentro de un elemento arrastrable).
- LOW corregido: un segundo `confirm()` cancela el anterior en vez de dejar la promesa colgada.

**Pruebas nuevas** (`e2e/issue-drawer.spec.ts`, API simulada): foco por id tras cambiar columna y título, foco a `#contenido` si la tarjeta desaparece (con el diálogo de confirmación: foco en Cancelar, Tab, Escape), "Mover a" con foco y anuncio, movimiento fallido que revierte sin bloquear el alta rápida, errores por campo en workspace y proyecto y retorno de foco al cerrar el modal. `flujo-principal.spec.ts` confirma el archivado con el diálogo nuevo en vez de `page.once('dialog')`.

**Verificación**
- Tests de web 6/6. Tests de la API 169/169. `tsc` de web y API: OK. Build de web y API: OK.
- `npm run test:e2e` (sin sesión + simulada): 10 passed y 2 skipped (las autenticadas, omitidas a propósito).
- `npm run test:e2e:local` (Supabase local en Docker): 11 passed y 1 skipped (alta real).
- `npm run test:e2e:guard`: 10/10. `git diff --check`: sin problemas.
- No se corrió nada autenticado contra producción.

**Pendiente**
- Nombre accesible completo de la tarjeta: hoy el `aria-label` es "CLAVE-N: título" y tapa labels, prioridad y asignado.
- Columnas con `max-height` en `vh` (zoom alto y barras móviles).
- Formularios de Miembros y labels: siguen con el error en un banner global. Los colores de label se anuncian como hex.
- Contraste de `--text-3` sobre `--surface-2` (~4,47:1). `.hide-sm` solo funciona dentro de `.tf-table`.
- Mensajes crudos posibles cuando el error no es `ApiError` (p. ej. de `supabase-js`).
- Entrega 5: borrar el código legado confirmado sin uso y mover `ErrorBoundary` a `components/`.
- Verificación visual en 375/768/1366 px de las pantallas autenticadas (las pruebas cubren 375 px en el panel).
