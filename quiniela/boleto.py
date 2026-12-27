"""Boletos: validacion, numero de apuestas y escrutinio.

Dos formas de jugar, con el mismo Pleno al 15 para todo el boleto:
  {"tipo": "multiple", "signos": ["1", "1X", ... 14], "pleno": ["1", "0M"]}
  {"tipo": "columnas", "columnas": ["1X21...", ...], "pleno": ["1", "0"]}
"""
from .reglas import APUESTAS_MINIMAS, CATEGORIAS, CERO, PRECIO_APUESTA, centimos, neto, repartir

SIGNOS = "1X2"
GOLES = "012M"
MAX_APUESTAS = 31104  # tope propio de la app para no colgarla


class BoletoInvalido(ValueError):
    pass


def _marcas(valor, permitidas, donde):
    if not isinstance(valor, str) or not valor:
        raise BoletoInvalido(f"Falta el pronóstico de {donde}")
    if any(c not in permitidas for c in valor) or len(set(valor)) != len(valor):
        raise BoletoInvalido(f"Pronóstico no válido en {donde}: {valor!r}")
    return "".join(c for c in permitidas if c in valor)


def normalizar(b):
    """Devuelve el boleto en forma canonica o lanza BoletoInvalido."""
    if not isinstance(b, dict):
        raise BoletoInvalido("Boleto no válido")
    pleno = b.get("pleno")
    if not isinstance(pleno, list) or len(pleno) != 2:
        raise BoletoInvalido("Faltan los goles del Pleno al 15")
    pleno = [_marcas(p, GOLES, "Pleno al 15") for p in pleno]
    if b.get("tipo") == "multiple":
        s = b.get("signos")
        if not isinstance(s, list) or len(s) != 14:
            raise BoletoInvalido("Hay que pronosticar los 14 partidos")
        r = {"tipo": "multiple", "signos": [_marcas(x, SIGNOS, f"partido {i}") for i, x in enumerate(s, 1)]}
    elif b.get("tipo") == "columnas":
        cols = b.get("columnas")
        if not isinstance(cols, list) or not cols:
            raise BoletoInvalido("No hay columnas")
        for i, c in enumerate(cols, 1):
            if not isinstance(c, str) or len(c) != 14 or any(x not in SIGNOS for x in c):
                raise BoletoInvalido(f"La columna {i} está incompleta")
        if any(len(p) != 1 for p in pleno):
            raise BoletoInvalido("En columnas sencillas el Pleno al 15 lleva una marca por equipo")
        r = {"tipo": "columnas", "columnas": list(cols)}
    else:
        raise BoletoInvalido("Tipo de boleto desconocido")
    r["pleno"] = pleno
    n = num_apuestas(r)
    if n < APUESTAS_MINIMAS:
        raise BoletoInvalido("El mínimo oficial son 2 apuestas: añade un doble u otra columna")
    if n > MAX_APUESTAS:
        raise BoletoInvalido(f"Demasiadas apuestas ({n}); el máximo aquí son {MAX_APUESTAS}")
    return r


def num_apuestas(b):
    n = len(b["pleno"][0]) * len(b["pleno"][1])
    if b["tipo"] == "columnas":
        return n * len(b["columnas"])
    for s in b["signos"]:
        n *= len(s)
    return n


def coste(b):
    return num_apuestas(b) * PRECIO_APUESTA


def contar_aciertos(b, combinacion):
    """Lista de 15 posiciones: cuantas columnas de 14 tienen k aciertos."""
    if b["tipo"] == "columnas":
        n = [0] * 15
        for c in b["columnas"]:
            n[sum(a == r for a, r in zip(c, combinacion))] += 1
        return n
    n = [1] + [0] * 14
    for s, r in zip(b["signos"], combinacion):
        bien = 1 if r in s else 0
        mal = len(s) - bien
        n = [n[k] * mal + (n[k - 1] * bien if k else 0) for k in range(15)]
    return n


def escrutar(b, combinacion, pleno):
    """Apuestas del boleto en cada categoria (14 incluye las de 15)."""
    n = contar_aciertos(b, combinacion)
    mult = len(b["pleno"][0]) * len(b["pleno"][1])
    r = {c: n[c] * mult for c in (14, 13, 12, 11, 10)}
    dentro = pleno[0] in b["pleno"][0] and pleno[1] in b["pleno"][1]
    r[15] = n[14] if dentro else 0
    return r


def premiar(boletos, combinacion, pleno, recaudacion, acertantes, bote=0):
    """Lo que habrian cobrado mis boletos de haberse jugado de verdad.

    Se suman todos al concurso: su coste engorda la recaudacion y sus apuestas
    premiadas diluyen el premio. Devuelve un resultado por boleto.
    """
    aciertos = [escrutar(b, combinacion, pleno) for b in boletos]
    total = {c: int(acertantes.get(c, 0)) + sum(a[c] for a in aciertos) for c in CATEGORIAS}
    rep = repartir(recaudacion + sum(coste(b) for b in boletos), total, bote)
    p = {c: centimos(v) for c, v in rep.premios.items()}
    q = {c: centimos(neto(p[c])) for c in (14, 13, 12, 11, 10)}
    # Quien acierta el pleno cobra 14 + 15 y tributa por la suma.
    completo = p[14] + p[15]
    r = []
    for a in aciertos:
        solo14 = a[14] - a[15]
        bruto = sum((a[c] * p[c] for c in (13, 12, 11, 10)), CERO) + solo14 * p[14] + a[15] * completo
        liquido = sum((a[c] * q[c] for c in (13, 12, 11, 10)), CERO) + solo14 * q[14] + a[15] * centimos(neto(completo))
        r.append({"aciertos": a, "unitarios": p, "bruto": bruto, "neto": liquido})
    return r
