import { validarTeclado, type Actualizacion, type Teclado, type Telegram } from './tipos.js';

/**
 * Telegram simulado EN MEMORIA, para pruebas unitarias: respeta la semántica de getUpdates (el offset confirma y descarta lo anterior; sin novedades
 * espera hasta `timeoutS`). Para probar el cliente HTTP real contra un servidor, ver scripts/telegram-falso.ts.
 */
export class TelegramSimulado implements Telegram {
  private cola: Actualizacion[] = [];
  private siguiente = 1;
  private despertar: (() => void) | null = null;
  readonly enviados: Array<{ chatId: number; texto: string; teclado?: Teclado; mensajeId: number }> = [];
  readonly editados: Array<{ chatId: number; mensajeId: number; texto: string; teclado?: Teclado }> = [];
  readonly callbacksRespondidos: Array<{ id: string; texto?: string }> = [];
  /** Hace fallar las próximas N ediciones (p. ej. «message is not modified» o un mensaje demasiado viejo). */
  fallosEdicion = 0;
  /** Cada offset con el que el bot confirmó actualizaciones, en orden. */
  readonly confirmaciones: Array<number | undefined> = [];
  /** Hace fallar las próximas N llamadas a getUpdates (para probar el reintento con espera). */
  fallosPendientes = 0;
  fallosEnvio = 0;
  llamadasGetUpdates = 0;

  /** Un usuario escribe al bot. Devuelve el update_id asignado. */
  usuarioEscribe(o: { id: number; texto?: string; tipoChat?: string; chatId?: number; esBot?: boolean; updateId?: number }): number {
    const update_id = o.updateId ?? this.siguiente++;
    this.cola.push({ update_id, message: { message_id: update_id, from: { id: o.id, is_bot: o.esBot ?? false, first_name: 'Usuario' }, chat: { id: o.chatId ?? o.id, type: o.tipoChat ?? 'private' }, ...(o.texto === undefined ? {} : { text: o.texto }) } });
    this.despertar?.();
    return update_id;
  }
  /** Un usuario pulsa un botón de un mensaje del bot. Devuelve el update_id. */
  usuarioPulsa(o: { id: number; datos?: string; mensajeId?: number; chatId?: number; tipoChat?: string; esBot?: boolean; updateId?: number }): number {
    const update_id = o.updateId ?? this.siguiente++;
    this.cola.push({ update_id, callback_query: { id: `cb${update_id}`, from: { id: o.id, is_bot: o.esBot ?? false }, ...(o.mensajeId === undefined ? {} : { message: { message_id: o.mensajeId, chat: { id: o.chatId ?? o.id, type: o.tipoChat ?? 'private' } } }), ...(o.datos === undefined ? {} : { data: o.datos }) } });
    this.despertar?.();
    return update_id;
  }
  /** Reentrega una actualización ya enviada (Telegram lo hace si el bot no la confirmó). */
  reentregar(a: Actualizacion): void { this.cola.push(a); this.despertar?.(); }

  get pendientes(): number { return this.cola.length; }

  async obtenerActualizaciones(offset: number | undefined, timeoutS: number, senal?: AbortSignal): Promise<Actualizacion[]> {
    this.llamadasGetUpdates++; this.confirmaciones.push(offset);
    if (this.fallosPendientes > 0) { this.fallosPendientes--; throw new Error('fallo simulado de red'); }
    if (offset !== undefined) this.cola = this.cola.filter((a) => a.update_id >= offset);
    if (this.cola.length) return [...this.cola];
    if (timeoutS <= 0) return [];
    await new Promise<void>((resolver, rechazar) => {
      const t = setTimeout(() => { this.despertar = null; resolver(); }, timeoutS * 1000);
      this.despertar = () => { clearTimeout(t); this.despertar = null; resolver(); };
      senal?.addEventListener('abort', () => { clearTimeout(t); this.despertar = null; rechazar(Object.assign(new Error('abortado'), { name: 'AbortError' })); }, { once: true });
    });
    return [...this.cola];
  }

  async enviarMensaje(chatId: number, texto: string, teclado?: Teclado): Promise<void> {
    if (this.fallosEnvio > 0) { this.fallosEnvio--; throw new Error('fallo simulado al enviar'); }
    this.enviados.push({ chatId, texto, teclado: validarTeclado(teclado), mensajeId: this.enviados.length + 1 });
  }
  async editarMensaje(chatId: number, mensajeId: number, texto: string, teclado?: Teclado): Promise<void> {
    if (this.fallosEdicion > 0) { this.fallosEdicion--; throw new Error('fallo simulado al editar'); }
    this.editados.push({ chatId, mensajeId, texto, teclado: validarTeclado(teclado) });
  }
  async responderCallback(id: string, texto?: string): Promise<void> { this.callbacksRespondidos.push({ id, texto }); }

  async quienSoy(): Promise<{ usuario: string }> { return { usuario: 'mh_bot_simulado' }; }
}
