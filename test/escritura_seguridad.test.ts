import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { responder } from '../src/bot/comandos.js';
import { Navegador } from '../src/bot/navegacion.js';
import { numExacto } from '../src/bot/formato.js';
import { ClienteApi } from '../src/api/cliente.js';
import { metricas } from '../src/lib/metricas.js';
import type { Mensaje } from '../src/telegram/tipos.js';
import { AHORA, ESTACION_1, apiFalsa, type ApiFalsa } from './ayudas.js';

/**
 * Revisión de seguridad de la fase 5: A (lo confirmado = lo mostrado), B (la confirmación vale solo para la misma cuenta y el mismo vínculo),
 * concurrencia, respuestas ambiguas en cada acción y el cuerpo exacto que arma el cliente.
 */
beforeEach(() => metricas.reiniciar());
const T = '1001'; const OTRO = '2002';
let reloj = AHORA;
const armar = () => {
  reloj = AHORA;
  const api = apiFalsa();
  api.respuestas.estacion = { ok: true, data: { ...ESTACION_1, activo_id: 7 } };
  return { api, nav: new Navegador({ api, ahora: () => reloj, escritura: api }) };
};
type Teclado = Array<Array<{ texto: string; datos?: string; url?: string }>>;
const botones = (v: { teclado?: Teclado }) => (v.teclado ?? []).flat();
const msg = (texto: string, id = 1001): Mensaje => ({ message_id: 1, from: { id }, chat: { id, type: 'private' }, text: texto });
const escritas = (api: ApiFalsa) => api.llamadas.filter((l) => ['reconocer', 'resolver', 'crearBitacora', 'crearMedicion', 'crearAforo'].includes(l.metodo));
const idDe = (v: { teclado?: Teclado }) => botones(v).find((b) => b.datos?.startsWith('cf:'))!.datos!;

// ================================================================================================ A: lo confirmado es exactamente lo mostrado (2 decimales)
test('A: numExacto muestra el número tal cual: ni ceros de más ni decimales de menos (formato chileno)', () => {
  for (const [n, t] of [[15.2, '15,2'], [22.45, '22,45'], [15.234, '15,234'], [0.0001, '0,0001'], [22.456789, '22,456789'], [22, '22'], [0, '0'], [-3.5, '-3,5'], [0.1, '0,1'], [1234567.891, '1.234.567,891'], [0.5, '0,5']] as const) assert.equal(numExacto(n), t, String(n));
  assert.equal(numExacto(null), '—'); assert.equal(numExacto(NaN), '—');
});

const enviadoMedicion = async (texto: string) => {
  const { nav, api } = armar(); await nav.boton('rm:1:1', T);
  const conf = await responder(msg(texto), api, nav); await nav.boton(idDe(conf), T);
  return { conf, enviado: (escritas(api)[0].args[2] as { valor: number }).valor };
};

test('A: la medición se captura con las reglas del formulario web y lo confirmado, enviado y guardado es exactamente lo escrito (cualquier cantidad de decimales)', async () => {
  for (const [entrada, enviado, visto] of [['15,2', 15.2, '15,2'], ['15,234', 15.234, '15,234'], ['15.234', 15.234, '15,234'], ['1.234', 1.234, '1,234'], ['22,45', 22.45, '22,45'], ['0,0001', 0.0001, '0,0001'],
    ['15,2345678', 15.2345678, '15,2345678'], ['-3,5', -3.5, '-3,5'], [',5', 0.5, '0,5'], ['15', 15, '15'], ['1234567,891', 1234567.891, '1.234.567,891']] as const) {
    const r = await enviadoMedicion(entrada);
    assert.equal(r.enviado, enviado, entrada);
    assert.ok(r.conf.texto.includes(`: ${visto} m`), `${entrada} se muestra ${visto}: ${r.conf.texto}`);
    assert.doesNotMatch(r.conf.texto, /redondeado|Escribiste|ambigu|dos formas/, 'no hay reglas propias');
  }
  assert.ok(Object.is((await enviadoMedicion('-0')).enviado, 0), '«-0» se envía como 0 y se muestra 0');
});

test('A: lo que el formulario web no acepta se rechaza («No entendí…»), sin botón de confirmar y sin enviar nada; el diálogo sigue abierto', async () => {
  for (const texto of ['1.234.567', '1,234.5', '1.234,5', '1e3', '+5', '5.', '12 5', 'abc', '15,2 m']) {
    const { nav, api } = armar(); await nav.boton('rm:1:1', T);
    const r = await responder(msg(texto), api, nav);
    assert.match(r.texto, /No entendí ese valor/); assert.match(r.texto, /un único separador decimal/);
    assert.equal(botones(r).some((b) => b.datos?.startsWith('cf:')), false, texto); assert.equal(escritas(api).length, 0);
    assert.match((await responder(msg('15,2'), api, nav)).texto, /Confirma/, 'se corrige y sigue');
  }
});

test('A: más cifras de las que guarda un número de doble precisión: se avisa y la confirmación muestra el valor que realmente se guardará', async () => {
  const r = await enviadoMedicion('0,1234567890123456789');
  assert.match(r.conf.texto, /Un número no guarda más de 15 cifras: se guardará como 0,12345678901234\d+\./);
  assert.equal(r.enviado, 0.1234567890123456789);
  assert.doesNotMatch((await enviadoMedicion('15,234')).conf.texto, /15 cifras/);
});

test('A: aforo: caudal sin tope de decimales y no negativo; nivel hasta 3 decimales (step 0.001 de la web); todo tal cual, mostrado = enviado', async () => {
  const { nav, api } = armar();
  await nav.boton('ra:1:1', T);
  assert.match((await responder(msg('-1'), api, nav)).texto, /El caudal no puede ser negativo/);
  assert.match((await responder(msg('22.450.5'), api, nav)).texto, /No entendí ese caudal/);
  assert.match((await responder(msg('-'), api, nav)).texto, /No entendí ese caudal/, 'el guion solo omite el nivel');
  const paso = await responder(msg('22,456789'), api, nav);
  assert.match(paso.texto, /Caudal: 22,456789 L\/s/);
  assert.match((await responder(msg('0,4549'), api, nav)).texto, /El nivel admite hasta 3 decimales/);
  assert.match((await responder(msg('1.234.5'), api, nav)).texto, /No entendí ese nivel/);
  const conf = await responder(msg('0,4500'), api, nav);                       // los ceros finales no son decimales: vale 0,45
  assert.match(conf.texto, /Caudal: 22,456789 L\/s · nivel 0,45 m/); assert.doesNotMatch(conf.texto, /redondeado|Escribiste/);
  assert.equal(escritas(api).length, 0, 'hasta confirmar no se envió nada');
  await nav.boton(idDe(conf), T);
  assert.deepEqual(escritas(api)[0].args[2], { estacion_id: 1, fecha: new Date(AHORA).toISOString(), caudal_ls: 22.456789, nivel_m: 0.45 });
  // nivel negativo (la web lo permite) y omitido
  const o = armar(); await o.nav.boton('ra:1:1', T); await responder(msg('30'), o.api, o.nav);
  const c2 = await responder(msg('-0,5'), o.api, o.nav);
  assert.match(c2.texto, /Caudal: 30 L\/s · nivel -0,5 m/);
  const o2 = armar(); await o2.nav.boton('ra:1:1', T); await responder(msg('30'), o2.api, o2.nav);
  const c3 = await responder(msg('-'), o2.api, o2.nav);
  assert.match(c3.texto, /Caudal: 30 L\/s/); assert.doesNotMatch(c3.texto, /nivel/);
  await o2.nav.boton(idDe(c3), T);
  assert.deepEqual(escritas(o2.api)[0].args[2], { estacion_id: 1, fecha: new Date(AHORA).toISOString(), caudal_ls: 30 });
});

test('A: las listas del bot muestran cada valor con su precisión real: sin completar con ceros y sin recortar', async () => {
  const { nav, api } = armar();
  const h = (s: number) => new Date(AHORA - s * 1000).toISOString();
  api.respuestas.mediciones = { ok: true, data: [
    { id: 1, fecha: h(3600), activo_nombre: 'Pozo 1', variable_nombre: 'Nivel freático', unidad: 'm', valor: 15.234 },
    { id: 2, fecha: h(7200), activo_nombre: 'Pozo 1', variable_nombre: 'Nivel freático', unidad: 'm', valor: 15.2 },
    { id: 3, fecha: h(9000), activo_nombre: 'Pozo 1', variable_nombre: 'Nivel freático', unidad: 'm', valor: 15.23456 },
    { id: 4, fecha: h(9500), activo_nombre: 'Pozo 1', variable_nombre: 'Nivel freático', unidad: 'm', valor: 16 }] };
  api.respuestas.aforos = { ok: true, data: [
    { id: 1, fecha: h(3600), estacion_nombre: 'Pozo 1', caudal_ls: 22.456, nivel_m: 0.4549 },
    { id: 2, fecha: h(7200), estacion_nombre: 'Pozo 1', caudal_ls: 22, nivel_m: 0.5 },
    { id: 3, fecha: h(9000), estacion_nombre: 'Pozo 1', caudal_ls: 22.45, nivel_m: null }] };
  const me = await nav.boton('me:1', T); const af = await nav.boton('af:1:0', T);
  for (const t of ['Nivel freático: 15,234 m', 'Nivel freático: 15,2 m', 'Nivel freático: 15,23456 m', 'Nivel freático: 16 m']) assert.ok(me.texto.includes(t), t);
  assert.doesNotMatch(me.texto, /15,20|16,00/);
  for (const t of ['Caudal 22,456 L/s · nivel 0,4549 m', 'Caudal 22 L/s · nivel 0,5 m', 'Caudal 22,45 L/s']) assert.ok(af.texto.includes(t), t);
  assert.doesNotMatch(af.texto, /22,50|22,5 L/);
});

// ================================================================================================ B: la confirmación vale solo para la misma cuenta y el mismo vínculo
const yoCon = (o: { uid?: number; vinculo?: string | null; rol?: string; sinProyecto?: boolean } = {}) => ({
  ok: true as const,
  data: { usuario: { id: o.uid ?? 5, nombre: 'Ana' }, vinculo: o.vinculo === undefined ? '10' : o.vinculo, proyectos: o.sinProyecto ? [] : [{ id: 1, nombre: 'Pozos Norte', rol: o.rol ?? 'operador', timezone: 'America/Santiago', modo: 'casub' }] },
});
const cambios: Array<[string, () => unknown, RegExp]> = [
  ['se desvinculó (403)', () => ({ ok: false, status: 403, mensaje: 'este Telegram no está vinculado a una cuenta' }), /todavía no está vinculado/],
  ['se volvió a vincular (otro vínculo, misma cuenta)', () => yoCon({ vinculo: '11' }), /cuenta vinculada .* cambió/],
  ['el Telegram quedó vinculado a OTRA cuenta', () => yoCon({ uid: 6, vinculo: '12' }), /cuenta vinculada .* cambió/],
  ['otra cuenta con el mismo id de vínculo', () => yoCon({ uid: 6 }), /cuenta vinculada .* cambió/],
  ['el vínculo desapareció de la respuesta', () => yoCon({ vinculo: null }), /cuenta vinculada .* cambió/],
  ['su rol pasó a solo lectura', () => yoCon({ rol: 'lector' }), /ya no tiene permiso/],
  ['lo sacaron del proyecto', () => yoCon({ sinProyecto: true }), /ya no tiene permiso/],
  ['no se pudo verificar la cuenta (500)', () => ({ ok: false, status: 500, mensaje: 'error' }), /No pude verificar tu cuenta/],
];
for (const [que, nueva, texto] of cambios) {
  test(`B: confirmar después de que ${que}: no se ejecuta nada y la confirmación no sirve más`, async () => {
    const { nav, api } = armar();
    const pide = await nav.boton('ak:1:1', T);
    Object.assign(api.respuestas, { yo: nueva() });
    const v = await nav.boton(idDe(pide), T);
    assert.match(v.texto, texto); assert.equal(escritas(api).length, 0, 'no se llamó a la API de escritura');
    Object.assign(api.respuestas, { yo: yoCon() });   // aunque todo vuelva a la normalidad, esa confirmación ya está descartada
    assert.match((await nav.boton(idDe(pide), T)).texto, /ya no está disponible/); assert.equal(escritas(api).length, 0);
  });
}

test('B: un diálogo empezado con un vínculo y confirmado con otro se invalida (comentario de resolver)', async () => {
  const { nav, api } = armar();
  await nav.boton('as:1:2', T);
  const conf = await responder(msg('Comentario de prueba'), api, nav);
  Object.assign(api.respuestas, { yo: yoCon({ vinculo: '99' }) });
  assert.match((await nav.boton(idDe(conf), T)).texto, /cuenta vinculada .* cambió/);
  assert.equal(escritas(api).length, 0);
});

test('B: la confirmación consulta la cuenta de verdad al confirmar (no usa la caché de 60 s) y, si todo coincide, se ejecuta', async () => {
  const { nav, api } = armar();
  const pide = await nav.boton('ak:1:1', T);
  const antes = api.llamadas.filter((l) => l.metodo === 'yo').length;
  assert.match((await nav.boton(idDe(pide), T)).texto, /✅/);
  assert.equal(api.llamadas.filter((l) => l.metodo === 'yo').length, antes + 1, 'una consulta fresca de la cuenta');
  assert.equal(escritas(api).length, 1);
});

test('B: si la caché ve otra cuenta o un vínculo nuevo, descarta lo que estuviera a medias sin esperar a confirmar', async () => {
  const { nav, api } = armar();
  await nav.boton('as:1:2', T);                                   // diálogo abierto
  reloj += 61_000;                                                // vence la caché de la cuenta
  Object.assign(api.respuestas, { yo: yoCon({ vinculo: '11' }) });
  // Un texto del usuario NO consulta la cuenta; la primera consulta que lo haga (aquí /buscar, que no navega) detecta el cambio y descarta el diálogo.
  assert.ok(await nav.comando('buscar', 'pozo', T));
  assert.equal(nav.cancelarTodo(T), false, 'ya no queda nada a medias');
  assert.match((await responder(msg('un comentario cualquiera'), api, nav)).texto, /solo entiendo comandos/, 'el texto ya no entra a un diálogo viejo');
});

// ================================================================================================ concurrencia
test('concurrencia: tres confirmaciones simultáneas del mismo botón (con la API lenta) ejecutan UNA sola vez', async () => {
  const { nav, api } = armar();
  const original = api.reconocer.bind(api);
  api.reconocer = async (...x) => { await new Promise((r) => setTimeout(r, 30)); return original(...x); };
  const pide = await nav.boton('ak:1:1', T); const cf = idDe(pide);
  const r = await Promise.all([nav.boton(cf, T), nav.boton(cf, T), nav.boton(cf, T)]);
  assert.equal(escritas(api).length, 1, 'una sola llamada de escritura');
  assert.equal(r.filter((v) => /✅/.test(v.texto)).length, 1);
  assert.equal(r.filter((v) => /ya no está disponible/.test(v.texto)).length, 2);
});

test('concurrencia: dos personas confirman a la vez sus propias acciones: cada una una vez, sin mezclarse', async () => {
  const { nav, api } = armar();
  const p1 = await nav.boton('ak:1:1', T); const p2 = await nav.boton('ak:1:1', OTRO);
  await Promise.all([nav.boton(idDe(p1), T), nav.boton(idDe(p2), OTRO)]);
  assert.deepEqual(escritas(api).map((l) => l.args[0]).sort(), [T, OTRO].sort());
});

// ================================================================================================ respuestas ambiguas, en cada acción
const FLUJOS: Array<[string, string, (nav: Navegador, api: ApiFalsa) => Promise<string>]> = [
  ['reconocer', 'reconocer', async (nav) => idDe(await nav.boton('ak:1:1', T))],
  ['resolver', 'resolver', async (nav, api) => { await nav.boton('as:1:2', T); return idDe(await responder(msg('Cambio de sensor'), api, nav)); }],
  ['bitácora', 'crearBitacora', async (nav, api) => { await nav.boton('rb:1:1:m', T); await responder(msg('Revisión'), api, nav); return idDe(await responder(msg('-'), api, nav)); }],
  ['medición', 'crearMedicion', async (nav, api) => { await nav.boton('rm:1:1', T); return idDe(await responder(msg('15,2'), api, nav)); }],
  ['aforo', 'crearAforo', async (nav, api) => { await nav.boton('ra:1:1', T); await responder(msg('22,5'), api, nav); return idDe(await responder(msg('-'), api, nav)); }],
];
for (const [nombre, metodo, flujo] of FLUJOS) {
  for (const falla of [{ status: 0, mensaje: 'sin conexión con la plataforma: timeout' }, { status: 500, mensaje: 'error', referencia: 'REF123' }, { status: 502, mensaje: 'bad gateway' }, { status: 504, mensaje: 'timeout' }]) {
    test(`ambigua: ${nombre} con respuesta ${falla.status || 'sin conexión'}: un solo intento, avisa, no reintenta y el botón ya no sirve`, async () => {
      const { nav, api } = armar();
      const cf = await flujo(nav, api);
      Object.assign(api.respuestas, { [metodo]: { ok: false, ...falla } });
      const v = await nav.boton(cf, T);
      assert.match(v.texto, /No pude confirmar si la acción se realizó/); assert.match(v.texto, /Revisa en la plataforma antes de repetirla/);
      assert.equal(escritas(api).filter((l) => l.metodo === metodo).length, 1, 'se intentó una sola vez');
      assert.match((await nav.boton(cf, T)).texto, /ya no está disponible/, 'volver a pulsar no reintenta');
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(escritas(api).length, 1, 'ninguna otra escritura (ni duplicada ni de otra acción)');
    });
  }
}

test('ambigua: un fetch que no responde (timeout real del cliente) cuenta como «no se sabe» y no se reintenta', async () => {
  let llamadas = 0;
  const c = new ClienteApi({
    url: 'http://api/api/v1', token: 't'.repeat(30), timeoutMs: 30,
    fetchFn: ((_u: unknown, init?: RequestInit) => { llamadas++; return new Promise((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('abortado')))); }) as typeof fetch,
  });
  const r = await c.reconocer(T, 1, 1);
  assert.ok(!r.ok && r.status === 0); assert.equal(llamadas, 1, 'el cliente no reintenta solo');
});

// ================================================================================================ el cuerpo que arma el cliente
test('cliente: método, ruta, cabeceras y cuerpo de cada acción; la bitácora SIEMPRE viaja pública y nada trae campos de más', async () => {
  const vistos: Array<{ url: string; metodo: string; cab: Record<string, string>; cuerpo: unknown }> = [];
  const token = 'tok-'.repeat(8);
  const c = new ClienteApi({
    url: 'http://api/api/v1/', token,
    fetchFn: (async (u: string, init: RequestInit) => {
      vistos.push({ url: u, metodo: String(init.method), cab: init.headers as Record<string, string>, cuerpo: init.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify({ id: 1 }), { status: 201, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch,
  });
  const f = '2026-11-26T18:00:00.000Z';
  for (const tipo of ['mantencion', 'calibracion', 'incidencia', 'soporte'] as const) await c.crearBitacora(T, 1, { estacion_id: 3, tipo, titulo: 'Título' });
  await c.crearBitacora(T, 1, { estacion_id: 3, tipo: 'soporte', titulo: 'Con detalle', descripcion: 'Texto' });
  await c.crearMedicion(T, 1, { activo_id: 7, variable: 'nivel_freatico', fecha: f, valor: 15.2 });
  await c.crearAforo(T, 1, { estacion_id: 3, fecha: f, caudal_ls: 22.5 });
  await c.crearAforo(T, 1, { estacion_id: 3, fecha: f, caudal_ls: 22.5, nivel_m: 0.45 });
  await c.reconocer(T, 1, 9); await c.resolver(T, 1, 9, 'Listo');

  const bit = vistos.slice(0, 5);
  for (const v of bit) { assert.equal(v.url, 'http://api/api/v1/proyectos/1/bitacora'); assert.equal((v.cuerpo as { visibilidad: string }).visibilidad, 'publica'); }
  assert.deepEqual(bit[0].cuerpo, { estacion_id: 3, tipo: 'mantencion', titulo: 'Título', visibilidad: 'publica' }, 'sin descripción no se envía la clave');
  assert.deepEqual(bit[4].cuerpo, { estacion_id: 3, tipo: 'soporte', titulo: 'Con detalle', descripcion: 'Texto', visibilidad: 'publica' });
  assert.deepEqual(vistos[5].cuerpo, { activo_id: 7, variable: 'nivel_freatico', fecha: f, valor: 15.2 });
  assert.deepEqual(vistos[6].cuerpo, { estacion_id: 3, fecha: f, caudal_ls: 22.5 });
  assert.deepEqual(vistos[7].cuerpo, { estacion_id: 3, fecha: f, caudal_ls: 22.5, nivel_m: 0.45 });
  assert.equal(vistos[8].url, 'http://api/api/v1/proyectos/1/alarmas/eventos/9/reconocer'); assert.deepEqual(vistos[8].cuerpo, {});
  assert.equal(vistos[9].url, 'http://api/api/v1/proyectos/1/alarmas/eventos/9/resolver'); assert.deepEqual(vistos[9].cuerpo, { comentario: 'Listo' });
  assert.equal(vistos.length, 10);
  for (const v of vistos) { assert.equal(v.metodo, 'POST'); assert.equal(v.cab['x-mh-actor'], `telegram:${T}`); assert.equal(v.cab['x-mh-service-token'], token); }
  await assert.rejects(async () => c.crearBitacora(T, 1, { estacion_id: 0, tipo: 'soporte', titulo: 'x' }), /inválido/, 'un id que no es entero positivo no llega a la red');
});
