import { ClienteApi } from './api/cliente.js';
import { ServicioBot, type EstadoServicio } from './bot/servicio.js';
import type { Config } from './config/env.js';
import { crearServidorHealth } from './http/health.js';
import { logger } from './lib/logger.js';
import { crearTelegramReal } from './telegram/real.js';
import type { Telegram } from './telegram/tipos.js';
import type { Api } from './bot/comandos.js';
import { Navegador, type ApiConsultas } from './bot/navegacion.js';
import type { ApiEscritura } from './bot/escritura.js';

export interface Dependencias {
  /** Para pruebas: un Telegram o una API distintos de los reales. */
  telegram?: Telegram;
  api?: Api & ApiConsultas & Partial<ApiEscritura>;
  fetchFn?: typeof fetch;
  dormir?: (ms: number, senal?: AbortSignal) => Promise<void>;
}

export interface Aplicacion {
  iniciar(): Promise<void>;
  detener(): Promise<void>;
  estado(): Record<string, unknown> & { estado: string };
  /** Puerto en el que escucha /health (útil con PORT=0). */
  puerto(): number;
}

/**
 * Arma el servicio. Con BOT_HABILITADO=false (lo normal) SOLO existe /health: no se crea ningún cliente de Telegram ni de la API y no se abre ninguna
 * conexión saliente. Con el bot encendido hace long-polling (sin webhook: no expone ningún puerto de entrada salvo /health, que es interno).
 */
export function crearAplicacion(cfg: Config, deps: Dependencias = {}): Aplicacion {
  const api = cfg.BOT_HABILITADO ? (deps.api ?? new ClienteApi({ url: cfg.API_URL, token: cfg.BOT_SERVICE_TOKEN!, fetchFn: deps.fetchFn })) : null;
  const servicio = cfg.BOT_HABILITADO
    ? new ServicioBot({
      telegram: deps.telegram ?? crearTelegramReal({ token: cfg.TELEGRAM_BOT_TOKEN!, urlBase: cfg.TELEGRAM_API_URL, fetchFn: deps.fetchFn }),
      api: api!, navegador: new Navegador({ api: api!, appUrl: cfg.APP_URL, ...(cfg.BOT_ESCRITURA ? { escritura: api! as ApiEscritura } : {}) }),
      pollTimeoutS: cfg.POLL_TIMEOUT_S, limitePorMin: cfg.BOT_LIMITE_POR_MIN, esperaErrorMaxS: cfg.ESPERA_ERROR_MAX_S, dormir: deps.dormir,
    })
    : null;

  const estado = (): Record<string, unknown> & { estado: string } => (servicio
    ? { ...servicio.estado() }
    : { estado: 'apagado', motivo: 'BOT_HABILITADO=false: no hay conexión con Telegram ni con la plataforma' });
  const http = crearServidorHealth(estado);

  return {
    async iniciar() {
      await new Promise<void>((resolver) => http.listen(cfg.PORT, '0.0.0.0', resolver));
      if (servicio) await servicio.iniciar(); else logger.info('mh-bot apagado (BOT_HABILITADO=false): solo responde /health');
    },
    async detener() {
      await servicio?.detener();
      await new Promise<void>((resolver) => http.close(() => resolver()));
    },
    estado,
    puerto() { const d = http.address(); return typeof d === 'object' && d ? d.port : cfg.PORT; },
  };
}

export type { EstadoServicio };
