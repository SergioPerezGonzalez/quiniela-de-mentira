// Ejecuta en JavaScript los casos que manda test_paridad.py y prueba local.js.
import assert from 'node:assert/strict';
import * as m from '../web/motor.js';
import { crear } from '../web/local.js';
import { enNavegador, enNube } from '../web/almacenes.js';

let t = '';
for await (const x of process.stdin) t += x;
const { casos, estrategias } = JSON.parse(t);
const r = casos.map(({ j, boletos }) => ({
  premios: m.premiar(boletos, j).map(x => ({ aciertos: x.aciertos, unitarios: x.unitarios, neto: x.neto })),
  generados: estrategias.map(e => m.generar(j, e)),
  esperanza: m.esperanza(j, m.generar(j, estrategias[0]), 3000),
}));

const nuevaCaja = () => { const c = new Map(); return { getItem: k => c.get(k) ?? null, setItem: (k, v) => c.set(k, v) }; };
/** Imita nube/usuarios.sql. */
function supabase() {
  const filas = new Map(), s = { caida: false, pedidos: 0 };
  const f = {
    listar_usuarios: () => [...filas.values()],
    crear_usuario: ({ p_clave, p_nombre, p_datos }) => !filas.has(p_clave) && Boolean(filas.set(p_clave, { clave: p_clave, nombre: p_nombre, version: 1, datos: p_datos })),
    guardar_usuario: ({ p_clave, p_version, p_datos }) => {
      const u = filas.get(p_clave);
      if (u?.version !== p_version) return false;
      filas.set(p_clave, { ...u, version: p_version + 1, datos: p_datos });
      return true;
    },
  };
  s.pedir = async (url, { headers, body }) => {
    s.pedidos++;
    if (s.caida) throw new TypeError('sin red');
    assert.equal(headers.apikey, 'publica');
    return { ok: true, json: async () => structuredClone(f[url.split('/').pop()](JSON.parse(body))) };
  };
  return s;
}
const NUBE = { url: 'https://x.supabase.co', clave: 'publica' };

const { j } = casos[0];
const partidos = Array.from({ length: 15 }, (_, i) => ({ local: `A${i}`, visitante: `B${i}` }));
const brutos = m.repartir(m.centimos(j.recaudacion), j.acertantes, m.centimos(j.bote));
const premios = Object.fromEntries(m.CATEGORIAS.map(c => [c, m.neto(brutos[c]) / 100]));
const cerrada = { ...j, partidos, premios, fecha: '2026-01-01', cierre: null };
const abierta = { ...cerrada, combinacion: null, pleno: null, acertantes: null, premios: null, cierre: 2000 };
const boleto = { tipo: 'multiple', signos: [...j.combinacion].map((s, i) => i ? s : '1X2'), pleno: [...j.pleno] };
const apuesta = b => ({ temporada: j.temporada, jornada: j.jornada, boleto: b });

// Ciclo completo: dos usuarios, apostar, cobrar una sola vez.
async function ciclo(hacer) {
  const caja = nuevaCaja();
  let ahora = 1000, publicado;
  const api = crear(hacer(caja), async () => ({ jornadas: publicado, actualizado: 5 }), () => ahora);
  const publicar = async js => { publicado = js; await api('actualizar', {}); };
  const jugar = b => api('apuestas', apuesta(b));
  const saldo = async () => (await api('estado')).resumen.saldo;

  // Lo jugado antes de que hubiera usuarios pasa al primero que se crea.
  caja.setItem('quiniela-de-mentira', JSON.stringify({ version: 1, siguiente: 101, jornadas: [], estrategias: [], apuestas: [], movimientos: [{ tipo: 'ingreso', importe: 10000 }, { tipo: 'ingreso', importe: 700 }] }));
  await publicar([abierta]);
  assert.equal((await api('sesion')).nombre, null);
  await assert.rejects(api('estado'), /Entra/);
  await assert.rejects(api('entrar', { nombre: 'Ana' }), /No hay ning/);
  await assert.rejects(api('crear-usuario', { nombre: '  ' }), /Escribe/);
  await assert.rejects(api('crear-usuario', { nombre: 'x'.repeat(21) }), /20/);
  await api('crear-usuario', { nombre: ' Ana   María ' });
  assert.equal(await saldo(), 10700);
  await assert.rejects(api('crear-usuario', { nombre: 'ana maría' }), /Ya existe/);
  await api('crear-usuario', { nombre: '__proto__' });
  assert.equal(await saldo(), 10000);
  await jugar(boleto);
  await assert.rejects(jugar({ ...boleto, signos: Array(14).fill('1X').fill('1', 8) }), /saldo/);
  assert.equal(await saldo(), 10000 - 225);
  await api('salir');
  await assert.rejects(jugar(boleto), /Entra/);
  assert.equal((await api('entrar', { nombre: 'ANA MARÍA' })).nombre, 'Ana María');
  assert.deepEqual([await saldo(), (await api('apuestas')).length], [10700, 0]);
  await jugar({ ...boleto, signos: [...j.combinacion].map((s, i) => i < 13 ? [...'1X2'].find(x => x !== s) : '1X') });
  ahora = 2000;
  await assert.rejects(jugar(boleto), /cerrado/);
  await publicar([{ ...cerrada, premios: { ...premios, 13: premios[13] + 1 } }]);
  assert.equal((await api('apuestas'))[0].premio, null);
  await publicar([cerrada]);
  await publicar([cerrada]);
  assert.deepEqual([(await api('apuestas'))[0].premio, await saldo()], [0, 10700 - 150]);
  // El otro jugador ve cobrados los premios aunque su dueño no haya entrado.
  const ganado = m.premiar([boleto], cerrada)[0].neto;
  assert.deepEqual((await api('jugadores')).map(x => [x.nombre, x.yo, x.resumen.ganado, x.apuestas.length]), [['Ana María', true, 0, 1], ['__proto__', false, ganado, 1]]);
  await api('entrar', { nombre: '__proto__' });
  await saldo();
  const fin = (await api('estado')).resumen;
  assert.ok(ganado > 0 && fin.ganado === ganado && fin.saldo === 10000 - 225 + ganado);
  for (const malo of [null, [], [{ ...cerrada, partidos: [] }], [{ ...cerrada, recaudacion: 'x' }], [{ ...cerrada, real: { signos: [], pleno: [] } }]]) await assert.rejects(publicar(malo), m.ErrorUsuario);
  assert.deepEqual((await api('estado')).resumen, fin);
}
await ciclo(enNavegador);
await ciclo(caja => enNube(NUBE, caja, supabase().pedir));

// Dos dispositivos con los mismos usuarios.
{
  const s = supabase(), aparato = async caja => { const a = crear(enNube(NUBE, caja, s.pedir), async () => ({ jornadas: [abierta] }), () => 1000); await a('actualizar', {}); return a; };
  const deAntes = nuevaCaja(), soloAqui = crear(enNavegador(deAntes), async () => ({ jornadas: [abierta] }), () => 1000);
  await soloAqui('actualizar', {});
  await soloAqui('crear-usuario', { nombre: 'Sergio' });
  await soloAqui('ingresos', { importe: 5 });
  const pc = await aparato(deAntes), movil = await aparato(nuevaCaja());
  const saldo = async a => (await a('estado')).resumen.saldo;
  await assert.rejects(movil('entrar', { nombre: 'Sergio' }), /No hay ning/);
  await pc('entrar', { nombre: 'sergio' }); // sube lo que solo estaba en su navegador
  assert.equal((await movil('entrar', { nombre: 'Sergio' })).nombre, 'Sergio');
  assert.deepEqual([await saldo(pc), await saldo(movil)], [10500, 10500]);
  // Los dos tienen la misma copia y juegan a la vez: no se pierde ninguna.
  await Promise.all([pc('apuestas', apuesta(boleto)), movil('apuestas', apuesta(boleto))]);
  assert.deepEqual([await saldo(pc), await saldo(movil), (await movil('apuestas')).length], [10050, 10050, 2]);
  s.caida = true;
  await assert.rejects(pc('apuestas', apuesta(boleto)), /conectar/);
  s.caida = false;
  assert.equal(await saldo(pc), 10050);
}
console.log(JSON.stringify(r));
