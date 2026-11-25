# mh-bot

Asistente de Telegram de Monitoreo Hídrico. Es un **adaptador de canal**: recibe mensajes de Telegram, llama a `mh-api` y responde. **No es una segunda API y no accede a la base de datos.** Todo lo que sabe o puede hacer lo decide `mh-api`, que valida cada operación en nombre del usuario real.

```
Telegram ─ long-polling ─▶ mh-bot ─ HTTP + token propio ─▶ mh-api ─▶ base de datos / servicios
 (mensajes)                 vinculación · menús              autorización · restricciones · auditoría
mh-process ── sendMessage (alarmas, sin cambios) ──▶ Telegram
```

**Estado: fase 2 (esqueleto aislado).** Solo vinculación y cuenta. Las consultas (fase 4), las acciones con confirmación (fase 5) y el asistente de lenguaje libre (fase 6) vienen después. Plan completo: `../plan-asistente-telegram/PLAN_ASISTENTE_TELEGRAM.md`.

## Reglas que el código hace cumplir

- **Apagado por defecto.** Con `BOT_HABILITADO=false` solo responde `/health`: no crea ningún cliente ni abre ninguna conexión (ni a Telegram ni a `mh-api`), aunque haya tokens cargados.
- **Sin base de datos.** Sin `pg`, `DATABASE_URL`, Redis ni `mh-shared`; una prueba lo verifica. En esta fase solo llama a tres rutas de `mh-api`: `POST /bot/vincular`, `GET /bot/yo` y `POST /bot/desvincular`.
- **Solo chats privados** de personas: se ignoran grupos, canales y otros bots. El usuario sale SIEMPRE del `from.id` que entrega Telegram; nada del texto cambia la identidad.
- **Un mensaje, una vez.** Cada `update_id` se procesa una sola vez; el apagado es ordenado (termina el mensaje en curso y confirma lo procesado ante Telegram), así un reinicio no lo reprocesa.
- **Límite de uso** por usuario (`BOT_LIMITE_POR_MIN`, 30 por defecto). Reintentos con espera creciente ante fallos de Telegram (respeta `retry_after`); `/health` pasa a `503` tras 3 fallos seguidos.
- **Secretos.** El token de Telegram viaja en la URL de la API de Telegram: nunca se registra ni queda en un mensaje de error. Los errores de configuración nombran la variable, no su valor.
- **Una sola instancia por token** de Telegram (dos con `getUpdates` se pisan). `mh-process` usa el **mismo** bot pero solo envía.

## Comandos

| Comando | Qué hace |
|---|---|
| `/start <código>` | Vincula este Telegram con la cuenta (el código se genera en «Mi cuenta» de la web; vale 10 minutos y es de un solo uso) |
| `/estado` | Muestra la cuenta vinculada y sus proyectos con el rol |
| `/desvincular` | Desvincula este Telegram |
| `/ayuda` | Lista los comandos |

Cualquier otro texto recibe «por ahora solo entiendo comandos».

## Configuración (`.env.example`)

| Variable | Por defecto | Para qué |
|---|---|---|
| `BOT_HABILITADO` | `false` | Interruptor general (debe coincidir con el de `mh-api`) |
| `TELEGRAM_BOT_TOKEN` | — | Token de BotFather (obligatorio si está habilitado) |
| `BOT_SERVICE_TOKEN` | — | Token propio del bot ante `mh-api` (≥ 24 caracteres, distinto de `SERVICE_TOKEN`) |
| `API_URL` | `http://mh-api:3000/api/v1` | `mh-api` con su prefijo de versión |
| `TELEGRAM_API_URL` | `https://api.telegram.org` | Solo para el servidor falso de pruebas; en producción debe ser el oficial |
| `PORT` | `3400` | `/health` y `/metrics` (internos; no se publica el puerto) |
| `BOT_LIMITE_POR_MIN` · `POLL_TIMEOUT_S` · `ESPERA_ERROR_MAX_S` | 30 · 25 · 30 | Límite por usuario, espera del long-polling y espera máxima entre reintentos |

Un valor vacío vale lo mismo que no definirlo (así lo pasa `docker compose`).

## Desarrollo y pruebas

```powershell
npm install
npm run lint ; npm test ; npm run build
npm run telegram-falso        # servidor falso de Telegram en :4010 (token de prueba); mh-bot con TELEGRAM_API_URL=http://127.0.0.1:4010
```

Las pruebas incluyen el cliente HTTP real de Telegram contra el servidor falso (`scripts/telegram-falso.ts`: `getMe`, `getUpdates` con offset que confirma y long-polling, `sendMessage`, errores 401/429/500) y el cliente de `mh-api` contra una API falsa. El recorrido completo con `mh-api` real y PostgreSQL real está en `../entorno-local/PROCEDIMIENTO_PRUEBAS.md` (T-bot).

## Despliegue

Imagen `ghcr.io/<owner>/mh-bot:main` (CI en `.github/workflows/ci.yml`), perfil `bot` en `../mh-infra/docker-compose.yml` y sección 2.7b de `../mh-infra/EASYPANEL.md`. Sin puertos publicados y sin dominio. Requiere la migración 025 de `mh-infra` y `mh-api` ≥ 0.10.0 con `BOT_HABILITADO=true`.
