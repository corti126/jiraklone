# Fase 3 · Entrega 5: limpieza técnica, accesibilidad y formularios

**Fecha:** 2026-12-15 · **Rama:** `main` (local, sin push ni deploy)

## Estado inicial verificado
- `origin/main` = `7684915`. Había 3 commits locales sin publicar: `dc94ab2`, `9a12e7b` y `b60aab3`. `cac0b2b` ya estaba publicado. El árbol de trabajo estaba limpio.
- Supabase local en Docker (`jiraklone-e2e`) corriendo, con `e2e/.env.stack.local` presente.

## 1. Código eliminado y justificación
Por cada candidato busqué imports estáticos y dinámicos, exports públicos y referencias en `apps/`, `e2e/`, `packages/` y `scripts/`. También revisé que no fueran rutas: en App Router, `components/` y `hooks/` no generan rutas.

| Eliminado | Evidencia |
|---|---|
| `components/ui/{Avatar,Badge,Button,Card,Input,Layout,Modal,Select,Skeleton,Spinner}.tsx` | Solo los importaban `components/Layout/*` (Avatar, Button, Badge). El resto no tenía ninguna referencia. Dependían de Tailwind, que no está instalado. Los reemplazos vigentes están en `components/tf.tsx`. |
| `components/Layout/{Header,MainLayout,Sidebar}.tsx` | `MainLayout` no se importaba desde ningún lado, y Header y Sidebar solo desde MainLayout, así que todo el grupo era código muerto. El shell real es `AppShell`. |
| `hooks/WorkspaceContext.tsx`, `hooks/useWorkspace.ts` | Solo los usaba `Layout/Sidebar`. Ninguna página monta `WorkspaceProvider`. Con esto queda resuelto el pendiente funcional #1 (roles en minúsculas). |
| `packages/ui` (solo `package.json`, cuyo `main` apuntaba a un `src/index.ts` que no existe) | Ningún `package.json` dependía de `@taskflow/ui`. Regeneré el lockfile con `--package-lock-only`, y el único cambio fue que salieron las 2 entradas de `@taskflow/ui`, así que `npm ci` (Render) sigue siendo consistente. |

Se conserva `components/ui/ErrorBoundary.tsx`, que usan `Providers.tsx` y `app/error.tsx`. Mover ese archivo no aporta nada, así que lo dejé donde está.

## 2. Contraste (WCAG 2.2 AA)
Medí los ratios con la fórmula de luminancia relativa. En los colores translúcidos compuse el color sobre su fondo real. `apps/web/lib/contrast.test.ts` prueba 21 pares de tokens para que cambios futuros de la paleta no puedan empeorar el contraste sin que falle un test.

| Par | Antes | Después | Mín. |
|---|---|---|---|
| `--text-3` sobre `--surface-2` (contadores, hover de filas) | 4.48 | 5.13 | 4.5 |
| `--text-3` sobre `--accent-soft` (notificación no leída) | 4.39 | 5.04 | 4.5 |
| `--text-3` sobre blanco / `--bg` | 4.97 / 4.64 | 5.70 / 5.32 | 4.5 |
| `--border-control` sobre `--surface-2` / `--bg` / blanco | 2.75 / 2.85 / 3.05 | 3.29 / 3.42 / 3.66 | 3 |
| `--danger` sobre `--danger-soft` (hover de botón peligroso) | 4.44 | 4.93 | 4.5 |
| `--p-urgent` sobre `--surface-2` | 4.35 | 4.82 | 4.5 |
| Foco (`--accent`) sobre el ítem activo del sidebar | 2.59 | 6.28 (`#a5a6ff`) | 3 |
| Indicador de página actual en el sidebar (solo fondo) | 1.31 | 8.25 (barra lateral) | 3 |
| Borde de `.tf-toggle.on` | 1.60 | 5.37 | 3 |
| Halo de foco de inputs (incluye los que tienen `aria-invalid`) | ~1.3 | anillo sólido de 2 px, 5.37 | 3 |
| Pie del panel de auth sobre el degradé | 3.2–3.7 | 7.5–8.6 | 4.5 |
| Swatches de color de label sin seleccionar (borde) | sin borde | 3.66 | 3 |

Los pares que ya pasaban no cambiaron: `--text-2` (6.8–7.7), los botones primarios (5.4 / 6.9 en hover), las alertas, los chips de rol, el sidebar (4.7–16), los avatares (5.6–7.7) y el texto de los chips de label (16+).
**Lo dejé así a propósito:** los bordes de los botones con texto visible y los bordes y puntos de los chips de label no están cubiertos por 1.4.11, porque la información está en el texto. Los botones deshabilitados están exentos y además se distinguen por opacidad y cursor. El separador de las migas es decorativo y tiene `aria-hidden`.
Los ajustes son de tokens (`--text-3`, `--border-control`, `--danger`) más algunas reglas puntuales. La identidad visual se mantiene: índigo, sidebar oscuro y superficies suaves.

## 3 y 4. Formularios corregidos (Miembros y labels)
Archivo: `app/w/[workspaceId]/settings/page.tsx`. Las reglas viven en `lib/forms.ts` y tienen tests en `lib/forms.test.ts`.
- **Validación por campo**, con las mismas reglas que la API. El email tiene que tener una forma válida. La label tiene nombre obligatorio, hasta 50 caracteres, y no puede repetir otra (sin distinguir mayúsculas). Si falla, no se envía nada.
- **Errores del servidor junto a su campo:** un 404 o 409 al agregar miembro, o un 409 o 400 al crear una label, aparecen al lado del campo correspondiente. Los errores de permisos, sesión o red van a la alerta general.
- **Sin confirmar cuentas:** el 404 muestra un mensaje neutro ("Revisá que esté bien escrito y que la persona haya iniciado sesión…"), en lugar de "no hay ninguna cuenta con ese email". La API sigue respondiendo 404 o 409 distinto, porque ese contrato no se toca.
- **Accesibilidad:** labels visibles con `htmlFor`, `aria-invalid`, y `aria-describedby` que apunta al error y a la ayuda. El foco va al campo inválido, y los avisos de éxito usan `role="status"`. El selector de color es un radiogroup real: una sola parada de Tab, flechas para moverse, nombres en español y un foco visible que antes tapaba un `outline` inline.
- **Doble envío:** una guarda con `ref` (síncrona), además de los botones deshabilitados y del texto "Agregando…" / "Creando…".
- **Valores:** se conservan si algo falla y se vacían cuando sale bien.
- **Foco:** al terminar vuelve al campo, al select de rol o al título de la sección, porque la fila borrada desaparece.
- **Confirmaciones:** los mensajes para quitar un miembro o borrar una label ahora explican la consecuencia. Siguen usando el `alertdialog` existente, con el foco en Cancelar.
- **Idioma:** los errores de la API decían "etiqueta" y la interfaz "label". Ahora todos dicen "label".
- **Autorización sin cambios:** `canManage`, `ASSIGNABLE` y `canEdit` siguen iguales. La API es la que aplica los permisos.
- **No hecho, por estar fuera del alcance:** editar labels (la API no tiene `PATCH /labels`, y agregarlo cambiaría el contrato) e invitaciones por email.
- **Asignar labels:** se hace desde el panel del issue, que ya cumplía (botones con `aria-pressed`, check, sin doble envío). Está cubierto por el E2E local.

## 5. Auditoría transversal
- **Diseño:** clases `tf-*` existentes, sin dependencias nuevas.
- **Idioma:** español rioplatense.
- **Roles:** sin cambios.
- **Carga y error:** cubiertos.
- **Teclado y foco visible:** probados por E2E.
- **Móvil (375 px):** sin scroll horizontal; hay captura en `e2e/capturas/10-…`.
- **Sesión expirada:** el 401 sigue en `apiFetch` y nunca se toma como error de campo (tiene test).
- **Revisión de código independiente:** sin fallas significativas. Hubo observaciones menores. El foco siempre va al email o al nombre ante errores de rol o color del servidor, que desde la interfaz no se pueden provocar. El chequeo de duplicados en el cliente puede estar desactualizado, pero el 409 del servidor lo cubre.

## 6. Verificación
| Suite | Resultado |
|---|---|
| Tests web (`vitest`) | 35/35 (antes 6/6: se sumaron 23 de contraste y 6 de formularios) |
| Tests API | 169/169 |
| Typecheck web y API | sin errores |
| Build web (Next) y build API (tsc) | OK |
| Guardas E2E (`test:e2e:guard`) | 10/10 |
| E2E sin sesión + API simulada (`test:e2e`) | 12 pasaron, 2 omitidas (antes 10 y 2; se sumaron 2 de Miembros y labels) |
| E2E autenticado contra Supabase **local** en Docker (`test:e2e:local`) | 13 pasaron, 1 omitida (antes 11 y 1) |
| `git diff --check` | limpio en cada commit |

No ejecutado: E2E contra producción (prohibido) y contra staging (el proyecto no existe). Firefox y WebKit tampoco, porque Playwright corre solo Chromium.

## 7. Commits locales
1. `ab792e3` refactor(web): remove unused legacy UI components, hooks and empty ui package
2. `a35257b` fix(a11y): raise contrast of secondary text, control borders, danger and focus indicators
3. `7240c0b` feat(forms): field validation and accessible errors for members and labels
4. docs: este informe y la actualización de `FASE-3-SPRINT-2-UX.md` y `PENDIENTES-FUNCIONALES.md`

**Archivos modificados:** `globals.css`, `settings/page.tsx`, `tf.tsx`, `lib/api.ts` (textos), `lib/forms.ts`, `lib/forms.test.ts`, `lib/contrast.test.ts`, `e2e/issue-drawer.spec.ts` (la sesión falsa pasó a `e2e/mock-session.ts`), `e2e/miembros-labels.spec.ts` y `package-lock.json`, además de las 16 eliminaciones listadas arriba.

## Pendiente
- La API distingue en el alta "no existe la cuenta" (404) de "ya es miembro" (409). Igualar esas respuestas cambiaría el contrato, así que queda como decisión de producto.
- Editar labels necesita `PATCH /labels/:id`.
- De la entrega 5 original quedan los estilos inline repetidos, los objetivos táctiles de 24 px o más y la verificación a 390, 768, 1366 y 1920 px.
- No revisé en el navegador el degradé del panel de auth: las posiciones del texto se estimaron a partir del CSS.

**Estado de Git:** `main` adelantada 7 commits sobre `origin/main`. El árbol de trabajo está limpio. No hubo push ni deploy.

**Próxima entrega recomendada:** invitaciones por email, con su propio diseño de seguridad (tokens de un solo uso, expiración, respuesta uniforme para no confirmar cuentas). Si se prefiere algo chico antes, conviene cerrar los estilos inline y los objetivos táctiles.
