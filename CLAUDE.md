# Quiniela de mentira

App local y personal para jugar a La Quiniela cada semana con dinero ficticio y probar estrategias.
Lo que la hace útil es que sea **realista**: se cobra lo que se habría cobrado de verdad.

## Comandos

```
python app.py                              # arranca en http://localhost:8015 y descarga lo que falte
python -m unittest discover -s tests -t .  # todos los tests (unos segundos, sin red)
```

Python 3.12+ sin dependencias; web en HTML/CSS/JS sin compilar. No añadir librerías sin preguntar.

## Estructura

- `quiniela/reglas.py`: reparto oficial de premios e impuestos.
- `quiniela/boleto.py`: validación, coste y escrutinio de boletos.
- `quiniela/fuente.py`: descarga y lectura de jornadas; control de cuadre.
- `quiniela/estrategias.py`: genera boletos, los prueba en jornadas pasadas y estima el retorno.
- `quiniela/almacen.py`: SQLite en `datos/quiniela.db` (saldo real del usuario: no borrar ni usar en pruebas).
- `quiniela/servidor.py`: API JSON en 127.0.0.1 y sincronización en segundo plano.
- `web/`: interfaz. Es la misma en local y en GitHub Pages.
- `quiniela/publicar.py`: crea el `datos.json` de la web a partir del ya publicado. No toca la base del usuario.
- `.github/workflows/publicar.yml`: publica la web y renueva las jornadas.
- `web/motor.js` y `web/local.js`: motor y «servidor» en JavaScript para GitHub Pages, donde no hay Python.
- `web/almacenes.js`: dónde se guardan los usuarios, en el navegador o en Supabase. `web/config.js` elige: con `url` vacía, en el navegador.
- `nube/usuarios.sql`: tabla y funciones de Supabase.
- `tests/jornadas_2026_27.json`: jornadas 1-31 reales; son la referencia de los tests. No se sube al repositorio.

## Versión web (GitHub Pages)

- Dirección: https://sergioperezgonzalez.github.io/quiniela-de-mentira/. La usan el usuario y su padre.
- Subir a `main` publica solo: la tarea copia `web/` a la rama `gh-pages` y renueva `datos.json`. También está programada 6 veces al día, aunque GitHub se salta algunas (en la práctica, 2 o 3). No editar `gh-pages` a mano.
- La fuente genera a menudo páginas sin datos (el 30-12-2026, 3 de 4; a cualquiera, no solo a GitHub) y su caché las guarda 10 minutos. Por eso la tarea hace hasta cinco intentos separados 16 minutos; repetir antes no sirve. Si no lo logra, publica con los datos que ya había; solo termina con error si pasan dos días sin renovarlos.
- Usuarios solo con nombre, sin contraseña, por decisión del usuario: es un experimento.
- Usuarios compartidos en Supabase, proyecto `quiniela-de-mentira` (plan gratuito, cuenta del usuario). Si cambia la dirección, actualizar `config.js` y la CSP de `index.html`. Para probar, usar nombres que empiecen por «ZZ» y borrarlos después.
- La clave de `config.js` es la pública («publishable»); la secreta no se guarda en ningún sitio. Con la pública solo se pueden usar las tres funciones del SQL. No abrir la tabla.
- `guardar_usuario` exige la versión leída: si dos dispositivos juegan a la vez, `cambiar()` relee y repite. No quitarlo: se perderían apuestas.
- El plan gratuito de Supabase pausa la base tras una semana casi sin uso; se reactiva desde su panel.
- No cambiar el formato guardado sin migrarlo en `leer()` de `almacenes.js`: se perderían saldos reales. Vale igual para `datos` en Supabase.
- Todo cambio en `reglas.py`, `boleto.py` o `estrategias.py` se replica en `motor.js`; `tests/test_paridad.py` falla si difieren (necesita Node).
- El repositorio es público: no subir `datos/`, saldos ni datos personales. Las jornadas solo van en `gh-pages`.
- Para probarla en local: `http://localhost:8015/?web`, que nunca usa los usuarios compartidos, con un `web/datos.json` creado con `python -m quiniela.publicar web/datos.json web/datos.json`.

## Reglas del juego

- **No hay cuotas.** El 55 % de la recaudación se reparte entre los acertantes: 15 → 7,5 %, 14 → 16 %, 13/12/11 → 7,5 % cada una, 10 → 9 %.
- 0,75 € por apuesta, mínimo 2. El bote se suma a la categoría de 15.
- `acertantes[14]` incluye a los de 15, que cobran las dos categorías.
- Los fondos sin acertantes o por debajo del mínimo (1 € en 11, 1,50 € en 10) se mueven según las normas 7.2 a 7.6. Está en `repartir`.
- 20 % de impuestos sobre lo que pase de 40.000 € por apuesta.
- Los boletos propios suman a la recaudación y al número de acertantes, así que diluyen el premio.
- Manda la combinación oficial, no el marcador: los partidos aplazados se sortean.
- Fuente: [normas de SELAE](https://www.hacienda.gob.es/DocLeyes/REPOSITORIO%20NORMATIVA/58018anexo.pdf), de 2017/18; los premios de 2026/27 las confirman.

## Datos

- Todo sale de `eduardolosilla.es/quiniela/ayudas/escrutinio/jornada_N`. Su robots.txt lo permite, pero sus condiciones reservan el contenido y piden permiso escrito para publicarlo. El usuario, avisado, decidió incluir los datos en la web: se cita la fuente, sin logos, y se retiran si lo piden.
- La web de SELAE bloquea el acceso automático. No intentar esquivarlo.
- Peticiones de una en una, con pausa y `User-Agent` honesto. Una jornada escrutada no se vuelve a pedir.
- La URL solo sirve la temporada en curso. Las jornadas pasadas se conservan en la base.
- `descuadre()` recalcula los premios con recaudación, bote y acertantes. Si no coinciden (±0,02 €), **no se paga nada**. No relajar ese control: ya detectó un bote mal leído.
- Si la web cambia, `interpretar` debe lanzar `FormatoInesperado`, nunca inventar un valor.

## Estrategias: lo que ya se comprobó

- La probabilidad «real» de la fuente infla los signos poco jugados (decía 19,6 %, salieron 14,2 %). Por eso el retorno esperado usa su mezcla al 50 % con lo apostado (`PESO_REAL`). Sin ella, las estrategias arriesgadas parecían rentables sin serlo.
- El modelo de acertantes supone apuestas independientes; en 31 jornadas, la mediana real/estimado está entre 0,8 y 1,1.
- Lo que juega la gente se publica días antes del cierre. Hasta entonces se estima (`GAMMA`) y la interfaz lo avisa.
- Una estrategia nunca puede ver el resultado ni los acertantes de la jornada (hay un test).
- `PESO_REAL` y `GAMMA` se ajustaron con 31 jornadas. Revisarlos al terminar la temporada.
- En pantalla, separar siempre lo ocurrido de lo estimado y no presentar ninguna estrategia como ganadora.

## Convenciones

- Código, interfaz y mensajes en español.
- Dinero con `Decimal`; céntimos enteros en la base. Nunca `float`, salvo en estimaciones.
- El saldo es la suma de `movimientos`; no se guarda aparte. Una apuesta jugada no se modifica.
- En `app.js`, el texto entra con `h()`, nunca con `innerHTML`.
- Todo cambio en reglas o lectura de datos debe seguir reproduciendo los 186 premios reales.
- Para probar a mano, usar una copia: `Almacen("otra/ruta.db")`.

## Fuera de alcance por ahora

Elige 8, reducidas y condicionadas, y dinero real. La API admite columnas sencillas, pero no tienen pantalla.
