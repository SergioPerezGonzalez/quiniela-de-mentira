// En GitHub Pages no hay servidor: local.js hace sus veces en el navegador.
const WEB = location.hostname.endsWith('.github.io') || new URLSearchParams(location.search).has('web');
async function prepararWeb() {
  const [{ crear }, { enNavegador, enNube }, { NUBE }] = await Promise.all([import('./local.js?v=695b6bc'), import('./almacenes.js?v=695b6bc'), import('./config.js?v=695b6bc')]);
  // En local, «?web» usa solo este navegador; «?web=nube» usa los usuarios reales.
  const nube = NUBE.url && (location.hostname.endsWith('.github.io') || new URLSearchParams(location.search).get('web') === 'nube');
  return { compartido: Boolean(nube), llamar: crear(nube ? enNube(NUBE, localStorage) : enNavegador(localStorage), traerJornadas) };
}
async function traerJornadas() {
  const r = await fetch('datos.json', { cache: 'no-cache' }).catch(() => null);
  if (!r?.ok) throw new Error('No se han podido cargar las jornadas. Prueba a recargar la página.');
  return r.json();
}
const web = WEB && await prepararWeb(), servidor = web && web.llamar, COMPARTIDO = web && web.compartido;

const $ = s => document.querySelector(s);
const vista = $('#vista');
const SIGNOS = '1X2', GOLES = '012M';
const num = (n, d = 0) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: 'always' }).format(n);
const eur = n => num(Number(n), 2) + ' €';
const cent = n => eur(n / 100);
const pct = (n, d = 0) => num(n * 100, d) + ' %';
const fecha = s => new Date(s + 'T12:00:00Z').toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
const hora = t => new Date(t * 1000).toLocaleString('es-ES', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
const CRITERIO = { valor: 'Probabilidad', masa: 'Lo que juega la gente', azar: 'Al azar' };

/** Crea un elemento. El texto va siempre como nodo de texto, nunca como HTML. */
function h(etq, at = {}, ...hijos) {
  const [nombre, ...clases] = etq.split('.');
  const e = document.createElement(nombre || 'div');
  if (clases.length) e.className = clases.join(' ');
  for (const [k, v] of Object.entries(at)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...hijos.flat(9).filter(x => x != null && x !== false));
  return e;
}

const poner = (...hijos) => vista.replaceChildren(...hijos.flat(9).filter(Boolean));
const plural = (n, uno, varios) => `${num(n)} ${n === 1 ? uno : varios}`;

async function api(ruta, datos) {
  if (servidor) {
    await new Promise(r => setTimeout(r)); // deja pintar antes de calcular
    return servidor(ruta, datos);
  }
  let r;
  try {
    r = await fetch('/api/' + ruta, datos && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
  } catch { throw new Error('No hay conexión con la app. ¿Sigue abierta la ventana de Python?'); }
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'Algo ha fallado');
  return j;
}

let estado, estrategias = [], avisoPropio = '', avisoRed = false;
let boleto = null, claveBoleto = '', origen = null, valoracion = null, turno = 0;

function avisar(t) { avisoPropio = t; pintarAviso(); }
function pintarAviso() {
  const s = estado?.sincronizacion;
  const t = avisoPropio || s?.error || (s?.activo ? `Actualizando jornadas… ${s.total ? `${s.hechas} de ${s.total}` : ''}` : '');
  $('#aviso').textContent = t;
  $('#aviso').hidden = !t;
}
const intentar = f => async (...a) => { try { avisar(''); await f(...a); } catch (e) { avisar(e.message); } };

function pintarSaldo() {
  $('#saldo').replaceChildren(...[h('span', {}, usuario ? `${usuario} ` : 'Saldo '), h('strong', {}, cent(estado.resumen.saldo)),
    h('button', { onclick: () => $('#ingreso').showModal() }, 'Añadir'), usuario && h('button', { onclick: salir }, 'Salir')].filter(Boolean));
}

// ---------- Jugar ----------
const vacio = () => ({ tipo: 'multiple', signos: Array(14).fill(''), pleno: ['', ''] });
function cuantas(b) { return [...b.signos, ...b.pleno].reduce((n, s) => n * s.length, 1); }
function alternar(lista, i, s, orden) {
  const v = lista[i].includes(s) ? lista[i].replace(s, '') : lista[i] + s;
  lista[i] = [...orden].filter(c => v.includes(c)).join('');
}

function casilla(j, lista, i, s, k, orden, real, gente, equipo) {
  const p = real?.[k], q = j.apostado_estimado ? null : gente?.[k];
  const valor = p != null && q != null && p - q >= 0.05;
  const e = h('button.signo' + (valor ? '.valor' : ''), {
    type: 'button', 'aria-pressed': String(lista[i].includes(s)),
    'aria-label': `${equipo}: ${s}` + (p != null ? `, probabilidad ${pct(p)}` + (q != null ? `, jugado ${pct(q)}` : '') : ''),
    onclick: () => { alternar(lista, i, s, orden); e.setAttribute('aria-pressed', String(lista[i].includes(s))); origen = null; pintarResumen(j); },
  }, h('b', {}, s), p != null && h('small', {}, pct(p)), q != null && h('small', {}, pct(q)));
  return e;
}

function verJugar() {
  const j = estado.abiertas[0];
  if (!j) {
    poner(h('section.papel.pila', {}, h('h2', {}, 'Ahora no hay ninguna jornada abierta'),
      h('p', {}, estado.sincronizacion.activo ? 'Se están descargando los datos. Tarda alrededor de un minuto la primera vez.' : 'La siguiente aparecerá aquí en cuanto se publique.'),
      h('div', {}, h('button', { onclick: actualizar }, 'Buscar jornadas'))));
    return;
  }
  const clave = `${j.temporada}-${j.jornada}`;
  if (clave !== claveBoleto) { boleto = vacio(); claveBoleto = clave; origen = null; }
  const filas = j.partidos.slice(0, 14).map((p, i) => h('div.partido', {}, h('b', {}, String(i + 1)),
    h('div.equipos', {}, `${p.local} – ${p.visitante}`, p.inicio && h('small', {}, hora(p.inicio))),
    h('div.signos', {}, [...SIGNOS].map((s, k) => casilla(j, boleto.signos, i, s, k, SIGNOS, j.real?.signos[i], j.apostado?.signos[i], `${p.local} – ${p.visitante}`)))));
  const ult = j.partidos[14];
  const pleno = h('div.pleno', {}, h('div', {}, h('h3', {}, 'Pleno al 15'), h('p.nota', {}, 'Goles de cada equipo. M es tres o más.')),
    [ult.local, ult.visitante].map((eq, i) => h('div.partido', {}, h('div.equipos', {}, eq),
      h('div.signos', {}, [...GOLES].map((s, k) => casilla(j, boleto.pleno, i, s, k, GOLES, j.real?.pleno[i], j.apostado?.pleno[i], eq))))));
  poner(h('div.jugar', {},
    h('section.papel.pila', {}, h('div', {}, h('h2', {}, `Jornada ${j.jornada}`), h('p.nota', {}, `Puedes jugar hasta el ${hora(j.cierre)}`)),
      j.apostado_estimado
        ? h('p.nota', {}, 'En cada casilla, la probabilidad real. Aún no se ha publicado lo que juega la gente: hasta entonces se estima, y las estrategias con riesgo apenas se distinguen de Favoritos. Conviene jugarlas más cerca del cierre.')
        : h('p.nota', {}, 'En cada casilla, arriba la probabilidad real y debajo el porcentaje que la juega. ', h('span.punto'), ' señala signos bastante más probables que jugados.',
          !j.apostado_oficial && ' Los porcentajes jugados aún son provisionales.'),
      h('div', {}, filas), pleno),
    h('aside.papel.resumen.pila', { id: 'resumen' })));
  pintarResumen(j);
}

function pintarResumen(j) {
  const caja = $('#resumen');
  if (!caja) return;
  const n = cuantas(boleto), faltan = [...boleto.signos, ...boleto.pleno].filter(s => !s).length;
  const coste = n * 0.75, sinSaldo = coste * 100 > estado.resumen.saldo;
  const motivo = faltan ? `Te quedan ${faltan} ${faltan === 1 ? 'casilla' : 'casillas'} por rellenar.` : n < 2 ? 'El mínimo oficial son 2 apuestas: añade un doble.'
    : n > 31104 ? 'Son demasiadas apuestas para un boleto.' : sinSaldo ? 'No tienes saldo suficiente.' : '';
  const huecoValor = h('div.pila');
  caja.replaceChildren(h('h3', {}, 'Tu boleto'),
    h('label', {}, 'Rellenar con una estrategia', h('select', {
      onchange: intentar(async ev => {
        const e = estrategias.find(x => x.nombre === ev.target.value);
        if (!e) return;
        boleto = (await api('generar', { temporada: j.temporada, jornada: j.jornada, estrategia: e })).boleto;
        origen = e.nombre;
        verJugar();
      }),
    }, h('option', { value: '' }, 'Elegir…'), estrategias.map(e => h('option', { value: e.nombre, selected: e.nombre === origen }, e.nombre)))),
    h('dl.datos', {}, h('dt', {}, 'Apuestas'), h('dd', {}, faltan ? '–' : num(n)), h('dt', {}, 'Recaudación prevista'), h('dd', {}, eur(j.recaudacion)), j.bote > 0 && [h('dt', {}, 'Bote'), h('dd', {}, eur(j.bote))]),
    h('dl.datos.total', {}, h('dt', {}, 'Coste'), h('dd', {}, faltan ? '–' : eur(coste))),
    motivo && h('p.nota', {}, motivo),
    h('button.fuerte', { disabled: !!motivo, onclick: intentar(async ev => {
      ev.target.disabled = true;
      try { await api('apuestas', { temporada: j.temporada, jornada: j.jornada, boleto, estrategia: origen }); }
      finally { ev.target.disabled = false; }
      boleto = vacio(); origen = null;
      await refrescar();
      location.hash = '#apuestas';
    }) }, 'Jugar boleto'),
    h('button', { onclick: () => { boleto = vacio(); origen = null; verJugar(); } }, 'Vaciar'), huecoValor);
  if (!motivo || sinSaldo) valorar(j, huecoValor);
}

function valorar(j, hueco) {
  const mio = ++turno;
  if (!j.real || !j.apostado) return;
  setTimeout(async () => {
    if (mio !== turno) return;
    try { valoracion = await api('valorar', { temporada: j.temporada, jornada: j.jornada, boleto }); } catch { return; }
    if (mio !== turno) return;
    const p = valoracion.probabilidad, algo = Object.values(p).reduce((a, b) => a + b, 0);
    const una = x => x <= 0 ? 'casi nula' : x > 0.1 ? pct(x) : `1 de cada ${num(Math.round(1 / x))}`;
    hueco.replaceChildren(h('h3', {}, 'Qué puedes esperar'),
      h('dl.datos', {}, h('dt', {}, '10 aciertos o más'), h('dd', {}, una(algo)), h('dt', {}, '12 o más'), h('dd', {}, una(p[12] + p[13] + p[14] + p[15])),
        h('dt', {}, '14 o el pleno'), h('dd', {}, una(p[14] + p[15])),
        h('dt', {}, 'Vuelve por cada euro'), h('dd', {}, eur(valoracion.retorno)), h('dt', {}, 'Sin contar 14 ni pleno'), h('dd', {}, eur(valoracion.sin_gordo))),
      h('p.nota', {}, 'Estimación a muy largo plazo. Lo normal en una jornada suelta es no cobrar nada.'));
  }, 350);
}

// ---------- Mis apuestas ----------
function marcas(b, comb, pleno) {
  const una = (s, r) => h('span' + (r ? (s.includes(r) ? '.ok' : '.mal') : ''), {}, s);
  return h('div.comb', {}, b.signos.map((s, i) => una(s, comb?.[i])), b.pleno.map((s, i) => una(s, pleno?.[i])));
}
/** Partido a partido: todos los signos posibles, con los jugados resaltados. */
function partidosJugados(b, j, resuelta) {
  const signos = (orden, s, r) => h('div.comb.jugados', { role: 'img', 'aria-label': `Apostado: ${[...s].join(' y ')}` + (r ? (s.includes(r) ? ', acertado' : ', fallado') : '') },
    [...orden].map(c => h('span' + (s.includes(c) ? (r ? (c === r ? '.ok' : '.mal') : '.elegido') : '.no'), {}, c)));
  const fila = (nombre, marcador, orden, s, r) => h('tr', {}, h('td', {}, nombre), h('td', {}, marcador ?? '–', resuelta && h('small', {}, r)), h('td', {}, signos(orden, s, resuelta && r)));
  const ult = j.partidos[14];
  return h('table.partidos', {}, h('thead', {}, h('tr', {}, ['Partido', 'Resultado', 'Apuesta'].map(t => h('th', {}, t)))),
    h('tbody', {}, j.partidos.slice(0, 14).map((p, i) => fila(`${i + 1}. ${p.local} – ${p.visitante}`, p.marcador, SIGNOS, b.signos[i], j.combinacion?.[i])),
      [ult.local, ult.visitante].map((eq, i) => fila(`Pleno al 15: goles de ${eq}`, ult.marcador, GOLES, b.pleno[i], j.pleno?.[i]))));
}
function tarjeta(a, js) {
  const j = js.find(x => x.temporada === a.temporada && x.jornada === a.jornada);
  const ac = a.resultado?.aciertos, pendiente = a.premio == null;
  const premiadas = ac ? [15, 14, 13, 12, 11, 10].filter(c => ac[c]).map(c => `${num(ac[c])} de ${c}`).join(', ') : '';
  return h('section.papel.pila', {}, h('div.fila.entre', {}, h('h3', {}, `Jornada ${a.jornada}`),
    h('strong' + (a.premio ? '.gana' : ''), {}, pendiente ? 'Pendiente' : a.premio ? `Premio: ${cent(a.premio)}` : 'Sin premio')),
    h('p.nota', {}, [j && fecha(j.fecha), `${num(a.columnas)} apuestas`, cent(a.coste), a.estrategia].filter(Boolean).join(' · ')),
    a.boleto.tipo === 'multiple' && (j
      ? h('details.boleto', {}, h('summary', {}, marcas(a.boleto, pendiente ? null : j.combinacion, pendiente ? null : j.pleno), h('span.ver', {}, 'Ver partidos'), h('span.ver.ocultar', {}, 'Ocultar partidos')),
        partidosJugados(a.boleto, j, !pendiente))
      : marcas(a.boleto)),
    premiadas && h('p', {}, `Aciertos: ${premiadas}`), j?.descuadre && h('p.nota', {}, `En espera: ${j.descuadre}. No se paga hasta que los datos cuadren.`));
}
const balance = r => r.ganado - r.jugado + r.en_juego;

async function verApuestas() {
  const [as, js] = await Promise.all([api('apuestas'), api('jornadas')]);
  if (ruta() !== 'apuestas') return;
  const r = estado.resumen;
  poner(h('section.papel.pila', {}, h('h2', {}, 'Mis apuestas'),
    h('dl.datos', {}, h('dt', {}, 'Jugado'), h('dd', {}, cent(r.jugado)), h('dt', {}, 'Ganado'), h('dd', {}, cent(r.ganado)),
      h('dt', {}, 'Pendiente de resultado'), h('dd', {}, cent(r.en_juego)), h('dt', {}, 'Balance de lo ya resuelto'), h('dd', {}, cent(balance(r))))),
  as.length ? as.map(a => tarjeta(a, js)) : h('section.papel.pila', {}, h('p', {}, 'Todavía no has jugado ningún boleto.'), h('div', {}, h('a', { href: '#jugar' }, 'Rellenar el primero'))));
}

// ---------- Jugadores (solo en la web) ----------
let elegido = null;
async function verJugadores() {
  const [todos, js] = await Promise.all([api('jugadores'), api('jornadas')]);
  if (ruta() !== 'jugadores') return;
  todos.sort((a, b) => balance(b.resumen) - balance(a.resumen));
  const lista = h('div.pila');
  function mostrar() {
    const j = todos.find(x => x.nombre === elegido) ?? todos.find(x => !x.yo) ?? todos[0];
    elegido = j.nombre;
    tabla.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.textContent === elegido)));
    lista.replaceChildren(h('h2', {}, `Quinielas de ${j.nombre}`), ...j.apuestas.length ? j.apuestas.slice(0, 20).map(a => tarjeta(a, js)) : [h('p.nota', {}, 'Todavía no ha jugado ningún boleto.')]);
  }
  const tabla = h('table', {}, h('thead', {}, h('tr', {}, ['Jugador', 'Balance', 'Ganado', 'En juego', 'Saldo'].map(t => h('th', {}, t)))),
    h('tbody', {}, todos.map(j => h('tr', {}, h('td', {}, h('button', { onclick: () => { elegido = j.nombre; mostrar(); } }, j.nombre)),
      h('td' + (balance(j.resumen) > 0 ? '.gana' : ''), {}, cent(balance(j.resumen))), h('td', {}, cent(j.resumen.ganado)), h('td', {}, cent(j.resumen.en_juego)), h('td', {}, cent(j.resumen.saldo))))));
  poner(h('section.papel.pila', {}, h('h2', {}, 'Jugadores'), h('p.nota', {}, 'Ordenados por balance: lo ganado menos lo jugado en jornadas ya resueltas. El saldo añadido no cuenta.'),
    h('div.tabla', {}, tabla)), lista);
  mostrar();
}

// ---------- Estrategias ----------
let borrador = { nombre: '', criterio: 'valor', riesgo: 0.3, dobles: 4, triples: 1 };
const costeDe = e => 2 ** e.dobles * 3 ** e.triples * 0.75;
const describir = e => [CRITERIO[e.criterio] + (e.criterio === 'valor' ? `, riesgo ${pct(e.riesgo)}` : ''), plural(e.dobles, 'doble', 'dobles'), plural(e.triples, 'triple', 'triples')].join(' · ');

function verEstrategias() {
  const cuerpo = h('tbody'), detalle = h('div');
  const campo = (nombre, clave, at) => h('label', {}, nombre, h('input', { ...at, value: borrador[clave], oninput: ev => { borrador[clave] = at.type === 'text' ? ev.target.value : Number(ev.target.value); pie(); } }));
  const nota = h('p.nota');
  const riesgo = campo('Riesgo', 'riesgo', { type: 'range', min: 0, max: 1, step: 0.05 });
  function pie() {
    riesgo.hidden = borrador.criterio !== 'valor';
    nota.textContent = `${eur(costeDe(borrador))} por jornada. ` + (borrador.criterio === 'valor'
      ? `Riesgo ${pct(borrador.riesgo)}: ${borrador.riesgo === 0 ? 'juega siempre lo más probable.' : 'a más riesgo, más signos que la gente juega poco. Se acierta menos, pero se reparte entre menos.'}` : '');
  }
  const editor = h('form.papel.pila', { onsubmit: intentar(async ev => {
    ev.preventDefault();
    estrategias = await api('estrategias', borrador);
    verEstrategias();
  }) }, h('h3', {}, 'Crear o cambiar una estrategia'),
  h('div.campos', {}, campo('Nombre', 'nombre', { type: 'text', maxlength: 40, required: true }),
    h('label', {}, 'Elige los signos por', h('select', { onchange: ev => { borrador.criterio = ev.target.value; pie(); } }, Object.entries(CRITERIO).map(([k, v]) => h('option', { value: k, selected: k === borrador.criterio }, v)))),
    campo('Dobles', 'dobles', { type: 'number', min: 0, max: 14 }), campo('Triples', 'triples', { type: 'number', min: 0, max: 9 }), riesgo),
  nota, h('div', {}, h('button.fuerte', {}, 'Guardar y probar')));
  pie();
  poner(h('section.papel.pila', {}, h('h2', {}, 'Estrategias'),
    h('p', {}, 'Cada una se juega en todas las jornadas terminadas de la temporada, con la recaudación y los acertantes reales.'),
    h('div.tabla', {}, h('table', {}, h('thead', {}, h('tr', {}, ['Estrategia', 'Por jornada', 'Jugado', 'Ganado', 'Volvió por euro', 'Esperado por euro', 'Sin 14 ni pleno', ''].map(t => h('th', {}, t)))), cuerpo)),
    h('p.nota', {}, 'Lo que volvió es lo que habría pasado; con tan pocas jornadas manda la suerte. Lo esperado es una estimación a muy largo plazo: en las estrategias arriesgadas casi todo sale de premios que rara vez tocan, así que tómala con cautela. ',
      'Se usan los porcentajes del cierre, algo mejores que los que verás al jugar con antelación.')), detalle, editor);
  for (const e of estrategias) {
    const f = h('tr', {}, h('td.nombre', {}, e.nombre, h('small', {}, describir(e))), h('td', {}, eur(costeDe(e))), h('td', { colspan: 5 }, 'Calculando…'), h('td'));
    cuerpo.append(f);
    api('probar', { estrategia: e }).then(r => {
      f.children[2].remove();
      f.lastChild.before(...[eur(r.gastado), eur(r.ganado), eur(r.retorno), `${eur(r.esperado.retorno)} ± ${num(r.esperado.error, 2)}`, eur(r.esperado.sin_gordo)].map(t => h('td', {}, t)));
      f.lastChild.append(h('div.fila.junta', {}, h('button', { onclick: () => { verDetalle(detalle, e, r); detalle.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } }, 'Detalle'),
        h('button', { onclick: () => { borrador = { ...e }; verEstrategias(); $('form.papel').scrollIntoView(); } }, 'Editar'),
        h('button', { onclick: intentar(async () => { if (confirm(`¿Borrar la estrategia «${e.nombre}»?`)) { estrategias = await api('borrar-estrategia', { id: e.id }); verEstrategias(); } }) }, 'Borrar')));
    }).catch(x => { f.children[2].textContent = x.message; });
  }
}
function verDetalle(caja, e, r) {
  caja.replaceChildren(h('section.papel.pila', {}, h('h3', {}, `${e.nombre}, jornada a jornada`), h('div.tabla', {}, h('table', {},
    h('thead', {}, h('tr', {}, ['Jornada', 'Coste', 'Máximo acierto', 'Premio', 'Acumulado'].map(t => h('th', {}, t)))),
    h('tbody', {}, r.filas.map(f => h('tr', {}, h('td', {}, `${f.jornada} (${fecha(f.fecha)})`), h('td', {}, eur(f.coste)), h('td', {}, f.categoria ?? 'Menos de 10'), h('td' + (f.premio > 0 ? '.gana' : ''), {}, eur(f.premio)), h('td', {}, eur(f.acumulado)))))))));
}

// ---------- Jornadas ----------
async function verJornadas() {
  const js = (await api('jornadas')).reverse();
  if (ruta() !== 'jornadas') return;
  const s = estado.sincronizacion;
  poner(h('section.papel.pila', {}, h('div.fila.entre', {}, h('h2', {}, 'Jornadas'), h('button', { onclick: actualizar, disabled: s.activo }, 'Actualizar datos')),
    h('p.nota', {}, 'Los premios publicados se recalculan con las normas oficiales. Una jornada solo se da por buena si recaudación, bote y acertantes cuadran con ellos.'),
    estado.actualizado && h('p.nota', {}, `Datos actualizados: ${hora(estado.actualizado)}.`)),
  js.map(j => h('details.papel', {}, h('summary', {}, h('strong', {}, `Jornada ${j.jornada}`), ` · ${fecha(j.fecha)} · `,
    j.escrutada ? `recaudación ${eur(j.recaudacion)}` : j.descuadre || (j.cierre > estado.ahora ? 'abierta' : 'en juego')),
  h('div.pila', {}, j.combinacion && h('div.comb', {}, [...j.combinacion, ...j.pleno].map(s => h('span', {}, s))),
    h('div.tabla', {}, h('table', {}, h('tbody', {}, j.partidos.map((p, i) => h('tr', {}, h('td', {}, `${i + 1}. ${p.local} – ${p.visitante}`), h('td', {}, p.marcador ?? '–')))))),
    j.escrutada && [h('p', {}, `Bote que se jugaba: ${eur(j.bote)}`), h('div.tabla', {}, h('table', {}, h('thead', {}, h('tr', {}, ['Categoría', 'Acertantes', 'Premio neto'].map(t => h('th', {}, t)))),
      h('tbody', {}, [15, 14, 13, 12, 11, 10].map(c => h('tr', {}, h('td', {}, c === 15 ? 'Pleno al 15' : `${c} aciertos`), h('td', {}, num(j.acertantes[c])), h('td', {}, eur(j.premios[c]))))))),
    h('p.nota', {}, 'Quien acierta el pleno cobra también el premio de 14.')]))));
}

// ---------- Usuarios (solo en la web) ----------
let usuario = null;
function verAcceso(nuevo, nombre = '') {
  const campo = h('input', { type: 'text', value: nombre, maxlength: 20, required: true, autocomplete: 'off', autocapitalize: 'words' });
  poner(h('form.papel.pila.acceso', { onsubmit: ev => { ev.preventDefault(); acceder(nuevo, campo.value); } },
    h('h2', {}, nuevo ? 'Crear usuario' : 'Entrar'),
    h('p', {}, nuevo ? 'Elige un nombre y empiezas con 100 € ficticios.' : 'Escribe tu nombre de usuario para ver tu saldo y tus quinielas.'),
    h('label', {}, 'Nombre de usuario', campo), h('button.fuerte', {}, nuevo ? 'Crear y entrar' : 'Entrar'),
    h('p', {}, nuevo ? '¿Ya tienes usuario? ' : '¿Es tu primera vez? ', h('a', { href: nuevo ? '#entrar' : '#crear' }, nuevo ? 'Entrar' : 'Crear usuario')),
    h('p.nota', {}, COMPARTIDO ? 'Puedes entrar desde cualquier dispositivo. No hay contraseña: quien sepa tu nombre puede entrar y ver o jugar tu saldo.'
      : 'Cada usuario se guarda en el navegador donde se crea. Entra siempre desde el mismo dispositivo.')));
  campo.focus();
}
const acceder = intentar(async (nuevo, nombre) => {
  usuario = (await api(nuevo ? 'crear-usuario' : 'entrar', { nombre })).nombre;
  await iniciar();
  if (ruta() === 'jugar') await pintar(); else location.hash = '#jugar';
});
const salir = intentar(async () => {
  await api('salir', {});
  usuario = null; boleto = null; claveBoleto = ''; origen = null; turno++;
  if (ruta() === 'entrar') await pintar(); else location.hash = '#entrar';
});

// ---------- Navegación ----------
const VISTAS = { entrar: () => verAcceso(false), crear: () => verAcceso(true), jugar: verJugar, apuestas: verApuestas, ...(WEB && { jugadores: verJugadores }), estrategias: verEstrategias, jornadas: verJornadas };
const ACCESO = ['entrar', 'crear'];
function ruta() {
  const r = location.hash.slice(1), fuera = WEB && !usuario;
  if (fuera) return ACCESO.includes(r) ? r : 'entrar';
  return VISTAS[r] && !ACCESO.includes(r) ? r : 'jugar';
}
const pintar = intentar(async () => {
  $('#pestanas').hidden = $('#saldo').hidden = WEB && !usuario;
  $('nav a[href="#jugadores"]').hidden = !WEB;
  document.querySelectorAll('nav a').forEach(a => a.hash.slice(1) === ruta() ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  await VISTAS[ruta()]();
});
async function refrescar() { if (WEB && !usuario) return; estado = await api('estado'); pintarSaldo(); pintarAviso(); }
const actualizar = intentar(async () => {
  await api('actualizar', {});
  await refrescar();
  if (WEB) await pintar(); else vigilar();
});
let reloj, vueltas = 0, listo = false;
async function vigilar() {
  clearTimeout(reloj);
  const activo = estado?.sincronizacion.activo;
  try {
    if (!listo) await arrancar();
    else {
      if (WEB && ++vueltas % 10 === 0) await api('actualizar', {}); // cada 10 minutos
      await refrescar();
    }
    if (avisoRed) avisar('');
    avisoRed = false;
    if (activo && !estado.sincronizacion.activo) pintar();
  } catch (e) { avisar(e.message); avisoRed = true; }
  reloj = setTimeout(vigilar, estado?.sincronizacion.activo ? 1500 : listo ? 60000 : 10000);
}

$('#ingreso').addEventListener('close', intentar(async () => {
  if ($('#ingreso').returnValue !== 'si') return;
  await api('ingresos', { importe: Number($('#importe').value) });
  await refrescar();
  if (ruta() === 'jugar' && estado.abiertas[0]) pintarResumen(estado.abiertas[0]);
}));
window.addEventListener('hashchange', pintar);
async function iniciar() { await refrescar(); estrategias = await api('estrategias'); }
async function arrancar() {
  if (WEB) {
    usuario = (await api('sesion')).nombre;
    await api('actualizar', {});
  }
  if (!WEB || usuario) await iniciar();
  listo = true;
  await pintar();
}
await vigilar();
