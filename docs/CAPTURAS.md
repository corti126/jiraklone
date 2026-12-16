# Capturas para el portfolio

Ninguna captura está tomada todavía para el portfolio. Las de `e2e/capturas/` (ignoradas por git) son de
pruebas automáticas con datos de prueba y no sirven como material de presentación.

Recomendación: tomarlas en la app desplegada (o en local contra staging) con un workspace de demostración
con datos creíbles (3 proyectos, 15–25 issues con distintas prioridades, 4–5 labels, 2–3 miembros).
Sin datos personales reales ni emails reales de terceros. Ventana de escritorio 1440×900 y móvil 390×844.

| # | Pantalla | Qué tiene que mostrar | Tamaño |
|---|---|---|---|
| 1 | Login | Panel de marca y formulario; idealmente con un error de validación visible | escritorio |
| 2 | Dashboard / lista de workspaces | Varios workspaces con su rol | escritorio |
| 3 | Resumen del workspace | Totales, avance por proyecto, prioridades, mis issues y actividad reciente | escritorio |
| 4 | Kanban | 3–4 columnas con tarjetas, labels, prioridades y avatares; un filtro activo | escritorio |
| 5 | Kanban arrastrando | Una tarjeta en pleno drag con la columna destino resaltada | escritorio |
| 6 | Issue Drawer | Detalle con descripción, labels, responsable y la pestaña de comentarios o actividad | escritorio |
| 7 | Ajustes del proyecto | Columnas, issues archivados con "Restaurar" | escritorio |
| 8 | Miembros y labels | Tabla de miembros con roles distintos y labels con colores | escritorio |
| 9 | Notificaciones | Panel abierto con leídas y no leídas | escritorio |
| 10 | Vista responsive | Kanban y detalle del issue en móvil (menú lateral cerrado) | móvil |
| 11 | Error amable | Por ejemplo, sesión expirada en `/login?expired=1` | escritorio |

Para la entrevista sirve también una captura de la terminal con las suites en verde
(`npm test`, `npm run test:e2e:local`) y el diagrama de `docs/ARQUITECTURA.md`.
