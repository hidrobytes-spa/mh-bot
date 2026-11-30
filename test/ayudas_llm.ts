import type { EntradaLlm, LlamadaHerramienta, ProveedorLlm, SalidaLlm } from '../src/asistente/tipos.js';

/**
 * Proveedor de lenguaje SIMULADO, solo para pruebas (no está en `src/`: producción no puede elegirlo). Cada vuelta responde lo que diga el guion y
 * guarda una copia de TODO lo que se le envió (sistema, mensajes y herramientas), para comprobar qué datos saldrían hacia un proveedor real.
 */
export class LlmGuion implements ProveedorLlm {
  readonly nombre = 'simulado';
  readonly modelo = 'simulado-1';
  readonly enviados: EntradaLlm[] = [];
  constructor(private readonly guion: (e: EntradaLlm, vuelta: number) => SalidaLlm | Promise<SalidaLlm>) {}
  async responder(e: EntradaLlm): Promise<SalidaLlm> {
    this.enviados.push(structuredClone(e));
    return this.guion(e, this.enviados.length);
  }
  /** Todo el texto que habría viajado al proveedor, junto (para buscar datos que no deben salir). */
  get todoLoEnviado(): string { return JSON.stringify(this.enviados); }
}

export const dice = (texto: string, tokens = { e: 100, s: 20 }): SalidaLlm => ({ texto, llamadas: [], tokensEntrada: tokens.e, tokensSalida: tokens.s });
export const pide = (...llamadas: Array<[string, unknown]>): SalidaLlm => ({
  llamadas: llamadas.map(([nombre, argumentos], i): LlamadaHerramienta => ({ id: `h${i + 1}`, nombre, argumentos })), tokensEntrada: 100, tokensSalida: 10,
});
/** Los resultados de herramientas de la última vuelta que recibió el proveedor. */
export const ultimosResultados = (e: EntradaLlm): Array<{ id: string; texto: string; error?: boolean }> => {
  const m = [...e.mensajes].reverse().find((x) => x.rol === 'resultado');
  return m && m.rol === 'resultado' ? m.resultados : [];
};
