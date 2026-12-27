"""Arranca La Quiniela de mentira:  python app.py  [--puerto 8015] [--no-abrir]"""
import argparse
import webbrowser

from quiniela import fuente
from quiniela.almacen import Almacen
from quiniela.servidor import App, Sincronizador, crear

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--puerto", type=int, default=8015)
    p.add_argument("--no-abrir", action="store_true")
    o = p.parse_args()
    almacen = Almacen()
    almacen.preparar(fuente.ahora())
    sinc = Sincronizador(almacen)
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
