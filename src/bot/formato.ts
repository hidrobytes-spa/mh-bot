/**
 * Formato de lo que se muestra: números es-CL («1.234,5»), fechas en la HORA DEL PROYECTO y duraciones legibles. Lógica pura (sin red).
 * Debe coincidir con lo que muestra la web: mismos decimales por variable, mismas unidades, mismo criterio de «sin datos».
 */

/** `1234.5, 1` → «1.234,5». null/NaN → «—». */
export function num(v: number | null | undefined, decimales = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return new Intl.NumberFormat('es-CL', { minimumFractionDigits: decimales, maximumFractionDigits: decimales }).format(v);
}

/**
 * El número tal cual es: todos sus decimales, ni uno más ni uno menos (sin completar con ceros y sin recortar), con coma decimal (es-CL).
 * 15,2 → «15,2»; 22,45 → «22,45»; 15,234 → «15,234»; 0,0001 → «0,0001». Es lo que se confirma, se envía y se guarda, y lo que muestran las listas de mediciones y aforos.
 */
export function numExacto(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return new Intl.NumberFormat('es-CL', { minimumFractionDigits: 0, maximumFractionDigits: 20 }).format(v);
}

/** Zona válida o la de Chile continental (una zona mal escrita en la base no puede tumbar la respuesta). */
export function zonaValida(tz: string | null | undefined): string {
  try { if (tz) { new Intl.DateTimeFormat('es-CL', { timeZone: tz }); return tz; } } catch { /* zona inválida */ }
  return 'America/Santiago';
}

function partes(d: Date, tz: string, o: Intl.DateTimeFormatOptions): Record<string, string> {
  return Object.fromEntries(new Intl.DateTimeFormat('es-CL', { timeZone: zonaValida(tz), hourCycle: 'h23', ...o }).formatToParts(d).map((p) => [p.type, p.value]));
}

/** «25-11-2026 14:58» en la hora del proyecto. Una fecha inválida → «—». */
export function fechaHora(iso: string | null | undefined, tz: string): string {
  if (!iso) return '—';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '—';
  const p = partes(d, tz, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}`;
}
/** «25-11 14:58» (sin año): para listas de eventos recientes. */
export function fechaHoraCorta(iso: string | null | undefined, tz: string): string {
  if (!iso) return '—';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '—';
  const p = partes(d, tz, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return `${p.day}-${p.month} ${p.hour}:${p.minute}`;
}
/** «25-11-2026». */
export function fecha(iso: string | null | undefined, tz: string): string {
  if (!iso) return '—';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '—';
  const p = partes(d, tz, { day: '2-digit', month: '2-digit', year: 'numeric' });
  return `${p.day}-${p.month}-${p.year}`;
}

/** La fecha civil de HOY en la zona del proyecto, `YYYY-MM-DD` (así se piden los períodos a la API). */
export function hoyEnZona(ahoraMs: number, tz: string): string {
  const p = partes(new Date(ahoraMs), tz, { day: '2-digit', month: '2-digit', year: 'numeric' });
  return `${p.year}-${p.month}-${p.day}`;
}

/** «7 meses», «3 días», «5 min»: igual que `duracionLegible` de la web. */
export function duracion(segundos: number | null | undefined): string {
  if (segundos === null || segundos === undefined || !Number.isFinite(segundos)) return '—';
  const m = Math.round(segundos / 60), h = Math.round(segundos / 3600), d = Math.floor(segundos / 86400);
  if (segundos < 90) return 'unos segundos';
  if (m < 60) return `${m} min`;
  if (h < 48) return `${h} h`;
  if (d < 60) return `${d} días`;
  const meses = Math.floor(d / 30);
  return meses < 24 ? `${meses} ${meses === 1 ? 'mes' : 'meses'}` : `${Math.floor(d / 365)} años`;
}

/** Un intervalo regular («cada 1 min», «cada 30 s», «cada 2 h»): distinto de `duracion`, que dice «unos segundos» por debajo de 90 s. */
export function frecuencia(segundos: number | null | undefined): string {
  if (segundos === null || segundos === undefined || !Number.isFinite(segundos) || segundos <= 0) return '—';
  if (segundos < 60) return `${Math.round(segundos)} s`;
  if (segundos < 3600) return `${num(segundos / 60, segundos % 60 ? 1 : 0)} min`;
  if (segundos < 86400) return `${num(segundos / 3600, segundos % 3600 ? 1 : 0)} h`;
  return `${num(segundos / 86400, segundos % 86400 ? 1 : 0)} días`;
}

/** «hace 5 min». Un instante futuro (reloj desfasado) se muestra como «hace unos segundos». */
export function hace(iso: string | null | undefined, ahoraMs: number): string {
  if (!iso) return '—';
  const t = Date.parse(iso); if (!Number.isFinite(t)) return '—';
  return `hace ${duracion(Math.max(0, Math.round((ahoraMs - t) / 1000)))}`;
}

/** Texto de usuarios o de la plataforma (títulos de bitácora, nombres): una línea, sin caracteres de control y acotado. Es DATO, nunca formato ni instrucción. */
export function limpiar(texto: string | null | undefined, max = 80): string {
  const t = String(texto ?? '').replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Telegram admite 4096 caracteres por mensaje: se acota antes de enviar. */
export function acotar(texto: string, max = 3900): string { return texto.length > max ? `${texto.slice(0, max - 1)}…` : texto; }

// ---------------------------------------------------------------------------------------------- variables y unidades (como la web)
export interface DefVariable { codigo: string; nombre: string; unidad: string; decimales: number; agregacion: string }
const UNIDADES_VOLUMEN = new Set(['m3', 'm³', 'L']);
const esContador = (v: Pick<DefVariable, 'codigo' | 'agregacion' | 'unidad'>) => v.codigo === 'acumulado' || (v.agregacion === 'last' && v.unidad !== 'bool');
/** Decimales con que se muestra una variable: los contadores de volumen, 0; el resto, los del catálogo (misma regla que la web). */
export const decimalesDe = (v: DefVariable): number => (esContador(v) && UNIDADES_VOLUMEN.has(v.unidad) ? 0 : v.decimales);

/** Valor con su unidad. El caudal de las estaciones DGA se publica en m³/s (lo guardado sigue en L/s): se muestra en m³/s con la equivalencia en L/s, como la web. */
export function valorConUnidad(v: DefVariable, valor: number | null | undefined, dga: boolean): string {
  if (valor === null || valor === undefined || !Number.isFinite(valor)) return '—';
  if (v.codigo === 'estado_bomba') return valor >= 0.5 ? 'encendida' : 'apagada';
  if (v.codigo === 'caudal' && dga && v.unidad === 'L/s') return `${num(valor / 1000, Math.max(v.decimales, 3))} m³/s (${num(valor, v.decimales)} L/s)`;
  return `${num(valor, decimalesDe(v))}${v.unidad && v.unidad !== 'bool' ? ` ${v.unidad === 'm3' ? 'm³' : v.unidad}` : ''}`;
}

/** El nivel freático es PROFUNDIDAD al agua (metros bajo la superficie): se dice, para que nadie lo lea como altura. */
export const etiquetaVariable = (v: Pick<DefVariable, 'codigo' | 'nombre'>): string => (v.codigo === 'nivel_freatico' ? `${v.nombre} (profundidad al agua)` : v.nombre);
