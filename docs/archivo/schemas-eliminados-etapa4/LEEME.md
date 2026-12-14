# Schemas eliminados en la etapa 4 (D8) – solo archivo

Copias exactas de los dos schemas alternativos que existían en `packages/db/` antes de la
consolidación D8. **No son schemas activos**: la extensión `.txt` evita que Prisma o el editor
los traten como tales. El único schema del proyecto es `packages/db/schema.prisma`.

| Archivo | Contenido original |
|---|---|
| `prisma-schema.prisma.txt` | 3 modelos obsoletos (User, Project, Issue) |
| `prisma-schema-full.prisma.txt` | 12 modelos, incluye `WorkspaceInvitation` (no incorporado) |

Para recuperarlos como referencia, copiarlos fuera de esta carpeta. No restaurarlos en
`packages/db/` sin una decisión explícita.
