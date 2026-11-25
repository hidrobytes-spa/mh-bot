import 'dotenv/config';
import { crearAplicacion } from './app.js';
import { cargarConfig } from './config/env.js';
import { logger } from './lib/logger.js';

process.on('unhandledRejection', (e) => logger.error({ err: (e as Error)?.message }, 'unhandledRejection'));
process.on('uncaughtException', (e) => { logger.fatal({ err: e.message }, 'uncaughtException'); process.exit(1); });

const c = cargarConfig(process.env);
if (!c.ok) {
  // Solo los nombres de las variables y el motivo: nunca sus valores.
  console.error('[env] configuración inválida:', c.errores);
  process.exit(1);
}

const app = crearAplicacion(c.config);
await app.iniciar();
logger.info({ puerto: app.puerto(), habilitado: c.config.BOT_HABILITADO }, 'mh-bot escuchando');

let apagando = false;
for (const senal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(senal, async () => {
    if (apagando) return;
    apagando = true;
    logger.info({ senal }, 'apagando');
    try { await app.detener(); } catch (e) { logger.error({ err: (e as Error).message }, 'error al apagar'); }
    process.exit(0);
  });
}
