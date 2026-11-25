/** Lo mínimo de la API de Bot de Telegram que usa mh-bot. Dos implementaciones: la real (long-polling) y la simulada (pruebas). */
export interface Mensaje {
  message_id: number;
  from?: { id: number; is_bot?: boolean; first_name?: string };
  chat: { id: number; type: string };
  text?: string;
}
export interface Actualizacion { update_id: number; message?: Mensaje }

export interface Telegram {
  /** getUpdates. `offset` confirma (y descarta del lado de Telegram) todo lo anterior. `timeoutS` = 0 devuelve de inmediato. */
  obtenerActualizaciones(offset: number | undefined, timeoutS: number, senal?: AbortSignal): Promise<Actualizacion[]>;
  /** sendMessage en texto plano (sin Markdown: nada del usuario se interpreta como formato). */
  enviarMensaje(chatId: number, texto: string): Promise<void>;
  /** getMe: valida el token y devuelve el nombre de usuario del bot. */
  quienSoy(): Promise<{ usuario: string }>;
}

/** Error de la API de Telegram. Nunca lleva el token ni la URL. */
export class ErrorTelegram extends Error {
  constructor(mensaje: string, readonly codigo?: number, readonly reintentarEnS?: number) { super(mensaje); this.name = 'ErrorTelegram'; }
}
