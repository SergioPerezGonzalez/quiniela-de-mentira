"""Crea el datos.json que usa la version web, a partir del ya publicado.

    python -m quiniela.publicar ENTRADA SALIDA

ENTRADA puede no existir la primera vez. No toca la base del usuario: trabaja
en una temporal. Solo descarga lo que falta o sigue pendiente. Si algo falla
termina con error y no escribe nada, para conservar los datos anteriores.
"""
import json
import sys
import tempfile
from pathlib import Path

from . import fuente
from .almacen import Almacen, de_json
from .servidor import Sincronizador

INTERNOS = ("escrutada", "actualizada", "descuadre")  # la web los recalcula


def publicar(entrada, salida, descargar=fuente.descargar, pausa=fuente.PAUSA):
    entrada, salida = Path(entrada), Path(salida)
    previas = json.loads(entrada.read_text(encoding="utf-8"))["jornadas"] if entrada.exists() else []
    with tempfile.TemporaryDirectory() as tmp:
        a = Almacen(Path(tmp) / "t.db")
        a.preparar(0)
        for j in map(de_json, previas):
            a.guardar_jornada({**j, "descuadre": fuente.descuadre(j) if j["combinacion"] else None}, 0)
        Sincronizador(a, descargar, pausa).sincronizar(forzar=True)
        jornadas = [{k: v for k, v in j.items() if k not in INTERNOS} for j in a.jornadas()]
    if len(jornadas) < len(previas):
        raise RuntimeError("se perderían jornadas ya publicadas")
    datos = {"actualizado": fuente.ahora(), "jornadas": jornadas}
    salida.write_text(json.dumps(datos, ensure_ascii=False, separators=(",", ":"), default=str), encoding="utf-8")
    return len(jornadas)


if __name__ == "__main__":
    print(publicar(*sys.argv[1:3]), "jornadas publicadas")
