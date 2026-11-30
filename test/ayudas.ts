import { metricas } from '../src/lib/metricas.js';
import type { Api } from '../src/bot/comandos.js';
import type { ApiConsultas } from '../src/bot/navegacion.js';
import type { ApiEscritura } from '../src/bot/escritura.js';
import type {
  Aforo, Busqueda, EntradaBitacora, Estacion, EstadoMotor, EventoAlarma, EventoEstacion, MedicionManual, Panel, ResumenAlarmas, ResumenEstacion, Resultado, Saldo, Turno, Yo,
} from '../src/api/cliente.js';

export async function esperar(cond: () => boolean, ms = 3000): Promise<void> {
  const fin = Date.now() + ms;
  while (!cond()) { if (Date.now() > fin) throw new Error('tiempo agotado esperando la condición'); await new Promise((r) => setTimeout(r, 5)); }
}

/** Reloj fijo de las pruebas: 26-11-2026 15:00 en Chile (UTC-3) = 18:00 UTC. */
export const AHORA = Date.parse('2026-11-26T18:00:00Z');
const hace = (seg: number) => new Date(AHORA - seg * 1000).toISOString();

const ok = <T>(data: T): Resultado<T> => ({ ok: true, data });

export const DEF = {
  nivel: { codigo: 'nivel_freatico', nombre: 'Nivel freático', unidad: 'm', decimales: 3, agregacion: 'avg', visible: true, orden: 1 },
  caudal: { codigo: 'caudal', nombre: 'Caudal', unidad: 'L/s', decimales: 2, agregacion: 'avg', visible: true, orden: 2 },
  acumulado: { codigo: 'acumulado', nombre: 'Volumen acumulado', unidad: 'm3', decimales: 2, agregacion: 'last', visible: true, orden: 3 },
  oculta: { codigo: 'voltaje', nombre: 'Voltaje', unidad: 'V', decimales: 1, agregacion: 'avg', visible: false, orden: 4 },
};

export const PANEL: Panel = {
  resumen: { total: 3, online: 1, offline: 2, alarmas_abiertas: 2, sin_datos: 2 },
  estaciones: [
    { id: 1, nombre: 'Pozo 1', ultimo_ts: hace(180), online: true, frecuencia_esperada_s: 60, alarmas_abiertas: 2, sin_datos: false, segundos_sin_datos: 180, ultimos_valores: { nivel_freatico: 12.3456, caudal: 24.5 } },
    { id: 2, nombre: 'Pozo 2', ultimo_ts: hace(3 * 86400), online: false, frecuencia_esperada_s: 60, alarmas_abiertas: 0, sin_datos: true, segundos_sin_datos: 3 * 86400 },
    { id: 3, nombre: 'Pozo 3', ultimo_ts: null, online: null, frecuencia_esperada_s: 60, alarmas_abiertas: 0, sin_datos: true, segundos_sin_datos: null },
  ],
};

export const ESTACION_1: Estacion = {
  ...PANEL.estaciones[0], variables: [DEF.acumulado, DEF.oculta, DEF.caudal, DEF.nivel],
  ultimos_valores: { nivel_freatico: 12.3456, caudal: 24.5, acumulado: 1234567.891, voltaje: 12.5 },
};

export const RESUMEN_1: ResumenEstacion = {
  timezone: 'America/Santiago',
  periodos: {
    hoy: { total_m3: 120.4, promedio_dia_m3: 120.4, dias_con_datos: 1, dias_periodo: 1 },
    '7d': { total_m3: 840.2, promedio_dia_m3: 140.03, dias_con_datos: 6, dias_periodo: 7 },
    mes: { total_m3: 3200, promedio_dia_m3: 123.1, dias_con_datos: 26, dias_periodo: 26 },
    anio: { total_m3: 41230.5, promedio_dia_m3: 130, dias_con_datos: 300, dias_periodo: 330 },
  },
};

export const EVENTOS_ALARMA: EventoAlarma[] = [
  { id: 1, estado: 'triggered', severidad: 'alta', disparado_en: hace(3600), regla_nombre: 'Nivel alto', estacion_nombre: 'Pozo 1' },
  { id: 2, estado: 'acknowledged', severidad: 'media', disparado_en: hace(7200), regla_nombre: 'Caudal bajo', estacion_nombre: 'Pozo 1', reconocido_por_nombre: 'Ana Pérez' },
];

export interface ApiFalsa extends Api, ApiConsultas, ApiEscritura {
  llamadas: Array<{ metodo: string; args: unknown[] }>;
  respuestas: {
    vincular: Resultado<{ ok: true; nombre: string }>; yo: Resultado<Yo>; desvincular: Resultado<null>;
    panel: Resultado<Panel>; buscar: Resultado<Busqueda>; estacion: Resultado<Estacion>; resumenEstacion: Resultado<ResumenEstacion>; eventosEstacion: Resultado<EventoEstacion[]>;
    alarmasResumen: Resultado<ResumenAlarmas>; alarmasEventos: Resultado<EventoAlarma[]>; estadoMotor: Resultado<EstadoMotor>; saldoDerechos: Resultado<Saldo>;
    reconocer: Resultado<EventoAlarma>; resolver: Resultado<EventoAlarma>; crearBitacora: Resultado<{ id: number }>; crearMedicion: Resultado<{ id: number }>; crearAforo: Resultado<{ id: number }>;
    bitacora: Resultado<EntradaBitacora[]>; mediciones: Resultado<MedicionManual[]>; aforos: Resultado<Aforo[]>; turnos: Resultado<Turno[]>;
  };
  antesDeYo?: () => Promise<void>;
}

export function apiFalsa(): ApiFalsa {
  const a = {} as ApiFalsa;
  a.llamadas = [];
  a.respuestas = {
    vincular: ok({ ok: true, nombre: 'Ana' }),
    yo: ok({ usuario: { id: 5, nombre: 'Ana' }, vinculo: '10', proyectos: [{ id: 1, nombre: 'Pozos Norte', organizacion: 'Junta Norte', rol: 'operador', timezone: 'America/Santiago', modo: 'casub' }] }),
    desvincular: ok(null),
    reconocer: ok(EVENTOS_ALARMA[0]), resolver: ok(EVENTOS_ALARMA[1]), crearBitacora: ok({ id: 9 }), crearMedicion: ok({ id: 9 }), crearAforo: ok({ id: 9 }),
    panel: ok(PANEL), buscar: ok({ q: 'pozo', estaciones: [{ id: 1, nombre: 'Pozo 1', activo_nombre: 'Pozo 1' }, { id: 2, nombre: 'Pozo 2', activo_nombre: 'Pozo 2' }], activos: [] }),
    estacion: ok(ESTACION_1), resumenEstacion: ok(RESUMEN_1),
    eventosEstacion: ok([{ id: 1, tipo: 'offline', inicio: hace(86400), fin: hace(43200) }, { id: 2, tipo: 'online', inicio: hace(43200), fin: null }]),
    alarmasResumen: ok({ reglas: 4, reglas_activas: 4, abiertos: 2, sin_reconocer: 1, disparos_24h: 3, silencios: 0 }),
    alarmasEventos: ok(EVENTOS_ALARMA),
    estadoMotor: ok({ estado: 'activo', motivo: 'ok', ultima_evaluacion_en: hace(40), ultima_evaluacion_proyecto_en: hace(40), latido_en: hace(10) }),
    saldoDerechos: ok({ desde: '2026-01-01', hasta: '2026-11-26', derechos: [{ derecho_id: 1, activo_nombre: 'Pozo 1', titular: 'Titular Uno', autorizado_m3: 12000.4, extraido_m3: 8200.2, saldo_m3: 3800.2, uso_pct: 68.3, fuente: 'totalizador (acumulado)', caudal_autorizado_ls: 10, horas_sobre_caudal: 0 }] }),
    bitacora: ok([{ id: 1, tipo: 'mantencion', estado: 'cerrada', titulo: 'Cambio de sensor de nivel', fecha_evento: hace(86400), estacion_nombre: 'Pozo 1' }]),
    mediciones: ok([{ id: 1, fecha: hace(86400), activo_nombre: 'Pozo 1', variable_nombre: 'Nivel estático', unidad: 'm', valor: 15.2 }]),
    aforos: ok([{ id: 1, fecha: hace(86400 * 3), estacion_nombre: 'Pozo 1', caudal_ls: 22.456, nivel_m: 0.5, metodo: 'molinete' }]),
    turnos: ok([{ id: 1, activo_nombre: 'Compuerta A', inicio: hace(3600), fin: hace(-3600), estado: 'en_curso', caudal_asignado_ls: 30 }]),
  };
  const reg = <K extends keyof ApiFalsa['respuestas']>(metodo: K) => async (...args: unknown[]) => { a.llamadas.push({ metodo, args }); if (metodo === 'yo') await a.antesDeYo?.(); return a.respuestas[metodo] as never; };
  for (const m of Object.keys(a.respuestas) as Array<keyof ApiFalsa['respuestas']>) (a as unknown as Record<string, unknown>)[m] = reg(m);
  return a;
}

export const reiniciarMetricas = () => metricas.reiniciar();
