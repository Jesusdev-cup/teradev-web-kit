# Tera Dev Web Leads — script Node.js para cualquier IA

Herramienta local para una empresa de desarrollo web que busca clientes potenciales en Google Maps. Encuentra negocios, revisa señales públicas de su web, calcula una oportunidad comercial, prioriza los leads, sugiere el servicio adecuado y genera informes y borradores personalizados.

Funciona con **Claude Code gratis**, **Gemini CLI** o cualquier asistente con terminal. No llama a la API de Claude, Gemini, OpenAI ni ningún otro modelo.

## Instalación

Requiere Node.js 18+ y Chrome/Chromium.

```bash
cd teradev-web-kit
npm install
npx playwright install chromium
cp agency.config.example.json agency.config.json
# Edita agency.config.json con los datos de tu agencia
node teradev-web.mjs setup
```

## Flujo comercial recomendado

### 1. Buscar leads locales

```bash
node teradev-web.mjs search "clínicas dentales" "Madrid" --limit 30 --output data/dentistas.csv
```

Cada registro incluye negocio, teléfono, web, rating, reseñas, dirección y datos públicos de contacto cuando aparecen. Además captura detalles de la ficha de Google Business (`gbp_hours`, `gbp_desc`) que alimentan hallazgos de ficha incompleta.

### 2. Auditar la oportunidad web

```bash
node teradev-web.mjs audit data/dentistas.csv --output data/dentistas-audit.csv
node teradev-web.mjs audit data/dentistas.csv --output data/dentistas-audit.csv --start 40 --limit 20   # reanudar por lotes
```

La auditoría revisa HTTPS, título, responsive móvil, CTA/contacto, contenido, redes, tiempo de respuesta y señales básicas de analítica. Además detecta el **CMS** (`cms`: WordPress/Shopify/Wix…) — un lead WordPress es cliente ideal del pack de plugins — y **sistemas de reserva** (`has_booking`: Calendly, Booksy, etc.). Si el home no expone email, prueba `/contacto`, `/contact`, `/aviso-legal`, `/impressum` antes de rendirse. No realiza pruebas intrusivas. Con `--start`/`--limit` procesa solo un rango de filas — si usas el mismo archivo de entrada y salida, la corrida es reanudable.

### 3. Priorizar leads

```bash
node teradev-web.mjs qualify data/dentistas-audit.csv --output data/dentistas-priorizados.csv
```

El `lead_score` va de 0 a 100. Aumenta cuando el negocio no tiene web, tiene una web débil, posee buenas reseñas o tiene formas de contacto claras. Las prioridades son:

- **A**: contactar primero.
- **B**: revisar y contactar después.
- **C**: nutrir o descartar.

### 4. Crear un informe comercial

```bash
node teradev-web.mjs report data/dentistas-priorizados.csv --output reports/dentistas.md
```

El informe ordena los mejores prospectos y muestra el problema detectado, la oferta sugerida y los datos de contacto disponibles.

### 5. Preparar un mensaje individual

```bash
node teradev-web.mjs draft data/dentistas-priorizados.csv \
  --index 0 \
  --config agency.config.json \
  --preview-url https://demo.tuagencia.com/dentista
```

El mensaje usa la oportunidad real detectada: rediseño responsive, CTA/WhatsApp, SEO local, HTTPS, rendimiento o una landing desde cero.

### 6. Generar diseños con Google Stitch (opcional)

```bash
export STITCH_API_KEY="tu-clave"   # https://stitch.withgoogle.com → Settings → API key
node teradev-web.mjs preview data/dentistas-priorizados.csv --index 0 --output previews/
node teradev-web.mjs preview data/dentistas-priorizados.csv --limit 10 --start 0
node teradev-web.mjs preview data/dentistas-priorizados.csv --index 0 --device DESKTOP --template Archeon
```

Por cada lead genera un **proyecto Stitch propio** (titulado con el nombre del negocio) con dos pantallas: escritorio (`index.html` + `screenshot.png`) y móvil (`mobile.html` + `screenshot-mobile.png`), guardadas en `previews/<nombre>/` junto a `correo.md` (correo listo para enviar) y `seo-web.md` (propuesta SEO con title/meta/H1). `--device` limita a una sola versión; `--project <id>` fuerza un proyecto fijo. Los fallos de red reintentan con conexión nueva y no abortan la corrida; retoma con `--start N`. **No duplica**: si el negocio ya tiene mockup local o su proyecto Stitch ya tiene pantallas, lo salta — `--force` regenera.

Los diseños son limpios y modernos, con estructura de plantilla WordPress por bloques (header, hero, servicios, testimonios, CTA, formulario, footer), animaciones (scroll-reveal, micro-interacciones hover), responsive mobile-first y estilo coherente con los presets de solacewp.com/Karibase. El preset se elige según la categoría del negocio (clínica → Clinic, restaurante → CommerceCraft, tienda → RetailRidge, consultoría → Aureon, construcción → Archeon…) o se fuerza con `--template`.

**Estilo cinematográfico**: para constructoras e inmobiliarias el prompt cambia automáticamente a un diseño *scroll-driven* por capítulos (wordmark con letra-objeto colgada de una grúa, banda horizontal, time-lapse con contador de días, selector interactivo). Se fuerza en cualquier lead con `--cinematic`.

#### Web showcase 3D (constructoras, sin Stitch)

```bash
node teradev-web.mjs showcase data/constructoras-priorizados.csv --index 0 --output previews/
```

Genera en `previews/<nombre>/` una web completa scroll-driven tipo "site of the day": grúa torre con gancho que sigue el scroll, letra del logo convertida en viga colgante, pantalla partida con camión 3D, portal al interior del contenedor, time-lapse de torre de 15 plantas con contador de días y selector de plantas interactivo — Three.js vendored, sin build ni CDN. Usa `../nivel-website` como plantilla (`--template <dir>` para otra) y parametriza marca, ciudad, teléfono y email desde el CSV. Solo aplica a constructoras/inmobiliarias (`isConstruction`); `--force` lo extiende a cualquier lead. Soporta `--index`, `--start`, `--limit` y actualiza `preview_file` en el CSV.

### 7. Borradores en Gmail listos para enviar (opcional)

```bash
node teradev-web.mjs gmail-drafts data/priorizados.csv --limit 10            # crea borradores reales en Gmail
node teradev-web.mjs gmail-drafts data/priorizados.csv --index 0 --dry-run   # prueba: escribe .eml en drafts/
```

Crea en **Gmail → Borradores** un correo por lead con el pitch, la captura del diseño inline y adjuntos (`index.html`, `mobile.html`, `screenshot.png`, `screenshot-mobile.png`, `favicon.png`, `seo-web.md`). Solo falta abrir el borrador, completar el destinatario si falta y pulsar Enviar.

Requiere `GMAIL_USER` y `GMAIL_APP_PASSWORD` como variables de entorno o en `.env` (contraseña de aplicación de 16 caracteres generada en https://myaccount.google.com/apppasswords — necesita la verificación en 2 pasos activada). No es la contraseña normal de la cuenta.

### 8. Contacto por WhatsApp (opcional)

```bash
node teradev-web.mjs whatsapp data/priorizados.csv --output data/whatsapp.csv --cc 34
```

Genera un CSV con un enlace `wa.me` por lead (con mensaje corto ya escrito, adaptado al problema detectado y a su reputación en Google). **El envío es manual**: abres el link, revisas y envías tú. `--cc 34` añade prefijo de país a móviles locales; leads sin teléfono se saltan.

### 9. Secuencia de seguimiento

```bash
node teradev-web.mjs draft data/priorizados.csv --index 0 --step 2    # toque día 4
node teradev-web.mjs draft data/priorizados.csv --index 0 --step 3    # cierre día 10
node teradev-web.mjs whatsapp data/priorizados.csv --step 2 --cc 34   # lo mismo en wa.me
```

`--step 2` y `--step 3` generan los mensajes de follow-up (día 4: "¿pudiste revisarlo?"; día 10: cierre suave). La mayoría de respuestas llegan en el segundo contacto.

### 10. Captura de su web actual

```bash
node teradev-web.mjs screenshot data/priorizados.csv --index 0 --output previews/
```

Screenshot con Playwright de la web actual del lead → `previews/<nombre>/actual.png`. La comparación antes/después junto al mockup Stitch es una pieza de venta muy fuerte.

### 11. Mini-auditoría branded para el cliente

```bash
node teradev-web.mjs audit-report data/priorizados.csv --index 0 --output reports/
```

Genera `reports/<nombre>-auditoria.html`: informe visual para el cliente ("Tu web: X/10 — esto te está costando clientes") con sus hallazgos reales y el branding de la agencia. Adjunto con mucho más valor percibido que un email de texto.

### 12. Favicon branded (sin Stitch)

```bash
node teradev-web.mjs favicon data/priorizados.csv --limit 10 --output previews/
```

Genera `previews/<nombre>/favicon.png`: icono 512×512 con el monograma del negocio sobre el color de su categoría — el favicon de la web nueva. Se adjunta solo en `gmail-drafts`.

### 13. Propuesta de SEO web

```bash
node teradev-web.mjs seo-plan data/priorizados.csv --limit 10
```

Genera `previews/<nombre>/seo-web.md`: `<title>`, meta description y H1 propuestos con las keywords locales del negocio, más un checklist técnico construido desde los hallazgos reales de `audit` (HTTPS, viewport, CTA, contenido, reservas, ficha de Google). También se crea junto al mockup en `preview` y se adjunta en `gmail-drafts`.

### 14. Publicar previews en URL real

```bash
node teradev-web.mjs publish data/priorizados.csv --domain https://previews.tuagencia.com --deploy
```

Genera un índice `previews/index.html`, escribe `preview_url` en el CSV y (con `--deploy`) lo sube con la CLI de Hostinger. El pitch pasa de "adjunto HTML" a *"ya te hicimos la web, mírala"*. `preview_domain` también va en `agency.config.json`.

### 15. Pipeline y dashboard

```bash
node teradev-web.mjs track --add data/priorizados.csv                        # crea data/pipeline.csv
node teradev-web.mjs track --mark 0 --status contactado --note "interesado"  # marca estado
node teradev-web.mjs track                                                   # follow-ups pendientes hoy
node teradev-web.mjs dashboard data/priorizados.csv                          # panel HTML → reports/dashboard.html
```

`track` mantiene un CRM mínimo (`data/pipeline.csv`: estado `nuevo/contactado/respondio/propuesta/ganado/perdido`, último toque, próximo follow-up calculado automático) y lista los follow-ups que tocan hoy. `dashboard` renderiza cualquier CSV como panel HTML local con filtros por prioridad, score y texto libre.

## Pipeline MinuFlow — clientes restaurantes para el SaaS

El kit vende **dos ofertas**: desarrollo web (pipeline de arriba) y **MinuFlow** (menú QR + pedidos para restaurantes, https://minuflow.web.app). El pipeline MinuFlow busca restaurantes, audita su encaje para el SaaS y genera demos de menú + mensajes con el pitch correcto.

```bash
node teradev-web.mjs menuflow-pipeline "restaurantes" "Barquisimeto" --limit 30 --demos 10
```

Todo en uno: `search` → `menuflow-audit` → informe `reports/menuflow-informe.md` → demos de menú en `previews/<nombre>/menu.html`. O por pasos:

```bash
node teradev-web.mjs search "restaurantes" "Barquisimeto" --limit 30 --output data/restos.csv
node teradev-web.mjs menuflow-audit data/restos.csv --output data/menuflow.csv
node teradev-web.mjs menuflow-report data/menuflow.csv --output reports/menuflow.md
node teradev-web.mjs menuflow-demo data/menuflow.csv --limit 10
node teradev-web.mjs menuflow-draft data/menuflow.csv --index 0
node teradev-web.mjs menuflow-whatsapp data/menuflow.csv --output data/wa-menuflow.csv --cc 58
```

`menuflow-audit` detecta señales gastronómicas en la web del lead: **menú solo en PDF** (upgrade a menú vivo), **menú sin pedidos en línea**, **apps de delivery con comisión** (PedidosYa, Rappi, Uber Eats, DiDi Food, Yummy…), **pedidos por WhatsApp manual**, **QR existente** y **pedidos propios**. Calcula `lead_score` como *fit MinuFlow* (0–100: sin web +30, sin menú +15, comisiones +12, reputación y contacto como siempre; ya con QR −10, ya con pedidos propios −15, no gastronómico ≤30) y rellena `opportunity`/`recommended_offer`/`priority` — así que `report`, `dashboard`, `track` y `gmail-drafts` funcionan igual.

`menuflow-demo` crea `previews/<nombre>/menu.html`: una demo estática del menú digital del restaurante (formato móvil, platos según el tipo de cocina — arepera, pizzería, sushi, café, marisquería… — precios en $ con equivalente en Bs a `menuflow_bcv_ref`, QR decorativo por mesa y CTA a `${menuflow_url}/demo`). Es la pieza de venta: *"así se vería su menú"*.

`menuflow-draft`/`menuflow-whatsapp` generan el pitch del SaaS (menú QR por mesa, pedidos sin comisiones, $/Bs a tasa BCV, Pago Móvil/Zelle/Cashea, desde `$menuflow_price_from`/mes, menú real de ejemplo en `/r/demo`, alta gratis en `/demo`). `--step 2|3` para follow-ups igual que en la oferta web.

Config en `agency.config.json`: `menuflow_url` (default `https://minuflow.web.app`), `menuflow_price_from` (default `8`), `menuflow_bcv_ref` (tasa referencia para los precios Bs de la demo, default `400`).

## Extracción profunda de contactos

```bash
node teradev-web.mjs contacts data/priorizados.csv --output data/contactos.csv [--start N --limit N]
```

Para cada lead con web extrae: emails (home + `/contacto`, `/contact`, `/contact-us`, `/aviso-legal`, `/impressum`, `/politica-de-privacidad`, `/privacy-policy`), teléfonos desde enlaces `tel:`, número de **WhatsApp** desde enlaces `wa.me`/`api.whatsapp` (columna `whatsapp`) y redes extra (`tiktok`, `twitter`). Sirve para ambas ofertas; `whatsapp` y `menuflow-whatsapp` prefieren `row.whatsapp` sobre `row.phone` si existe. Reanudable con `--start`/`--limit`.

## Seguridad

### Credenciales y secretos
1. Secretos solo por **variables de entorno o `.env`** (`STITCH_API_KEY`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`) — `.env` se carga solo, sin dependencias.
2. `agency.config.json` ya no guarda secretos; si pones una clave ahí, el script **avisa en consola** y sugiere moverla.
3. `.gitignore` cubre `agency.config.json`, `.env`, `node_modules/` y todas las salidas con datos personales (`data/`, `drafts/`, `previews/`, `reports/`, `*.eml`).
4. Ningún log imprime credenciales (`ImapFlow` con `logger:false`).
5. La contraseña de Gmail es una **contraseña de aplicación**, no la de la cuenta.

### Red / anti-SSRF (toda URL scrapeada es no confiable)
6. Solo protocolos `http`/`https`; se rechazan `file:`, `gopher:`, etc.
7. Rechazo de URLs con `usuario:contraseña@` incrustados.
8. Solo puertos 80, 443, 8080, 8443.
9. Bloqueo de hostnames privados: `localhost`, `*.local`, `*.internal`, `*.lan`, `*.home`, `*.corp`, `*.intranet`, `host.docker.internal`.
10. Resolución DNS previa y bloqueo de IPs: loopback `127/8`, `10/8`, `172.16/12`, `192.168/16`, link-local `169.254/16` (metadata de cloud), CGNAT `100.64/10`, benchmark `198.18/15`, `0.0.0.0/8`, multicast/reservado `≥224`, IPv6 `::1`, `fc00::/7`, `fe80::/10` e IPv4-mapeado.
11. La **URL final tras redirects se revalida** (un open-redirect no puede llevar a un host interno).
12. Máximo 5 redirects por petición.
13. Límite de **2 MB** en respuestas HTML y **8 MB** en binarios (lectura por stream, corta al exceder).
14. Timeout de 15 s por request.
15. Solo se procesan `content-type` HTML/texto/JSON/XML.
16. TLS verificado siempre; IMAP exige **TLS ≥ 1.2**.

### Datos de entrada
17. `--limit` acotado 1–120; `--index`/`--start` enteros con bounds-check.
18. Emails scrapeados validados (regex, ≤120 chars, sin CRLF).
19. Sanitización CRLF en `subject`, `from` y `to` (anti header-injection).
20. **Escape HTML** en el cuerpo del correo — los datos del lead nunca se interpolan en crudo.
21. Slugs de carpeta sanitizados (`slugify`) — path traversal imposible.
22. Guard **anti formula-injection** al escribir CSV (campos que empiezan por `=`, `+`, `-`, `@` se prefijan con `'`).
23. Celdas CSV leídas con tope de 2000 caracteres.
24. Campos del lead sanitizados antes de entrar al prompt de Stitch (sin caracteres de control/template, tope 140).
25. `--preview-url` solo se incluye si es `http(s)`.

### Scraping y operación
26. Navegador Playwright dedicado (perfil aislado) con `--disable-extensions`.
27. Sin bypass de CAPTCHA ni datos detrás de login — por diseño.
28. User-Agent honesto e identificable.
29. Jitter aleatorio entre peticiones a sitios externos.
30. Sin `eval`/`Function` sobre contenido scrapeado — solo parseo con cheerio.
31. Borradores en Gmail, no envíos: el envío siempre es humano.

### Datos personales (RGPD/LOPD)
32. Los CSV contienen datos de contacto de negocios — en España/UE aplica RGPD también a datos B2B: úsalos solo para contacto comercial legítimo, guárdalos localmente (ya están en `.gitignore`) y respeta bajas/oposición.

## Reglas comerciales

Usa búsquedas pequeñas y concretas. Revisa manualmente cada lead antes de contactar. No envíes mensajes masivos, no automatices WhatsApp/email, no evadas CAPTCHA ni recopiles datos detrás de login. El script genera datos locales, rankings e ideas de contacto; la decisión y el envío son humanos.

Consulta `AI-INTEGRATION.md` para prompts listos para Claude Code y Gemini CLI.

## Licencia

AGPL-3.0-or-later.
