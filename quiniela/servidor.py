"""Servidor local: API JSON y archivos de web/. Solo escucha en 127.0.0.1."""
import json
import threading
import time
from decimal import Decimal, InvalidOperation
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from . import estrategias as est
from . import fuente
from .almacen import NoPermitido
from .boleto import coste, normalizar, num_apuestas

WEB = Path(__file__).resolve().parent.parent / "web"
TIPOS = {".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml"}
FRESCURA = 600  # segundos sin volver a pedir una jornada pendiente
INTENTOS = 3


class Sincronizador:
    """Descarga en segundo plano lo que falta o sigue pendiente de escrutinio."""

    def __init__(self, almacen, descargar=fuente.descargar, pausa=fuente.PAUSA):
        self.almacen, self.descargar, self.pausa = almacen, descargar, pausa
        self.cerrojo = threading.Lock()
        self.estado = {"activo": False, "hechas": 0, "total": 0, "error": None, "ultima": None}

    def lanzar(self, forzar=False):
        if self.cerrojo.acquire(blocking=False):
            self.estado.update(activo=True, hechas=0, total=0, error=None)
            threading.Thread(target=self._trabajo, args=(forzar,), daemon=True).start()

    def _trabajo(self, forzar):
        try:
            self.sincronizar(forzar)
            self.estado["ultima"] = fuente.ahora()
        except Exception as e:  # se muestra en la interfaz
            self.estado["error"] = f"No se pudieron actualizar los datos: {e}"
        finally:
            self.estado["activo"] = False
            self.cerrojo.release()

    def _leer(self, n, interpretar, intentos=INTENTOS):
        """A ratos la web entrega la pagina sin datos: se repite, cada vez con mas pausa."""
        for i in range(1, intentos + 1):
            try:
                return interpretar(self.descargar(n))
            except (fuente.FormatoInesperado, OSError):
                if i == intentos:
                    raise
                time.sleep(self.pausa * 10 * i)

    def _traer(self, n, intentos):
        self.almacen.guardar_jornada(self._leer(n, lambda t: fuente.interpretar(t, n), intentos), fuente.ahora())

    def sincronizar(self, forzar=False):
        guardadas = self.almacen.jornadas()
        temporada = max((j["temporada"] for j in guardadas), default=0)
        tengo = {j["jornada"]: j for j in guardadas if j["temporada"] == temporada}
        margen = 30 if forzar else FRESCURA
        if tengo and all(fuente.ahora() - j["actualizada"] < margen for j in tengo.values() if not j["escrutada"]) \
                and any(not j["escrutada"] for j in tengo.values()):
            return
        # La portada de una jornada cualquiera dice cual es la actual.
        try:
            de, actual = self._leer(1, fuente.actual)
        except fuente.FormatoInesperado:
            if not tengo:
                raise
            de, actual = temporada, max(tengo)
        if de != temporada:
            tengo = {}
        pendientes = [n for n in range(1, actual + 2) if n not in tengo or not tengo[n]["escrutada"]]
        self.estado["total"] = len(pendientes)
        fallos = []
        # Primero la mas reciente: es la que se puede jugar.
        for n in reversed(pendientes):
            time.sleep(self.pausa)
            try:
                self._traer(n, INTENTOS if n <= actual else 1)
            except (fuente.FormatoInesperado, OSError) as e:
                if n <= actual:  # la siguiente puede no estar publicada
                    fallos.append(f"jornada {n} ({e})")
            self.estado["hechas"] += 1
        if fallos:
            raise fuente.FormatoInesperado("; ".join(fallos[:3]))


class App:
    def __init__(self, almacen, sinc):
        self.a, self.s = almacen, sinc

    def _jornada(self, d):
        j = self.a.jornada(int(d["temporada"]), int(d["jornada"]))
        if not j:
            raise NoPermitido("Esa jornada no existe")
        return est.con_apostado(j)

    def get_estado(self, _):
        ahora = fuente.ahora()
        abiertas = [est.con_apostado(j) for j in self.a.jornadas() if not j["escrutada"] and j["cierre"] and j["cierre"] > ahora]
        return {"resumen": self.a.resumen(), "abiertas": abiertas, "sincronizacion": self.s.estado, "ahora": ahora}

    def get_jornadas(self, _):
        return self.a.jornadas()

    def get_apuestas(self, _):
        return self.a.apuestas()

    def get_estrategias(self, _):
        return self.a.estrategias()

    def post_actualizar(self, _):
        self.s.lanzar(forzar=True)
        return {}

    def post_ingresos(self, d):
        try:
            c = Decimal(str(d["importe"])) * 100
            if not c.is_finite() or c != c.to_integral_value():
                raise InvalidOperation
        except InvalidOperation:
            raise NoPermitido("Importe no válido") from None
        self.a.ingresar(int(c), fuente.ahora())
        return self.a.resumen()

    def post_apuestas(self, d):
        nombre = str(d["estrategia"])[:40] if d.get("estrategia") else None
        i = self.a.apostar(int(d["temporada"]), int(d["jornada"]), d["boleto"], nombre, fuente.ahora())
        return {"id": i, "resumen": self.a.resumen()}

    def post_generar(self, d):
        b = est.generar(self._jornada(d), est.validar(d["estrategia"]))
        return {"boleto": b, "coste": coste(b), "apuestas": num_apuestas(b)}

    def post_valorar(self, d):
        return est.esperanza(self._jornada(d), normalizar(d["boleto"]))

    def post_probar(self, d):
        e = est.validar(d["estrategia"])
        js = [j for j in self.a.jornadas() if j["escrutada"] and j["real"] and j["apostado"]]
        if not js:
            raise NoPermitido("Aún no hay jornadas escrutadas; espera a que se descarguen")
        return {**est.retroceso(js, e), "esperado": est.esperanza_media(js, e)}

    def post_estrategias(self, d):
        self.a.guardar_estrategia(d.get("nombre"), est.validar(d))
        return self.a.estrategias()

    def post_borrar_estrategia(self, d):
        self.a.borrar_estrategia(int(d["id"]))
        return self.a.estrategias()


def crear(app, puerto):
    class Peticion(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def _enviar(self, codigo, cuerpo, tipo):
            self.send_response(codigo)
            self.send_header("Content-Type", f"{tipo}; charset=utf-8")
            self.send_header("Content-Length", str(len(cuerpo)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(cuerpo)

        def _api(self, metodo, datos):
            f = getattr(app, f"{metodo}_{self.path.removeprefix('/api/').replace('-', '_')}", None)
            try:
                if not f:
                    return self._json(404, {"error": "No existe"})
                self._json(200, f(datos))
            except (KeyError, TypeError) as e:
                self._json(400, {"error": f"Petición incompleta: {e}"})
            except ValueError as e:
                self._json(400, {"error": str(e)})

        def _json(self, codigo, o):
            self._enviar(codigo, json.dumps(o, ensure_ascii=False, default=lambda x: float(x) if isinstance(x, Decimal) else str(x)).encode(), "application/json")

        def _local(self):
            """Otra web abierta en el navegador no debe poder usar la API."""
            ok = self.headers.get("Host") in (f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}")
            if not ok:
                self._json(403, {"error": "Solo acceso local"})
            return ok

        def do_GET(self):
            if not self._local():
                return
            if self.path.startswith("/api/"):
                return self._api("get", {})
            nombre = self.path.split("?")[0].lstrip("/") or "index.html"
            f = WEB / nombre
            if "/" in nombre or "\\" in nombre or f.suffix not in TIPOS or not f.is_file():
                return self._enviar(404, b"No existe", "text/plain")
            self._enviar(200, f.read_bytes(), TIPOS[f.suffix])

        def do_POST(self):
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = -1
            if not 0 <= n <= 2_000_000:
                return self._json(413, {"error": "Tamaño no válido"})
            # Leer siempre el cuerpo: responder sin hacerlo corta la conexion en Windows.
            cuerpo = self.rfile.read(n)
            if not self._local():
                return
            if self.headers.get_content_type() != "application/json":
                return self._json(415, {"error": "Se espera JSON"})
            try:
                datos = json.loads(cuerpo or b"{}")
            except ValueError:
                return self._json(400, {"error": "JSON no válido"})
            if not isinstance(datos, dict):
                return self._json(400, {"error": "JSON no válido"})
            self._api("post", datos)

    return ThreadingHTTPServer(("127.0.0.1", puerto), Peticion)
