// Donde se guardan los usuarios. Los dos almacenes tienen las mismas funciones:
//   listar()                      [{ clave, nombre, version, datos }]
//   crear(clave, nombre, datos)   false si el nombre ya esta cogido
//   guardar(clave, version, datos) false si alguien guardo antes
//   sesion() / recordar(quien)    { clave, nombre } de quien ha entrado, o null
//   copia(clave)                  el usuario de ese nombre en este navegador, o null
//   anterior()                    datos de este navegador de antes de haber usuarios, o null
import { ErrorUsuario } from './motor.js?v=e3434c0';

const CLAVE = 'quiniela-de-mentira';
export const claveDe = nombre => nombre.toLocaleLowerCase('es');

function escribir(caja, clave, valor) {
  try { caja.setItem(clave, JSON.stringify(valor)); } catch { throw new ErrorUsuario('El navegador no deja guardar datos en este sitio'); }
}

/** Solo en este navegador. `caja` es localStorage. */
export function enNavegador(caja) {
  // Se lee cada vez: puede haber otra pestaña abierta.
  const leer = () => {
    const d = JSON.parse(caja.getItem(CLAVE) ?? 'null') ?? { version: 2, sesion: null, usuarios: [] };
    if (d.version !== 1) return d;
    // La primera version no tenia usuarios: lo jugado pasa al primero que se cree.
    const { siguiente, apuestas, movimientos, estrategias } = d;
    return { version: 2, sesion: null, usuarios: [], anterior: apuestas.length || movimientos.length > 1 ? { siguiente, apuestas, movimientos, estrategias } : null };
  };
  const guardar = d => escribir(caja, CLAVE, d);
  const buscar = (d, clave) => d.usuarios.findIndex(u => claveDe(u.nombre) === clave);
  const separar = ({ nombre, ...datos }) => ({ clave: claveDe(nombre), nombre, version: JSON.stringify(datos), datos });
  return {
    compartido: false,
    listar: async () => leer().usuarios.map(separar),
    crear: async (clave, nombre, datos) => {
      const d = leer();
      if (buscar(d, clave) >= 0) return false;
      d.usuarios.push({ nombre, ...datos });
      delete d.anterior;
      guardar(d);
      return true;
    },
    guardar: async (clave, version, datos) => {
      const d = leer(), i = buscar(d, clave);
      if (i < 0 || separar(d.usuarios[i]).version !== version) return false;
      d.usuarios[i] = { nombre: d.usuarios[i].nombre, ...datos };
      guardar(d);
      return true;
    },
    sesion: () => { const d = leer(), u = d.usuarios[buscar(d, d.sesion)]; return u ? { clave: d.sesion, nombre: u.nombre } : null; },
    recordar: quien => { const d = leer(); d.sesion = quien?.clave ?? null; guardar(d); },
    copia: clave => { const d = leer(), u = d.usuarios[buscar(d, clave)]; return u ? separar(u) : null; },
    anterior: () => leer().anterior ?? null,
  };
}

/** Compartido entre dispositivos, en Supabase. */
export function enNube({ url, clave: llave }, caja, pedir = (...a) => fetch(...a)) {
  const deAqui = enNavegador(caja), SESION = CLAVE + '-sesion';
  async function llamar(funcion, datos = {}) {
    let r;
    try {
      r = await pedir(`${url}/rest/v1/rpc/${funcion}`, { method: 'POST', headers: { apikey: llave, 'Content-Type': 'application/json' }, body: JSON.stringify(datos), signal: AbortSignal.timeout(15000) });
    } catch { throw new ErrorUsuario('No se ha podido conectar con los usuarios. Revisa tu conexión a internet.'); }
    if (!r.ok) throw new ErrorUsuario('Los usuarios no están disponibles ahora mismo. Prueba dentro de un rato.');
    return r.json();
  }
  return {
    compartido: true,
    listar: () => llamar('listar_usuarios'),
    crear: async (clave, nombre, datos) => {
      const hecho = await llamar('crear_usuario', { p_clave: clave, p_nombre: nombre, p_datos: datos });
      if (hecho && deAqui.anterior()) await deAqui.crear(clave, nombre, datos); // ya tiene dueño
      return hecho;
    },
    guardar: (clave, version, datos) => llamar('guardar_usuario', { p_clave: clave, p_version: version, p_datos: datos }),
    sesion: () => JSON.parse(caja.getItem(SESION) ?? 'null'),
    recordar: quien => escribir(caja, SESION, quien),
    copia: clave => deAqui.copia(clave),
    anterior: deAqui.anterior,
  };
}
