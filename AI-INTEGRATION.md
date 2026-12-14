# Integración con asistentes de IA

El núcleo es un script Node.js local. Claude Code gratis, Gemini CLI u otra IA pueden ejecutarlo desde la terminal y luego leer los CSV o informes. No se usa ninguna API de modelos.

## Prompt para Claude Code o Gemini CLI

```text
Actúa como asistente comercial de una agencia de desarrollo web. Trabaja solo con datos públicos y búsquedas pequeñas. Ejecuta:

node teradev-web.mjs search "clínicas dentales" "Madrid" --limit 30 --output data/leads.csv
node teradev-web.mjs audit data/leads.csv --output data/audit.csv
node teradev-web.mjs qualify data/audit.csv --output data/priorizados.csv
node teradev-web.mjs report data/priorizados.csv --output reports/informe.md

Después resume los 10 leads con prioridad A. Para cada uno indica: problema detectado, servicio que podemos ofrecer, dato de contacto disponible y una idea de personalización. No envíes ningún mensaje.
```

## Preparar una propuesta individual

```text
Lee data/priorizados.csv. Usa el lead con índice 0 y crea una propuesta breve para una agencia web: problema, impacto comercial probable, solución recomendada, alcance de una landing o rediseño y preguntas que debo validar con el cliente. No inventes datos.
```

## Generar borrador

```text
Ejecuta:
node teradev-web.mjs draft data/priorizados.csv --index 0 --config agency.config.json --preview-url https://demo.tuagencia.com/cliente
Revisa el texto para que suene humano, específico y sin presión. No lo envíes.
```

## Leads para MinuFlow (restaurantes)

```text
Actúa como asistente comercial. Ejecuta:

node teradev-web.mjs search "restaurantes" "Barquisimeto" --limit 30 --output data/restos.csv
node teradev-web.mjs menuflow-audit data/restos.csv --output data/menuflow.csv
node teradev-web.mjs menuflow-report data/menuflow.csv --output reports/menuflow.md
node teradev-web.mjs menuflow-demo data/menuflow.csv --limit 10

Resume los 10 restaurantes con mejor fit (prioridad A). Para cada uno: señal detectada (menú PDF, comisiones de apps, WhatsApp manual…), oferta MinuFlow sugerida y contacto disponible. Genera drafts con:
node teradev-web.mjs menuflow-draft data/menuflow.csv --index N
No envíes ningún mensaje.
```

Para extraer más datos de contacto (WhatsApp, emails en páginas legales, TikTok, X) sobre cualquier CSV con columna `website`:

```text
node teradev-web.mjs contacts data/priorizados.csv --output data/contactos.csv
```

## Límites

No automatizar CAPTCHAs, logins, pruebas intrusivas, scraping masivo ni envíos. El objetivo es ayudar a investigar y preparar conversaciones comerciales relevantes, no hacer spam.

## Skills de diseño instaladas (creación de páginas y previews)

El kit incluye skills de agente para que cualquier IA que trabaje aquí genere webs con criterio de diseño real, no el look genérico "hecho con IA". Están copiadas en `.claude/skills/`, `.windsurf/skills/`, `.devin/skills/` y `.agents/skills/` (estándar universal) — las lee Claude Code, Windsurf, Devin, Codex y compatibles.

### Diseño y auditoría visual

- **design-taste-frontend** (Leonxlnx/taste-skill) — dirección de arte, referencias de diseño reales e imágenes; verifica el resultado en navegador (necesita Node 22+ y Chrome/Edge; ffmpeg opcional).
- **impeccable** (pbakaus) — ojo de diseñador: `critique` y `audit` contra 62 reglas deterministas (contraste, fuentes sobreusadas, gradientes IA, spacing). Tras instalar, ejecutar `/impeccable init` dentro del agente para crear el contexto de diseño. Hooks activos en `.claude/settings.local.json` y agentes de revisión en `.claude/agents/`.
- **ui-ux-pro-max** (nextlevelbuilder) — inteligencia de diseño consultable: estilos, paletas por sector, font pairings, guías UX, presets GSAP y stacks. Trae además `brand`, `design`, `design-system`, `ui-styling`, `banner-design` y `slides`. Uso: `python scripts/search.py "<query>" --domain <domain>` dentro de la carpeta del skill.

### Motion y scroll

- **scroll-craft** (nateherkai) — landings premium scroll-driven: gramáticas de página, héroe dimensional, un gesto de firma por sitio, verificación desktop/móvil/reduced-motion. Encaja con el comando `showcase`/`--cinematic` del kit.
- **emilkowalski/skills** (18 instaladas) — animación con criterio: `animate`, `choreograph`, `gestures`, `review-animations`, `improve-animations`, `remove-animations`, `find-animation-opportunities`, `animation-performance`, `fix-layout-shift`, `mobile-native`, `apple-design`, `emil-design-eng`, `prototype`, `break-ui`, `learn-taste`, `pick-ui-library`, `animation-vocabulary`, `ask-emil`.

### Flujo sugerido al crear una web para un lead

1. `preview`/`showcase` genera la base (Stitch o plantilla 3D) como hoy.
2. Si una IA retoca o crea la página a mano, `ui-ux-pro-max` fija el sistema de diseño por sector y `design-taste-frontend` da dirección de arte y referencias.
3. `scroll-craft` + skills de Emil para el motion; `impeccable critique/audit` cierra el pulido.
4. Playwright (ya es dependencia) para capturas desktop/móvil de verificación.

Recursos externos de apoyo: 21st.dev (componentes UI con prompt copiable) y Motion (`npm install motion`) solo si el entregable es React — no añadir como dependencia del kit, que genera HTML estático.

### Restaurar en otra máquina

```bash
npx skills install          # restaura desde skills-lock.json
npx impeccable install --project -y
npx ui-ux-pro-max-cli init --ai universal
```
