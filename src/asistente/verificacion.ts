/**
 * Defensa contra valores inventados: toda cifra «de dato» que aparezca en la respuesta del asistente debe estar en lo que devolvieron las herramientas
 * (o en la propia pregunta de la persona). Si no, la respuesta no se envía.
 *
 * Qué cuenta como «cifra de dato»: cualquier número con decimales, o con valor de 100 o más (salvo años 1900–2100). Los enteros chicos (conteos, horas,
 * «2 alarmas») se permiten porque el modelo los cuenta de la propia lista. Es una red de seguridad, no una prueba de verdad: no reemplaza las instrucciones.
 *
 * Para comparar se aceptan las dos lecturas de un punto (miles o decimal): «1.234» respalda 1234 y 1,234, así «1234,5» respalda «1.234,5».
 */
const NUMERO = /\d[\d.,]*\d|\d/g;

function candidatos(token: string): number[] {
  const out: number[] = [];
  if (token.includes(',')) out.push(Number(token.replace(/\./g, '').replace(',', '.')));
  else if (/^\d{1,3}(\.\d{3})+$/.test(token)) { out.push(Number(token.replace(/\./g, ''))); if ((token.match(/\./g) ?? []).length === 1) out.push(Number(token)); }
  else out.push(Number(token));
  return out.filter((n) => Number.isFinite(n));
}
const clave = (n: number): string => Number(n.toPrecision(12)).toString();

/** Las cifras de dato de `respuesta` que no están en `datos` ni en `pregunta`. Vacío = todo respaldado. */
export function numerosSinRespaldo(respuesta: string, datos: string[], pregunta: string): string[] {
  const permitidos = new Set<string>();
  for (const fuente of [...datos, pregunta]) for (const m of fuente.matchAll(NUMERO)) for (const c of candidatos(m[0])) permitidos.add(clave(c));
  const faltan: string[] = [];
  for (const m of respuesta.matchAll(NUMERO)) {
    const token = m[0]; const cs = candidatos(token);
    if (!cs.length) continue;
    const esAnio = cs.every((c) => Number.isInteger(c) && c >= 1900 && c <= 2100);
    const esDato = /[.,]\d/.test(token) || (!esAnio && cs.every((c) => Math.abs(c) >= 100));
    if (!esDato) continue;
    if (!cs.some((c) => permitidos.has(clave(c)))) faltan.push(token);
  }
  return faltan;
}
