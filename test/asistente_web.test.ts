import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { crearAplicacion } from '../src/app.js';
import { ClienteApi, esWeb } from '../src/api/cliente.js';
import { cargarConfig, type Config } from '../src/config/env.js';
import { metricas } from '../src/lib/metricas.js';
import { TelegramSimulado } from '../src/telegram/simulado.js';
import { AHORA, apiFalsa, type ApiFalsa } from './ayudas.js';
import { LlmGuion, dice, pide, ultimosResultados } from './ayudas_llm.js';

const TOKEN_TG = '123456789:AAFalsoFalsoFalsoFalsoFalsoFalso_0';
const TOKEN_BOT = 'token-del-bot-token-del-bot-1234';
const base = { BOT_HABILITADO: 'true', TELEGRAM_BOT_TOKEN: TOKEN_TG, BOT_SERVICE_TOKEN: TOKEN_BOT, ASISTENTE_LLM: 'true', ANTHROPIC_API_KEY: 'sk-ant-falsa-falsa-falsa-falsa', PORT: '0' };
const config = (extra: Record<string, string> = {}): Config => { const r = cargarConfig({ ...base, ...extra }); if (!r.ok) throw new Error(JSON.stringify(r.errores)); return r.config; };
const cred = (uid: number, exp = Math.floor(Date.now() / 1000) + 120) => `web:${uid}:${exp}:${'a'.repeat(64)}`;

type ApiWeb = ApiFalsa & { credenciales: Map<string, string>; fijarCredencialWeb(c: string, v: string, h: number): void };
function armar(llm: LlmGuion, extra: Record<string, string> = {}) {
  const api = apiFalsa() as ApiWeb;
  api.credenciales = new Map();
  api.fijarCredencialWeb = (c, v) => { api.credenciales.set(c, v); };
  const app = crearAplicacion(config({ ASISTENTE_WEB: 'true', ...extra }), { telegram: new TelegramSimulado(), api, llm });
  return { api, app };
}
const llamar = (app: ReturnType<typeof armar>['app'], ruta: string, o: { metodo?: string; token?: string | null; cuerpo?: unknown } = {}) =>
  fetch(`http://127.0.0.1:${app.puerto()}${ruta}`, {
    method: o.metodo ?? 'POST',
    headers: { 'content-type': 'application/json', ...(o.token === null ? {} : { 'x-mh-service-token': o.token ?? TOKEN_BOT }) },
    body: o.metodo === 'GET' ? undefined : JSON.stringify(o.cuerpo ?? {}),
  });
const nuevaFicha = () => new LlmGuion((e, v) => (v === 1 ? pide(['ficha_estacion', { estacion_id: 1 }]) : dice('Pozo 1 está en línea. Profundidad al agua: 12,346 m.')));
let ficha = nuevaFicha();
beforeEach(() => { metricas.reiniciar(); ficha = nuevaFicha(); });

// ------------------------------------------------------------------------------------------------ configuración
test('configuración: ASISTENTE_WEB está apagado por defecto y exige ASISTENTE_LLM', () => {
  assert.equal(config().ASISTENTE_WEB, false);
  assert.equal(cargarConfig({ BOT_HABILITADO: 'true', TELEGRAM_BOT_TOKEN: TOKEN_TG, BOT_SERVICE_TOKEN: TOKEN_BOT, ASISTENTE_WEB: 'true' }).ok, false);
  assert.equal(config({ ASISTENTE_WEB: 'true' }).ASISTENTE_WEB, true);
});

test('con ASISTENTE_WEB apagado la entrada interna no existe (404 incluso con el token correcto)', async () => {
  const api = apiFalsa(); const app = crearAplicacion(config(), { telegram: new TelegramSimulado(), api, llm: ficha });
  await app.iniciar();
  try {
    const r = await llamar(app, '/interno/asistente-web', { cuerpo: { uid: 7, pid: 1, texto: 'hola', credencial: cred(7) } });
    assert.equal(r.status, 404); assert.equal(ficha.enviados.length, 0, 'no se llamó al modelo');
  } finally { await app.detener(); }
});

// ------------------------------------------------------------------------------------------------ la entrada interna
test('web: sin token o con token distinto → 401 y no se consulta nada ni se llama al modelo', async () => {
  const { api, app } = armar(ficha); await app.iniciar();
  try {
    const cuerpo = { uid: 7, pid: 1, texto: 'hola', credencial: cred(7) };
    assert.equal((await llamar(app, '/interno/asistente-web', { token: null, cuerpo })).status, 401);
    assert.equal((await llamar(app, '/interno/asistente-web', { token: 'otro-token-otro-token-otro-token', cuerpo })).status, 401);
    assert.equal((await llamar(app, '/interno/asistente-web/estado?uid=7', { metodo: 'GET', token: null })).status, 401);
    assert.equal(api.llamadas.length, 0); assert.equal(ficha.enviados.length, 0); assert.equal(api.credenciales.size, 0);
  } finally { await app.detener(); }
});

test('web: una pregunta se responde con las consultas hechas con la identidad web de la persona, y la respuesta trae «Basado en» y el uso', async () => {
  const llm = new LlmGuion((e, v) => (v === 1 ? pide(['ficha_estacion', { estacion_id: 1 }]) : dice('Pozo 1 está en línea. Profundidad al agua: 12,346 m.')));
  const { api, app } = armar(llm); await app.iniciar();
  try {
    const c = cred(7);
    const r = await llamar(app, '/interno/asistente-web', { cuerpo: { uid: 7, pid: 1, texto: '¿cómo está el pozo 1?', credencial: c } });
    assert.equal(r.status, 200);
    const j = await r.json() as { estado: string; texto: string; fuentes: Array<{ nombre: string; en: string }>; uso: { usadas: number; limite: number } };
    assert.equal(j.estado, 'ok'); assert.match(j.texto, /Pozo 1 está en línea\. Profundidad al agua: 12,346 m\./);
    assert.doesNotMatch(j.texto, /Respuesta del asistente de IA/, 'el aviso de IA lo pone la pantalla, no el texto');
    assert.deepEqual(j.fuentes.map((f) => f.nombre), ['Ficha de la estación']); assert.ok(!Number.isNaN(Date.parse(j.fuentes[0].en)));
    assert.deepEqual(j.uso, { usadas: 1, limite: 30 });
    assert.equal(api.credenciales.get('w:7'), c, 'la credencial emitida por mh-api quedó para las consultas');
    const actores = new Set(api.llamadas.map((l) => l.args[0])); assert.deepEqual([...actores], ['w:7'], 'toda consulta va en nombre de la persona web, nunca de un id de Telegram');
    assert.equal(esWeb('w:7'), true); assert.equal(esWeb('7'), false);
    assert.match(llm.enviados[0].sistema, /en la web/); assert.doesNotMatch(llm.enviados[0].sistema, /\/menu/);
    for (const m of ['reconocer', 'resolver', 'crearBitacora', 'crearMedicion', 'crearAforo']) assert.equal(api.llamadas.filter((l) => l.metodo === m).length, 0, 'sin escrituras');
  } finally { await app.detener(); }
});

test('web: solicitudes inválidas (credencial de otra persona, campos de más, texto no texto, JSON roto) → 400 sin llamar a nadie', async () => {
  const { api, app } = armar(ficha); await app.iniciar();
  try {
    const malos: unknown[] = [
      { uid: 7, pid: 1, texto: 'hola', credencial: cred(8) },
      { uid: 7, pid: 1, texto: 'hola', credencial: 'web:7:123:xyz' },
      { uid: 7, pid: 1, texto: 'hola', credencial: cred(7), extra: 1 },
      { uid: '7', pid: 1, texto: 'hola', credencial: cred(7) },
      { uid: 7, pid: 0, texto: 'hola', credencial: cred(7) },
      { uid: 7, pid: 1, texto: 5, credencial: cred(7) },
    ];
    for (const cuerpo of malos) assert.equal((await llamar(app, '/interno/asistente-web', { cuerpo })).status, 400, JSON.stringify(cuerpo));
    const roto = await fetch(`http://127.0.0.1:${app.puerto()}/interno/asistente-web`, { method: 'POST', headers: { 'x-mh-service-token': TOKEN_BOT }, body: '{no es json' });
    assert.equal(roto.status, 400);
    assert.equal(api.llamadas.length, 0); assert.equal(ficha.enviados.length, 0);
  } finally { await app.detener(); }
});

test('web: cifras sin respaldo → se entregan directamente los datos consultados, sin aviso de bloqueo y sin el texto del modelo', async () => {
  const llm = new LlmGuion((e, v) => (v === 1 ? pide(['ficha_estacion', { estacion_id: 1 }]) : dice('El nivel es 99,99 m, todo normal.')));
  const { app } = armar(llm); await app.iniciar();
  try {
    const r = await (await llamar(app, '/interno/asistente-web', { cuerpo: { uid: 7, pid: 1, texto: '¿cómo está el pozo 1?', credencial: cred(7) } })).json() as { estado: string; texto: string; fuentes: unknown[] };
    assert.equal(r.estado, 'ok'); assert.doesNotMatch(r.texto, /99,99/); assert.match(r.texto, /profundidad al agua\): 12,346 m/);
    assert.doesNotMatch(r.texto, /No pude verificar|bloque|no la envío/i); assert.equal(r.fuentes.length, 1);
    assert.equal(metricas.get('asistente_cifras_sustituidas'), 1);
  } finally { await app.detener(); }
});

test('web: cifras sin respaldo y sin ninguna consulta → «no encontré ese dato», nunca el texto del modelo', async () => {
  const llm = new LlmGuion(() => dice('El nivel será 77,77 m mañana.'));
  const { app } = armar(llm); await app.iniciar();
  try {
    const r = await (await llamar(app, '/interno/asistente-web', { cuerpo: { uid: 7, pid: 1, texto: '¿y mañana?', credencial: cred(7) } })).json() as { texto: string; fuentes: unknown[] };
    assert.match(r.texto, /No encontré ese dato en la plataforma/); assert.doesNotMatch(r.texto, /77,77/); assert.deepEqual(r.fuentes, []);
  } finally { await app.detener(); }
});

test('web: el límite diario por persona se avisa en la respuesta y no gasta más; el estado informa el uso; otra persona no se ve afectada', async () => {
  const { app } = armar(ficha, { ASISTENTE_LIMITE_DIA: '1' }); await app.iniciar();
  try {
    const pregunta = (uid: number) => llamar(app, '/interno/asistente-web', { cuerpo: { uid, pid: 1, texto: '¿cómo está el pozo 1?', credencial: cred(uid) } }).then((r) => r.json() as Promise<{ estado: string; texto: string; uso: { usadas: number; limite: number } }>);
    assert.equal((await pregunta(7)).estado, 'ok');
    const segunda = await pregunta(7);
    assert.equal(segunda.estado, 'limite'); assert.match(segunda.texto, /límite diario/); assert.deepEqual(segunda.uso, { usadas: 1, limite: 1 });
    assert.equal(ficha.enviados.length, 2, 'el segundo mensaje no llegó al modelo');
    assert.equal((await pregunta(8)).estado, 'ok');
    const e = await (await llamar(app, '/interno/asistente-web/estado?uid=7', { metodo: 'GET' })).json();
    assert.deepEqual(e, { habilitado: true, usadas: 1, limite: 1 });
    assert.equal((await llamar(app, '/interno/asistente-web/estado?uid=abc', { metodo: 'GET' })).status, 400);
  } finally { await app.detener(); }
});

test('web: «Nueva conversación» olvida el historial corto; sin ella, la siguiente pregunta lo recuerda', async () => {
  const llm = new LlmGuion((e) => dice('Pozo 1 está en línea.'));
  const { app } = armar(llm); await app.iniciar();
  try {
    const preg = (texto: string) => llamar(app, '/interno/asistente-web', { cuerpo: { uid: 7, pid: 1, texto, credencial: cred(7) } });
    await preg('primera'); await preg('segunda');
    assert.equal(llm.enviados[1].mensajes.length, 3, 'recuerda la primera pregunta y su respuesta');
    assert.equal((await llamar(app, '/interno/asistente-web/nueva', { cuerpo: { uid: 7, pid: 1 } })).status, 204);
    await preg('tercera');
    assert.equal(llm.enviados[2].mensajes.length, 1, 'conversación nueva');
  } finally { await app.detener(); }
});

test('web: un proyecto al que la persona no tiene acceso → estado sin_acceso, sin llamar al modelo', async () => {
  const { api, app } = armar(ficha); await app.iniciar();
  try {
    const r = await (await llamar(app, '/interno/asistente-web', { cuerpo: { uid: 7, pid: 99, texto: 'hola', credencial: cred(7) } })).json() as { estado: string; texto: string };
    assert.equal(r.estado, 'sin_acceso'); assert.match(r.texto, /No tienes acceso a ese proyecto/); assert.equal(ficha.enviados.length, 0);
    assert.equal(api.llamadas.filter((l) => l.metodo === 'panel').length, 0);
  } finally { await app.detener(); }
});

test('web: si el modelo falla → no_disponible (sin detalles técnicos)', async () => {
  const llm = new LlmGuion(() => { throw new Error('clave sk-ant-secreta rota'); });
  const { app } = armar(llm); await app.iniciar();
  try {
    const t = await (await llamar(app, '/interno/asistente-web', { cuerpo: { uid: 7, pid: 1, texto: 'hola', credencial: cred(7) } })).text();
    assert.match(t, /no_disponible/); assert.equal(t.includes('sk-ant'), false);
  } finally { await app.detener(); }
});

// ------------------------------------------------------------------------------------------------ el cliente de mh-api
test('ClienteApi: la identidad web viaja como la credencial emitida por mh-api (nunca como telegram:) y sin credencial no sale ninguna llamada', async () => {
  const vistas: Array<Record<string, string>> = [];
  const fetchFn = (async (_u: string, i: RequestInit) => { vistas.push(i.headers as Record<string, string>); return new Response('{"usuario":{"id":7,"nombre":"A"},"proyectos":[]}', { status: 200 }); }) as unknown as typeof fetch;
  const c = new ClienteApi({ url: 'http://api/api/v1', token: TOKEN_BOT, fetchFn });
  const sin = await c.yo('w:7');
  assert.deepEqual([sin.ok, vistas.length], [false, 0], 'sin credencial no se llama a mh-api');
  assert.equal(sin.ok === false && sin.status, 401);
  c.fijarCredencialWeb('w:7', cred(7), Date.now() + 120_000);
  await c.yo('w:7');
  assert.equal(vistas[0]['x-mh-actor'], cred(7)); assert.equal(vistas[0]['x-mh-service-token'], TOKEN_BOT);
  await c.yo('1001');
  assert.equal(vistas[1]['x-mh-actor'], 'telegram:1001');
  assert.throws(() => c.fijarCredencialWeb('1001', cred(7), 1), /inválida/);
  assert.equal(AHORA > 0, true);
});
