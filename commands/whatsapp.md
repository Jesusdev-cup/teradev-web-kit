# /whatsapp

Genera un CSV con enlaces `wa.me` y un mensaje corto adaptado al problema detectado — el envío es manual (abres el link, revisas y envías).

```bash
node teradev-web.mjs whatsapp data/priorizados.csv --output data/whatsapp.csv --cc 34
```

`--cc 34` añade el prefijo de país a números locales de 9 dígitos. Leads sin teléfono se saltan. Soporta `--index`, `--start`, `--limit`.

No automatizar envíos de WhatsApp ni usarlo para spam masivo.
