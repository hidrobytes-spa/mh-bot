import { logger } from '../lib/logger.js';
import { crearLimitador, type Limitador } from '../lib/limitador.js';
import { metricas } from '../lib/metricas.js';
import type { Actualizacion, Callback, Telegram } from '../telegram/tipos.js';
import { ErrorTelegram } from '../telegram/tipos.js';
import { responder, type Api } from './comandos.js';
import type { Navegador } from './navegacion.js';
import type { Asistente } from '../asistente/asistente.js';

export interface OpcionesServicio {
  telegram: Telegram;
  api: Api;
  /** Consultas por menús y botones (fase 4). Sin él solo funcionan la cuenta y la ayuda. */
  navegador?: Navegador;
  /** Asistente de texto libre (fase 6). Sin él, el texto que no es un comando recibe «solo entiendo comandos y botones». */
  asistente?: Asistente;
  pollTimeoutS: number;
  limitePorMin: number;
  esperaErrorMaxS: number;
  /** Reemplazable en pruebas (para no esperar de verdad). */
  dormir?: (ms: number, senal?: AbortSignal) => Promise<void>;
}

export interface EstadoServicio {
  estado: 'activo' | 'degradado' | 'detenido';
  fallos_seguidos: number;
  ultimo_ciclo_en: string | null;
  offset: number | null;
  bot: string | null;
}

const dormirReal = (ms: number, senal?: AbortSignal) => new Promise<void>((resolver) => {
  const t = setTimeout(resolver, ms);
  senal?.addEventListener('abort', () => { clearTimeout(t); resolver(); }, { once: true });
});

const MAX_VISTOS = 1000;

/**
 * Bucle de long-polling. Garantías:
 *  · solo chats PRIVADOS y mensajes de personas (se ignoran grupos, canales y otros bots);
 *  · cada update_id se procesa una sola vez (memoria de los últimos 1000);
 *  · un error en un mensaje no detiene el bucle ni deja un mensaje «envenenado» reintentándose para siempre (el offset avanza igual);
 *  · límite de uso por usuario de Telegram;
 *  · apagado ordenado: termina el mensaje en curso y CONFIRMA lo procesado ante Telegram (getUpdates con el offset), así un reinicio no lo reprocesa.
 */
export class ServicioBot {
  private offset: number | undefined;
  private parando = false;
  private ctl = new AbortController();
  private bucle: Promise<void> | null = null;
  private fallosSeguidos = 0;
  private ultimoCiclo: Date | null = null;
  private nombreBot: string | null = null;
  private readonly vistos = new Set<number>();
  private readonly limite: Limitador;
  private readonly avisoLimite = crearLimitador(1, 60_000);
  private readonly dormir: (ms: number, senal?: AbortSignal) => Promise<void>;

  constructor(private readonly o: OpcionesServicio) {
    this.limite = crearLimitador(o.limitePorMin, 60_000);
    this.dormir = o.dormir ?? dormirReal;
  }

  estado(): EstadoServicio {
    return { estado: this.parando ? 'detenido' : this.fallosSeguidos >= 3 ? 'degradado' : 'activo', fallos_seguidos: this.fallosSeguidos, ultimo_ciclo_en: this.ultimoCiclo?.toISOString() ?? null, offset: this.offset ?? null, bot: this.nombreBot };
  }

  async iniciar(): Promise<void> {
    if (this.bucle) return;
    try { this.nombreBot = (await this.o.telegram.quienSoy()).usuario; logger.info({ bot: this.nombreBot }, 'conectado a Telegram'); }
    catch (e) { logger.error({ err: (e as Error).message }, 'no se pudo validar el token con Telegram (se reintentará)'); }
    this.bucle = this.correr();
  }

  async detener(): Promise<void> {
    if (this.parando) return;
    this.parando = true;
    this.ctl.abort();
    await this.bucle;
    // Confirmar ante Telegram lo ya procesado (offset), sin esperar novedades: un reinicio no lo vuelve a entregar.
    if (this.offset !== undefined) await this.o.telegram.obtenerActualizaciones(this.offset, 0).catch(() => undefined);
  }

  private async correr(): Promise<void> {
    let espera = 1;
    while (!this.parando) {
      try {
        const lote = await this.o.telegram.obtenerActualizaciones(this.offset, this.o.pollTimeoutS, this.ctl.signal);
        this.fallosSeguidos = 0; espera = 1; this.ultimoCiclo = new Date();
        for (const a of lote) {
          if (this.parando) break;   // lo no procesado queda sin confirmar: Telegram lo entregará de nuevo al reiniciar
          await this.procesar(a);
          this.offset = Math.max(this.offset ?? 0, a.update_id + 1);
        }
      } catch (e) {
        if (this.parando) break;
        this.fallosSeguidos++; metricas.inc('errores_telegram');
        const t = e as ErrorTelegram;
        logger.error({ err: t.message, codigo: t.codigo, seguidos: this.fallosSeguidos }, 'error al pedir actualizaciones a Telegram');
        const ms = t.reintentarEnS ? t.reintentarEnS * 1000 : Math.min(espera, this.o.esperaErrorMaxS) * 1000;
        espera = Math.min(espera * 2, this.o.esperaErrorMaxS);
        await this.dormir(ms, this.ctl.signal);
      }
    }
  }

  /**
   * Un botón pulsado. Mismas reglas que un mensaje: solo chats privados de personas y con límite de uso. Siempre se responde el callback (quita el «cargando»
   * del botón) y la respuesta REEMPLAZA el mensaje donde estaba el botón, para que navegar no llene el chat.
   */
  private async procesarBoton(cb: Callback): Promise<void> {
    metricas.inc('botones_recibidos');
    const aviso = (texto?: string) => this.o.telegram.responderCallback(cb.id, texto).catch(() => undefined);
    const m = cb.message;
    if (cb.from.is_bot || !m || m.chat.type !== 'private' || m.chat.id !== cb.from.id) { metricas.inc('ignorados_no_privado'); await aviso(); return; }
    if (!this.limite.permitir(String(cb.from.id))) { metricas.inc('limite_excedido'); await aviso('Estás pulsando muy rápido. Espera un momento.'); return; }
    if (!this.o.navegador) { await aviso(); return; }
    await aviso();
    const v = await this.o.navegador.boton(cb.data, String(cb.from.id));
    try { await this.o.telegram.editarMensaje(m.chat.id, m.message_id, v.texto, v.teclado); }
    catch (e) {
      // «message is not modified» (se pulsó lo que ya se veía): nada que hacer. Cualquier otro fallo de edición (mensaje viejo o borrado): se envía uno nuevo.
      if (e instanceof ErrorTelegram && e.codigo === 400 && /not modified/i.test(e.message)) return;
      await this.o.telegram.enviarMensaje(m.chat.id, v.texto, v.teclado);
    }
  }

  /** Procesa UNA actualización. Nunca lanza. */
  async procesar(a: Actualizacion): Promise<void> {
    try {
      if (this.vistos.has(a.update_id)) { metricas.inc('duplicados'); return; }
      this.vistos.add(a.update_id);
      if (this.vistos.size > MAX_VISTOS) this.vistos.delete(this.vistos.values().next().value as number);

      if (a.callback_query) { await this.procesarBoton(a.callback_query); return; }
      const m = a.message;
      if (!m) { metricas.inc('ignorados_sin_mensaje'); return; }
      metricas.inc('mensajes_recibidos');
      if (!m.from || m.from.is_bot) { metricas.inc('ignorados_bot'); return; }
      // Solo chats privados (el chat_id de un chat privado es el id del usuario). Los datos de la plataforma no se responden en grupos ni canales.
      if (m.chat.type !== 'private' || m.chat.id !== m.from.id) { metricas.inc('ignorados_no_privado'); return; }
      if (typeof m.text !== 'string' || !m.text.trim()) { metricas.inc('ignorados_sin_texto'); return; }

      if (!this.limite.permitir(String(m.from.id))) {
        metricas.inc('limite_excedido');
        if (this.avisoLimite.permitir(String(m.from.id))) await this.o.telegram.enviarMensaje(m.chat.id, 'Estás enviando mensajes muy rápido. Espera un momento.');
        return;
      }
      const v = await responder(m, this.o.api, this.o.navegador, this.o.asistente);
      await this.o.telegram.enviarMensaje(m.chat.id, v.texto, v.teclado);
    } catch (e) {
      metricas.inc('errores_proceso');
      logger.error({ err: (e as Error).message, update: a.update_id }, 'error al procesar un mensaje');
    }
  }
}
