import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import type { Asistente } from '../asistente/asistente.js';
import { logger } from '../lib/logger.js';
import { metricas } from '../lib/metricas.js';

/**
 * Entrada INTERNA para el chat de la web: solo la usa mh-api (con BOT_SERVICE_TOKEN) en la red de la plataforma; el puerto no se publica.
 * El navegador nunca llega aquí: habla con mh-api, que valida la sesión y el proyecto y emite una credencial firmada para ESA persona. El bot solo la reenvía a
 * mh-api en cada consulta; no puede fabricarla, así que no puede actuar por quien mh-api no haya autorizado hace instantes.
 */
export interface DepsInterno {
  token: string;
  asistente: Pick<Asistente, 'responderWeb' | 'uso' | 'nuevaConversacion'>;
  api: { fijarCredencialWeb(clave: string, valor: string, hasta: number): void };
}

const MAX_CUERPO = 16 * 1024;
const Credencial = z.string().regex(/^web:(\d{1,18}):(\d{10}):[0-9a-f]{64}$/);
const Mensaje = z.object({ uid: z.number().int().positive().safe(), pid: z.number().int().positive().safe(), texto: z.string().max(4000), credencial: Credencial }).strict();
const Nueva = z.object({ uid: z.number().int().positive().safe(), pid: z.number().int().positive().safe() }).strict();

const igual = (a: string | undefined, b: string): boolean => { const x = Buffer.from(a ?? ''); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const responder = (res: ServerResponse, estado: number, cuerpo: unknown): void => { res.writeHead(estado, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(cuerpo)); };

function leerCuerpo(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolver, rechazar) => {
    let n = 0; const partes: Buffer[] = [];
    req.on('data', (c: Buffer) => { n += c.length; if (n > MAX_CUERPO) { rechazar(new Error('cuerpo demasiado grande')); req.destroy(); } else partes.push(c); });
    req.on('end', () => { try { resolver(JSON.parse(Buffer.concat(partes).toString('utf8'))); } catch { rechazar(new Error('JSON inválido')); } });
    req.on('error', rechazar);
  });
}

/** Devuelve `true` si atendió la petición (una ruta /interno/…); `false` para que siga el servidor normal. */
export function crearManejadorInterno(d: DepsInterno): (req: IncomingMessage, res: ServerResponse) => Promise<boolean> {
  return async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://interno');
    const ruta = url.pathname;
    if (!ruta.startsWith('/interno/')) return false;
    if (!igual(req.headers['x-mh-service-token'] as string | undefined, d.token)) { metricas.inc('interno_token_invalido'); responder(res, 401, { error: 'token inválido' }); return true; }

    try {
      if (req.method === 'GET' && ruta === '/interno/asistente-web/estado') {
        const uid = Number(url.searchParams.get('uid'));
        if (!Number.isSafeInteger(uid) || uid <= 0) { responder(res, 400, { error: 'uid inválido' }); return true; }
        responder(res, 200, { habilitado: true, ...d.asistente.uso(`w:${uid}`) });
        return true;
      }
      if (req.method === 'POST' && ruta === '/interno/asistente-web') {
        const p = Mensaje.safeParse(await leerCuerpo(req));
        if (!p.success) { responder(res, 400, { error: 'solicitud inválida' }); return true; }
        const m = Credencial.parse(p.data.credencial).split(':');
        if (Number(m[1]) !== p.data.uid) { responder(res, 400, { error: 'la credencial no corresponde a la persona' }); return true; }
        const clave = `w:${p.data.uid}`;
        d.api.fijarCredencialWeb(clave, p.data.credencial, Number(m[2]) * 1000);
        responder(res, 200, await d.asistente.responderWeb(clave, p.data.pid, p.data.texto));
        return true;
      }
      if (req.method === 'POST' && ruta === '/interno/asistente-web/nueva') {
        const p = Nueva.safeParse(await leerCuerpo(req));
        if (!p.success) { responder(res, 400, { error: 'solicitud inválida' }); return true; }
        d.asistente.nuevaConversacion(`w:${p.data.uid}:${p.data.pid}`);
        res.writeHead(204, { 'cache-control': 'no-store' }); res.end();
        return true;
      }
      responder(res, 404, { error: 'no encontrado' });
    } catch (e) {
      logger.error({ evento: 'interno_error', err: (e as Error).message }, 'error en la entrada interna');
      responder(res, 400, { error: 'solicitud inválida' });
    }
    return true;
  };
}
