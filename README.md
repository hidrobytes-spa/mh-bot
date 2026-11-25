# mh-bot

Asistente de Telegram de Monitoreo Hídrico. Es un **adaptador de canal**: recibe mensajes de Telegram, llama a `mh-api` y responde. **No es una segunda API y no accede a la base de datos.** Todo lo que sabe o puede hacer lo decide `mh-api`, que valida cada operación en nombre del usuario real.

```
Telegram ─ long-polling ─▶ mh-bot ─ HTTP + token propio ─▶ mh-api ─▶ base de datos / servicios
 (mensajes)                 vinculación · menús              autorización · restricciones · auditoría
mh-process ── sendMessage (alarmas, sin cambios) ──▶ Telegram
```

**Estado: fase 5 (acciones con confirmación).** Vinculación, cuenta, consultas por menús y botones y, **solo con `BOT_ESCRITURA=true`**, reconocer/resolver alarmas y crear bitácora, mediciones y aforos, siempre con confirmación. **Nunca edita ni elimina nada.** El asistente de lenguaje libre (fase 6) viene después. Plan completo: `../plan-asistente-telegram/PLAN_ASISTENTE_TELEGRAM.md`.

## Reglas que el código hace cumplir

- **Apagado por defecto.** Con `BOT_HABILITADO=false` solo responde `/health`: no crea ningún cliente ni abre ninguna conexión (ni a Telegram ni a `mh-api`), aunque haya tokens cargados.
- **Sin base de datos.** Sin `pg`, `DATABASE_URL`, Redis ni `mh-shared`; una prueba lo verifica. Solo llama a `mh-api`: sus tres rutas de cuenta (`POST /bot/vincular`, `GET /bot/yo`, `POST /bot/desvincular`) y `GET` de consulta de la lista blanca de la API (`mh-api/src/services/botRutas.ts`); nunca PUT, PATCH ni DELETE: **no existe ninguna forma de editar ni eliminar**. Con `BOT_ESCRITURA=false` (lo normal) ninguna vista ofrece acciones. Con `BOT_ESCRITURA=true` solo **crea** (reconocer, resolver con comentario, bitácora, medición, aforo), siempre tras una confirmación de un solo uso (ligada a la cuenta y al vínculo de Telegram con los que se pidió; los valores se capturan con las mismas reglas que el formulario web (un único separador decimal, «,» o «.»; el nivel del aforo hasta 3 decimales; el caudal sin negativos) y se confirman, envían y guardan exactamente como se escribieron, sin redondear ni agregar ceros), con los permisos y restricciones del usuario que valida `mh-api`, y marcado «vía Telegram». Cada consulta y cada acción queda en la auditoría de la API (`origen = telegram`).
- **Solo chats privados** de personas: se ignoran grupos, canales y otros bots. El usuario sale SIEMPRE del `from.id` que entrega Telegram; nada del texto cambia la identidad.
- **Un mensaje, una vez.** Cada `update_id` se procesa una sola vez; el apagado es ordenado (termina el mensaje en curso y confirma lo procesado ante Telegram), así un reinicio no lo reprocesa.
- **Límite de uso** por usuario (`BOT_LIMITE_POR_MIN`, 30 por defecto). Reintentos con espera creciente ante fallos de Telegram (respeta `retry_after`); `/health` pasa a `503` tras 3 fallos seguidos.
- **Secretos.** El token de Telegram viaja en la URL de la API de Telegram: nunca se registra ni queda en un mensaje de error. Los errores de configuración nombran la variable, no su valor.
- **Una sola instancia por token** de Telegram (dos con `getUpdates` se pisan). `mh-process` usa el **mismo** bot pero solo envía.

## Comandos

| Comando | Qué hace |
|---|---|
| `/start <código>` | Vincula este Telegram con la cuenta (el código se genera en «Mi cuenta» de la web; vale 10 minutos y es de un solo uso) |
| `/menu` | Menú del proyecto con botones: estado general, estaciones, alarmas, motor de alarmas, gestión hídrica y bitácora (con varios proyectos, primero se elige uno) |
| `/buscar <texto>` | Busca estaciones por nombre y las ofrece como botones |
| `/panel` · `/alarmas` · `/derechos` · `/bitacora` · `/motor` | Atajos a esas consultas en el proyecto elegido |
| `/proyecto` | Cambiar de proyecto |
| `/cancelar` | Cancela un registro o una confirmación a medias |
| `/estado` | Muestra la cuenta vinculada y sus proyectos con el rol |
| `/desvincular` | Desvincula este Telegram |
| `/ayuda` | Lista los comandos |

Cualquier otro texto recibe «por ahora solo entiendo comandos y botones».

### Qué muestra cada consulta

Estado general, estaciones (🟢 en línea · 🟡 sin datos · ⚪ nunca transmitió), ficha de estación (últimos valores con unidades; el nivel freático se rotula como profundidad al agua), extracción (hoy, 7 días, mes y año), conexión (frecuencia y eventos), alarmas abiertas y resueltas, estado del motor, saldo de derechos del año en curso (aclara que no es dato oficial de la DGA), mediciones de terreno, aforos, turnos y bitácora. Fechas en la hora del proyecto y números es-CL, igual que la web. Lo que el usuario puede ver lo decide `mh-api` (restricciones por estación, bitácora privada…); el bot no lo calcula.

## Configuración (`.env.example`)

| Variable | Por defecto | Para qué |
|---|---|---|
| `BOT_HABILITADO` | `false` | Interruptor general (debe coincidir con el de `mh-api`) |
| `BOT_ESCRITURA` | `false` | Acciones con confirmación (reconocer/resolver, bitácora, medición, aforo). Debe coincidir con el de `mh-api`, que es quien lo impone |
| `TELEGRAM_BOT_TOKEN` | — | Token de BotFather (obligatorio si está habilitado) |
| `BOT_SERVICE_TOKEN` | — | Token propio del bot ante `mh-api` (≥ 24 caracteres, distinto de `SERVICE_TOKEN`) |
| `API_URL` | `http://mh-api:3000/api/v1` | `mh-api` con su prefijo de versión |
| `APP_URL` | — | URL https de la web: agrega «Abrir en la web» en las consultas (Telegram no admite enlaces a localhost) |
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

Imagen `ghcr.io/<owner>/mh-bot:main` (CI en `.github/workflows/ci.yml`), perfil `bot` en `../mh-infra/docker-compose.yml` y sección 2.7b de `../mh-infra/EASYPANEL.md`. Sin puertos publicados y sin dominio. Requiere la migración 025 de `mh-infra` y `mh-api` ≥ 0.13.0 con `BOT_HABILITADO=true` (y `BOT_ESCRITURA=true` solo para habilitar las acciones).
