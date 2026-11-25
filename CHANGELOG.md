# Changelog — mh-bot

## 0.1.0 — 2026-11-26

Asistente de Telegram, Fase 2: esqueleto aislado con Telegram simulado. **Apagado por defecto.**

- **Servicio nuevo** (`mh-bot`), Node 22 / TypeScript, sin base de datos: solo habla con `mh-api` (`POST /bot/vincular`, `GET /bot/yo`, `POST /bot/desvincular`) con su token propio (`BOT_SERVICE_TOKEN`) y `x-mh-actor: telegram:<id>`.
- **Interruptor:** con `BOT_HABILITADO=false` solo responde `/health` y no abre ninguna conexión (verificado con un `fetch` espía y en una imagen sin red).
- **Telegram:** interfaz con dos implementaciones, la real (long-polling por HTTPS, sin webhook) y una simulada en memoria; más `scripts/telegram-falso.ts`, un servidor HTTP falso para probar el cliente real y el recorrido completo sin Telegram.
- **Comandos:** `/start <código>`, `/estado`, `/desvincular`, `/ayuda`. Texto libre: «por ahora solo entiendo comandos».
- **Seguridad del canal:** solo chats privados de personas; el usuario sale del `from.id` de Telegram; cada `update_id` se procesa una vez; límite por usuario; el token de Telegram nunca se registra; los errores de configuración no repiten valores.
- **Robustez:** reintentos con espera creciente y `retry_after`; `/health` en `503` tras 3 fallos seguidos; apagado ordenado que confirma lo procesado ante Telegram (un reinicio no lo reprocesa).
- **Pruebas:** 36 (`npm test`): configuración, comandos, bucle de servicio, cliente real de Telegram contra el servidor falso, cliente de `mh-api` contra una API falsa y arquitectura (sin base de datos, solo rutas `/bot/*`). Aceptación de punta a punta con `mh-api` real y PostgreSQL real: 27 comprobaciones.
- **Despliegue:** `Dockerfile` (usuario `node`, `HEALTHCHECK`), CI con imagen a GHCR y perfil `bot` en el compose de `mh-infra`.
- **Conocido:** `npm audit` marca 1 vulnerabilidad alta en `zod` 3.x (consumo de memoria al validar colecciones enormes); aquí `zod` solo valida variables de entorno y el arreglo exige zod 4 (cambio mayor), igual que en los otros repos.
