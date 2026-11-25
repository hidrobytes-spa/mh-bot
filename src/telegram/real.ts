import { sinSecretos } from '../lib/logger.js';
import { ErrorTelegram, validarTeclado, type Actualizacion, type Teclado, type Telegram } from './tipos.js';

export interface OpcionesTelegramReal {
  token: string;
  /** https://api.telegram.org (o el servidor falso de pruebas). */
  urlBase: string;
  fetchFn?: typeof fetch;
}

interface RespuestaTelegram<T> { ok: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } }

/** El teclado en el formato de Telegram: `callback_data` si pulsa, `url` si abre un enlace. */
const markup = (t: Teclado | undefined) => {
  const v = validarTeclado(t);
  return v ? { reply_markup: { inline_keyboard: v.map((fila) => fila.map((b) => (b.url ? { text: b.texto, url: b.url } : { text: b.texto, callback_data: b.datos }))) } } : {};
};

/**
 * Cliente de la API de Bot de Telegram por HTTPS (long-polling con getUpdates; sin webhook, así no se expone ningún puerto).
 * El token va en la URL de cada llamada (así lo exige Telegram): jamás se registra ni se deja en un mensaje de error.
 */
export function crearTelegramReal({ token, urlBase, fetchFn = fetch }: OpcionesTelegramReal): Telegram {
  const base = `${urlBase.replace(/\/+$/, '')}/bot${token}`;

  async function llamar<T>(metodo: string, cuerpo: Record<string, unknown>, timeoutMs: number, senal?: AbortSignal): Promise<T> {
    let r: Response;
    try {
      r = await fetchFn(`${base}/${metodo}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo),
        signal: senal ? AbortSignal.any([senal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      if (senal?.aborted) throw e;   // apagado ordenado: no es un fallo
      throw new ErrorTelegram(`sin conexión con Telegram (${metodo}): ${sinSecretos((e as Error).message, [token])}`);
    }
    let j: RespuestaTelegram<T> | null = null;
    try { j = (await r.json()) as RespuestaTelegram<T>; } catch { /* cuerpo no JSON */ }
    if (!r.ok || !j?.ok) {
      const codigo = j?.error_code ?? r.status;
      throw new ErrorTelegram(`Telegram respondió ${codigo} en ${metodo}: ${sinSecretos(j?.description ?? 'sin detalle', [token])}`, codigo, j?.parameters?.retry_after);
    }
    return j.result as T;
  }

  return {
    obtenerActualizaciones(offset, timeoutS, senal) {
      return llamar<Actualizacion[]>('getUpdates', { ...(offset === undefined ? {} : { offset }), timeout: timeoutS, allowed_updates: ['message', 'callback_query'] }, (timeoutS + 15) * 1000, senal);
    },
    async enviarMensaje(chatId, texto, teclado) {
      await llamar('sendMessage', { chat_id: chatId, text: texto, disable_web_page_preview: true, ...markup(teclado) }, 15_000);
    },
    async editarMensaje(chatId, mensajeId, texto, teclado) {
      await llamar('editMessageText', { chat_id: chatId, message_id: mensajeId, text: texto, disable_web_page_preview: true, ...markup(teclado) }, 15_000);
    },
    async responderCallback(callbackId, texto) {
      await llamar('answerCallbackQuery', { callback_query_id: callbackId, ...(texto ? { text: texto } : {}) }, 15_000);
    },
    async quienSoy() {
      const m = await llamar<{ username?: string }>('getMe', {}, 15_000);
      return { usuario: m.username ?? '(sin nombre de usuario)' };
    },
  };
}
