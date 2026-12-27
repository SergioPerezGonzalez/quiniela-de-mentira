"""SQLite: jornadas, apuestas, estrategias y movimientos de saldo.

El saldo nunca se guarda: es siempre la suma de `movimientos`. El dinero va en
centimos enteros.
"""
import json
import sqlite3
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path

from .boleto import coste, normalizar, num_apuestas, premiar

RUTA = Path(__file__).resolve().parent.parent / "datos" / "quiniela.db"
SALDO_INICIAL = 10000  # centimos

ESQUEMA = """
CREATE TABLE IF NOT EXISTS jornadas (
  temporada INTEGER, jornada INTEGER, fecha TEXT, cierre INTEGER, escrutada INTEGER,
  datos TEXT NOT NULL, actualizada INTEGER NOT NULL, PRIMARY KEY (temporada, jornada));
CREATE TABLE IF NOT EXISTS estrategias (
  id INTEGER PRIMARY KEY, nombre TEXT NOT NULL UNIQUE, criterio TEXT NOT NULL,
  riesgo REAL NOT NULL, dobles INTEGER NOT NULL, triples INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS apuestas (
  id INTEGER PRIMARY KEY, temporada INTEGER, jornada INTEGER, creada INTEGER NOT NULL,
  boleto TEXT NOT NULL, columnas INTEGER NOT NULL, coste INTEGER NOT NULL, estrategia TEXT,
  resultado TEXT, premio INTEGER,
  FOREIGN KEY (temporada, jornada) REFERENCES jornadas (temporada, jornada));
CREATE TABLE IF NOT EXISTS movimientos (
  id INTEGER PRIMARY KEY, fecha INTEGER NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('ingreso', 'apuesta', 'premio')),
  importe INTEGER NOT NULL, apuesta INTEGER REFERENCES apuestas (id), UNIQUE (tipo, apuesta));
"""
INICIALES = (("Favoritos", "valor", 0, 4, 1), ("Equilibrada", "valor", 0.3, 4, 1),
             ("Contracorriente", "valor", 0.6, 4, 1), ("Lo que juega la gente", "masa", 0, 4, 1),
             ("Al azar", "azar", 0, 4, 1))


class NoPermitido(ValueError):
    pass


def a_centimos(d):
    return int((Decimal(d) * 100).to_integral_value())


def _json(o):
    return json.dumps(o, ensure_ascii=False, default=str)


def de_json(d):
    """Devuelve a una jornada leida de JSON sus tipos exactos."""
    d = dict(d, recaudacion=Decimal(d["recaudacion"]), bote=Decimal(d["bote"]))
    for k in ("acertantes", "premios"):
        if d[k]:
            d[k] = {int(c): (int(v) if k == "acertantes" else Decimal(v)) for c, v in d[k].items()}
    return d


class Almacen:
    def __init__(self, ruta=RUTA):
        self.ruta = str(ruta)
        Path(ruta).parent.mkdir(parents=True, exist_ok=True)

    @contextmanager
    def _con(self):
        c = sqlite3.connect(self.ruta, timeout=15, isolation_level=None)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys=ON")
        try:
            c.execute("BEGIN IMMEDIATE")
            yield c
            c.execute("COMMIT")
        except BaseException:
            if c.in_transaction:
                c.execute("ROLLBACK")
            raise
        finally:
            c.close()

    def preparar(self, ahora):
        with self._con() as c:
            for s in ESQUEMA.split(";"):
                if s.strip():
                    c.execute(s)
            if not c.execute("SELECT 1 FROM movimientos").fetchone():
                c.execute("INSERT INTO movimientos (fecha, tipo, importe) VALUES (?, 'ingreso', ?)", (ahora, SALDO_INICIAL))
                c.executemany("INSERT INTO estrategias (nombre, criterio, riesgo, dobles, triples) VALUES (?,?,?,?,?)", INICIALES)

    # --- jornadas ---
    @staticmethod
    def _jornada(f):
        return {**de_json(json.loads(f["datos"])), "escrutada": bool(f["escrutada"]), "actualizada": f["actualizada"]}

    def guardar_jornada(self, d, ahora):
        """Guarda la jornada y, si ya hay escrutinio valido, paga sus apuestas."""
        with self._con() as c:
            clave = (d["temporada"], d["jornada"])
            antes = c.execute("SELECT * FROM jornadas WHERE temporada=? AND jornada=?", clave).fetchone()
            if antes and antes["escrutada"]:
                return
            # Al cerrar, la web deja de dar la hora limite: se conserva la conocida.
            d = dict(d, cierre=d["cierre"] or (antes["cierre"] if antes else None))
            escrutada = bool(d["combinacion"]) and not d["descuadre"]
            c.execute("INSERT OR REPLACE INTO jornadas VALUES (?,?,?,?,?,?,?)" if not antes else
                      "UPDATE jornadas SET temporada=?, jornada=?, fecha=?, cierre=?, escrutada=?, datos=?, actualizada=? "
                      "WHERE temporada=? AND jornada=?",
                      (*clave, d["fecha"], d["cierre"], escrutada, _json(d), ahora, *(clave if antes else ())))
            if escrutada:
                self._liquidar(c, d, ahora)

    @staticmethod
    def _liquidar(c, d, ahora):
        filas = c.execute("SELECT * FROM apuestas WHERE temporada=? AND jornada=? AND premio IS NULL ORDER BY id",
                          (d["temporada"], d["jornada"])).fetchall()
        if not filas:
            return
        res = premiar([json.loads(f["boleto"]) for f in filas], d["combinacion"], d["pleno"],
                      d["recaudacion"], d["acertantes"], d["bote"])
        for f, r in zip(filas, res):
            premio = a_centimos(r["neto"])
            c.execute("UPDATE apuestas SET resultado=?, premio=? WHERE id=?", (_json(r), premio, f["id"]))
            if premio:
                c.execute("INSERT INTO movimientos (fecha, tipo, importe, apuesta) VALUES (?, 'premio', ?, ?)", (ahora, premio, f["id"]))

    def jornadas(self):
        with self._con() as c:
            return [self._jornada(f) for f in c.execute("SELECT * FROM jornadas ORDER BY temporada, jornada")]

    def jornada(self, temporada, jornada):
        with self._con() as c:
            f = c.execute("SELECT * FROM jornadas WHERE temporada=? AND jornada=?", (temporada, jornada)).fetchone()
        return self._jornada(f) if f else None

    # --- dinero y apuestas ---
    @staticmethod
    def _saldo(c):
        return c.execute("SELECT COALESCE(SUM(importe), 0) FROM movimientos").fetchone()[0]

    def resumen(self):
        with self._con() as c:
            t = dict(c.execute("SELECT tipo, SUM(importe) FROM movimientos GROUP BY tipo").fetchall())
            vivo = c.execute("SELECT COALESCE(SUM(coste), 0) FROM apuestas WHERE premio IS NULL").fetchone()[0]
            return {"saldo": self._saldo(c), "ingresado": t.get("ingreso", 0), "jugado": -t.get("apuesta", 0),
                    "ganado": t.get("premio", 0), "en_juego": vivo}

    def ingresar(self, centimos, ahora):
        if not 100 <= centimos <= 1000000:
            raise NoPermitido("El ingreso debe estar entre 1 € y 10.000 €")
        with self._con() as c:
            c.execute("INSERT INTO movimientos (fecha, tipo, importe) VALUES (?, 'ingreso', ?)", (ahora, centimos))

    def apostar(self, temporada, jornada, boleto, estrategia, ahora):
        b = normalizar(boleto)
        precio = a_centimos(coste(b))
        with self._con() as c:
            j = c.execute("SELECT * FROM jornadas WHERE temporada=? AND jornada=?", (temporada, jornada)).fetchone()
            if not j:
                raise NoPermitido("Esa jornada no existe")
            if j["escrutada"] or not j["cierre"] or ahora >= j["cierre"]:
                raise NoPermitido("El plazo de esta jornada ya está cerrado")
            saldo = self._saldo(c)
            if precio > saldo:
                raise NoPermitido("No tienes saldo suficiente para este boleto")
            i = c.execute("INSERT INTO apuestas (temporada, jornada, creada, boleto, columnas, coste, estrategia) VALUES (?,?,?,?,?,?,?)",
                          (temporada, jornada, ahora, _json(b), num_apuestas(b), precio, estrategia)).lastrowid
            c.execute("INSERT INTO movimientos (fecha, tipo, importe, apuesta) VALUES (?, 'apuesta', ?, ?)", (ahora, -precio, i))
            return i

    def apuestas(self):
        with self._con() as c:
            r = [dict(f) for f in c.execute("SELECT * FROM apuestas ORDER BY id DESC")]
        for a in r:
            a["boleto"] = json.loads(a["boleto"])
            a["resultado"] = json.loads(a["resultado"]) if a["resultado"] else None
        return r

    # --- estrategias ---
    def estrategias(self):
        with self._con() as c:
            return [dict(f) for f in c.execute("SELECT * FROM estrategias ORDER BY id")]

    def guardar_estrategia(self, nombre, e):
        nombre = str(nombre or "").strip()[:40]
        if not nombre:
            raise NoPermitido("Ponle un nombre a la estrategia")
        with self._con() as c:
            c.execute("INSERT INTO estrategias (nombre, criterio, riesgo, dobles, triples) VALUES (?,?,?,?,?) "
                      "ON CONFLICT(nombre) DO UPDATE SET criterio=excluded.criterio, riesgo=excluded.riesgo, "
                      "dobles=excluded.dobles, triples=excluded.triples",
                      (nombre, e["criterio"], e["riesgo"], e["dobles"], e["triples"]))

    def borrar_estrategia(self, i):
        with self._con() as c:
            c.execute("DELETE FROM estrategias WHERE id=?", (i,))
