import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { crearAplicacion } from '../src/app.js';
import { crearAnthropic } from '../src/asistente/anthropic.js';
import { HERRAMIENTAS } from '../src/asistente/herramientas.js';
import { ErrorLlm, type EntradaLlm } from '../src/asistente/tipos.js';
import { cargarConfig, type Config } from '../src/config/env.js';
import { TelegramSimulado } from '../src/telegram/simulado.js';
import { apiFalsa, esperar } from './ayudas.js';
import { LlmGuion, dice } from './ayudas_llm.js';

const CLAVE = 'sk-ant-clave-de-prueba-muy-secreta-0123456789';
const TOKEN_TG = '123456789:AAFalsoFalsoFalsoFalsoFalsoFalso_0';
const TOKEN_BOT = 'token-del-bot-token-del-bot-1234';
const encendido = { BOT_HABILITADO: 'true', TELEGRAM_BOT_TOKEN: TOKEN_TG, BOT_SERVICE_TOKEN: TOKEN_BOT };
const config = (extra: Record<string, string> = {}): Config => { const r = cargarConfig({ PORT: '0', ...encendido, ...extra }); if (!r.ok) throw new Error(JSON.stringify(r.errores)); return r.config; };

// ------------------------------------------------------------------------------------------------ servidor falso del proveedor
interface Visto { metodo?: string; url?: string; cab: IncomingMessage['headers']; cuerpo: any }
async function servidor(responder: (v: Visto) => { estado: number; cuerpo: unknown } | 'colgar'): Promise<{ url: string; vistos: Visto[]; cerrar: () => Promise<void> }> {
  const vistos: Visto[] = []; const colgados: Array<() => void> = [];
  const s: Server = createServer((req, res) => {
    const partes: Buffer[] = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => {
      const v: Visto = { metodo: req.method, url: req.url, cab: req.headers, cuerpo: partes.length ? JSON.parse(Buffer.concat(partes).toString()) : undefined };
      vistos.push(v);
      const r = responder(v);
      if (r === 'colgar') { colgados.push(() => res.destroy()); return; }
      res.writeHead(r.estado, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.cuerpo));
    });
  });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const puerto = (s.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${puerto}`, vistos, cerrar: () => new Promise((ok) => { colgados.forEach((f) => f()); s.closeAllConnections?.(); s.close(() => ok()); }) };
}
const entrada = (extra: Partial<EntradaLlm> = {}): EntradaLlm => ({
  sistema: 'Sistema de prueba', maxTokensSalida: 500, herramientas: HERRAMIENTAS.slice(0, 2),
  mensajes: [{ rol: 'usuario', texto: '¿cómo está el pozo 1?' }], ...extra,
});

test('adaptador Anthropic: petición con cabeceras, modelo, sistema, herramientas (input_schema) y mensajes; la clave solo va en x-api-key', async () => {
  const s = await servidor(() => ({ estado: 200, cuerpo: { content: [{ type: 'text', text: 'Hola' }], usage: { input_tokens: 11, output_tokens: 3 } } }));
  try {
    const p = crearAnthropic({ apiKey: CLAVE, modelo: 'claude-haiku-5-5', urlBase: `${s.url}/`, timeoutMs: 2000 });
    const salida = await p.responder(entrada({
      mensajes: [
        { rol: 'usuario', texto: 'pregunta' },
        { rol: 'asistente', texto: 'voy a mirar', llamadas: [{ id: 'toolu_1', nombre: 'estado_general', argumentos: {} }] },
        { rol: 'resultado', resultados: [{ id: 'toolu_1', texto: '<datos herramienta="estado_general">\n3 estaciones\n</datos>' }, { id: 'toolu_2', texto: 'No tienes acceso', error: true }] },
      ],
    }));
    assert.deepEqual(salida, { texto: 'Hola', llamadas: [], tokensEntrada: 11, tokensSalida: 3 });
    const v = s.vistos[0];
    assert.equal(v.metodo, 'POST'); assert.equal(v.url, '/v1/messages');
    assert.equal(v.cab['x-api-key'], CLAVE); assert.equal(v.cab['anthropic-version'], '2023-06-01'); assert.match(String(v.cab['content-type']), /json/);
    assert.equal(v.url?.includes(CLAVE), false); assert.equal(JSON.stringify(v.cuerpo).includes(CLAVE), false, 'la clave no va en el cuerpo');
    assert.equal(v.cuerpo.model, 'claude-haiku-5-5'); assert.equal(v.cuerpo.max_tokens, 500); assert.equal(v.cuerpo.system, 'Sistema de prueba');
    assert.deepEqual(v.cuerpo.tools.map((t: { name: string }) => t.name), HERRAMIENTAS.slice(0, 2).map((h) => h.nombre));
    assert.deepEqual(v.cuerpo.tools[0].input_schema, HERRAMIENTAS[0].parametros);
    assert.deepEqual(v.cuerpo.messages, [
      { role: 'user', content: 'pregunta' },
      { role: 'assistant', content: [{ type: 'text', text: 'voy a mirar' }, { type: 'tool_use', id: 'toolu_1', name: 'estado_general', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '<datos herramienta="estado_general">\n3 estaciones\n</datos>' }, { type: 'tool_result', tool_use_id: 'toolu_2', content: 'No tienes acceso', is_error: true }] },
    ]);
  } finally { await s.cerrar(); }
});

test('adaptador Anthropic: interpreta texto y llamadas a herramientas (tool_use) con su consumo de tokens', async () => {
  const s = await servidor(() => ({ estado: 200, cuerpo: { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Reviso.' }, { type: 'tool_use', id: 'toolu_9', name: 'ficha_estacion', input: { estacion_id: 3 } }, { type: 'otro', x: 1 }], usage: { input_tokens: 200, output_tokens: 40 } } }));
  try {
    const salida = await crearAnthropic({ apiKey: CLAVE, modelo: 'm', urlBase: s.url }).responder(entrada());
    assert.deepEqual(salida, { texto: 'Reviso.', llamadas: [{ id: 'toolu_9', nombre: 'ficha_estacion', argumentos: { estacion_id: 3 } }], tokensEntrada: 200, tokensSalida: 40 });
  } finally { await s.cerrar(); }
});

test('adaptador Anthropic: 401, 429 y 500 son ErrorLlm con su código; el mensaje no repite la clave ni el texto del cuerpo del proveedor', async () => {
  for (const estado of [401, 429, 500, 529]) {
    const s = await servidor(() => ({ estado, cuerpo: { error: { type: 'authentication_error', message: `tu clave ${CLAVE} es inválida y estos son datos del cliente` } } }));
    try {
      const e = await crearAnthropic({ apiKey: CLAVE, modelo: 'm', urlBase: s.url }).responder(entrada()).then(() => null, (x) => x as ErrorLlm);
      assert.ok(e instanceof ErrorLlm); assert.equal(e.estado, estado);
      assert.equal(e.message.includes(CLAVE), false); assert.equal(e.message.includes('datos del cliente'), false); assert.match(e.message, /el proveedor respondió/);
    } finally { await s.cerrar(); }
  }
});

test('adaptador Anthropic: sin conexión o tiempo agotado → ErrorLlm de estado 0 sin la clave; y no reintenta solo', async () => {
  const caido = await crearAnthropic({ apiKey: CLAVE, modelo: 'm', urlBase: 'http://127.0.0.1:1', timeoutMs: 1000 }).responder(entrada()).then(() => null, (x) => x as ErrorLlm);
  assert.ok(caido instanceof ErrorLlm && caido.estado === 0); assert.equal(caido.message.includes(CLAVE), false);
  const s = await servidor(() => 'colgar');
  try {
    const t0 = Date.now();
    const e = await crearAnthropic({ apiKey: CLAVE, modelo: 'm', urlBase: s.url, timeoutMs: 150 }).responder(entrada()).then(() => null, (x) => x as ErrorLlm);
    assert.ok(e instanceof ErrorLlm && e.estado === 0); assert.ok(Date.now() - t0 < 2000); assert.equal(s.vistos.length, 1, 'una sola petición');
    const ctl = new AbortController(); const p = crearAnthropic({ apiKey: CLAVE, modelo: 'm', urlBase: s.url }).responder(entrada(), ctl.signal).then(() => null, (x) => x as ErrorLlm);
    setTimeout(() => ctl.abort(), 50); assert.ok((await p) instanceof ErrorLlm, 'abortable (apagado ordenado)');
  } finally { await s.cerrar(); }
});

// ------------------------------------------------------------------------------------------------ configuración
test('configuración del asistente: apagado por defecto; «» vale no definido; el modelo por defecto es Claude Haiku 5.5', () => {
  const c = config();
  assert.equal(c.ASISTENTE_LLM, false); assert.equal(c.ASISTENTE_MODELO, 'claude-haiku-5-5'); assert.equal(c.ASISTENTE_API_URL, 'https://api.anthropic.com');
  assert.equal(c.ASISTENTE_LIMITE_DIA, 30); assert.equal(c.ASISTENTE_TOPE_TOKENS_DIA, 300_000); assert.equal(c.ASISTENTE_LOG_CONTENIDO, false);
  const v = config({ ASISTENTE_LLM: '', ANTHROPIC_API_KEY: '', ASISTENTE_MODELO: '', ASISTENTE_API_URL: '', ASISTENTE_LIMITE_DIA: '', ASISTENTE_TOPE_TOKENS_DIA: '', ASISTENTE_MAX_TOKENS: '', ASISTENTE_TIMEOUT_S: '', ASISTENTE_LOG_CONTENIDO: '' });
  assert.equal(v.ASISTENTE_LLM, false); assert.equal(v.ASISTENTE_MAX_TOKENS, 700); assert.equal(v.ASISTENTE_TIMEOUT_S, 25);
});

test('configuración del asistente: encenderlo exige el bot encendido y la clave; en producción solo el proveedor oficial; los errores no repiten valores', () => {
  assert.equal(cargarConfig({ ASISTENTE_LLM: 'true' }).ok, false, 'sin BOT_HABILITADO ni clave');
  const sinClave = cargarConfig({ ...encendido, ASISTENTE_LLM: 'true' });
  assert.equal(sinClave.ok, false); assert.deepEqual(Object.keys((sinClave as { errores: object }).errores), ['ANTHROPIC_API_KEY']);
  const sinBot = cargarConfig({ ASISTENTE_LLM: 'true', ANTHROPIC_API_KEY: CLAVE });
  assert.equal(sinBot.ok, false); assert.ok('ASISTENTE_LLM' in (sinBot as { errores: object }).errores);
  assert.equal(cargarConfig({ ...encendido, ASISTENTE_LLM: 'true', ANTHROPIC_API_KEY: CLAVE }).ok, true);
  const corta = cargarConfig({ ...encendido, ASISTENTE_LLM: 'true', ANTHROPIC_API_KEY: 'corta-secreta' });
  assert.equal(corta.ok, false); assert.equal(JSON.stringify(corta).includes('corta-secreta'), false);
  const prod = { ...encendido, NODE_ENV: 'production', ASISTENTE_LLM: 'true', ANTHROPIC_API_KEY: CLAVE };
  assert.equal(cargarConfig(prod).ok, true);
  assert.equal(cargarConfig({ ...prod, ASISTENTE_API_URL: 'http://127.0.0.1:9999' }).ok, false, 'en producción las conversaciones no pueden ir a otro servidor');
  assert.equal(cargarConfig({ ...prod, ANTHROPIC_API_KEY: 'CAMBIAR_clave_de_ejemplo_0123456789' }).ok, false);
  assert.equal(cargarConfig({ ...encendido, ASISTENTE_LLM: 'true', ANTHROPIC_API_KEY: CLAVE, ASISTENTE_API_URL: 'http://127.0.0.1:9999' }).ok, true, 'fuera de producción sí (servidor falso)');
});

// ------------------------------------------------------------------------------------------------ aplicación completa
test('ASISTENTE_LLM=false (lo normal): el texto libre sigue sin entenderse y NADA sale hacia ningún proveedor', async () => {
  const salientes: string[] = [];
  const fetchFn = (async (u: string) => { salientes.push(String(u)); throw new Error('no debía conectarse'); }) as unknown as typeof fetch;
  const tg = new TelegramSimulado(); const api = apiFalsa();
  const app = crearAplicacion(config({ ANTHROPIC_API_KEY: CLAVE }), { telegram: tg, api, fetchFn, llm: new LlmGuion(() => { throw new Error('el proveedor no debía usarse'); }) });   // hasta con clave cargada
  await app.iniciar();
  try {
    tg.usuarioEscribe({ id: 1001, texto: '¿cómo está el pozo 1?' });
    await esperar(() => tg.enviados.length === 1);
    assert.match(tg.enviados[0].texto, /solo entiendo comandos y botones/); assert.deepEqual(salientes, []);
  } finally { await app.detener(); }
});

test('ASISTENTE_LLM=true: el texto libre se responde con el proveedor, usando las herramientas con la identidad del usuario de Telegram', async () => {
  const tg = new TelegramSimulado(); const api = apiFalsa();
  const llm = new LlmGuion((e, v) => (v === 1 ? { llamadas: [{ id: 'h1', nombre: 'estado_general', argumentos: {} }], tokensEntrada: 50, tokensSalida: 5 } : dice('Hay 3 estaciones y 2 alarmas abiertas.')));
  const app = crearAplicacion(config({ ASISTENTE_LLM: 'true', ANTHROPIC_API_KEY: CLAVE }), { telegram: tg, api, llm });
  await app.iniciar();
  try {
    tg.usuarioEscribe({ id: 1001, texto: '¿cómo está el proyecto?' });
    await esperar(() => tg.enviados.length === 1);
    assert.match(tg.enviados[0].texto, /Hay 3 estaciones y 2 alarmas abiertas\./); assert.equal(llm.enviados.length, 2);
    assert.deepEqual(api.llamadas.filter((l) => l.metodo === 'panel').map((l) => l.args), [['1001', 1]]);
    tg.usuarioEscribe({ id: 1001, texto: '/ayuda' });
    await esperar(() => tg.enviados.length === 2);
    assert.equal(llm.enviados.length, 2, 'los comandos no pasan por el modelo');
  } finally { await app.detener(); }
});
