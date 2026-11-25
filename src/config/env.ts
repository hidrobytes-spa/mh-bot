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
  if (e.NODE_ENV === 'production') {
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
