# /followup-track

Secuencia de seguimiento y pipeline comercial mínimo.

## Follow-ups (`--step`)

```bash
node teradev-web.mjs draft data/priorizados.csv --index 0 --step 2    # toque día 4
node teradev-web.mjs draft data/priorizados.csv --index 0 --step 3    # cierre día 10
node teradev-web.mjs whatsapp data/priorizados.csv --step 2 --cc 34   # en wa.me
```

## Pipeline (`track`)

```bash
node teradev-web.mjs track --add data/priorizados.csv                        # crea data/pipeline.csv
node teradev-web.mjs track --mark 0 --status contactado --note "interesado"  # marca estado
node teradev-web.mjs track                                                   # follow-ups pendientes hoy
```

Estados: `nuevo`, `contactado`, `respondio`, `propuesta`, `ganado`, `perdido`. Al marcar se calcula el próximo follow-up (contactado +4d, respondio +2d, propuesta +7d). Dedupe por nombre+teléfono.

## Dashboard

```bash
node teradev-web.mjs dashboard data/priorizados.csv   # → reports/dashboard.html
```

Panel HTML local con filtros por prioridad, score mínimo y texto libre.
