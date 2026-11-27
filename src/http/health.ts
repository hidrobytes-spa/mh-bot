import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { metricas } from '../lib/metricas.js';

/**
 * /health y /metrics con node:http (sin framework). No expone secretos ni datos de usuarios.
 * `ok` es true con el bot apagado (es el estado normal por defecto) y false solo si está encendido y degradado.
 */
export function crearServidorHealth(estado: () => Record<string, unknown> & { estado: string }, interno?: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>): Server {
  return createServer((req, res) => {
    if (interno && (req.url ?? '').startsWith('/interno/')) { void interno(req, res).then((atendida) => { if (!atendida) { res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'no encontrado' })); } }); return; }
    const ruta = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && ruta === '/health') {
      const e = estado();
      const ok = e.estado !== 'degradado';
      res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok, servicio: 'mh-bot', ...e, uptime_s: Math.round(process.uptime()) }));
      return;
    }
    if (req.method === 'GET' && ruta === '/metrics') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(metricas.prometheus()); return; }
    res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'no encontrado' }));
  });
}
