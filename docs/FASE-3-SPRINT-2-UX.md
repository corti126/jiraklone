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
| 2 | IssueDrawer: sin doble envío, "Guardado", revertir título, tabs ARIA, solo lectura legible, anuncios `aria-live` | Pendiente |
| 3 | Kanban: botón "Mover a…" (teclado y táctil), errores por movimiento, `busy` por operación, aviso de 100 issues, columnas con zoom y en móvil, tarjeta con nombre accesible completo | Pendiente |
| 4 | Formularios: errores por campo en los modales de workspace y proyecto, validación de la clave en cliente, confirmaciones con `Modal` en vez de `confirm()` | Pendiente |
| 5 | Limpieza: borrar código legado sin uso, pasar los estilos inline repetidos a clases, objetivos táctiles, verificación final a 375/390/768/1366/1920 | Pendiente |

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
