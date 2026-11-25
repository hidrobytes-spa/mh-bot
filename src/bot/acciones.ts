import { bytes, MAX_BYTES_DATOS } from '../telegram/tipos.js';

/**
 * Los botones llevan TODO lo que hace falta en su `callback_data` (máx. 64 bytes): el bot no guarda el estado de la conversación, así que un reinicio
 * no rompe un menú que ya está en pantalla. Cada dato es un entero o una letra de una lista cerrada; todo lo demás se rechaza.
 *
 *   m:<p>               menú del proyecto           pr                  elegir proyecto
 *   pa:<p>              estado general              el:<p>:<f>:<pág>    estaciones (f = t todas · s sin datos · a con alarmas)
 *   f:<p>:<e>           ficha de la estación        ex:<p>:<e>          extracción     co:<p>:<e>   conexión
 *   al:<p>:<a|r>:<e>    alarmas abiertas / resueltas (e = 0: todas)
 *   gh:<p>              gestión hídrica             sd:<p>              saldo de derechos
 *   me:<p>              mediciones                  af:<p>:<e>          aforos (e = 0: todas)     tu:<p>   turnos
 *   bi:<p>:<e>          bitácora (e = 0: todas)     mo:<p>              estado del motor de alarmas
 *
 * Fase 5 (acciones; solo con la escritura habilitada, y siempre con confirmación):
 *   av:<p>:<ev>         una alarma abierta (con sus acciones)      ak:<p>:<ev>   pide confirmar el reconocimiento     as:<p>:<ev>   pide el comentario para resolver
 *   rg:<p>:<e>          registrar algo en una estación             rb:<p>:<e>:<t> nueva entrada de bitácora (t = m mantención · c calibración · i incidencia · s soporte)
 *   rm:<p>:<e>          registrar una medición de terreno          ra:<p>:<e>    registrar un aforo
 *   cf:<id>  cx:<id>    confirmar / cancelar una acción pendiente (id corto y aleatorio, de un solo uso)
 * No hay acciones de edición ni de eliminación: no existen en esta lista.
 */
export type Accion =
  | { a: 'm'; pid: number } | { a: 'pr' } | { a: 'pa'; pid: number }
  | { a: 'el'; pid: number; filtro: 't' | 's' | 'a'; pag: number }
  | { a: 'f'; pid: number; eid: number } | { a: 'ex'; pid: number; eid: number } | { a: 'co'; pid: number; eid: number }
  | { a: 'al'; pid: number; estado: 'a' | 'r'; eid: number }
  | { a: 'gh'; pid: number } | { a: 'sd'; pid: number } | { a: 'me'; pid: number } | { a: 'af'; pid: number; eid: number } | { a: 'tu'; pid: number }
  | { a: 'bi'; pid: number; eid: number } | { a: 'mo'; pid: number }
  | { a: 'av'; pid: number; evid: number } | { a: 'ak'; pid: number; evid: number } | { a: 'as'; pid: number; evid: number }
  | { a: 'rg'; pid: number; eid: number } | { a: 'rb'; pid: number; eid: number; tipo: TipoBitacora } | { a: 'rm'; pid: number; eid: number } | { a: 'ra'; pid: number; eid: number }
  | { a: 'cf'; id: string } | { a: 'cx'; id: string };

export type TipoBitacora = 'mantencion' | 'calibracion' | 'incidencia' | 'soporte';
const TIPO_CORTO: Record<string, TipoBitacora> = { m: 'mantencion', c: 'calibracion', i: 'incidencia', s: 'soporte' };
const CORTO_DE_TIPO: Record<TipoBitacora, string> = { mantencion: 'm', calibracion: 'c', incidencia: 'i', soporte: 's' };

const N = '(\\d{1,9})';
const PATRONES: Array<[RegExp, (m: RegExpExecArray) => Accion]> = [
  [new RegExp(`^m:${N}$`), (m) => ({ a: 'm', pid: +m[1] })],
  [/^pr$/, () => ({ a: 'pr' })],
  [new RegExp(`^pa:${N}$`), (m) => ({ a: 'pa', pid: +m[1] })],
  [new RegExp(`^el:${N}:([tsa]):${N}$`), (m) => ({ a: 'el', pid: +m[1], filtro: m[2] as 't' | 's' | 'a', pag: +m[3] })],
  [new RegExp(`^f:${N}:${N}$`), (m) => ({ a: 'f', pid: +m[1], eid: +m[2] })],
  [new RegExp(`^ex:${N}:${N}$`), (m) => ({ a: 'ex', pid: +m[1], eid: +m[2] })],
  [new RegExp(`^co:${N}:${N}$`), (m) => ({ a: 'co', pid: +m[1], eid: +m[2] })],
  [new RegExp(`^al:${N}:([ar]):${N}$`), (m) => ({ a: 'al', pid: +m[1], estado: m[2] as 'a' | 'r', eid: +m[3] })],
  [new RegExp(`^gh:${N}$`), (m) => ({ a: 'gh', pid: +m[1] })],
  [new RegExp(`^sd:${N}$`), (m) => ({ a: 'sd', pid: +m[1] })],
  [new RegExp(`^me:${N}$`), (m) => ({ a: 'me', pid: +m[1] })],
  [new RegExp(`^af:${N}:${N}$`), (m) => ({ a: 'af', pid: +m[1], eid: +m[2] })],
  [new RegExp(`^tu:${N}$`), (m) => ({ a: 'tu', pid: +m[1] })],
  [new RegExp(`^bi:${N}:${N}$`), (m) => ({ a: 'bi', pid: +m[1], eid: +m[2] })],
  [new RegExp(`^mo:${N}$`), (m) => ({ a: 'mo', pid: +m[1] })],
  [new RegExp(`^av:${N}:${N}$`), (m) => ({ a: 'av', pid: +m[1], evid: +m[2] })],
  [new RegExp(`^ak:${N}:${N}$`), (m) => ({ a: 'ak', pid: +m[1], evid: +m[2] })],
  [new RegExp(`^as:${N}:${N}$`), (m) => ({ a: 'as', pid: +m[1], evid: +m[2] })],
  [new RegExp(`^rg:${N}:${N}$`), (m) => ({ a: 'rg', pid: +m[1], eid: +m[2] })],
  [new RegExp(`^rb:${N}:${N}:([mcis])$`), (m) => ({ a: 'rb', pid: +m[1], eid: +m[2], tipo: TIPO_CORTO[m[3]] })],
  [new RegExp(`^rm:${N}:${N}$`), (m) => ({ a: 'rm', pid: +m[1], eid: +m[2] })],
  [new RegExp(`^ra:${N}:${N}$`), (m) => ({ a: 'ra', pid: +m[1], eid: +m[2] })],
  [/^(cf|cx):([A-Za-z0-9]{1,16})$/, (m) => ({ a: m[1] as 'cf' | 'cx', id: m[2] })],
];

/** Lo que llega en un botón, validado. Cualquier cosa que no sea exactamente una de las formas de arriba → null (nunca se interpreta ni se reenvía). */
export function interpretarAccion(datos: string | undefined): Accion | null {
  if (typeof datos !== 'string' || datos.length > MAX_BYTES_DATOS) return null;
  for (const [re, f] of PATRONES) { const m = re.exec(datos); if (m) return f(m); }
  return null;
}

/** Los datos de un botón para una acción. Lanza si no caben en 64 bytes (error de programación). */
export function datos(x: Accion): string {
  const s = ((): string => {
    switch (x.a) {
      case 'pr': return 'pr';
      case 'el': return `el:${x.pid}:${x.filtro}:${x.pag}`;
      case 'al': return `al:${x.pid}:${x.estado}:${x.eid}`;
      case 'f': case 'ex': case 'co': case 'af': case 'bi': case 'rg': case 'rm': case 'ra': return `${x.a}:${x.pid}:${x.eid}`;
      case 'av': case 'ak': case 'as': return `${x.a}:${x.pid}:${x.evid}`;
      case 'rb': return `rb:${x.pid}:${x.eid}:${CORTO_DE_TIPO[x.tipo]}`;
      case 'cf': case 'cx': return `${x.a}:${x.id}`;
      default: return `${x.a}:${x.pid}`;
    }
  })();
  if (bytes(s) > MAX_BYTES_DATOS) throw new Error(`datos de botón demasiado largos: ${s}`);
  return s;
}
