import { sinSecretos } from '../lib/logger.js';
import { ErrorTelegram, type Actualizacion, type Telegram } from './tipos.js';

export interface OpcionesTelegramReal {
  token: string;
  /** https://api.telegram.org (o el servidor falso de pruebas). */
  urlBase: string;
  fetchFn?: typeof fetch;
}

interface RespuestaTelegram<T> { ok: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } }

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
      return llamar<Actualizacion[]>('getUpdates', { ...(offset === undefined ? {} : { offset }), timeout: timeoutS, allowed_updates: ['message'] }, (timeoutS + 15) * 1000, senal);
    },
    async enviarMensaje(chatId, texto) {
      await llamar('sendMessage', { chat_id: chatId, text: texto, disable_web_page_preview: true }, 15_000);
    },
    async quienSoy() {
      const m = await llamar<{ username?: string }>('getMe', {}, 15_000);
      return { usuario: m.username ?? '(sin nombre de usuario)' };
    },
  };
}
