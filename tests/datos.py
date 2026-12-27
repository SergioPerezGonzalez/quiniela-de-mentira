import json
import unittest
from decimal import Decimal
from pathlib import Path


def reales():
    """Jornadas 1-31 de la temporada 2026/27 con su escrutinio publicado.

    El archivo no esta en el repositorio porque los datos son de terceros; sin
    el, los tests que lo usan se saltan.
    """
    f = Path(__file__).parent / "jornadas_2026_27.json"
    if not f.exists():
        raise unittest.SkipTest("faltan las jornadas reales")
    js = json.loads(f.read_text(encoding="utf-8"))
    for j in js:
        j["recaudacion"], j["bote"] = Decimal(j["recaudacion"]), Decimal(j["bote"])
        j["acertantes"] = {int(k): v for k, v in j["acertantes"].items()}
        j["premios"] = {int(k): Decimal(v) for k, v in j["premios"].items()}
    return js
