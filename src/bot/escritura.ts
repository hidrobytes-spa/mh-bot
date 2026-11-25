import { randomBytes } from 'node:crypto';
import type { ClienteApi, EventoAlarma, Resultado, Yo } from '../api/cliente.js';
import { metricas } from '../lib/metricas.js';
import type { Teclado } from '../telegram/tipos.js';
import { datos as d, type TipoBitacora } from './acciones.js';
import { fechaHoraCorta, limpiar, numExacto } from './formato.js';
import { SIN_VINCULO, vistaError, type Ctx, type Vista } from './vistas.js';

/**
 * Acciones desde el chat (fase 5): SOLO crear registros y reconocer/resolver alarmas. No hay edición ni eliminación: el cliente de mh-api no tiene cómo pedirlas.
 *
 * Cómo se hace seguro:
 *  · Nada se ejecuta al primer toque: cada acción termina en una pantalla con lo que se va a hacer y [Confirmar] / [Cancelar].
 *  · La confirmación es de UN solo uso y queda ligada al usuario de Telegram que la pidió: se retira de la memoria ANTES de llamar a mh-api, así un doble toque
 *    o un callback repetido no duplica nada. Vence a los 10 minutos. Un reinicio del bot la pierde (y no ejecuta nada): se vuelve a pedir.
 *  · Los datos que escribe la persona (comentario, título, valores) se validan aquí solo para ayudar; quien decide es mh-api, que valida todo otra vez,
 *    aplica los permisos y restricciones de ese usuario y marca el registro como hecho vía Telegram.
 *  · Si no se sabe si la acción se hizo (sin respuesta, error 5xx), se dice y se pide revisar en la web antes de repetir: nunca se reintenta sola.
 */
export type ApiEscritura = Pick<ClienteApi, 'reconocer' | 'resolver' | 'crearBitacora' | 'crearMedicion' | 'crearAforo'>;

const TTL_PENDIENTE_MS = 10 * 60_000;
const TTL_DIALOGO_MS = 10 * 60_000;
const MAX_USUARIOS = 5000;

export const TIPO_BITACORA_TEXTO: Record<TipoBitacora, string> = { mantencion: 'Mantención', calibracion: 'Calibración', incidencia: 'Incidencia', soporte: 'Soporte' };
export const VARIABLE_MEDICION = {
  nivel_freatico: { nombre: 'Nivel freático (profundidad al agua)', unidad: 'm' },
  cloro_residual: { nombre: 'Cloro libre residual', unidad: 'mg/L' },
} as const;
export type VariableMedicion = keyof typeof VARIABLE_MEDICION;

/** Dónde y quién: el proyecto, y la cuenta y el vínculo de Telegram vigentes cuando se empezó (se comparan de nuevo al confirmar). */
type Marco = Pick<Ctx, 'pid' | 'proyecto' | 'tz'> & { uid: number; vinculo: string | null };

type Accion =
  | { k: 'rec'; evid: number }
  | { k: 'res'; evid: number; comentario: string }
  | { k: 'bit'; eid: number; tipo: TipoBitacora; titulo: string; descripcion?: string }
  | { k: 'med'; activoId: number; variable: VariableMedicion; valor: number }
  | { k: 'afo'; eid: number; caudal: number; nivel?: number };

interface Pendiente { t: string; m: Marco; accion: Accion; resumen: string[]; volver: string; hasta: number }

type Dialogo = { t: string; m: Marco; hasta: number; volver: string } & (
  | { tipo: 'resolver'; evid: number; titulo: string }
  | { tipo: 'bitacora'; eid: number; estacion: string; tipoB: TipoBitacora; paso: 'titulo' | 'descripcion'; titulo?: string }
  | { tipo: 'medicion'; activoId: number; estacion: string; variable: VariableMedicion }
  | { tipo: 'aforo'; eid: number; estacion: string; paso: 'caudal' | 'nivel'; caudal?: number; avisoCaudal?: string[] }
);

type SinTiempo<T> = T extends unknown ? Omit<T, 't' | 'hasta'> : never;
const boton = (texto: string, datos: string) => ({ texto, datos });

/**
 * Captura de un número, con las MISMAS reglas que los formularios de la plataforma (`<input type="number">` en Mediciones.vue y Aforos.vue): no hay reglas
 * propias de separadores ni de miles. Un único separador decimal, «,» o «.», siempre decimal; sin signo «+», sin espacios, sin miles, sin notación científica.
 * El valor que se confirma, se envía y se guarda es EXACTAMENTE el escrito: no se redondea, no se agregan ceros ni se quita precisión.
 * Lo único que valida la plataforma además del formato: el caudal no admite negativos (`min="0"`) y el nivel del aforo admite hasta 3 decimales (`step="0.001"`).
 * Devuelve el número y, si lo escrito tiene más cifras significativas de las que guarda un número de doble precisión, `precisionLimitada` (se avisa en la confirmación).
 */
export type LecturaNumero = { n: number; precisionLimitada: boolean } | { error: 'formato' | 'negativo' | 'decimales' };
export function leerNumero(texto: string, o: { noNegativo?: boolean; maxDecimales?: number } = {}): LecturaNumero {
  const t = texto.trim();
  if (t.length > 40 || !/^-?(\d+([.,]\d+)?|[.,]\d+)$/.test(t)) return { error: 'formato' };
  const normal = t.replace(',', '.');
  const n = Number(normal) + 0;   // «-0» se envía y se guarda como 0 (JSON), así que también se muestra 0
  if (!Number.isFinite(n)) return { error: 'formato' };
  if (o.noNegativo && n < 0) return { error: 'negativo' };
  const [entera, decimal = ''] = normal.replace('-', '').split('.');
  if (o.maxDecimales !== undefined && decimal.replace(/0+$/, '').length > o.maxDecimales) return { error: 'decimales' };
  const significativas = `${entera}${decimal}`.replace(/^0+/, '').replace(/0+$/, '').length;
  return { n, precisionLimitada: significativas > 15 };
}
/** Decimales del nivel del aforo (step="0.001" de la web). */
export const DECIMALES_NIVEL = 3;
const avisoPrecision = (r: { n: number; precisionLimitada: boolean }): string[] => (r.precisionLimitada ? [`(Un número no guarda más de 15 cifras: se guardará como ${numExacto(r.n)}.)`] : []);
/** Qué se le dice a la persona cuando lo que escribió no se puede usar: siempre dice cómo corregirlo. */
function avisoDeLectura(error: 'formato' | 'negativo' | 'decimales', o: { que: string; ejemplo: string; omitible?: boolean }): string {
  const omitir = o.omitible ? ', o un guion (-) para omitirlo' : '';
  if (error === 'negativo') return `El ${o.que} no puede ser negativo. Escribe el número sin signo (por ejemplo ${o.ejemplo})${omitir}.`;
  if (error === 'decimales') return `El ${o.que} admite hasta ${DECIMALES_NIVEL} decimales. Escríbelo con hasta ${DECIMALES_NIVEL} decimales (por ejemplo ${o.ejemplo})${omitir}.`;
  return `No entendí ese ${o.que}. Escribe solo el número, con un único separador decimal (coma o punto), por ejemplo ${o.ejemplo}${omitir}.`;
}

const SALIR = 'Para salir escribe /cancelar.';

export class Escritura {
  private readonly pendientes = new Map<string, Pendiente>();
  private readonly dialogos = new Map<string, Dialogo>();

  constructor(private readonly o: { api: ApiEscritura; ahora: () => number; /** el usuario ya no está vinculado: olvidar lo que se sabe de él */ alDesvincular: (t: string) => void; /** Consulta FRESCA (sin caché) de la cuenta y los proyectos del usuario */ quien: (t: string) => Promise<Resultado<Yo>>; id?: () => string }) {}

  // ------------------------------------------------------------------------------------------ estado
  hayDialogo(t: string): boolean { const x = this.dialogos.get(t); return !!x && x.hasta > this.o.ahora(); }
  /** Abandona lo que esté a medias de este usuario (diálogo y confirmaciones pendientes). */
  cancelarTodo(t: string): boolean {
    const habia = this.hayDialogo(t); this.dialogos.delete(t);
    for (const [id, p] of this.pendientes) if (p.t === t) { this.pendientes.delete(id); }
    return habia;
  }
  private poner(t: string, x: SinTiempo<Dialogo>): void {
    // Un solo diálogo por usuario: empezar otro descarta el anterior.
    this.cancelarTodo(t);
    if (this.dialogos.size > MAX_USUARIOS) this.dialogos.clear();
    this.dialogos.set(t, { ...x, t, hasta: this.o.ahora() + TTL_DIALOGO_MS } as Dialogo);
  }
  private nuevoId(): string { return (this.o.id ?? (() => randomBytes(9).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 10)))(); }

  private pedirConfirmacion(t: string, m: Marco, accion: Accion, resumen: string[], volver: string): Vista {
    for (const [id, p] of this.pendientes) if (p.t === t) this.pendientes.delete(id);   // una sola confirmación a la vez por usuario
    if (this.pendientes.size > MAX_USUARIOS) this.pendientes.clear();
    const id = this.nuevoId();
    this.pendientes.set(id, { t, m, accion, resumen, volver, hasta: this.o.ahora() + TTL_PENDIENTE_MS });
    metricas.inc('confirmaciones_pedidas');
    return {
      texto: ['⚠️ Confirma la acción', m.proyecto, '', ...resumen, '', 'Quedará registrado a tu nombre, como hecho desde Telegram. No se puede deshacer desde aquí.'].join('\n'),
      teclado: [[boton('✅ Confirmar', d({ a: 'cf', id })), boton('✖ Cancelar', d({ a: 'cx', id }))]],
    };
  }

  // ------------------------------------------------------------------------------------------ alarmas
  /** Reconocer: una sola confirmación, sin texto libre. */
  confirmarReconocer(t: string, m: Marco, ev: EventoAlarma, volver: string): Vista {
    return this.pedirConfirmacion(t, m, { k: 'rec', evid: Number(ev.id) }, ['Reconocer esta alarma:', ...lineasEvento(m, ev)], volver);
  }
  /** Resolver: primero se pide el comentario (obligatorio), luego se confirma. */
  pedirComentarioResolver(t: string, m: Marco, ev: EventoAlarma, volver: string): Vista {
    this.poner(t, { tipo: 'resolver', evid: Number(ev.id), titulo: limpiar(ev.regla_nombre ?? 'Alarma', 60), m, volver });
    return {
      texto: ['✍️ Resolver alarma', m.proyecto, '', ...lineasEvento(m, ev), '', 'Escribe en un mensaje qué se hizo o por qué se da por resuelta (mínimo 3 caracteres, máximo 300). Es obligatorio y queda en el historial.', SALIR].join('\n'),
      teclado: [[boton('✖ Cancelar', d({ a: 'cx', id: 'dialogo' }))]],
    };
  }

  // ------------------------------------------------------------------------------------------ registros en una estación
  menuRegistro(m: Marco, eid: number, estacion: string, variable: VariableMedicion, puedeMedir: boolean): Vista {
    const tipos = (['mantencion', 'calibracion', 'incidencia', 'soporte'] as const).map((x) => boton(TIPO_BITACORA_TEXTO[x], d({ a: 'rb', pid: m.pid, eid, tipo: x })));
    return {
      texto: ['➕ Registrar', `${limpiar(estacion, 50)} · ${m.proyecto}`, '', 'Solo se agregan registros nuevos: lo que ya existe no se modifica ni se borra desde el chat.', '', 'Bitácora: elige el tipo de entrada.'].join('\n'),
      teclado: [
        [tipos[0], tipos[1]], [tipos[2], tipos[3]],
        [boton(`📏 ${VARIABLE_MEDICION[variable].nombre.split(' (')[0]}`, d({ a: 'rm', pid: m.pid, eid })), boton('🌊 Aforo', d({ a: 'ra', pid: m.pid, eid }))].slice(puedeMedir ? 0 : 1),
        [boton('‹ Estación', d({ a: 'f', pid: m.pid, eid })), boton('‹ Menú', d({ a: 'm', pid: m.pid }))],
      ],
    };
  }

  pedirTituloBitacora(t: string, m: Marco, eid: number, estacion: string, tipoB: TipoBitacora): Vista {
    this.poner(t, { tipo: 'bitacora', eid, estacion, tipoB, paso: 'titulo', m, volver: d({ a: 'f', pid: m.pid, eid }) });
    return this.cancelable(`📝 Nueva entrada de bitácora · ${TIPO_BITACORA_TEXTO[tipoB]}`, `${limpiar(estacion, 50)} · ${m.proyecto}`, 'Escribe el título de la entrada (de 2 a 200 caracteres).');
  }
  pedirValorMedicion(t: string, m: Marco, eid: number, activoId: number, estacion: string, variable: VariableMedicion): Vista {
    this.poner(t, { tipo: 'medicion', activoId, estacion, variable, m, volver: d({ a: 'f', pid: m.pid, eid }) });
    const v = VARIABLE_MEDICION[variable];
    return this.cancelable(`📏 Medición de terreno · ${v.nombre}`, `${limpiar(estacion, 50)} · ${m.proyecto}`, `Escribe el valor medido en ${v.unidad} (por ejemplo 15,2). Se registra tal cual lo escribes, con la fecha y hora de ahora.`);
  }
  pedirCaudalAforo(t: string, m: Marco, eid: number, estacion: string): Vista {
    this.poner(t, { tipo: 'aforo', eid, estacion, paso: 'caudal', m, volver: d({ a: 'f', pid: m.pid, eid }) });
    return this.cancelable('🌊 Aforo', `${limpiar(estacion, 50)} · ${m.proyecto}`, 'Escribe el caudal medido en L/s (por ejemplo 22,5). Se registra tal cual lo escribes, con la fecha y hora de ahora.');
  }

  private cancelable(titulo: string, donde: string, pide: string): Vista {
    return { texto: [titulo, donde, '', pide, SALIR].join('\n'), teclado: [[boton('✖ Cancelar', d({ a: 'cx', id: 'dialogo' }))]] };
  }

  // ------------------------------------------------------------------------------------------ lo que el usuario escribe durante un diálogo
  /** `null` = no hay diálogo en curso (el texto sigue su camino normal). Nunca ejecuta nada: a lo más pide confirmar. */
  texto(t: string, texto: string): Vista | null {
    const x = this.dialogos.get(t);
    if (!x) return null;
    if (x.hasta <= this.o.ahora()) { this.dialogos.delete(t); return { texto: 'Se agotó el tiempo de esa acción y la cancelé. Escribe /menu para empezar de nuevo.' }; }
    const reintentar = (aviso: string): Vista => ({ texto: `${aviso}\n${SALIR}`, teclado: [[boton('✖ Cancelar', d({ a: 'cx', id: 'dialogo' }))]] });
    const limpio = texto.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '').trim();
    const u1 = limpiar(texto, 5000);   // una sola línea

    switch (x.tipo) {
      case 'resolver': {
        if (u1.length < 3) return reintentar('El comentario es muy corto: escribe al menos 3 caracteres.');
        if (u1.length > 300) return reintentar(`El comentario es muy largo (${u1.length}): máximo 300 caracteres.`);
        this.dialogos.delete(t);
        return this.pedirConfirmacion(t, x.m, { k: 'res', evid: x.evid, comentario: u1 }, ['Resolver la alarma:', `• ${x.titulo}`, `Comentario: ${u1}`], x.volver);
      }
      case 'bitacora': {
        if (x.paso === 'titulo') {
          if (u1.length < 2) return reintentar('El título es muy corto: al menos 2 caracteres.');
          if (u1.length > 200) return reintentar(`El título es muy largo (${u1.length}): máximo 200 caracteres.`);
          x.titulo = u1; x.paso = 'descripcion';
          return { texto: ['📝 Bitácora', '', `Título: ${u1}`, '', 'Escribe una descripción (hasta 1000 caracteres) o envía un guion (-) para dejarla en blanco.', SALIR].join('\n'), teclado: [[boton('✖ Cancelar', d({ a: 'cx', id: 'dialogo' }))]] };
        }
        const desc = u1 === '-' ? undefined : u1;
        if (desc !== undefined && desc.length > 1000) return reintentar(`La descripción es muy larga (${desc.length}): máximo 1000 caracteres.`);
        this.dialogos.delete(t);
        return this.pedirConfirmacion(t, x.m, { k: 'bit', eid: x.eid, tipo: x.tipoB, titulo: x.titulo!, ...(desc ? { descripcion: desc } : {}) },
          ['Agregar a la bitácora (visible para el equipo del proyecto):', `• ${TIPO_BITACORA_TEXTO[x.tipoB]} · ${limpiar(x.estacion, 50)}`, `Título: ${x.titulo}`, ...(desc ? [`Descripción: ${desc}`] : [])], x.volver);
      }
      case 'medicion': {
        const r = leerNumero(limpio);
        if ('error' in r) return reintentar(avisoDeLectura(r.error, { que: 'valor', ejemplo: '15,2' }));
        this.dialogos.delete(t);
        const v = VARIABLE_MEDICION[x.variable];
        return this.pedirConfirmacion(t, x.m, { k: 'med', activoId: x.activoId, variable: x.variable, valor: r.n },
          ['Registrar una medición de terreno (con la fecha y hora de ahora):', `• ${limpiar(x.estacion, 50)}`, `${v.nombre}: ${numExacto(r.n)} ${v.unidad}`, ...avisoPrecision(r)], x.volver);
      }
      case 'aforo': {
        if (x.paso === 'caudal') {
          const r = leerNumero(limpio, { noNegativo: true });
          if ('error' in r) return reintentar(avisoDeLectura(r.error, { que: 'caudal', ejemplo: '22,5' }));
          x.caudal = r.n; x.avisoCaudal = avisoPrecision(r); x.paso = 'nivel';
          return { texto: ['🌊 Aforo', '', `Caudal: ${numExacto(r.n)} L/s`, '', `Si midiste el nivel, escríbelo en metros (por ejemplo 0,452; hasta ${DECIMALES_NIVEL} decimales) o envía un guion (-) para omitirlo.`, SALIR].join('\n'), teclado: [[boton('✖ Cancelar', d({ a: 'cx', id: 'dialogo' }))]] };
        }
        let nivel: number | undefined; let avisoNivel: string[] = [];
        if (u1 !== '-') {
          const r = leerNumero(limpio, { maxDecimales: DECIMALES_NIVEL });
          if ('error' in r) return reintentar(avisoDeLectura(r.error, { que: 'nivel', ejemplo: '0,452', omitible: true }));
          nivel = r.n; avisoNivel = avisoPrecision(r);
        }
        this.dialogos.delete(t);
        return this.pedirConfirmacion(t, x.m, { k: 'afo', eid: x.eid, caudal: x.caudal!, ...(nivel !== undefined ? { nivel } : {}) },
          ['Registrar un aforo (con la fecha y hora de ahora):', `• ${limpiar(x.estacion, 50)}`, `Caudal: ${numExacto(x.caudal!)} L/s${nivel !== undefined ? ` · nivel ${numExacto(nivel)} m` : ''}`, ...(x.avisoCaudal ?? []), ...avisoNivel], x.volver);
      }
    }
  }

  // ------------------------------------------------------------------------------------------ confirmar / cancelar
  cancelar(t: string, id: string): Vista {
    const p = this.pendientes.get(id);
    if (p && p.t === t) this.pendientes.delete(id);
    const volver = p?.volver ?? this.dialogos.get(t)?.volver;
    if (id === 'dialogo') this.dialogos.delete(t);
    metricas.inc('acciones_canceladas');
    return { texto: 'Cancelado: no se hizo ningún cambio.', teclado: [[boton('‹ Menú', volver ? volverAMenu(volver) : 'pr')]] };
  }

  /** Ejecuta UNA vez lo que la persona confirmó. */
  async confirmar(t: string, id: string): Promise<Vista> {
    const p = this.pendientes.get(id);
    // Se retira ANTES de llamar a la API: un segundo toque (o un callback repetido por Telegram) ya no la encuentra.
    if (!p || p.t !== t) { metricas.inc('confirmaciones_desconocidas'); return { texto: 'Esa confirmación ya no está disponible (ya se usó, venció o se canceló). Si todavía quieres hacerlo, empieza de nuevo con /menu.' }; }
    this.pendientes.delete(id);
    if (p.hasta <= this.o.ahora()) { metricas.inc('confirmaciones_vencidas'); return { texto: 'Esa confirmación venció (10 minutos). No se hizo ningún cambio; empieza de nuevo con /menu.' }; }

    // Antes de ejecutar: ¿sigue siendo la MISMA cuenta, con el MISMO vínculo de Telegram, y con permiso en el proyecto? (la API vuelve a validar todo igual)
    const q = await this.o.quien(t);
    if (!q.ok) {
      if (q.status === 403) { this.cancelarTodo(t); this.o.alDesvincular(t); metricas.inc('confirmaciones_invalidadas'); return { texto: SIN_VINCULO }; }
      return { texto: 'No pude verificar tu cuenta en este momento, así que no hice ningún cambio. Empieza de nuevo en unos minutos con /menu.' };
    }
    if (q.data.usuario.id !== p.m.uid || (q.data.vinculo ?? null) !== p.m.vinculo) {
      this.cancelarTodo(t); this.o.alDesvincular(t); metricas.inc('confirmaciones_invalidadas');
      return { texto: 'La cuenta vinculada a este Telegram cambió desde que pediste esto. Por seguridad la cancelé: no se hizo ningún cambio. Escribe /menu para empezar de nuevo.' };
    }
    const proyecto = q.data.proyectos.find((x) => x.id === p.m.pid);
    if (!proyecto || proyecto.rol === 'lector') {
      metricas.inc('confirmaciones_invalidadas');
      return { texto: 'Tu cuenta ya no tiene permiso para registrar o reconocer en este proyecto, así que no hice ningún cambio.', teclado: [[boton('‹ Menú', d({ a: 'pr' }))]] };
    }

    const { m, accion: a } = p;
    const ahora = new Date(this.o.ahora()).toISOString();
    let r: Resultado<unknown>; let hecho: string;
    switch (a.k) {
      case 'rec': r = await this.o.api.reconocer(t, m.pid, a.evid); hecho = 'Alarma reconocida.'; break;
      case 'res': r = await this.o.api.resolver(t, m.pid, a.evid, a.comentario); hecho = 'Alarma resuelta.'; break;
      case 'bit': r = await this.o.api.crearBitacora(t, m.pid, { estacion_id: a.eid, tipo: a.tipo, titulo: a.titulo, descripcion: a.descripcion }); hecho = 'Entrada agregada a la bitácora.'; break;
      case 'med': r = await this.o.api.crearMedicion(t, m.pid, { activo_id: a.activoId, variable: a.variable, fecha: ahora, valor: a.valor }); hecho = 'Medición registrada.'; break;
      case 'afo': r = await this.o.api.crearAforo(t, m.pid, { estacion_id: a.eid, fecha: ahora, caudal_ls: a.caudal, ...(a.nivel !== undefined ? { nivel_m: a.nivel } : {}) }); hecho = 'Aforo registrado.'; break;
    }
    const volver: Teclado = [[boton('‹ Volver', p.volver), boton('‹ Menú', d({ a: 'm', pid: m.pid }))]];
    if (r.ok) { metricas.inc(`accion_ok_${a.k}`); return { texto: [`✅ ${hecho}`, m.proyecto, '', ...p.resumen.slice(1)].join('\n'), teclado: volver }; }
    metricas.inc(`accion_error_${a.k}`);
    return this.errorDeAccion(t, m.pid, r, volver);
  }

  private errorDeAccion(t: string, pid: number, r: Extract<Resultado<unknown>, { ok: false }>, volver: Teclado): Vista {
    if (r.status === 403 && /no está vinculado/i.test(r.mensaje)) { this.o.alDesvincular(t); return { texto: SIN_VINCULO }; }
    // Sin respuesta o error del servidor: NO se sabe si se hizo. No se reintenta sola (podría duplicarse): se pide revisar.
    if (r.status === 0 || r.status >= 500) {
      return { texto: `No pude confirmar si la acción se realizó. Revisa en la plataforma antes de repetirla, para no duplicarla.${r.referencia ? `\nSi el problema sigue, avisa a soporte con este código: ${r.referencia}` : ''}`, teclado: volver };
    }
    if (r.status === 403) {
      return { texto: /escritura/i.test(r.mensaje) ? 'Por ahora el asistente solo consulta: las acciones desde Telegram no están habilitadas.' : 'Tu cuenta no tiene permiso para hacer eso en este proyecto (o en esa estación). No se hizo ningún cambio.', teclado: volver };
    }
    if (r.status === 404) return { texto: 'Esa alarma o estación ya no está disponible (por ejemplo, otra persona ya la reconoció o la resolvió). No se hizo ningún cambio.', teclado: volver };
    if (r.status === 400 || r.status === 422) return { texto: `La plataforma no aceptó los datos: ${limpiar(r.mensaje, 160)}. No se hizo ningún cambio.`, teclado: volver };
    return vistaError(r, pid);
  }
}

function lineasEvento(m: Marco, ev: EventoAlarma): string[] {
  return [`• ${limpiar(ev.regla_nombre ?? 'Alarma', 60)}${ev.estacion_nombre ? ` — ${limpiar(ev.estacion_nombre, 40)}` : ''}`, `Severidad ${limpiar(ev.severidad, 12)} · disparada ${fechaHoraCorta(ev.disparado_en, m.tz)}`];
}

/** El botón «Menú» de una cancelación: de los datos de «volver» (alarma, estación…) se toma solo el proyecto. */
function volverAMenu(volver: string): string { const m = /^[a-z]{1,2}:(\d{1,9})/.exec(volver); return m ? `m:${m[1]}` : 'pr'; }
