/** Lo mínimo de la API de Bot de Telegram que usa mh-bot. Dos implementaciones: la real (long-polling) y la simulada (pruebas). */
export interface Mensaje {
  message_id: number;
  from?: { id: number; is_bot?: boolean; first_name?: string };
  chat: { id: number; type: string };
  text?: string;
}

/** Pulsación de un botón en línea. `data` es lo que el bot puso en el botón (máximo 64 bytes). */
export interface Callback {
  id: string;
  from: { id: number; is_bot?: boolean };
  message?: { message_id: number; chat: { id: number; type: string } };
  data?: string;
}

export interface Actualizacion { update_id: number; message?: Mensaje; callback_query?: Callback }

/** Un botón del teclado en línea: o pulsa (`datos`, máximo 64 bytes) o abre un enlace (`url`). */
export interface BotonInline { texto: string; datos?: string; url?: string }
export type Teclado = BotonInline[][];

export interface Telegram {
  /** getUpdates. `offset` confirma (y descarta del lado de Telegram) todo lo anterior. `timeoutS` = 0 devuelve de inmediato. */
  obtenerActualizaciones(offset: number | undefined, timeoutS: number, senal?: AbortSignal): Promise<Actualizacion[]>;
  /** sendMessage en texto plano (sin Markdown: nada del usuario ni de la plataforma se interpreta como formato). */
  enviarMensaje(chatId: number, texto: string, teclado?: Teclado): Promise<void>;
  /** editMessageText: cambia un mensaje ya enviado (la navegación por botones no llena el chat de mensajes). */
  editarMensaje(chatId: number, mensajeId: number, texto: string, teclado?: Teclado): Promise<void>;
  /** answerCallbackQuery: quita el «cargando» del botón pulsado (siempre se responde, aunque haya un error). */
  responderCallback(callbackId: string, texto?: string): Promise<void>;
  /** getMe: valida el token y devuelve el nombre de usuario del bot. */
  quienSoy(): Promise<{ usuario: string }>;
}

/** Error de la API de Telegram. Nunca lleva el token ni la URL. */
export class ErrorTelegram extends Error {
  constructor(mensaje: string, readonly codigo?: number, readonly reintentarEnS?: number) { super(mensaje); this.name = 'ErrorTelegram'; }
}

/** Telegram limita lo que guarda un botón a 64 bytes. */
export const MAX_BYTES_DATOS = 64;
export const bytes = (t: string): number => Buffer.byteLength(t, 'utf8');

/** Teclado listo para enviar. Lanza si un botón no cabe en lo que Telegram admite: es un error de programación, no de datos. */
export function validarTeclado(t: Teclado | undefined): Teclado | undefined {
  if (!t) return undefined;
  for (const fila of t) for (const b of fila) {
    if (!b.datos && !b.url) throw new Error(`botón sin acción: ${b.texto}`);
    if (b.datos && bytes(b.datos) > MAX_BYTES_DATOS) throw new Error(`los datos del botón superan ${MAX_BYTES_DATOS} bytes: ${b.datos}`);
  }
  return t;
}
