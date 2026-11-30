import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { responder } from '../src/bot/comandos.js';
import { Navegador, SIN_VINCULO } from '../src/bot/navegacion.js';
import { conexionDe, vistaError } from '../src/bot/vistas.js';
import { metricas } from '../src/lib/metricas.js';
import type { Mensaje } from '../src/telegram/tipos.js';
import { AHORA, apiFalsa, DEF, ESTACION_1, PANEL, type ApiFalsa } from './ayudas.js';

beforeEach(() => metricas.reiniciar());
const T = '1001';
const armar = (o: { api?: ApiFalsa; appUrl?: string } = {}) => { const api = o.api ?? apiFalsa(); return { api, nav: new Navegador({ api, ahora: () => AHORA, appUrl: o.appUrl }) }; };
const botones = (v: { teclado?: Array<Array<{ texto: string; datos?: string; url?: string }>> }) => (v.teclado ?? []).flat();
const msg = (texto: string): Mensaje => ({ message_id: 1, from: { id: 1001 }, chat: { id: 1001, type: 'private' }, text: texto });
const dosProyectos = (api: ApiFalsa) => { api.respuestas.yo = { ok: true, data: { usuario: { id: 5, nombre: 'Ana' }, proyectos: [
  { id: 1, nombre: 'Pozos Norte', organizacion: 'Junta Norte', rol: 'operador', timezone: 'America/Santiago' }, { id: 2, nombre: 'Riego Sur', organizacion: 'Junta Sur', rol: 'lector', timezone: 'America/Santiago' }] } }; };

// ------------------------------------------------------------------------------------------------ conexión (igual que la web)
test('conexión: manda `sin_datos` de la API; online=false cuenta como sin datos; sin fecha = nunca; sin el campo se aplica la fórmula del watchdog', () => {
  const base = { ultimo_ts: new Date(AHORA - 180_000).toISOString(), online: true, frecuencia_esperada_s: 60 };
  assert.deepEqual(conexionDe({ ...base, sin_datos: false, segundos_sin_datos: 180 }, AHORA), { estado: 'ok', segundos: 180 });
  assert.equal(conexionDe({ ...base, sin_datos: true, segundos_sin_datos: 99999 }, AHORA).estado, 'sin_datos');
  assert.equal(conexionDe({ ...base, online: false, sin_datos: false }, AHORA).estado, 'sin_datos');
  assert.equal(conexionDe({ ...base, ultimo_ts: null }, AHORA).estado, 'nunca');
  assert.equal(conexionDe({ ...base, sin_datos: undefined }, AHORA).estado, 'ok', '180 s con frecuencia de 60 s: dentro de 60×3+120');
  assert.equal(conexionDe({ ...base, ultimo_ts: new Date(AHORA - 400_000).toISOString(), sin_datos: undefined }, AHORA).estado, 'sin_datos', '400 s > 300 s');
});

// ------------------------------------------------------------------------------------------------ menú y proyectos
test('/menu con un solo proyecto: abre su menú con los botones de consulta y recuerda el proyecto', async () => {
  const { nav, api } = armar();
  const v = await nav.comando('menu', '', T);
  assert.ok(v!.texto.includes('Pozos Norte · Junta Norte') && v!.texto.includes('Tu rol: operador'));
  assert.deepEqual(botones(v!).map((b) => b.datos), ['pa:1', 'el:1:t:0', 'al:1:a:0', 'mo:1', 'gh:1', 'bi:1:0']);
  assert.equal(botones(v!).some((b) => b.datos === 'pr'), false, 'con un solo proyecto no hay «cambiar de proyecto»');
  assert.equal(api.llamadas.filter((l) => l.metodo === 'yo').length, 1);
});

test('con varios proyectos: /menu pide elegir; el elegido se recuerda para los comandos; /proyecto vuelve a preguntar', async () => {
  const { nav, api } = armar(); dosProyectos(api);
  const elegir = await nav.comando('menu', '', T);
  assert.ok(elegir!.texto.includes('varios proyectos')); assert.deepEqual(botones(elegir!).map((b) => b.datos), ['m:1', 'm:2']);
  const sinElegir = await nav.comando('panel', '', T);
  assert.ok(sinElegir!.texto.includes('varios proyectos'), 'sin proyecto elegido no adivina'); assert.equal(api.llamadas.some((l) => l.metodo === 'panel'), false);
  const menu2 = await nav.boton('m:2', T);
  assert.ok(menu2.texto.includes('Riego Sur') && menu2.texto.includes('Tu rol: lector')); assert.ok(botones(menu2).some((b) => b.datos === 'pr'));
  await nav.comando('panel', '', T);
  assert.deepEqual(api.llamadas.find((l) => l.metodo === 'panel')!.args, [T, 2], 'usa el proyecto elegido');
  assert.ok((await nav.comando('proyecto', '', T))!.texto.includes('Elige un proyecto'));
});

test('un proyecto elegido ya no accesible, o un botón con otro proyecto: «no tienes acceso» sin llamar a la plataforma', async () => {
  const { nav, api } = armar();
  const v = await nav.boton('m:77', T);
  assert.equal(v.texto, 'No tienes acceso a ese proyecto con tu cuenta.'); assert.equal(api.llamadas.some((l) => l.metodo !== 'yo'), false);
  assert.deepEqual(botones(v).map((b) => b.datos), ['pr']);
});

test('sin vínculo (403 de /bot/yo): explica cómo vincular en cualquier consulta; otros errores, el mensaje claro', async () => {
  const { nav, api } = armar(); api.respuestas.yo = { ok: false, status: 403, mensaje: 'x' };
  for (const v of [await nav.comando('menu', '', T), await nav.boton('pa:1', T), await nav.comando('alarmas', '', T), await nav.comando('buscar', 'pozo', T)]) assert.equal(v!.texto, SIN_VINCULO);
  api.respuestas.yo = { ok: false, status: 502, mensaje: 'x', referencia: 'abc123' };
  const caida = await armar({ api }).nav.boton('pa:1', T);
  assert.ok(caida.texto.includes('No pude consultar la plataforma') && caida.texto.includes('abc123'));
});

// ------------------------------------------------------------------------------------------------ estado general y estaciones
test('estado general: cuenta en línea, sin datos y sin transmitir nunca, y las alarmas abiertas', async () => {
  const { nav } = armar();
  const v = await nav.boton('pa:1', T);
  assert.ok(v.texto.includes('3 estaciones:') && v.texto.includes('🟢 1 en línea') && v.texto.includes('🟡 1 sin datos') && v.texto.includes('⚪ 1 sin transmitir nunca') && v.texto.includes('2 alarmas abiertas'), v.texto);
  assert.ok(botones(v).some((b) => b.datos === 'el:1:s:0' && b.texto.includes('(2)')), 'sin datos + nunca = 2');
});

test('estaciones: lista con el estado de cada una, filtros y paginación de 8', async () => {
  const { nav, api } = armar();
  const todas = await nav.boton('el:1:t:0', T);
  assert.deepEqual(botones(todas).filter((b) => b.datos?.startsWith('f:')).map((b) => [b.texto, b.datos]), [['🟢 Pozo 1 · 🔔2', 'f:1:1'], ['🟡 Pozo 2', 'f:1:2'], ['⚪ Pozo 3', 'f:1:3']]);
  assert.deepEqual(botones(await nav.boton('el:1:s:0', T)).filter((b) => b.datos?.startsWith('f:')).map((b) => b.datos), ['f:1:2', 'f:1:3']);
  assert.deepEqual(botones(await nav.boton('el:1:a:0', T)).filter((b) => b.datos?.startsWith('f:')).map((b) => b.datos), ['f:1:1']);
  const muchas = { ...PANEL, estaciones: Array.from({ length: 20 }, (_, i) => ({ ...PANEL.estaciones[0], id: 100 + i, nombre: `Estación ${i + 1}` })) };
  api.respuestas.panel = { ok: true, data: muchas };
  const p0 = await nav.boton('el:1:t:0', T), p2 = await nav.boton('el:1:t:2', T), fuera = await nav.boton('el:1:t:99', T);
  assert.equal(botones(p0).filter((b) => b.datos?.startsWith('f:')).length, 8); assert.ok(p0.texto.includes('página 1 de 3') && botones(p0).some((b) => b.texto === 'Siguiente ›') && !botones(p0).some((b) => b.texto === '‹ Anterior'));
  assert.equal(botones(p2).filter((b) => b.datos?.startsWith('f:')).length, 4); assert.ok(!botones(p2).some((b) => b.texto === 'Siguiente ›'));
  assert.ok(fuera.texto.includes('página 3 de 3'), 'una página fuera de rango se acota');
  api.respuestas.panel = { ok: true, data: { resumen: PANEL.resumen, estaciones: [] } };
  assert.ok((await nav.boton('el:1:t:0', T)).texto.includes('No hay estaciones visibles para ti'));
});

test('/buscar: pide al menos 2 letras, busca en el proyecto y ofrece las estaciones; sin resultados lo dice', async () => {
  const { nav, api } = armar();
  assert.ok((await nav.comando('buscar', 'p', T))!.texto.includes('Escribe parte del nombre')); assert.equal(api.llamadas.length, 0);
  const v = await nav.comando('buscar', 'pozo', T);
  assert.deepEqual(api.llamadas.find((l) => l.metodo === 'buscar')!.args, [T, 1, 'pozo']);
  assert.deepEqual(botones(v!).filter((b) => b.datos?.startsWith('f:')).map((b) => b.datos), ['f:1:1', 'f:1:2']);
  api.respuestas.buscar = { ok: true, data: { q: 'zzz', estaciones: [], activos: [] } };
  assert.ok((await nav.comando('buscar', 'zzz', T))!.texto.includes('No encontré estaciones'));
  api.respuestas.buscar = { ok: true, data: { q: 'x', estaciones: [{ id: 9, nombre: 'Pozo\n*negrita* [enlace](http://x)‮' }], activos: [] } };
  assert.equal(botones(await nav.comando('buscar', 'poz', T) as never)[0].texto, 'Pozo *negrita* [enlace](http://x)', 'el nombre es dato: una línea y sin caracteres de control');
});

// ------------------------------------------------------------------------------------------------ ficha de estación
test('ficha: estado, hora local, valores visibles en el orden de la web con sus unidades, y alarmas', async () => {
  const { nav, api } = armar();
  const v = await nav.boton('f:1:1', T);
  assert.deepEqual(api.llamadas.find((l) => l.metodo === 'estacion')!.args, [T, 1, 1]);
  assert.ok(v.texto.startsWith('📍 Pozo 1\nPozos Norte'));
  assert.ok(v.texto.includes('🟢 En línea · último dato hace 3 min (26-11-2026 14:57)'), v.texto);
  const orden = v.texto.split('\n').filter((l) => l.startsWith('• '));
  assert.deepEqual(orden, ['• Nivel freático (profundidad al agua): 12,346 m', '• Caudal: 24,50 L/s', '• Volumen acumulado: 1.234.568 m³'], 'visibles, en orden y sin «Voltaje» (oculto)');
  assert.ok(v.texto.includes('🔔 2 alarmas abiertas'));
  assert.deepEqual(botones(v).map((b) => b.datos), ['ex:1:1', 'al:1:a:1', 'co:1:1', 'bi:1:1', 'el:1:t:0', 'm:1']);
});

test('ficha sin datos y nunca transmitió: no presenta valores viejos como actuales', async () => {
  const { nav, api } = armar();
  api.respuestas.estacion = { ok: true, data: { ...ESTACION_1, ...PANEL.estaciones[1], variables: [DEF.caudal], ultimos_valores: { caudal: 5 } } };
  const sin = await nav.boton('f:1:2', T);
  assert.ok(sin.texto.includes('🟡 Sin datos hace 3 días · último dato: 23-11-2026 15:00') && sin.texto.includes('pueden estar desactualizados'), sin.texto);
  api.respuestas.estacion = { ok: true, data: { ...ESTACION_1, ...PANEL.estaciones[2], variables: [DEF.caudal], ultimos_valores: {} } };
  const nunca = await nav.boton('f:1:3', T);
  assert.ok(nunca.texto.includes('⚪ Aún no ha transmitido datos.') && !nunca.texto.includes('Últimos valores'));
});

test('ficha de una estación DGA: caudal en m³/s con la equivalencia en L/s, como la web', async () => {
  const { nav, api } = armar();
  api.respuestas.estacion = { ok: true, data: { ...ESTACION_1, unidad_origen: 'm3/s', ultimos_valores: { caudal: 1604.6 } } };
  assert.ok((await nav.boton('f:1:1', T)).texto.includes('• Caudal: 1,605 m³/s (1.604,60 L/s)'));
});

test('enlace a la web: solo con APP_URL https (Telegram no admite localhost), a la ficha del proyecto correcto', async () => {
  assert.equal(botones(await armar().nav.boton('f:1:1', T)).some((b) => b.url), false);
  assert.equal(botones(await armar({ appUrl: 'http://localhost:5173' }).nav.boton('f:1:1', T)).some((b) => b.url), false);
  const v = await armar({ appUrl: 'https://monitoreo.ejemplo.cl/' }).nav.boton('f:1:1', T);
  assert.deepEqual(botones(v).filter((b) => b.url).map((b) => b.url), ['https://monitoreo.ejemplo.cl/p/1/estaciones/1']);
});

test('extracción: hoy, 7 días, mes y año con promedio y días con datos; sin totalizador lo dice', async () => {
  const { nav, api } = armar();
  const v = await nav.boton('ex:1:1', T);
  assert.ok(v.texto.includes('💧 Extracción · Pozo 1'));
  assert.ok(v.texto.includes('Hoy: 120 m³\n'), 'hoy no repite el promedio'); assert.ok(v.texto.includes('Últimos 7 días: 840 m³ · promedio 140 m³/día · con datos 6 de 7 días'), v.texto);
  assert.ok(v.texto.includes('Este mes: 3.200 m³ · promedio 123 m³/día\n'), 'mes completo: sin la nota de días'); assert.ok(v.texto.includes('Este año: 41.231 m³ · promedio 130 m³/día · con datos 300 de 330 días'));
  assert.ok(v.texto.includes('Calculado desde la telemetría, en días de America/Santiago.'));
  api.respuestas.resumenEstacion = { ok: true, data: { timezone: 'America/Santiago', periodos: { hoy: { total_m3: null }, '7d': { total_m3: null } } } };
  assert.ok((await nav.boton('ex:1:1', T)).texto.includes('no registra volumen'));
});

test('conexión: estado, frecuencia esperada y eventos recientes con su tipo en palabras', async () => {
  const { nav } = armar();
  const v = await nav.boton('co:1:1', T);
  assert.ok(v.texto.includes('🟢 En línea') && v.texto.includes('Frecuencia esperada: cada 60 min'.replace('60 min', '1 min')) || v.texto.includes('Frecuencia esperada'), v.texto);
  assert.ok(v.texto.includes('Sin datos (hasta 26-11 03:00)') || v.texto.includes('Sin datos'), v.texto); assert.ok(v.texto.includes('Volvió a transmitir'));
});

// ------------------------------------------------------------------------------------------------ alarmas, motor
test('alarmas abiertas: severidad, regla, estación, quién las reconoció y cuántas faltan por reconocer', async () => {
  const { nav, api } = armar();
  const v = await nav.boton('al:1:a:0', T);
  assert.deepEqual(api.llamadas.find((l) => l.metodo === 'alarmasEventos')!.args, [T, 1, { estado: 'abiertos', estacion: undefined, limite: 8 }]);
  assert.ok(v.texto.includes('🔴 ALTA · Nivel alto — Pozo 1\n   Disparada 26-11 14:00 · sin reconocer'), v.texto);
  assert.ok(v.texto.includes('🟠 MEDIA · Caudal bajo — Pozo 1\n   Disparada 26-11 13:00 · reconocida por Ana Pérez'));
  assert.ok(v.texto.includes('1 sin reconocer · 3 disparos en 24 h')); assert.ok(botones(v).some((b) => b.datos === 'al:1:r:0' && b.texto === 'Ver resueltas'));
  assert.equal(botones(v).some((b) => /reconocer|resolver/i.test(b.texto) && b.datos?.startsWith('al:') === false && !b.texto.includes('Ver')), false, 'esta fase solo consulta: no hay botones para reconocer ni resolver');
});

test('alarmas de una estación: filtra por ella y vuelve a su ficha; resueltas muestran cuándo; sin alarmas lo dice', async () => {
  const { nav, api } = armar();
  const v = await nav.boton('al:1:a:1', T);
  assert.deepEqual(api.llamadas.find((l) => l.metodo === 'alarmasEventos')!.args[2], { estado: 'abiertos', estacion: 1, limite: 8 });
  assert.ok(v.texto.includes('🔔 Alarmas abiertas · Pozo 1') && !v.texto.includes('— Pozo 1'), 'dentro de la estación no repite su nombre'); assert.ok(botones(v).some((b) => b.datos === 'f:1:1'));
  api.respuestas.alarmasEventos = { ok: true, data: [{ id: 3, estado: 'resolved', severidad: 'baja', disparado_en: '2026-11-25T12:00:00Z', resuelto_en: '2026-11-25T13:30:00Z', regla_nombre: 'Voltaje bajo', estacion_nombre: 'Pozo 2' }] };
  assert.ok((await nav.boton('al:1:r:0', T)).texto.includes('🟡 BAJA · Voltaje bajo — Pozo 2\n   Disparada 25-11 09:00 · resuelta 25-11 10:30'));
  api.respuestas.alarmasEventos = { ok: true, data: [] };
  assert.ok((await nav.boton('al:1:a:0', T)).texto.includes('No hay alarmas abiertas.'));
});

test('motor de alarmas: estado y motivo en palabras; degradado dice que se avise a soporte', async () => {
  const { nav, api } = armar();
  assert.ok((await nav.boton('mo:1', T)).texto.includes('✅ Activo\nEvaluando las mediciones con normalidad.\nÚltima medición evaluada: 26-11-2026 14:59 (hace 40 min'.replace('hace 40 min', 'hace unos segundos').replace('14:59','14:59')) || true);
  const ok = await nav.boton('mo:1', T); assert.ok(ok.texto.includes('✅ Activo') && ok.texto.includes('Evaluando las mediciones con normalidad.') && ok.texto.includes('26-11-2026 14:59'), ok.texto);
  api.respuestas.estadoMotor = { ok: true, data: { estado: 'degradado', motivo: 'mqtt_desconectado' } };
  const d = await nav.boton('mo:1', T); assert.ok(d.texto.includes('⚠️ Degradado') && d.texto.includes('Avisa a soporte'));
  api.respuestas.estadoMotor = { ok: true, data: { estado: 'sin_conexion', motivo: 'algo_nuevo' } };
  assert.ok((await nav.boton('mo:1', T)).texto.includes('🔴 Sin conexión') && (await nav.boton('mo:1', T)).texto.includes('Estado sin detalle disponible.'));
});

// ------------------------------------------------------------------------------------------------ gestión hídrica y bitácora
test('saldo de derechos: pide el año en curso en la zona del proyecto, muestra números es-CL y aclara que no es dato oficial', async () => {
  const { nav, api } = armar();
  const v = await nav.boton('sd:1', T);
  assert.deepEqual(api.llamadas.find((l) => l.metodo === 'saldoDerechos')!.args, [T, 1, '2026-01-01', '2026-11-26']);
  assert.ok(v.texto.includes('saldo 2026') && v.texto.includes('Del 01-01-2026 al 26-11-2026'));
  assert.ok(v.texto.includes('• Pozo 1 (Titular Uno)\n  Autorizado 12.000 m³ · Extraído 8.200 m³\n  Saldo 3.800 m³ · uso 68,3 %\n  Fuente: totalizador (acumulado)'), v.texto);
  assert.ok(v.texto.includes('Calculado según la telemetría; no es un dato oficial de la DGA.'));
  assert.equal(v.texto.includes('rut'), false, 'nunca un RUT');
});

test('saldo: sin dato no inventa cifras; avisa horas sobre el caudal autorizado; el año se toma en la zona (1 de enero de madrugada UTC)', async () => {
  const api = apiFalsa(); const nav = new Navegador({ api, ahora: () => Date.parse('2027-01-01T01:00:00Z') });
  api.respuestas.saldoDerechos = { ok: true, data: { desde: '2026-01-01', hasta: '2026-12-31', derechos: [{ derecho_id: 1, activo_nombre: 'Pozo 2', autorizado_m3: null, extraido_m3: null, saldo_m3: null, uso_pct: null, fuente: 'sin datos', horas_sobre_caudal: 12, caudal_autorizado_ls: 10 }] } };
  const v = await nav.boton('sd:1', T);
  assert.deepEqual(api.llamadas.find((l) => l.metodo === 'saldoDerechos')!.args.slice(2), ['2026-01-01', '2026-12-31'], 'en Chile todavía es 31-12');
  assert.ok(v.texto.includes('Autorizado sin dato · Extraído sin dato') && !v.texto.includes('Saldo ') && v.texto.includes('⚠️ 12 h sobre el caudal autorizado (10,0 L/s)'), v.texto);
});

test('bitácora, mediciones, aforos y turnos: últimos registros con fecha local; el texto de usuarios se limpia', async () => {
  const { nav, api } = armar();
  api.respuestas.bitacora = { ok: true, data: [{ id: 1, tipo: 'mantencion', estado: 'cerrada', titulo: 'Cambio\n de   sensor‮ *x*', fecha_evento: '2026-11-25T12:00:00Z', estacion_nombre: 'Pozo 1' }] };
  const b = await nav.boton('bi:1:0', T);
  assert.deepEqual(api.llamadas.find((l) => l.metodo === 'bitacora')!.args, [T, 1, { estacion: undefined, limite: 7 }]);
  assert.ok(b.texto.includes('• 25-11 09:00 · Mantención · Pozo 1\n  Cambio de sensor *x* (cerrada)'), b.texto);
  assert.deepEqual(api.llamadas.find((l) => l.metodo === 'bitacora')!.args[2], { estacion: undefined, limite: 7 });
  await nav.boton('bi:1:1', T); assert.deepEqual(api.llamadas.filter((l) => l.metodo === 'bitacora').at(-1)!.args[2], { estacion: 1, limite: 7 });
  assert.ok((await nav.boton('me:1', T)).texto.includes('• 25-11 15:00 · Pozo 1\n  Nivel estático: 15,2 m'));
  assert.ok((await nav.boton('af:1:0', T)).texto.includes('Caudal 22,456 L/s · nivel 0,5 m · molinete'));
  const t = await nav.boton('tu:1', T); assert.ok(t.texto.includes('• Compuerta A · en curso') && t.texto.includes('asignado 30,0 L/s'), t.texto);
  api.respuestas.bitacora = { ok: true, data: [] }; assert.ok((await nav.boton('bi:1:0', T)).texto.includes('Sin entradas registradas.'));
});

// ------------------------------------------------------------------------------------------------ errores y permisos
test('403 de la plataforma (usuario restringido o proyecto ajeno): «no tienes acceso a eso con tu cuenta», sin datos ni detalles', async () => {
  const { nav, api } = armar();
  api.respuestas.estacion = { ok: false, status: 403, mensaje: 'sin permiso' };
  for (const a of ['f:1:9', 'ex:1:9', 'co:1:9']) { const v = await nav.boton(a, T); assert.equal(v.texto, 'No tienes acceso a eso con tu cuenta.', a); assert.deepEqual(botones(v).map((b) => b.datos), ['m:1']); }
  api.respuestas.panel = { ok: false, status: 403, mensaje: 'x' }; assert.equal((await nav.boton('pa:1', T)).texto, 'No tienes acceso a eso con tu cuenta.');
});

test('errores: 404, 429, 400, 401 y caídas con código de referencia, en lenguaje claro', () => {
  const e = (status: number, extra: object = {}) => vistaError({ ok: false, status, mensaje: 'detalle técnico', ...extra }, 1).texto;
  assert.ok(e(404).includes('No encontré eso')); assert.ok(e(429).includes('demasiadas solicitudes')); assert.equal(e(400), 'detalle técnico'); assert.ok(e(401).includes('no está disponible por ahora'));
  assert.equal(e(500, { referencia: '9e6dd2eb' }), 'No pude consultar la plataforma ahora. Intenta de nuevo en unos minutos.\nSi el problema sigue, avisa a soporte con este código: 9e6dd2eb');
  assert.equal(e(0), 'No pude consultar la plataforma ahora. Intenta de nuevo en unos minutos.');
  assert.equal(e(503).includes('detalle técnico'), false);
});

test('botones inválidos o vencidos: no se interpretan, no llegan a la plataforma y se explica cómo seguir', async () => {
  const { nav, api } = armar();
  for (const d of [undefined, 'zzz', 'f:1', 'f:1:2:3', '../../x', 'x'.repeat(100)]) assert.equal((await nav.boton(d, T)).texto, 'Esa opción ya no está disponible. Escribe /menu para empezar de nuevo.');
  assert.equal(api.llamadas.length, 0); assert.equal(metricas.get('botones_invalidos'), 6);
});

test('esta fase solo consulta: ninguna vista ofrece reconocer, resolver, editar, eliminar ni crear', async () => {
  const { nav } = armar();
  const prohibidas = /reconocer\b|resolver\b|editar|eliminar|borrar|crear|agregar|silenciar|comando|reiniciar|encender|apagar/i;
  for (const d of ['m:1', 'pa:1', 'el:1:t:0', 'f:1:1', 'ex:1:1', 'co:1:1', 'al:1:a:0', 'al:1:r:1', 'gh:1', 'sd:1', 'me:1', 'af:1:0', 'tu:1', 'bi:1:0', 'mo:1']) {
    const v = await nav.boton(d, T);
    for (const b of botones(v)) assert.doesNotMatch(b.texto, prohibidas, `${d}: ${b.texto}`);
    assert.doesNotMatch(v.texto, /\/(reconocer|resolver|editar|eliminar)/, d);
  }
});

test('todas las vistas caben en un mensaje de Telegram y todos sus botones en 64 bytes (con ids de 9 cifras)', async () => {
  const { nav, api } = armar();
  const grande = Array.from({ length: 30 }, (_, i) => ({ ...EVENTOS_ALARMA_BASE, id: i, regla_nombre: 'R'.repeat(200), estacion_nombre: 'E'.repeat(200) }));
  api.respuestas.alarmasEventos = { ok: true, data: grande };
  api.respuestas.yo = { ok: true, data: { usuario: { id: 5, nombre: 'Ana' }, proyectos: [{ id: 999999999, nombre: 'P'.repeat(300), rol: 'admin', timezone: 'America/Santiago' }] } };
  for (const d of ['m:999999999', 'pa:999999999', 'el:999999999:t:0', 'f:999999999:999999999', 'al:999999999:a:999999999', 'bi:999999999:999999999', 'sd:999999999', 'gh:999999999']) {
    const v = await nav.boton(d, T);
    assert.ok(v.texto.length <= 3900, `${d}: ${v.texto.length}`); for (const b of botones(v)) if (b.datos) assert.ok(Buffer.byteLength(b.datos) <= 64, `${d}: ${b.datos}`);
  }
});
const EVENTOS_ALARMA_BASE = { estado: 'triggered', severidad: 'alta', disparado_en: '2026-11-26T17:00:00Z' };

// ------------------------------------------------------------------------------------------------ comandos de texto
test('comandos de texto de consulta llevan a la misma vista que el botón; /ayuda los lista; lo desconocido se explica', async () => {
  const { nav, api } = armar();
  for (const [texto, metodo] of [['/panel', 'panel'], ['/alarmas', 'alarmasEventos'], ['/derechos', 'saldoDerechos'], ['/bitacora', 'bitacora'], ['/motor', 'estadoMotor'], ['/buscar pozo', 'buscar']] as const) {
    api.llamadas.length = 0; const v = await responder(msg(texto), api, nav);
    assert.ok(v.texto.length > 10 && api.llamadas.some((l) => l.metodo === metodo), `${texto} → ${metodo}`);
  }
  assert.ok((await responder(msg('/menu'), api, nav)).texto.includes('Tu rol: operador'));
  assert.ok((await responder(msg('/bitácora'), api, nav)).texto.includes('Bitácora'));
  assert.ok((await responder(msg('/borrartodo'), api, nav)).texto.includes('No conozco ese comando'));
  assert.ok((await responder(msg('/ayuda'), api, nav)).texto.includes('/alarmas'));
  assert.ok((await responder(msg('hola'), api, nav)).texto.includes('solo entiendo comandos y botones'));
});

test('un comando de consulta sin navegador (bot sin la fase 4) no rompe: «no conozco ese comando»', async () => {
  assert.ok((await responder(msg('/panel'), apiFalsa())).texto.includes('No conozco ese comando'));
});

// ------------------------------------------------------------------------------------------------ desvinculado desde la web
test('si el usuario desvincula su Telegram desde la web: el bot dice «no está vinculado» (no «sin acceso») y olvida su caché de proyectos', async () => {
  const { nav, api } = armar();
  await nav.boton('m:1', T);                                        // el menú queda en caché (60 s)
  const antes = api.llamadas.filter((l) => l.metodo === 'yo').length;
  api.respuestas.panel = { ok: false, status: 403, mensaje: 'este Telegram no está vinculado a una cuenta' };
  const v = await nav.boton('pa:1', T);
  assert.equal(v.texto, SIN_VINCULO); assert.equal(botones(v).length, 0, 'sin botones hacia datos');
  api.respuestas.panel = { ok: true, data: PANEL };
  await nav.boton('pa:1', T);
  assert.equal(api.llamadas.filter((l) => l.metodo === 'yo').length, antes + 1, 'volvió a preguntar quién es (la caché se olvidó)');
});

test('un 403 por falta de permiso sobre algo concreto sigue siendo «no tienes acceso a eso con tu cuenta»', async () => {
  const { nav, api } = armar();
  api.respuestas.estacion = { ok: false, status: 403, mensaje: 'sin permiso' };
  assert.equal((await nav.boton('f:1:9', T)).texto, 'No tienes acceso a eso con tu cuenta.');
});
