import type { ClienteApi, ProyectoDeUsuario, Resultado, Yo } from '../api/cliente.js';
import { metricas } from '../lib/metricas.js';
import { interpretarAccion, type Accion } from './acciones.js';
import {
  final, periodoDelAnio, SIN_VINCULO, vistaAforos, vistaAlarmas, vistaBitacora, vistaBusqueda, vistaConexion, vistaError, vistaEstaciones, vistaExtraccion, vistaFicha,
  vistaAlarma, vistaGestion, vistaMediciones, vistaMenu, vistaMotor, vistaPanel, vistaProyectos, vistaSaldo, vistaTurnos, type Ctx, type Vista,
} from './vistas.js';
import { zonaValida } from './formato.js';
import { Escritura, type ApiEscritura, type VariableMedicion } from './escritura.js';
import type { EventoAlarma } from '../api/cliente.js';


/** Las consultas que usa la navegación: todas son GET de la lista blanca de mh-api (ver ClienteApi). */
export type ApiConsultas = Pick<ClienteApi, 'yo' | 'panel' | 'buscar' | 'estacion' | 'resumenEstacion' | 'eventosEstacion' | 'alarmasResumen' | 'alarmasEventos' | 'estadoMotor'
  | 'saldoDerechos' | 'bitacora' | 'mediciones' | 'aforos' | 'turnos'>;

export interface OpcionesNavegador {
  api: ApiConsultas;
  /** Acciones con confirmación (fase 5). Sin esto el bot solo consulta: ninguna vista ofrece botones de acción. Se pasa solo con BOT_ESCRITURA=true. */
  escritura?: ApiEscritura;
  ahora?: () => number;
  /** URL https de la web, para el botón «Abrir en la web» */
  appUrl?: string;
}

const TTL_ACTIVO_MS = 12 * 3_600_000;
const TTL_YO_MS = 60_000;
const FILAS = 8;

export { SIN_VINCULO };

/** ¿Es el 403 de «este Telegram ya no (o todavía no) está vinculado»? Es distinto del 403 de falta de permiso sobre algo concreto. */
const esSinVinculo = (r: Resultado<unknown>): boolean => !r.ok && r.status === 403 && /no está vinculado/i.test(r.mensaje);

/**
 * Navegación por menús y botones de SOLO LECTURA. No guarda el estado de la conversación: cada botón lleva lo necesario (ver acciones.ts); lo único en memoria
 * es el proyecto que el usuario eligió por última vez (para los comandos de texto, 12 h) y una caché de 60 s de sus proyectos. Un reinicio solo obliga a elegir de nuevo.
 * Quién puede ver qué lo decide mh-api en cada llamada: aquí un id «adivinado» o forzado en un botón recibe un 403 y se muestra tal cual.
 */
export class Navegador {
  private readonly activos = new Map<string, { pid: number; hasta: number }>();
  private readonly cacheYo = new Map<string, { yo: Yo; hasta: number }>();
  private readonly ahora: () => number;
  private readonly api: ApiConsultas;
  private readonly appUrl?: string;
  private readonly esc?: Escritura;

  constructor(o: OpcionesNavegador) {
    this.ahora = o.ahora ?? Date.now; this.appUrl = o.appUrl;
    const w = o.escritura;
    if (w) {
      this.esc = new Escritura({
        ahora: this.ahora, alDesvincular: (t) => { this.cacheYo.delete(t); this.activos.delete(t); },
        quien: (t) => this.yoFresco(t),
        api: {   // perezoso, como las consultas: lo que se cambie después en `w` también se respeta
          reconocer: (...x) => w.reconocer(...x), resolver: (...x) => w.resolver(...x), crearBitacora: (...x) => w.crearBitacora(...x),
          crearMedicion: (...x) => w.crearMedicion(...x), crearAforo: (...x) => w.crearAforo(...x),
        },
      });
    }
    // Si la plataforma dice que este Telegram ya no está vinculado (el usuario lo desvinculó desde la web), se olvida la caché de sus proyectos: la siguiente consulta
    // vuelve a preguntar y no sigue mostrando un menú que ya no corresponde.
    const a = o.api;
    // Cada método se busca en `a` al LLAMARLO (no al construir): así lo que se cambie después en `a` también se respeta.
    const olvidar = <K extends Exclude<keyof ApiConsultas, 'yo'>>(k: K) => async (t: string, ...x: unknown[]) => {
      const r = await (a[k] as unknown as (t: string, ...x: unknown[]) => Promise<Resultado<unknown>>)(t, ...x);
      if (esSinVinculo(r)) { this.cacheYo.delete(t); this.activos.delete(t); this.esc?.cancelarTodo(t); }
      return r;
    };
    this.api = {
      yo: (t: string) => a.yo(t), panel: olvidar('panel'), buscar: olvidar('buscar'), estacion: olvidar('estacion'), resumenEstacion: olvidar('resumenEstacion'), eventosEstacion: olvidar('eventosEstacion'),
      alarmasResumen: olvidar('alarmasResumen'), alarmasEventos: olvidar('alarmasEventos'), estadoMotor: olvidar('estadoMotor'), saldoDerechos: olvidar('saldoDerechos'), bitacora: olvidar('bitacora'),
      mediciones: olvidar('mediciones'), aforos: olvidar('aforos'), turnos: olvidar('turnos'),
    } as unknown as ApiConsultas;
  }

  /** Consulta fresca (sin caché): la usa la confirmación de una acción. Mantiene la caché al día. */
  private async yoFresco(t: string): Promise<Resultado<Yo>> {
    const r = await this.api.yo(t);
    if (r.ok) this.cacheYo.set(t, { yo: r.data, hasta: this.ahora() + TTL_YO_MS }); else this.cacheYo.delete(t);
    return r;
  }

  private async yo(t: string): Promise<Resultado<Yo>> {
    const c = this.cacheYo.get(t);
    if (c && c.hasta > this.ahora()) return { ok: true, data: c.yo };
    const r = await this.api.yo(t);
    // Otra cuenta o un vínculo nuevo con el mismo Telegram: lo que estuviera a medias (confirmaciones, diálogos) deja de valer.
    if (c && r.ok && (c.yo.usuario.id !== r.data.usuario.id || (c.yo.vinculo ?? null) !== (r.data.vinculo ?? null))) this.esc?.cancelarTodo(t);
    if (!r.ok && r.status === 403) this.esc?.cancelarTodo(t);
    if (r.ok) { this.cacheYo.set(t, { yo: r.data, hasta: this.ahora() + TTL_YO_MS }); if (this.cacheYo.size > 5000) this.cacheYo.clear(); }
    else this.cacheYo.delete(t);
    return r;
  }

  /** Ante un 403 de /bot/yo el Telegram no está (o ya no está) vinculado; el resto de los errores se explican con vistaError. */
  private errorYo(r: Extract<Resultado<Yo>, { ok: false }>): Vista { return r.status === 403 ? { texto: SIN_VINCULO } : final(vistaError(r)); }

  private elegir(t: string, pid: number): void { this.activos.set(t, { pid, hasta: this.ahora() + TTL_ACTIVO_MS }); if (this.activos.size > 5000) this.activos.clear(); }

  private async contexto(t: string, pid: number): Promise<{ ok: true; c: Ctx; p: ProyectoDeUsuario; varios: boolean; yo: Yo } | { ok: false; vista: Vista }> {
    const r = await this.yo(t);
    if (!r.ok) return { ok: false, vista: this.errorYo(r) };
    const p = r.data.proyectos.find((x) => x.id === pid);
    if (!p) return { ok: false, vista: { texto: 'No tienes acceso a ese proyecto con tu cuenta.', teclado: [[{ texto: 'Elegir proyecto', datos: 'pr' }]] } };
    return { ok: true, p, yo: r.data, varios: r.data.proyectos.length > 1, c: { pid, proyecto: p.nombre, tz: zonaValida(p.timezone), ahora: this.ahora(), appUrl: this.appUrl, escribe: !!this.esc && p.rol !== 'lector' } };
  }

  /** Proyecto sobre el que actúa un comando de texto: el único que tiene, o el último que eligió; si hay varios y no eligió, se lo pregunta. */
  private async proyectoDeComando(t: string): Promise<{ pid: number } | { vista: Vista }> {
    const r = await this.yo(t);
    if (!r.ok) return { vista: this.errorYo(r) };
    const ps = r.data.proyectos;
    if (!ps.length) return { vista: vistaProyectos(ps) };
    if (ps.length === 1) return { pid: ps[0].id };
    const a = this.activos.get(t);
    if (a && a.hasta > this.ahora() && ps.some((p) => p.id === a.pid)) return { pid: a.pid };
    return { vista: { ...vistaProyectos(ps), texto: 'Tienes varios proyectos. Elige uno:' } };
  }

  // ------------------------------------------------------------------------------------------ asistente de texto libre (fase 6)
  /** Las consultas de solo lectura (con el olvido de la caché si la cuenta se desvincula): las únicas que usan las herramientas del asistente. */
  get consultas(): ApiConsultas { return this.api; }

  /** Quién es la persona y sobre qué proyecto habla (el único o el último que eligió). Sin vínculo o sin proyecto elegido → la vista que lo explica. */
  async paraAsistente(t: string): Promise<{ ok: true; pid: number; c: Ctx } | { ok: false; vista: Vista }> {
    const p = await this.proyectoDeComando(t);
    if ('vista' in p) return { ok: false, vista: final(p.vista) };
    const x = await this.contexto(t, p.pid);
    if (!x.ok) return { ok: false, vista: final(x.vista) };
    return { ok: true, pid: p.pid, c: x.c };
  }

  /** Igual, para la web: el proyecto ya viene dado (mh-api lo validó) y `t` es la identidad web (`w:<usuario>`). Sin acceso al proyecto → el motivo en texto. */
  async paraAsistenteWeb(t: string, pid: number): Promise<{ ok: true; pid: number; c: Ctx } | { ok: false; texto: string }> {
    const x = await this.contexto(t, pid);
    if (!x.ok) return { ok: false, texto: x.vista.texto };
    return { ok: true, pid, c: x.c };
  }

  // ------------------------------------------------------------------------------------------ diálogos de las acciones (fase 5)
  /** Texto que no es un comando: si hay una acción a medias (comentario, título, valor…) es la respuesta a lo que se pidió; si no, `null`. */
  texto(t: string, texto: string): Vista | null { const v = this.esc?.texto(t, texto); return v ? final(v) : null; }
  /** Abandona lo que esté a medias. Devuelve si había algo. */
  cancelarTodo(t: string): boolean { return this.esc?.cancelarTodo(t) ?? false; }

  /** Una alarma abierta por su id (la lista blanca de la API no tiene «una sola alarma»: se busca entre las abiertas). */
  private async eventoAbierto(t: string, pid: number, evid: number): Promise<Resultado<EventoAlarma | undefined>> {
    const r = await this.api.alarmasEventos(t, pid, { estado: 'abiertos', limite: 50 });
    return r.ok ? { ok: true, data: r.data.find((e) => Number(e.id) === evid) } : r;
  }

  // ------------------------------------------------------------------------------------------ comandos de texto
  /** `null` = no es un comando de consulta (lo atiende comandos.ts). */
  async comando(comando: string, argumento: string, t: string): Promise<Vista | null> {
    switch (comando) {
      case 'menu': case 'menú': case 'inicio': {
        const p = await this.proyectoDeComando(t);
        return 'vista' in p ? p.vista : this.accion({ a: 'm', pid: p.pid }, t);
      }
      case 'proyecto': case 'proyectos': {
        const r = await this.yo(t);
        if (!r.ok) return this.errorYo(r);
        return r.data.proyectos.length === 1 ? this.accion({ a: 'm', pid: r.data.proyectos[0].id }, t) : vistaProyectos(r.data.proyectos);
      }
      case 'panel': return this.conProyecto(t, (pid) => ({ a: 'pa', pid }));
      case 'alarmas': return this.conProyecto(t, (pid) => ({ a: 'al', pid, estado: 'a', eid: 0 }));
      case 'derechos': return this.conProyecto(t, (pid) => ({ a: 'sd', pid }));
      case 'bitacora': case 'bitácora': return this.conProyecto(t, (pid) => ({ a: 'bi', pid, eid: 0 }));
      case 'motor': return this.conProyecto(t, (pid) => ({ a: 'mo', pid }));
      case 'buscar': return this.buscar(t, argumento);
      default: return null;
    }
  }

  private async conProyecto(t: string, f: (pid: number) => Accion): Promise<Vista> {
    const p = await this.proyectoDeComando(t);
    return 'vista' in p ? p.vista : this.accion(f(p.pid), t);
  }

  private async buscar(t: string, texto: string): Promise<Vista> {
    const q = texto.trim();
    if (q.length < 2) return { texto: 'Escribe parte del nombre de la estación, por ejemplo: /buscar pozo 3' };
    const p = await this.proyectoDeComando(t);
    if ('vista' in p) return p.vista;
    const x = await this.contexto(t, p.pid);
    if (!x.ok) return x.vista;
    this.elegir(t, p.pid);
    const r = await this.api.buscar(t, p.pid, q.slice(0, 60));
    return final(r.ok ? vistaBusqueda(x.c, r.data) : vistaError(r, p.pid));
  }

  // ------------------------------------------------------------------------------------------ botones
  /** Un botón pulsado. Lo que no sea exactamente una acción conocida no se interpreta ni se reenvía. */
  async boton(datos: string | undefined, t: string): Promise<Vista> {
    const a = interpretarAccion(datos);
    if (!a) { metricas.inc('botones_invalidos'); return { texto: 'Esa opción ya no está disponible. Escribe /menu para empezar de nuevo.' }; }
    return this.accion(a, t);
  }

  async accion(a: Accion, t: string): Promise<Vista> {
    metricas.inc(`accion_${a.a}`);
    // Confirmar / cancelar una acción pendiente: no llevan proyecto (el id corto de un solo uso la identifica y la liga al usuario).
    if (a.a === 'cf' || a.a === 'cx') {
      if (!this.esc) return { texto: 'Por ahora el asistente solo consulta: las acciones desde Telegram no están habilitadas.' };
      return final(a.a === 'cf' ? await this.esc.confirmar(t, a.id) : this.esc.cancelar(t, a.id));
    }
    this.esc?.cancelarTodo(t);   // navegar a otra pantalla abandona lo que estuviera a medias
    if (a.a === 'pr') {
      const r = await this.yo(t);
      return r.ok ? final(vistaProyectos(r.data.proyectos)) : this.errorYo(r);
    }
    const x = await this.contexto(t, a.pid);
    if (!x.ok) return x.vista;
    const { c, p, varios } = x;
    const pid = a.pid;
    const nombreEstacion = async (eid: number): Promise<string | undefined> => (eid ? (await this.api.estacion(t, pid, eid).then((r) => (r.ok ? r.data.nombre : undefined))) : undefined);

    switch (a.a) {
      case 'm': this.elegir(t, pid); return final(vistaMenu(c, p, varios));
      case 'gh': return final(vistaGestion(c));
      case 'pa': { const r = await this.api.panel(t, pid); return final(r.ok ? vistaPanel(c, r.data) : vistaError(r, pid)); }
      case 'el': { const r = await this.api.panel(t, pid); return final(r.ok ? vistaEstaciones(c, r.data, a.filtro, a.pag) : vistaError(r, pid)); }
      case 'f': { const r = await this.api.estacion(t, pid, a.eid); return final(r.ok ? vistaFicha(c, r.data) : vistaError(r, pid)); }
      case 'ex': {
        const [e, s] = await Promise.all([this.api.estacion(t, pid, a.eid), this.api.resumenEstacion(t, pid, a.eid)]);
        if (!e.ok) return final(vistaError(e, pid));
        return final(s.ok ? vistaExtraccion(c, e.data.nombre, a.eid, s.data) : vistaError(s, pid));
      }
      case 'co': {
        const [e, ev] = await Promise.all([this.api.estacion(t, pid, a.eid), this.api.eventosEstacion(t, pid, a.eid)]);
        if (!e.ok) return final(vistaError(e, pid));
        return final(vistaConexion(c, e.data, ev.ok ? ev.data : []));   // sin el historial igual se muestra el estado actual
      }
      case 'al': {
        const [ev, resumen, nombre] = await Promise.all([
          this.api.alarmasEventos(t, pid, { estado: a.estado === 'a' ? 'abiertos' : 'resueltos', estacion: a.eid || undefined, limite: FILAS }),
          a.estado === 'a' && !a.eid ? this.api.alarmasResumen(t, pid) : Promise.resolve(null),
          nombreEstacion(a.eid),
        ]);
        if (!ev.ok) return final(vistaError(ev, pid));
        return final(vistaAlarmas(c, ev.data, { estado: a.estado, eid: a.eid, estacion: nombre, resumen: resumen && resumen.ok ? resumen.data : undefined }));
      }
      case 'mo': { const r = await this.api.estadoMotor(t, pid); return final(r.ok ? vistaMotor(c, r.data) : vistaError(r, pid)); }
      case 'sd': {
        const { desde, hasta } = periodoDelAnio(this.ahora(), c.tz);
        const r = await this.api.saldoDerechos(t, pid, desde, hasta);
        return final(r.ok ? vistaSaldo(c, r.data) : vistaError(r, pid));
      }
      case 'me': { const r = await this.api.mediciones(t, pid); return final(r.ok ? vistaMediciones(c, r.data) : vistaError(r, pid)); }
      case 'tu': { const r = await this.api.turnos(t, pid); return final(r.ok ? vistaTurnos(c, r.data) : vistaError(r, pid)); }
      case 'af': {
        const [r, nombre] = await Promise.all([this.api.aforos(t, pid, a.eid || undefined), nombreEstacion(a.eid)]);
        return final(r.ok ? vistaAforos(c, r.data, { eid: a.eid, estacion: nombre }) : vistaError(r, pid));
      }
      case 'av': case 'ak': case 'as': case 'rg': case 'rb': case 'rm': case 'ra': return final(await this.accionEscritura(a, t, { c, p, yo: x.yo }));
      case 'bi': {
        const [r, nombre] = await Promise.all([this.api.bitacora(t, pid, { estacion: a.eid || undefined, limite: 7 }), nombreEstacion(a.eid)]);
        return final(r.ok ? vistaBitacora(c, r.data, { eid: a.eid, estacion: nombre }) : vistaError(r, pid));
      }
    }
  }

  /** Acciones que crean registros o cambian el estado de una alarma. Cada una termina en una pantalla de confirmación; aquí no se ejecuta nada. */
  private async accionEscritura(a: Extract<Accion, { a: 'av' | 'ak' | 'as' | 'rg' | 'rb' | 'rm' | 'ra' }>, t: string, x: { c: Ctx; p: ProyectoDeUsuario; yo: Yo }): Promise<Vista> {
    const { c, p } = x; const pid = a.pid;
    const aMenu = [[{ texto: '‹ Menú', datos: `m:${pid}` }]];
    if (!this.esc) return { texto: 'Por ahora el asistente solo consulta: las acciones desde Telegram no están habilitadas.', teclado: aMenu };
    if (p.rol === 'lector') return { texto: 'Tu rol en este proyecto es de solo lectura: puedes consultar, pero no reconocer, resolver ni registrar.', teclado: aMenu };
    const marco = { pid, proyecto: c.proyecto, tz: c.tz, uid: x.yo.usuario.id, vinculo: x.yo.vinculo ?? null };

    if (a.a === 'av' || a.a === 'ak' || a.a === 'as') {
      const r = await this.eventoAbierto(t, pid, a.evid);
      if (!r.ok) return vistaError(r, pid);
      const ev = r.data;
      if (!ev) return { texto: 'Esa alarma ya no está abierta (otra persona pudo haberla resuelto). No se hizo ningún cambio.', teclado: [[{ texto: '‹ Alarmas', datos: `al:${pid}:a:0` }]] };
      const volver = `av:${pid}:${a.evid}`;
      if (a.a === 'av') return vistaAlarma(c, ev, 0);
      if (a.a === 'ak') {
        if (ev.estado !== 'triggered') return { texto: 'Esa alarma ya fue reconocida. Si corresponde, puedes resolverla.', teclado: [[{ texto: '‹ Alarma', datos: volver }]] };
        return this.esc.confirmarReconocer(t, marco, ev, volver);
      }
      if (ev.estado !== 'acknowledged') return { texto: 'Primero hay que reconocer la alarma; después se puede resolver.', teclado: [[{ texto: '‹ Alarma', datos: volver }]] };
      return this.esc.pedirComentarioResolver(t, marco, ev, volver);
    }

    // Registros en una estación (que sea visible para el usuario lo decide mh-api al consultarla)
    const e = await this.api.estacion(t, pid, a.eid);
    if (!e.ok) return vistaError(e, pid);
    const variable: VariableMedicion = p.modo === 'casub' ? 'nivel_freatico' : 'cloro_residual';
    switch (a.a) {
      case 'rg': return this.esc.menuRegistro(marco, a.eid, e.data.nombre, variable, !!e.data.activo_id);
      case 'rb': return this.esc.pedirTituloBitacora(t, marco, a.eid, e.data.nombre, a.tipo);
      case 'rm':
        if (!e.data.activo_id) return { texto: 'Esta estación no está asociada a un activo: no se puede registrar una medición de terreno aquí.', teclado: [[{ texto: '‹ Estación', datos: `f:${pid}:${a.eid}` }]] };
        return this.esc.pedirValorMedicion(t, marco, a.eid, e.data.activo_id, e.data.nombre, variable);
      case 'ra': return this.esc.pedirCaudalAforo(t, marco, a.eid, e.data.nombre);
    }
  }
}
