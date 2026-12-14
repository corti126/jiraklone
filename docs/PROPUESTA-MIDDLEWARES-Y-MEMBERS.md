# Propuesta de corrección: middlewares y rutas de miembros

**Estado:** propuesta para revisión. Ninguno de estos cambios está aplicado,
salvo el punto 0, que es una corrección de un error de consulta y no de lógica.
**Fecha:** 14 de diciembre, 2026

Archivos analizados: `apps/api/src/middleware/auth.ts`,
`apps/api/src/middleware/workspace.ts` y `apps/api/src/routes/members.ts`.
Cada punto indica si cambia un contrato HTTP o si depende de verificar Supabase.

---

## 0. Corrección ya aplicada: `GET /members` devolvía 500 con cualquier base real

`members.ts:130` usaba `orderBy: { role: 'asc', joined_at: 'asc' }`, un objeto con dos
claves. El Prisma Client generado lo rechaza **antes de conectarse**
(`PrismaClientValidationError: Expected WorkspaceMemberOrderByWithRelationInput[]`).
Lo comprobé con el cliente real apuntado a `127.0.0.1:1`: la forma de array llega
hasta el intento de conexión (`P1001`).

Cambio: `orderBy: [{ role: 'asc' }, { joined_at: 'asc' }]`. El orden es el mismo
y el contrato no cambia.

Los tests no lo detectaban porque la base en memoria acepta cualquier forma de
consulta. Ahora el último bloque de `app.integration.test.ts` vuelve a enviar
cada consulta de la suite al cliente Prisma real, sin base de datos, y falla si
alguna es inválida.

---

## 1. `auth.ts`

### 1.1 Rechazar usuarios anónimos — **depende de verificar Supabase**
Si Supabase tiene habilitados los *anonymous sign-ins*, esos usuarios reciben un
JWT con `aud=authenticated` e `is_anonymous=true`. Hoy pasan `authMiddleware` y
pueden crear workspaces.

- Si los sign-ins anónimos están **deshabilitados** (verificar en Dashboard →
  Authentication → Sign In / Providers), basta con documentarlo.
- Si están habilitados, o como defensa adicional, se propone:
  ```ts
  if (payload.is_anonymous === true) {
    res.status(403).json({ error: 'Anonymous users not allowed' });
    return;
  }
  ```
  Contrato: nuevo 403 para usuarios anónimos.

### 1.2 Validar el payload en tiempo de ejecución
`auth.ts:161` hace `decoded as JWTPayload`: es un cast y no valida nada.
`jsonwebtoken` no exige el claim `sub`. Un token válido sin `sub` dejaría
`req.userId = undefined`. Los handlers lo rechazan después, pero de forma
inconsistente (400, 401 o 500 según la ruta).
```ts
if (typeof decoded !== 'object' || typeof decoded.sub !== 'string' || decoded.sub === '') {
  reject(new Error('Token sin sub'));
}
```
No cambia el contrato: esos casos pasan a responder 401 como cualquier token inválido.

### 1.3 Distinguir "token inválido" de "JWKS no disponible" — **cambia el contrato**
Si Supabase no responde al pedir el JWKS, hoy el cliente recibe 401 `Invalid token`.
El frontend interpretaría eso como "volver a iniciar sesión". Propuesta: responder
503 `Authentication provider unavailable` cuando falla la obtención de la clave.
El caso de `kid` desconocido sigue respondiendo 401.

### 1.4 Eliminar `permissionMiddleware` (código muerto e incorrecto)
`auth.ts:191-215` compara el claim `role` de Supabase, que siempre vale
`authenticated`, contra `guest/member/admin/owner`. Si alguien lo usara,
respondería 403 a todos. Ninguna ruta lo usa; solo sus tests en `auth.test.ts`.
Propuesta: eliminar el middleware y esos tests. No cambia ningún contrato.

### 1.5 Tolerancia de reloj (opcional)
Agregar `clockTolerance: 5` en `verify` evita rechazos por pocos segundos de
desfase entre servidores. No cambia el contrato.

---

## 2. `workspace.ts`

### 2.1 Rechazar workspaces inactivos — **cambia el contrato (latente)**
El middleware carga `membership.workspace.is_active` (`workspace.ts:143-148`), pero
no lo verifica. Un workspace desactivado sigue siendo accesible para sus miembros.
Hoy está latente porque ninguna ruta desactiva workspaces.
```ts
if (!membership.workspace.is_active) {
  res.status(404).json({ error: 'Workspace not found' });
  return;
}
```
**Decisión:** 404 (oculta que el workspace existe) o 403 (consistente con
membresía inactiva).

### 2.2 Roles fuera del conjunto esperado
Si la base tiene un rol desconocido o en minúsculas (`'owner'`),
`ROLE_HIERARCHY[role]` vale `undefined` y la respuesta es 403: falla cerrada, que
es lo correcto. Propuesta:
- No normalizar a mayúsculas en código, porque aceptaría datos inválidos en silencio.
- Registrar un `console.warn` con el id de la membresía para detectarlo.
- Corrección de fondo: un `CHECK (role IN ('OWNER','ADMIN','MEMBER','GUEST'))` o un
  enum en el schema. Es un **cambio de schema y requiere migración**. Ver `[VERIFICAR-6]`
  en `docs/sql/BORRADOR-RLS.sql`.

### 2.3 `extractWorkspaceId`
Correcto: lee solo `req.params.workspaceId`. No requiere cambios.

---

## 3. `members.ts`: comportamiento actual, fijado en los tests

Los tests de integración nuevos (`app.integration.test.ts`, bloque 8) fijan el
comportamiento **actual**. Los que dicen "COMPORTAMIENTO ACTUAL" son decisiones o
defectos abiertos. Si se cambia el código, hay que cambiar el test en el mismo commit.

| # | Comportamiento actual | Problema | Propuesta | ¿Cambia el contrato? |
|---|---|---|---|---|
| 3.1 | Reincorporar a un miembro desactivado devuelve **409** "already a member" y sigue inactivo | Error de diseño: es imposible volver a invitar a alguien | Si existe la membresía y está inactiva, hacer `update` (`is_active=true`, rol nuevo, `invited_by`) respetando `ASSIGNABLE_ROLES` | Sí (409 → 201 o 200) |
| 3.2 | `role: 'OWNER'` en POST devuelve **400** "Invalid role" | La rama 403 de `members.ts:208` es inalcanzable | Unificar: rol fuera del enum → 400; rol válido pero no asignable → 403. Eliminar la rama muerta | Sí, menor |
| 3.3 | Rol inválido o ausente en PATCH devuelve **403** | Inconsistente con POST, que responde 400 | Validar el rol primero y responder 400 | Sí, menor |
| 3.4 | MEMBER y GUEST no pueden salir del workspace: **403** | No existe "abandonar workspace" | **Decisión de producto:** permitir `DELETE` sobre uno mismo para cualquier rol menos el último OWNER | Sí |
| 3.5 | No hay forma de asignar OWNER | No se puede transferir la propiedad | **Decisión de producto:** endpoint o regla de transferencia (solo OWNER, en transacción con `FOR UPDATE`) | Sí, endpoint nuevo |
| 3.6 | ADMIN no puede degradarse a sí mismo: 403 | Consecuencia de "ADMIN no modifica ADMIN" | Decidir si se permite la auto-degradación | Sí |
| 3.7 | `GET` ordena por `role` alfabéticamente (ADMIN, GUEST, MEMBER, OWNER) | Detalle cosmético | Ordenar en la aplicación por jerarquía | No |

### Código muerto en `members.ts`
- `SELF_MODIFIABLE_ROLES` (líneas 56-61): está definido y no se usa.
- El control de auto-elevación (líneas 362-372) es inalcanzable en la práctica:
  `MODIFIABLE_ROLES` ya impide asignar un rol superior.
- `extractParamId` maneja arrays, que Express 5 no produce para parámetros de ruta.

### Concurrencia (fuera de este alcance)
PATCH y DELETE bloquean de verdad la fila del workspace (`SELECT … FOR UPDATE`).
Los tests en memoria **no** prueban la concurrencia: hacen falta tests contra
PostgreSQL real con dos transacciones simultáneas. No propongo cambios sin esa
prueba.

---

## 4. Cobertura de tests después de esta etapa

- 32 tests nuevos sobre `/members`: GET (3), POST (10), PATCH (11) y DELETE (8),
  incluidos el aislamiento entre workspaces, la escalada de roles y el último OWNER.
- Validación de todas las consultas Prisma de la suite contra el cliente real.
- Tests de mutación: introduje cuatro errores en `members.ts` y cada uno hizo fallar al
  menos un test: último OWNER (2 fallos), GET con miembros inactivos (1), ADMIN que
  asigna ADMIN (1) y ADMIN que borra ADMIN u OWNER (1).
- La base en memoria aplica ahora los `@id`/`@unique`/`@@unique` del schema (P2002)
  y traduce `connect` a claves foráneas, como Prisma.
- **Sigue sin probarse:** concurrencia, SQL crudo contra PostgreSQL real y P2003
  (claves foráneas).
