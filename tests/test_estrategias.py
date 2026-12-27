import math
import random
import unittest
from decimal import Decimal as D
from itertools import combinations, product

from quiniela.boleto import normalizar
from quiniela.estrategias import _corregida, _reparto_multiples, con_apostado, esperanza, generar, retroceso, validar
from quiniela.reglas import neto
from tests.datos import reales

E = {"criterio": "valor", "riesgo": 0, "dobles": 4, "triples": 1}


class Estrategias(unittest.TestCase):
    def test_reparto_de_dobles_y_triples_es_el_optimo(self):
        rng = random.Random(1)
        for _ in range(20):
            w = [[rng.random() for _ in range(3)] for _ in range(6)]
            o = [sorted(x, reverse=True) for x in w]

            def valor(plan):
                return sum(math.log(sum(x[:k])) for x, k in zip(o, plan))
            mejor = max(valor([3 if i in t else 2 if i in d else 1 for i in range(6)])
                        for t in combinations(range(6), 1) for d in combinations([i for i in range(6) if i not in t], 2))
            self.assertAlmostEqual(valor(_reparto_multiples(w, 2, 1)), mejor)

    def test_genera_boletos_del_tamano_pedido_y_repetibles(self):
        for j in reales():
            for c in ("valor", "masa", "azar"):
                e = {**E, "criterio": c, "riesgo": 0.5}
                b = generar(j, e)
                self.assertEqual(sorted(map(len, b["signos"])), [1] * 9 + [2] * 4 + [3])
                self.assertEqual(b, generar(j, e))

    def test_favoritos_lleva_siempre_el_signo_mas_probable(self):
        for j in reales():
            for s, p in zip(generar(j, E)["signos"], j["real"]["signos"]):
                self.assertIn("1X2"[p.index(max(p))], s)

    def test_no_usa_el_resultado(self):
        j = reales()[3]
        self.assertEqual(generar(j, E), generar({**j, "combinacion": "2" * 14, "pleno": "MM", "acertantes": {}}, E))

    def test_estima_lo_que_juega_la_gente_si_no_esta_publicado(self):
        j = reales()[0]
        self.assertIs(con_apostado(j), j)
        x = con_apostado({**j, "apostado": None})
        self.assertTrue(x["apostado_estimado"])
        for k in ("signos", "pleno"):
            for p, q in zip(j["real"][k], x["apostado"][k]):
                self.assertAlmostEqual(sum(q), 1)
                self.assertGreaterEqual(max(q), max(p) - 1e-4)
        generar(x, E)

    def test_la_probabilidad_corregida_predice_mejor(self):
        def error(f):
            return -sum(math.log(f(p, q)["1X2".index(r)]) for j in reales()
                        for p, q, r in zip(j["real"]["signos"], j["apostado"]["signos"], j["combinacion"]))
        self.assertLess(error(_corregida), min(error(lambda p, q: p), error(lambda p, q: q)))

    def test_validacion(self):
        for malo in ({**E, "criterio": "x"}, {**E, "riesgo": 2}, {**E, "riesgo": "nan"}, {**E, "dobles": 14}, {**E, "dobles": 0, "triples": 0}, {**E, "dobles": -1}):
            with self.subTest(malo=malo), self.assertRaises(ValueError):
                validar(malo)

    def test_retroceso_cuadra(self):
        r = retroceso(reales(), E)
        self.assertEqual(len(r["filas"]), 31)
        self.assertEqual(r["gastado"], 31 * 48 * D("0.75"))
        self.assertEqual(r["ganado"] - r["gastado"], r["filas"][-1]["acumulado"])

    def test_esperanza_coincide_con_el_calculo_exacto(self):
        # Todos los signos igual de probables y jugados: el retorno se sabe a mano.
        t, g = [1 / 3] * 3, [1 / 4] * 4
        x = {"signos": [t] * 14, "pleno": [g, g]}
        j = {"real": x, "apostado": x, "recaudacion": D(300000000), "bote": D(0)}
        n = 3 ** 14
        p14, p15 = 0.16 * 0.75 * n, 0.075 * 0.75 * n * 16
        exacto = 0.315 + (15 / 16 * float(neto(D(p14))) + 1 / 16 * float(neto(D(p14 + p15)))) / n / 0.75
        b = normalizar({"tipo": "multiple", "signos": ["1X"] * 4 + ["1"] * 10, "pleno": ["1", "0"]})
        r = esperanza(j, b, muestras=20000)
        self.assertAlmostEqual(r["retorno"], exacto, delta=2 * r["error"])
        self.assertLess(r["error"], 0.08)
        self.assertAlmostEqual(r["sin_gordo"], 0.315, delta=0.03)
        self.assertAlmostEqual(r["probabilidad"][14] + r["probabilidad"][15], 16 / n, places=12)
        cols = ["".join(c) for c in product(*b["signos"])]
        s = esperanza(j, normalizar({**b, "tipo": "columnas", "columnas": cols}), muestras=4000)["probabilidad"]
        for c in (10, 11):
            self.assertAlmostEqual(s[c], r["probabilidad"][c], delta=0.15 * r["probabilidad"][c])


if __name__ == "__main__":
    unittest.main()
