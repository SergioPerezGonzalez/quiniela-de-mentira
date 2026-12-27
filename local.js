// Version web: hace de servidor dentro del navegador. Las mismas rutas que
// quiniela/servidor.py, mas usuarios por nombre (sin contraseña: es un juego).
// Usuarios, saldos y apuestas se guardan solo en este navegador; las jornadas
// vienen de datos.json, que publica .github/workflows/publicar.yml.
import * as m from './motor.js?v=480fffe';

const CLAVE = 'quiniela-de-mentira', SALDO_INICIAL = 10000;
const INICIALES = [['Favoritos', 'valor', 0], ['Equilibrada', 'valor', 0.3], ['Contracorriente', 'valor', 0.6], ['Lo que juega la gente', 'masa', 0], ['Al azar', 'azar', 0]];
const falla = t => { throw new m.ErrorUsuario(t); };
const suma = v => v.reduce((a, b) => a + b, 0);

const claveDe = nombre => nombre.toLocaleLowerCase('es');

/** `traer` devuelve el contenido de datos.json; `caja` es localStorage. */
export function crear(caja, traer, reloj = () => Math.floor(Date.now() / 1000)) {
  let jornadas = [], actualizado = null;
  const perfil = () => ({
    siguiente: 100, apuestas: [], movimientos: [{ fecha: reloj(), tipo: 'ingreso', importe: SALDO_INICIAL }],
    estrategias: INICIALES.map(([nombre, criterio, riesgo], i) => ({ id: i + 1, nombre, criterio, riesgo, dobles: 4, triples: 1 })),
  });
  // Se lee cada vez: puede haber otra pestaña abierta.
  const leer = () => {
    const d = JSON.parse(caja.getItem(CLAVE) ?? 'null') ?? { version: 2, sesion: null, usuarios: [] };
    if (d.version !== 1) return d;
    // La primera version no tenia usuarios: lo jugado pasa al primero que se cree.
    const { siguiente, apuestas, movimientos, estrategias } = d;
    return { version: 2, sesion: null, usuarios: [], anterior: apuestas.length || movimientos.length > 1 ? { siguiente, apuestas, movimientos, estrategias } : null };
  };
  const guardar = d => { try { caja.setItem(CLAVE, JSON.stringify(d)); } catch { falla('El navegador no deja guardar datos en este sitio'); } };
  const yo = d => d.usuarios.find(u => claveDe(u.nombre) === d.sesion) ?? falla('Entra con tu usuario');
  const mio = () => yo(leer());
  const cambiar = f => { const d = leer(), r = f(yo(d)); guardar(d); return r; };
  const nombreDe = x => {
    const n = String(x?.nombre ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
    if (!n) falla('Escribe un nombre');
    if (n.length > 20) falla('El nombre puede tener 20 letras como máximo');
    return n;
  };
  const saldo = u => suma(u.movimientos.map(x => x.importe));
  const buscar = (t, n) => jornadas.find(j => j.temporada === Number(t) && j.jornada === Number(n)) || falla('Esa jornada no existe');
  const resumen = u => {
    const de = t => suma(u.movimientos.filter(x => x.tipo === t).map(x => x.importe));
    return { saldo: saldo(u), ingresado: de('ingreso'), jugado: -de('apuesta'), ganado: de('premio'), en_juego: suma(u.apuestas.filter(a => a.premio == null).map(a => a.coste)) };
  };

  /** Paga a todos los usuarios lo pendiente de jornadas ya escrutadas. */
  function liquidar() {
    const d = leer();
    let hay = false;
    for (const u of d.usuarios) for (const j of jornadas.filter(x => x.escrutada)) {
      const mias = u.apuestas.filter(a => a.temporada === j.temporada && a.jornada === j.jornada && a.premio == null);
      if (!mias.length) continue;
      hay = true;
      m.premiar(mias.map(a => a.boleto), j).forEach((r, i) => {
        mias[i].resultado = r;
        mias[i].premio = r.neto;
        if (r.neto) u.movimientos.push({ fecha: reloj(), tipo: 'premio', importe: r.neto, apuesta: mias[i].id });
      });
    }
    if (hay) guardar(d);
  }

  /** Comprueba una jornada del archivo; lo que venga mal no entra. */
  function revisar(j) {
    const prob = v => v == null || (v.signos?.length === 14 && v.pleno?.length === 2
      && [...v.signos.map(x => [x, 3]), ...v.pleno.map(x => [x, 4])].every(([x, n]) => x?.length === n && x.every(y => y > 0 && y < 1)));
    const bien = Number.isInteger(j?.temporada) && Number.isInteger(j.jornada) && /^\d{4}-\d\d-\d\d$/.test(j.fecha)
      && j.partidos?.length === 15 && j.partidos.every(p => typeof p.local === 'string' && typeof p.visitante === 'string')
      && Number(j.recaudacion) > 0 && Number(j.bote) >= 0 && prob(j.real) && prob(j.apostado) && (j.cierre == null || Number.isInteger(j.cierre));
    if (!bien) falla('Los datos de las jornadas no son válidos');
    const conResultado = /^[1X2]{14}$/.test(j.combinacion ?? '') && /^[012M]{2}$/.test(j.pleno ?? '')
      && m.CATEGORIAS.every(c => Number.isInteger(j.acertantes?.[c]) && Number(j.premios?.[c]) >= 0);
    if (j.combinacion && !conResultado) falla(`El resultado de la jornada ${j.jornada} está incompleto`);
    const descuadre = conResultado ? m.descuadre(j) : null;
    return { ...j, recaudacion: Number(j.recaudacion), bote: Number(j.bote), descuadre, escrutada: conResultado && !descuadre };
  }

  const rutas = {
    sesion: () => { const d = leer(); return { nombre: d.usuarios.find(u => claveDe(u.nombre) === d.sesion)?.nombre ?? null }; },
    entrar: x => {
      const d = leer(), n = nombreDe(x), u = d.usuarios.find(y => claveDe(y.nombre) === claveDe(n));
      if (!u) falla(`No hay ningún usuario «${n}» en este dispositivo`);
      d.sesion = claveDe(n);
      guardar(d);
      return { nombre: u.nombre };
    },
    'crear-usuario': x => {
      const d = leer(), n = nombreDe(x);
      if (d.usuarios.some(u => claveDe(u.nombre) === claveDe(n))) falla(`Ya existe el usuario «${n}». Entra con él o elige otro nombre.`);
      d.usuarios.push({ nombre: n, ...(d.anterior ?? perfil()) });
      delete d.anterior;
      d.sesion = claveDe(n);
      guardar(d);
      return { nombre: n };
    },
    salir: () => { const d = leer(); d.sesion = null; guardar(d); return {}; },
    actualizar: async () => {
      const t = await traer(), nuevas = t?.jornadas;
      if (!Array.isArray(nuevas) || !nuevas.length) falla('Los datos de las jornadas no son válidos');
      jornadas = nuevas.map(revisar).sort((a, b) => a.temporada - b.temporada || a.jornada - b.jornada);
      actualizado = t.actualizado ?? null;
      liquidar();
      return {};
    },
    estado: () => {
      const ahora = reloj();
      return { resumen: resumen(mio()), ahora, actualizado, sincronizacion: { activo: false }, abiertas: jornadas.filter(j => !j.escrutada && j.cierre > ahora).map(m.conApostado) };
    },
    jornadas: () => [...jornadas],
    estrategias: x => x ? cambiar(u => {
      const nombre = String(x.nombre ?? '').trim().slice(0, 40), e = m.validar(x);
      if (!nombre) falla('Ponle un nombre a la estrategia');
      const vieja = u.estrategias.find(y => y.nombre === nombre);
      if (vieja) Object.assign(vieja, e); else u.estrategias.push({ id: u.siguiente++, nombre, ...e });
      return u.estrategias;
    }) : mio().estrategias,
    'borrar-estrategia': x => cambiar(u => (u.estrategias = u.estrategias.filter(e => e.id !== x.id))),
    apuestas: x => x ? cambiar(u => {
      const boleto = m.normalizar(x.boleto), j = buscar(x.temporada, x.jornada), coste = m.coste(boleto), ahora = reloj();
      if (j.escrutada || !j.cierre || ahora >= j.cierre) falla('El plazo de esta jornada ya está cerrado');
      if (coste > saldo(u)) falla('No tienes saldo suficiente para este boleto');
      const id = u.siguiente++;
      u.apuestas.push({ id, temporada: j.temporada, jornada: j.jornada, creada: ahora, boleto, columnas: m.numApuestas(boleto), coste, estrategia: x.estrategia || null, resultado: null, premio: null });
      u.movimientos.push({ fecha: ahora, tipo: 'apuesta', importe: -coste, apuesta: id });
      return { id };
    }) : mio().apuestas.toReversed(),
    ingresos: x => cambiar(u => {
      const c = m.centimos(x.importe);
      if (!(c >= 100 && c <= 1000000)) falla('El ingreso debe estar entre 1 € y 10.000 €');
      u.movimientos.push({ fecha: reloj(), tipo: 'ingreso', importe: c });
    }),
    generar: x => ({ boleto: m.generar(m.conApostado(buscar(x.temporada, x.jornada)), m.validar(x.estrategia)) }),
    valorar: x => m.esperanza(m.conApostado(buscar(x.temporada, x.jornada)), m.normalizar(x.boleto)),
    probar: x => {
      const e = m.validar(x.estrategia), js = jornadas.filter(j => j.escrutada && j.real && j.apostado);
      if (!js.length) falla('Aún no hay jornadas terminadas');
      return { ...m.retroceso(js, e), esperado: m.esperanzaMedia(js, e) };
    },
  };
  return (ruta, datos) => (rutas[ruta] ?? (() => falla('No existe')))(datos);
}
