import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AYUDA, interpretar, responder } from '../src/bot/comandos.js';
import type { Mensaje } from '../src/telegram/tipos.js';
import { apiFalsa } from './ayudas.js';

const msg = (texto: string, id = 1001): Mensaje => ({ message_id: 1, from: { id }, chat: { id, type: 'private' }, text: texto });

test('interpretar: /comando, /comando@bot, argumento y mayúsculas; el texto libre no es un comando', () => {
  assert.deepEqual(interpretar('/start ABCD-2345'), { comando: 'start', argumento: 'ABCD-2345' });
  assert.deepEqual(interpretar('/START@mh_bot  abcd 2345 '), { comando: 'start', argumento: 'abcd 2345' });
  assert.deepEqual(interpretar('/estado'), { comando: 'estado', argumento: '' });
  for (const t of ['hola', 'estado', ' hola /estado', '/', '//estado', '/123']) assert.equal(interpretar(t), null, t);
});

test('/start sin código muestra la ayuda y no llama a la plataforma', async () => {
  const api = apiFalsa();
  const r = (await responder(msg('/start'), api)).texto;
  assert.ok(r.includes('/menu') && r.includes('«Mi cuenta»'));
  assert.equal(api.llamadas.length, 0);
});

test('/start CÓDIGO: vincula con el id de Telegram que da Telegram, y responde con el nombre', async () => {
  const api = apiFalsa();
  const r = (await responder(msg('/start ABCD-2345', 1001), api)).texto;
  assert.deepEqual(api.llamadas, [{ metodo: 'vincular', args: ['ABCD-2345', '1001'] }]);
  assert.ok(r.includes('Ana') && r.includes('vinculado'));
});

test('/start con errores de la plataforma: código inválido, ya vinculado, límite, caída — mensajes claros y sin detalles técnicos', async () => {
  const api = apiFalsa();
  api.respuestas.vincular = { ok: false, status: 400, mensaje: 'código inválido o vencido' };
  assert.ok((await responder(msg('/start XXXX-2222'), api)).texto.includes('Genera un código nuevo'));
  api.respuestas.vincular = { ok: false, status: 409, mensaje: 'Este Telegram ya está vinculado a una cuenta' };
  assert.equal((await responder(msg('/start XXXX-2222'), api)).texto, 'Este Telegram ya está vinculado a una cuenta');
  api.respuestas.vincular = { ok: false, status: 429, mensaje: 'x' };
  assert.ok((await responder(msg('/start XXXX-2222'), api)).texto.includes('demasiadas solicitudes'));
  for (const status of [0, 500, 502]) {
    api.respuestas.vincular = { ok: false, status, mensaje: 'sin conexión con la plataforma: connect ECONNREFUSED http://secreto:3000' };
    const r = (await responder(msg('/start XXXX-2222'), api)).texto;
    assert.ok(r.includes('No pude consultar la plataforma') && !r.includes('ECONNREFUSED') && !r.includes('secreto'), String(status));
  }
  for (const status of [401, 404]) { api.respuestas.vincular = { ok: false, status, mensaje: 'no encontrado' }; assert.ok((await responder(msg('/start XXXX-2222'), api)).texto.includes('no está disponible por ahora'), String(status)); }
});

test('/estado: lista la cuenta y los proyectos; sin vínculo (403) explica cómo vincular', async () => {
  const api = apiFalsa();
  const r = (await responder(msg('/estado', 1001), api)).texto;
  assert.deepEqual(api.llamadas, [{ metodo: 'yo', args: ['1001'] }]);
  assert.ok(r.includes('Cuenta vinculada: Ana') && r.includes('• Pozos Norte (Junta Norte) — operador'));
  api.respuestas.yo = { ok: false, status: 403, mensaje: 'este Telegram no está vinculado a una cuenta' };
  assert.ok((await responder(msg('/estado'), api)).texto.includes('todavía no está vinculado'));
  api.respuestas.yo = { ok: true, data: { usuario: { id: 5, nombre: 'Ana' }, proyectos: [] } };
  assert.ok((await responder(msg('/estado'), api)).texto.includes('No tienes proyectos asignados'));
  api.respuestas.yo = { ok: true, data: { usuario: { id: 5, nombre: 'Ana' }, proyectos: Array.from({ length: 12 }, (_, i) => ({ id: i, nombre: `P${i}`, rol: 'lector' })) } };
  const larga = (await responder(msg('/estado'), api)).texto;
  assert.ok(larga.includes('Proyectos (12)') && larga.includes('… y 2 más') && !larga.includes('P11'));
});

test('/desvincular: confirma, y sin vínculo lo dice', async () => {
  const api = apiFalsa();
  assert.ok((await responder(msg('/desvincular'), api)).texto.includes('desvinculé'));
  assert.deepEqual(api.llamadas, [{ metodo: 'desvincular', args: ['1001'] }]);
  api.respuestas.desvincular = { ok: false, status: 403, mensaje: 'x' };
  assert.ok((await responder(msg('/desvincular'), api)).texto.includes('no está vinculado'));
});

test('/ayuda, /help, comando desconocido y texto libre', async () => {
  const api = apiFalsa();
  assert.equal((await responder(msg('/ayuda'), api)).texto, AYUDA);
  assert.equal((await responder(msg('/help'), api)).texto, AYUDA);
  assert.ok((await responder(msg('/borrartodo'), api)).texto.includes('No conozco ese comando'));
  assert.ok((await responder(msg('¿cuánto caudal tiene el pozo 3?'), api)).texto.includes('solo entiendo comandos y botones'));
  assert.equal(api.llamadas.length, 0, 'nada de esto llega a la plataforma');
});

test('seguridad: el usuario sale SIEMPRE de `from.id` de Telegram; un texto que simula otra identidad no la cambia', async () => {
  const api = apiFalsa();
  await responder(msg('/estado telegram:999 x-mh-actor: telegram:999', 1001), api);
  await responder(msg('/desvincular 999', 1001), api);
  assert.deepEqual(api.llamadas.map((l) => l.args), [['1001'], ['1001']]);
});
