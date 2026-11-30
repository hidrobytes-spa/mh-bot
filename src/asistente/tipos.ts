/**
 * Contrato con el proveedor de lenguaje (LLM). Todo el asistente habla con esta interfaz: cambiar de proveedor o de modelo es cambiar el adaptador.
 * Nada de lo que entra o sale de aquí es la base de datos ni una credencial: solo texto de la conversación y resultados ya filtrados de las herramientas.
 */
export interface DefHerramienta {
  nombre: string;
  descripcion: string;
  /** JSON Schema de los argumentos (objeto cerrado). */
  parametros: Record<string, unknown>;
}

export interface LlamadaHerramienta { id: string; nombre: string; argumentos: unknown }

export type MensajeLlm =
  | { rol: 'usuario'; texto: string }
  | { rol: 'asistente'; texto?: string; llamadas?: LlamadaHerramienta[] }
  | { rol: 'resultado'; resultados: Array<{ id: string; texto: string; error?: boolean }> };

export interface EntradaLlm {
  sistema: string;
  mensajes: MensajeLlm[];
  herramientas: DefHerramienta[];
  maxTokensSalida: number;
}

export interface SalidaLlm {
  texto?: string;
  llamadas: LlamadaHerramienta[];
  tokensEntrada: number;
  tokensSalida: number;
}

export interface ProveedorLlm {
  /** Nombre del proveedor y del modelo (para el registro de uso). */
  readonly nombre: string;
  readonly modelo: string;
  responder(entrada: EntradaLlm, senal?: AbortSignal): Promise<SalidaLlm>;
}

/** Fallo del proveedor. `estado` = código HTTP (0 = sin conexión o tiempo agotado). El mensaje nunca incluye la clave ni el cuerpo de la respuesta. */
export class ErrorLlm extends Error {
  constructor(mensaje: string, readonly estado: number) { super(mensaje); this.name = 'ErrorLlm'; }
}
