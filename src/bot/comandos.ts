import type { ClienteApi, Resultado, Yo } from '../api/cliente.js';
import { metricas } from '../lib/metricas.js';
import type { Mensaje } from '../telegram/tipos.js';

/**
 * Comandos de la fase 2 (vinculación y cuenta). Todo es determinista: no hay IA ni lenguaje libre. Cada respuesta sale de lo que dice mh-api; el bot
 * no calcula, no decide permisos y no guarda nada.
 */
export type Api = Pick<ClienteApi, 'vincular' | 'yo' | 'desvincular'>;

export const AYUDA = [
  'Soy el asistente de Monitoreo Hídrico.',
  '',
  'Comandos:',
  '/start <código> — vincula este Telegram con tu cuenta',
  '/estado — muestra tu cuenta y tus proyectos',
  '/desvincular — desvincula este Telegram',
  '/ayuda — este mensaje',
  '',
  'Para obtener el código: entra a la plataforma, abre «Mi cuenta» y elige «Vincular Telegram». El código vale 10 minutos y se usa una sola vez; no lo compartas.',
].join('\n');

const SIN_VINCULO = 'Este Telegram todavía no está vinculado a una cuenta. Entra a la plataforma, abre «Mi cuenta», genera un código y envíalo así: /start CÓDIGO';
const SIN_CONEXION = 'No pude consultar la plataforma ahora. Intenta de nuevo en unos minutos.';
const MUCHAS = 'Hay demasiadas solicitudes; espera un momento e inténtalo de nuevo.';

/** `/comando`, `/comando@NombreDelBot` y el resto del texto como argumento. */
export function interpretar(texto: string): { comando: string; argumento: string } | null {
  const m = /^\/([A-Za-z_]{1,32})(?:@[A-Za-z0-9_]{3,64})?(?:\s+([\s\S]*))?$/.exec(texto.trim());
  return m ? { comando: m[1].toLowerCase(), argumento: (m[2] ?? '').trim() } : null;
}

/** Una respuesta de error de la API → texto para el usuario (sin detalles técnicos). */
function textoDeError<T>(r: Extract<Resultado<T>, { ok: false }>, ante403: string): string {
  if (r.status === 0 || r.status >= 500) { metricas.inc('errores_api'); return SIN_CONEXION; }
  if (r.status === 429) return MUCHAS;
  if (r.status === 403) return ante403;
  if (r.status === 401 || r.status === 404) { metricas.inc('errores_api'); return 'El asistente no está disponible por ahora. Avisa al administrador de la plataforma.'; }
  return r.mensaje;
}

function listarProyectos(yo: Yo): string {
  if (!yo.proyectos.length) return 'No tienes proyectos asignados.';
  const filas = yo.proyectos.slice(0, 10).map((p) => `• ${p.nombre}${p.organizacion ? ` (${p.organizacion})` : ''} — ${p.rol}`);
  return [`Proyectos (${yo.proyectos.length}):`, ...filas, ...(yo.proyectos.length > 10 ? [`… y ${yo.proyectos.length - 10} más`] : [])].join('\n');
}

export async function responder(m: Mensaje, api: Api): Promise<string> {
  const telegramId = String(m.from!.id);
  const cmd = interpretar(m.text ?? '');
  if (!cmd) { metricas.inc('texto_libre'); return 'Por ahora solo entiendo comandos. Escribe /ayuda para verlos.'; }
  metricas.inc(`comando_${['start', 'ayuda', 'help', 'estado', 'desvincular'].includes(cmd.comando) ? cmd.comando : 'desconocido'}`);

  switch (cmd.comando) {
    case 'start': {
      if (!cmd.argumento) return `¡Hola! ${AYUDA}`;
      const r = await api.vincular(cmd.argumento, telegramId);
      if (!r.ok) { if (r.status === 400 || r.status === 409) metricas.inc('vinculaciones_rechazadas'); return textoDeError(r, SIN_VINCULO) + (r.status === 400 ? '\nGenera un código nuevo en «Mi cuenta» y vuelve a intentarlo.' : ''); }
      metricas.inc('vinculaciones_ok');
      return `Listo, ${r.data.nombre}: este Telegram quedó vinculado a tu cuenta.\nEscribe /estado para ver tus proyectos o /ayuda para ver los comandos.\nPor seguridad, si no fuiste tú quien lo hizo, desvincúlalo desde «Mi cuenta» en la plataforma.`;
    }
    case 'ayuda': case 'help': return AYUDA;
    case 'estado': {
      const r = await api.yo(telegramId);
      if (!r.ok) return textoDeError(r, SIN_VINCULO);
      return [`Cuenta vinculada: ${r.data.usuario.nombre}`, listarProyectos(r.data)].join('\n');
    }
    case 'desvincular': {
      const r = await api.desvincular(telegramId);
      if (!r.ok) return textoDeError(r, 'Este Telegram no está vinculado a ninguna cuenta.');
      metricas.inc('desvinculaciones');
      return 'Listo: desvinculé este Telegram de tu cuenta. Ya no recibirás respuestas con tus datos aquí. Para volver a vincularlo, genera un código nuevo en «Mi cuenta».';
    }
    default: return 'No conozco ese comando. Escribe /ayuda para ver los disponibles.';
  }
}
