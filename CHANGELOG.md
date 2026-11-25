# Changelog — mh-bot

## 0.2.0 — 2026-11-26

Asistente de Telegram, Fase 4: **consultas de solo lectura** por menús y botones (sin IA). Sigue apagado por defecto (`BOT_HABILITADO=false`). Requiere `mh-api` ≥ 0.12.0.

- **Menús y botones.** `/menu` (menú del proyecto), con navegación por botones que **edita el mismo mensaje** (el chat no se llena). El bot no guarda el estado de la conversación: cada botón lleva lo necesario en su `callback_data` (≤ 64 bytes, solo enteros y letras de una lista cerrada); lo que no sea exactamente una acción conocida se rechaza y no se reenvía. En memoria solo queda el proyecto elegido (12 h) y una caché de 60 s de los proyectos del usuario.
- **Consultas:** estado general (en línea / sin datos / sin transmitir nunca, alarmas abiertas), lista de estaciones con filtros y páginas de 8, **ficha de estación** (estado, hora local, últimos valores visibles con sus unidades), **extracción** (hoy, 7 días, mes, año), **conexión** (frecuencia y eventos recientes), **alarmas** abiertas y resueltas (del proyecto o de una estación), **motor de alarmas**, **gestión hídrica** (saldo de derechos del año en curso, mediciones, aforos, turnos) y **bitácora**. Comandos: `/menu`, `/buscar <texto>`, `/panel`, `/alarmas`, `/derechos`, `/bitacora`, `/motor`, `/proyecto` (más `/estado`, `/start`, `/desvincular`, `/ayuda`).
- **Igual que la web.** Mismas decisiones: manda `sin_datos` de la API (`online = false` también cuenta), mismos decimales por variable (contadores de volumen sin decimales), caudal de estaciones DGA en m³/s con la equivalencia en L/s, nivel freático rotulado como **profundidad al agua**, números es-CL y fechas **en la hora del proyecto**. El saldo de derechos aclara que se calcula con la telemetría y no es un dato oficial de la DGA.
- **Permisos.** El bot no decide nada: cada llamada va en nombre del usuario y `mh-api` aplica sus restricciones. Un botón forjado hacia una estación o proyecto ajeno recibe «No tienes acceso a eso con tu cuenta»; si el usuario desvincula su Telegram desde la web, el bot dice «no está vinculado» y olvida su caché. Errores 500 muestran el código de referencia de la API.
- **Seguridad de los textos.** Lo que viene de la plataforma o de usuarios (títulos de bitácora, nombres) es dato: una línea, sin caracteres de control ni de dirección, acotado; todo sale como texto plano. Cada mensaje se acota a lo que admite Telegram (4096). Botón opcional «Abrir en la web» solo con `APP_URL` https (Telegram no admite localhost).
- **Solo consulta, por código.** El cliente solo hace GET de la lista blanca de `mh-api` (más `/bot/vincular`, `/bot/yo` y `/bot/desvincular`); ninguna vista ofrece reconocer, resolver, editar, eliminar ni crear (lo verifican las pruebas, incluida una comprobación cruzada contra `mh-api/src/services/botRutas.ts`).
- **Telegram:** teclado en línea, `editMessageText` y `answerCallbackQuery` en el cliente real, el simulado y el servidor falso (`/_pulsar`, `/_editados`); los botones y los mensajes comparten el límite de uso por usuario; el callback siempre se responde.
- **Pruebas:** 83 (`npm test`). Aceptación de punta a punta con `mh-api` real y PostgreSQL real, 6 usuarios de distintos permisos (administrador, operador y lector restringidos, lector sin restricciones, usuario de otro proyecto y usuario con dos proyectos): 43 comprobaciones.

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
