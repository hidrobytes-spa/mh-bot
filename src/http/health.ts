import { createServer, type Server } from 'node:http';
import { metricas } from '../lib/metricas.js';

/**
 * /health y /metrics con node:http (sin framework). No expone secretos ni datos de usuarios.
 * `ok` es true con el bot apagado (es el estado normal por defecto) y false solo si está encendido y degradado.
 */
export function crearServidorHealth(estado: () => Record<string, unknown> & { estado: string }): Server {
  return createServer((req, res) => {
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
