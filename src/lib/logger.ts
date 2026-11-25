import pino from 'pino';

// No depende de la configuración para que los módulos puros sean importables en pruebas.
// El token de Telegram viaja en la URL de la API de Telegram: nunca se registra una URL completa ni un error sin pasar por `sinSecretos`.
export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { servicio: 'mh-bot' },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: ['token', '*.token', 'botToken', 'TELEGRAM_BOT_TOKEN', 'BOT_SERVICE_TOKEN', 'authorization', '*.authorization'],
});

/** Quita de un texto (p. ej. el mensaje de un error de red que cita la URL) cada secreto indicado. */
export function sinSecretos(texto: string, secretos: Array<string | undefined>): string {
  let t = texto;
  for (const s of secretos) if (s && s.length >= 8) t = t.split(s).join('***');
  return t;
}
