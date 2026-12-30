"""Lectura de jornadas desde eduardolosilla.es (su robots.txt lo permite).

La web oficial de SELAE rechaza accesos automaticos y NO se intenta esquivar.
Peticiones de una en una, con pausa, y solo de lo que falta.
"""
import datetime as dt
import html
import json
import re
import urllib.request
from decimal import Decimal

from .reglas import CATEGORIAS, neto, repartir

URL = "https://www.eduardolosilla.es/quiniela/ayudas/escrutinio/jornada_{}"
AGENTE = "quiniela-sim/0.1 (uso personal)"
PAUSA = 0.8
TOLERANCIA = Decimal("0.02")


class FormatoInesperado(ValueError):
    """La web ha cambiado o la pagina no trae lo que se espera."""


def descargar(jornada):
    req = urllib.request.Request(URL.format(int(jornada)), headers={"User-Agent": AGENTE})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8")


def _numero(s):
    return Decimal(re.sub(r"[^\d,]", "", s).replace(",", ".") or "0")


def _estado(t):
    m = re.search(r'<script id="eduardo-losilla-state"[^>]*>(.*?)</script>', t, re.S)
    if not m:
        raise FormatoInesperado("no aparece el bloque de datos")
    s = m.group(1)
    for a, b in (("&q;", '"'), ("&s;", "'"), ("&l;", "<"), ("&g;", ">"), ("&a;", "&")):
        s = s.replace(a, b)
    return json.loads(s)


def actual(t):
    """(temporada, jornada) en curso segun cualquier pagina."""
    gen = _estado(t).get("datosGeneralesQuiniela") or {}
    if not gen.get("temporada") or not gen.get("jornada"):
        raise FormatoInesperado("la página ha llegado sin datos")
    return gen["temporada"], gen["jornada"]


def _terna(fila, claves):
    """Porcentajes como fracciones que suman 1, o None si aun no se publican."""
    try:
        v = [float(fila[c + "_dec"]) for c in claves]
    except (KeyError, TypeError, ValueError):
        return None
    total = sum(v)
    if not 90 <= total <= 110 or min(v) < 0:
        return None
    # Un 0 publicado es "menos del 0,5 %", no imposible.
    v = [max(x, 0.2) for x in v]
    return [round(x / sum(v), 5) for x in v]


def _porcentajes(probs, nombre):
    filas = sorted((probs.get("partidos") or {}).get(nombre) or [], key=lambda f: f["orden"])
    if len(filas) != 15:
        return None
    signos = [_terna(f, ("porc_1", "porc_X", "porc_2")) for f in filas[:14]]
    pleno = [_terna(filas[14], [f"porc_15{e}_{g}" for g in "012M"]) for e in "LV"]
    if None in signos or None in pleno:
        return None
    return {"signos": signos, "pleno": pleno}


def interpretar(t, jornada):
    """Convierte la pagina de una jornada en un diccionario propio."""
    estado = _estado(t)
    clave = next((k for k in estado if re.fullmatch(rf"probabilidades_{jornada}_\d{{4}}", k)), None)
    if not clave:
        raise FormatoInesperado(f"la página no corresponde a la jornada {jornada}")
    temporada = int(clave.rsplit("_", 1)[1])
    probs = estado[clave]
    gen = estado.get("datosGeneralesQuiniela") or {}
    f = re.search(r"<title>[^<]*?\((\d\d)/(\d\d)/(\d{4})\)", t)
    if not f:
        raise FormatoInesperado("falta la fecha")

    partidos = []
    for trozo in re.split(r'aria-label="Partido número ', t)[1:16]:
        eq = re.search(r'aria-label="([^"]+?) contra ([^"]+?)"', trozo)
        if not eq:
            raise FormatoInesperado("falta un partido")
        m = re.search(r"match__score[^>]*>\s*(\d+)-(\d+)\s*<", trozo)
        partidos.append({"local": html.unescape(eq[1]), "visitante": html.unescape(eq[2]),
                         "marcador": f"{m[1]}-{m[2]}" if m else None})
    if len(partidos) != 15:
        raise FormatoInesperado(f"hay {len(partidos)} partidos en vez de 15")

    d = {"temporada": temporada, "jornada": jornada, "fecha": f"{f[3]}-{f[2]}-{f[1]}", "cierre": None,
         "partidos": partidos, "combinacion": None, "pleno": None, "acertantes": None, "premios": None,
         "real": _porcentajes(probs, "real") or _porcentajes(probs, "tecnicos"),
         "apostado": _porcentajes(probs, "lae"), "apostado_oficial": True}
    if not d["apostado"]:
        d["apostado"], d["apostado_oficial"] = _porcentajes(probs, "quinielista"), False

    propia = estado.get(f"jornada_{jornada}_{temporada}")
    if propia:
        d["cierre"] = propia.get("fechaFinApuestas")
        horas = sorted(propia.get("partidos") or [], key=lambda p: p["orden"])
        for p, h in zip(partidos, horas):
            p["inicio"] = h.get("fecha")
    elif gen.get("jornada") == jornada and gen.get("temporada") == temporada:
        d["cierre"] = gen.get("fechaFinApuestas")

    m = re.search(r'class="c-tabla-categorias__recaudacion__price[^>]*>([^<]*)<', t)
    if not m:
        raise FormatoInesperado("falta la recaudación")
    d["recaudacion"] = _numero(m[1])
    m = re.search(r'class="c-tabla-categorias__bote__price[^>]*>([^<]*)<', t)
    if not m:
        raise FormatoInesperado("falta el bote")
    d["bote"] = _numero(m[1])

    # La combinacion oficial manda sobre el marcador: los aplazados se sortean.
    m = re.search(r"Combinación ganadora:\s*((?:[1X2]\s+){13}[1X2])\.\s*Pleno al 15:\s*([012M])\s*-\s*([012M])", t)
    filas = re.findall(r'aciertos__qty">(\d+)</span>.*?__acertantes">\s*([\d.]+)\s*</td>.*?__premio">\s*([\d.,]+)', t, re.S)
    if m and filas and any(_numero(a) for _, a, _ in filas):
        d["combinacion"], d["pleno"] = "".join(m[1].split()), m[2] + m[3]
        d["acertantes"] = {int(c): int(_numero(a)) for c, a, _ in filas if int(c) in CATEGORIAS}
        d["premios"] = {int(c): _numero(p) for c, _, p in filas if int(c) in CATEGORIAS}
        if set(d["acertantes"]) != set(CATEGORIAS):
            raise FormatoInesperado("escrutinio incompleto")
    d["descuadre"] = descuadre(d) if d["combinacion"] else None
    return d


def descuadre(d):
    """Contrasta recaudacion, bote y acertantes con los premios publicados.

    Si la norma aplicada a la recaudacion no da los premios, algun dato es
    erroneo y la jornada no se liquida. Devuelve None si todo cuadra.
    """
    rep = repartir(d["recaudacion"], d["acertantes"], d["bote"])
    malos = [c for c in CATEGORIAS if abs(neto(rep.premios[c]) - d["premios"][c]) > TOLERANCIA]
    return "No cuadran los premios de " + ", ".join(map(str, malos)) if malos else None


def ahora():
    return int(dt.datetime.now(dt.timezone.utc).timestamp())
