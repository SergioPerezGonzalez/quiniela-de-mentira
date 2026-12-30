# Quiniela de mentira

Simulador personal de quiniela con dinero ficticio. Reparte los premios con las normas oficiales y sirve para probar estrategias. No se puede apostar ni ganar dinero real, y no tiene relación con Loterías y Apuestas del Estado.

## En tu ordenador

Necesita Python 3.12 o posterior, sin instalar nada más.

```
python app.py
```

Se abre en http://localhost:8015 y descarga las jornadas.

## En la web

https://sergioperezgonzalez.github.io/quiniela-de-mentira/

Cada persona crea un usuario solo con su nombre, sin contraseña, y empieza con 100 € ficticios. Se puede entrar desde cualquier dispositivo y ver las quinielas de los demás. Usuarios, saldos y apuestas se guardan en Supabase (`nube/usuarios.sql`); con `web/config.js` vacío, solo en el navegador.

Las jornadas se renuevan solas varias veces al día. Los datos proceden de [eduardolosilla.es](https://www.eduardolosilla.es) y pertenecen a sus titulares.

## Tests

```
python -m unittest discover -s tests -t .
```

Los que necesitan jornadas reales se saltan si no está el archivo. La comparación entre Python y JavaScript necesita Node.
