# /seo-plan

Genera la propuesta de SEO web por lead.

```bash
node teradev-web.mjs seo-plan data/priorizados.csv --limit 10 --output previews/
```

Produce `previews/<nombre>/seo-web.md`: etiqueta `<title>`, meta description y H1 propuestos con las keywords locales del negocio (nicho + ciudad), más un checklist técnico construido desde los hallazgos reales de `audit` (HTTPS, meta viewport, CTA, contenido escaso, rendimiento, reserva online, ficha de Google incompleta).

También se crea automáticamente junto al mockup en `preview` y se adjunta en `gmail-drafts`. Soporta `--index`, `--start`, `--limit`.

Usar como adelanto gratis: "esto es lo que cambiaríamos en el SEO de su web".
