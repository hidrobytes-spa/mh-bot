import { z } from 'zod';

/** docker compose pasa «» a las variables sin definir: un valor vacío vale lo mismo que no definirlo. */
const vacioEsAusente = (v: unknown): unknown => (v === '' ? undefined : v);

const Esquema = z.object({
  NODE_ENV: z.preprocess(vacioEsAusente, z.enum(['development', 'test', 'production']).default('development')),
  PORT: z.preprocess(vacioEsAusente, z.coerce.number().int().min(0).max(65535).default(3400)),
  LOG_LEVEL: z.preprocess(vacioEsAusente, z.enum(['trace', 'debug', 'info', 'warn', 'error', 'silent']).default('info')),

  /** Interruptor general. Apagado: solo /health, ninguna conexión saliente. */
  BOT_HABILITADO: z.preprocess(vacioEsAusente, z.enum(['true', 'false']).default('false')).transform((v) => v === 'true'),
  /**
   * Acciones desde el chat (reconocer/resolver alarmas, crear bitácora, medición y aforo), siempre con confirmación. Apagado por defecto: sin esto el bot solo consulta.
   * Debe coincidir con BOT_ESCRITURA de mh-api, que es quien realmente lo impone (sin él responde 403 aunque este valor esté encendido).
   */
  BOT_ESCRITURA: z.preprocess(vacioEsAusente, z.enum(['true', 'false']).default('false')).transform((v) => v === 'true'),
  /**
   * Asistente de texto libre con un modelo de lenguaje externo (fase 6). Apagado por defecto: sin esto ningún texto ni dato sale hacia ningún proveedor y el bot
   * solo entiende comandos y botones. Encenderlo exige una decisión previa sobre qué datos pueden salir (ver docs de la fase 6).
   */
  ASISTENTE_LLM: z.preprocess(vacioEsAusente, z.enum(['true', 'false']).default('false')).transform((v) => v === 'true'),
  /**
   * El mismo asistente para el chat de la web (consulta, sin escritura). Apagado por defecto. Lo llama mh-api (con BOT_SERVICE_TOKEN) en /interno/asistente-web; exige ASISTENTE_LLM.
   * El puerto del bot es interno: no se publica fuera de la red de la plataforma.
   */
  ASISTENTE_WEB: z.preprocess(vacioEsAusente, z.enum(['true', 'false']).default('false')).transform((v) => v === 'true'),
  /** Clave del proveedor (Anthropic). Solo se usa en la cabecera x-api-key; nunca se registra. */
  ANTHROPIC_API_KEY: z.preprocess(vacioEsAusente, z.string().min(20, 'mínimo 20 caracteres').optional()),
  ASISTENTE_MODELO: z.preprocess(vacioEsAusente, z.string().min(3).max(80).default('claude-haiku-5-5')),
  ASISTENTE_API_URL: z.preprocess(vacioEsAusente, z.string().url().default('https://api.anthropic.com')),
  /** Mensajes por persona y día. */
  ASISTENTE_LIMITE_DIA: z.preprocess(vacioEsAusente, z.coerce.number().int().positive().default(30)),
  /** Tope de tokens (entrada + salida) por día para todo el bot: tope de gasto. */
  ASISTENTE_TOPE_TOKENS_DIA: z.preprocess(vacioEsAusente, z.coerce.number().int().positive().default(300_000)),
  ASISTENTE_MAX_TOKENS: z.preprocess(vacioEsAusente, z.coerce.number().int().min(100).max(4000).default(700)),
  ASISTENTE_TIMEOUT_S: z.preprocess(vacioEsAusente, z.coerce.number().int().min(5).max(120).default(25)),
  /** Registrar en el log el contenido exacto enviado al proveedor (por omisión solo metadatos: herramientas, tokens, tiempos). */
  ASISTENTE_LOG_CONTENIDO: z.preprocess(vacioEsAusente, z.enum(['true', 'false']).default('false')).transform((v) => v === 'true'),
  /** Token de BotFather («123456:ABC…»). Es el mismo bot que envía las alarmas desde mh-process. */
  TELEGRAM_BOT_TOKEN: z.preprocess(vacioEsAusente, z.string().regex(/^\d{5,}:[A-Za-z0-9_-]{20,}$/, 'no tiene la forma de un token de BotFather').optional()),
  TELEGRAM_API_URL: z.preprocess(vacioEsAusente, z.string().url().default('https://api.telegram.org')),
  /** mh-api, con el prefijo de versión. */
  API_URL: z.preprocess(vacioEsAusente, z.string().url().default('http://mh-api:3000/api/v1')),
  /** URL pública de la web (https), solo para el botón «Abrir en la web». Telegram no admite enlaces a localhost. Opcional. */
  APP_URL: z.preprocess(vacioEsAusente, z.string().url().optional()),
  /** Token propio del bot ante mh-api (BOT_SERVICE_TOKEN de la API). */
  BOT_SERVICE_TOKEN: z.preprocess(vacioEsAusente, z.string().min(24, 'mínimo 24 caracteres').optional()),

  BOT_LIMITE_POR_MIN: z.preprocess(vacioEsAusente, z.coerce.number().int().positive().default(30)),
  POLL_TIMEOUT_S: z.preprocess(vacioEsAusente, z.coerce.number().int().min(1).max(50).default(25)),
  ESPERA_ERROR_MAX_S: z.preprocess(vacioEsAusente, z.coerce.number().int().min(1).max(300).default(30)),
});

const marcadorDeEjemplo = (v: string | undefined) => /CAMBIAR/i.test(v ?? '');

const EsquemaSeguro = Esquema.superRefine((e, ctx) => {
  if (e.BOT_HABILITADO) {
    if (!e.TELEGRAM_BOT_TOKEN) ctx.addIssue({ code: 'custom', path: ['TELEGRAM_BOT_TOKEN'], message: 'BOT_HABILITADO exige TELEGRAM_BOT_TOKEN' });
    if (!e.BOT_SERVICE_TOKEN) ctx.addIssue({ code: 'custom', path: ['BOT_SERVICE_TOKEN'], message: 'BOT_HABILITADO exige BOT_SERVICE_TOKEN (el mismo de mh-api)' });
  }
  if (e.ASISTENTE_LLM) {
    if (!e.BOT_HABILITADO) ctx.addIssue({ code: 'custom', path: ['ASISTENTE_LLM'], message: 'ASISTENTE_LLM exige BOT_HABILITADO=true' });
    if (!e.ANTHROPIC_API_KEY) ctx.addIssue({ code: 'custom', path: ['ANTHROPIC_API_KEY'], message: 'ASISTENTE_LLM exige ANTHROPIC_API_KEY' });
  }
  if (e.ASISTENTE_WEB && !e.ASISTENTE_LLM) ctx.addIssue({ code: 'custom', path: ['ASISTENTE_WEB'], message: 'ASISTENTE_WEB exige ASISTENTE_LLM=true' });
  if (e.NODE_ENV === 'production') {
    if (marcadorDeEjemplo(e.ANTHROPIC_API_KEY)) ctx.addIssue({ code: 'custom', path: ['ANTHROPIC_API_KEY'], message: 'conserva el valor de ejemplo (CAMBIAR…): define una clave real' });
    // En producción los datos solo pueden ir al proveedor oficial: una URL distinta enviaría la clave y las conversaciones a otro lado.
    if (e.ASISTENTE_LLM && e.ASISTENTE_API_URL !== 'https://api.anthropic.com') ctx.addIssue({ code: 'custom', path: ['ASISTENTE_API_URL'], message: 'en producción debe ser https://api.anthropic.com' });
    if (marcadorDeEjemplo(e.BOT_SERVICE_TOKEN)) ctx.addIssue({ code: 'custom', path: ['BOT_SERVICE_TOKEN'], message: 'conserva el valor de ejemplo (CAMBIAR…): define un secreto real' });
    // En producción el bot habla con Telegram de verdad: una URL distinta (el servidor falso de pruebas) sería enviar el token a otro lado.
    if (e.TELEGRAM_API_URL !== 'https://api.telegram.org') ctx.addIssue({ code: 'custom', path: ['TELEGRAM_API_URL'], message: 'en producción debe ser https://api.telegram.org' });
  }
});

export type Config = z.infer<typeof EsquemaSeguro>;
export type ResultadoConfig = { ok: true; config: Config } | { ok: false; errores: Record<string, string[] | undefined> };

/** Valida las variables de entorno sin terminar el proceso (así se puede probar). Los errores nunca incluyen los valores recibidos. */
export function cargarConfig(origen: Record<string, string | undefined>): ResultadoConfig {
  const r = EsquemaSeguro.safeParse(origen);
  return r.success ? { ok: true, config: r.data } : { ok: false, errores: r.error.flatten().fieldErrors as Record<string, string[] | undefined> };
}
