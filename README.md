# Quiniela de mentira

Simulador personal de quiniela con dinero ficticio. Reparte los premios con las normas oficiales y sirve para probar estrategias. No se puede apostar ni ganar dinero real, y no tiene relación con Loterías y Apuestas del Estado.

## En tu ordenador

Necesita Python 3.12 o posterior, sin instalar nada más.

```
python app.py
```

Se abre en http://localhost:8015 y descarga las jornadas.

## En la web

La versión publicada funciona sin servidor y guarda el saldo y las apuestas solo en el navegador. Este repositorio no incluye datos de jornadas porque son de terceros. Para usarla:

1. Ejecuta `python app.py --exportar`, que crea `datos/jornadas.json`.
2. En la web, pulsa **Cargar datos** y elige ese archivo.
3. Repítelo tras cada jornada para cobrar los premios y ver la siguiente.

## Tests

```
python -m unittest discover -s tests -t .
```

Los que necesitan jornadas reales se saltan si no está el archivo. La comparación entre Python y JavaScript necesita Node.
