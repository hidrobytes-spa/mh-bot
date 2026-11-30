import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ServicioBot } from '../src/bot/servicio.js';
import { metricas } from '../src/lib/metricas.js';
import { TelegramSimulado } from '../src/telegram/simulado.js';
import { ErrorTelegram } from '../src/telegram/tipos.js';
import { apiFalsa, esperar, type ApiFalsa } from './ayudas.js';

beforeEach(() => metricas.reiniciar());

function armar(o: { limite?: number; api?: ApiFalsa; tg?: TelegramSimulado; dormidas?: number[] } = {}) {
  const tg = o.tg ?? new TelegramSimulado(); const api = o.api ?? apiFalsa(); const dormidas = o.dormidas ?? [];
  const s = new ServicioBot({ telegram: tg, api, pollTimeoutS: 1, limitePorMin: o.limite ?? 30, esperaErrorMaxS: 8, dormir: async (ms) => { dormidas.push(ms); await new Promise((r) => setTimeout(r, 1)); } });
  return { tg, api, s, dormidas };
}

test('responde a un mensaje y confirma el offset en la llamada siguiente', async () => {
  const { tg, s } = armar();
  await s.iniciar();
  const id = tg.usuarioEscribe({ id: 1001, texto: '/ayuda' });
  await esperar(() => tg.enviados.length === 1);
  assert.equal(tg.enviados[0].chatId, 1001); assert.ok(tg.enviados[0].texto.includes('/estado'));
  await esperar(() => tg.confirmaciones.includes(id + 1));
  await s.detener();
});

test('cada update_id se procesa una sola vez (Telegram puede reentregar)', async () => {
  const { tg, s } = armar();
  await s.iniciar();
  tg.usuarioEscribe({ id: 1001, texto: '/ayuda', updateId: 50 });
  await esperar(() => tg.enviados.length === 1);
  tg.reentregar({ update_id: 50, message: { message_id: 50, from: { id: 1001 }, chat: { id: 1001, type: 'private' }, text: '/ayuda' } });
  tg.usuarioEscribe({ id: 1001, texto: '/ayuda', updateId: 51 });
  await esperar(() => tg.enviados.length === 2);
  assert.equal(tg.enviados.length, 2, 'la reentrega del 50 no generó otra respuesta');
  assert.equal(metricas.get('duplicados'), 1);
  await s.detener();
});

test('solo chats privados de personas con texto: se ignoran grupos, canales, bots, chat distinto del usuario y mensajes sin texto', async () => {
  const { tg, api, s } = armar();
  await s.iniciar();
  tg.usuarioEscribe({ id: 1001, texto: '/estado', tipoChat: 'group', chatId: -100123 });
  tg.usuarioEscribe({ id: 1001, texto: '/estado', tipoChat: 'supergroup', chatId: -100456 });
  tg.usuarioEscribe({ id: 1001, texto: '/estado', tipoChat: 'channel', chatId: -100789 });
  tg.usuarioEscribe({ id: 1001, texto: '/estado', chatId: 2222 });          // «privado» pero el chat no es el del usuario
  tg.usuarioEscribe({ id: 1001, texto: '/estado', esBot: true });
  tg.usuarioEscribe({ id: 1001 });                                          // sin texto (foto, sticker…)
  tg.usuarioEscribe({ id: 1001, texto: '   ' });
  tg.usuarioEscribe({ id: 1002, texto: '/ayuda' });                         // el único válido, al final
  await esperar(() => tg.enviados.length === 1);
  assert.equal(tg.enviados[0].chatId, 1002); assert.equal(api.llamadas.length, 0, 'ni siquiera llegó a la plataforma');
  assert.equal(metricas.get('ignorados_no_privado'), 4); assert.equal(metricas.get('ignorados_bot'), 1); assert.equal(metricas.get('ignorados_sin_texto'), 2);
  await s.detener();
});

test('límite por usuario: pasado el tope se ignora y se avisa UNA sola vez; otro usuario no se ve afectado', async () => {
  const { tg, s } = armar({ limite: 3 });
  await s.iniciar();
  for (let i = 0; i < 6; i++) tg.usuarioEscribe({ id: 1001, texto: '/ayuda' });
  tg.usuarioEscribe({ id: 1002, texto: '/ayuda' });
  await esperar(() => tg.enviados.length === 5);
  assert.equal(tg.enviados.filter((e) => e.chatId === 1001 && e.texto.includes('muy rápido')).length, 1, 'un solo aviso');
  assert.equal(tg.enviados.filter((e) => e.chatId === 1001).length, 4, '3 respuestas + 1 aviso');
  assert.equal(tg.enviados.filter((e) => e.chatId === 1002).length, 1);
  assert.equal(metricas.get('limite_excedido'), 3);
  await s.detener();
});

test('un error al procesar un mensaje no detiene el bucle ni deja el mensaje reintentándose', async () => {
  const api = apiFalsa(); const { tg, s } = armar({ api });
  tg.fallosEnvio = 1;                                 // el primer envío falla
  await s.iniciar();
  const a = tg.usuarioEscribe({ id: 1001, texto: '/ayuda' });
  const b = tg.usuarioEscribe({ id: 1001, texto: '/ayuda' });
  await esperar(() => tg.enviados.length === 1);
  assert.equal(metricas.get('errores_proceso'), 1);
  await esperar(() => tg.confirmaciones.includes(b + 1));
  assert.ok(a < b); assert.equal(tg.enviados.length, 1, 'el mensaje fallido no se reintenta');
  await s.detener();
});

test('error de red al pedir actualizaciones: espera creciente, pasa a «degradado» tras 3 fallos y se recupera', async () => {
  const { tg, s, dormidas } = armar();
  tg.fallosPendientes = 4;
  await s.iniciar();
  await esperar(() => dormidas.length >= 4);
  assert.deepEqual(dormidas.slice(0, 4), [1000, 2000, 4000, 8000], 'duplica hasta el tope (8 s)');
  tg.usuarioEscribe({ id: 1001, texto: '/ayuda' });
  await esperar(() => tg.enviados.length === 1);
  assert.equal(s.estado().estado, 'activo'); assert.equal(s.estado().fallos_seguidos, 0);
  await s.detener();
});

test('estado «degradado» con 3 fallos seguidos', async () => {
  const tg = new TelegramSimulado(); tg.fallosPendientes = 1000;
  const { s } = armar({ tg });
  await s.iniciar();
  await esperar(() => s.estado().estado === 'degradado');
  await s.detener();
  assert.equal(s.estado().estado, 'detenido');
});

test('429 de Telegram: respeta retry_after', async () => {
  const dormidas: number[] = []; const tg = new TelegramSimulado();
  const original = tg.obtenerActualizaciones.bind(tg); let primera = true;
  tg.obtenerActualizaciones = async (...a) => { if (primera) { primera = false; throw new ErrorTelegram('limite', 429, 7); } return original(...a); };
  const { s } = armar({ tg, dormidas });
  await s.iniciar(); await esperar(() => dormidas.length === 1);
  assert.equal(dormidas[0], 7000);
  await s.detener();
});

test('apagado ordenado: termina el mensaje en curso, NO toma el siguiente y confirma lo procesado; al reiniciar no se reprocesa', async () => {
  const api = apiFalsa(); const tg = new TelegramSimulado();
  let liberar!: () => void; const puerta = new Promise<void>((r) => { liberar = r; });
  let entro!: () => void; const enCurso = new Promise<void>((r) => { entro = r; });
  api.antesDeYo = async () => { entro(); await puerta; };
  const { s } = armar({ api, tg });
  await s.iniciar();
  const a = tg.usuarioEscribe({ id: 1001, texto: '/estado' });
  const b = tg.usuarioEscribe({ id: 1001, texto: '/ayuda' });
  await enCurso;                                  // el primero está en proceso, bloqueado en la plataforma
  const parada = s.detener();
  liberar(); await parada;
  assert.equal(tg.enviados.length, 1, 'el mensaje en curso se respondió');
  assert.equal(tg.confirmaciones.at(-1), a + 1, 'se confirmó solo hasta el procesado');
  assert.equal(tg.pendientes, 1, 'el siguiente queda sin confirmar para Telegram');
  // reinicio: el servicio nuevo recibe solo lo que no se había procesado
  const { s: s2 } = armar({ tg });
  await s2.iniciar();
  await esperar(() => tg.enviados.length === 2);
  assert.ok(tg.enviados[1].texto.includes('Comandos'));
  assert.equal(api.llamadas.filter((l) => l.metodo === 'yo').length, 1, '/estado no se procesó dos veces');
  assert.ok(b > a);
  await s2.detener();
});

test('detener es idempotente y seguro antes de iniciar', async () => {
  const { s } = armar();
  await s.detener(); await s.detener();
  assert.equal(s.estado().estado, 'detenido');
});

test('iniciar valida el token con getMe; si falla sigue y lo reintenta en el bucle', async () => {
  const tg = new TelegramSimulado(); tg.quienSoy = async () => { throw new ErrorTelegram('401', 401); };
  const { s } = armar({ tg });
  await s.iniciar();
  tg.usuarioEscribe({ id: 1001, texto: '/ayuda' });
  await esperar(() => tg.enviados.length === 1);
  assert.equal(s.estado().bot, null);
  await s.detener();
});

// ------------------------------------------------------------------------------------------------ botones (fase 4)
import { Navegador } from '../src/bot/navegacion.js';
import { AHORA } from './ayudas.js';

function armarConBotones(o: { limite?: number } = {}) {
  const tg = new TelegramSimulado(); const api = apiFalsa();
  const s = new ServicioBot({ telegram: tg, api, navegador: new Navegador({ api, ahora: () => AHORA }), pollTimeoutS: 1, limitePorMin: o.limite ?? 30, esperaErrorMaxS: 8, dormir: async () => new Promise((r) => setTimeout(r, 1)) });
  return { tg, api, s };
}

test('/menu envía el menú con botones y al pulsar uno el MISMO mensaje se edita (no se llena el chat); el callback se responde', async () => {
  const { tg, s } = armarConBotones();
  await s.iniciar();
  tg.usuarioEscribe({ id: 1001, texto: '/menu' });
  await esperar(() => tg.enviados.length === 1);
  const menu = tg.enviados[0];
  assert.ok(menu.texto.includes('Pozos Norte') && menu.teclado!.flat().some((b) => b.datos === 'pa:1'));
  tg.usuarioPulsa({ id: 1001, datos: 'pa:1', mensajeId: menu.mensajeId });
  await esperar(() => tg.editados.length === 1);
  assert.equal(tg.enviados.length, 1, 'no se envió un mensaje nuevo');
  assert.deepEqual([tg.editados[0].chatId, tg.editados[0].mensajeId], [1001, menu.mensajeId]);
  assert.ok(tg.editados[0].texto.includes('📊 Estado general') && tg.editados[0].teclado!.flat().some((b) => b.datos === 'el:1:t:0'));
  assert.equal(tg.callbacksRespondidos.length, 1);
  await s.detener();
});

test('un botón de un grupo, de un bot, sin mensaje o de otro chat se ignora (el callback igual se responde, sin consultar nada)', async () => {
  const { tg, api, s } = armarConBotones();
  await s.iniciar();
  tg.usuarioPulsa({ id: 1001, datos: 'pa:1', mensajeId: 1, tipoChat: 'group', chatId: -100 });
  tg.usuarioPulsa({ id: 1001, datos: 'pa:1', mensajeId: 1, esBot: true });
  tg.usuarioPulsa({ id: 1001, datos: 'pa:1' });                          // sin mensaje (mensaje inline o muy viejo)
  tg.usuarioPulsa({ id: 1001, datos: 'pa:1', mensajeId: 1, chatId: 2222 });
  const ultimo = tg.usuarioPulsa({ id: 1001, datos: 'pa:1', mensajeId: 1 });   // el válido, al final
  await esperar(() => tg.editados.length === 1);
  assert.equal(tg.callbacksRespondidos.length, 5); assert.equal(metricas.get('ignorados_no_privado'), 4);
  assert.equal(api.llamadas.filter((l) => l.metodo === 'panel').length, 1, 'solo el válido consultó');
  assert.ok(ultimo > 0);
  await s.detener();
});

test('botones y mensajes comparten el límite de uso por usuario; se avisa en el propio botón', async () => {
  const { tg, s } = armarConBotones({ limite: 3 });
  await s.iniciar();
  for (let i = 0; i < 5; i++) tg.usuarioPulsa({ id: 1001, datos: 'pa:1', mensajeId: 1 });
  await esperar(() => tg.callbacksRespondidos.length === 5);
  assert.equal(tg.editados.length, 3); assert.equal(metricas.get('limite_excedido'), 2);
  assert.equal(tg.callbacksRespondidos.filter((c) => c.texto?.includes('muy rápido')).length, 2);
  await s.detener();
});

test('editar falla: «message is not modified» no hace nada más; cualquier otro fallo envía un mensaje nuevo', async () => {
  const { tg, s } = armarConBotones();
  await s.iniciar();
  tg.editarMensaje = async () => { throw new ErrorTelegram('Telegram respondió 400: Bad Request: message is not modified', 400); };
  tg.usuarioPulsa({ id: 1001, datos: 'pa:1', mensajeId: 1 });
  await esperar(() => tg.callbacksRespondidos.length === 1); await new Promise((r) => setTimeout(r, 50));
  assert.equal(tg.enviados.length, 0);
  tg.editarMensaje = async () => { throw new ErrorTelegram('Telegram respondió 400: message to edit not found', 400); };
  tg.usuarioPulsa({ id: 1001, datos: 'pa:1', mensajeId: 1 });
  await esperar(() => tg.enviados.length === 1);
  assert.ok(tg.enviados[0].texto.includes('Estado general'));
  await s.detener();
});

test('botón inválido: responde «esa opción ya no está disponible» y el bucle sigue; un botón duplicado se procesa una vez', async () => {
  const { tg, api, s } = armarConBotones();
  await s.iniciar();
  tg.usuarioPulsa({ id: 1001, datos: 'basura:1', mensajeId: 1 });
  await esperar(() => tg.editados.length === 1);
  assert.ok(tg.editados[0].texto.includes('ya no está disponible'));
  tg.usuarioPulsa({ id: 1001, datos: 'pa:1', mensajeId: 1, updateId: 70 });
  await esperar(() => tg.editados.length === 2);
  tg.reentregar({ update_id: 70, callback_query: { id: 'cb70', from: { id: 1001 }, message: { message_id: 1, chat: { id: 1001, type: 'private' } }, data: 'pa:1' } });
  tg.usuarioPulsa({ id: 1001, datos: 'mo:1', mensajeId: 1, updateId: 71 });
  await esperar(() => tg.editados.length === 3);
  assert.equal(api.llamadas.filter((l) => l.metodo === 'panel').length, 1); assert.equal(metricas.get('duplicados'), 1);
  await s.detener();
});

test('un fallo inesperado al armar la respuesta de un botón no detiene el bucle', async () => {
  const { tg, api, s } = armarConBotones();
  await s.iniciar();
  api.panel = async () => { throw new Error('explotó'); };
  tg.usuarioPulsa({ id: 1001, datos: 'pa:1', mensajeId: 1 });
  await esperar(() => metricas.get('errores_proceso') === 1);
  tg.usuarioEscribe({ id: 1001, texto: '/ayuda' });
  await esperar(() => tg.enviados.length === 1);
  assert.equal(tg.callbacksRespondidos.length, 1, 'el botón dejó de «cargar» igual');
  await s.detener();
});
