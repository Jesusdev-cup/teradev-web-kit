# /favicon

Genera el favicon branded por lead como PNG real (sin gastar Stitch).

```bash
node teradev-web.mjs favicon data/priorizados.csv --limit 10 --output previews/
```

Produce `previews/<nombre>/favicon.png`: icono 512×512 con el monograma del negocio sobre el color de su categoría (mismo `TEMPLATE_MAP`/`ACCENT` que `preview`). Se adjunta solo en `gmail-drafts`. Soporta `--index`, `--start`, `--limit`.

Usar como pieza de venta: completa la "web nueva" junto al mockup de `preview` — toda web profesional lleva su icono.
