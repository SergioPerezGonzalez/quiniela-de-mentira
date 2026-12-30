import http.client
import json
import tempfile
import threading
import time
import unittest
from decimal import Decimal as D
from pathlib import Path

from quiniela import fuente
from quiniela.almacen import Almacen, NoPermitido
from quiniela.boleto import BoletoInvalido
from quiniela.fuente import FormatoInesperado
from quiniela.publicar import publicar
from quiniela.servidor import App, Sincronizador, crear
from tests.datos import reales

T0 = 1_000_000
UNOS = {"tipo": "multiple", "signos": ["1"] * 13 + ["1X"], "pleno": ["1", "0"]}


def pagina(j, escrutada=True, premios=None):
    """Pagina minima con la misma estructura que la web de origen."""
    es = lambda n: f"{D(n):,.2f}".replace(",", "_").replace(".", ",").replace("_", ".")
    fila = lambda i, k: {"orden": i + 1, **{f"porc_{s}_dec": v * 100 for s, v in zip("1X2", j[k]["signos"][i])}} if i < 14 else {
        "orden": 15, **{f"porc_15{e}_{g}_dec": v * 100 for e, p in zip("LV", j[k]["pleno"]) for g, v in zip("012M", p)}}
    n, t = j["jornada"], j["temporada"]
    est = {"datosGeneralesQuiniela": {"jornada": n, "temporada": t, "fechaFinApuestas": T0 + 100},
           f"probabilidades_{n}_{t}": {"partidos": {"real": [fila(i, "real") for i in range(15)], "lae": [fila(i, "apostado") for i in range(15)]}}}
    a, m, d = j["fecha"].split("-")
    h = f"<title>Quiniela Jornada {n} ({d}/{m}/{a}): x</title><style>.c-tabla-categorias__bote__price{{}}</style>"
    for i in range(1, 16):
        h += f'<span aria-label="Partido número {i}">{i}</span><span aria-label="CASA {i} contra FUERA {i}">x</span><div class="c-match__score"> {"1-0" if escrutada else ""} </div>'
    if escrutada:
        h += f'<p>Combinación ganadora: {" ".join(j["combinacion"])}. Pleno al 15: {j["pleno"][0]}-{j["pleno"][1]}.</p>'
    h += f'<span class="c-tabla-categorias__recaudacion__price">{es(j["recaudacion"])} €</span><span class="c-tabla-categorias__bote__price x">{es(j["bote"])} €</span>'
    for c in (15, 14, 13, 12, 11, 10):
        ac = f'{j["acertantes"][c]:,}'.replace(",", ".") if escrutada else 0
        h += f'<span class="aciertos__qty">{c}</span><td class="x__acertantes"> {ac} </td><td class="x__premio"> {es((premios or j["premios"])[c]) if escrutada else "0,00"} €</td>'
    s = json.dumps(est).replace("&", "&a;").replace('"', "&q;")
    return h + f'<script id="eduardo-losilla-state" type="application/json">{s}</script>'


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.a = Almacen(Path(self.tmp.name) / "t.db")
        self.a.preparar(T0)
        self.j = next(x for x in reales() if x["jornada"] == 24)

    def tearDown(self):
        self.tmp.cleanup()

    def guardar(self, **k):
        d = fuente.interpretar(pagina(self.j, **k), 24)
        self.a.guardar_jornada(d, T0)
        return d


class Lectura(Base):
    def test_lee_una_jornada_escrutada(self):
        d = self.guardar()
        for k in ("combinacion", "pleno", "acertantes", "premios", "recaudacion", "bote", "fecha", "temporada"):
            self.assertEqual(d[k], self.j[k], k)
        self.assertIsNone(d["descuadre"])
        self.assertEqual(d["partidos"][14], {"local": "CASA 15", "visitante": "FUERA 15", "marcador": "1-0"})

    def test_detecta_premios_que_no_cuadran(self):
        d = self.guardar(premios={**self.j["premios"], 13: D("999.99")})
        self.assertIn("13", d["descuadre"])
        self.assertFalse(self.a.jornadas()[0]["escrutada"])

    def test_falla_si_cambia_la_web(self):
        for t in ("", pagina(self.j).replace("contra", "vs"), pagina(self.j).replace("recaudacion__price", "otra")):
            with self.assertRaises(fuente.FormatoInesperado):
                fuente.interpretar(t, 24)
        with self.assertRaises(fuente.FormatoInesperado):
            fuente.interpretar(pagina(self.j), 25)


class Dinero(Base):
    def test_apostar_descuenta_y_cobrar_ingresa_una_sola_vez(self):
        self.guardar(escrutada=False)
        s = list(self.j["combinacion"])
        s[0] = "1X"
        self.a.apostar(2027, 24, {"tipo": "multiple", "signos": s, "pleno": list(self.j["pleno"])}, "x", T0)
        self.assertEqual(self.a.resumen()["saldo"], 9850)
        self.guardar()
        r = self.a.resumen()
        self.assertGreater(r["ganado"], 4000000)
        self.guardar()
        self.assertEqual(self.a.resumen(), r)
        self.assertEqual(r["saldo"], 9850 + r["ganado"])
        self.assertEqual(self.a.apuestas()[0]["premio"], r["ganado"])

    def test_datos_descuadrados_no_liquidan(self):
        self.guardar(escrutada=False)
        self.a.apostar(2027, 24, UNOS, None, T0)
        self.guardar(premios={**self.j["premios"], 13: D("999.99")})
        self.assertIsNone(self.a.apuestas()[0]["premio"])
        self.guardar()
        self.assertEqual(self.a.apuestas()[0]["premio"], 0)

    def test_no_deja_apostar_fuera_de_plazo_ni_sin_saldo(self):
        self.guardar(escrutada=False)
        with self.assertRaisesRegex(NoPermitido, "cerrado"):
            self.a.apostar(2027, 24, UNOS, None, T0 + 100)
        with self.assertRaisesRegex(NoPermitido, "saldo"):
            self.a.apostar(2027, 24, {**UNOS, "signos": ["1X2"] * 5 + ["1"] * 9}, None, T0)
        with self.assertRaises(BoletoInvalido):
            self.a.apostar(2027, 24, {**UNOS, "signos": []}, None, T0)
        self.assertEqual((self.a.resumen()["saldo"], self.a.apuestas()), (10000, []))

    def test_jornada_escrutada_no_admite_apuestas(self):
        self.guardar()
        with self.assertRaises(NoPermitido):
            self.a.apostar(2027, 24, UNOS, None, T0)


class Servidor(Base):
    def setUp(self):
        super().setUp()
        self.pedidas = []
        self.sinc = Sincronizador(self.a, self._descargar, pausa=0)
        self.srv = crear(App(self.a, self.sinc), 0)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        super().tearDown()

    def _descargar(self, n):
        self.pedidas.append(n)
        j = next((x for x in reales() if x["jornada"] == n <= 3), None)
        t = pagina(j) if j else ""
        return t.replace("&q;jornada&q;: 1,", "&q;jornada&q;: 3,") if n == 1 else t

    def pedir(self, metodo, ruta, datos=None, **cab):
        c = http.client.HTTPConnection("127.0.0.1", self.srv.server_port, timeout=20)
        c.request(metodo, ruta, None if datos is None else json.dumps(datos), {"Content-Type": "application/json", **cab})
        r = c.getresponse()
        cuerpo = r.read()
        c.close()
        return r.status, (json.loads(cuerpo) if "json" in r.getheader("Content-Type") else cuerpo)

    def test_sincroniza_solo_lo_que_falta(self):
        self.sinc.sincronizar()
        self.assertEqual([j["jornada"] for j in self.a.jornadas()], [1, 2, 3])
        self.assertEqual(self.pedidas, [1, 4, 3, 2, 1])
        self.pedidas.clear()
        self.sinc.sincronizar()
        self.assertEqual(self.pedidas, [1, 4])

    def test_publicar_conserva_lo_anterior_y_pide_solo_lo_pendiente(self):
        f = Path(self.tmp.name) / "datos.json"
        self.assertEqual(publicar(f, f, self._descargar, 0), 3)
        antes = json.loads(f.read_text(encoding="utf-8"))["jornadas"]
        self.assertEqual([j["jornada"] for j in antes], [1, 2, 3])
        self.assertEqual(D(antes[0]["recaudacion"]), reales()[0]["recaudacion"])
        self.pedidas.clear()
        publicar(f, f, self._descargar, 0)
        self.assertEqual(self.pedidas, [1, 4])
        self.assertEqual(json.loads(f.read_text(encoding="utf-8"))["jornadas"], antes)

        # Un corte de red se reintenta. Si la portada llega sin datos, bastan
        # las jornadas ya conocidas.
        vacia = '<script id="eduardo-losilla-state">{}</script>'
        fallos = {1: 1}

        def a_ratos(n):
            fallos[n] = fallos.get(n, 0) - 1
            if fallos[n] >= 0:
                raise OSError("corte")
            return self._descargar(n)
        self.assertEqual(publicar(Path(self.tmp.name) / "no-existe", f, a_ratos, 0), 3)
        self.pedidas.clear()
        publicar(f, f, lambda n: vacia if n == 1 else self._descargar(n), 0)
        self.assertEqual(self.pedidas, [4])
        self.assertEqual(json.loads(f.read_text(encoding="utf-8"))["jornadas"], antes)
        with self.assertRaises(FormatoInesperado):
            publicar(Path(self.tmp.name) / "no-existe", f, lambda n: vacia, 0)

        # Si solo falla una jornada, las demas se guardan.
        g = Path(self.tmp.name) / "parcial.json"
        with self.assertRaises(FormatoInesperado):
            publicar(g, g, lambda n: vacia if n == 2 else self._descargar(n), 0)
        parcial = json.loads(g.read_text(encoding="utf-8"))
        self.assertEqual(([j["jornada"] for j in parcial["jornadas"]], parcial["actualizado"]), ([1, 3], None))
        publicar(g, g, self._descargar, 0)
        self.assertEqual(json.loads(g.read_text(encoding="utf-8"))["jornadas"], antes)

        def rota(n):
            raise OSError("sin red")
        with self.assertRaises(OSError):
            publicar(f, f, rota, 0)
        self.assertEqual(json.loads(f.read_text(encoding="utf-8"))["jornadas"], antes)

    def test_generar_probar_y_errores(self):
        self.guardar()
        e = {"criterio": "valor", "riesgo": 0.3, "dobles": 3, "triples": 0}
        cod, r = self.pedir("POST", "/api/generar", {"temporada": 2027, "jornada": 24, "estrategia": e})
        self.assertEqual((cod, r["apuestas"], r["coste"]), (200, 8, 6.0))
        cod, v = self.pedir("POST", "/api/valorar", {"temporada": 2027, "jornada": 24, "boleto": r["boleto"]})
        self.assertEqual(cod, 200)
        self.assertGreater(v["retorno"], 0)
        cod, p = self.pedir("POST", "/api/probar", {"estrategia": e})
        self.assertEqual((cod, len(p["filas"])), (200, 1))
        for ruta, datos in (("generar", {}), ("probar", {"estrategia": {}}), ("ingresos", {"importe": "NaN"}), ("ingresos", {"importe": -5})):
            self.assertEqual(self.pedir("POST", f"/api/{ruta}", datos)[0], 400, ruta)
        self.assertEqual(self.pedir("GET", "/api/nada")[0], 404)

    def test_solo_acceso_local_y_solo_archivos_de_web(self):
        self.assertEqual(self.pedir("GET", "/api/estado", Host="malo.example")[0], 403)
        self.assertEqual(self.pedir("POST", "/api/ingresos", {"importe": 5}, **{"Content-Type": "text/plain"})[0], 415)
        for ruta in ("/../app.py", "/..%2fapp.py", "/..\\app.py", "/quiniela.db"):
            self.assertEqual(self.pedir("GET", ruta)[0], 404, ruta)


if __name__ == "__main__":
    unittest.main()
