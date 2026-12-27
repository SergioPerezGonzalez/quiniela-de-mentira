// Version web: hace de servidor dentro del navegador. Las mismas rutas que
// quiniela/servidor.py, con los datos guardados solo en este dispositivo.
import * as m from './motor.js';

const CLAVE = 'quiniela-de-mentira', SALDO_INICIAL = 10000;
const INICIALES = [['Favoritos', 'valor', 0], ['Equilibrada', 'valor', 0.3], ['Contracorriente', 'valor', 0.6], ['Lo que juega la gente', 'masa', 0], ['Al azar', 'azar', 0]];
const falla = t => { throw new m.ErrorUsuario(t); };
const suma = v => v.reduce((a, b) => a + b, 0);

export function crear(caja, reloj = () => Math.floor(Date.now() / 1000)) {
  const nuevo = () => ({
    version: 1, siguiente: 100, jornadas: [], apuestas: [],
    movimientos: [{ fecha: reloj(), tipo: 'ingreso', importe: SALDO_INICIAL }],
    estrategias: INICIALES.map(([nombre, criterio, riesgo], i) => ({ id: i + 1, nombre, criterio, riesgo, dobles: 4, triples: 1 })),
  });
  // Se lee cada vez: puede haber otra pestaña abierta.
  const leer = () => { const t = caja.getItem(CLAVE); return t ? JSON.parse(t) : nuevo(); };
  const guardar = d => { try { caja.setItem(CLAVE, JSON.stringify(d)); } catch { falla('El navegador no deja guardar datos en este sitio'); } };
  const cambiar = f => { const d = leer(), r = f(d); guardar(d); return r; };
  const saldo = d => suma(d.movimientos.map(x => x.importe));
  const buscar = (d, t, n) => d.jornadas.find(j => j.temporada === Number(t) && j.jornada === Number(n)) || falla('Esa jornada no existe');
  const resumen = (d = leer()) => {
    const de = t => suma(d.movimientos.filter(x => x.tipo === t).map(x => x.importe));
    return { saldo: saldo(d), ingresado: de('ingreso'), jugado: -de('apuesta'), ganado: de('premio'), en_juego: suma(d.apuestas.filter(a => a.premio == null).map(a => a.coste)) };
  };

  function liquidar(d, j) {
    const mias = d.apuestas.filter(a => a.temporada === j.temporada && a.jornada === j.jornada && a.premio == null);
    m.premiar(mias.map(a => a.boleto), j).forEach((r, i) => {
      mias[i].resultado = r;
      mias[i].premio = r.neto;
      if (r.neto) d.movimientos.push({ fecha: reloj(), tipo: 'premio', importe: r.neto, apuesta: mias[i].id });
    });
  }

  /** Comprueba una jornada del archivo; lo que venga mal no entra. */
  function revisar(j) {
    const prob = v => v == null || (v.signos?.length === 14 && v.pleno?.length === 2
      && [...v.signos.map(x => [x, 3]), ...v.pleno.map(x => [x, 4])].every(([x, n]) => x?.length === n && x.every(y => y > 0 && y < 1)));
    const bien = Number.isInteger(j?.temporada) && Number.isInteger(j.jornada) && /^\d{4}-\d\d-\d\d$/.test(j.fecha)
      && j.partidos?.length === 15 && j.partidos.every(p => typeof p.local === 'string' && typeof p.visitante === 'string')
      && Number(j.recaudacion) > 0 && Number(j.bote) >= 0 && prob(j.real) && prob(j.apostado) && (j.cierre == null || Number.isInteger(j.cierre));
    if (!bien) falla('El archivo no tiene el formato esperado. Genera uno nuevo con «python app.py --exportar».');
    const conResultado = /^[1X2]{14}$/.test(j.combinacion ?? '') && /^[012M]{2}$/.test(j.pleno ?? '')
      && m.CATEGORIAS.every(c => Number.isInteger(j.acertantes?.[c]) && Number(j.premios?.[c]) >= 0);
    if (j.combinacion && !conResultado) falla(`El resultado de la jornada ${j.jornada} está incompleto`);
    const descuadre = conResultado ? m.descuadre(j) : null;
    return { ...j, recaudacion: Number(j.recaudacion), bote: Number(j.bote), descuadre, escrutada: conResultado && !descuadre };
  }

  const rutas = {
    estado: () => {
      const d = leer(), ahora = reloj();
      return { resumen: resumen(d), ahora, sincronizacion: { activo: false }, abiertas: d.jornadas.filter(j => !j.escrutada && j.cierre > ahora).map(m.conApostado) };
    },
    jornadas: () => leer().jornadas,
    estrategias: x => x ? cambiar(d => {
      const nombre = String(x.nombre ?? '').trim().slice(0, 40), e = m.validar(x);
      if (!nombre) falla('Ponle un nombre a la estrategia');
      const vieja = d.estrategias.find(y => y.nombre === nombre);
      if (vieja) Object.assign(vieja, e); else d.estrategias.push({ id: d.siguiente++, nombre, ...e });
      return d.estrategias;
    }) : leer().estrategias,
    'borrar-estrategia': x => cambiar(d => (d.estrategias = d.estrategias.filter(e => e.id !== x.id))),
    apuestas: x => x ? cambiar(d => {
      const boleto = m.normalizar(x.boleto), j = buscar(d, x.temporada, x.jornada), coste = m.coste(boleto), ahora = reloj();
      if (j.escrutada || !j.cierre || ahora >= j.cierre) falla('El plazo de esta jornada ya está cerrado');
      if (coste > saldo(d)) falla('No tienes saldo suficiente para este boleto');
      const id = d.siguiente++;
      d.apuestas.push({ id, temporada: j.temporada, jornada: j.jornada, creada: ahora, boleto, columnas: m.numApuestas(boleto), coste, estrategia: x.estrategia || null, resultado: null, premio: null });
      d.movimientos.push({ fecha: ahora, tipo: 'apuesta', importe: -coste, apuesta: id });
      return { id };
    }) : leer().apuestas.toReversed(),
    ingresos: x => cambiar(d => {
      const c = m.centimos(x.importe);
      if (!(c >= 100 && c <= 1000000)) falla('El ingreso debe estar entre 1 € y 10.000 €');
      d.movimientos.push({ fecha: reloj(), tipo: 'ingreso', importe: c });
    }),
    generar: x => { const j = m.conApostado(buscar(leer(), x.temporada, x.jornada)); return { boleto: m.generar(j, m.validar(x.estrategia)) }; },
    valorar: x => m.esperanza(m.conApostado(buscar(leer(), x.temporada, x.jornada)), m.normalizar(x.boleto)),
    probar: x => {
      const e = m.validar(x.estrategia), js = leer().jornadas.filter(j => j.escrutada && j.real && j.apostado);
      if (!js.length) falla('Aún no hay jornadas terminadas: carga los datos');
      return { ...m.retroceso(js, e), esperado: m.esperanzaMedia(js, e) };
    },
    importar: x => {
      if (!Array.isArray(x) || !x.length) falla('El archivo no contiene jornadas');
      const nuevas = x.map(revisar);
      return cambiar(d => {
        for (const j of nuevas) {
          const i = d.jornadas.findIndex(y => y.temporada === j.temporada && y.jornada === j.jornada), antes = d.jornadas[i];
          if (antes?.escrutada) continue; // una jornada pagada no cambia
          j.cierre ??= antes?.cierre ?? null;
          if (antes) d.jornadas[i] = j; else d.jornadas.push(j);
          if (j.escrutada) liquidar(d, j);
        }
        d.jornadas.sort((a, b) => a.temporada - b.temporada || a.jornada - b.jornada);
        return { jornadas: nuevas.length };
      });
    },
  };
  return (ruta, datos) => (rutas[ruta] ?? (() => falla('No existe')))(datos);
}
