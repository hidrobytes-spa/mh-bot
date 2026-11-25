import { sinSecretos } from '../lib/logger.js';

export type Resultado<T> = { ok: true; data: T } | { ok: false; status: number; mensaje: string };

export interface ProyectoDeUsuario { id: number; nombre: string; organizacion?: string; modo?: string; rol: string }
export interface Yo { usuario: { id: number; nombre: string }; proyectos: ProyectoDeUsuario[] }

export interface OpcionesClienteApi {
  /** mh-api con el prefijo de versión (http://mh-api:3000/api/v1). */
  url: string;
  /** BOT_SERVICE_TOKEN. */
  token: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

/**
 * Único camino del bot hacia la plataforma: HTTP contra mh-api. No hay base de datos aquí.
 * Cada llamada en nombre de un usuario lleva `x-mh-actor: telegram:<id>`; mh-api resuelve quién es, qué puede ver y si la ruta está permitida.
 * El bot NUNCA envía usuarios, roles ni proyectos como identidad: solo el id de Telegram que le dio Telegram.
 */
export class ClienteApi {
  private readonly url: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(o: OpcionesClienteApi) {
    this.url = o.url.replace(/\/+$/, ''); this.token = o.token; this.timeoutMs = o.timeoutMs ?? 10_000; this.fetchFn = o.fetchFn ?? fetch;
  }

  private async llamar<T>(metodo: string, ruta: string, o: { actor?: string; cuerpo?: unknown } = {}): Promise<Resultado<T>> {
    const cab: Record<string, string> = { 'x-mh-service-token': this.token, accept: 'application/json' };
    if (o.actor) cab['x-mh-actor'] = `telegram:${o.actor}`;
    if (o.cuerpo !== undefined) cab['content-type'] = 'application/json';
    let r: Response;
    try {
      r = await this.fetchFn(`${this.url}${ruta}`, { method: metodo, headers: cab, body: o.cuerpo === undefined ? undefined : JSON.stringify(o.cuerpo), signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (e) {
      return { ok: false, status: 0, mensaje: `sin conexión con la plataforma: ${sinSecretos((e as Error).message, [this.token])}` };
    }
    if (r.status === 204) return { ok: true, data: null as T };
    let j: unknown = null;
    try { j = await r.json(); } catch { /* cuerpo no JSON */ }
    if (!r.ok) {
      const c = (j ?? {}) as { error?: string; detalle?: unknown };
      const d = Array.isArray(c.detalle) ? (c.detalle[0] as { mensaje?: string } | undefined)?.mensaje : undefined;
      return { ok: false, status: r.status, mensaje: d ?? c.error ?? `error ${r.status}` };
    }
    return { ok: true, data: j as T };
  }

  /** Canjea el código que el usuario generó en la web. Sin actor: todavía no hay vínculo. */
  vincular(codigo: string, telegramId: string): Promise<Resultado<{ ok: true; nombre: string }>> {
    return this.llamar('POST', '/bot/vincular', { cuerpo: { codigo, telegram_id: telegramId } });
  }
  yo(telegramId: string): Promise<Resultado<Yo>> { return this.llamar('GET', '/bot/yo', { actor: telegramId }); }
  desvincular(telegramId: string): Promise<Resultado<null>> { return this.llamar('POST', '/bot/desvincular', { actor: telegramId, cuerpo: {} }); }
}
