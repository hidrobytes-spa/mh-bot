import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { ClienteApi } from '../src/api/cliente.js';
import { crearTelegramReal } from '../src/telegram/real.js';
import { ErrorTelegram } from '../src/telegram/tipos.js';
import { iniciarTelegramFalso, TOKEN_DE_PRUEBA } from '../scripts/telegram-falso.js';

/** El cliente HTTP REAL de Telegram contra el servidor falso (por HTTP de verdad), y el cliente de mh-api contra una API falsa. */

test('Telegram real: getMe, sendMessage (texto plano, sin Markdown) y getUpdates con offset que confirma', async () => {
  const f = await iniciarTelegramFalso();
  try {
    const tg = crearTelegramReal({ token: f.token, urlBase: f.url });
    assert.deepEqual(await tg.quienSoy(), { usuario: 'mh_bot_falso' });
    await tg.enviarMensaje(1001, 'hola *no es negrita*');
    assert.deepEqual(f.enviados(), [{ chat_id: 1001, text: 'hola *no es negrita*', message_id: 1 }]);
    const a = f.simular({ id: 1001, texto: '/ayuda' }); const b = f.simular({ id: 1002, texto: '/estado' });
    const lote = await tg.obtenerActualizaciones(undefined, 0);
    assert.deepEqual(lote.map((u) => u.update_id), [a, b]);
    assert.equal(f.pendientes(), 2, 'sin offset no se confirma nada');
    const lote2 = await tg.obtenerActualizaciones(a + 1, 0);
    assert.deepEqual(lote2.map((u) => u.update_id), [b]); assert.equal(f.pendientes(), 1);
    assert.deepEqual(await tg.obtenerActualizaciones(b + 1, 0), []); assert.equal(f.pendientes(), 0);
    assert.deepEqual(f.llamadas().offsets, [null, a + 1, b + 1]);
  } finally { await f.cerrar(); }
});

test('Telegram real: long-polling — la llamada espera y vuelve en cuanto escribe un usuario', async () => {
  const f = await iniciarTelegramFalso();
  try {
    const tg = crearTelegramReal({ token: f.token, urlBase: f.url });
    const t0 = Date.now(); const espera = tg.obtenerActualizaciones(undefined, 20);
    setTimeout(() => f.simular({ id: 1001, texto: 'hola' }), 100);
    const lote = await espera;
    assert.equal(lote.length, 1); assert.ok(Date.now() - t0 < 5000, 'no esperó los 20 s');
  } finally { await f.cerrar(); }
});

test('Telegram real: un token incorrecto da 401 y el error NO contiene el token', async () => {
  const f = await iniciarTelegramFalso();
  const malo = '999999999:AAMalMalMalMalMalMalMalMalMalMal';
  try {
    const e = await crearTelegramReal({ token: malo, urlBase: f.url }).quienSoy().catch((x) => x) as ErrorTelegram;
    assert.ok(e instanceof ErrorTelegram); assert.equal(e.codigo, 401); assert.equal(e.message.includes(malo), false);
  } finally { await f.cerrar(); }
});

test('Telegram real: 429 con retry_after y 500 se mapean a ErrorTelegram', async () => {
  const f = await iniciarTelegramFalso();
  try {
    const tg = crearTelegramReal({ token: f.token, urlBase: f.url });
    f.fallar(1, 429, 9);
    const e429 = await tg.obtenerActualizaciones(undefined, 0).catch((x) => x) as ErrorTelegram;
    assert.equal(e429.codigo, 429); assert.equal(e429.reintentarEnS, 9);
    f.fallar(1, 500);
    const e500 = await tg.enviarMensaje(1, 'x').catch((x) => x) as ErrorTelegram;
    assert.equal(e500.codigo, 500);
  } finally { await f.cerrar(); }
});

test('Telegram real: sin conexión el error no revela el token (la URL lo lleva)', async () => {
  const f = await iniciarTelegramFalso(); const url = f.url; await f.cerrar();
  const tg = crearTelegramReal({ token: TOKEN_DE_PRUEBA, urlBase: url });
  const e = await tg.enviarMensaje(1, 'x').catch((x) => x) as Error;
  assert.ok(e instanceof ErrorTelegram); assert.equal(e.message.includes(TOKEN_DE_PRUEBA), false); assert.ok(e.message.includes('sin conexión con Telegram'));
});

test('Telegram real: abortar una espera (apagado) rechaza con AbortError, no con un fallo de red', async () => {
  const f = await iniciarTelegramFalso();
  try {
    const tg = crearTelegramReal({ token: f.token, urlBase: f.url }); const ctl = new AbortController();
    const espera = tg.obtenerActualizaciones(undefined, 20, ctl.signal).catch((x) => x) as Promise<Error>;
    setTimeout(() => ctl.abort(), 50);
    const e = await espera;
    assert.ok(!(e instanceof ErrorTelegram)); assert.match(e.name, /Abort/);
  } finally { await f.cerrar(); }
});

test('Telegram real: teclado en línea, edición de mensajes y respuesta de callbacks; un botón que no cabe en 64 bytes se rechaza antes de enviar', async () => {
  const f = await iniciarTelegramFalso();
  try {
    const tg = crearTelegramReal({ token: f.token, urlBase: f.url });
    await tg.enviarMensaje(1001, 'menú', [[{ texto: 'Alarmas', datos: 'al:1:a:0' }, { texto: 'Web', url: 'https://ejemplo.cl/p/1' }], [{ texto: '‹ Menú', datos: 'm:1' }]]);
    assert.deepEqual(f.enviados()[0].reply_markup, { inline_keyboard: [[{ text: 'Alarmas', callback_data: 'al:1:a:0' }, { text: 'Web', url: 'https://ejemplo.cl/p/1' }], [{ text: '‹ Menú', callback_data: 'm:1' }]] });
    await tg.editarMensaje(1001, 1, 'otro texto', [[{ texto: 'Volver', datos: 'm:1' }]]);
    assert.deepEqual(f.editados().map((e) => [e.chat_id, e.message_id, e.text]), [[1001, 1, 'otro texto']]);
    f.pulsar({ id: 1001, datos: 'm:1', mensajeId: 1 });
    const lote = await tg.obtenerActualizaciones(undefined, 0);
    assert.deepEqual(lote[0].callback_query?.data, 'm:1'); assert.equal(lote[0].callback_query?.message?.message_id, 1);
    await tg.responderCallback(lote[0].callback_query!.id, 'listo');
    assert.deepEqual(f.callbacks(), [lote[0].callback_query!.id]);
    await assert.rejects(() => tg.enviarMensaje(1001, 'x', [[{ texto: 'largo', datos: 'x'.repeat(65) }]]), /64 bytes/);
    await assert.rejects(() => tg.enviarMensaje(1001, 'x', [[{ texto: 'sin acción' }]]), /sin acción/);
    assert.equal(f.enviados().length, 1, 'lo inválido no llegó a salir');
  } finally { await f.cerrar(); }
});

// ------------------------------------------------------------------------------------------------ cliente de mh-api
interface Peticion { metodo: string; ruta: string; cab: IncomingHttpHeaders; cuerpo: string }
async function apiFalsa(responder: (p: Peticion) => { status: number; cuerpo?: unknown } | 'colgar') {
  const peticiones: Peticion[] = [];
  const server = createServer((req, res) => {
    let t = ''; req.on('data', (c) => (t += c)); req.on('end', () => {
      const p = { metodo: req.method!, ruta: req.url!, cab: req.headers, cuerpo: t }; peticiones.push(p);
      const r = responder(p); if (r === 'colgar') return;
      res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(r.status === 204 ? undefined : JSON.stringify(r.cuerpo ?? null));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  return { url, peticiones, cerrar: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}
const TOKEN_API = 'token-del-bot-token-del-bot-1234';

test('ClienteApi: vincular envía el token del bot, el código y el id de Telegram como TEXTO, y no lleva actor', async () => {
  const a = await apiFalsa(() => ({ status: 200, cuerpo: { ok: true, nombre: 'Ana' } }));
  try {
    const r = await new ClienteApi({ url: a.url, token: TOKEN_API }).vincular('ABCD-2345', '1001');
    assert.deepEqual(r, { ok: true, data: { ok: true, nombre: 'Ana' } });
    const p = a.peticiones[0];
    assert.equal(p.metodo, 'POST'); assert.equal(p.ruta, '/api/v1/bot/vincular');
    assert.equal(p.cab['x-mh-service-token'], TOKEN_API); assert.equal(p.cab['x-mh-actor'], undefined);
    assert.deepEqual(JSON.parse(p.cuerpo), { codigo: 'ABCD-2345', telegram_id: '1001' });
  } finally { await a.cerrar(); }
});

test('ClienteApi: yo y desvincular actúan en nombre del usuario con x-mh-actor y sin Authorization', async () => {
  const a = await apiFalsa((p) => (p.metodo === 'GET' ? { status: 200, cuerpo: { usuario: { id: 5, nombre: 'Ana' }, proyectos: [] } } : { status: 204 }));
  try {
    const c = new ClienteApi({ url: a.url + '/', token: TOKEN_API });
    assert.equal((await c.yo('1001')).ok, true);
    assert.deepEqual(await c.desvincular('1001'), { ok: true, data: null });
    for (const p of a.peticiones) { assert.equal(p.cab['x-mh-actor'], 'telegram:1001'); assert.equal(p.cab['x-mh-service-token'], TOKEN_API); assert.equal(p.cab.authorization, undefined); }
    assert.deepEqual(a.peticiones.map((p) => `${p.metodo} ${p.ruta}`), ['GET /api/v1/bot/yo', 'POST /api/v1/bot/desvincular']);
  } finally { await a.cerrar(); }
});

test('ClienteApi: errores de la API → estado y mensaje (detalle de validación o error)', async () => {
  const respuestas = [
    { status: 400, cuerpo: { error: 'datos inválidos', detalle: [{ campo: 'codigo', mensaje: 'código inválido o vencido' }] } },
    { status: 403, cuerpo: { error: 'este Telegram no está vinculado a una cuenta' } },
    { status: 429, cuerpo: { error: 'demasiados intentos' } }, { status: 500, cuerpo: { error: 'error interno', referencia: 'abc' } }, { status: 404, cuerpo: null },
  ];
  let i = 0; const a = await apiFalsa(() => respuestas[i++]);
  try {
    const c = new ClienteApi({ url: a.url, token: TOKEN_API });
    const salidas = [await c.vincular('x', '1'), await c.yo('1'), await c.yo('1'), await c.yo('1'), await c.yo('1')];
    assert.deepEqual(salidas, [
      { ok: false, status: 400, mensaje: 'código inválido o vencido' }, { ok: false, status: 403, mensaje: 'este Telegram no está vinculado a una cuenta' },
      { ok: false, status: 429, mensaje: 'demasiados intentos' }, { ok: false, status: 500, mensaje: 'error interno', referencia: 'abc' }, { ok: false, status: 404, mensaje: 'error 404' }]);
  } finally { await a.cerrar(); }
});

test('ClienteApi: sin conexión o sin respuesta a tiempo → status 0, y el mensaje no incluye el token', async () => {
  const a = await apiFalsa(() => 'colgar');
  try {
    const lento = await new ClienteApi({ url: a.url, token: TOKEN_API, timeoutMs: 80 }).yo('1');
    assert.equal(lento.ok, false); assert.equal((lento as { status: number }).status, 0);
  } finally { await a.cerrar(); }
  const caido = await new ClienteApi({ url: a.url, token: TOKEN_API, timeoutMs: 500 }).yo('1');
  assert.equal(caido.ok, false); assert.equal((caido as { status: number }).status, 0);
  assert.equal(JSON.stringify(caido).includes(TOKEN_API), false);
});
