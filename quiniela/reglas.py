"""Reparto de premios de La Quiniela segun las normas oficiales de SELAE.

Las referencias (norma 7.4, etc.) apuntan a la resolucion de la temporada
2017/2018, que sigue vigente mientras no se publique otra.
Todo el dinero se maneja con Decimal en euros; se redondea solo al final.
"""
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal

PRECIO_APUESTA = Decimal("0.75")  # norma 5
APUESTAS_MINIMAS = 2  # norma 19
CATEGORIAS = (15, 14, 13, 12, 11, 10)
PORCENTAJES = {  # normas 7.1 y 8.1, sobre la recaudacion integra
    15: Decimal("0.075"),
    14: Decimal("0.16"),
    13: Decimal("0.075"),
    12: Decimal("0.075"),
    11: Decimal("0.075"),
    10: Decimal("0.09"),
}
MINIMO_11 = Decimal("1")  # norma 7.5
MINIMO_10 = Decimal("1.5")  # norma 7.6
EXENTO = Decimal("40000")
GRAVAMEN = Decimal("0.20")
CERO = Decimal(0)


def centimos(x):
    return Decimal(x).quantize(Decimal("0.01"), ROUND_HALF_UP)


def neto(bruto):
    """Premio tras el gravamen del 20 % sobre lo que pase de 40.000 EUR."""
    bruto = Decimal(bruto)
    return bruto - max(CERO, bruto - EXENTO) * GRAVAMEN


def bruto_desde_neto(n):
    n = Decimal(n)
    return n if n <= EXENTO else (n - EXENTO * GRAVAMEN) / (1 - GRAVAMEN)


@dataclass
class Reparto:
    premios: dict  # categoria -> premio bruto por apuesta (sin redondear)
    a_bote: Decimal  # dinero que pasa a la categoria especial de otra jornada
    fondos: dict = field(default_factory=dict)


def _agrupar(cats, fondos, acertantes):
    """Norma 7.4: ninguna categoria cobra mas que la superior."""
    grupos = []
    for c in cats:
        grupos.append([[c], fondos[c], acertantes[c]])
        while len(grupos) > 1 and grupos[-2][1] / grupos[-2][2] < grupos[-1][1] / grupos[-1][2]:
            g = grupos.pop()
            grupos[-1] = [grupos[-1][0] + g[0], grupos[-1][1] + g[1], grupos[-1][2] + g[2]]
    return {c: g[1] / g[2] for g in grupos for c in g[0]}


def repartir(recaudacion, acertantes, bote=0):
    """Premio bruto por apuesta de cada categoria.

    acertantes[14] incluye a los de 15: quien acierta el pleno cobra las dos.
    """
    r = Decimal(recaudacion)
    n = {c: int(acertantes.get(c, 0)) for c in CATEGORIAS}
    f = {c: r * p for c, p in PORCENTAJES.items()}
    f[15] += Decimal(bote)
    fondos = dict(f)
    premios = dict.fromkeys(CATEGORIAS, CERO)
    a_bote = CERO

    if n[15]:
        premios[15] = f[15] / n[15]
    else:
        a_bote += f[15]
    if not n[14]:  # norma 7.2
        a_bote += f[14]
    arrastre = CERO  # norma 7.3
    for c in (13, 12, 11, 10):
        f[c] += arrastre
        arrastre = CERO
        if not n[c]:
            arrastre = f[c]
    a_bote += arrastre

    cats = [c for c in (14, 13, 12, 11, 10) if n[c]]
    unidades = _agrupar(cats, f, n)
    # Norma 7.5: si una categoria no llega a 1 EUR, su fondo sube a la siguiente.
    for c in (11, 12, 13):
        superiores = [k for k in cats if k > c]
        if c in cats and superiores and unidades[c] < MINIMO_11:
            f[min(superiores)] += f[c]
            cats.remove(c)
            unidades = _agrupar(cats, f, n)
    if 10 in cats and unidades[10] < MINIMO_10:  # norma 7.6
        a_bote += f[10]
        cats.remove(10)
        unidades = _agrupar(cats, f, n)
    premios.update(unidades)
    return Reparto(premios, a_bote, fondos)
