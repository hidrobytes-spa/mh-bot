import type {
  Aforo, Busqueda, DerechoSaldo, EntradaBitacora, Estacion, EstacionEstado, EstadoMotor, EventoAlarma, EventoEstacion, MedicionManual, Panel,
  ProyectoDeUsuario, ResumenAlarmas, ResumenEstacion, Resultado, Saldo, Turno,
} from '../api/cliente.js';
import type { Teclado } from '../telegram/tipos.js';
import { acotar, duracion, fecha, fechaHora, frecuencia, fechaHoraCorta, hace, hoyEnZona, limpiar, num, numExacto, valorConUnidad, etiquetaVariable, type DefVariable } from './formato.js';
import { datos as d } from './acciones.js';

/** Lo que se muestra: texto plano y, si corresponde, botones. Todo se arma con datos que entregó mh-api; el bot no calcula permisos ni decide nada de negocio. */
export interface Vista { texto: string; teclado?: Teclado }

export interface Ctx {
  pid: number; proyecto: string; tz: string; ahora: number;
  /** URL pública de la web (solo https): permite el botón «Abrir en la web». */
  appUrl?: string;
  /** Hay acciones (reconocer, resolver, registrar): la escritura está habilitada en el bot y el rol del usuario no es de solo lectura. mh-api igual lo valida en cada acción. */
  escribe?: boolean;
}

const POR_PAGINA = 8;
const FILAS = 8;

/** Lo que se dice cuando este Telegram no está vinculado a ninguna cuenta (nunca se muestra un dato de la plataforma). */
export const SIN_VINCULO = 'Este Telegram todavía no está vinculado a una cuenta. Entra a la plataforma, abre «Mi cuenta», genera un código y envíalo así: /start CÓDIGO';

// ---------------------------------------------------------------------------------------------- piezas comunes
const boton = (texto: string, datos: string) => ({ texto, datos });
const menu = (pid: number) => boton('‹ Menú', d({ a: 'm', pid }));
const web = (c: Ctx, ruta: string) => (c.appUrl?.startsWith('https://') ? [{ texto: '🌐 Abrir en la web', url: `${c.appUrl.replace(/\/+$/, '')}/p/${c.pid}${ruta}` }] : []);
const encabezado = (c: Ctx, titulo: string) => `${titulo}\n${c.proyecto}`;

export type EstadoConexion = 'ok' | 'sin_datos' | 'nunca';
const UMBRAL_FACTOR = 3; const UMBRAL_GRACIA_S = 120;   // = WATCHDOG_FACTOR y WATCHDOG_GRACIA_S: solo si la API no entrega `sin_datos`

/** Misma decisión que la web: manda `sin_datos` de la API (calculado con la hora de la base); `online = false` también cuenta como «sin datos». */
export function conexionDe(e: Pick<EstacionEstado, 'ultimo_ts' | 'online' | 'sin_datos' | 'segundos_sin_datos' | 'frecuencia_esperada_s'>, ahora: number): { estado: EstadoConexion; segundos: number | null } {
  if (!e.ultimo_ts) return { estado: 'nunca', segundos: null };
  const t = Date.parse(e.ultimo_ts);
  const local = Number.isFinite(t) ? Math.max(0, Math.round((ahora - t) / 1000)) : null;
  const segundos = typeof e.segundos_sin_datos === 'number' && Number.isFinite(e.segundos_sin_datos) ? e.segundos_sin_datos : local;
  if (typeof e.sin_datos === 'boolean') return { estado: e.sin_datos || e.online === false ? 'sin_datos' : 'ok', segundos };
  const vencida = segundos !== null && segundos > Math.max(1, e.frecuencia_esperada_s || 60) * UMBRAL_FACTOR + UMBRAL_GRACIA_S;
  return { estado: !e.online || vencida ? 'sin_datos' : 'ok', segundos };
}
const ICONO_CONEXION: Record<EstadoConexion, string> = { ok: '🟢', sin_datos: '🟡', nunca: '⚪' };
const nAlarmas = (e: Pick<EstacionEstado, 'alarmas_abiertas'>): number => Number(e.alarmas_abiertas) || 0;

const SEVERIDAD: Record<string, string> = { critica: '🔴 CRÍTICA', alta: '🔴 ALTA', media: '🟠 MEDIA', baja: '🟡 BAJA', info: '⚪ INFO' };
const TIPO_BITACORA: Record<string, string> = { mantencion: 'Mantención', calibracion: 'Calibración', incidencia: 'Incidencia', soporte: 'Soporte', comando: 'Comando', sistema: 'Sistema' };
const ESTADO_BITACORA: Record<string, string> = { abierta: 'abierta', en_progreso: 'en progreso', resuelta: 'resuelta', cerrada: 'cerrada' };

// ---------------------------------------------------------------------------------------------- menús
export function vistaProyectos(proyectos: ProyectoDeUsuario[]): Vista {
  if (!proyectos.length) return { texto: 'No tienes proyectos asignados. Pide acceso al administrador de la plataforma.' };
  return {
    texto: 'Elige un proyecto:',
    teclado: proyectos.slice(0, 20).map((p) => [boton(`${p.nombre}${p.organizacion ? ` · ${p.organizacion}` : ''}`.slice(0, 60), d({ a: 'm', pid: p.id }))]),
  };
}

export function vistaMenu(c: Ctx, p: ProyectoDeUsuario, varios: boolean): Vista {
  const teclado: Teclado = [
    [boton('📊 Estado general', d({ a: 'pa', pid: c.pid })), boton('📍 Estaciones', d({ a: 'el', pid: c.pid, filtro: 't', pag: 0 }))],
    [boton('🔔 Alarmas abiertas', d({ a: 'al', pid: c.pid, estado: 'a', eid: 0 })), boton('⚙️ Motor de alarmas', d({ a: 'mo', pid: c.pid }))],
    [boton('⚖️ Gestión hídrica', d({ a: 'gh', pid: c.pid })), boton('📝 Bitácora', d({ a: 'bi', pid: c.pid, eid: 0 }))],
    ...(varios ? [[boton('🔁 Cambiar de proyecto', d({ a: 'pr' }))]] : []),
    ...(web(c, '/dashboard').length ? [web(c, '/dashboard')] : []),
  ];
  return { texto: `${p.nombre}${p.organizacion ? ` · ${p.organizacion}` : ''}\nTu rol: ${p.rol}\n\n¿Qué quieres consultar? También puedes escribir /buscar y parte del nombre de una estación.`, teclado };
}

export function vistaGestion(c: Ctx): Vista {
  return {
    texto: encabezado(c, '⚖️ Gestión hídrica'),
    teclado: [
      [boton('Saldo de derechos', d({ a: 'sd', pid: c.pid })), boton('Mediciones de terreno', d({ a: 'me', pid: c.pid }))],
      [boton('Aforos', d({ a: 'af', pid: c.pid, eid: 0 })), boton('Turnos', d({ a: 'tu', pid: c.pid }))],
      [menu(c.pid)],
    ],
  };
}

// ---------------------------------------------------------------------------------------------- estado general y estaciones
export function vistaPanel(c: Ctx, p: Panel): Vista {
  const k = { ok: 0, sin_datos: 0, nunca: 0 };
  for (const e of p.estaciones) k[conexionDe(e, c.ahora).estado]++;
  const alarmas = p.estaciones.reduce((n, e) => n + nAlarmas(e), 0);
  const lineas = [encabezado(c, '📊 Estado general'), ''];
  if (!p.estaciones.length) lineas.push('Este proyecto aún no tiene estaciones visibles para ti.');
  else {
    lineas.push(`${p.estaciones.length} ${p.estaciones.length === 1 ? 'estación' : 'estaciones'}:`, `🟢 ${k.ok} en línea`);
    if (k.sin_datos) lineas.push(`🟡 ${k.sin_datos} sin datos`);
    if (k.nunca) lineas.push(`⚪ ${k.nunca} sin transmitir nunca`);
    lineas.push(alarmas ? `🔔 ${alarmas} ${alarmas === 1 ? 'alarma abierta' : 'alarmas abiertas'}` : 'Sin alarmas abiertas.');
  }
  return {
    texto: lineas.join('\n'),
    teclado: [
      [boton('📍 Todas', d({ a: 'el', pid: c.pid, filtro: 't', pag: 0 })), boton(`🟡 Sin datos (${k.sin_datos + k.nunca})`, d({ a: 'el', pid: c.pid, filtro: 's', pag: 0 }))],
      [boton(`🔔 Con alarmas`, d({ a: 'el', pid: c.pid, filtro: 'a', pag: 0 })), boton('Alarmas abiertas', d({ a: 'al', pid: c.pid, estado: 'a', eid: 0 }))],
      [menu(c.pid)],
    ],
  };
}

const TITULO_FILTRO = { t: 'Estaciones', s: 'Estaciones sin datos', a: 'Estaciones con alarmas' } as const;
export function vistaEstaciones(c: Ctx, p: Panel, filtro: 't' | 's' | 'a', pag: number): Vista {
  const todas = p.estaciones.map((e) => ({ e, c: conexionDe(e, c.ahora) }));
  const lista = todas.filter((x) => (filtro === 't' ? true : filtro === 's' ? x.c.estado !== 'ok' : nAlarmas(x.e) > 0));
  const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  const pagina = Math.min(Math.max(0, pag), paginas - 1);
  const trozo = lista.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA);
  const texto = lista.length
    ? `${encabezado(c, `📍 ${TITULO_FILTRO[filtro]} (${lista.length})`)}\nElige una estación${paginas > 1 ? ` · página ${pagina + 1} de ${paginas}` : ''}:`
    : `${encabezado(c, `📍 ${TITULO_FILTRO[filtro]}`)}\n${filtro === 't' ? 'No hay estaciones visibles para ti.' : filtro === 's' ? 'Todas las estaciones están transmitiendo.' : 'Ninguna estación tiene alarmas abiertas.'}`;
  const navegacion = [
    ...(pagina > 0 ? [boton('‹ Anterior', d({ a: 'el', pid: c.pid, filtro, pag: pagina - 1 }))] : []),
    ...(pagina < paginas - 1 ? [boton('Siguiente ›', d({ a: 'el', pid: c.pid, filtro, pag: pagina + 1 }))] : []),
  ];
  return {
    texto,
    teclado: [
      ...trozo.map((x) => [boton(`${ICONO_CONEXION[x.c.estado]} ${limpiar(x.e.nombre, 30)}${nAlarmas(x.e) ? ` · 🔔${nAlarmas(x.e)}` : ''}`, d({ a: 'f', pid: c.pid, eid: x.e.id }))]),
      ...(navegacion.length ? [navegacion] : []),
      [boton('Todas', d({ a: 'el', pid: c.pid, filtro: 't', pag: 0 })), boton('Sin datos', d({ a: 'el', pid: c.pid, filtro: 's', pag: 0 })), boton('Con alarmas', d({ a: 'el', pid: c.pid, filtro: 'a', pag: 0 }))],
      [menu(c.pid)],
    ],
  };
}

export function vistaBusqueda(c: Ctx, b: Busqueda): Vista {
  if (!b.estaciones.length) return { texto: `${encabezado(c, `🔎 «${limpiar(b.q, 40)}»`)}\nNo encontré estaciones con ese nombre. Prueba con otra parte del nombre.`, teclado: [[menu(c.pid)]] };
  return {
    texto: `${encabezado(c, `🔎 «${limpiar(b.q, 40)}»`)}\n${b.estaciones.length === 10 ? 'Primeras 10 coincidencias' : `${b.estaciones.length} ${b.estaciones.length === 1 ? 'coincidencia' : 'coincidencias'}`}:`,
    teclado: [...b.estaciones.map((e) => [boton(limpiar(`${e.nombre}${e.activo_nombre && e.activo_nombre !== e.nombre ? ` · ${e.activo_nombre}` : ''}`, 40), d({ a: 'f', pid: c.pid, eid: e.id }))]), [menu(c.pid)]],
  };
}

/** Las variables visibles de la estación, en el orden de la web. Sin definición de variables se muestran los códigos tal cual. */
function variablesVisibles(e: Estacion): Array<{ def: DefVariable; valor: number | undefined }> {
  const valores = e.ultimos_valores ?? {};
  const defs = (e.variables ?? []).filter((v) => v.visible !== false).sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
  if (defs.length) return defs.map((v) => ({ def: v, valor: valores[v.codigo] }));
  return Object.entries(valores).map(([codigo, valor]) => ({ def: { codigo, nombre: codigo, unidad: '', decimales: 2, agregacion: 'avg' }, valor }));
}

export function vistaFicha(c: Ctx, e: Estacion): Vista {
  const k = conexionDe(e, c.ahora);
  const dga = e.unidad_origen === 'm3/s';
  const lineas = [`📍 ${limpiar(e.nombre, 60)}`, c.proyecto, ''];
  if (k.estado === 'nunca') lineas.push('⚪ Aún no ha transmitido datos.');
  else if (k.estado === 'ok') lineas.push(`🟢 En línea · último dato ${hace(e.ultimo_ts, c.ahora)} (${fechaHora(e.ultimo_ts, c.tz)})`);
  else lineas.push(`🟡 Sin datos hace ${duracion(k.segundos)} · último dato: ${fechaHora(e.ultimo_ts, c.tz)}`);
  const vars = variablesVisibles(e);
  if (k.estado !== 'nunca' && vars.length) {
    lineas.push('', k.estado === 'ok' ? 'Últimos valores:' : 'Últimos valores recibidos (pueden estar desactualizados):');
    for (const v of vars) lineas.push(`• ${etiquetaVariable(v.def)}: ${valorConUnidad(v.def, v.valor, dga)}`);
  }
  const n = nAlarmas(e);
  lineas.push('', n ? `🔔 ${n} ${n === 1 ? 'alarma abierta' : 'alarmas abiertas'}` : 'Sin alarmas abiertas.');
  return {
    texto: lineas.join('\n'),
    teclado: [
      [boton('💧 Extracción', d({ a: 'ex', pid: c.pid, eid: e.id })), boton('🔔 Alarmas', d({ a: 'al', pid: c.pid, estado: 'a', eid: e.id }))],
      [boton('📶 Conexión', d({ a: 'co', pid: c.pid, eid: e.id })), boton('📝 Bitácora', d({ a: 'bi', pid: c.pid, eid: e.id }))],
      ...(c.escribe ? [[boton('➕ Registrar', d({ a: 'rg', pid: c.pid, eid: e.id }))]] : []),
      ...(web(c, `/estaciones/${e.id}`).length ? [web(c, `/estaciones/${e.id}`)] : []),
      [boton('‹ Estaciones', d({ a: 'el', pid: c.pid, filtro: 't', pag: 0 })), menu(c.pid)],
    ],
  };
}

const PERIODOS: Array<[string, string]> = [['hoy', 'Hoy'], ['7d', 'Últimos 7 días'], ['mes', 'Este mes'], ['anio', 'Este año']];
export function vistaExtraccion(c: Ctx, nombre: string, eid: number, r: ResumenEstacion): Vista {
  const tz = r.timezone || c.tz;
  const lineas = [`💧 Extracción · ${limpiar(nombre, 50)}`, c.proyecto, ''];
  const con = PERIODOS.map(([k, t]) => [t, r.periodos?.[k]] as const).filter(([, p]) => p && p.total_m3 !== null && p.total_m3 !== undefined);
  if (!con.length) lineas.push('Esta estación no registra volumen (no tiene un totalizador en m³).');
  else for (const [titulo, p] of con) {
    const completo = p!.dias_periodo !== undefined && p!.dias_con_datos !== undefined && p!.dias_con_datos < p!.dias_periodo;
    lineas.push(`${titulo}: ${num(p!.total_m3, 0)} m³${p!.promedio_dia_m3 != null && (p!.dias_periodo ?? 1) > 1 ? ` · promedio ${num(p!.promedio_dia_m3, 0)} m³/día` : ''}${completo ? ` · con datos ${p!.dias_con_datos} de ${p!.dias_periodo} días` : ''}`);
  }
  lineas.push('', `Calculado desde la telemetría, en días de ${tz}.`);
  return { texto: lineas.join('\n'), teclado: [[boton('‹ Estación', d({ a: 'f', pid: c.pid, eid })), menu(c.pid)]] };
}

const TIPO_EVENTO: Record<string, string> = { offline: 'Sin datos', online: 'Volvió a transmitir', hueco: 'Hueco de datos', hueco_cerrado: 'Hueco cerrado', fuera_de_rango: 'Valor fuera de rango', reloj_desfasado: 'Reloj del equipo desfasado' };
export function vistaConexion(c: Ctx, e: Estacion, eventos: EventoEstacion[]): Vista {
  const k = conexionDe(e, c.ahora);
  const lineas = [`📶 Conexión · ${limpiar(e.nombre, 50)}`, c.proyecto, ''];
  lineas.push(k.estado === 'nunca' ? '⚪ Aún no ha transmitido datos.' : k.estado === 'ok' ? `🟢 En línea · último dato ${hace(e.ultimo_ts, c.ahora)}` : `🟡 Sin datos hace ${duracion(k.segundos)}`);
  if (k.estado !== 'nunca') lineas.push(`Último dato: ${fechaHora(e.ultimo_ts, c.tz)}`);
  lineas.push(`Frecuencia esperada: cada ${frecuencia(e.frecuencia_esperada_s)}`);
  if (eventos.length) {
    lineas.push('', 'Eventos recientes:');
    for (const ev of eventos.slice(0, 6)) lineas.push(`• ${fechaHoraCorta(ev.inicio, c.tz)} · ${TIPO_EVENTO[ev.tipo] ?? ev.tipo}${ev.fin ? ` (hasta ${fechaHoraCorta(ev.fin, c.tz)})` : ''}`);
  } else lineas.push('', 'Sin eventos de conexión registrados.');
  return { texto: lineas.join('\n'), teclado: [[boton('‹ Estación', d({ a: 'f', pid: c.pid, eid: e.id })), menu(c.pid)]] };
}

// ---------------------------------------------------------------------------------------------- alarmas
export function vistaAlarmas(c: Ctx, eventos: EventoAlarma[], o: { estado: 'a' | 'r'; eid: number; estacion?: string; resumen?: ResumenAlarmas }): Vista {
  const abiertas = o.estado === 'a';
  const donde = o.estacion ? ` · ${limpiar(o.estacion, 40)}` : '';
  const lineas = [encabezado(c, `🔔 Alarmas ${abiertas ? 'abiertas' : 'resueltas recientes'}${donde}`), ''];
  if (!eventos.length) lineas.push(abiertas ? 'No hay alarmas abiertas.' : 'No hay alarmas resueltas recientes.');
  else {
    for (const ev of eventos.slice(0, FILAS)) {
      const sev = SEVERIDAD[ev.severidad] ?? ev.severidad.toUpperCase();
      lineas.push(`${sev} · ${limpiar(ev.regla_nombre ?? 'Alarma', 50)}${o.eid ? '' : ev.estacion_nombre ? ` — ${limpiar(ev.estacion_nombre, 40)}` : ''}`);
      lineas.push(`   Disparada ${fechaHoraCorta(ev.disparado_en, c.tz)} · ${abiertas ? (ev.estado === 'acknowledged' ? `reconocida${ev.reconocido_por_nombre ? ` por ${limpiar(ev.reconocido_por_nombre, 30)}` : ''}` : 'sin reconocer') : `resuelta ${fechaHoraCorta(ev.resuelto_en, c.tz)}`}`);
    }
    if (eventos.length > FILAS) lineas.push('', `Mostrando las ${FILAS} más recientes de ${eventos.length}.`);
    else if (eventos.length === FILAS) lineas.push('', `Mostrando las ${FILAS} más recientes.`);
  }
  if (abiertas && o.resumen && !o.eid) lineas.push('', `${o.resumen.sin_reconocer} sin reconocer · ${o.resumen.disparos_24h} disparos en 24 h`);
  // Con la escritura habilitada (y rol que no sea de solo lectura) cada alarma abierta lleva su botón: reconocer si está sin reconocer, resolver si ya fue reconocida.
  const gestionar = abiertas && c.escribe
    ? eventos.slice(0, FILAS).map((ev) => [boton(`${ev.estado === 'acknowledged' ? '✍️ Resolver' : '👁 Reconocer'}: ${limpiar(ev.regla_nombre ?? 'Alarma', 28)}`, d({ a: 'av', pid: c.pid, evid: Number(ev.id) }))])
    : [];
  return {
    texto: lineas.join('\n'),
    teclado: [
      ...gestionar,
      [boton(abiertas ? 'Ver resueltas' : 'Ver abiertas', d({ a: 'al', pid: c.pid, estado: abiertas ? 'r' : 'a', eid: o.eid }))],
      ...(web(c, '/alarmas').length ? [web(c, '/alarmas')] : []),
      [...(o.eid ? [boton('‹ Estación', d({ a: 'f', pid: c.pid, eid: o.eid }))] : []), menu(c.pid)],
    ],
  };
}

/** Una alarma abierta con lo que se puede hacer: reconocer (si está sin reconocer) o resolver (solo después de reconocida). */
export function vistaAlarma(c: Ctx, ev: EventoAlarma, volver: number): Vista {
  const reconocida = ev.estado === 'acknowledged';
  const lineas = [encabezado(c, '🔔 Alarma'), '', `${SEVERIDAD[ev.severidad] ?? limpiar(ev.severidad, 12).toUpperCase()} · ${limpiar(ev.regla_nombre ?? 'Alarma', 60)}`];
  if (ev.estacion_nombre) lineas.push(`Estación: ${limpiar(ev.estacion_nombre, 40)}`);
  lineas.push(`Disparada ${fechaHoraCorta(ev.disparado_en, c.tz)}`);
  lineas.push(reconocida ? `Reconocida${ev.reconocido_por_nombre ? ` por ${limpiar(ev.reconocido_por_nombre, 30)}` : ''}${ev.reconocido_en ? ` ${fechaHoraCorta(ev.reconocido_en, c.tz)}` : ''}` : 'Sin reconocer.');
  const evid = Number(ev.id);
  return {
    texto: lineas.join('\n'),
    teclado: [
      ...(c.escribe ? [[reconocida ? boton('✍️ Resolver (con comentario)', d({ a: 'as', pid: c.pid, evid })) : boton('👁 Reconocer', d({ a: 'ak', pid: c.pid, evid }))]] : []),
      [boton('‹ Alarmas', d({ a: 'al', pid: c.pid, estado: 'a', eid: volver })), menu(c.pid)],
    ],
  };
}

const MOTIVO_MOTOR: Record<string, string> = {
  ok: 'Evaluando las mediciones con normalidad.',
  instancias_duplicadas: 'Hay más de un motor corriendo: las alarmas podrían duplicarse. Avisa a soporte.',
  mqtt_desconectado: 'El motor no está recibiendo mediciones (sin conexión con el broker). Avisa a soporte.',
  mediciones_sin_evaluar: 'Están llegando mediciones de este proyecto que el motor no está evaluando. Avisa a soporte.',
  latido_vencido: 'El motor dejó de reportar. Avisa a soporte.',
  sin_registro: 'No hay información del motor de alarmas. Avisa a soporte.',
};
export function vistaMotor(c: Ctx, m: EstadoMotor): Vista {
  const icono = m.estado === 'activo' ? '✅ Activo' : m.estado === 'degradado' ? '⚠️ Degradado' : '🔴 Sin conexión';
  const evaluada = m.ultima_evaluacion_proyecto_en ?? m.ultima_evaluacion_en;
  return {
    texto: [encabezado(c, '⚙️ Motor de alarmas'), '', icono, MOTIVO_MOTOR[m.motivo] ?? 'Estado sin detalle disponible.', ...(evaluada ? [`Última medición evaluada: ${fechaHora(evaluada, c.tz)} (${hace(evaluada, c.ahora)})`] : [])].join('\n'),
    teclado: [[menu(c.pid)]],
  };
}

// ---------------------------------------------------------------------------------------------- gestión hídrica
/** Del 1 de enero de hoy (en la zona del proyecto) a hoy: el período que se consulta. */
export function periodoDelAnio(ahora: number, tz: string): { desde: string; hasta: string } {
  const hasta = hoyEnZona(ahora, tz);
  return { desde: `${hasta.slice(0, 4)}-01-01`, hasta };
}

export function vistaSaldo(c: Ctx, s: Saldo): Vista {
  const lineas = [encabezado(c, `⚖️ Derechos de agua · saldo ${s.hasta.slice(0, 4)}`), `Del ${s.desde.split('-').reverse().join('-')} al ${s.hasta.split('-').reverse().join('-')}`, ''];
  if (!s.derechos.length) lineas.push('No hay derechos registrados que veas en este proyecto.');
  for (const x of s.derechos.slice(0, 6) as DerechoSaldo[]) {
    lineas.push(`• ${limpiar(x.activo_nombre, 40)}${x.titular ? ` (${limpiar(x.titular, 30)})` : ''}`);
    lineas.push(`  Autorizado ${x.autorizado_m3 === null ? 'sin dato' : `${num(x.autorizado_m3, 0)} m³`} · Extraído ${x.extraido_m3 === null ? 'sin dato' : `${num(x.extraido_m3, 0)} m³`}`);
    if (x.saldo_m3 !== null) lineas.push(`  Saldo ${num(x.saldo_m3, 0)} m³${x.uso_pct !== null ? ` · uso ${num(x.uso_pct, 1)} %` : ''}`);
    lineas.push(`  Fuente: ${limpiar(x.fuente, 40)}`);
    if ((x.horas_sobre_caudal ?? 0) > 0) lineas.push(`  ⚠️ ${x.horas_sobre_caudal} h sobre el caudal autorizado (${num(x.caudal_autorizado_ls, 1)} L/s)`);
  }
  if (s.derechos.length > 6) lineas.push('', `Mostrando 6 de ${s.derechos.length} derechos.`);
  lineas.push('', 'Calculado según la telemetría; no es un dato oficial de la DGA.');
  return { texto: lineas.join('\n'), teclado: [[boton('‹ Gestión hídrica', d({ a: 'gh', pid: c.pid })), menu(c.pid)]] };
}

export function vistaMediciones(c: Ctx, filas: MedicionManual[]): Vista {
  const lineas = [encabezado(c, '📏 Mediciones de terreno recientes'), ''];
  if (!filas.length) lineas.push('Sin mediciones registradas.');
  for (const m of filas.slice(0, FILAS)) lineas.push(`• ${fechaHoraCorta(m.fecha, c.tz)} · ${limpiar(m.activo_nombre, 30)}\n  ${limpiar(m.variable_nombre, 40)}: ${numExacto(m.valor)}${m.unidad ? ` ${m.unidad === 'm3' ? 'm³' : m.unidad}` : ''}`);
  return { texto: lineas.join('\n'), teclado: [[boton('‹ Gestión hídrica', d({ a: 'gh', pid: c.pid })), menu(c.pid)]] };
}

export function vistaAforos(c: Ctx, filas: Aforo[], o: { eid: number; estacion?: string }): Vista {
  const lineas = [encabezado(c, `🌊 Aforos recientes${o.estacion ? ` · ${limpiar(o.estacion, 40)}` : ''}`), ''];
  if (!filas.length) lineas.push('Sin aforos registrados.');
  for (const a of filas.slice(0, FILAS)) lineas.push(`• ${fechaHoraCorta(a.fecha, c.tz)}${o.eid ? '' : a.estacion_nombre ? ` · ${limpiar(a.estacion_nombre, 30)}` : ''}\n  Caudal ${numExacto(a.caudal_ls)} L/s${a.nivel_m != null ? ` · nivel ${numExacto(a.nivel_m)} m` : ''}${a.metodo ? ` · ${limpiar(a.metodo, 30)}` : ''}`);
  return { texto: lineas.join('\n'), teclado: [[boton(o.eid ? '‹ Estación' : '‹ Gestión hídrica', o.eid ? d({ a: 'f', pid: c.pid, eid: o.eid }) : d({ a: 'gh', pid: c.pid })), menu(c.pid)]] };
}

const ESTADO_TURNO: Record<string, string> = { en_curso: 'en curso', programado: 'programado', cerrado: 'cerrado' };
export function vistaTurnos(c: Ctx, filas: Turno[]): Vista {
  const lineas = [encabezado(c, '🕒 Turnos de entrega'), ''];
  if (!filas.length) lineas.push('Sin turnos registrados.');
  for (const t of filas.slice(0, FILAS)) lineas.push(`• ${limpiar(t.activo_nombre, 30)} · ${ESTADO_TURNO[t.estado] ?? t.estado}\n  ${fechaHoraCorta(t.inicio, c.tz)} → ${fechaHoraCorta(t.fin, c.tz)}${t.caudal_asignado_ls != null ? ` · asignado ${num(t.caudal_asignado_ls, 1)} L/s` : ''}${t.caudal_entregado_ls != null ? ` · entregado ${num(t.caudal_entregado_ls, 1)} L/s` : ''}`);
  return { texto: lineas.join('\n'), teclado: [[boton('‹ Gestión hídrica', d({ a: 'gh', pid: c.pid })), menu(c.pid)]] };
}

// ---------------------------------------------------------------------------------------------- bitácora
export function vistaBitacora(c: Ctx, filas: EntradaBitacora[], o: { eid: number; estacion?: string }): Vista {
  const lineas = [encabezado(c, `📝 Bitácora${o.estacion ? ` · ${limpiar(o.estacion, 40)}` : ''}`), ''];
  if (!filas.length) lineas.push('Sin entradas registradas.');
  for (const b of filas.slice(0, 6)) {
    lineas.push(`• ${fechaHoraCorta(b.fecha_evento, c.tz)} · ${TIPO_BITACORA[b.tipo] ?? limpiar(b.tipo, 20)}${o.eid ? '' : b.estacion_nombre ? ` · ${limpiar(b.estacion_nombre, 30)}` : ''}`);
    lineas.push(`  ${limpiar(b.titulo, 90)} (${ESTADO_BITACORA[b.estado] ?? limpiar(b.estado, 20)})`);
  }
  if (filas.length > 6) lineas.push('', 'Mostrando las 6 más recientes.');
  return {
    texto: lineas.join('\n'),
    teclado: [...(web(c, '/bitacora').length ? [web(c, '/bitacora')] : []), [...(o.eid ? [boton('‹ Estación', d({ a: 'f', pid: c.pid, eid: o.eid }))] : []), menu(c.pid)]],
  };
}

// ---------------------------------------------------------------------------------------------- errores
/** Un fallo de la plataforma → texto claro. Los errores 500 traen un código de referencia: se muestra para que soporte lo encuentre en el log. */
export function vistaError<T>(r: Extract<Resultado<T>, { ok: false }>, pid?: number): Vista {
  const volver: Teclado | undefined = pid ? [[menu(pid)]] : undefined;
  if (r.status === 403 && /no está vinculado/i.test(r.mensaje)) return { texto: SIN_VINCULO };
  if (r.status === 403) return { texto: 'No tienes acceso a eso con tu cuenta.', teclado: volver };
  if (r.status === 404) return { texto: 'No encontré eso: puede que ya no exista o que no esté en tu proyecto.', teclado: volver };
  if (r.status === 429) return { texto: 'Hay demasiadas solicitudes; espera un momento e inténtalo de nuevo.', teclado: volver };
  if (r.status === 400) return { texto: r.mensaje, teclado: volver };
  if (r.status === 401) return { texto: 'El asistente no está disponible por ahora. Avisa al administrador de la plataforma.', teclado: volver };
  return { texto: `No pude consultar la plataforma ahora. Intenta de nuevo en unos minutos.${r.referencia ? `\nSi el problema sigue, avisa a soporte con este código: ${r.referencia}` : ''}`, teclado: volver };
}

/** Todo texto que sale hacia Telegram pasa por aquí: acotado a lo que Telegram admite. */
export const final = (v: Vista): Vista => ({ ...v, texto: acotar(v.texto) });
