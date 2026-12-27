"""Arranca La Quiniela de mentira:  python app.py  [--puerto 8015] [--no-abrir]

Con --exportar actualiza las jornadas y las guarda en datos/jornadas.json, para
cargarlas en la version web. No incluye el saldo ni las apuestas.
"""
import argparse
import json
import webbrowser

from quiniela import fuente
from quiniela.almacen import RUTA, Almacen
from quiniela.servidor import App, Sincronizador, crear

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--puerto", type=int, default=8015)
    p.add_argument("--no-abrir", action="store_true")
    p.add_argument("--exportar", action="store_true")
    o = p.parse_args()
    almacen = Almacen()
    almacen.preparar(fuente.ahora())
    sinc = Sincronizador(almacen)
    if o.exportar:
        sinc.sincronizar()
        destino = RUTA.with_name("jornadas.json")
        jornadas = almacen.jornadas()
        destino.write_text(json.dumps(jornadas, ensure_ascii=False, default=str), encoding="utf-8")
        print(f"{len(jornadas)} jornadas guardadas en {destino}")
        raise SystemExit
    servidor = crear(App(almacen, sinc), o.puerto)
    sinc.lanzar()
    url = f"http://localhost:{o.puerto}"
    print(f"Quiniela lista en {url}  (Ctrl+C para parar)", flush=True)
    if not o.no_abrir:
        webbrowser.open(url)
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        pass
