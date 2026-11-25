/**
 * Limitador de ventana fija, en memoria (mh-bot corre en una sola instancia: dos con el mismo token se pisarían en getUpdates).
 * `permitir(clave)` cuenta la llamada y dice si todavía cabe. El mapa se acota para que no crezca sin límite.
 */
export interface Limitador { permitir(clave: string, ahora?: number): boolean }

export function crearLimitador(max: number, ventanaMs: number, maxClaves = 10_000): Limitador {
  const cuentas = new Map<string, { n: number; desde: number }>();
  return {
    permitir(clave, ahora = Date.now()) {
      let c = cuentas.get(clave);
      if (!c || ahora - c.desde >= ventanaMs) { c = { n: 0, desde: ahora }; cuentas.set(clave, c); }
      c.n++;
      if (cuentas.size > maxClaves) { for (const [k, v] of cuentas) if (ahora - v.desde >= ventanaMs) cuentas.delete(k); if (cuentas.size > maxClaves) cuentas.clear(); }
      return c.n <= max;
    },
  };
}
