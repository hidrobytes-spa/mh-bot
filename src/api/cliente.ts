import { sinSecretos } from '../lib/logger.js';

export type Resultado<T> = { ok: true; data: T } | { ok: false; status: number; mensaje: string; /** código corto de un error 500 de mh-api (también queda en su log) */ referencia?: string };

// ---------------------------------------------------------------------------------------------------- lo que devuelve mh-api (solo los campos que se usan)
export interface ProyectoDeUsuario { id: number; nombre: string; organizacion?: string; modo?: string; timezone?: string; rol: string }
export interface Yo { usuario: { id: number; nombre: string }; /** id del vínculo vigente (cambia en cada desvinculación y revinculación) */ vinculo?: string | null; proyectos: ProyectoDeUsuario[] }

export interface EstacionEstado {
  id: number; nombre: string; activo_nombre?: string | null; ultimo_ts: string | null; ultimos_valores?: Record<string, number> | null; online: boolean | null;
  frecuencia_esperada_s: number; alarmas_abiertas: number | string; sin_datos?: boolean | null; segundos_sin_datos?: number | null; unidad_origen?: string | null;
}
export interface Panel { resumen: { total: number; online: number; offline: number; alarmas_abiertas: number; sin_datos: number }; estaciones: EstacionEstado[] }
export interface VariableEstacion { codigo: string; nombre: string; unidad: string; decimales: number; agregacion: string; visible?: boolean; orden?: number }
export interface Estacion extends EstacionEstado { activo_id?: number | null; variables?: VariableEstacion[] }
export interface Periodo { total_m3?: number | null; promedio_dia_m3?: number | null; dias_con_datos?: number; dias_periodo?: number }
export interface ResumenEstacion { timezone: string; periodos: Record<string, Periodo | undefined> }
export interface EventoEstacion { id: number | string; tipo: string; inicio: string; fin: string | null }
export interface ResumenAlarmas { reglas: number; reglas_activas: number; abiertos: number; sin_reconocer: number; disparos_24h: number; silencios: number }
export interface EventoAlarma {
  id: number | string; estado: string; severidad: string; disparado_en: string; reconocido_en?: string | null; resuelto_en?: string | null;
  regla_nombre?: string | null; estacion_nombre?: string | null; reconocido_por_nombre?: string | null;
}
export interface DerechoSaldo {
  derecho_id: number; activo_nombre: string; titular?: string | null; autorizado_m3: number | null; extraido_m3: number | null; saldo_m3: number | null; uso_pct: number | null;
  fuente: string; caudal_autorizado_ls?: number | null; caudal_max_observado_ls?: number | null; horas_sobre_caudal?: number;
}
export interface Saldo { desde: string; hasta: string; derechos: DerechoSaldo[] }
export interface EntradaBitacora { id: number | string; tipo: string; severidad?: string | null; estado: string; titulo: string; fecha_evento: string; estacion_nombre?: string | null; creado_por_nombre?: string | null }
export interface MedicionManual { id: number | string; fecha: string; activo_nombre: string; variable_nombre: string; unidad?: string | null; valor: number }
export interface Aforo { id: number | string; fecha: string; estacion_nombre?: string | null; nivel_m?: number | null; caudal_ls: number; metodo?: string | null; responsable?: string | null }
export interface Turno { id: number | string; activo_nombre: string; inicio: string; fin: string; estado: string; caudal_asignado_ls?: number | null; caudal_entregado_ls?: number | null }
export interface EstadoMotor { estado: string; motivo: string; ultima_evaluacion_en?: string | null; ultima_evaluacion_proyecto_en?: string | null; latido_en?: string | null }
export interface Busqueda { q: string; estaciones: Array<{ id: number; nombre: string; activo_nombre?: string | null }>; activos: Array<{ id: number; nombre: string; tipo?: string }> }

export interface OpcionesClienteApi {
  /** mh-api con el prefijo de versión (http://mh-api:3000/api/v1). */
  url: string;
  /** BOT_SERVICE_TOKEN. */
  token: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

/** Un id que viaja en una ruta: solo enteros positivos (nada que venga de un botón o del texto del usuario llega a la URL sin pasar por aquí). */
function entero(n: number, que: string): number {
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${que} inválido`);
  return n;
}
/** Identidad de la web: `w:<id de usuario>`. Los ids de Telegram son solo dígitos, así que nunca se confunden. */
export const esWeb = (actor: string): boolean => /^w:\d{1,18}$/.test(actor);
const qs = (o: Record<string, string | number | undefined>): string => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return p.length ? `?${p.join('&')}` : '';
};

/**
 * Único camino del bot hacia la plataforma: HTTP contra mh-api. No hay base de datos aquí.
 * Cada llamada en nombre de un usuario lleva `x-mh-actor: telegram:<id>`; mh-api resuelve quién es, qué puede ver y si la ruta está permitida.
 * El bot NUNCA envía usuarios, roles ni proyectos como identidad: solo el id de Telegram que le dio Telegram.
 * Consulta con GET y, con la escritura habilitada, CREA registros con POST (reconocer/resolver alarmas, bitácora, medición, aforo): todo de la lista blanca de
 * mh-api (services/botRutas.ts). No existe ningún PUT, PATCH ni DELETE: el asistente no edita ni elimina nada.
 */
export class ClienteApi {
  private readonly url: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly credencialesWeb = new Map<string, { valor: string; hasta: number }>();

  constructor(o: OpcionesClienteApi) {
    this.url = o.url.replace(/\/+$/, ''); this.token = o.token; this.timeoutMs = o.timeoutMs ?? 10_000; this.fetchFn = o.fetchFn ?? fetch;
  }

  private async llamar<T>(metodo: string, ruta: string, o: { actor?: string; cuerpo?: unknown } = {}): Promise<Resultado<T>> {
    const cab: Record<string, string> = { 'x-mh-service-token': this.token, accept: 'application/json' };
    if (o.actor) {
      // Telegram: el id que dio Telegram. Web: la credencial firmada por mh-api para ESA persona (el bot solo la reenvía; no puede fabricarla).
      const actor = esWeb(o.actor) ? this.credencialesWeb.get(o.actor)?.valor : `telegram:${o.actor}`;
      if (!actor) return { ok: false, status: 401, mensaje: 'no hay una credencial vigente para esta persona' };
      cab['x-mh-actor'] = actor;
    }
    if (o.cuerpo !== undefined) cab['content-type'] = 'application/json';
    let r: Response;
    try {
      r = await this.fetchFn(`${this.url}${ruta}`, { method: metodo, headers: cab, body: o.cuerpo === undefined ? undefined : JSON.stringify(o.cuerpo), signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (e) {
      return { ok: false, status: 0, mensaje: `sin conexión con la plataforma: ${sinSecretos((e as Error).message, [this.token])}` };
    }
    if (r.status === 204) return { ok: true, data: null as T };
    let j: unknown = null;
    try { j = await r.json(); } catch { /* cuerpo no JSON */ }
    if (!r.ok) {
      const c = (j ?? {}) as { error?: string; detalle?: unknown; referencia?: unknown };
      const d = Array.isArray(c.detalle) ? (c.detalle[0] as { mensaje?: string } | undefined)?.mensaje : undefined;
      return { ok: false, status: r.status, mensaje: d ?? c.error ?? `error ${r.status}`, ...(typeof c.referencia === 'string' ? { referencia: c.referencia } : {}) };
    }
    return { ok: true, data: j as T };
  }

  /** Guarda la credencial que mh-api emitió para esta persona de la web (`clave` = `w:<usuario>`). Caduca sola; cada pregunta trae una nueva. */
  fijarCredencialWeb(clave: string, valor: string, hasta: number): void {
    if (!esWeb(clave)) throw new Error('clave web inválida');
    if (this.credencialesWeb.size > 5000) this.credencialesWeb.clear();
    this.credencialesWeb.set(clave, { valor, hasta });
  }

  /** GET de lectura en nombre de un usuario de Telegram. Los ids ya vienen validados por quien arma la ruta. */
  private leer<T>(telegramId: string, ruta: string): Promise<Resultado<T>> { return this.llamar<T>('GET', ruta, { actor: telegramId }); }
  private p(proyectoId: number): string { return `/proyectos/${entero(proyectoId, 'proyecto')}`; }

  // ---- cuenta (fase 2)
  /** Canjea el código que el usuario generó en la web. Sin actor: todavía no hay vínculo. */
  vincular(codigo: string, telegramId: string): Promise<Resultado<{ ok: true; nombre: string }>> {
    return this.llamar('POST', '/bot/vincular', { cuerpo: { codigo, telegram_id: telegramId } });
  }
  yo(telegramId: string): Promise<Resultado<Yo>> { return this.llamar('GET', '/bot/yo', { actor: telegramId }); }
  desvincular(telegramId: string): Promise<Resultado<null>> { return this.llamar('POST', '/bot/desvincular', { actor: telegramId, cuerpo: {} }); }

  // ---- consultas (fase 4): todas son GET de la lista blanca de mh-api
  panel(t: string, pid: number) { return this.leer<Panel>(t, `${this.p(pid)}/estado`); }
  buscar(t: string, pid: number, texto: string) { return this.leer<Busqueda>(t, `${this.p(pid)}/buscar${qs({ q: texto })}`); }
  estacion(t: string, pid: number, eid: number) { return this.leer<Estacion>(t, `${this.p(pid)}/estaciones/${entero(eid, 'estación')}`); }
  resumenEstacion(t: string, pid: number, eid: number) { return this.leer<ResumenEstacion>(t, `${this.p(pid)}/estaciones/${entero(eid, 'estación')}/resumen`); }
  eventosEstacion(t: string, pid: number, eid: number) { return this.leer<EventoEstacion[]>(t, `${this.p(pid)}/estaciones/${entero(eid, 'estación')}/eventos`); }
  alarmasResumen(t: string, pid: number) { return this.leer<ResumenAlarmas>(t, `${this.p(pid)}/alarmas/resumen`); }
  alarmasEventos(t: string, pid: number, o: { estado: 'abiertos' | 'resueltos'; estacion?: number; limite: number }) {
    return this.leer<EventoAlarma[]>(t, `${this.p(pid)}/alarmas/eventos${qs({ estado: o.estado, estacion: o.estacion === undefined ? undefined : entero(o.estacion, 'estación'), limite: entero(o.limite, 'límite') })}`);
  }
  estadoMotor(t: string, pid: number) { return this.leer<EstadoMotor>(t, `${this.p(pid)}/alarmas/estado-motor`); }
  saldoDerechos(t: string, pid: number, desde: string, hasta: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) throw new Error('fecha inválida');
    return this.leer<Saldo>(t, `${this.p(pid)}/derechos/saldo${qs({ desde, hasta })}`);
  }
  bitacora(t: string, pid: number, o: { estacion?: number; limite: number }) {
    return this.leer<EntradaBitacora[]>(t, `${this.p(pid)}/bitacora${qs({ estacion: o.estacion === undefined ? undefined : entero(o.estacion, 'estación'), limite: entero(o.limite, 'límite') })}`);
  }
  mediciones(t: string, pid: number) { return this.leer<MedicionManual[]>(t, `${this.p(pid)}/mediciones`); }
  aforos(t: string, pid: number, estacion?: number) { return this.leer<Aforo[]>(t, `${this.p(pid)}/aforos${qs({ estacion: estacion === undefined ? undefined : entero(estacion, 'estación') })}`); }
  turnos(t: string, pid: number) { return this.leer<Turno[]>(t, `${this.p(pid)}/turnos`); }

  // ---- acciones con confirmación (fase 5): solo POST de creación o de cambio de estado de una alarma. mh-api exige BOT_ESCRITURA=true y los permisos del usuario.
  private escribir<T>(t: string, ruta: string, cuerpo: unknown): Promise<Resultado<T>> { return this.llamar<T>('POST', ruta, { actor: t, cuerpo }); }
  reconocer(t: string, pid: number, evid: number) { return this.escribir<EventoAlarma>(t, `${this.p(pid)}/alarmas/eventos/${entero(evid, 'evento')}/reconocer`, {}); }
  resolver(t: string, pid: number, evid: number, comentario: string) { return this.escribir<EventoAlarma>(t, `${this.p(pid)}/alarmas/eventos/${entero(evid, 'evento')}/resolver`, { comentario }); }
  crearBitacora(t: string, pid: number, d: { estacion_id: number; tipo: 'mantencion' | 'calibracion' | 'incidencia' | 'soporte'; titulo: string; descripcion?: string }) {
    return this.escribir<{ id: number | string }>(t, `${this.p(pid)}/bitacora`, { estacion_id: entero(d.estacion_id, 'estación'), tipo: d.tipo, titulo: d.titulo, ...(d.descripcion ? { descripcion: d.descripcion } : {}), visibilidad: 'publica' });
  }
  crearMedicion(t: string, pid: number, d: { activo_id: number; variable: string; fecha: string; valor: number }) {
    return this.escribir<{ id: number | string }>(t, `${this.p(pid)}/mediciones`, { activo_id: entero(d.activo_id, 'activo'), variable: d.variable, fecha: d.fecha, valor: d.valor });
  }
  crearAforo(t: string, pid: number, d: { estacion_id: number; fecha: string; caudal_ls: number; nivel_m?: number }) {
    return this.escribir<{ id: number | string }>(t, `${this.p(pid)}/aforos`, { estacion_id: entero(d.estacion_id, 'estación'), fecha: d.fecha, caudal_ls: d.caudal_ls, ...(d.nivel_m !== undefined ? { nivel_m: d.nivel_m } : {}) });
  }
}
