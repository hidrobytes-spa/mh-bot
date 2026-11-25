import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';

/**
 * Servidor FALSO de la API de Bot de Telegram, para probar el cliente HTTP real de mh-bot y el recorrido completo en el entorno local SIN Telegram real.
 * Implementa lo que usa el bot: getMe, getUpdates (con offset que confirma, long-polling y timeout) y sendMessage, más endpoints de control con prefijo «/_»:
 *   POST /_simular   {id, texto, tipo?, es_bot?}   un usuario escribe al bot  → {update_id}
 *   GET  /_enviados                                 lo que el bot envió
 *   GET  /_estado                                   pendientes sin confirmar y llamadas
 *   POST /_fallar    {n, codigo?, retry_after?}     las próximas N llamadas responden con ese error
 * Uso manual:  npm run telegram-falso   (puerto 4010, token de prueba)  y apuntar mh-bot con TELEGRAM_API_URL=http://127.0.0.1:4010
 */
export interface TelegramFalso {
  url: string;
  puerto: number;
  token: string;
  simular(o: { id: number; texto?: string; tipo?: string; esBot?: boolean; chatId?: number }): number;
  enviados(): Array<{ chat_id: number; text: string }>;
  pendientes(): number;
  llamadas(): { getUpdates: number; sendMessage: number; getMe: number; offsets: Array<number | null> };
  fallar(n: number, codigo?: number, retryAfter?: number): void;
  cerrar(): Promise<void>;
}

interface Update { update_id: number; message: Record<string, unknown> }

export const TOKEN_DE_PRUEBA = '123456789:AAFalsoFalsoFalsoFalsoFalsoFalso_0';

export async function iniciarTelegramFalso(o: { puerto?: number; token?: string } = {}): Promise<TelegramFalso> {
  const token = o.token ?? TOKEN_DE_PRUEBA;
  let cola: Update[] = []; let siguiente = 1;
  const enviados: Array<{ chat_id: number; text: string }> = [];
  const llamadas = { getUpdates: 0, sendMessage: 0, getMe: 0, offsets: [] as Array<number | null> };
  const esperando = new Set<() => void>();
  let fallos: { n: number; codigo: number; retry?: number } | null = null;

  const json = (res: ServerResponse, status: number, cuerpo: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(cuerpo)); };
  const leer = (req: IncomingMessage) => new Promise<Record<string, any>>((resolver) => { let t = ''; req.on('data', (c) => (t += c)); req.on('end', () => { try { resolver(t ? JSON.parse(t) : {}); } catch { resolver({}); } }); });
  const despertar = () => { for (const f of [...esperando]) f(); };

  function simular(x: { id: number; texto?: string; tipo?: string; esBot?: boolean; chatId?: number }): number {
    const update_id = siguiente++;
    cola.push({ update_id, message: { message_id: update_id, from: { id: x.id, is_bot: x.esBot ?? false, first_name: 'Usuario' }, chat: { id: x.chatId ?? x.id, type: x.tipo ?? 'private' }, date: Math.floor(Date.now() / 1000), ...(x.texto === undefined ? {} : { text: x.texto }) } });
    despertar();
    return update_id;
  }

  const server: Server = createServer(async (req, res) => {
    const ruta = (req.url ?? '').split('?')[0];
    try {
      // ---- control
      if (ruta === '/_simular' && req.method === 'POST') { const b = await leer(req); return json(res, 200, { update_id: simular({ id: Number(b.id), texto: b.texto, tipo: b.tipo, esBot: b.es_bot, chatId: b.chat_id }) }); }
      if (ruta === '/_enviados') return json(res, 200, enviados);
      if (ruta === '/_estado') return json(res, 200, { pendientes: cola.length, ...llamadas });
      if (ruta === '/_fallar' && req.method === 'POST') { const b = await leer(req); fallos = { n: Number(b.n), codigo: Number(b.codigo ?? 500), retry: b.retry_after }; return json(res, 200, { ok: true }); }

      // ---- API de Telegram: /bot<token>/<método>
      const m = /^\/bot([^/]+)\/(\w+)$/.exec(ruta);
      if (!m) return json(res, 404, { ok: false, error_code: 404, description: 'Not Found' });
      if (m[1] !== token) return json(res, 401, { ok: false, error_code: 401, description: 'Unauthorized' });
      if (fallos && fallos.n > 0) { fallos.n--; return json(res, fallos.codigo, { ok: false, error_code: fallos.codigo, description: 'fallo simulado', ...(fallos.retry ? { parameters: { retry_after: fallos.retry } } : {}) }); }
      const b = await leer(req);
      switch (m[2]) {
        case 'getMe': llamadas.getMe++; return json(res, 200, { ok: true, result: { id: 1, is_bot: true, username: 'mh_bot_falso' } });
        case 'sendMessage': llamadas.sendMessage++; enviados.push({ chat_id: Number(b.chat_id), text: String(b.text) }); return json(res, 200, { ok: true, result: { message_id: enviados.length } });
        case 'getUpdates': {
          llamadas.getUpdates++; llamadas.offsets.push(b.offset ?? null);
          if (b.offset !== undefined) cola = cola.filter((u) => u.update_id >= Number(b.offset));
          if (!cola.length && Number(b.timeout ?? 0) > 0) {
            await new Promise<void>((resolver) => {
              const t = setTimeout(done, Math.min(Number(b.timeout), 30) * 1000);
              function done() { clearTimeout(t); esperando.delete(done); resolver(); }
              esperando.add(done); req.on('close', done);
            });
          }
          return json(res, 200, { ok: true, result: [...cola] });
        }
        default: return json(res, 404, { ok: false, error_code: 404, description: 'Not Found' });
      }
    } catch (e) { json(res, 500, { ok: false, error_code: 500, description: (e as Error).message }); }
  });
  await new Promise<void>((resolver) => server.listen(o.puerto ?? 0, '127.0.0.1', resolver));
  const puerto = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${puerto}`, puerto, token, simular, enviados: () => enviados, pendientes: () => cola.length, llamadas: () => llamadas,
    fallar(n, codigo = 500, retryAfter) { fallos = { n, codigo, retry: retryAfter }; },
    cerrar: () => new Promise<void>((resolver) => { despertar(); server.close(() => resolver()); server.closeAllConnections?.(); }),
  };
}

// Ejecución directa: npm run telegram-falso
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const t = await iniciarTelegramFalso({ puerto: Number(process.env.PUERTO_TELEGRAM_FALSO ?? 4010) });
  console.log(`Telegram falso en ${t.url}\nToken de prueba: ${t.token}\nControl: POST ${t.url}/_simular {"id":1001,"texto":"/ayuda"} · GET ${t.url}/_enviados`);
}
