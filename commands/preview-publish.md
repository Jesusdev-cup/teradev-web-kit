# /preview-publish

Captura de la web actual, informe branded para el cliente y publicación de previews.

## Captura de su web actual

```bash
node teradev-web.mjs screenshot data/priorizados.csv --index 0 --output previews/
```

Screenshot de la web del lead → `previews/<nombre>/actual.png`. Se compara con el mockup Stitch (antes/después) en el pitch.

## Mini-auditoría para el cliente

```bash
node teradev-web.mjs audit-report data/priorizados.csv --index 0 --output reports/
```

Genera `reports/<nombre>.html`: informe visual ("Tu web: X/10") con sus hallazgos reales humanizados y el branding de la agencia. Soporta `--index`, `--start`, `--limit`.

## Web showcase 3D para constructoras

```bash
node teradev-web.mjs showcase data/priorizados.csv --index 0 --output previews/
```

Genera una web scroll-driven con Three.js (grúa + letra-objeto del logo, camión 3D, time-lapse de torre, selector de plantas) en `previews/<nombre>/`, parametrizada con los datos del lead. Usa `../nivel-website` como plantilla. Solo constructoras/inmobiliarias — `--force` para el resto.

## Publicar previews en URL real

```bash
node teradev-web.mjs publish data/priorizados.csv --domain https://previews.tuagencia.com --deploy
```

Crea `previews/index.html` con todos los previews, escribe `preview_url` en el CSV y con `--deploy` lo sube con la CLI de Hostinger (`hostinger up previews --domain … --yes`). El dominio también puede ir como `preview_domain` en `agency.config.json`. Requiere haber generado los previews con `preview` antes.
