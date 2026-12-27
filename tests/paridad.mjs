// Ejecuta en JavaScript los casos que manda test_paridad.py y prueba local.js.
import assert from 'node:assert/strict';
import * as m from '../web/motor.js';
import { crear } from '../web/local.js';

let t = '';
for await (const x of process.stdin) t += x;
const { casos, estrategias } = JSON.parse(t);
const r = casos.map(({ j, boletos }) => ({
  premios: m.premiar(boletos, j).map(x => ({ aciertos: x.aciertos, unitarios: x.unitarios, neto: x.neto })),
  generados: estrategias.map(e => m.generar(j, e)),
  esperanza: m.esperanza(j, m.generar(j, estrategias[0]), 3000),
}));

// Ciclo completo en el navegador: cargar, apostar, cobrar una sola vez.
const caja = new Map(), ls = { getItem: k => caja.get(k) ?? null, setItem: (k, v) => caja.set(k, v) };
let ahora = 1000;
const api = crear(ls, () => ahora), { j } = casos[0];
const partidos = Array.from({ length: 15 }, (_, i) => ({ local: `A${i}`, visitante: `B${i}` }));
const brutos = m.repartir(m.centimos(j.recaudacion), j.acertantes, m.centimos(j.bote));
const premios = Object.fromEntries(m.CATEGORIAS.map(c => [c, m.neto(brutos[c]) / 100]));
const cerrada = { ...j, partidos, premios, fecha: '2026-01-01', cierre: null };
const abierta = { ...cerrada, combinacion: null, pleno: null, acertantes: null, premios: null, cierre: 2000 };
api('importar', [abierta]);
const boleto = { tipo: 'multiple', signos: [...j.combinacion].map((s, i) => i ? s : '1X2'), pleno: [...j.pleno] };
const jugar = () => api('apuestas', { temporada: j.temporada, jornada: j.jornada, boleto });
jugar();
assert.equal(api('estado').resumen.saldo, 10000 - 225);
assert.throws(() => api('apuestas', { temporada: j.temporada, jornada: j.jornada, boleto: { ...boleto, signos: Array(14).fill('1X').fill('1', 8) } }), /saldo/);
ahora = 2000;
assert.throws(jugar, /cerrado/);
api('importar', [{ ...cerrada, premios: { ...premios, 13: premios[13] + 1 } }]);
assert.equal(api('apuestas')[0].premio, null);
api('importar', [cerrada]);
const fin = api('estado').resumen;
assert.ok(fin.ganado > 0);
api('importar', [cerrada]);
assert.deepEqual(api('estado').resumen, fin);
for (const malo of [{}, [], [{ ...cerrada, partidos: [] }], [{ ...cerrada, recaudacion: 'x' }], [{ ...cerrada, real: { signos: [], pleno: [] } }]]) assert.throws(() => api('importar', malo), m.ErrorUsuario);
console.log(JSON.stringify(r));
