import { ClienteApi } from './api/cliente.js';
import { ServicioBot, type EstadoServicio } from './bot/servicio.js';
import type { Config } from './config/env.js';
import { crearServidorHealth } from './http/health.js';
import { crearManejadorInterno } from './http/interno.js';
import { logger } from './lib/logger.js';
import { crearTelegramReal } from './telegram/real.js';
import type { Telegram } from './telegram/tipos.js';
import type { Api } from './bot/comandos.js';
import { Navegador, type ApiConsultas } from './bot/navegacion.js';
import type { ApiEscritura } from './bot/escritura.js';
import { Asistente } from './asistente/asistente.js';
import { crearAnthropic } from './asistente/anthropic.js';
import type { ProveedorLlm } from './asistente/tipos.js';

export interface Dependencias {
  /** Para pruebas: un Telegram o una API distintos de los reales. */
  telegram?: Telegram;
  api?: Api & ApiConsultas & Partial<ApiEscritura>;
  fetchFn?: typeof fetch;
  dormir?: (ms: number, senal?: AbortSignal) => Promise<void>;
  /** Para pruebas: un proveedor de lenguaje distinto del real (solo se usa con ASISTENTE_LLM=true). */
  llm?: ProveedorLlm;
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
  // Con ASISTENTE_LLM=false (lo normal) no se crea ningún proveedor ni asistente: ningún texto ni dato sale hacia un modelo externo.
  const navegador = cfg.BOT_HABILITADO ? new Navegador({ api: api!, appUrl: cfg.APP_URL, ...(cfg.BOT_ESCRITURA ? { escritura: api! as ApiEscritura } : {}) }) : null;
  const asistente = cfg.BOT_HABILITADO && cfg.ASISTENTE_LLM
    ? new Asistente({
      navegador: navegador!, proveedor: deps.llm ?? crearAnthropic({ apiKey: cfg.ANTHROPIC_API_KEY!, modelo: cfg.ASISTENTE_MODELO, urlBase: cfg.ASISTENTE_API_URL, timeoutMs: cfg.ASISTENTE_TIMEOUT_S * 1000, fetchFn: deps.fetchFn }),
      limiteDia: cfg.ASISTENTE_LIMITE_DIA, topeTokensDia: cfg.ASISTENTE_TOPE_TOKENS_DIA, maxTokensSalida: cfg.ASISTENTE_MAX_TOKENS, timeoutMs: cfg.ASISTENTE_TIMEOUT_S * 1000, logContenido: cfg.ASISTENTE_LOG_CONTENIDO,
    })
    : undefined;
  const servicio = cfg.BOT_HABILITADO
    ? new ServicioBot({
      telegram: deps.telegram ?? crearTelegramReal({ token: cfg.TELEGRAM_BOT_TOKEN!, urlBase: cfg.TELEGRAM_API_URL, fetchFn: deps.fetchFn }),
      api: api!, navegador: navegador!, asistente,
      pollTimeoutS: cfg.POLL_TIMEOUT_S, limitePorMin: cfg.BOT_LIMITE_POR_MIN, esperaErrorMaxS: cfg.ESPERA_ERROR_MAX_S, dormir: deps.dormir,
    })
    : null;

  const estado = (): Record<string, unknown> & { estado: string } => (servicio
    ? { ...servicio.estado() }
    : { estado: 'apagado', motivo: 'BOT_HABILITADO=false: no hay conexión con Telegram ni con la plataforma' });
  // Entrada interna del chat de la web: solo con ASISTENTE_WEB=true (y por tanto ASISTENTE_LLM). Sin eso /interno/… no existe.
  const apiWeb = api as unknown as { fijarCredencialWeb?: (clave: string, valor: string, hasta: number) => void } | null;
  const interno = cfg.ASISTENTE_WEB && asistente && apiWeb?.fijarCredencialWeb
    ? crearManejadorInterno({ token: cfg.BOT_SERVICE_TOKEN!, asistente, api: { fijarCredencialWeb: (c, v, h) => apiWeb.fijarCredencialWeb!(c, v, h) } })
    : undefined;
  const http = crearServidorHealth(estado, interno);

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
