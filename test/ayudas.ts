import { metricas } from '../src/lib/metricas.js';
import type { Api } from '../src/bot/comandos.js';
import type { Resultado, Yo } from '../src/api/cliente.js';

export async function esperar(cond: () => boolean, ms = 3000): Promise<void> {
  const fin = Date.now() + ms;
  while (!cond()) { if (Date.now() > fin) throw new Error('tiempo agotado esperando la condición'); await new Promise((r) => setTimeout(r, 5)); }
}

/** API falsa que registra cada llamada. Cada método devuelve lo que se le configure. */
export interface ApiFalsa extends Api {
  llamadas: Array<{ metodo: string; args: unknown[] }>;
  respuestas: { vincular: Resultado<{ ok: true; nombre: string }>; yo: Resultado<Yo>; desvincular: Resultado<null> };
  antesDeYo?: () => Promise<void>;
}
export function apiFalsa(): ApiFalsa {
  const a: ApiFalsa = {
    llamadas: [],
    respuestas: {
      vincular: { ok: true, data: { ok: true, nombre: 'Ana' } },
      yo: { ok: true, data: { usuario: { id: 5, nombre: 'Ana' }, proyectos: [{ id: 1, nombre: 'Pozos Norte', organizacion: 'Junta Norte', rol: 'operador' }] } },
      desvincular: { ok: true, data: null },
    },
    async vincular(codigo, telegramId) { a.llamadas.push({ metodo: 'vincular', args: [codigo, telegramId] }); return a.respuestas.vincular; },
    async yo(telegramId) { a.llamadas.push({ metodo: 'yo', args: [telegramId] }); await a.antesDeYo?.(); return a.respuestas.yo; },
    async desvincular(telegramId) { a.llamadas.push({ metodo: 'desvincular', args: [telegramId] }); return a.respuestas.desvincular; },
  };
  return a;
}

export const reiniciarMetricas = () => metricas.reiniciar();
