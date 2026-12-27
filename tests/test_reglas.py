import unittest
from decimal import Decimal as D

from quiniela.boleto import BoletoInvalido, contar_aciertos, coste, escrutar, normalizar, num_apuestas, premiar
from quiniela.reglas import CATEGORIAS, bruto_desde_neto, centimos, neto, repartir
from tests.datos import reales

UNOS = {"tipo": "multiple", "signos": ["1"] * 13 + ["1X"], "pleno": ["1", "0"]}


class Reparto(unittest.TestCase):
    def test_reproduce_todos_los_premios_oficiales(self):
        js = reales()
        self.assertEqual(len(js), 31)
        for j in js:
            rep = repartir(j["recaudacion"], j["acertantes"], j["bote"])
            for c in CATEGORIAS:
                with self.subTest(jornada=j["jornada"], categoria=c):
                    self.assertLessEqual(abs(neto(rep.premios[c]) - j["premios"][c]), D("0.02"))

    def test_no_se_crea_ni_se_pierde_dinero(self):
        for j in reales():
            a = j["acertantes"]
            rep = repartir(j["recaudacion"], a, j["bote"])
            pagado = sum(rep.premios[c] * a[c] for c in CATEGORIAS) + rep.a_bote
            self.assertAlmostEqual(pagado, j["recaudacion"] * D("0.55") + j["bote"], places=6)

    def test_categoria_sin_acertantes_baja_a_la_siguiente(self):
        r = repartir(1000000, {15: 0, 14: 1, 13: 0, 12: 10, 11: 100, 10: 1000})
        self.assertEqual(r.premios[12], D(15000))
        self.assertEqual(r.a_bote, D(75000))

    def test_ninguna_categoria_cobra_mas_que_la_superior(self):
        r = repartir(1000000, {15: 0, 14: 100, 13: 10, 12: 1000, 11: 5000, 10: 20000})
        self.assertEqual(r.premios[14], r.premios[13])
        self.assertEqual(r.premios[14], D(235000) / 110)

    def test_gravamen(self):
        self.assertEqual(neto(40000), D(40000))
        self.assertEqual(neto(50000), D(48000))
        self.assertEqual(bruto_desde_neto(48000), D(50000))


class Boletos(unittest.TestCase):
    def test_precio_y_minimo(self):
        self.assertEqual(coste(normalizar(UNOS)), D("1.50"))
        with self.assertRaises(BoletoInvalido):
            normalizar({**UNOS, "signos": ["1"] * 14})

    def test_el_pleno_multiplica(self):
        self.assertEqual(num_apuestas(normalizar({**UNOS, "pleno": ["10", "M"]})), 4)

    def test_rechaza_boletos_mal_hechos(self):
        malos = [None, {}, {**UNOS, "signos": ["1"] * 13}, {**UNOS, "signos": ["1"] * 13 + ["11"]}, {**UNOS, "signos": [""] + ["1X"] * 13},
                 {**UNOS, "pleno": ["1"]}, {**UNOS, "pleno": ["3", "0"]}, {**UNOS, "signos": ["1X2"] * 14},
                 {"tipo": "columnas", "columnas": ["1" * 13, "1" * 14], "pleno": ["1", "0"]}, {"tipo": "columnas", "columnas": ["1" * 14], "pleno": ["1", "0"]}]
        for b in malos:
            with self.subTest(b=b), self.assertRaises(BoletoInvalido):
                normalizar(b)

    def test_multiple_equivale_a_sus_columnas(self):
        from itertools import product
        signos = ["1X", "2", "1X2", "X2"] + ["1"] * 10
        cols = ["".join(c) for c in product(*signos)]
        for comb in ("1212" + "1" * 10, "2XX1" + "1" * 9 + "X", "2" * 14):
            self.assertEqual(contar_aciertos({"tipo": "multiple", "signos": signos}, comb),
                             contar_aciertos({"tipo": "columnas", "columnas": cols}, comb))

    def test_escrutinio_con_pleno(self):
        r = escrutar(normalizar(UNOS), "1" * 14, "10")
        self.assertEqual((r[15], r[14], r[13]), (1, 1, 1))
        self.assertEqual(escrutar(normalizar(UNOS), "1" * 14, "11")[15], 0)

    def test_mi_apuesta_diluye_el_premio_y_cuenta_en_la_recaudacion(self):
        j = next(x for x in reales() if x["jornada"] == 8)
        s = list(j["combinacion"])
        s[0] = "1X"
        b = normalizar({"tipo": "multiple", "signos": s, "pleno": list(j["pleno"])})
        r = premiar([b], j["combinacion"], j["pleno"], j["recaudacion"], j["acertantes"], j["bote"])[0]
        rec = j["recaudacion"] + D("1.50")
        p14, p15 = centimos(rec * D("0.16") / 23), centimos((rec * D("0.075") + j["bote"]) / 2)
        p13 = r["unitarios"][13]
        self.assertEqual(r["bruto"], p14 + p15 + p13)
        self.assertEqual(r["neto"], centimos(neto(p14 + p15)) + p13)

    def test_varios_boletos_iguales_se_reparten_el_premio(self):
        j = next(x for x in reales() if x["jornada"] == 9)  # sin acertantes de 14
        s = list(j["combinacion"])
        s[0] = "1X"
        b = normalizar({"tipo": "multiple", "signos": s, "pleno": ["0", "0"]})
        args = (j["combinacion"], j["pleno"], j["recaudacion"], j["acertantes"], j["bote"])
        solo, dos = premiar([b], *args)[0], premiar([b, b], *args)
        self.assertAlmostEqual(float(dos[0]["unitarios"][14]), float(solo["unitarios"][14]) / 2, places=0)


if __name__ == "__main__":
    unittest.main()
