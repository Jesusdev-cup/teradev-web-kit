# /lead-prioritization

Ordena leads por potencial comercial para una agencia de desarrollo web y crea un informe.

```bash
node teradev-web.mjs qualify data/audit.csv --output data/priorizados.csv
node teradev-web.mjs report data/priorizados.csv --output reports/informe.md
```

Presenta primero los leads A, explica el problema detectado y recomienda una oferta concreta. No inventes presupuesto, autoridad de contacto ni necesidades que no estén respaldadas por los datos.
