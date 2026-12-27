"""Generacion y evaluacion de estrategias.

Una estrategia es: criterio + dobles + triples. Los criterios puntuan cada signo:
  valor : prob. real x (apostado ** -riesgo). Con riesgo 0 son los favoritos;
          al subirlo se buscan signos probables que la gente juega poco.
  masa  : lo que mas apuesta la gente.
  azar  : al azar (referencia: lo que rinde jugar sin criterio).
"""
import math
import random
from bisect import bisect
from decimal import Decimal
from itertools import accumulate

from .boleto import GOLES, SIGNOS, coste, escrutar, normalizar, num_apuestas, premiar
from .reglas import CATEGORIAS, neto, repartir

CRITERIOS = ("valor", "masa", "azar")


def validar(e):
    c = e.get("criterio")
    if c not in CRITERIOS:
        raise ValueError("Criterio desconocido")
    try:
        r, d, t = float(e.get("riesgo", 0)), int(e.get("dobles", 0)), int(e.get("triples", 0))
    except (TypeError, ValueError):
        raise ValueError("Parámetros no válidos") from None
    if not 0 <= r <= 1:
        raise ValueError("El riesgo va de 0 a 1")
    if d < 0 or t < 0 or d + t > 14:
        raise ValueError("Dobles y triples no pueden pasar de 14 partidos")
    if d + t == 0:
        raise ValueError("Hace falta al menos un doble (mínimo oficial: 2 apuestas)")
    return {"criterio": c, "riesgo": r, "dobles": d, "triples": t}


# Cuanto exagera la gente a los favoritos: apostado ~ real ** GAMMA. Ajustado con
# las jornadas 1-31 de 2026/27 (error medio: 5 puntos en signos, 10 en el pleno).
GAMMA = {"signos": 1.35, "pleno": 1.15}


def con_apostado(j):
    """Si aun no se publica lo que juega la gente, lo estima y lo marca."""
    if j.get("apostado") or not j.get("real"):
        return j
    q = {k: [[x ** g / sum(y ** g for y in p) for x in p] for p in j["real"][k]] for k, g in GAMMA.items()}
    return {**j, "apostado": q, "apostado_estimado": True}


def _pesos(real, apostado, e, rng):
    if e["criterio"] == "azar":
        return [rng.random() for _ in real]
    if e["criterio"] == "masa":
        return list(apostado)
    return [p * q ** -e["riesgo"] for p, q in zip(real, apostado)]


def _reparto_multiples(pesos, dobles, triples):
    """Que partidos llevan doble o triple para cubrir el maximo peso (exacto)."""
    mejor = {(0, 0): (0.0, ())}
    for w in pesos:
        o, total = sorted(w, reverse=True), sum(w)
        ganancia = (0.0, math.log((o[0] + o[1]) / o[0]), math.log(total / o[0]))
        sig = {}
        for (d, t), (v, plan) in mejor.items():
            for k, clave in enumerate(((d, t), (d + 1, t), (d, t + 1))):
                if clave[0] <= dobles and clave[1] <= triples:
                    cand = (v + ganancia[k], plan + (k + 1,))
                    if clave not in sig or cand[0] > sig[clave][0]:
                        sig[clave] = cand
        mejor = sig
    return mejor[(dobles, triples)][1]


def generar(j, e):
    """Boleto multiple de la estrategia para una jornada con porcentajes."""
    if not j.get("real") or not j.get("apostado"):
        raise ValueError("Todavía no hay probabilidades publicadas para esta jornada")
    # Semilla fija: la misma estrategia da siempre el mismo boleto.
    rng = random.Random(f"{j['temporada']}-{j['jornada']}-{e['dobles']}-{e['triples']}")
    pesos = [_pesos(p, q, e, rng) for p, q in zip(j["real"]["signos"], j["apostado"]["signos"])]
    signos = []
    for w, k in zip(pesos, _reparto_multiples(pesos, e["dobles"], e["triples"])):
        orden = sorted(range(3), key=lambda i: -w[i])[:k]
        signos.append("".join(SIGNOS[i] for i in sorted(orden)))
    pleno = []
    for p, q in zip(j["real"]["pleno"], j["apostado"]["pleno"]):
        w = _pesos(p, q, e, rng)
        pleno.append(GOLES[w.index(max(w))])
    return normalizar({"tipo": "multiple", "signos": signos, "pleno": pleno})


def retroceso(jornadas, e):
    """Juega la estrategia en todas las jornadas ya escrutadas."""
    filas, gastado, ganado = [], Decimal(0), Decimal(0)
    for j in jornadas:
        b = generar(j, e)
        r = premiar([b], j["combinacion"], j["pleno"], j["recaudacion"], j["acertantes"], j["bote"])[0]
        gastado += coste(b)
        ganado += r["neto"]
        maximo = max((c for c in CATEGORIAS if r["aciertos"][c]), default=None)
        filas.append({"temporada": j["temporada"], "jornada": j["jornada"], "fecha": j["fecha"], "coste": coste(b),
                      "premio": r["neto"], "categoria": maximo, "acumulado": ganado - gastado})
    return {"filas": filas, "gastado": gastado, "ganado": ganado,
            "retorno": float(ganado / gastado) if gastado else None}


# --- Retorno esperado -------------------------------------------------------
# Se sortean resultados segun la probabilidad real y se estima cuanta gente los
# acertaria segun el % apostado. Como los premios gordos son rarisimos, parte de
# los sorteos se fuerzan hacia el boleto y se corrige con su peso.

# La probabilidad "real" de la fuente infla los signos que la gente juega poco:
# en las jornadas 1-31 decia 19,6 % y salieron el 14,2 %. La media geometrica con
# lo apostado (peso 0,5; intervalo 95 %: 0,2-0,9) es la que mejor predice.
PESO_REAL = 0.5

MEZCLA = ((0.0, 0.15), (0.12, 0.2), (0.3, 0.25), (0.55, 0.25), (1.0, 0.15))


def _suma(ps):
    """Probabilidad de acertar 0, 1, 2... de una serie de sucesos distintos."""
    n = [1.0]
    for x in ps:
        n = [(n[i] * (1 - x) if i < len(n) else 0) + (n[i - 1] * x if i else 0) for i in range(len(n) + 1)]
    return n


def _probabilidad(b, reales):
    """Probabilidad exacta de cada categoria maxima de un boleto multiple."""
    cubre = [sum(x for x, s in zip(p, SIGNOS if i < 14 else GOLES) if s in m)
             for i, (p, m) in enumerate(zip(reales, b["signos"] + b["pleno"]))]
    n = _suma(cubre[:14])
    r = {c: n[c] for c in (14, 13, 12, 11, 10)}
    r[15] = n[14] * cubre[14] * cubre[15]
    r[14] -= r[15]
    return r


def _poisson(rng, m):
    if m <= 0:
        return 0
    if m > 50:
        return max(0, round(rng.gauss(m, math.sqrt(m))))
    limite, k, p = math.exp(-m), 0, rng.random()
    while p > limite:
        k += 1
        p *= rng.random()
    return k


def _corregida(p, q):
    v = [a ** PESO_REAL * b ** (1 - PESO_REAL) for a, b in zip(p, q)]
    return [x / sum(v) for x in v]


def _propuestas(p, marcados):
    dentro = sum(x for x, m in zip(p, marcados) if m)
    return [[(1 - s) * (x / dentro if m else 0) + s * x for x, m in zip(p, marcados)] for s, _ in MEZCLA]


def esperanza(j, b, muestras=1500, semilla=7):
    """Retorno neto esperado del boleto y probabilidad de cada categoria."""
    if not j.get("real") or not j.get("apostado"):
        raise ValueError("Todavía no hay probabilidades publicadas para esta jornada")
    rng = random.Random(semilla)
    marcas = b["signos"] if b["tipo"] == "multiple" else ["".join({c[i] for c in b["columnas"]}) for i in range(14)]
    gente = j["apostado"]["signos"] + j["apostado"]["pleno"]
    reales = [_corregida(p, q) for p, q in zip(j["real"]["signos"] + j["real"]["pleno"], gente)]
    props = [_propuestas(p, [s in m for s in (SIGNOS if i < 14 else GOLES)])
             for i, (p, m) in enumerate(zip(reales, list(marcas) + b["pleno"]))]
    cortes = [[list(accumulate(x)) for x in p] for p in props]
    acum_mezcla = list(accumulate(a for _, a in MEZCLA))
    recaudacion = Decimal(j["recaudacion"])
    apuestas = float(recaudacion) / 0.75
    total = cuadrados = menores = 0.0
    prob = dict.fromkeys(CATEGORIAS, 0.0)
    for _ in range(muestras):
        k = min(bisect(acum_mezcla, rng.random()), len(MEZCLA) - 1)
        res = [min(bisect(c[k], rng.random()), len(c[k]) - 1) for c in cortes]
        dens = 1.0
        prop = [a for _, a in MEZCLA]
        for r, p, pr in zip(res, reales, props):
            dens *= p[r]
            prop = [x * y[r] for x, y in zip(prop, pr)]
        peso = dens / sum(prop)
        mias = escrutar(b, "".join(SIGNOS[r] for r in res[:14]), "".join(GOLES[r] for r in res[14:]))
        if not any(mias.values()):
            continue
        n = _suma(q[r] for r, q in zip(res[:14], gente))
        ac = {c: _poisson(rng, apuestas * n[c]) for c in (13, 12, 11, 10)}
        quince = n[14] * gente[14][res[14]] * gente[15][res[15]]
        ac[15] = _poisson(rng, apuestas * quince)
        ac[14] = ac[15] + _poisson(rng, apuestas * (n[14] - quince))
        rep = repartir(recaudacion + coste(b), {c: ac[c] + mias[c] for c in CATEGORIAS}, j["bote"]).premios
        cobro = sum(mias[c] * neto(rep[c]) for c in (13, 12, 11, 10))
        menores += float(cobro) * peso
        cobro += (mias[14] - mias[15]) * neto(rep[14]) + mias[15] * neto(rep[14] + rep[15])
        v = float(cobro) * peso
        total += v
        cuadrados += v * v
        for c in CATEGORIAS:
            if mias[c]:
                prob[c] += peso
                break
    media = total / muestras
    error = math.sqrt(max(cuadrados / muestras - media * media, 0) / muestras)
    c = float(coste(b))
    prob = _probabilidad(b, reales) if b["tipo"] == "multiple" else {k: v / muestras for k, v in prob.items()}
    return {"retorno": media / c, "error": 1.96 * error / c, "sin_gordo": menores / muestras / c, "coste": coste(b), "apuestas": num_apuestas(b),
            "probabilidad": prob}


def esperanza_media(jornadas, e, muestras=250):
    """Retorno esperado medio jugando la estrategia en todas las jornadas."""
    gasto = premio = menor = var = 0.0
    for j in jornadas:
        x = esperanza(j, generar(j, e), muestras, semilla=j["jornada"])
        c = float(x["coste"])
        gasto += c
        premio += x["retorno"] * c
        menor += x["sin_gordo"] * c
        var += (x["error"] * c) ** 2
    return {"retorno": premio / gasto, "sin_gordo": menor / gasto, "error": math.sqrt(var) / gasto} if gasto else None
