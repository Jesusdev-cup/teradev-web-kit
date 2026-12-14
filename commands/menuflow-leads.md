# /menuflow-leads

Pipeline completo para conseguir restaurantes clientes de **MinuFlow** (menú QR + pedidos sin comisiones, https://minuflow.web.app):

```bash
node teradev-web.mjs menuflow-pipeline "restaurantes" "Barquisimeto" --limit 30 --demos 10
```

Equivale a, por pasos:

```bash
node teradev-web.mjs search "restaurantes" "Barquisimeto" --limit 30 --output data/restos.csv
node teradev-web.mjs menuflow-audit data/restos.csv --output data/menuflow.csv
node teradev-web.mjs menuflow-report data/menuflow.csv --output reports/menuflow.md
node teradev-web.mjs menuflow-demo data/menuflow.csv --limit 10
```

`menuflow-audit` puntúa el fit (0–100) según señales: sin web ni menú, menú solo en PDF, apps de delivery con comisión, pedidos por WhatsApp manual, QR o pedidos propios existentes (restan). Reanudable con `--start`/`--limit`.

`menuflow-demo` escribe `previews/<nombre>/menu.html` — demo del menú digital del lead (platos según su cocina, precios $/Bs, QR decorativo, CTA a `/demo`).

Contacto (envío siempre manual):

```bash
node teradev-web.mjs menuflow-draft data/menuflow.csv --index 0 [--step 2|3]
node teradev-web.mjs menuflow-whatsapp data/menuflow.csv --output data/wa-menuflow.csv --cc 58
node teradev-web.mjs contacts data/menuflow.csv --output data/contactos.csv   # más emails, WhatsApp, TikTok, X
```

Config: `menuflow_url`, `menuflow_price_from`, `menuflow_bcv_ref` en `agency.config.json`.
