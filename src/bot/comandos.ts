import type { ClienteApi, Resultado, Yo } from '../api/cliente.js';
import { metricas } from '../lib/metricas.js';
import type { Mensaje } from '../telegram/tipos.js';
import { SIN_VINCULO, type Navegador } from './navegacion.js';
import { final, type Vista } from './vistas.js';
import type { Asistente } from '../asistente/asistente.js';

/**
 * Comandos de texto. Todo es determinista: no hay IA ni lenguaje libre. Cada respuesta sale de lo que dice mh-api; el bot no calcula, no decide permisos
 * y no guarda nada. Las consultas de la fase 4 (menús, estaciones, alarmas…) las resuelve `Navegador`; aquí quedan la cuenta y la ayuda.
 */
export type Api = Pick<ClienteApi, 'vincular' | 'yo' | 'desvincular'>;

export const AYUDA = [
  'Soy el asistente de Monitoreo Hídrico. Por ahora solo consulto: no modifico nada.',
  '',
  'Comandos:',
  '/menu — menú principal con botones',
  '/buscar <texto> — busca una estación por nombre',
  '/panel — estado general del proyecto',
  '/alarmas — alarmas abiertas',
  '/derechos — saldo de derechos de agua',
  '/bitacora — últimas entradas de la bitácora',
  '/motor — estado del motor de alarmas',
  '/proyecto — cambiar de proyecto',
  '/cancelar — cancela lo que estés haciendo (un registro o una confirmación a medias)',
  '/estado — tu cuenta y tus proyectos',
  '/start <código> — vincula este Telegram con tu cuenta',
  '/desvincular — desvincula este Telegram',
  '',
  'Para obtener el código: entra a la plataforma, abre «Mi cuenta» y elige «Vincular Telegram». El código vale 10 minutos y se usa una sola vez; no lo compartas.',
].join('\n');

const SIN_CONEXION = 'No pude consultar la plataforma ahora. Intenta de nuevo en unos minutos.';
const MUCHAS = 'Hay demasiadas solicitudes; espera un momento e inténtalo de nuevo.';

/** `/comando`, `/comando@NombreDelBot` y el resto del texto como argumento. */
export function interpretar(texto: string): { comando: string; argumento: string } | null {
  const m = /^\/([A-Za-zÁÉÍÓÚáéíóúñÑ_]{1,32})(?:@[A-Za-z0-9_]{3,64})?(?:\s+([\s\S]*))?$/.exec(texto.trim());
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

const COMANDOS = ['start', 'ayuda', 'help', 'estado', 'desvincular', 'menu', 'menú', 'inicio', 'proyecto', 'proyectos', 'panel', 'alarmas', 'derechos', 'bitacora', 'bitácora', 'motor', 'buscar', 'cancelar'];

export async function responder(m: Mensaje, api: Api, nav?: Navegador, asistente?: Asistente): Promise<Vista> {
  const telegramId = String(m.from!.id);
  const cmd = interpretar(m.text ?? '');
  if (!cmd) {
    // Con una acción a medias (comentario, título, valor…) el texto es la respuesta a lo que se pidió.
    const dialogo = nav?.texto(telegramId, m.text ?? '');
    if (dialogo) { metricas.inc('texto_dialogo'); return dialogo; }
    // Con el asistente de IA encendido, el texto libre es una pregunta; si no, el bot solo entiende comandos y botones.
    if (asistente) { metricas.inc('texto_asistente'); return final(await asistente.responder(telegramId, m.text ?? '')); }
    metricas.inc('texto_libre');
    return { texto: 'Por ahora solo entiendo comandos y botones. Escribe /menu para empezar o /ayuda para ver los comandos.' };
  }
  // Cualquier comando abandona lo que estuviera a medias (así un comando nunca queda «tragado» como respuesta de un diálogo).
  const abandonada = nav?.cancelarTodo(telegramId) ?? false;
  if (cmd.comando === 'cancelar') { metricas.inc('comando_cancelar'); return { texto: abandonada ? 'Cancelado: no se hizo ningún cambio.' : 'No hay nada en curso que cancelar.' }; }
  metricas.inc(`comando_${COMANDOS.includes(cmd.comando) ? cmd.comando.normalize('NFD').replace(/[̀-ͯ]/g, '') : 'desconocido'}`);

  switch (cmd.comando) {
    case 'start': {
      if (!cmd.argumento) return { texto: `¡Hola! ${AYUDA}` };
      const r = await api.vincular(cmd.argumento, telegramId);
      if (!r.ok) { if (r.status === 400 || r.status === 409) metricas.inc('vinculaciones_rechazadas'); return { texto: textoDeError(r, SIN_VINCULO) + (r.status === 400 ? '\nGenera un código nuevo en «Mi cuenta» y vuelve a intentarlo.' : '') }; }
      metricas.inc('vinculaciones_ok');
      return { texto: `Listo, ${r.data.nombre}: este Telegram quedó vinculado a tu cuenta.\nEscribe /menu para consultar tus proyectos o /ayuda para ver los comandos.\nPor seguridad, si no fuiste tú quien lo hizo, desvincúlalo desde «Mi cuenta» en la plataforma.` };
    }
    case 'ayuda': case 'help': return { texto: AYUDA };
    case 'estado': {
      const r = await api.yo(telegramId);
      if (!r.ok) return { texto: textoDeError(r, SIN_VINCULO) };
      return { texto: [`Cuenta vinculada: ${r.data.usuario.nombre}`, listarProyectos(r.data)].join('\n') };
    }
    case 'desvincular': {
      const r = await api.desvincular(telegramId);
      if (!r.ok) return { texto: textoDeError(r, 'Este Telegram no está vinculado a ninguna cuenta.') };
      metricas.inc('desvinculaciones');
      return { texto: 'Listo: desvinculé este Telegram de tu cuenta. Ya no recibirás respuestas con tus datos aquí. Para volver a vincularlo, genera un código nuevo en «Mi cuenta».' };
    }
    default: {
      const v = nav ? await nav.comando(cmd.comando, cmd.argumento, telegramId) : null;
      return v ? final(v) : { texto: 'No conozco ese comando. Escribe /ayuda para ver los disponibles.' };
    }
  }
}
