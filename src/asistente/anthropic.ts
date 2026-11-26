import { sinSecretos } from '../lib/logger.js';
import { ErrorLlm, type EntradaLlm, type MensajeLlm, type ProveedorLlm, type SalidaLlm } from './tipos.js';

/**
 * Adaptador de la API de mensajes de Anthropic (Claude). Solo habla con `urlBase` (https://api.anthropic.com en producción). La clave viaja únicamente en la
 * cabecera `x-api-key`: nunca en la URL, en un mensaje de error ni en el registro. Del cuerpo de una respuesta con error solo se usa el tipo de error, no su texto.
 */
export interface OpcionesAnthropic { apiKey: string; modelo: string; urlBase: string; timeoutMs?: number; fetchFn?: typeof fetch }

type BloqueSalida = { type: string; text?: string; id?: string; name?: string; input?: unknown };

function aMensajes(mensajes: MensajeLlm[]): Array<{ role: 'user' | 'assistant'; content: unknown }> {
  return mensajes.map((m) => {
    if (m.rol === 'usuario') return { role: 'user' as const, content: m.texto };
    if (m.rol === 'asistente') {
      const bloques: unknown[] = [];
      if (m.texto) bloques.push({ type: 'text', text: m.texto });
      for (const l of m.llamadas ?? []) bloques.push({ type: 'tool_use', id: l.id, name: l.nombre, input: l.argumentos ?? {} });
      return { role: 'assistant' as const, content: bloques.length ? bloques : [{ type: 'text', text: '…' }] };
    }
    return { role: 'user' as const, content: m.resultados.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.texto, ...(r.error ? { is_error: true } : {}) })) };
  });
}

export function crearAnthropic(o: OpcionesAnthropic): ProveedorLlm {
  const url = `${o.urlBase.replace(/\/+$/, '')}/v1/messages`;
  const fetchFn = o.fetchFn ?? fetch;
  return {
    nombre: 'anthropic',
    modelo: o.modelo,
    async responder(e: EntradaLlm, senal?: AbortSignal): Promise<SalidaLlm> {
      const cuerpo = {
        model: o.modelo,
        max_tokens: e.maxTokensSalida,
        system: e.sistema,
        messages: aMensajes(e.mensajes),
        tools: e.herramientas.map((h) => ({ name: h.nombre, description: h.descripcion, input_schema: h.parametros })),
      };
      const signals = [senal, o.timeoutMs ? AbortSignal.timeout(o.timeoutMs) : undefined].filter((s): s is AbortSignal => !!s);
      let r: Response;
      try {
        r = await fetchFn(url, {
          method: 'POST',
          headers: { 'x-api-key': o.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
          body: JSON.stringify(cuerpo),
          signal: signals.length ? AbortSignal.any(signals) : undefined,
        });
      } catch (err) {
        throw new ErrorLlm(`sin conexión con el proveedor: ${sinSecretos((err as Error).message, [o.apiKey])}`, 0);
      }
      let j: unknown = null;
      try { j = await r.json(); } catch { /* cuerpo no JSON */ }
      if (!r.ok) {
        const tipo = (j as { error?: { type?: unknown } } | null)?.error?.type;
        throw new ErrorLlm(`el proveedor respondió ${r.status}${typeof tipo === 'string' && /^[a-z_]{1,40}$/.test(tipo) ? ` (${tipo})` : ''}`, r.status);
      }
      const d = (j ?? {}) as { content?: BloqueSalida[]; usage?: { input_tokens?: number; output_tokens?: number } };
      const bloques = Array.isArray(d.content) ? d.content : [];
      const texto = bloques.filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n').trim();
      const llamadas = bloques.filter((b) => b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string').map((b) => ({ id: b.id!, nombre: b.name!, argumentos: b.input ?? {} }));
      return { ...(texto ? { texto } : {}), llamadas, tokensEntrada: Number(d.usage?.input_tokens) || 0, tokensSalida: Number(d.usage?.output_tokens) || 0 };
    },
  };
}
