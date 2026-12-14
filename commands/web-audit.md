# /web-audit

Audita señales públicas relevantes para vender desarrollo web:

```bash
node teradev-web.mjs audit data/leads.csv --output data/audit.csv
```

Revisa HTTPS, responsive móvil, título, CTA/contacto, contenido, redes, respuesta y analítica básica. Después usa `/lead-prioritization` o ejecuta:

```bash
node teradev-web.mjs qualify data/audit.csv --output data/priorizados.csv
```
