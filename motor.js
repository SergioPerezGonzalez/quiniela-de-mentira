// Motor de la version web: el mismo calculo que quiniela/*.py, sin servidor.
// El dinero se calcula con enteros (BigInt) y se redondea a centimos al final.
// tests/test_paridad.py comprueba que coincide con Python.

export const SIGNOS = '1X2', GOLES = '012M';
export const CATEGORIAS = [15, 14, 13, 12, 11, 10];
export const MAX_APUESTAS = 31104;
const PRECIO = 75; // centimos por apuesta
const MILESIMAS = { 15: 75n, 14: 160n, 13: 75n, 12: 75n, 11: 75n, 10: 90n }; // de la recaudacion
const EXENTO = 4000000; // centimos
const K = 1000n; // los fondos van en milesimas de centimo

export class ErrorUsuario extends Error {}
const falla = t => { throw new ErrorUsuario(t); };
const suma = v => v.reduce((a, b) => a + b, 0);

/** Texto o numero en euros a centimos enteros. */
export const centimos = x => Math.round(Number(x) * 100);
const redondear = ([f, n]) => Number((2n * f + K * n) / (2n * K * n));
/** Premio en centimos tras el 20 % sobre lo que pase de 40.000 EUR. */
export const neto = c => c <= EXENTO ? c : c - Math.floor((c - EXENTO + 2) / 5);

// ---------- Reparto (normas 7 y 8) ----------
function agrupar(cats, f, n) {
  const g = [];
  for (const c of cats) {
    g.push([[c], f[c], n[c]]);
    while (g.length > 1) {
      const a = g.at(-2), b = g.at(-1);
      if (a[1] * b[2] >= b[1] * a[2]) break; // norma 7.4
      g.splice(-2, 2, [[...a[0], ...b[0]], a[1] + b[1], a[2] + b[2]]);
    }
  }
  const r = {};
  for (const [cs, fondo, k] of g) for (const c of cs) r[c] = [fondo, k];
  return r;
}
const menorQue = ([f, n], cent) => f < BigInt(cent) * K * n;

/** Premios brutos por apuesta, en centimos. Todo entra en centimos. */
export function repartir(recaudacion, acertantes, bote = 0) {
  const n = {}, f = {}, premios = {};
  for (const c of CATEGORIAS) {
    n[c] = BigInt(acertantes[c] || 0);
    f[c] = BigInt(recaudacion) * MILESIMAS[c];
    premios[c] = 0;
  }
  f[15] += BigInt(bote) * K;
  if (n[15]) premios[15] = redondear([f[15], n[15]]);
  let arrastre = 0n; // norma 7.3
  for (const c of [13, 12, 11, 10]) {
    f[c] += arrastre;
    arrastre = n[c] ? 0n : f[c];
  }
  let cats = [14, 13, 12, 11, 10].filter(c => n[c]);
  let u = agrupar(cats, f, n);
  for (const c of [11, 12, 13]) { // norma 7.5
    const sup = cats.filter(k => k > c);
    if (cats.includes(c) && sup.length && menorQue(u[c], 100)) {
      f[Math.min(...sup)] += f[c];
      cats = cats.filter(k => k !== c);
      u = agrupar(cats, f, n);
    }
  }
  if (cats.includes(10) && menorQue(u[10], 150)) { // norma 7.6
    cats = cats.filter(k => k !== 10);
    u = agrupar(cats, f, n);
  }
  for (const c of cats) premios[c] = redondear(u[c]);
  return premios;
}

// ---------- Boletos ----------
function marcas(v, validas, donde) {
  if (typeof v !== 'string' || !v) falla(`Falta el pronóstico de ${donde}`);
  if ([...v].some(c => !validas.includes(c)) || new Set(v).size !== v.length) falla(`Pronóstico no válido en ${donde}`);
  return [...validas].filter(c => v.includes(c)).join('');
}
export function normalizar(b) {
  if (b?.tipo !== 'multiple' || b.signos?.length !== 14 || b.pleno?.length !== 2) falla('Boleto no válido');
  const r = { tipo: 'multiple', signos: b.signos.map((s, i) => marcas(s, SIGNOS, `partido ${i + 1}`)), pleno: b.pleno.map(p => marcas(p, GOLES, 'Pleno al 15')) };
  const n = numApuestas(r);
  if (n < 2) falla('El mínimo oficial son 2 apuestas: añade un doble');
  if (n > MAX_APUESTAS) falla(`Demasiadas apuestas; el máximo aquí son ${MAX_APUESTAS}`);
  return r;
}
export const numApuestas = b => [...b.signos, ...b.pleno].reduce((n, s) => n * s.length, 1);
export const coste = b => numApuestas(b) * PRECIO;

export function escrutar(b, combinacion, pleno) {
  let n = [1, ...Array(14).fill(0)];
  b.signos.forEach((s, i) => {
    const bien = s.includes(combinacion[i]) ? 1 : 0, mal = s.length - bien;
    n = n.map((x, k) => x * mal + (k ? n[k - 1] * bien : 0));
  });
  const m = b.pleno[0].length * b.pleno[1].length, r = {};
  for (const c of [14, 13, 12, 11, 10]) r[c] = n[c] * m;
  r[15] = b.pleno[0].includes(pleno[0]) && b.pleno[1].includes(pleno[1]) ? n[14] : 0;
  return r;
}

/** Suma mis boletos al concurso real y devuelve lo que cobra cada uno. */
export function premiar(boletos, j) {
  const aciertos = boletos.map(b => escrutar(b, j.combinacion, j.pleno)), total = {};
  for (const c of CATEGORIAS) total[c] = (j.acertantes[c] || 0) + suma(aciertos.map(a => a[c]));
  const p = repartir(centimos(j.recaudacion) + suma(boletos.map(coste)), total, centimos(j.bote));
  return aciertos.map(a => ({
    aciertos: a, unitarios: p,
    neto: suma([13, 12, 11, 10].map(c => a[c] * neto(p[c]))) + (a[14] - a[15]) * neto(p[14]) + a[15] * neto(p[14] + p[15]),
  }));
}

/** Los premios publicados deben salir de la recaudacion, el bote y los acertantes. */
export function descuadre(j) {
  const p = repartir(centimos(j.recaudacion), j.acertantes, centimos(j.bote));
  const malos = CATEGORIAS.filter(c => Math.abs(neto(p[c]) - centimos(j.premios[c])) > 2);
  return malos.length ? `No cuadran los premios de ${malos.join(', ')}` : null;
}

// ---------- Estrategias ----------
const GAMMA = { signos: 1.35, pleno: 1.15 }, PESO_REAL = 0.5;
const MEZCLA = [[0, 0.15], [0.12, 0.2], [0.3, 0.25], [0.55, 0.25], [1, 0.15]];

export function conApostado(j) {
  if (j.apostado || !j.real) return j;
  const q = {};
  for (const k in GAMMA) q[k] = j.real[k].map(p => { const v = p.map(x => x ** GAMMA[k]), t = suma(v); return v.map(x => x / t); });
  return { ...j, apostado: q, apostado_estimado: true };
}

export function validar(e) {
  const r = { criterio: e?.criterio, riesgo: Number(e?.riesgo ?? 0), dobles: Number(e?.dobles ?? 0), triples: Number(e?.triples ?? 0) };
  if (!['valor', 'masa', 'azar'].includes(r.criterio)) falla('Criterio desconocido');
  if (!(r.riesgo >= 0 && r.riesgo <= 1)) falla('El riesgo va de 0 a 1');
  if (![r.dobles, r.triples].every(x => Number.isInteger(x) && x >= 0) || r.dobles + r.triples > 14) falla('Dobles y triples no pueden pasar de 14 partidos');
  if (!(r.dobles + r.triples)) falla('Hace falta al menos un doble (mínimo oficial: 2 apuestas)');
  return r;
}

/** Generador con semilla (mulberry32): mismos datos, mismo resultado. */
function azar(texto) {
  let s = 2166136261;
  for (const c of String(texto)) s = Math.imul(s ^ c.codePointAt(0), 16777619);
  return () => {
    s = s + 0x6D2B79F5 | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function pesos(p, q, e, rng) {
  if (e.criterio === 'azar') return p.map(rng);
  return e.criterio === 'masa' ? [...q] : p.map((x, i) => x * q[i] ** -e.riesgo);
}

function repartoMultiples(ws, dobles, triples) {
  let mejor = new Map([['0,0', [0, []]]]);
  for (const w of ws) {
    const o = [...w].sort((a, b) => b - a), gana = [0, Math.log((o[0] + o[1]) / o[0]), Math.log((o[0] + o[1] + o[2]) / o[0])], sig = new Map();
    for (const [clave, [v, plan]] of mejor) {
      const [d, t] = clave.split(',').map(Number);
      [[d, t], [d + 1, t], [d, t + 1]].forEach(([a, b], k) => {
        const c = `${a},${b}`;
        if (a <= dobles && b <= triples && (!sig.has(c) || v + gana[k] > sig.get(c)[0])) sig.set(c, [v + gana[k], [...plan, k + 1]]);
      });
    }
    mejor = sig;
  }
  return mejor.get(`${dobles},${triples}`)[1];
}

const exigir = j => { if (!j.real || !j.apostado) falla('Todavía no hay probabilidades publicadas para esta jornada'); };

export function generar(j, e) {
  exigir(j);
  const rng = azar(`${j.temporada}-${j.jornada}-${e.dobles}-${e.triples}`);
  const ws = j.real.signos.map((p, i) => pesos(p, j.apostado.signos[i], e, rng));
  const signos = repartoMultiples(ws, e.dobles, e.triples).map((k, i) =>
    [0, 1, 2].sort((a, b) => ws[i][b] - ws[i][a]).slice(0, k).sort().map(x => SIGNOS[x]).join(''));
  const pleno = j.real.pleno.map((p, i) => { const w = pesos(p, j.apostado.pleno[i], e, rng); return GOLES[w.indexOf(Math.max(...w))]; });
  return normalizar({ tipo: 'multiple', signos, pleno });
}

export function retroceso(js, e) {
  let gastado = 0, ganado = 0;
  const filas = js.map(j => {
    const b = generar(j, e), r = premiar([b], j)[0], c = coste(b);
    gastado += c; ganado += r.neto;
    return { temporada: j.temporada, jornada: j.jornada, fecha: j.fecha, coste: c / 100, premio: r.neto / 100,
      categoria: CATEGORIAS.find(x => r.aciertos[x]) ?? null, acumulado: (ganado - gastado) / 100 };
  });
  return { filas, gastado: gastado / 100, ganado: ganado / 100, retorno: ganado / gastado };
}

function distribucion(ps) {
  let n = [1];
  for (const x of ps) n = Array.from({ length: n.length + 1 }, (_, i) => (i < n.length ? n[i] * (1 - x) : 0) + (i ? n[i - 1] * x : 0));
  return n;
}
function poisson(rng, m) {
  if (!(m > 0)) return 0;
  if (m > 50) return Math.max(0, Math.round(m + Math.sqrt(m) * Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng())));
  const lim = Math.exp(-m);
  let k = 0, p = rng();
  while (p > lim) { k++; p *= rng(); }
  return k;
}
function elegir(v, x) {
  let i = 0;
  while (i < v.length - 1 && (x -= v[i]) >= 0) i++;
  return i;
}

/** Retorno esperado por muestreo; la probabilidad de cada categoria es exacta. */
export function esperanza(j, b, muestras = 1500, semilla = 7) {
  exigir(j);
  const rng = azar(semilla), todas = [...b.signos, ...b.pleno], sim = i => i < 14 ? SIGNOS : GOLES;
  const gente = [...j.apostado.signos, ...j.apostado.pleno];
  const reales = [...j.real.signos, ...j.real.pleno].map((p, i) => {
    const v = p.map((x, k) => x ** PESO_REAL * gente[i][k] ** (1 - PESO_REAL)), t = suma(v);
    return v.map(x => x / t);
  });
  const cubre = reales.map((p, i) => suma(p.filter((_, k) => todas[i].includes(sim(i)[k]))));
  const props = reales.map((p, i) => MEZCLA.map(([s]) => p.map((x, k) => (1 - s) * (todas[i].includes(sim(i)[k]) ? x / cubre[i] : 0) + s * x)));
  const rec = centimos(j.recaudacion), bote = centimos(j.bote), apuestas = rec / PRECIO, precio = coste(b);
  let total = 0, cuad = 0, menores = 0;
  for (let m = 0; m < muestras; m++) {
    const k = elegir(MEZCLA.map(x => x[1]), rng());
    const res = props.map(p => elegir(p[k], rng()));
    let dens = 1;
    const prop = MEZCLA.map(x => x[1]);
    res.forEach((r, i) => { dens *= reales[i][r]; for (let z = 0; z < prop.length; z++) prop[z] *= props[i][z][r]; });
    const peso = dens / suma(prop);
    const mias = escrutar(b, res.slice(0, 14).map(r => SIGNOS[r]).join(''), res.slice(14).map(r => GOLES[r]).join(''));
    if (!CATEGORIAS.some(c => mias[c])) continue;
    const n = distribucion(res.slice(0, 14).map((r, i) => gente[i][r])), quince = n[14] * gente[14][res[14]] * gente[15][res[15]], ac = {};
    for (const c of [13, 12, 11, 10]) ac[c] = poisson(rng, apuestas * n[c]);
    ac[15] = poisson(rng, apuestas * quince);
    ac[14] = ac[15] + poisson(rng, apuestas * (n[14] - quince));
    for (const c of CATEGORIAS) ac[c] += mias[c];
    const p = repartir(rec + precio, ac, bote);
    const bajo = suma([13, 12, 11, 10].map(c => mias[c] * neto(p[c])));
    const v = (bajo + (mias[14] - mias[15]) * neto(p[14]) + mias[15] * neto(p[14] + p[15])) * peso;
    menores += bajo * peso; total += v; cuad += v * v;
  }
  const media = total / muestras, error = Math.sqrt(Math.max(cuad / muestras - media * media, 0) / muestras);
  const d = distribucion(cubre.slice(0, 14)), probabilidad = {};
  for (const c of [14, 13, 12, 11, 10]) probabilidad[c] = d[c];
  probabilidad[15] = d[14] * cubre[14] * cubre[15];
  probabilidad[14] -= probabilidad[15];
  return { retorno: media / precio, error: 1.96 * error / precio, sin_gordo: menores / muestras / precio, coste: precio / 100, apuestas: numApuestas(b), probabilidad };
}

export function esperanzaMedia(js, e, muestras = 250) {
  let gasto = 0, premio = 0, menor = 0, varianza = 0;
  for (const j of js) {
    const x = esperanza(j, generar(j, e), muestras, j.jornada), c = x.coste;
    gasto += c; premio += x.retorno * c; menor += x.sin_gordo * c; varianza += (x.error * c) ** 2;
  }
  return { retorno: premio / gasto, sin_gordo: menor / gasto, error: Math.sqrt(varianza) / gasto };
}
