import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datos, interpretarAccion, type Accion } from '../src/bot/acciones.js';
import { acotar, decimalesDe, duracion, fecha, fechaHora, fechaHoraCorta, hace, hoyEnZona, limpiar, num, valorConUnidad, zonaValida, etiquetaVariable } from '../src/bot/formato.js';
import { bytes, validarTeclado } from '../src/telegram/tipos.js';

// ------------------------------------------------------------------------------------------------ botones
const TODAS: Accion[] = [
  { a: 'm', pid: 999999999 }, { a: 'pr' }, { a: 'pa', pid: 12 }, { a: 'el', pid: 999999999, filtro: 's', pag: 999999999 }, { a: 'f', pid: 999999999, eid: 999999999 },
  { a: 'ex', pid: 1, eid: 2 }, { a: 'co', pid: 1, eid: 2 }, { a: 'al', pid: 999999999, estado: 'r', eid: 999999999 }, { a: 'gh', pid: 1 }, { a: 'sd', pid: 1 }, { a: 'me', pid: 1 },
  { a: 'af', pid: 999999999, eid: 0 }, { a: 'tu', pid: 1 }, { a: 'bi', pid: 999999999, eid: 999999999 }, { a: 'mo', pid: 1 },
];

test('botones: cada acción se codifica y se interpreta de vuelta igual, y cabe en los 64 bytes de Telegram incluso con ids de 9 cifras', () => {
  for (const x of TODAS) { const s = datos(x); assert.ok(bytes(s) <= 64, s); assert.deepEqual(interpretarAccion(s), x, s); }
});

test('botones: todo lo que no sea EXACTAMENTE una acción conocida se rechaza (nada se interpreta ni se reenvía)', () => {
  for (const malo of [undefined, '', 'x', 'm', 'm:', 'm:abc', 'm:-1', 'm:1.5', 'm:1 ', ' m:1', 'm:1:2', 'M:1', 'pr:1', 'el:1:x:0', 'el:1:t', 'el:1:t:-1', 'al:1:z:0', 'f:1', 'f:1:2:3',
    'm:1234567890', 'm:1;DROP TABLE', 'm:1\nal:1:a:0', '../../etc/passwd', 'x'.repeat(65), 'telegram:5', 'bi:1:2\u0000', 'bi:١:٢', 'm:1&y=2', 'f:1:2/resumen'] as Array<string | undefined>)
    assert.equal(interpretarAccion(malo), null, String(malo));
});

test('teclado: se rechaza un botón sin acción o con datos de más de 64 bytes (error de programación, no de datos)', () => {
  assert.throws(() => validarTeclado([[{ texto: 'a', datos: 'x'.repeat(65) }]]), /64 bytes/);
  assert.throws(() => validarTeclado([[{ texto: 'a' }]]), /sin acción/);
  assert.equal(validarTeclado(undefined), undefined);
});

// ------------------------------------------------------------------------------------------------ formato
test('números es-CL: miles con punto y decimales con coma; vacío o inválido → «—»', () => {
  assert.equal(num(1234.5, 1), '1.234,5'); assert.equal(num(1234567.891, 0), '1.234.568'); assert.equal(num(0.5, 3), '0,500'); assert.equal(num(-12.3456, 2), '-12,35');
  for (const v of [null, undefined, NaN, Infinity]) assert.equal(num(v as number, 2), '—');
});

test('fechas en la hora DEL PROYECTO: 18:00 UTC son las 15:00 en Chile en verano (UTC-3); y cambian con la zona', () => {
  const iso = '2026-11-26T18:00:00Z';
  assert.equal(fechaHora(iso, 'America/Santiago'), '26-11-2026 15:00'); assert.equal(fechaHora(iso, 'UTC'), '26-11-2026 18:00'); assert.equal(fechaHora(iso, 'America/Mexico_City'), '26-11-2026 12:00');
  assert.equal(fechaHoraCorta(iso, 'America/Santiago'), '26-11 15:00'); assert.equal(fecha(iso, 'America/Santiago'), '26-11-2026');
  assert.equal(fechaHora('2026-07-01T12:00:00Z', 'America/Santiago'), '01-07-2026 08:00', 'invierno: UTC-4');
  assert.equal(fechaHora('2026-11-26T02:30:00Z', 'America/Santiago'), '25-11-2026 23:30', 'cruza la medianoche local');
  for (const x of [null, undefined, '', 'no-es-fecha']) { assert.equal(fechaHora(x, 'UTC'), '—'); assert.equal(fechaHoraCorta(x, 'UTC'), '—'); assert.equal(fecha(x, 'UTC'), '—'); }
});

test('zona inválida: no tumba la respuesta (usa Chile continental)', () => {
  assert.equal(zonaValida('Mars/Olympus'), 'America/Santiago'); assert.equal(zonaValida(undefined), 'America/Santiago'); assert.equal(zonaValida('UTC'), 'UTC');
  assert.equal(fechaHora('2026-11-26T18:00:00Z', 'Mars/Olympus'), '26-11-2026 15:00');
});

test('«hoy» en la zona del proyecto: un instante de madrugada UTC todavía es el día anterior en Chile', () => {
  assert.equal(hoyEnZona(Date.parse('2026-11-26T02:30:00Z'), 'America/Santiago'), '2026-11-25'); assert.equal(hoyEnZona(Date.parse('2026-11-26T18:00:00Z'), 'America/Santiago'), '2026-11-26');
  assert.equal(hoyEnZona(Date.parse('2026-12-31T23:30:00Z'), 'America/Santiago'), '2026-12-31'); assert.equal(hoyEnZona(Date.parse('2027-01-01T01:00:00Z'), 'America/Santiago'), '2026-12-31');
});

test('duraciones como en la web', () => {
  assert.deepEqual([null, 30, 89, 90, 600, 5400, 7200, 3 * 86400, 90 * 86400, 800 * 86400].map((s) => duracion(s as number)), ['—', 'unos segundos', 'unos segundos', '2 min', '10 min', '2 h', '2 h', '3 días', '3 meses', '2 años']);
  const ahora = Date.parse('2026-11-26T18:00:00Z');
  assert.equal(hace('2026-11-26T17:55:00Z', ahora), 'hace 5 min'); assert.equal(hace('2026-11-26T18:05:00Z', ahora), 'hace unos segundos', 'un reloj desfasado no da negativos'); assert.equal(hace(null, ahora), '—');
});

test('texto de la plataforma o de usuarios: una línea, sin caracteres de control ni de dirección, y acotado (es dato, nunca formato)', () => {
  assert.equal(limpiar('  Cambio\n\nde\tsensor  '), 'Cambio de sensor');
  assert.equal(limpiar('a\u0000b\u001bc‮d⁦e'), 'a b c d e');
  assert.equal(limpiar('x'.repeat(100), 10), 'xxxxxxxxx…'); assert.equal(limpiar(null), ''); assert.equal(limpiar(undefined, 5), '');
  assert.equal(acotar('a'.repeat(5000)).length, 3900); assert.equal(acotar('corto'), 'corto');
});

test('variables: contadores de volumen sin decimales; estado de bomba; caudal DGA en m³/s con equivalencia; nivel freático dice que es profundidad', () => {
  const acum = { codigo: 'acumulado', nombre: 'Volumen acumulado', unidad: 'm3', decimales: 2, agregacion: 'last' };
  const caudal = { codigo: 'caudal', nombre: 'Caudal', unidad: 'L/s', decimales: 2, agregacion: 'avg' };
  const nivel = { codigo: 'nivel_freatico', nombre: 'Nivel freático', unidad: 'm', decimales: 3, agregacion: 'avg' };
  const bomba = { codigo: 'estado_bomba', nombre: 'Estado de la bomba', unidad: 'bool', decimales: 0, agregacion: 'last' };
  assert.equal(decimalesDe(acum), 0); assert.equal(decimalesDe(caudal), 2);
  assert.equal(valorConUnidad(acum, 1234567.891, false), '1.234.568 m³'); assert.equal(valorConUnidad(caudal, 24.5, false), '24,50 L/s');
  assert.equal(valorConUnidad(caudal, 1604.6, true), '1,605 m³/s (1.604,60 L/s)'); assert.equal(valorConUnidad(nivel, 12.3456, true), '12,346 m', 'solo el caudal se convierte');
  assert.equal(valorConUnidad(bomba, 1, false), 'encendida'); assert.equal(valorConUnidad(bomba, 0, false), 'apagada'); assert.equal(valorConUnidad(caudal, undefined, false), '—');
  assert.equal(etiquetaVariable(nivel), 'Nivel freático (profundidad al agua)'); assert.equal(etiquetaVariable(caudal), 'Caudal');
});

test('frecuencia esperada: «cada 1 min», «cada 30 s», «cada 1,5 min», «cada 2 h» (no «unos segundos»)', async () => {
  const { frecuencia } = await import('../src/bot/formato.js');
  assert.deepEqual([60, 30, 90, 1800, 3600, 7200, 5400, 86400, 0, -5].map((s) => frecuencia(s)), ['1 min', '30 s', '1,5 min', '30 min', '1 h', '2 h', '1,5 h', '1 días', '—', '—']);
  assert.equal(frecuencia(null), '—');
});
