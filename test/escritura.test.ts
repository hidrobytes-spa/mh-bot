import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { responder } from '../src/bot/comandos.js';
import { Navegador } from '../src/bot/navegacion.js';
import { interpretarAccion } from '../src/bot/acciones.js';
import { leerNumero } from '../src/bot/escritura.js';
import { metricas } from '../src/lib/metricas.js';
import type { Mensaje } from '../src/telegram/tipos.js';
import { cargarConfig } from '../src/config/env.js';
import { AHORA, ESTACION_1, apiFalsa, type ApiFalsa } from './ayudas.js';

beforeEach(() => metricas.reiniciar());
const T = '1001'; const OTRO = '2002';
let reloj = AHORA;
const armar = (o: { escritura?: boolean; rol?: string; api?: ApiFalsa } = {}) => {
  reloj = AHORA;
  const api = o.api ?? apiFalsa();
  if (o.rol) api.respuestas.yo = { ok: true, data: { usuario: { id: 5, nombre: 'Ana' }, proyectos: [{ id: 1, nombre: 'Pozos Norte', rol: o.rol, timezone: 'America/Santiago', modo: 'casub' }] } };
  api.respuestas.estacion = { ok: true, data: { ...ESTACION_1, activo_id: 7 } };
  const nav = new Navegador({ api, ahora: () => reloj, ...(o.escritura === false ? {} : { escritura: api }) });
  return { api, nav };
};
const botones = (v: { teclado?: Array<Array<{ texto: string; datos?: string; url?: string }>> }) => (v.teclado ?? []).flat();
const msg = (texto: string, id = 1001): Mensaje => ({ message_id: 1, from: { id }, chat: { id, type: 'private' }, text: texto });
const escritas = (api: ApiFalsa) => api.llamadas.filter((l) => ['reconocer', 'resolver', 'crearBitacora', 'crearMedicion', 'crearAforo'].includes(l.metodo));
const idDe = (v: { teclado?: Array<Array<{ texto: string; datos?: string; url?: string }>> }, pref: 'cf' | 'cx') => botones(v).find((b) => b.datos?.startsWith(`${pref}:`))!.datos!;

// ------------------------------------------------------------------------------------------------ apagado por defecto
test('sin escritura habilitada: ninguna vista ofrece acciones, y forzar un botón no hace nada ni llama a la API', async () => {
  const { nav, api } = armar({ escritura: false });
  const alarmas = await nav.boton('al:1:a:0', T);
  const ficha = await nav.boton('f:1:1', T);
  assert.equal(botones(alarmas).concat(botones(ficha)).some((b) => /^(av|ak|as|rg|rb|rm|ra):/.test(b.datos ?? '')), false);
  for (const d of ['ak:1:1', 'as:1:2', 'rg:1:1', 'rb:1:1:m', 'rm:1:1', 'ra:1:1']) assert.match((await nav.boton(d, T)).texto, /solo consulta/);
  assert.match((await nav.boton('cf:abcdefgh', T)).texto, /solo consulta/);
  assert.equal(escritas(api).length, 0);
});

test('rol de solo lectura: no se ofrecen acciones y un botón forzado es rechazado por el bot (la API lo vuelve a validar)', async () => {
  const { nav, api } = armar({ rol: 'lector' });
  assert.equal(botones(await nav.boton('al:1:a:0', T)).some((b) => b.datos?.startsWith('av:')), false);
  assert.match((await nav.boton('ak:1:1', T)).texto, /solo lectura/);
  assert.equal(escritas(api).length, 0);
});

// ------------------------------------------------------------------------------------------------ reconocer
test('reconocer: botón → detalle → pide confirmar → recién al confirmar llama a la API, una sola vez', async () => {
  const { nav, api } = armar();
  const lista = await nav.boton('al:1:a:0', T);
  assert.ok(botones(lista).some((b) => b.datos === 'av:1:1' && /Reconocer/.test(b.texto)), 'la sin reconocer ofrece Reconocer');
  assert.ok(botones(lista).some((b) => b.datos === 'av:1:2' && /Resolver/.test(b.texto)), 'la reconocida ofrece Resolver');
  const detalle = await nav.boton('av:1:1', T);
  assert.ok(botones(detalle).some((b) => b.datos === 'ak:1:1'));
  const pide = await nav.boton('ak:1:1', T);
  assert.match(pide.texto, /Confirma/); assert.match(pide.texto, /Nivel alto/);
  assert.equal(escritas(api).length, 0, 'todavía no se hizo nada');
  const cf = idDe(pide, 'cf');
  const ok = await nav.boton(cf, T);
  assert.match(ok.texto, /✅ Alarma reconocida/);
  assert.deepEqual(escritas(api).map((l) => [l.metodo, l.args]), [['reconocer', [T, 1, 1]]]);
  // doble toque / callback repetido: ya no está
  const otra = await nav.boton(cf, T);
  assert.match(otra.texto, /ya no está disponible/);
  assert.equal(escritas(api).length, 1, 'no se duplicó');
});

test('cancelar: no se hace nada y el id deja de servir', async () => {
  const { nav, api } = armar();
  const pide = await nav.boton('ak:1:1', T);
  assert.match((await nav.boton(idDe(pide, 'cx'), T)).texto, /Cancelado/);
  assert.match((await nav.boton(idDe(pide, 'cf'), T)).texto, /ya no está disponible/);
  assert.equal(escritas(api).length, 0);
});

test('la confirmación es del usuario que la pidió: otro Telegram no puede ejecutarla', async () => {
  const { nav, api } = armar();
  const pide = await nav.boton('ak:1:1', T);
  assert.match((await nav.boton(idDe(pide, 'cf'), OTRO)).texto, /ya no está disponible/);
  assert.equal(escritas(api).length, 0);
  // y la del dueño sigue valiendo
  assert.match((await nav.boton(idDe(pide, 'cf'), T)).texto, /✅/);
});

test('la confirmación vence a los 10 minutos; navegar a otra pantalla también la descarta', async () => {
  const { nav, api } = armar();
  const pide = await nav.boton('ak:1:1', T);
  reloj += 11 * 60_000;
  assert.match((await nav.boton(idDe(pide, 'cf'), T)).texto, /venció/);
  const pide2 = await nav.boton('ak:1:1', T);
  await nav.boton('pa:1', T);
  assert.match((await nav.boton(idDe(pide2, 'cf'), T)).texto, /ya no está disponible/);
  assert.equal(escritas(api).length, 0);
});

test('una alarma ya reconocida no se reconoce otra vez; una sin reconocer no se resuelve (primero reconocer)', async () => {
  const { nav, api } = armar();
  assert.match((await nav.boton('ak:1:2', T)).texto, /ya fue reconocida/);
  assert.match((await nav.boton('as:1:1', T)).texto, /Primero hay que reconocer/);
  assert.equal(escritas(api).length, 0);
});

test('si la alarma ya no está abierta (otra persona la resolvió) lo dice y no escribe', async () => {
  const { nav, api } = armar();
  api.respuestas.alarmasEventos = { ok: true, data: [] };
  assert.match((await nav.boton('ak:1:1', T)).texto, /ya no está abierta/);
  assert.equal(escritas(api).length, 0);
});

// ------------------------------------------------------------------------------------------------ resolver (comentario obligatorio)
test('resolver: pide el comentario (obligatorio, 3–300), luego confirma y llama a la API con ese comentario', async () => {
  const { nav, api } = armar();
  const pide = await nav.boton('as:1:2', T);
  assert.match(pide.texto, /Escribe en un mensaje/);
  assert.match((await responder(msg('ok'), api, nav)).texto, /muy corto/);
  assert.match((await responder(msg('x'.repeat(301)), api, nav)).texto, /muy largo/);
  assert.equal(escritas(api).length, 0);
  const conf = await responder(msg('Se  cambió\nel sensor'), api, nav);
  assert.match(conf.texto, /Confirma/); assert.match(conf.texto, /Se cambió el sensor/, 'una sola línea, espacios normalizados');
  await nav.boton(idDe(conf, 'cf'), T);
  assert.deepEqual(escritas(api).map((l) => [l.metodo, l.args]), [['resolver', [T, 1, 2, 'Se cambió el sensor']]]);
});

test('un comando durante el diálogo lo cancela y no se toma como comentario', async () => {
  const { nav, api } = armar();
  await nav.boton('as:1:2', T);
  assert.match((await responder(msg('/cancelar'), api, nav)).texto, /Cancelado/);
  assert.match((await responder(msg('hola'), api, nav)).texto, /solo entiendo comandos/, 'ya no hay diálogo');
  await nav.boton('as:1:2', T);
  await responder(msg('/ayuda'), api, nav);
  assert.match((await responder(msg('un comentario'), api, nav)).texto, /solo entiendo comandos/);
  assert.equal(escritas(api).length, 0);
});

test('el texto de otro usuario no entra al diálogo de este', async () => {
  const { nav, api } = armar();
  await nav.boton('as:1:2', T);
  assert.match((await responder(msg('comentario ajeno', 2002), api, nav)).texto, /solo entiendo comandos/);
  assert.match((await responder(msg('comentario propio'), api, nav)).texto, /Confirma/);
});

test('el diálogo vence a los 10 minutos', async () => {
  const { nav, api } = armar();
  await nav.boton('as:1:2', T);
  reloj += 11 * 60_000;
  assert.match((await responder(msg('comentario'), api, nav)).texto, /Se agotó el tiempo/);
  assert.equal(escritas(api).length, 0);
});

// ------------------------------------------------------------------------------------------------ bitácora, medición, aforo
test('bitácora: tipo → título → descripción (o «-») → confirmar; siempre con estacion_id y tipo cerrado', async () => {
  const { nav, api } = armar();
  const menu = await nav.boton('rg:1:1', T);
  assert.deepEqual(botones(menu).map((b) => b.datos).filter((x) => x?.startsWith('rb:')), ['rb:1:1:m', 'rb:1:1:c', 'rb:1:1:i', 'rb:1:1:s']);
  await nav.boton('rb:1:1:i', T);
  assert.match((await responder(msg('x'), api, nav)).texto, /muy corto/);
  assert.match((await responder(msg('Bomba con ruido'), api, nav)).texto, /descripción/);
  const conf = await responder(msg('-'), api, nav);
  assert.match(conf.texto, /Incidencia/);
  await nav.boton(idDe(conf, 'cf'), T);
  assert.deepEqual(escritas(api).map((l) => [l.metodo, l.args]), [['crearBitacora', [T, 1, { estacion_id: 1, tipo: 'incidencia', titulo: 'Bomba con ruido', descripcion: undefined }]]]);
});

test('medición: la variable sale del modo del proyecto (nivel freático en casub, cloro residual en los demás), con la hora de ahora', async () => {
  const { nav, api } = armar();
  assert.match((await nav.boton('rm:1:1', T)).texto, /Nivel freático/);
  assert.match((await responder(msg('mucho'), api, nav)).texto, /No entendí/);
  const conf = await responder(msg('15,2'), api, nav);
  assert.match(conf.texto, /: 15,2 m/);
  await nav.boton(idDe(conf, 'cf'), T);
  assert.deepEqual(escritas(api).map((l) => [l.metodo, l.args]), [['crearMedicion', [T, 1, { activo_id: 7, variable: 'nivel_freatico', fecha: new Date(AHORA).toISOString(), valor: 15.2 }]]]);
  // otro modo
  const o = armar(); o.api.respuestas.yo = { ok: true, data: { usuario: { id: 5, nombre: 'Ana' }, proyectos: [{ id: 1, nombre: 'APR', rol: 'admin', timezone: 'America/Santiago', modo: 'apr' }] } };
  assert.match((await o.nav.boton('rm:1:1', T)).texto, /Cloro libre residual/);
});

test('medición: una estación sin activo asociado no ofrece medición', async () => {
  const { nav, api } = armar(); api.respuestas.estacion = { ok: true, data: { ...ESTACION_1, activo_id: undefined } };
  assert.match((await nav.boton('rm:1:1', T)).texto, /no está asociada a un activo/);
  assert.equal(botones(await nav.boton('rg:1:1', T)).some((b) => b.datos === 'rm:1:1'), false);
});

test('aforo: caudal L/s y nivel opcional; se captura tal cual', async () => {
  const { nav, api } = armar();
  await nav.boton('ra:1:1', T);
  const nivel = await responder(msg('1234,5'), api, nav);
  assert.match(nivel.texto, /nivel/);
  const conf = await responder(msg('0,45'), api, nav);
  assert.match(conf.texto, /Caudal: 1\.234,5 L\/s · nivel 0,45 m/);
  await nav.boton(idDe(conf, 'cf'), T);
  assert.deepEqual(escritas(api).map((l) => [l.metodo, l.args]), [['crearAforo', [T, 1, { estacion_id: 1, fecha: new Date(AHORA).toISOString(), caudal_ls: 1234.5, nivel_m: 0.45 }]]]);
});

test('leerNumero: las reglas del formulario web (un único separador decimal, «,» o «.»; sin miles, sin «+», sin notación científica) y nada más', () => {
  const n = (t: string, o = {}) => { const r = leerNumero(t, o); return 'n' in r ? r.n : r.error; };
  // válidos: tal cual se escriben (el separador es SIEMPRE decimal)
  for (const [t, v] of [['12', 12], ['12,5', 12.5], ['12.5', 12.5], ['0,45', 0.45], ['0.45', 0.45], [' 0,45 ', 0.45], ['15,234', 15.234], ['15.234', 15.234], ['1.234', 1.234], ['1,234', 1.234],
    ['22,456789', 22.456789], ['0,0001', 0.0001], ['.5', 0.5], [',5', 0.5], ['-3,5', -3.5], ['-0,001', -0.001], ['15,2300', 15.23], ['007', 7], ['1234567,891', 1234567.891]] as const) assert.equal(n(t), v, t);
  assert.ok(Object.is(n('-0'), 0), '«-0» se guarda (JSON) como 0');
  // inválidos: lo que el navegador no acepta en un campo numérico
  for (const t of ['', ' ', 'abc', '1e5', '1E3', '+3', '5.', '5,', '1.234.567', '1.234,5', '1,234.5', '12,5,5', '1..2', '--1', '1-', '0x10', '1,2 m', '12 5', 'NaN', 'Infinity', '9'.repeat(41), '١٢']) assert.equal(n(t), 'formato', t);
  // el caudal no admite negativos (min="0"); medición y nivel sí
  assert.equal(n('-1', { noNegativo: true }), 'negativo'); assert.equal(n('0', { noNegativo: true }), 0); assert.equal(n('-0,5'), -0.5);
  // el nivel del aforo admite hasta 3 decimales (step="0.001"); los ceros finales no cuentan
  assert.equal(n('0,452', { maxDecimales: 3 }), 0.452); assert.equal(n('0,4500', { maxDecimales: 3 }), 0.45); assert.equal(n('0,4549', { maxDecimales: 3 }), 'decimales'); assert.equal(n('0.0001', { maxDecimales: 3 }), 'decimales');
  // más cifras de las que guarda un número de doble precisión: se avisa
  assert.equal((leerNumero('0,1234567890123456789') as { precisionLimitada: boolean }).precisionLimitada, true);
  assert.equal((leerNumero('123456789012345') as { precisionLimitada: boolean }).precisionLimitada, false, '15 cifras caben');
  assert.equal((leerNumero('1234567890123456') as { precisionLimitada: boolean }).precisionLimitada, true, '16 cifras no siempre');
  assert.equal((leerNumero('1000000000000000000000') as { precisionLimitada: boolean }).precisionLimitada, false, 'los ceros finales no son cifras significativas');
});

// ------------------------------------------------------------------------------------------------ errores
test('errores de la API: sin permiso, apagada, alarma ya resuelta y fallo sin respuesta (no se sabe → no reintenta)', async () => {
  const caso = async (r: Parameters<typeof Object.assign>[1]) => {
    const { nav, api } = armar(); Object.assign(api.respuestas, { reconocer: r });
    const v = await nav.boton(idDe(await nav.boton('ak:1:1', T), 'cf'), T);
    return { v, n: escritas(api).length };
  };
  assert.match((await caso({ ok: false, status: 403, mensaje: 'rol insuficiente' })).v.texto, /no tiene permiso/);
  assert.match((await caso({ ok: false, status: 403, mensaje: 'las acciones de escritura del asistente no están habilitadas' })).v.texto, /no están habilitadas/);
  assert.match((await caso({ ok: false, status: 404, mensaje: 'evento abierto no encontrado' })).v.texto, /ya no está disponible/);
  const sin = await caso({ ok: false, status: 0, mensaje: 'sin conexión' });
  assert.match(sin.v.texto, /No pude confirmar si la acción se realizó/); assert.equal(sin.n, 1, 'se intentó una sola vez');
  const e500 = await caso({ ok: false, status: 500, mensaje: 'error', referencia: 'ABC123' });
  assert.match(e500.v.texto, /ABC123/);
});

test('si el Telegram ya no está vinculado al confirmar: dice «sin vínculo» y olvida su caché', async () => {
  const { nav, api } = armar();
  const pide = await nav.boton('ak:1:1', T);
  api.respuestas.reconocer = { ok: false, status: 403, mensaje: 'este Telegram no está vinculado a una cuenta' };
  assert.match((await nav.boton(idDe(pide, 'cf'), T)).texto, /todavía no está vinculado/);
});

// ------------------------------------------------------------------------------------------------ nunca editar ni eliminar
test('la gramática de botones no tiene acciones de edición ni eliminación, y rechaza lo forjado', () => {
  for (const d of ['ed:1:1', 'el:1:1', 'del:1:1', 'eliminar:1:1', 'editar:1:1', 'bo:1:1', 'ak:1:1;DROP', 'cf:', 'cf:' + 'a'.repeat(17), 'cf:ab cd', 'rb:1:1:x', 'rb:1:1:mm', 'av:1', 'as:a:b', 'ak:1:1:1']) assert.equal(interpretarAccion(d), null, d);
  assert.ok(interpretarAccion('rb:1:2:s'));
});

test('el código del bot no tiene PUT, PATCH ni DELETE contra mh-api, y los únicos POST son los permitidos', () => {
  const base = new URL('../src/', import.meta.url);
  const fuentes: string[] = [];
  const recorrer = (u: URL) => { for (const e of readdirSync(u, { withFileTypes: true })) { const h = new URL(e.name + (e.isDirectory() ? '/' : ''), u); if (e.isDirectory()) recorrer(h); else if (e.name.endsWith('.ts')) fuentes.push(readFileSync(h, 'utf8')); } };
  recorrer(base);
  const todo = fuentes.join('\n');
  assert.doesNotMatch(todo, /['"`](PUT|PATCH|DELETE)['"`]/);
  const cliente = readFileSync(new URL('api/cliente.ts', base), 'utf8');
  const posts = [...cliente.matchAll(/escribir<[^>]*(?:<[^>]*>)?[^>]*>\(t, `\$\{this\.p\(pid\)\}([^`$]*(?:\$\{[^}]*\}[^`]*)?)`/g)].map((m) => m[1].replace(/\$\{[^}]*\}/g, ':id'));
  assert.deepEqual(posts.sort(), ['/alarmas/eventos/:id/reconocer', '/alarmas/eventos/:id/resolver', '/aforos', '/bitacora', '/mediciones'].sort());
});

test('contrato con mh-api: cada ruta de escritura del bot existe en la lista blanca de la API como POST con escritura:true', () => {
  const api = readFileSync(new URL('../../mh-api/src/services/botRutas.ts', import.meta.url), 'utf8');
  for (const ruta of ['/proyectos/:proyectoId/alarmas/eventos/:id/reconocer', '/proyectos/:proyectoId/alarmas/eventos/:id/resolver', '/proyectos/:proyectoId/mediciones', '/proyectos/:proyectoId/aforos', '/proyectos/:proyectoId/bitacora']) {
    assert.match(api, new RegExp(`'POST'[^\\n]*${ruta.replace(/[/:]/g, '\\$&')}[^\\n]*escritura: true|${ruta.replace(/[/:]/g, '\\$&')}[^\\n]*'POST'[^\\n]*escritura: true`), ruta);
  }
});

// ------------------------------------------------------------------------------------------------ configuración
test('BOT_ESCRITURA: apagado por defecto y «» vale lo mismo que no definirlo', () => {
  const base = { BOT_HABILITADO: 'true', TELEGRAM_BOT_TOKEN: '123456:ABCDEFGHIJKLMNOPQRSTUVWX', BOT_SERVICE_TOKEN: 'x'.repeat(30) };
  for (const v of [undefined, '', 'false']) { const r = cargarConfig({ ...base, BOT_ESCRITURA: v }); assert.ok(r.ok && r.config.BOT_ESCRITURA === false); }
  const r = cargarConfig({ ...base, BOT_ESCRITURA: 'true' }); assert.ok(r.ok && r.config.BOT_ESCRITURA === true);
});
