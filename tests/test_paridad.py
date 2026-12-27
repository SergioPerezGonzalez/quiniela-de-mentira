"""La version web (web/motor.js) debe dar lo mismo que el motor de Python."""
import json
import random
import shutil
import subprocess
import unittest
from decimal import Decimal as D
from pathlib import Path

from quiniela.boleto import normalizar, premiar
from quiniela.estrategias import esperanza, generar
from tests.datos import reales

ESTRATEGIAS = [{"criterio": "valor", "riesgo": r, "dobles": d, "triples": t} for r, d, t in ((0, 4, 1), (0.3, 3, 2), (1, 0, 3))] + [
    {"criterio": "masa", "riesgo": 0, "dobles": 5, "triples": 0}]


def inventada(rng, i):
    def reparto(n):
        v = [rng.random() + 0.1 for _ in range(n)]
        return [x / sum(v) for x in v]
    prob = lambda: {"signos": [reparto(3) for _ in range(14)], "pleno": [reparto(4), reparto(4)]}
    # Incluye categorias vacias y premios por debajo del minimo.
    a = {c: rng.choice([0, rng.randrange(1, m)]) for c, m in ((15, 20), (14, 900), (13, 15000), (12, 100000), (11, 300000), (10, 700000))}
    a[14] += a[15]
    return {"temporada": 2027, "jornada": i, "fecha": "2026-01-01", "recaudacion": D(rng.randrange(10**7, 4 * 10**8)) / 100,
            "bote": rng.choice([D(0), D(rng.randrange(10**6, 3 * 10**8)) / 100]), "acertantes": a, "real": prob(), "apostado": prob(),
            "combinacion": "".join(rng.choices("1X2", k=14)), "pleno": "".join(rng.choices("012M", k=2))}


def boleto(rng, j):
    # Parecido al resultado, para que haya premios de todas las categorias.
    s = [r if rng.random() < 0.8 else rng.choice("1X2") for r in j["combinacion"]]
    for i in rng.sample(range(14), 4):
        s[i] = rng.choice(["1X", "12", "X2", "1X2"])
    return normalizar({"tipo": "multiple", "signos": s, "pleno": [rng.choice([p, "1M"]) for p in j["pleno"]]})


@unittest.skipUnless(shutil.which("node"), "hace falta Node")
class Paridad(unittest.TestCase):
    def test_mismos_premios_boletos_y_estimaciones(self):
        rng = random.Random(5)
        js = [inventada(rng, i) for i in range(1, 61)]
        try:
            js += reales()
        except unittest.SkipTest:
            pass
        casos = [{"j": j, "boletos": [boleto(rng, j) for _ in range(3)]} for j in js]
        raiz = Path(__file__).resolve().parent.parent
        p = subprocess.run(["node", "tests/paridad.mjs"], cwd=raiz, text=True, encoding="utf-8", capture_output=True,
                           input=json.dumps({"casos": casos, "estrategias": ESTRATEGIAS}, default=str))
        self.assertEqual(p.returncode, 0, p.stderr)
        vistas = set()
        for c, r in zip(casos, json.loads(p.stdout), strict=True):
            j = c["j"]
            with self.subTest(jornada=j["jornada"]):
                for a, b in zip(premiar(c["boletos"], j["combinacion"], j["pleno"], j["recaudacion"], j["acertantes"], j["bote"]), r["premios"], strict=True):
                    self.assertEqual({k: int(v * 100) for k, v in a["unitarios"].items()}, {int(k): v for k, v in b["unitarios"].items()})
                    self.assertEqual(a["aciertos"], {int(k): v for k, v in b["aciertos"].items()})
                    self.assertEqual(int(a["neto"] * 100), b["neto"])
                    vistas |= {k for k, v in a["aciertos"].items() if v}
                self.assertEqual([generar(j, e) for e in ESTRATEGIAS], r["generados"])
        self.assertEqual(vistas, {15, 14, 13, 12, 11, 10})
        for c, r in list(zip(casos, json.loads(p.stdout)))[-5:]:
            a, b = esperanza(c["j"], r["generados"][0], 3000), r["esperanza"]
            for k, v in a["probabilidad"].items():
                self.assertAlmostEqual(v, b["probabilidad"][str(k)], places=12)
            self.assertLess(abs(a["retorno"] - b["retorno"]), 2 * (a["error"] + b["error"]))


if __name__ == "__main__":
    unittest.main()
