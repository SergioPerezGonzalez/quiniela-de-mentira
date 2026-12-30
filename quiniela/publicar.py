"""Crea el datos.json que usa la version web, a partir del ya publicado.

    python -m quiniela.publicar ENTRADA SALIDA

ENTRADA puede no existir la primera vez. No toca la base del usuario: trabaja
en una temporal. Solo descarga lo que falta o sigue pendiente. Si alguna
jornada falla, guarda las que han llegado bien, conserva las anteriores y
termina con error para que se repita.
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
    antes = json.loads(entrada.read_text(encoding="utf-8")) if entrada.exists() else {"jornadas": []}
    previas, fallo = antes["jornadas"], None
    with tempfile.TemporaryDirectory() as tmp:
        a = Almacen(Path(tmp) / "t.db")
        a.preparar(0)
        for j in map(de_json, previas):
            a.guardar_jornada({**j, "descuadre": fuente.descuadre(j) if j["combinacion"] else None}, 0)
        try:
            Sincronizador(a, descargar, pausa).sincronizar(forzar=True)
        except fuente.FormatoInesperado as e:
            fallo = e
        jornadas = [{k: v for k, v in j.items() if k not in INTERNOS} for j in a.jornadas()]
    if len(jornadas) < len(previas):
        raise RuntimeError("se perderían jornadas ya publicadas")
    if jornadas:
        datos = {"actualizado": antes.get("actualizado") if fallo else fuente.ahora(), "jornadas": jornadas}
        salida.write_text(json.dumps(datos, ensure_ascii=False, separators=(",", ":"), default=str), encoding="utf-8")
    if fallo:
        raise fallo
    return len(jornadas)


if __name__ == "__main__":
    print(publicar(*sys.argv[1:3]), "jornadas publicadas")
