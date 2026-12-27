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

// Ciclo completo en el navegador: dos usuarios, apostar, cobrar una sola vez.
const caja = new Map(), ls = { getItem: k => caja.get(k) ?? null, setItem: (k, v) => caja.set(k, v) };
let ahora = 1000, publicado;
const api = crear(ls, async () => ({ jornadas: publicado, actualizado: 5 }), () => ahora), { j } = casos[0];
const publicar = async js => { publicado = js; await api('actualizar', {}); };
const partidos = Array.from({ length: 15 }, (_, i) => ({ local: `A${i}`, visitante: `B${i}` }));
const brutos = m.repartir(m.centimos(j.recaudacion), j.acertantes, m.centimos(j.bote));
const premios = Object.fromEntries(m.CATEGORIAS.map(c => [c, m.neto(brutos[c]) / 100]));
const cerrada = { ...j, partidos, premios, fecha: '2026-01-01', cierre: null };
const abierta = { ...cerrada, combinacion: null, pleno: null, acertantes: null, premios: null, cierre: 2000 };
const boleto = { tipo: 'multiple', signos: [...j.combinacion].map((s, i) => i ? s : '1X2'), pleno: [...j.pleno] };
const jugar = b => api('apuestas', { temporada: j.temporada, jornada: j.jornada, boleto: b });

// Lo jugado antes de que hubiera usuarios pasa al primero que se crea.
caja.set('quiniela-de-mentira', JSON.stringify({ version: 1, siguiente: 101, jornadas: [], estrategias: [], apuestas: [], movimientos: [{ tipo: 'ingreso', importe: 10000 }, { tipo: 'ingreso', importe: 700 }] }));
await publicar([abierta]);
assert.equal(api('sesion').nombre, null);
assert.throws(() => api('estado'), /Entra/);
assert.throws(() => api('entrar', { nombre: 'Ana' }), /No hay ning/);
assert.throws(() => api('crear-usuario', { nombre: '  ' }), /Escribe/);
assert.throws(() => api('crear-usuario', { nombre: 'x'.repeat(21) }), /20/);
api('crear-usuario', { nombre: ' Ana   María ' });
assert.equal(api('estado').resumen.saldo, 10700);
assert.throws(() => api('crear-usuario', { nombre: 'ana maría' }), /Ya existe/);
api('crear-usuario', { nombre: '__proto__' });
assert.equal(api('estado').resumen.saldo, 10000);
jugar(boleto);
assert.throws(() => jugar({ ...boleto, signos: Array(14).fill('1X').fill('1', 8) }), /saldo/);
assert.equal(api('estado').resumen.saldo, 10000 - 225);
api('salir');
assert.throws(() => jugar(boleto), /Entra/);
assert.equal(api('entrar', { nombre: 'ANA MARÍA' }).nombre, 'Ana María');
assert.deepEqual([api('estado').resumen.saldo, api('apuestas').length], [10700, 0]);
const falla = { ...boleto, signos: [...j.combinacion].map((s, i) => i < 13 ? [...'1X2'].find(x => x !== s) : '1X') };
jugar(falla);
ahora = 2000;
assert.throws(() => jugar(boleto), /cerrado/);
await publicar([{ ...cerrada, premios: { ...premios, 13: premios[13] + 1 } }]);
assert.equal(api('apuestas')[0].premio, null);
// Se paga a los dos aunque solo haya uno dentro, y una sola vez.
await publicar([cerrada]);
await publicar([cerrada]);
assert.deepEqual([api('apuestas')[0].premio, api('estado').resumen.saldo], [0, 10700 - 150]);
api('entrar', { nombre: '__proto__' });
const fin = api('estado').resumen;
assert.equal(fin.ganado, m.premiar([boleto], cerrada)[0].neto);
assert.ok(fin.ganado > 0 && fin.saldo === 10000 - 225 + fin.ganado);
for (const malo of [null, [], [{ ...cerrada, partidos: [] }], [{ ...cerrada, recaudacion: 'x' }], [{ ...cerrada, real: { signos: [], pleno: [] } }]]) await assert.rejects(publicar(malo), m.ErrorUsuario);
assert.deepEqual(api('estado').resumen, fin);
console.log(JSON.stringify(r));
