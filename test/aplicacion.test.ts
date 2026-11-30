import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crearAplicacion } from '../src/app.js';
import { cargarConfig, type Config } from '../src/config/env.js';
import { metricas } from '../src/lib/metricas.js';
import { TelegramSimulado } from '../src/telegram/simulado.js';
import { apiFalsa, esperar } from './ayudas.js';

const TOKEN_TG = '123456789:AAFalsoFalsoFalsoFalsoFalsoFalso_0';
const TOKEN_BOT = 'token-del-bot-token-del-bot-1234';
const config = (extra: Record<string, string> = {}): Config => {
  const r = cargarConfig({ PORT: '0', ...extra });
  if (!r.ok) throw new Error(JSON.stringify(r.errores));
  return r.config;
};
const encendido = { BOT_HABILITADO: 'true', TELEGRAM_BOT_TOKEN: TOKEN_TG, BOT_SERVICE_TOKEN: TOKEN_BOT };

// ------------------------------------------------------------------------------------------------ configuración
test('configuración: apagado por defecto y valores por defecto; vacío = no definido (docker compose)', () => {
  const c = config();
  assert.equal(c.BOT_HABILITADO, false); assert.equal(c.PORT, 0); assert.equal(c.TELEGRAM_API_URL, 'https://api.telegram.org'); assert.equal(c.API_URL, 'http://mh-api:3000/api/v1');
  const v = config({ BOT_HABILITADO: '', TELEGRAM_BOT_TOKEN: '', BOT_SERVICE_TOKEN: '', API_URL: '', TELEGRAM_API_URL: '', BOT_LIMITE_POR_MIN: '', POLL_TIMEOUT_S: '' });
  assert.equal(v.BOT_HABILITADO, false); assert.equal(v.BOT_LIMITE_POR_MIN, 30); assert.equal(v.POLL_TIMEOUT_S, 25);
});

test('configuración: encendido exige el token de Telegram y el del bot (≥ 24); los errores no repiten los valores', () => {
  const r = cargarConfig({ BOT_HABILITADO: 'true' });
  assert.equal(r.ok, false); assert.deepEqual(Object.keys((r as { errores: object }).errores).sort(), ['BOT_SERVICE_TOKEN', 'TELEGRAM_BOT_TOKEN']);
  const malo = cargarConfig({ BOT_HABILITADO: 'true', TELEGRAM_BOT_TOKEN: 'basura-secreta-no-token', BOT_SERVICE_TOKEN: 'corto-secreto' });
  assert.equal(malo.ok, false); assert.equal(JSON.stringify(malo).includes('basura-secreta'), false); assert.equal(JSON.stringify(malo).includes('corto-secreto'), false);
  assert.equal(cargarConfig(encendido).ok, true);
});

test('configuración: en producción, sin valores de ejemplo y solo la URL oficial de Telegram', () => {
  assert.equal(cargarConfig({ ...encendido, NODE_ENV: 'production' }).ok, true);
  assert.equal(cargarConfig({ ...encendido, NODE_ENV: 'production', BOT_SERVICE_TOKEN: 'CAMBIAR_min_24_caracteres_distinto_de_SERVICE_TOKEN' }).ok, false);
  assert.equal(cargarConfig({ ...encendido, NODE_ENV: 'production', TELEGRAM_API_URL: 'http://127.0.0.1:4010' }).ok, false, 'en producción el token no puede ir a un servidor falso');
  assert.equal(cargarConfig({ ...encendido, TELEGRAM_API_URL: 'http://127.0.0.1:4010' }).ok, true, 'fuera de producción sí (servidor falso)');
});

// ------------------------------------------------------------------------------------------------ apagado: no abre conexiones
test('BOT_HABILITADO=false: solo /health; no se crea ningún cliente ni se abre ninguna conexión saliente (ni Telegram ni mh-api)', async () => {
  let salientes = 0;
  const fetchFn = (async () => { salientes++; throw new Error('no debía conectarse'); }) as typeof fetch;
  const originalFetch = globalThis.fetch; globalThis.fetch = fetchFn;
  const app = crearAplicacion(config({ TELEGRAM_BOT_TOKEN: TOKEN_TG, BOT_SERVICE_TOKEN: TOKEN_BOT }), { fetchFn });   // hasta con tokens cargados, apagado es apagado
  try {
    await app.iniciar();
    await new Promise((r) => setTimeout(r, 100));
    const r = await originalFetch(`http://127.0.0.1:${app.puerto()}/health`);
    const j = await r.json() as Record<string, unknown>;
    assert.equal(r.status, 200); assert.equal(j.ok, true); assert.equal(j.estado, 'apagado'); assert.equal(j.servicio, 'mh-bot');
    assert.equal(salientes, 0, 'ninguna llamada saliente');
    assert.equal(JSON.stringify(j).includes(TOKEN_TG) || JSON.stringify(j).includes(TOKEN_BOT), false, 'el health no expone secretos');
  } finally { globalThis.fetch = originalFetch; await app.detener(); }
});

test('/health y /metrics: encendido responde «activo»; degradado responde 503; rutas desconocidas 404; /metrics sin secretos', async () => {
  const tg = new TelegramSimulado(); const api = apiFalsa(); metricas.reiniciar();
  const app = crearAplicacion(config(encendido), { telegram: tg, api, dormir: async () => new Promise((r) => setTimeout(r, 1)) });
  await app.iniciar();
  try {
    const base = `http://127.0.0.1:${app.puerto()}`;
    tg.usuarioEscribe({ id: 1001, texto: '/ayuda' });
    await esperar(() => tg.enviados.length === 1);
    const h = await (await fetch(`${base}/health`)).json() as Record<string, unknown>;
    assert.equal(h.estado, 'activo'); assert.equal(h.bot, 'mh_bot_simulado');
    const m = await (await fetch(`${base}/metrics`)).text();
    assert.ok(m.includes('mh_bot_mensajes_recibidos_total 1') && m.includes('mh_bot_comando_ayuda_total 1')); assert.equal(m.includes(TOKEN_TG), false);
    assert.equal((await fetch(`${base}/otra`)).status, 404); assert.equal((await fetch(`${base}/health`, { method: 'POST' })).status, 404);
    tg.fallosPendientes = 100;
    tg.usuarioEscribe({ id: 1001, texto: '/ayuda' });
    await esperar(() => app.estado().estado === 'degradado', 4000);
    assert.equal((await fetch(`${base}/health`)).status, 503);
  } finally { tg.fallosPendientes = 0; await app.detener(); }
});

// ------------------------------------------------------------------------------------------------ el bot no es una segunda API ni toca la base
test('arquitectura: mh-bot no depende de bases de datos, de mh-shared ni de Redis, y su código no las menciona', () => {
  const raiz = fileURLToPath(new URL('..', import.meta.url));
  const pkg = JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  for (const prohibida of ['pg', 'pg-pool', 'mysql', 'mysql2', 'sqlite3', 'better-sqlite3', 'redis', 'ioredis', 'mongodb', 'typeorm', 'prisma', 'knex', 'sequelize', '@hidrobytes/mh-shared'])
    assert.equal(deps.includes(prohibida), false, prohibida);
  const archivos: string[] = [];
  const recorrer = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) recorrer(p); else if (p.endsWith('.ts')) archivos.push(p); } };
  recorrer(join(raiz, 'src'));
  assert.ok(archivos.length >= 10);
  for (const a of archivos) {
    const t = readFileSync(a, 'utf8');
    assert.doesNotMatch(t, /from ['"](pg|redis|ioredis|mysql2?|@hidrobytes\/mh-shared)['"]/, a);
    // BOT_SERVICE_TOKEN sí (token propio del bot); el SERVICE_TOKEN de /interno no: un bot comprometido no debe poder usarlo.
    assert.doesNotMatch(t, /DATABASE_URL|REDIS_URL|(?<![A-Z_])SERVICE_TOKEN|\bSELECT\b.+\bFROM\b|INSERT INTO/, a);
  }
});

test('arquitectura: el bot solo hace GET de consulta a rutas de la lista blanca de mh-api, más las 3 de su cuenta (/bot/*); jamás PUT, PATCH ni DELETE', () => {
  const raiz = fileURLToPath(new URL('..', import.meta.url));
  const t = readFileSync(join(raiz, 'src/api/cliente.ts'), 'utf8');
  // Los métodos HTTP que el cliente puede usar: el único `llamar` con método explícito son las 3 rutas de la cuenta; todas las consultas pasan por `leer` (GET).
  const explicitas = [...t.matchAll(/this\.llamar(?:<[^>]*>)?\('(GET|POST|PUT|PATCH|DELETE)', '([^']+)'/g)].map((m) => `${m[1]} ${m[2]}`).sort();
  assert.deepEqual(explicitas, ['GET /bot/yo', 'POST /bot/desvincular', 'POST /bot/vincular']);
  assert.match(t, /private leer<T>\(telegramId: string, ruta: string\): Promise<Resultado<T>> \{ return this\.llamar<T>\('GET', ruta/);
  assert.doesNotMatch(t, /'(PUT|PATCH|DELETE)'/);
  // Las rutas de consulta (`${this.p(pid)}/…`), con los ids como :proyectoId/:id, deben existir en la lista blanca de mh-api.
  const consultas = [...t.matchAll(/this\.leer<[^>]*>\([^,]+, `\$\{this\.p\(pid\)\}([^`]*)`/g)].map((m) => `/proyectos/:proyectoId${m[1].replace(/\$\{entero\([^)]*\)\}/g, ':id').replace(/\$\{qs\(.*\)\}$/, '')}`).sort();
  assert.ok(consultas.length >= 12, `consultas encontradas: ${consultas.length}`);
  const botRutas = join(raiz, '..', 'mh-api', 'src', 'services', 'botRutas.ts');
  if (!existsSync(botRutas)) return;   // en CI el repo hermano no está: esta comprobación cruzada se omite (la lista blanca la verifica mh-api)
  const permitidas = new Set([...readFileSync(botRutas, 'utf8').matchAll(/\{ metodo: 'GET', patron: '([^']+)' \}/g)].map((m) => m[1]));
  for (const c of consultas) assert.ok(permitidas.has(c), `${c} no está en la lista blanca de mh-api`);
});
