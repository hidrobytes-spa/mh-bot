import type { ClienteApi, ProyectoDeUsuario, Resultado, Yo } from '../api/cliente.js';
import { metricas } from '../lib/metricas.js';
import { interpretarAccion, type Accion } from './acciones.js';
import {
  final, periodoDelAnio, SIN_VINCULO, vistaAforos, vistaAlarmas, vistaBitacora, vistaBusqueda, vistaConexion, vistaError, vistaEstaciones, vistaExtraccion, vistaFicha,
  vistaGestion, vistaMediciones, vistaMenu, vistaMotor, vistaPanel, vistaProyectos, vistaSaldo, vistaTurnos, type Ctx, type Vista,
} from './vistas.js';
import { zonaValida } from './formato.js';


/** Las consultas que usa la navegación: todas son GET de la lista blanca de mh-api (ver ClienteApi). */
export type ApiConsultas = Pick<ClienteApi, 'yo' | 'panel' | 'buscar' | 'estacion' | 'resumenEstacion' | 'eventosEstacion' | 'alarmasResumen' | 'alarmasEventos' | 'estadoMotor'
  | 'saldoDerechos' | 'bitacora' | 'mediciones' | 'aforos' | 'turnos'>;

export interface OpcionesNavegador { api: ApiConsultas; ahora?: () => number; /** URL https de la web, para el botón «Abrir en la web» */ appUrl?: string }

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

  constructor(o: OpcionesNavegador) {
    this.ahora = o.ahora ?? Date.now; this.appUrl = o.appUrl;
    // Si la plataforma dice que este Telegram ya no está vinculado (el usuario lo desvinculó desde la web), se olvida la caché de sus proyectos: la siguiente consulta
    // vuelve a preguntar y no sigue mostrando un menú que ya no corresponde.
    const a = o.api;
    // Cada método se busca en `a` al LLAMARLO (no al construir): así lo que se cambie después en `a` también se respeta.
    const olvidar = <K extends Exclude<keyof ApiConsultas, 'yo'>>(k: K) => async (t: string, ...x: unknown[]) => {
      const r = await (a[k] as unknown as (t: string, ...x: unknown[]) => Promise<Resultado<unknown>>)(t, ...x);
      if (esSinVinculo(r)) { this.cacheYo.delete(t); this.activos.delete(t); }
      return r;
    };
    this.api = {
      yo: (t: string) => a.yo(t), panel: olvidar('panel'), buscar: olvidar('buscar'), estacion: olvidar('estacion'), resumenEstacion: olvidar('resumenEstacion'), eventosEstacion: olvidar('eventosEstacion'),
      alarmasResumen: olvidar('alarmasResumen'), alarmasEventos: olvidar('alarmasEventos'), estadoMotor: olvidar('estadoMotor'), saldoDerechos: olvidar('saldoDerechos'), bitacora: olvidar('bitacora'),
      mediciones: olvidar('mediciones'), aforos: olvidar('aforos'), turnos: olvidar('turnos'),
    } as unknown as ApiConsultas;
  }

  private async yo(t: string): Promise<Resultado<Yo>> {
    const c = this.cacheYo.get(t);
    if (c && c.hasta > this.ahora()) return { ok: true, data: c.yo };
    const r = await this.api.yo(t);
    if (r.ok) { this.cacheYo.set(t, { yo: r.data, hasta: this.ahora() + TTL_YO_MS }); if (this.cacheYo.size > 5000) this.cacheYo.clear(); }
    else this.cacheYo.delete(t);
    return r;
  }

  /** Ante un 403 de /bot/yo el Telegram no está (o ya no está) vinculado; el resto de los errores se explican con vistaError. */
  private errorYo(r: Extract<Resultado<Yo>, { ok: false }>): Vista { return r.status === 403 ? { texto: SIN_VINCULO } : final(vistaError(r)); }

  private elegir(t: string, pid: number): void { this.activos.set(t, { pid, hasta: this.ahora() + TTL_ACTIVO_MS }); if (this.activos.size > 5000) this.activos.clear(); }

  private async contexto(t: string, pid: number): Promise<{ ok: true; c: Ctx; p: ProyectoDeUsuario; varios: boolean } | { ok: false; vista: Vista }> {
    const r = await this.yo(t);
    if (!r.ok) return { ok: false, vista: this.errorYo(r) };
    const p = r.data.proyectos.find((x) => x.id === pid);
    if (!p) return { ok: false, vista: { texto: 'No tienes acceso a ese proyecto con tu cuenta.', teclado: [[{ texto: 'Elegir proyecto', datos: 'pr' }]] } };
    return { ok: true, p, varios: r.data.proyectos.length > 1, c: { pid, proyecto: p.nombre, tz: zonaValida(p.timezone), ahora: this.ahora(), appUrl: this.appUrl } };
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
      case 'bi': {
        const [r, nombre] = await Promise.all([this.api.bitacora(t, pid, { estacion: a.eid || undefined, limite: 7 }), nombreEstacion(a.eid)]);
        return final(r.ok ? vistaBitacora(c, r.data, { eid: a.eid, estacion: nombre }) : vistaError(r, pid));
      }
    }
  }
}
