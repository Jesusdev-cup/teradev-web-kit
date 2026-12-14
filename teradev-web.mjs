#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { chromium } from '@playwright/test';
import { load } from 'cheerio';
import { fetch, Agent } from 'undici';
import dns from 'node:dns/promises';
import { fileURLToPath } from 'node:url';

const BASE_FIELDS = [
  'name','phone','email','website','category','address','rating','reviews',
  'instagram','facebook','linkedin','source_url','notes','cms','has_booking','gbp_hours','gbp_desc','preview_url',
  'web_score','lead_score','priority','opportunity','audit_findings','recommended_offer',
  'audited_at','response_ms'
];
const UA = 'TeraDevWebKit/0.3 (+responsible-research; contact-owner-before-outreach)';
const clean = (s='') => String(s).replace(/\s+/g, ' ').trim();
const arg = (name, fallback='') => { const i=process.argv.indexOf(name); const v=i>=0?process.argv[i+1]:undefined; return v!==undefined&&!v.startsWith('--')?v:fallback; };
const positionals = () => { const skip=new Set(); process.argv.forEach((a,i)=>{if(a.startsWith('--'))skip.add(i+1);}); return process.argv.slice(3).filter((a,i)=>!a.startsWith('--')&&!skip.has(i+3)); };
const emailOf = text => (String(text).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,10}\b/i) || [''])[0].toLowerCase();
const emailFrom = $ => { const m=$('a[href^="mailto:"]').first().attr('href'); return m?m.replace(/^mailto:/i,'').split('?')[0].trim():''; };
const fetchOpts = () => ({ headers:{'user-agent':UA}, redirect:'follow', signal:AbortSignal.timeout(15000) });
const num = value => Number(String(value ?? '').replace(',', '.').replace(/[^0-9.]/g, '')) || 0;
const dateStamp = () => new Date().toISOString().slice(0,10);
const yes = v => v==='yes'||v===true||v==='1'||v==='true';

// ---- Security helpers --------------------------------------------------------
const MAX_HTML_BYTES=2*1024*1024, MAX_BIN_BYTES=8*1024*1024, MAX_CELL=2000;
const dispatcher=new Agent({maxRedirections:5});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const jitter=()=>sleep(200+Math.random()*400);
async function loadEnv(){try{const t=await fs.readFile(path.resolve('.env'),'utf8');for(const line of t.split('\n')){const m=line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);if(m&&!process.env[m[1]])process.env[m[1]]=m[2].replace(/^["']|["']$/g,'').trim();}}catch{}}
function isPrivateIp(ip){ip=String(ip);
  if(/^\d+\.\d+\.\d+\.\d+$/.test(ip)){const [a,b]=ip.split('.').map(Number);
    return a===0||a===10||a===127||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===198&&(b===18||b===19))||a>=224;}
  const v6=ip.toLowerCase().replace(/^\[|\]$/g,'');
  return v6==='::1'||v6==='::'||v6.startsWith('fe80')||v6.startsWith('fc')||v6.startsWith('fd')||/^::ffff:0*:/.test(v6)||/^::ffff:(0\.|10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(v6.replace(/^::ffff:/,''));}
const PRIVATE_HOST=/^(localhost|.*\.(localhost|local|internal|lan|home|corp|intranet)|host\.docker\.internal)$/i;
async function assertPublicUrl(raw){
  let u;try{u=new URL(raw);}catch{throw new Error('URL inválida');}
  if(!/^https?:$/.test(u.protocol))throw new Error(`protocolo no permitido: ${u.protocol}`);
  if(u.username||u.password)throw new Error('URL con credenciales incrustadas');
  const port=Number(u.port)||(u.protocol==='https:'?443:80);
  if(![80,443,8080,8443].includes(port))throw new Error(`puerto no permitido: ${port}`);
  const host=u.hostname.toLowerCase().replace(/^\[|\]$/g,'');
  if(PRIVATE_HOST.test(host)||isPrivateIp(host))throw new Error(`host privado/reservado: ${host}`);
  try{const {address}=await dns.lookup(host);if(isPrivateIp(address))throw new Error(`DNS resuelve a IP privada: ${host}`);}catch(e){if(/privada/i.test(e.message))throw e;}
  return u;
}
async function fetchSafe(url,opts={}){
  await assertPublicUrl(url);
  const base=fetchOpts();
  const r=await fetch(url,{...base,...opts,headers:{...base.headers,...(opts.headers||{})},dispatcher});
  if(r.url&&r.url!==url)await assertPublicUrl(r.url).catch(()=>{throw new Error('redirect hacia host no permitido');});
  const len=Number(r.headers.get('content-length')||0);
  if(len>MAX_BIN_BYTES)throw new Error('respuesta demasiado grande');
  return r;
}
function assertHtml(r){const ct=(r.headers.get('content-type')||'').toLowerCase();if(ct&&!/text\/html|application\/xhtml|text\/plain|application\/(json|xml)/.test(ct))throw new Error(`content-type no procesable: ${ct.slice(0,40)}`);}
async function readLimited(body,limit){if(!body)return Buffer.alloc(0);const chunks=[];let n=0;const push=c=>{n+=c.byteLength??c.length;if(n>limit)throw new Error('respuesta demasiado grande');chunks.push(Buffer.from(c));};
  if(body[Symbol.asyncIterator]){for await(const c of body)push(c);}else{const rd=body.getReader();for(;;){const {done,value}=await rd.read();if(done)break;push(value);}}
  return Buffer.concat(chunks);}
const readTextLimited=(r,limit=MAX_HTML_BYTES)=>readLimited(r.body,limit).then(b=>b.toString('utf8'));
const readBinLimited=(r,limit=MAX_BIN_BYTES)=>readLimited(r.body,limit);
const escapeHtml=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const headerSafe=s=>String(s||'').replace(/[\r\n\t]+/g,' ').trim().slice(0,150);
const validEmail=s=>{const e=headerSafe(s);return/^[\w.%+-]+@[\w-]+(\.[\w-]+)+$/.test(e)?e:'';};
const promptSafe=(s,n=140)=>clean(s).replace(/[{}$`\\]/g,'').slice(0,n);
const secret=(config,key,env)=>{const v=process.env[env]||config[key]||'';if(v&&config[key]&&!process.env[env])console.log(`Aviso: "${key}" está en agency.config.json — más seguro usar la variable de entorno ${env} o el archivo .env`);return v;};

function csvEscape(value='') { let text=String(value??''); if(/^[=+\-@\t]/.test(text)&&/[a-zA-Z(|]/.test(text))text="'"+text; return /[",\n]/.test(text) ? `"${text.replaceAll('"','""')}"` : text; }
function toCsv(rows) { const keys=[...new Set([...BASE_FIELDS,...rows.flatMap(r=>Object.keys(r))])]; return [keys.join(','),...rows.map(r=>keys.map(k=>csvEscape(r[k]??'')).join(','))].join('\n')+'\n'; }
function parseCsv(text) {
  const rows=[]; let row=[], cell='', quoted=false;
  for(let i=0;i<text.length;i++){ const c=text[i];
    if(c==='"' && quoted && text[i+1]==='"'){cell+='"';i++;}
    else if(c==='"'){quoted=!quoted;}
    else if(c===',' && !quoted){row.push(cell);cell='';}
    else if((c==='\n'||c==='\r') && !quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(Boolean))rows.push(row);row=[];cell='';}
    else cell+=c;
  }
  if(cell||row.length){row.push(cell);if(row.some(Boolean))rows.push(row);}
  if(!rows.length)return [];
  const headers=rows[0]; return rows.slice(1).map(values=>Object.fromEntries(headers.map((h,i)=>[h,String(values[i]??'').slice(0,MAX_CELL)])));
}
async function readCsv(file){return parseCsv(await fs.readFile(file,'utf8'));}
async function writeCsv(file,rows){await fs.mkdir(path.dirname(path.resolve(file)),{recursive:true});await fs.writeFile(file,toCsv(rows),'utf8');}
async function readJson(file){try{return JSON.parse(await fs.readFile(file,'utf8'));}catch{return {};}}
async function mapLimit(items,n,fn){const out=new Array(items.length);let i=0;await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{while(i<items.length){const k=i++;out[k]=await fn(items[k],k);}}));return out;}

function linksFrom($, key){ return $(`a[href*="${key}"]`).first().attr('href') || ''; }
function opportunityText(row){
  if(!row.website) return 'Sin web pública: oportunidad de crear una presencia digital desde cero';
  const findings=(row.audit_findings||'').split('; ').filter(Boolean);
  if(!findings.length) return 'Web funcional: buscar una mejora concreta antes de contactar';
  return findings.slice(0,3).join('; ');
}
function recommendedOffer(row){
  if(!row.website) return 'Sitio estático Astro + SEO local + formulario de contacto';
  const f=(row.audit_findings||'').toLowerCase();
  if(f.includes('sin meta viewport')) return 'Rediseño mobile-first con design system propio (Karibase)';
  if(f.includes('sin cta') || f.includes('sin botón')) return 'Optimización de conversión: CTA, WhatsApp o reservas';
  if(f.includes('no usa https')) return 'Migración segura a HTTPS + mantenimiento';
  if(row.cms==='wordpress'&&!/sin meta viewport|sin cta|web no accesible|contenido escaso|lenta/.test(f)) return 'Pack de plugins WordPress propios (seguridad + SEO + rendimiento + backup)';
  if(f.includes('sin sistema de reserva')) return 'Sistema de reservas/citas online + rediseño web';
  if(f.includes('contenido escaso') || f.includes('sin título')) return 'Rediseño de contenidos + SEO local';
  if(f.includes('lenta') || num(row.response_ms)>2500) return 'Migración a estático (Astro) u optimización de rendimiento y Core Web Vitals';
  return 'Auditoría UX/SEO y propuesta de rediseño';
}
function scoreLead(row){
  let score=0;
  if(!row.website) score+=42;
  else { const web=num(row.web_score); score += Math.max(0, 32-web*3); }
  const reviews=num(row.reviews); const rating=num(row.rating);
  if(reviews>=100) score+=12; else if(reviews>=30) score+=8; else if(reviews>=10) score+=4;
  if(rating>=4.5) score+=8; else if(rating>=4) score+=4;
  if(row.phone) score+=5; if(row.email) score+=5;
  if(row.instagram||row.facebook||row.linkedin) score+=3;
  if(num(row.web_score)<=4 || !row.website) score+=8;
  if((row.audit_findings||'').includes('sin sistema de reserva')) score+=4;
  return Math.min(100,Math.round(score));
}
function priority(score){return score>=75?'A - contactar primero':score>=55?'B - revisar y contactar':'C - nutrir o descartar';}
function qualify(row){
  row.lead_score=String(scoreLead(row)); row.priority=priority(num(row.lead_score));
  row.opportunity=opportunityText(row); row.recommended_offer=recommendedOffer(row);
  return row;
}

async function enrich(row){
  if(!row.website)return qualify(row);
  const url=/^https?:\/\//i.test(row.website)?row.website:`https://${row.website}`;
  try { const response=await fetchSafe(url); if(!response.ok)throw new Error(`HTTP ${response.status}`); assertHtml(response);
    const html=await readTextLimited(response); const $=load(html); const text=$.text(); row.website=response.url; row.email ||= emailFrom($) || emailOf(text);
    for(const key of ['instagram','facebook','linkedin']) if(!row[key])row[key]=linksFrom($,key);
  } catch(e){row.notes=`No se pudo revisar la web: ${e.message}`;}
  return qualify(row);
}

async function searchMaps(query,location,limit){
  if(!Number.isInteger(limit)||limit<1||limit>120)throw new Error('El límite debe estar entre 1 y 120.');
  const browser=await chromium.launch({headless:false,args:['--disable-extensions','--no-default-browser-check','--no-first-run']}); const page=await browser.newPage({viewport:{width:1440,height:1000}});
  await page.goto(`https://www.google.com/maps/search/${encodeURIComponent(`${query}, ${location}`)}`,{waitUntil:'domcontentloaded',timeout:60000}); await page.waitForSelector('div[role="feed"], div[role="article"]',{timeout:20000}).catch(()=>{}); await page.waitForTimeout(2500);
  console.log('Revisa el navegador si aparece consentimiento o CAPTCHA; no lo evadas.');
  const rows=[],seen=new Set();let stagnant=0;
  while(rows.length<limit&&stagnant<3){const before=rows.length;const cards=page.locator('div[role="article"]');const count=Math.min(await cards.count(),limit*2);
    for(let i=0;i<count&&rows.length<limit;i++){try{const card=cards.nth(i);const raw=await card.innerText({timeout:1500});const text=clean(raw);const source=await card.locator('a[href*="/maps/place/"]').first().getAttribute('href').catch(()=> '')||'';if(!text||(source&&seen.has(source)))continue;seen.add(source);
      const lines=raw.split('\n').map(clean).filter(Boolean);const metaParts=(lines.find(x=>x.includes('·'))||'').split('·').map(clean).filter(Boolean);const ratingM=raw.match(/([0-5][.,][0-9])\s*\(([\d.,]+)\)/);const phoneM=raw.match(/\+?\d[\d ()-]{7,}\d/);const site=await card.locator('a[href^="http"]').evaluateAll(a=>a.map(e=>e.href).find(h=>!/google\.|gstatic|ggpht|schema\.org|policies/.test(h))).catch(()=>'');
      const row=Object.fromEntries(BASE_FIELDS.map(k=>[k,'']));row.name=lines[0]||'';row.category=metaParts[0]||lines[1]||'';row.address=metaParts.find(p=>/\d/.test(p))||'';row.rating=(ratingM?.[1]||'').replace(',','.');row.reviews=(ratingM?.[2]||'').replace(/[.,]/g,'');row.phone=phoneM?clean(phoneM[0]):'';row.website=site||'';row.source_url=source;row.gbp_hours=(lines.find(x=>/abierto|cerrado|cierra|abre|horario|open|closes/i.test(x))||'').slice(0,80);row.gbp_desc=(lines.find(x=>x.length>25&&x!==lines[0]&&!/·|\+?\d{7}|€/.test(x))||'').slice(0,140);rows.push(await enrich(row));console.log(`${rows.length}/${limit}: ${row.name||'sin nombre'} — ${row.website||'sin web'}`);
    }catch{}}
    stagnant=rows.length===before?stagnant+1:0;if(rows.length<limit){await page.locator('div[role="feed"]').first().evaluate(el=>el.scrollTo(0,el.scrollHeight)).catch(()=>page.mouse.wheel(0,2500));await page.waitForTimeout(1800);}
  }
  await browser.close();return rows.slice(0,limit);
}

async function audit(row){
  row.web_score='N/A';row.audit_findings='Sin web pública';row.audited_at=dateStamp();row.response_ms='';
  if(!row.website)return qualify(row);const url=/^https?:\/\//i.test(row.website)?row.website:`https://${row.website}`;const started=Date.now();
  try{const response=await fetchSafe(url);row.response_ms=String(Date.now()-started);if(!response.ok)throw new Error(`HTTP ${response.status}`);assertHtml(response);const html=await readTextLimited(response);const $=load(html);const body=clean($.text()).toLowerCase();let score=0;const findings=[];
    if(response.url.startsWith('https://'))score+=2;else findings.push('no usa HTTPS');
    if($('title').text().trim())score++;else findings.push('sin título claro');
    if($('meta[name="viewport"]').length)score+=2;else findings.push('sin meta viewport');
    if(/whatsapp|reserva|reservar|contacto/.test(body)||$('a[href^="mailto:"]').length)score+=2;else findings.push('sin CTA o contacto visible');
    if($('a[href^="mailto:"]').length)score++;if(/google-analytics|gtag|googletagmanager/.test(html))score++;if(body.length>300)score++;else findings.push('contenido escaso');
    if(Number(row.response_ms)>2500)findings.push('carga inicial lenta');
    if(!/facebook|instagram|linkedin/.test(html))findings.push('sin redes sociales enlazadas');
    row.web_score=String(Math.min(score,10));row.audit_findings=findings.join('; ')||'Señales básicas correctas';
    row.email ||= emailFrom($) || emailOf($('body').text());for(const key of ['instagram','facebook','linkedin'])if(!row[key])row[key]=linksFrom($,key);
    row.cms=/wp-content|wp-includes|WordPress/i.test(html)?'wordpress':/cdn\.shopify|myshopify\.com/i.test(html)?'shopify':/wix\.com|x-wix/i.test(html)?'wix':/squarespace/i.test(html)?'squarespace':/webflow|data-wf-/i.test(html)?'webflow':/weebly|jimdo|site123|strikingly|duda/i.test(html)?'site-builder':'';
    row.has_booking=/calendly|booksy|bookitit|simplybook|acuityscheduling|vagaro|fresha|covermanager|eltenedor|thefork|resy\.com|opentable/i.test(html)?'yes':'';
    if(!yes(row.has_booking)&&/cl[íi]nica|dental|salud|m[ée]dic|fisio|belleza|peluquer|est[ée]tica|restaurante|bar\b|psicolog|veterinari/i.test(`${row.category||''} ${row.name||''}`))findings.push('sin sistema de reserva online');
    if(!row.email){for(const p of['/contacto','/contact','/aviso-legal','/impressum']){try{const r2=await fetchSafe(new URL(p,response.url).href);if(!r2.ok)continue;assertHtml(r2);const $2=load(await readTextLimited(r2));row.email=emailFrom($2)||emailOf($2('body').text());if(row.email)break;}catch{}}}
  }catch(e){row.audit_findings=`web no accesible: ${e.message}`;}
  return qualify(row);
}

function draft(row,preview='',config={},step=1){const agency=headerSafe(config.agency_name)||'nuestro estudio';const sender=headerSafe(config.sender_name)||'';const greeting=sender?`Soy ${sender} de ${agency}.`:`Somos ${agency}.`;const offer=headerSafe(row.recommended_offer)||'una mejora de su web';const problem=humanize(headerSafe(row.opportunity))||'algunos puntos de su presencia online';const rep=num(row.rating)>=4.5&&num(row.reviews)>=30?` Con ${num(row.rating)}/5 y ${num(row.reviews)} reseñas en Google, es una pena que la web no refleje esa reputación.`:'';const link=/^https?:\/\//i.test(preview)?` He preparado una vista previa sin compromiso: ${preview}.`:'';const mail=config.agency_email?` O si prefieres, escríbenos a ${headerSafe(config.agency_email)}.`:'';
  if(step===2)return `Hola de nuevo. ${greeting} Te escribí hace unos días porque ${problem.charAt(0).toLowerCase()+problem.slice(1)} — ¿tuviste chance de revisarlo?${link}${mail}`;
  if(step>=3)return `Hola. Último mensaje de ${agency}: si el tema de ${offer.toLowerCase()} no es prioridad ahora, cero problema — quedo a un correo de distancia por si cambia.${mail}`;
  return `Hola, ¿qué tal? ${greeting} Vi ${headerSafe(row.name)||'vuestro negocio'} en Google Maps y detecté ${problem}. Por eso pensé en ${offer}.${rep} ${link} ¿Os apetece que os enseñe una propuesta breve y me digáis qué os parece?${mail}`}
const waDigits=(p,cc)=>{let d=String(p||'').replace(/\D/g,'');if(d.startsWith('00'))d=d.slice(2);if(d.length<6)return '';if(d.length<=9&&cc)d=cc.replace(/\D/g,'')+d;return d;};
const humanize=s=>{const f=String(s||'').toLowerCase();if(/fetch failed|timeout|aborted|econn|enotfound|socket|certificado|certificate/.test(f))return 'su web no carga o no es accesible';if(/http \d/.test(f))return 'su web devuelve errores de servidor';return s;};
function waMessage(row,config={},step=1){const agency=headerSafe(config.agency_name)||'nuestro estudio';const offer=headerSafe(row.recommended_offer)||'una mejora de su web';const first=humanize(headerSafe(row.audit_findings)||headerSafe(row.opportunity)||'puntos de mejora en su presencia online').split('; ')[0];const rep=num(row.rating)>=4.5&&num(row.reviews)>=30?` Veo que en Google tienen ${num(row.rating)}/5 con ${num(row.reviews)} reseñas — hay reputación que aprovechar.`:'';
  if(step===2)return `Hola de nuevo, de ${agency}. Les escribí hace unos días sobre ${headerSafe(row.name)||'su negocio'} — ¿pudieron revisar el mensaje?`;
  if(step>=3)return `Hola, último toque de ${agency}. Si no es el momento, sin problema — quedamos atentos.`;
  return `Hola, buenas. Somos ${agency}. Encontré ${headerSafe(row.name)||'su negocio'} en Google Maps y vi que ${first.charAt(0).toLowerCase()+first.slice(1)}.${rep} Podríamos encargarnos de ${offer.charAt(0).toLowerCase()+offer.slice(1)}. ¿Les comparto una propuesta breve por aquí?`;}
function report(rows,query=''){const sorted=[...rows].sort((a,b)=>num(b.lead_score)-num(a.lead_score));const best=[...rows].sort((a,b)=>num(b.web_score)-num(a.web_score))[0];const lines=[`# Informe comercial${query?` — ${query}`:''}`,`Generado: ${new Date().toLocaleString('es-ES')}`,`Total de leads: ${rows.length}`,'','## Resumen','',`- Prioridad A: ${rows.filter(r=>r.priority?.startsWith('A')).length}`,`- Prioridad B: ${rows.filter(r=>r.priority?.startsWith('B')).length}`,`- Sin web: ${rows.filter(r=>!r.website).length}`,`- WordPress (posible venta de plugins): ${rows.filter(r=>r.cms==='wordpress').length}`,`- Sin reserva online: ${rows.filter(r=>(r.audit_findings||'').includes('sin sistema de reserva')).length}`,`- Web de referencia en esta búsqueda: ${best?`${best.name} (${best.web_score}/10)`:'—'}`,'','## Leads recomendados',''];for(const [i,r] of sorted.slice(0,20).entries())lines.push(`${i+1}. **${r.name||'Sin nombre'}** — score ${r.lead_score}/100 — ${r.priority}`,`   - ${r.category||'Categoría no indicada'} · ${r.address||'Dirección no indicada'}`,`   - Oportunidad: ${r.opportunity||'Pendiente de revisar'}`,`   - Oferta sugerida: ${r.recommended_offer||'Auditoría web'}`,`   - Contacto: ${r.email||r.phone||'No encontrado'}`,'');return lines.join('\n');}

const slugify=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60);
const CONSTRUCTION_RE=/construcci|constructora|arquitect|reforma|inmobiliaria|bienes ra|promotor|\bobras?\b|albañil|estructura|edificadora|pintor|electric|fontaner|carpinter/i;
const isConstruction=row=>CONSTRUCTION_RE.test(`${row.category||''} ${row.name||''}`);
const TEMPLATE_MAP=[
 {re:/cl[íi]nica|dental|salud|m[ée]dic|fisio|farmacia|veterinari|psicolog|odontolog/i,tpl:'Clinic',style:'clean medical look: cool whites, soft cyan/teal accents, serene and trustworthy'},
 {re:/restaurante|bar\b|cafeter|tapas|panader|pizzer|gastro|comida/i,tpl:'CommerceCraft',style:'warm appetizing look: rich tones, prominent imagery areas, inviting CTAs'},
 {re:/tienda|ropa|boutique|moda|joyer|ecommerce|dropshipping|zapater/i,tpl:'RetailRidge',style:'bold e-commerce look: product-focused cards, strong CTAs, modern retail'},
 {re:/abogad|consultor|asesor|gestor|finanzas|contab|seguros|notar/i,tpl:'Aureon',style:'premium consulting look: navy and gold palette, editorial serif headlines'},
 {re:/marketing|agencia|publicidad|seo\b|comunicaci|consultor[ií]a/i,tpl:'Edinburgh',style:'corporate consultant look: crisp blues, structured grids, professional'},
 {re:CONSTRUCTION_RE,tpl:'Archeon',style:'solid industrial look: dark slate with amber accents, robust feel'},
 {re:/diseñ|fotograf|portafolio|artista|ilustrador|tatuaje|estudio creativo/i,tpl:'Flexiweb',style:'creative portfolio look: oversized typography, gallery grids, playful'},
 {re:/blog|viaje|turismo|hotel|hostal|alojamiento|gu[íi]a/i,tpl:'Blogify',style:'editorial blog look: large imagery, story cards, readable typography'},
 {re:/tecnolog|inform[aá]tica|software|reparaci|ingenier|ordenador|m[óo]vil/i,tpl:'Printifix',style:'technical minimal look: sharp type, subtle mono accents, dark-friendly'},
 {re:/influencer|creador|coach|personal|youtuber|marca personal/i,tpl:'Kelion',style:'personal brand look: vibrant gradients, social-first sections'},
 {re:/belleza|peluquer|est[ée]tica|spa\b|uñas|barber|sal[óo]n/i,tpl:'Kelion',style:'elegant beauty look: soft palette, refined serif details, calm luxury'},
];
function templateFor(row){const forced=arg('--template','');if(forced)return{tpl:forced,style:'modern utility-first look'};const hay=`${row.category||''} ${row.name||''}`;return TEMPLATE_MAP.find(t=>t.re.test(hay))||{tpl:'Builder',style:'clean versatile business look'};}
function previewPrompt(row,config={}){const {tpl,style}=templateFor(row);const b=[`Design a clean, modern, fully responsive landing page for "${promptSafe(row.name)||'a local business'}", a ${promptSafe(row.category)||'local business'} in ${promptSafe(row.address)||'Spain'}.`];
  b.push('Structure it like a WordPress block theme starter template (Gutenberg-style flat sections, easy to rebuild as a WP template), with sections adapted to this specific business: sticky header with business name + nav + CTA button, hero cover section with headline, subtext and primary button, services/features columns tailored to the business category, about section, testimonials section');
  if(num(row.rating)>=4&&num(row.reviews)>=10)b.push(` featuring their real Google rating ${num(row.rating)}/5 (${num(row.reviews)} reviews)`);
  b.push(`, a bold CTA banner with phone ${promptSafe(row.phone,30)||'contact'} and a WhatsApp/contact button, a contact form section, and a multi-column footer (contact, opening hours, links).`);
  if(row.recommended_offer)b.push(` Top priority for this client: ${promptSafe(row.recommended_offer,160)}.`);
  if(process.argv.includes('--cinematic')||isConstruction(row))b.push(` Signature motion design — top priority, a scroll-driven cinematic experience built as sticky full-screen chapters: (1) hero with an oversized brand wordmark where ONE letter is visually replaced by an object hanging from a crane hook that follows the scroll; (2) a split chapter — a scene on top and a dark belt of cards sliding horizontally with the scroll, plus a giant outlined marquee; (3) a dark night chapter where a building assembles floor by floor as you scroll, with an animated day counter and a phase checklist that lights up; (4) an interactive chapter where hovering parts of the structure highlights them and click slides one out like a drawer revealing an interior; finish with a bold accent machinery/contact section. Scroll-linked transforms, eased transitions, hover micro-interactions — all with in-page CSS/JS, no external libraries.`);
  else b.push(` Motion design matters — build these effects with in-page CSS/JS only (no external libraries): staggered fade-up scroll-reveal on every section (IntersectionObserver, ~70ms stagger), an animated aurora gradient blob drifting slowly behind the hero, spotlight/glare hover following the cursor on cards, lift+glow on buttons, one animated marquee strip, and an animated gradient text on the main headline. Respect prefers-reduced-motion.`);
  b.push(` The layout must be mobile-first responsive. All copy in Spanish. Visual style: ${style} — clean modern aesthetic, utility-first Tailwind-like, generous whitespace, consistent typography, matching the "${tpl}" starter template.`);return b.join('');}
const unwrapHtml=(t)=>{const s=String(t).trimStart();if(!s.startsWith('{'))return t;try{const o=JSON.parse(s);const h=o.dataString??o.html??o.text;return typeof h==='string'?h:t;}catch{return t;}};

// ---- FX layer: ReactBits/Aceternity-style effects ported to vanilla CSS/JS --
// Injected into every generated HTML: staggered scroll-reveal, spotlight/glare
// on cards, lift+glow on buttons, animated aurora backdrop, marquee helper.
// Everything degrades gracefully under prefers-reduced-motion.
const FX_SNIPPET=`<style id="tdv-fx-css">
.tdv-fx-reveal{opacity:0;transform:translateY(26px) scale(.985);transition:opacity .7s cubic-bezier(.16,1,.3,1),transform .7s cubic-bezier(.16,1,.3,1)}
.tdv-fx-reveal.tdv-fx-in{opacity:1;transform:none}
.tdv-fx-card{position:relative;overflow:hidden;transition:transform .35s cubic-bezier(.16,1,.3,1),box-shadow .35s}
.tdv-fx-card:hover{transform:translateY(-4px)}
.tdv-fx-card::after{content:"";position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .3s;background:radial-gradient(420px circle at var(--mx,50%) var(--my,50%),rgba(255,255,255,.16),transparent 65%)}
.tdv-fx-card:hover::after{opacity:1}
a[class*="btn" i],a[class*="cta" i],button,[class*="button" i]{transition:transform .25s,box-shadow .25s,filter .25s}
a[class*="btn" i]:hover,a[class*="cta" i]:hover,button:hover,[class*="button" i]:hover{transform:translateY(-2px);filter:brightness(1.08)}
.tdv-fx-aurora{position:fixed;inset:-20%;z-index:-1;pointer-events:none;opacity:.45;filter:blur(70px);background:radial-gradient(40% 35% at 20% 20%,rgba(245,158,11,.28),transparent 60%),radial-gradient(35% 40% at 80% 25%,rgba(56,189,248,.20),transparent 60%),radial-gradient(40% 40% at 55% 85%,rgba(168,85,247,.18),transparent 60%);animation:tdvAurora 16s ease-in-out infinite alternate}
@keyframes tdvAurora{to{transform:rotate(6deg) scale(1.12)}}
.tdv-fx-marquee{overflow:hidden;white-space:nowrap}
.tdv-fx-marquee>*{display:inline-block;animation:tdvMarq 18s linear infinite}
@keyframes tdvMarq{to{transform:translateX(-50%)}}
@media(prefers-reduced-motion:reduce){.tdv-fx-reveal{transition:none!important;opacity:1!important;transform:none!important}.tdv-fx-aurora{animation:none}.tdv-fx-marquee>*{animation:none}}
</style>
<script id="tdv-fx-js">
(function(){try{if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
var SEL='section,[class*="card" i],[class*="Card"],.item,article,[class*="feature" i],[class*="Feature"],[class*="benefit" i],[class*="service" i],[class*="Service"],[class*="price" i] li,[class*="grid" i]>div';
var all=[].slice.call(document.querySelectorAll(SEL));
var els=all.filter(function(e){var h=e.offsetHeight||0;return h>36&&h<(innerHeight*.92)&&!e.closest('nav,header,footer,.tdv-fx-aurora,script,style');});
if(els.length>80)els=els.slice(0,80);
els.forEach(function(e,i){e.classList.add('tdv-fx-reveal');e.style.transitionDelay=(Math.min(i%8,7)*60)+'ms';});
var io=new IntersectionObserver(function(es){es.forEach(function(x){if(x.isIntersecting){x.target.classList.add('tdv-fx-in');io.unobserve(x.target);}});},{threshold:.1});
els.forEach(function(e){io.observe(e);});
document.addEventListener('pointermove',function(ev){var t=ev.target.closest&&ev.target.closest('a,button,[class*="card" i],[class*="Card"],[class*="btn" i],[class*="item" i]');if(!t||t.dataset.tdvCard)return;t.dataset.tdvCard='1';t.classList.add('tdv-fx-card');},{passive:true});
document.addEventListener('pointermove',function(ev){var t=ev.target.closest&&ev.target.closest('.tdv-fx-card');if(!t)return;var r=t.getBoundingClientRect();t.style.setProperty('--mx',(ev.clientX-r.left)+'px');t.style.setProperty('--my',(ev.clientY-r.top)+'px');},{passive:true});
if(document.body&&document.body.offsetHeight>innerHeight*1.4&&!document.getElementById('tdv-aurora')){var a=document.createElement('div');a.id='tdv-aurora';a.className='tdv-fx-aurora';a.setAttribute('aria-hidden','true');document.body.prepend(a);}
}catch(e){}})();
</script>`;
const injectFx=html=>{const s=String(html);if(s.includes('tdv-fx-js'))return s;const i=s.lastIndexOf('</body>');return i>=0?s.slice(0,i)+FX_SNIPPET+s.slice(i):s+FX_SNIPPET;};
const unwrapBin=(b)=>{if(!b.length||b[0]!==0x7b)return b;try{const o=JSON.parse(b.toString('utf8'));return typeof o.dataString==='string'?Buffer.from(o.dataString,'base64'):b;}catch{return b;}};
async function genAndSave(project,prompt,device,dir,htmlName,pngName){const screen=await project.generate(prompt,device,arg('--model','')||undefined);let [htmlUrl,imgUrl]=await Promise.all([screen.getHtml().catch(()=> ''),screen.getImage().catch(()=> '')]);
  if(!htmlUrl||!imgUrl){await new Promise(r=>setTimeout(r,6000));[htmlUrl,imgUrl]=await Promise.all([htmlUrl?Promise.resolve(htmlUrl):screen.getHtml().catch(()=> ''),imgUrl?Promise.resolve(imgUrl):screen.getImage().catch(()=> '')]);}
  const auth={headers:{'x-goog-api-key':process.env.STITCH_API_KEY}};let saved=0;
  if(!htmlUrl)console.log(`  (${htmlName}: URL no disponible)`);else{const r=await fetchSafe(htmlUrl,auth);if(r.ok){await fs.writeFile(path.join(dir,htmlName),injectFx(unwrapHtml(await readTextLimited(r))),'utf8');saved++;}else console.log(`  (${htmlName}: HTTP ${r.status})`);}
  if(!imgUrl)console.log(`  (${pngName}: URL no disponible)`);else{const r=await fetchSafe(imgUrl,auth);if(r.ok){await fs.writeFile(path.join(dir,pngName),unwrapBin(await readBinLimited(r)));saved++;}else console.log(`  (${pngName}: HTTP ${r.status})`);}
  return saved;}
async function resolveStitchProject(stitch,config){const id=arg('--project','')||config.stitch_project_id;if(id)return stitch.project(id);const title=config.stitch_project_title||`teradev-web — ${config.agency_name||'leads'}`;const found=(await stitch.projects().catch(()=>[])).find(p=>(p.data?.title||'')===title);return found||stitch.createProject(title);}
async function makeStitch(){const {Stitch,StitchToolClient}=await import('@google/stitch-sdk');return new Stitch(new StitchToolClient({apiKey:process.env.STITCH_API_KEY}));}
let knownProjects=null;
async function projectForLead(st,row){const title=(row.name||'lead').slice(0,80);if(!knownProjects){knownProjects=new Map();for(const p of await st.projects().catch(()=>[]))knownProjects.set(p.data?.title||'',String(p.data?.name||'').split('/').pop());}if(!knownProjects.has(title)){const p=await st.createProject(title);const id=String(p.data?.name||p.name||p.projectId||'').split('/').pop();knownProjects.set(title,id);console.log(`  Proyecto Stitch creado: "${title}"`);}return st.project(knownProjects.get(title));}
async function genPreviews(S,fixedId,targets,config,outDir){let failed=0;for(const row of targets){let ok=false,lastErr='';for(let attempt=0;attempt<2&&!ok;attempt++){try{const project=fixedId?S.st.project(fixedId):await projectForLead(S.st,row);await previewLead(project,row,config,outDir);ok=true;}catch(err){lastErr=String(err.message||err).slice(0,200);if(attempt===0){console.log(`  Reintentando ${row.name} con conexión nueva…`);try{await S.st.client.close();}catch{}S.st=await makeStitch();}}}if(!ok){failed++;row.preview_error=lastErr;console.log(`  ✗ Falló ${row.name}: ${lastErr}`);}}return failed;}
async function previewLead(project,row,config,outDir){const slug=slugify(row.name)||'lead';const dir=path.join(outDir,slug);const deviceArg=arg('--device','');const devices=deviceArg?[deviceArg]:['DESKTOP','MOBILE'];await fs.mkdir(dir,{recursive:true});
  const force=process.argv.includes('--force');const hasMockup=await fileExists(path.join(dir,'index.html'))||await fileExists(path.join(dir,'mobile.html'))||await fileExists(path.join(dir,'screenshot.png'))||await fileExists(path.join(dir,'screenshot-mobile.png'));
  const screens=hasMockup?[]:await project.screens().catch(()=>[]);
  if(!force&&(hasMockup||screens.length)){console.log(`  ${row.name||slug}: ya tiene diseño${screens.length?` en Stitch (${screens.length} pantalla(s))`:` en ${dir}`} — no se duplica (usa --force para regenerar)`);if(hasMockup)row.preview_file=path.join(dir,'index.html');}
  else{console.log(`Generando diseño para ${row.name||slug} (${devices.join(' + ')})…`);
  const prompt=previewPrompt(row,config);let saved=0;for(const d of devices){const mobile=d==='MOBILE';saved+=await genAndSave(project,mobile?prompt+' Single-column mobile layout, thumb-friendly tap targets.':prompt,d,dir,mobile?'mobile.html':'index.html',mobile?'screenshot-mobile.png':'screenshot.png');}
  row.preview_file=saved?path.join(dir,'index.html'):'';console.log(`  → ${dir} (${saved} archivos)`);}
  const to=row.email||row.phone||'—';const correo=`Para: ${to}\nAsunto: Mejora de la web de ${row.name||'su negocio'}\n\n${draft(row,arg('--preview-url',''),config)}\n`;await fs.writeFile(path.join(dir,'correo.md'),correo,'utf8');await fs.writeFile(path.join(dir,'seo-web.md'),seoWebMd(row),'utf8');}
async function fileExists(p){try{await fs.access(p);return true;}catch{return false;}}

// ---- Showcase: scroll-driven cinematic site per lead (self-contained) -------
const GENERIC_BRAND=/^(construcciones?|reformas?|grupo|obras?|promociones?|inmobiliaria|edificaciones?|constructora|servicios?|empresa|estudio|s\.?l\.?|s\.?a\.?|hnos|hermanos)$/i;
function wordmarkParts(name){const words=String(name||'').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^A-Z0-9 ]/g,' ').split(/\s+/).filter(Boolean).filter(w=>!GENERIC_BRAND.test(w));
  const word=((words.find(w=>w.length>=3&&w.length<=9)||words[0]||'OBRA')).slice(0,9);const i=word.search(/[ILT1]/);
  if(i>=0)return{word,pre:word.slice(0,i),letter:word[i],post:word.slice(i+1)};
  const m=Math.floor(word.length/2);return{word,pre:word.slice(0,m),letter:'',post:word.slice(m)};}
// ---- Showcase: self-contained scroll-driven cinematic site (no deps) --------
// Chapters: hero (hook drops the letter into the wordmark) → road (cards belt
// slides with scroll + marquee) → tower (floors stack + day counter + phases)
// → selector (hover lights floors, click opens a drawer card) → contact.
function showcaseHtml(row,config={}){const wm=wordmarkParts(row.name);const city=cityOf(row);const place=escapeHtml(city||'tu zona');
  const name=escapeHtml(headerSafe(row.name)||'Constructor');const cat=escapeHtml(headerSafe(row.category)||'Grupo constructor').toUpperCase();
  const phone=escapeHtml(headerSafe(row.phone)||'');const mail=validEmail(row.email);const addr=escapeHtml(headerSafe(String(row.address||'').replace(/^[A-Z0-9]{2,5}\+[A-Z0-9]{2,}\s*,?\s*/i,''))||city||'');
  const logo=`${wm.pre}${wm.letter?`<em>${wm.letter}</em>`:''}${wm.post}<span class="dot">.</span>`;
  const FLOORS=15;
  const floors=Array.from({length:FLOORS},(_,i)=>`<div class="fl" style="--i:${i}"></div>`).join('');
  const cells=Array.from({length:FLOORS},(_,i)=>`<button class="cell" data-n="${FLOORS-i}">N${FLOORS-i}</button>`).join('');
  const phases=[['Cimentación','día 050',50],['Estructura','día 560',560],['Cerramientos','día 620',620],['Entrega de llaves','día 640',640]]
    .map(([t,d,at])=>`<li data-at="${at}"><i></i>${t}<em>${d}</em></li>`).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${name} — ${escapeHtml(headerSafe(row.category)||'Grupo Constructor')}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;600;800&family=Archivo+Black&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0}html{scroll-behavior:smooth}
body{font-family:Archivo,system-ui,sans-serif;background:#0c1220;color:#e8edf5;overflow-x:hidden}
.nav{position:fixed;inset:0 0 auto;z-index:50;display:flex;align-items:center;justify-content:space-between;padding:16px 26px;background:linear-gradient(#0c1220ee,#0c122000)}
.nav-logo{font-family:'Archivo Black';font-size:20px;color:#fbbf24;text-decoration:none;letter-spacing:1px}.nav-logo em{font-style:normal;color:#f59e0b}.nav-logo .dot{color:#f59e0b}
.nav-links{display:flex;gap:22px}.nav-links a{color:#cbd5e1;text-decoration:none;font-size:13px;font-weight:600;letter-spacing:.5px;transition:color .2s}.nav-links a:hover{color:#fbbf24}
.nav-cta{background:#f59e0b;color:#1c1305;text-decoration:none;font-weight:800;font-size:13px;padding:10px 18px;border-radius:99px;transition:transform .25s,box-shadow .25s}
.nav-cta:hover{transform:translateY(-2px);box-shadow:0 8px 24px rgba(245,158,11,.4)}
.rail{position:fixed;left:0;top:0;bottom:0;width:4px;background:#1e293b;z-index:60}.rail i{display:block;width:100%;background:linear-gradient(#f59e0b,#b45309);transform-origin:top;transform:scaleY(0)}
.ch{position:relative}
.stage{position:sticky;top:0;height:100vh;display:flex;flex-direction:column;justify-content:center;overflow:hidden}
#hero{height:250vh}
.wm{font-family:'Archivo Black';font-size:clamp(64px,14vw,190px);line-height:.95;text-align:center;letter-spacing:-2px}
.slot{display:inline-block;position:relative;width:.62em;height:.95em;vertical-align:baseline}
.hook{position:absolute;left:50%;top:0;transform:translate(-50%,-115%);width:.5em;height:.72em}
.hook .cable{position:absolute;left:50%;top:-3em;width:2px;height:3.2em;background:#64748b;transform:translateX(-50%)}
.hook .beam{position:absolute;inset:auto 0 0;height:.42em;background:linear-gradient(#fbbf24,#d97706);border-radius:.06em;box-shadow:0 0 .5em rgba(251,191,36,.4)}
.hook .beam::before{content:"";position:absolute;left:0;right:0;top:-.09em;height:.09em;background:#92400e;border-radius:.05em}
.side{position:absolute;left:5vw;top:20vh;max-width:280px;color:#94a3b8;font-size:15px;line-height:1.6}
.sub{text-align:center;color:#f59e0b;font-weight:800;letter-spacing:.35em;font-size:clamp(10px,1.4vw,15px);margin-top:18px}
.hint{position:absolute;bottom:6vh;width:100%;text-align:center;color:#475569;font-size:11px;letter-spacing:.3em}
#road{height:300vh;background:#0f172a}
.tag{position:absolute;top:10vh;left:5vw;color:#64748b;font-size:12px;letter-spacing:.25em}
.track{display:flex;gap:22px;padding:0 5vw;will-change:transform}
.card{flex:0 0 300px;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:26px;transition:transform .3s}
.card:hover{transform:translateY(-6px)}
.card small{color:#f59e0b;font-weight:800;letter-spacing:.2em;font-size:11px}.card h3{margin:10px 0 8px;font-size:19px}.card p{color:#94a3b8;font-size:14px;line-height:1.55}
.card.dark{background:#020617}.card.orange{background:#7c2d12;border-color:#c2410c}.card.ghost{background:transparent;border-style:dashed;display:flex;align-items:center;justify-content:center}
.mq{position:absolute;bottom:0;left:0;right:0;overflow:hidden;white-space:nowrap;font-family:'Archivo Black';font-size:clamp(60px,10vw,140px);color:transparent;-webkit-text-stroke:1.5px #24344d;line-height:1.1;pointer-events:none}
.mq span{display:inline-block;animation:mq 22s linear infinite}
@keyframes mq{to{transform:translateX(-50%)}}
#torre{height:320vh;background:#020617}
.stage-tower{flex-direction:row;align-items:center;gap:6vw;padding:0 6vw}
.copy{max-width:380px}.kicker{color:#f59e0b;font-weight:800;letter-spacing:.25em;font-size:12px;text-transform:uppercase}
.copy h2{font-family:'Archivo Black';font-size:clamp(30px,4vw,52px);line-height:1.05;margin:14px 0}.copy p{color:#94a3b8;line-height:1.6;font-size:14.5px}
.bld{align-self:flex-end;display:flex;flex-direction:column-reverse;gap:3px;width:min(30vw,300px);margin-bottom:8vh}
.fl{height:22px;background:#0f172a;border:1px solid #1e293b;border-radius:3px;transform:scaleY(.15);opacity:.15;transform-origin:bottom;transition:transform .45s cubic-bezier(.2,.8,.3,1.2),opacity .4s,background .4s;transition-delay:calc(var(--i)*30ms)}
.fl.on{transform:none;opacity:1;background:linear-gradient(90deg,#1e293b,#334155)}
.fl.on:nth-child(3n){background:linear-gradient(90deg,#7c2d12,#b45309)}
.days{margin-left:auto;text-align:right}
.num{font-family:'Archivo Black';font-size:clamp(48px,7vw,96px);color:#fbbf24;line-height:1;font-variant-numeric:tabular-nums}
.num small{display:block;font-size:12px;letter-spacing:.4em;color:#64748b}
.ph{list-style:none;margin-top:22px}
.ph li{display:flex;align-items:center;gap:10px;justify-content:flex-end;color:#475569;font-size:14px;padding:6px 0;transition:color .4s}
.ph li i{width:10px;height:10px;border-radius:50%;background:#1e293b;transition:background .4s,box-shadow .4s}
.ph li em{font-style:normal;color:#334155;font-size:12px;margin-left:6px;transition:color .4s}
.ph li.on{color:#e8edf5}.ph li.on i{background:#f59e0b;box-shadow:0 0 12px #f59e0b}.ph li.on em{color:#f59e0b}
#plantas{height:260vh;background:#0c1220}
.stage-sel{flex-direction:row;align-items:center;justify-content:center;gap:7vw;padding:0 6vw}
.tw{display:flex;flex-direction:column-reverse;gap:4px;width:min(26vw,240px)}
.cell{height:34px;background:#1e293b;border:1px solid #334155;border-radius:5px;color:#64748b;font:600 12px Archivo;cursor:pointer;transition:background .25s,color .25s,transform .25s,box-shadow .25s}
.cell:hover,.cell.hot{background:#f59e0b;color:#1c1305;font-weight:800;transform:translateX(-8px);box-shadow:0 6px 18px rgba(245,158,11,.35)}
.tip{color:#fbbf24;font-weight:800;font-size:13px;letter-spacing:.15em;height:20px}
.drawer{background:#1e293b;border:1px solid #334155;border-radius:14px;padding:20px 24px;max-width:300px;transform:translateX(-30px);opacity:0;pointer-events:none;transition:transform .4s cubic-bezier(.2,.8,.3,1.1),opacity .35s}
.drawer.open{transform:none;opacity:1}
.drawer strong{display:block;font-size:20px}.drawer span{display:block;color:#94a3b8;font-size:13.5px;margin:8px 0}.drawer em{color:#64748b;font-size:11.5px;font-style:normal}
#contacto{background:linear-gradient(#0c1220,#1c1005)}
.stage-outro{justify-content:flex-end;padding:0 8vw}
.outro{font-family:'Archivo Black';font-size:clamp(44px,9vw,130px);line-height:.98;color:#fbbf24;margin-bottom:6vh}
.foot{border-top:1px solid #334155;padding:34px 8vw 40px;display:flex;justify-content:space-between;gap:30px;flex-wrap:wrap}
.foot-meta{list-style:none;color:#64748b;font-size:13.5px;line-height:1.9}
.foot-cta{display:inline-block;margin-top:14px;background:#f59e0b;color:#1c1305;text-decoration:none;font-weight:800;padding:14px 26px;border-radius:99px;transition:transform .25s,box-shadow .25s}
.foot-cta:hover{transform:translateY(-2px) scale(1.03);box-shadow:0 10px 30px rgba(245,158,11,.45)}
.foot-line{width:100%;color:#475569;font-size:12px;margin-top:24px}
@media(max-width:820px){.side{position:static;margin:0 auto 20px;text-align:center}.stage-tower,.stage-sel{flex-direction:column;gap:5vh}.bld,.tw{width:min(80vw,300px)}.days{margin:0;text-align:center}.ph li{justify-content:center}.nav-links{display:none}}
@media(prefers-reduced-motion:reduce){.mq span{animation:none}.fl{transform:none;opacity:1}.cell,.card,.nav-cta{transition:none}}
</style></head><body>
<header class="nav"><a class="nav-logo" href="#hero">${logo}</a><nav class="nav-links"><a href="#road">Obras</a><a href="#torre">Planta</a><a href="#plantas">Viviendas</a><a href="#contacto">Contacto</a></nav><a class="nav-cta" href="#contacto">Pide presupuesto →</a></header>
<div class="rail"><i id="railFill"></i></div>
<main>
<section class="ch" id="hero"><div class="stage">
  <p class="side">${escapeHtml(headerSafe(row.category)||'Edificios de viviendas y obra civil')}<br>en ${place}.<br>Con grúas, camiones y planta<br>de hormigón propios.</p>
  <h1 class="wm" aria-label="${wm.word}">${wm.pre}<span class="slot"><span class="hook" id="hook"><i class="cable"></i><i class="beam"></i></span></span>${wm.post}</h1>
  <p class="sub">${cat.replace(/ /g,'&nbsp;')}</p>
  <p class="hint">DESLIZA — LA GRÚA SIGUE TU SCROLL ↓</p>
</div></section>
<section class="ch" id="road"><div class="stage">
  <p class="tag">LA PÁGINA ES LA CARRETERA — km 0 · ${place}</p>
  <div class="track" id="track">
    <article class="card"><small>01 / HORMIGÓN</small><h3>Planta de hormigón propia</h3><p>Dosificamos en el solar. Sin esperas, sin mermas, sin excusas.</p></article>
    <article class="card dark"><small>02 / FLOTA</small><h3>Flota propia en ruta</h3><p>Bombas, cubas y góndolas. Nuestra logística, tu plazo.</p></article>
    <article class="card orange"><small>03 / OBRA CIVIL</small><h3>Viales y estructuras</h3><p>Saneamiento, viales y cimentaciones en ${place}.</p></article>
    <article class="card"><small>04 / PLAZO</small><h3>640 días de media</h3><p>Del solar vacío a la entrega de llaves. Cronometrado.</p></article>
    <article class="card ghost"><h3><a href="#contacto" style="color:#fbbf24;text-decoration:none">Pide presupuesto →</a></h3></article>
  </div>
  <div class="mq"><span>HORMIGÓN · OBRA CIVIL · VIVIENDAS · ESTRUCTURAS ·&nbsp;</span><span>HORMIGÓN · OBRA CIVIL · VIVIENDAS · ESTRUCTURAS ·&nbsp;</span></div>
</div></section>
<section class="ch" id="torre"><div class="stage stage-tower">
  <div class="copy"><p class="kicker">Residencial · ${place}</p><h2>De un solar vacío<br>a una torre<br>de ${FLOORS} plantas.</h2><p>Desliza y el tiempo corre: cada forjado baja de la grúa y la fachada cierra por detrás.</p></div>
  <div class="bld" id="bld">${floors}</div>
  <div class="days"><div class="num"><span id="num">000</span><small>DÍA</small></div><ul class="ph" id="ph">${phases}</ul></div>
</div></section>
<section class="ch" id="plantas"><div class="stage stage-sel">
  <div class="copy"><p class="kicker">Torre ${wm.word} · últimas viviendas</p><h2>Elige planta.</h2><p>Pasa el ratón por la torre y se ilumina. Pulsa y la planta sale como un cajón.</p><p class="tip" id="tip">&nbsp;</p>
  <div class="drawer" id="drawer"><strong id="dTitle">Nivel 09</strong><span id="dInfo">4 viviendas · 2 y 3 dormitorios · desde 312.000&nbsp;€</span><em>Pulsa de nuevo para cerrar el cajón</em></div></div>
  <div class="tw" id="tw">${cells}</div>
</div></section>
<section class="ch" id="contacto"><div class="stage stage-outro"><p class="outro">MAQUINARIA<br>PROPIA —<br>HECHOS PARA<br>EL BARRO.</p></div>
<footer class="foot"><div><h2 style="font-family:'Archivo Black';font-size:clamp(26px,4vw,44px)">¿Echamos el encofrado?</h2>${mail?`<a class="foot-cta" href="mailto:${escapeHtml(mail)}">${escapeHtml(mail)} →</a>`:(phone?`<a class="foot-cta" href="tel:${phone.replace(/\s/g,'')}">${phone} →</a>`:'')}</div>
<ul class="foot-meta"><li><b style="color:#e8edf5">${name}</b></li><li>${addr||place}</li>${phone?`<li>${phone}</li>`:''}</ul>
<p class="foot-line">© ${new Date().getFullYear()} ${name} · Grúas, camiones y hormigón propios · Demo interactiva hecha por ${escapeHtml(config.agency_name||'Tera Dev')}</p></footer>
</section>
</main>
<script>
(function(){var rm=matchMedia('(prefers-reduced-motion: reduce)').matches;
var rail=document.getElementById('railFill'),hook=document.getElementById('hook'),track=document.getElementById('track'),
fls=[].slice.call(document.querySelectorAll('.fl')),num=document.getElementById('num'),phs=[].slice.call(document.querySelectorAll('.ph li')),
hero=document.getElementById('hero'),road=document.getElementById('road'),torre=document.getElementById('torre');
function p(el){var r=el.getBoundingClientRect(),t=r.height-innerHeight;return t>0?Math.min(1,Math.max(0,-r.top/t)):0;}
var tick=false;
function draw(){tick=false;
  var doc=document.documentElement,total=doc.scrollHeight-innerHeight;
  rail.style.transform='scaleY('+(total>0?scrollY/total:0)+')';
  var ph=p(hero);hook.style.transform='translate(-50%,'+(-115+ph*215)+'%) rotate('+Math.sin(ph*6)*3+'deg)';
  var pr=p(road),w=track.scrollWidth-innerWidth;if(w>0)track.style.transform='translateX('+(-pr*w)+'px)';
  var pt=p(torre);fls.forEach(function(f,i){f.classList.toggle('on',pt>=(i+1)/fls.length);});
  var d=Math.round(pt*640);num.textContent=String(d).padStart(3,'0');
  phs.forEach(function(li){li.classList.toggle('on',d>=+li.dataset.at);});
}
addEventListener('scroll',function(){if(!tick){tick=true;requestAnimationFrame(draw);}},{passive:true});
addEventListener('resize',draw,{passive:true});
var tw=document.getElementById('tw'),tip=document.getElementById('tip'),dr=document.getElementById('drawer'),
dT=document.getElementById('dTitle'),dI=document.getElementById('dInfo'),open=null;
tw.addEventListener('pointerover',function(e){var c=e.target.closest('.cell');tip.textContent=c?'Nivel '+c.dataset.n:'\\u00a0';});
tw.addEventListener('click',function(e){var c=e.target.closest('.cell');if(!c)return;
  if(open===c){dr.classList.remove('open');c.classList.remove('hot');open=null;return;}
  if(open)open.classList.remove('hot');open=c;c.classList.add('hot');
  var n=+c.dataset.n;dT.textContent='Nivel '+c.dataset.n;
  dI.textContent=(n%3===0?'2':'4')+' viviendas · 2 y 3 dormitorios · desde '+(280+n*4).toLocaleString('es-ES')+'.000 \\u20ac';
  dr.classList.add('open');});
if(rm){fls.forEach(function(f){f.classList.add('on')});num.textContent='640';phs.forEach(function(li){li.classList.add('on')});hook.style.transform='translate(-50%,0)';}
draw();})();
</script></body></html>`;}
async function generateShowcase(row,config,outDir){const slug=slugify(row.name)||'lead';const dir=path.join(outDir,slug);
  await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(path.join(dir,'index.html'),showcaseHtml(row,config),'utf8');
  row.preview_file=path.join(dir,'index.html');return dir;}
async function buildDraftMime(row,config,dir,user){const MailComposer=(await import('nodemailer/lib/mail-composer/index.js')).default;const name=headerSafe(row.name)||'su negocio';
  const body=draft(row,arg('--preview-url',''),config);
  const text=body+'\n\nAdjuntamos el diseño propuesto en HTML (versión escritorio y móvil) y capturas de pantalla.';
  const shot=path.join(dir,'screenshot.png');const hasShot=await fileExists(shot);
  const html=`<div style="font-family:Arial,Helvetica,sans-serif;max-width:620px;color:#1f2937;line-height:1.5">
<p>${escapeHtml(body).replace(/\n{2,}/g,'</p><p>').replace(/\n/g,'<br>')}</p>
${hasShot?'<p><strong>Así se vería su nueva web:</strong></p><img src="cid:preview-desktop" alt="Propuesta de diseño" style="max-width:100%;border:1px solid #e5e7eb;border-radius:10px">':''}
<p style="color:#6b7280;font-size:13px;margin-top:18px">Adjuntamos el diseño completo en HTML (escritorio y móvil) y las capturas para que pueda revisarlo sin compromiso.</p>
</div>`;
  const attachments=[];for(const f of['index.html','mobile.html','screenshot.png','screenshot-mobile.png','favicon.png','seo-web.md']){const p=path.join(dir,f);if(await fileExists(p)){const a={filename:f,path:p};if(f==='screenshot.png')a.cid='preview-desktop';attachments.push(a);}}
  return new MailComposer({from:`"${headerSafe(config.agency_name)||'Tera Dev'}" <${headerSafe(user)}>`,to:validEmail(row.email),subject:`Propuesta de rediseño web para ${name}`,text,html,attachments}).compile().build();}
async function gmailDraftsPath(client){const boxes=await client.list();const box=boxes.find(b=>b.specialUse==='\\Drafts')||boxes.find(b=>/draft|borrador/i.test(b.path));return box?.path;}

// ---- Extras: audit-report, dashboard, publish, track --------------------------
function auditReportHtml(row,config={}){const score=num(row.web_score);const findings=(row.audit_findings||'').split('; ').filter(Boolean).map(humanize);const agency=escapeHtml(config.agency_name||'nuestro estudio');const color=score>=7?'#16a34a':score>=4?'#d97706':'#dc2626';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Auditoría web — ${escapeHtml(row.name||'su negocio')}</title>
<style>body{font-family:system-ui,-apple-system,Arial;max-width:680px;margin:40px auto;padding:0 20px;color:#1f2937;background:#fff}h1{font-size:26px}.score{font-size:64px;font-weight:800;color:${color}}.card{border:1px solid #e5e7eb;border-radius:12px;padding:20px;margin:16px 0}li{margin:8px 0}.muted{color:#6b7280;font-size:13px}.cta{display:inline-block;background:#0f172a;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;margin-top:8px}</style></head><body>
<h1>Auditoría de su presencia web</h1><p class="muted">Preparada por ${agency} para <strong>${escapeHtml(row.name||'su negocio')}</strong> — ${escapeHtml(row.website||'sin sitio web')}</p>
<div class="card" style="text-align:center"><div class="score">${row.website?`${score}/10`:'0/10'}</div><div class="muted">puntuación de señales básicas</div></div>
${findings.length?`<div class="card"><strong>Detectado:</strong><ul>${findings.map(f=>`<li>${escapeHtml(f)}</li>`).join('')}</ul></div>`:''}
<div class="card"><strong>Qué proponemos:</strong><p>${escapeHtml(row.recommended_offer||'Auditoría y propuesta de mejora')}</p>${num(row.rating)>=4?`<p class="muted">Su reputación en Google (${num(row.rating)}/5, ${num(row.reviews)} reseñas) merece una web a la altura.</p>`:''}</div>
<p class="muted">Este informe usa solo señales públicas de su web. Sin compromiso.</p>
${FX_SNIPPET}</body></html>`;}
const ACCENT={Clinic:'#0e7490',CommerceCraft:'#b45309',RetailRidge:'#7c3aed',Aureon:'#1e3a5f',Edinburgh:'#2563eb',Archeon:'#d97706',Flexiweb:'#db2777',Blogify:'#0f766e',Printifix:'#334155',Kelion:'#9333ea',Builder:'#475569'};
function faviconHtml(row){const {tpl}=templateFor(row);const a=ACCENT[tpl]||'#475569';const mono=(headerSafe(row.name)||'SN').split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0]).join('').toUpperCase()||'SN';
  return `<body style="margin:0"><div style="width:512px;height:512px;background:linear-gradient(145deg,${a},#0f172a);border-radius:110px;display:flex;align-items:center;justify-content:center;font-family:Arial;color:#fff;font-size:230px;font-weight:800;letter-spacing:2px">${escapeHtml(mono)}</div></body>`;}
const cityOf=row=>{const parts=String(row.address||'').split(',').map(p=>clean(p)).filter(Boolean);
  for(let i=parts.length-1;i>=0;i--){const p=parts[i].replace(/^\d{4,5}\s*/,'').trim();
    if(!p||/^\d+[a-zA-Z]?$/.test(p))continue;
    if(/^[A-Z0-9]{2,5}\+[A-Z0-9]{2,}/i.test(p))continue;
    if(/\b(bajo|bj|local|piso|planta|izq|dcha?|derecha|izquierda|puerta|pta|esc(alera)?|oficina|nave|entresuelo|duplex|[aá]tico)\b/i.test(p))continue;
    if(/^(calle|c[\/\.]|cl\.|cra\.?|cll\.?|carrer|av\.?d?\.?|avenida|avda|blvd\.?|calz\.?|plaza|pl\.?|pza\.?|passeig|paseo|pº|pje\.?|camino|cam[ií]|ronda|v[ií]a|traves[ií]a|pol[ií]gono|urbanizaci[oó]n|urb\.?)/i.test(p))continue;
    return p;}
  return '';};
function seoWebMd(row){const name=headerSafe(row.name).split('|')[0].trim()||'Su negocio';const cat=(headerSafe(row.category)||'negocio local').toLowerCase();const city=cityOf(row);const local=city?` ${city}`:'';const cap=cat[0].toUpperCase()+cat.slice(1);
  const title=`${name} | ${cap}${city?` en ${city}`:''}`;
  const desc=`${cap}${local}.${num(row.rating)>=4&&num(row.reviews)>=10?` ${num(row.rating)}/5 en Google (${num(row.reviews)} reseñas).`:''} Contacto y reservas${row.phone?`: ${headerSafe(row.phone)}`:' por WhatsApp o formulario'}.`;
  const h1=`${cap}${city?` en ${city}`:''} — ${name}`;
  const kw=[`${cat}${local}`,`mejor ${cat}${city?` de ${city}`:' cerca'}`,`${cat} cerca de mí`,`reservas ${cat}${local}`,`${cat}${local} opiniones`,`${cat} presupuesto${local}`];
  const f=(row.audit_findings||'').toLowerCase();const checks=[];
  if(!row.website)checks.push('- [ ] Crear la web desde cero con esta estructura SEO (title, meta, H1, contenido con keywords).');
  else{if(f.includes('no usa https'))checks.push('- [ ] Migrar a HTTPS — el navegador marca "no seguro" y Google lo penaliza.');
    if(f.includes('sin título'))checks.push('- [ ] Añadir la etiqueta <title> propuesta arriba.');
    if(f.includes('viewport'))checks.push('- [ ] Responsive: meta viewport + diseño mobile-first.');
    if(f.includes('cta')||f.includes('contacto'))checks.push('- [ ] CTA visible sin hacer scroll: botón de WhatsApp/reserva.');
    if(f.includes('contenido escaso'))checks.push('- [ ] Ampliar contenido: una sección por servicio con keywords locales.');
    if(f.includes('lenta'))checks.push('- [ ] Rendimiento: mejorar carga y Core Web Vitals.');
    if(f.includes('redes sociales'))checks.push('- [ ] Enlazar los perfiles sociales desde la web.');
    if(f.includes('reserva'))checks.push('- [ ] Añadir reserva/cita online.');
    if(f.includes('no accesible'))checks.push('- [ ] La web no carga — reconstrucción recomendada.');
    if(!checks.length)checks.push('- [x] Señales técnicas básicas correctas — enfocar en contenido y keywords.');}
  if(!row.gbp_hours||!row.gbp_desc)checks.push('- [ ] Ficha de Google incompleta: horario y descripción con keywords.');
  checks.push('- [ ] Favicon branded (ver favicon.png en esta carpeta).');
  const lines=[`# Propuesta SEO web — ${name}`,`Generado: ${dateStamp()} · SEO local para su sitio web`,'',
    '## Etiqueta <title> propuesta','','```html',`<title>${escapeHtml(title)}</title>`,'```','',
    '## Meta description propuesta','','```html',`<meta name="description" content="${escapeHtml(desc)}">`,'```','',
    `> Meta: máx. ~155 caracteres (${desc.length} usados) · Title: máx. 60-70.`,'',
    '## H1 sugerido','','```',h1,'```','',
    '## Keywords locales','',...kw.map(k=>`- ${k}`),'',
    '## Checklist técnico','',...checks,''];
  return lines.join('\n');}
function dashboardHtml(rows,config={}){const agency=escapeHtml(config.agency_name||'Tera Dev');const json=JSON.stringify(rows).replace(/</g,'\\u003c');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Leads — ${agency}</title>
<style>body{font-family:system-ui;background:#0f172a;color:#e2e8f0;max-width:1100px;margin:30px auto;padding:0 16px}input,select{background:#1e293b;border:1px solid #334155;color:#e2e8f0;padding:8px 12px;border-radius:8px;margin-right:8px}table{width:100%;border-collapse:collapse;margin-top:16px;font-size:14px}td,th{padding:10px;border-bottom:1px solid #334155;text-align:left;vertical-align:top}.A{color:#4ade80}.B{color:#fbbf24}.C{color:#94a3b8}a{color:#38bdf8}</style></head><body>
<h1>Pipeline de leads — ${agency}</h1>
<input id="q" placeholder="Buscar…" oninput="render()"><select id="p" oninput="render()"><option value="">Todas las prioridades</option><option>A</option><option>B</option><option>C</option></select><input id="s" type="number" min="0" max="100" placeholder="score mínimo" style="width:130px" oninput="render()">
<div id="t"></div>
<script>const rows=${json};const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function render(){const q=document.getElementById('q').value.toLowerCase(),p=document.getElementById('p').value,s=Number(document.getElementById('s').value)||0;
const f=rows.filter(r=>(!p||(r.priority||'').startsWith(p))&&Number(r.lead_score||0)>=s&&(!q||JSON.stringify(r).toLowerCase().includes(q)));
document.getElementById('t').innerHTML='<p>'+f.length+' leads</p><table><tr><th>#</th><th>Negocio</th><th>Score</th><th>Oportunidad</th><th>Oferta</th><th>Contacto</th></tr>'+f.map((r,i)=>'<tr><td>'+(i+1)+'</td><td><strong>'+esc(r.name)+'</strong><br><span style="opacity:.6">'+esc(r.category||'')+'</span></td><td class="'+(r.priority||' ')[0]+'">'+esc(r.lead_score)+'</td><td>'+esc(r.opportunity||'')+'</td><td>'+esc(r.recommended_offer||'')+'</td><td>'+(r.email?esc(r.email)+'<br>':'')+esc(r.phone||'')+(r.wa_link?' <a href="'+esc(r.wa_link)+'">wa.me</a>':'')+'</td></tr>').join('')+'</table>';}
render();</script></body></html>`;}
async function buildDashboard(input){const rows=await readCsv(input);const config=await readJson(arg('--config','agency.config.json'));const out=arg('--output','reports/dashboard.html');await fs.mkdir(path.dirname(path.resolve(out)),{recursive:true});await fs.writeFile(out,dashboardHtml(rows,config),'utf8');console.log(`Dashboard con ${rows.length} leads en ${out}`);}
// ---- MinuFlow (SaaS de menús QR y pedidos para restaurantes) + contactos ----
const FOOD_RE=/restaurante|restaurant|bar\b|cafeter|caf[ée]\b|cafe\b|pizzer|hamburgues|burger|comida|food|sushi|pasta|arepera|cachapa|teque|tasca|taberna|parrilla|marisquer|helader|panader|pasteler|taquer|grill|bbq|vegan|vegetarian|brunch|poller|shawarma|cevicher|bistro|fonda|comedor|empanada|sandwich|deli\b|cocina|gastronom|antoj|dulcer|picada|snack|kebab|taco|burrito|cervecer|brew|churrer|kitchen/i;
const isFood=row=>FOOD_RE.test(`${row.category||''} ${row.name||''}`);
const DELIVERY_APPS_RE=/pedidosya|uber ?eats|rappi|glovo|just.?eat|deliveroo|doordash|grubhub|seamless|postmates|talabat|didi.?food|yummy|foodpanda|swiggy|zomato/i;
const OWN_ORDER_RE=/order.?online|online.?order|ordena|haz.?tu.?pedido|pedidos?.?online|gloriafood|covermanager|flipdish|toasttab|square\.site|storekit|lightspeed|chowbus|cloudwaitress|restolabs|minuflow|menuflow/i;
const MENU_LINK_RE=/men[uú]|carta|el-?menu|our-?menu|food-?menu|a-?la-?carta|platos|comidas?|dishes/i;
const QR_MENU_RE=/escanea.{0,60}(c[oó]digo|qr)|qr.{0,40}men[uú]|men[uú].{0,40}qr|men[uú]\s*digital|menudigital|carta.?digital|scan.{0,20}menu|menu\.tiger|qrcode/i;
async function harvestContacts(row,$,baseUrl){
  for(const[key,pat]of[['instagram','instagram'],['facebook','facebook'],['linkedin','linkedin'],['tiktok','tiktok'],['twitter','twitter.com'],['twitter','x.com']])if(!row[key])row[key]=linksFrom($,pat);
  const wa=$('a[href*="wa.me"],a[href*="api.whatsapp"],a[href*="whatsapp"]').first().attr('href')||'';
  if(!row.whatsapp){const m=String(wa).match(/(\d{7,15})/);if(m)row.whatsapp=m[1];}
  if(!row.phone){const tel=$('a[href^="tel:"]').first().attr('href');if(tel)row.phone=clean(tel.replace(/^tel:/i,''));}
  row.email ||= emailFrom($)||emailOf($('body').text());
  if(row.email&&row.whatsapp&&row.phone)return;
  for(const p of['/contacto','/contact','/contact-us','/aviso-legal','/impressum','/politica-de-privacidad','/privacy-policy']){
    if(row.email&&row.whatsapp&&row.phone)break;
    try{const r2=await fetchSafe(new URL(p,baseUrl).href);if(!r2.ok)continue;assertHtml(r2);const $2=load(await readTextLimited(r2));
      row.email ||= emailFrom($2)||emailOf($2('body').text());
      if(!row.whatsapp){const w2=$2('a[href*="wa.me"],a[href*="api.whatsapp"],a[href*="whatsapp"]').first().attr('href')||'';const m2=String(w2).match(/(\d{7,15})/);if(m2)row.whatsapp=m2[1];}
      if(!row.phone){const t2=$2('a[href^="tel:"]').first().attr('href');if(t2)row.phone=clean(t2.replace(/^tel:/i,''));}
    }catch{}}
}
const SOCIAL_SITE_RE=/instagram\.com|facebook\.com|fb\.com|tiktok\.com|twitter\.com|x\.com|youtube\.com|youtu\.be|linkedin\.com|wa\.me|whatsapp\.com|linktr\.ee|beacons\.ai|carrd\.co/i;
async function menuflowAudit(row){
  row.audited_at=dateStamp();row.response_ms='';const findings=[];
  for(const k of['has_menu_online','has_menu_pdf','has_ordering','has_delivery_apps','has_whatsapp','has_qr_menu'])row[k]='';
  // Una URL de red social en "website" no es un sitio: moverla a su plataforma
  if(row.website&&SOCIAL_SITE_RE.test(row.website)){const u=row.website;if(/instagram/i.test(u)&&!row.instagram)row.instagram=u;else if(/facebook|fb\.com/i.test(u)&&!row.facebook)row.facebook=u;else if(/tiktok/i.test(u)&&!row.tiktok)row.tiktok=u;else if(/twitter|x\.com/i.test(u)&&!row.twitter)row.twitter=u;row.website='';}
  if(!isFood(row))findings.push('categoría no gastronómica — verificar encaje');
  if(!row.website){findings.push('sin web ni menú digital');if(row.instagram||row.facebook)findings.push('presencia solo en redes sociales');}
  else{const url=/^https?:\/\//i.test(row.website)?row.website:`https://${row.website}`;const started=Date.now();
    try{const response=await fetchSafe(url);row.response_ms=String(Date.now()-started);if(!response.ok)throw new Error(`HTTP ${response.status}`);assertHtml(response);
      const html=await readTextLimited(response);const $=load(html);const low=html.toLowerCase();row.website=response.url;
      await harvestContacts(row,$,response.url);
      const hrefs=$('a').map((_,a)=>`${$(a).attr('href')||''} ${$(a).text()||''}`).get().join(' ').toLowerCase();
      if(/\.pdf(\?|#|$|["'\s])/i.test(hrefs))row.has_menu_pdf='yes';
      if(MENU_LINK_RE.test(hrefs))row.has_menu_online='yes';
      if(!row.has_menu_online&&!row.has_menu_pdf){for(const p of['/menu','/carta','/la-carta','/el-menu']){try{const r2=await fetchSafe(new URL(p,response.url).href);if(!r2.ok)continue;assertHtml(r2);const h2=(await readTextLimited(r2)).toLowerCase();if(/precio|\$\s?\d|€\s?\d|bs\.?\s?\d|entrada|plato|postre|bebida|men[uú]/.test(h2)){row.has_menu_online='yes';break;}}catch{}}}
      if(DELIVERY_APPS_RE.test(low))row.has_delivery_apps='yes';
      if(OWN_ORDER_RE.test(low))row.has_ordering='yes';
      if(row.whatsapp||/wa\.me|api\.whatsapp|whatsapp/i.test(low))row.has_whatsapp='yes';
      if(QR_MENU_RE.test(low))row.has_qr_menu='yes';
      if(row.has_menu_pdf)findings.push('menú solo en PDF estático');
      if(row.has_menu_online&&!row.has_ordering&&!row.has_delivery_apps)findings.push('menú estático sin pedidos');
      if(!row.has_menu_online&&!row.has_menu_pdf)findings.push('web sin menú visible');
      if(row.has_delivery_apps)findings.push('vende por apps de delivery con comisión');
      if(row.has_whatsapp&&!row.has_ordering&&!row.has_delivery_apps)findings.push('pedidos por WhatsApp manual');
      if(row.has_qr_menu)findings.push('ya usa un menú QR');
      if(row.has_ordering)findings.push('ya tiene pedidos online propios');
      if(!findings.length)findings.push('presencia digital sólida — ofrecer delivery propio sin comisiones');
    }catch(e){findings.push(`web no accesible: ${humanize(e.message)}`);}}
  row.menuflow_findings=findings.join('; ');
  row.lead_score=String(menuflowScore(row));row.priority=priority(num(row.lead_score));
  row.opportunity=findings.filter(f=>!f.startsWith('categoría')).slice(0,3).join('; ')||'Fit a verificar para MinuFlow';
  row.recommended_offer=menuflowOffer(row);
  return row;
}
function menuflowScore(row){
  let s=0;const f=(row.menuflow_findings||'').toLowerCase();
  if(!row.website)s+=30;
  else if(f.includes('web no accesible'))s+=18;
  else if(!yes(row.has_menu_online)&&!yes(row.has_menu_pdf))s+=15;
  if(yes(row.has_menu_pdf))s+=8;
  if(yes(row.has_menu_online)&&!yes(row.has_ordering)&&!yes(row.has_delivery_apps))s+=12;
  if(yes(row.has_whatsapp))s+=8;
  if(yes(row.has_delivery_apps))s+=12;
  if(row.instagram&&!row.website)s+=8;
  if(yes(row.has_qr_menu))s-=10;
  if(yes(row.has_ordering)&&!yes(row.has_delivery_apps))s-=15;
  const reviews=num(row.reviews),rating=num(row.rating);
  if(reviews>=100)s+=12;else if(reviews>=30)s+=8;else if(reviews>=10)s+=4;
  if(rating>=4.5)s+=8;else if(rating>=4)s+=4;
  if(row.phone)s+=5;if(row.email||row.whatsapp)s+=5;
  if(!isFood(row))s=Math.min(s,30);
  return Math.max(0,Math.min(100,Math.round(s)));
}
function menuflowOffer(row){
  if(!isFood(row))return 'MinuFlow: verificar si el negocio es gastronómico antes de contactar';
  if(!row.website)return 'MinuFlow: menú digital QR + pedidos online desde cero';
  const f=(row.menuflow_findings||'').toLowerCase();
  if(f.includes('apps de delivery'))return 'MinuFlow: pedidos propios sin comisiones + menú QR por mesa';
  if(f.includes('whatsapp manual'))return 'MinuFlow: pedidos ordenados en tablero — adiós a chats sueltos';
  if(f.includes('pdf'))return 'MinuFlow: del PDF a un menú vivo — precios al día, platos agotados ocultos';
  if(f.includes('estático sin pedidos'))return 'MinuFlow: menú vivo con QR + pedidos directos a cocina';
  if(f.includes('ya usa un menú qr'))return 'MinuFlow: del QR a pedidos completos — cocina, mesas y delivery';
  if(f.includes('ya tiene pedidos'))return 'MinuFlow: delivery propio sin comisiones ni apps';
  if(f.includes('sin menú')||f.includes('no accesible'))return 'MinuFlow: menú digital QR — su menú online en 48h';
  return 'MinuFlow: menú QR + pedidos en vivo + delivery propio';
}
const mfSite=config=>(headerSafe(config.menuflow_url)||'https://minuflow.web.app').replace(/\/+$/,'');
const mfClause=s=>{s=clean(s);const t=s.toLowerCase();
  if(t.startsWith('sin '))return `aún no tiene ${s.slice(4)}`;
  if(t.startsWith('menú solo en pdf'))return 'su menú sigue siendo un PDF estático';
  if(t.startsWith('menú estático'))return 'su menú es estático y no permite pedidos';
  if(t.startsWith('web sin menú'))return 'su web no muestra el menú';
  if(t.startsWith('vende por apps'))return 'vende por apps de delivery que le cobran comisión';
  if(t.startsWith('pedidos por whatsapp'))return 'sus pedidos entran por WhatsApp suelto, sin tablero';
  if(t.startsWith('web no accesible'))return 'su web no carga';
  if(t.startsWith('presencia solo'))return 'solo tiene presencia en redes sociales';
  if(t.startsWith('presencia digital sólida'))return 'tiene buena presencia pero sin delivery propio';
  if(t.startsWith('ya usa un menú qr'))return 'ya tiene menú QR pero le faltan los pedidos completos';
  if(t.startsWith('ya tiene pedidos'))return 'ya vende online — hay margen que recuperar sin comisiones';
  return s;};
function menuflowDraft(row,config={},step=1){
  const agency=headerSafe(config.agency_name)||'nuestro estudio';const sender=headerSafe(config.sender_name)||'';
  const greeting=sender?`Soy ${sender} de ${agency}.`:`Somos ${agency}.`;
  const site=mfSite(config);const demo=`${site}/demo`;const live=`${site}/r/demo`;const price=headerSafe(config.menuflow_price_from)||'8';
  const name=headerSafe(row.name)||'su restaurante';
  const first=mfClause(humanize(headerSafe(row.opportunity)||'su menú aún no está digitalizado').split('; ')[0]);
  const rep=num(row.rating)>=4.5&&num(row.reviews)>=30?` — ${num(row.rating)}/5 con ${num(row.reviews)} reseñas`:'';
  if(step===2)return `Hola de nuevo. ${greeting} Le escribí hace unos días sobre el menú digital de ${name} — ¿tuvo chance de ver la demo? Armar el menú es gratis; solo se paga si decide activarlo: ${demo}`;
  if(step>=3)return `Hola. Último mensaje de ${agency}: si lo del menú con QR y los pedidos sin comisiones no es prioridad ahora, sin problema — aquí queda la demo por si acaso: ${demo}`;
  return `Hola, ¿qué tal? ${greeting} Vi ${name} en Google Maps${rep} y noté que ${first.charAt(0).toLowerCase()+first.slice(1)}. Tenemos MinuFlow: un menú digital con QR por mesa — el cliente escanea, ve cada plato con foto y precio en $ y Bs a tasa BCV, y pide directo en mesa, para retirar o con delivery propio, sin comisiones por pedido. Cobro por Pago Móvil, transferencia, Zelle o Cashea. Desde $${price}/mes. Un menú real funcionando: ${live} — y pueden armar el suyo gratis en ${demo}. ¿Le preparo una demo con el nombre de ${name}?`;
}
function menuflowWa(row,config={},step=1){
  const agency=headerSafe(config.agency_name)||'nuestro estudio';
  const site=mfSite(config);const demo=`${site}/demo`;const price=headerSafe(config.menuflow_price_from)||'8';
  const name=headerSafe(row.name)||'su restaurante';
  const first=mfClause(humanize(headerSafe(row.opportunity)||'su menú aún no está digitalizado').split('; ')[0]);
  const rep=num(row.rating)>=4.5&&num(row.reviews)>=30?` Veo que en Google tienen ${num(row.rating)}/5 con ${num(row.reviews)} reseñas — hay movimiento que aprovechar.`:'';
  if(step===2)return `Hola de nuevo, de ${agency}. Les escribí sobre el menú digital con QR de ${name} — ¿pudieron ver la demo? ${demo}`;
  if(step>=3)return `Hola, último toque de ${agency}. Si el menú QR no es prioridad ahora, sin problema — quedamos atentos.`;
  return `Hola, buenas. Somos ${agency}. Encontré ${name} en Google Maps y vi que ${first.charAt(0).toLowerCase()+first.slice(1)}.${rep} Tenemos MinuFlow: menú QR por mesa, pedidos directos sin comisiones y precios en $/Bs a tasa BCV — desde $${price}/mes. ¿Les paso la demo? ${demo}`;
}
function menuflowReport(rows,query=''){
  const sorted=[...rows].sort((a,b)=>num(b.lead_score)-num(a.lead_score));
  const f=k=>rows.filter(r=>(r.menuflow_findings||'').includes(k)).length;
  const lines=[`# Informe MinuFlow — restaurantes${query?` — ${query}`:''}`,`Generado: ${new Date().toLocaleString('es-ES')}`,`Total de leads: ${rows.length}`,'','## Resumen','',
    `- Prioridad A: ${rows.filter(r=>r.priority?.startsWith('A')).length}`,`- Prioridad B: ${rows.filter(r=>r.priority?.startsWith('B')).length}`,
    `- Sin web ni menú digital: ${f('sin web ni menú')}`,`- Menú solo en PDF: ${f('PDF')}`,
    `- Con apps de delivery (comisiones): ${f('apps de delivery')}`,`- Pedidos por WhatsApp manual: ${f('WhatsApp manual')}`,
    `- Ya con pedidos online propios: ${f('ya tiene pedidos')}`,`- No gastronómicos (verificar): ${f('no gastronómica')}`,
    '','## Leads recomendados',''];
  for(const [i,r]of sorted.slice(0,20).entries())lines.push(`${i+1}. **${r.name||'Sin nombre'}** — fit ${r.lead_score}/100 — ${r.priority}`,`   - ${r.category||'Categoría no indicada'} · ${r.address||'Dirección no indicada'}`,`   - Señales: ${r.menuflow_findings||'Pendiente'}`,`   - Oferta: ${r.recommended_offer||'MinuFlow'}`,`   - Contacto: ${r.email||r.whatsapp||r.phone||'No encontrado'}`,'');
  return lines.join('\n');
}
// Demo estática del menú digital del lead (pieza de venta, sin tocar Firebase)
const MENU_SETS=[
  {re:/pizzer|pizza/i,cats:[['Pizzas',[['Margarita','8.50'],['Pepperoni','9.90'],['Cuatro quesos','10.50'],['Vegetariana','9.50'],['Napolitana','9.00'],['Calzone','10.00']]],['Bebidas',[['Refresco','1.50'],['Agua','1.00'],['Cerveza','2.50'],['Té helado','2.00']]],['Postres',[['Tiramisú','4.00'],['Panna cotta','3.80']]]]},
  {re:/hamburgues|burger|comida r[aá]pida|fast|sandwich|perro|hot.?dog/i,cats:[['Hamburguesas',[['Clásica','6.50'],['Doble queso','8.90'],['Crispy de pollo','7.50'],['BBQ bacon','9.20'],['Veggie','7.80']]],['Acompañantes',[['Papas fritas','3.00'],['Papas cheddar','4.20'],['Aros de cebolla','3.80'],['Nuggets (6)','4.50']]],['Bebidas',[['Refresco','1.50'],['Malteada','4.50'],['Agua','1.00'],['Limonada','2.50']]]]},
  {re:/sushi|japon|asiatic|chino|thai|ramen/i,cats:[['Rollos',[['California (8)','7.50'],['Philadelphia (8)','8.90'],['Dragón (10)','11.50'],['Tempura (8)','9.00']]],['Entradas',[['Gyozas (5)','4.80'],['Edamame','3.20'],['Sopa miso','2.80'],['Ensalada wakame','4.50']]],['Bebidas',[['Té verde','2.00'],['Refresco','1.50'],['Sake','5.50'],['Agua','1.00']]]]},
  {re:/arepera|cachapa|venezolan|crioll|pabell[oó]n|llaner|patria|empanada/i,cats:[['Arepas',[['Reina pepiada','4.50'],['Pabellón','5.20'],['Dominó','4.00'],['Pelúa','4.80'],['Queso de mano','3.80'],['Catira','4.60']]],['Platos',[['Pabellón criollo','8.50'],['Cachapa con queso','6.00'],['Asado negro','9.00'],['Empanadas (3)','3.50']]],['Bebidas',[['Papelón con limón','1.80'],['Chicha','2.50'],['Café','1.20'],['Malta','1.80']]]]},
  {re:/cafeter|caf[ée]|brunch|desayun|bakery|coffee/i,cats:[['Cafés',[['Espresso','1.50'],['Capuchino','2.80'],['Latte','3.20'],['Mocca','3.50'],['Americano','2.00']]],['Para acompañar',[['Croissant','2.50'],['Tostada de aguacate','4.80'],['Torta del día','3.90'],['Brownie','3.20']]],['Bebidas frías',[['Jugo natural','3.00'],['Frappé','3.80'],['Limonada','2.50'],['Té helado','2.20']]]]},
  {re:/marisquer|marisco|pescad|cevich|ostras|seafood/i,cats:[['Entradas',[['Ceviche','8.50'],['Ostras (6)','12.00'],['Ensalada de pulpo','9.50'],['Croquetas de camarón','6.50']]],['Fuertes',[['Pescado a la plancha','13.50'],['Paella','15.00'],['Camarones al ajillo','12.50'],['Risotto de mariscos','14.00']]],['Bebidas',[['Vino blanco (copa)','4.50'],['Refresco','1.50'],['Agua','1.00'],['Limonada','2.50']]]]},
  {re:/helader|dulcer|pasteler|panader|postre|torta|reposter|ice.?cream/i,cats:[['Dulces',[['Torta de chocolate','3.50'],['Quesillo','3.00'],['Milhojas','3.80'],['Pie de limón','3.50']]],['Helados',[['Copa 2 sabores','3.50'],['Sundae','4.50'],['Cono','2.00'],['Milkshake','4.00']]],['Panadería',[['Cachito','1.80'],['Pan andino','2.20'],['Golfeado','2.50'],['Palmerita','1.50']]]]},
];
const GENERIC_MENU=[['Para empezar',[['Tequeños (5)','4.50'],['Ensalada fresca','5.00'],['Sopa del día','3.80'],['Nachos','4.90']]],['Platos fuertes',[['Plato del chef','9.50'],['Parrilla mixta','12.00'],['Pasta de la casa','8.50'],['Pollo a la plancha','8.90']]],['Postres',[['Postre de la casa','4.00'],['Helado artesanal','3.50'],['Torta del día','3.90']]],['Bebidas',[['Refresco','1.50'],['Agua','1.00'],['Jugo natural','3.00'],['Cerveza','2.50']]]];
function qrSvg(seed){let h=7;for(const c of String(seed))h=(h*31+c.charCodeAt(0))>>>0;const n=25;const rnd=()=>{h=(h*1664525+1013904223)>>>0;return h/4294967296;};let cells='';
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){const f=(x<7&&y<7)||(x>=n-7&&y<7)||(x<7&&y>=n-7);if(!f&&rnd()<0.45)cells+=`M${x} ${y}h1v1h-1z`;}
  const finder=(x,y)=>`<rect x="${x}" y="${y}" width="7" height="7"/><rect x="${x+1}" y="${y+1}" width="5" height="5" fill="#fff"/><rect x="${x+2}" y="${y+2}" width="3" height="3"/>`;
  return `<svg viewBox="0 0 ${n} ${n}" fill="currentColor" aria-hidden="true"><path d="${cells}"/>${finder(0,0)}${finder(n-7,0)}${finder(0,n-7)}</svg>`;}
function menuDemoHtml(row,config={}){
  const site=mfSite(config);const demo=`${site}/demo`;const price=headerSafe(config.menuflow_price_from)||'8';const bcv=num(config.menuflow_bcv_ref)||400;
  const name=escapeHtml(headerSafe(row.name)||'Su Restaurante');const cat=escapeHtml(headerSafe(row.category)||'Restaurante');const city=escapeHtml(cityOf(row));
  const cats=(MENU_SETS.find(s=>s.re.test(`${row.category||''} ${row.name||''}`))||{cats:GENERIC_MENU}).cats;
  const mono=(headerSafe(row.name)||'SR').split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0]).join('').toUpperCase();
  const rep=num(row.rating)>=4?` · ★ ${num(row.rating)} (${num(row.reviews)})`:'';
  const bs=u=>`Bs ${Math.round(num(u)*bcv).toLocaleString('es-VE')}`;
  const chips=cats.map(([c],i)=>`<a href="#c${i}" class="chip${i?'':' on'}">${escapeHtml(c)}</a>`).join('');
  const secs=cats.map(([c,items],i)=>`<h2 id="c${i}">${escapeHtml(c)}</h2><div class="items">${items.map(([n,p])=>`<div class="item"><div><strong>${escapeHtml(n)}</strong><span class="bs">≈ ${bs(p)}</span></div><div class="price"><b>$${escapeHtml(p)}</b><span class="add">+</span></div></div>`).join('')}</div>`).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Menú demo — ${name}</title>
<style>*{box-sizing:border-box;margin:0}body{font-family:system-ui,-apple-system,Arial;background:#0b1220;color:#e2e8f0}.phone{max-width:430px;margin:0 auto;background:#0f172a;min-height:100vh;padding-bottom:32px}
.banner{background:#f59e0b;color:#1c1305;font-size:12px;font-weight:700;text-align:center;padding:8px;letter-spacing:.3px}
header{padding:22px 18px 14px;display:flex;gap:12px;align-items:center}.avatar{width:52px;height:52px;border-radius:14px;background:linear-gradient(145deg,#f59e0b,#b45309);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:20px;color:#fff;flex-shrink:0}
h1{font-size:19px;line-height:1.2}.meta{font-size:12.5px;color:#94a3b8;margin-top:3px}.open{display:inline-block;background:#14532d;color:#86efac;font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;margin-top:6px}
.chips{display:flex;gap:8px;overflow-x:auto;padding:6px 18px 12px;position:sticky;top:0;background:#0f172a;scrollbar-width:none}.chip{flex-shrink:0;padding:7px 14px;border-radius:99px;border:1px solid #334155;color:#cbd5e1;font-size:13px;text-decoration:none}.chip.on{background:#f59e0b;border-color:#f59e0b;color:#1c1305;font-weight:700}
h2{font-size:15px;color:#fbbf24;margin:18px 18px 8px;letter-spacing:.4px;text-transform:uppercase}.items{display:grid;gap:8px;padding:0 18px}
.item{display:flex;justify-content:space-between;align-items:center;background:#1e293b;border:1px solid #2b3a52;border-radius:12px;padding:12px 14px}
.item strong{font-size:14px;display:block}.bs{font-size:11.5px;color:#94a3b8}.price{display:flex;align-items:center;gap:10px}.price b{font-size:15px;color:#fbbf24}
.add{width:28px;height:28px;border-radius:50%;background:#f59e0b;color:#1c1305;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:17px}
.qr-card{margin:26px 18px 0;background:#fff;color:#0f172a;border-radius:16px;padding:18px;display:flex;gap:16px;align-items:center}
.qr-card svg{width:88px;height:88px;flex-shrink:0}.qr-card p{font-size:12.5px;color:#475569;line-height:1.4}.qr-card b{font-size:14px}
.cta{display:block;margin:18px;background:#f59e0b;color:#1c1305;text-align:center;font-weight:800;padding:14px;border-radius:12px;text-decoration:none;font-size:15px}
.foot{text-align:center;font-size:11.5px;color:#64748b;padding:0 18px 8px}.foot a{color:#38bdf8}</style></head><body><div class="phone">
<div class="banner">DEMO — Así se vería el menú digital de ${name} en MinuFlow</div>
<header><div class="avatar">${escapeHtml(mono)}</div><div><h1>${name}</h1><p class="meta">${cat}${city?` · ${city}`:''}${rep}</p><span class="open">Abierto ahora</span></div></header>
<nav class="chips">${chips}</nav>
${secs}
<div class="qr-card">${qrSvg(row.name||'demo')}<p><b>Este QR iría en cada mesa.</b><br>El cliente escanea, ve el menú y pide sin esperar al mesero. Platos agotados y precios siempre al día.</p></div>
<a class="cta" href="${escapeHtml(demo)}">Montar mi menú gratis en MinuFlow →</a>
<p class="foot">MinuFlow · menú QR, pedidos sin comisiones y delivery propio — desde $${escapeHtml(price)}/mes · <a href="${escapeHtml(site)}">${escapeHtml(site.replace(/^https?:\/\//,''))}</a></p>
</div>${FX_SNIPPET}</body></html>`;
}
const targetsOf=rows=>{const start=Math.max(0,Number(arg('--start','0'))||0);return arg('--limit','')?rows.slice(start,start+Number(arg('--limit'))):(process.argv.includes('--index')?rows.slice(Number(arg('--index','0')),Number(arg('--index','0'))+1):rows.slice(start));};
function help(){console.log(`Uso comercial:\n  node teradev-web.mjs setup\n  node teradev-web.mjs pipeline "dentistas" "Madrid" --limit 30 --designs 10   (TODO EN UNO: search → audit → qualify → informe → diseños Stitch)\n  node teradev-web.mjs search "dentistas" "Madrid" --limit 30 --output data/leads.csv\n  node teradev-web.mjs audit data/leads.csv --output data/audit.csv\n  node teradev-web.mjs qualify data/audit.csv --output data/priorizados.csv\n  node teradev-web.mjs report data/priorizados.csv --output reports/informe.md --query "dentistas Madrid"\n  node teradev-web.mjs draft data/priorizados.csv --index 0 --config agency.config.json --preview-url https://tu-preview.example --output drafts/mensaje.md\n  node teradev-web.mjs preview data/priorizados.csv --index 0 --output previews/   (requiere STITCH_API_KEY; no duplica proyectos — --force regenera; --cinematic = estilo scroll cinematográfico, automático en constructoras)
  node teradev-web.mjs showcase data/priorizados.csv --index 0 --output previews/   (web scroll-driven animada para constructoras — sin Stitch ni plantillas externas; --force para otras categorías)
  node teradev-web.mjs redesign https://negocio.com   (rediseña una web existente con Stitch y la publica de una vez; --no-deploy para no publicar)\n  node teradev-web.mjs gmail-drafts data/priorizados.csv --limit 10 --dry-run      (o sin --dry-run: crea borradores en Gmail, requiere gmail_app_password)
  node teradev-web.mjs whatsapp data/priorizados.csv --output data/whatsapp.csv --cc 34   (enlaces wa.me + mensaje corto — envío manual)
  node teradev-web.mjs screenshot data/priorizados.csv --limit 10   (captura la web actual de cada lead en previews/<nombre>/actual.png)
  node teradev-web.mjs favicon data/priorizados.csv --limit 10   (icono branded de la web → previews/<nombre>/favicon.png)
  node teradev-web.mjs seo-plan data/priorizados.csv --limit 10   (propuesta SEO web: title/meta/H1/keywords → previews/<nombre>/seo-web.md)
  node teradev-web.mjs publish data/priorizados.csv [--deploy]   (índice + preview_url en CSV; --deploy sube previews/ a Firebase → teradevs-web.web.app)
  node teradev-web.mjs audit-report data/priorizados.csv --limit 10   (informe HTML branded por lead → reports/clientes/)
  node teradev-web.mjs dashboard data/priorizados.csv   (panel HTML local con filtros → reports/dashboard.html)
  node teradev-web.mjs track --add data/priorizados.csv   (pipeline CRM en data/pipeline.csv; --mark N --status X --note "…")
  node teradev-web.mjs contacts data/priorizados.csv --output data/contactos.csv   (extracción profunda: email, tel, WhatsApp, TikTok, X — sirve para ambas ofertas)

  MinuFlow (SaaS de menús QR para restaurantes):
  node teradev-web.mjs menuflow-pipeline "restaurantes" "Barquisimeto" --limit 30 --demos 10   (TODO EN UNO: search → auditoría gastronómica → informe → demos de menú)
  node teradev-web.mjs menuflow-audit data/leads.csv --output data/menuflow.csv [--start N --limit N]   (fit MinuFlow: menú, pedidos, apps de delivery, WhatsApp, QR)
  node teradev-web.mjs menuflow-report data/menuflow.csv --output reports/menuflow.md
  node teradev-web.mjs menuflow-demo data/menuflow.csv --limit 10   (demo de su menú digital → previews/<nombre>/menu.html)
  node teradev-web.mjs menuflow-draft data/menuflow.csv --index 0 [--step 2|3] [--output drafts/menuflow.md]
  node teradev-web.mjs menuflow-whatsapp data/menuflow.csv --output data/wa-menuflow.csv --cc 58

  --step 1|2|3 en draft/whatsapp = mensaje inicial / follow-up día 4 / cierre día 10`);}

await loadEnv();
const command=process.argv[2];
try{if(command==='setup'){const major=Number(process.versions.node.split('.')[0]);let browser='no instalado — ejecuta: npx playwright install chromium';try{const b=await chromium.launch();await b.close();browser='OK';}catch{}console.log(`Node.js ${process.version}: ${major>=18?'OK':'requiere Node 18+ — actualiza'}\nScript local: OK\nChromium/Playwright: ${browser}\nSecretos: variables de entorno o .env (ver .env.example)\nModo agencia web: scoring, auditoría y priorización activos.\nNo usa API de Claude, Gemini ni requiere suscripción.`);}
else if(command==='search'){const [q,loc]=positionals();if(!q||!loc)throw new Error('Uso: node teradev-web.mjs search "<categoría>" "<ciudad>" --limit 30 --output data/leads.csv');const rows=await searchMaps(q,loc,Number(arg('--limit','20')));const out=arg('--output','results.csv');await writeCsv(out,rows);console.log(`Guardados y calificados ${rows.length} leads en ${out}`);}
else if(command==='pipeline'){const [q,loc]=positionals();if(!q||!loc)throw new Error('Uso: node teradev-web.mjs pipeline "<categoría>" "<ciudad>" --limit 30 [--designs 10] [--output data/leads.csv]');const config=await readJson(arg('--config','agency.config.json'));const out=arg('--output','data/leads.csv');const outPrev=arg('--previews','previews');
  const rows=await searchMaps(q,loc,Number(arg('--limit','20')));await writeCsv(out,rows);console.log(`✔ ${rows.length} leads en ${out}`);
  const audited=await mapLimit(rows,4,async r=>{const done=await audit(r);console.log(`Auditado ${done.name||done.website||'lead'} — web_score ${done.web_score}`);return done;});await writeCsv(out,audited);console.log('✔ Auditoría completa');
  const sorted=audited.map(qualify).sort((a,b)=>num(b.lead_score)-num(a.lead_score));await writeCsv(out,sorted);console.log('✔ Leads priorizados');
  await fs.mkdir('reports',{recursive:true});await fs.writeFile(path.join('reports','informe.md'),report(sorted,`${q} ${loc}`),'utf8');console.log('✔ Informe en reports/informe.md');
  const nDesigns=Number(arg('--designs','10'));const key=secret(config,'stitch_api_key','STITCH_API_KEY');
  if(!key)console.log('Sin STITCH_API_KEY — saltando diseños (añade la key y corre "preview").');
  else{process.env.STITCH_API_KEY=key;const S={st:await makeStitch()};const failed=await genPreviews(S,'',sorted.slice(0,nDesigns),config,outPrev);await writeCsv(out,sorted);console.log(`✔ ${Math.max(0,nDesigns-failed)} diseño(s) en ${outPrev}/`);}
  console.log(`\nPipeline completo → CSV: ${out} · informe: reports/informe.md · diseños: ${outPrev}/`);}
else if(command==='audit'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs audit <leads.csv> --output audit.csv [--start N --limit N]');const rows=await readCsv(input);const start=Math.max(0,Number(arg('--start','0'))||0);const end=arg('--limit','')?Math.min(rows.length,start+Number(arg('--limit'))):rows.length;const slice=rows.slice(start,end);const audited=await mapLimit(slice,4,async r=>{const done=await audit(r);console.log(`Auditado ${done.name||done.website||'lead'} — web_score ${done.web_score}`);return done;});for(let i=0;i<audited.length;i++)rows[start+i]=audited[i];const out=arg('--output','audited.csv');await writeCsv(out,rows);console.log(`Auditados ${audited.length} leads (filas ${start}–${end}) en ${out}`);}
else if(command==='qualify'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs qualify <audit.csv> --output priorizados.csv');const rows=(await readCsv(input)).map(qualify).sort((a,b)=>num(b.lead_score)-num(a.lead_score));const out=arg('--output','prioritized.csv');await writeCsv(out,rows);console.log(`Priorizados ${rows.length} leads en ${out}`);}
else if(command==='report'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs report <priorizados.csv> --output informe.md');const rows=await readCsv(input);const out=arg('--output','report.md');await fs.mkdir(path.dirname(path.resolve(out)),{recursive:true});await fs.writeFile(out,report(rows,arg('--query','')),'utf8');console.log(`Informe comercial creado en ${out}`);}
else if(command==='draft'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs draft <priorizados.csv> --index 0');const rows=await readCsv(input);const i=Number(arg('--index','0'));if(!rows[i])throw new Error('Índice fuera de rango');const config=await readJson(arg('--config','agency.config.json'));const text=draft(rows[i],arg('--preview-url',''),config,Number(arg('--step','1'))||1);const out=arg('--output','');if(out){await fs.mkdir(path.dirname(path.resolve(out)),{recursive:true});await fs.writeFile(out,text+'\n','utf8');console.log(`Borrador guardado en ${out}`);}else console.log(text);}
else if(command==='preview'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs preview <priorizados.csv> [--index 0 | --limit N] [--output previews] [--project <id>]');const rows=await readCsv(input);if(!rows.length)throw new Error('CSV sin filas');const config=await readJson(arg('--config','agency.config.json'));const key=secret(config,'stitch_api_key','STITCH_API_KEY');if(!key)throw new Error('Falta STITCH_API_KEY — créala en stitch.withgoogle.com → Settings → API key, y expórtala o añade "stitch_api_key" a agency.config.json');process.env.STITCH_API_KEY=key;const fixedId=arg('--project','');const limit=arg('--limit','');const start=Number(arg('--start','0'));const idx=Number(arg('--index','0'));const targets=limit?rows.slice(start,start+Number(limit)):rows.slice(idx,idx+1);if(!targets.length)throw new Error('Índice fuera de rango');const outDir=arg('--output','previews');const S={st:await makeStitch()};const failed=await genPreviews(S,fixedId,targets,config,outDir);if(failed)console.log(`⚠ ${failed} diseño(s) fallaron — reintenta con --start`);await writeCsv(input,rows);console.log(`${targets.length} diseño(s) generado(s) en ${outDir}/ — columna preview_file actualizada en ${input}`);}
else if(command==='showcase'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs showcase <priorizados.csv> [--index N | --start N --limit N] [--output previews] [--force]');const rows=await readCsv(input);const config=await readJson(arg('--config','agency.config.json'));const start=Math.max(0,Number(arg('--start','0'))||0);const targets=arg('--limit','')?rows.slice(start,start+Number(arg('--limit'))):(process.argv.includes('--index')?rows.slice(Number(arg('--index','0')),Number(arg('--index','0'))+1):rows.slice(start));if(!targets.length)throw new Error('Índice fuera de rango');const outDir=arg('--output','previews');const force=process.argv.includes('--force');let n=0;
  for(const row of targets){if(!force&&!isConstruction(row)){console.log(`  Saltando ${row.name||'lead'}: no es constructora/inmobiliaria (usa --force)`);continue;}try{const dir=await generateShowcase(row,config,outDir);n++;console.log(`  Showcase: ${row.name||'lead'} → ${dir}`);}catch(e){console.log(`  ✗ ${row.name||'lead'}: ${String(e.message||e).slice(0,120)}`);}}
  await writeCsv(input,rows);console.log(`${n} web(s) showcase en ${outDir}/ — columna preview_file actualizada en ${input}`);}
else if(command==='gmail-drafts'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs gmail-drafts <priorizados.csv> [--index N | --start N --limit N] [--dry-run]');const rows=await readCsv(input);const config=await readJson(arg('--config','agency.config.json'));const user=process.env.GMAIL_USER||config.gmail_user||config.agency_email;const pass=secret(config,'gmail_app_password','GMAIL_APP_PASSWORD');const dry=process.argv.includes('--dry-run');
  const limit=arg('--limit','');const start=Number(arg('--start','0'));const idx=Number(arg('--index','0'));const targets=limit?rows.slice(start,start+Number(limit)):rows.slice(idx,idx+1);if(!targets.length)throw new Error('Índice fuera de rango');const outDir=arg('--output','previews');
  if(!dry&&!pass)throw new Error('Falta "gmail_app_password" en agency.config.json — genera una en myaccount.google.com/apppasswords (requiere verificación en 2 pasos activada)');
  let client=null,draftsPath=null;if(!dry){const {ImapFlow}=await import('imapflow');client=new ImapFlow({host:'imap.gmail.com',port:993,secure:true,auth:{user,pass},logger:false,tls:{minVersion:'TLSv1.2'}});await client.connect();draftsPath=await gmailDraftsPath(client);if(!draftsPath)throw new Error('No encontré la carpeta de Borradores en Gmail');}
  let n=0;for(const row of targets){const slug=slugify(row.name)||'lead';const dir=path.join(outDir,slug);if(!await fileExists(path.join(dir,'index.html'))&&!await fileExists(path.join(dir,'screenshot.png'))){console.log(`  Saltando ${row.name}: sin diseño en ${dir}`);continue;}const raw=await buildDraftMime(row,config,dir,user);if(dry){await fs.mkdir('drafts',{recursive:true});await fs.writeFile(path.join('drafts',`${slug}.eml`),raw);}else await client.append(draftsPath,raw,['\\Draft','\\Seen']);row.draft_created='yes';n++;console.log(`  Borrador creado: ${row.name}`);}
  if(client)await client.logout();await writeCsv(input,rows);console.log(`${n} borrador(es) ${dry?'generados como .eml en drafts/':'creados en Gmail → Borradores'}`);}
else if(command==='whatsapp'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs whatsapp <priorizados.csv> --output data/whatsapp.csv [--cc 34] [--start N --limit N | --index N]');const rows=await readCsv(input);const config=await readJson(arg('--config','agency.config.json'));const cc=arg('--cc','');const start=Math.max(0,Number(arg('--start','0'))||0);const targets=arg('--limit','')?rows.slice(start,start+Number(arg('--limit'))):(process.argv.includes('--index')?rows.slice(Number(arg('--index','0')),Number(arg('--index','0'))+1):rows.slice(start));const list=[];for(const row of targets){const d=waDigits(row.whatsapp||row.phone,cc);if(!d){console.log(`  Saltando ${row.name||'lead'}: sin teléfono`);continue;}const message=waMessage(row,config,Number(arg('--step','1'))||1);list.push({name:row.name,phone:d,category:row.category||'',lead_score:row.lead_score||'',priority:row.priority||'',wa_link:`https://wa.me/${d}?text=${encodeURIComponent(message)}`,message});}const outFile=arg('--output','data/whatsapp.csv');await writeCsv(outFile,list);console.log(`${list.length} mensaje(s) WhatsApp en ${outFile} — abre cada wa_link, revisa y envía manualmente`);}
else if(command==='screenshot'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs screenshot <csv> [--index N | --start N --limit N] [--output previews]');const rows=await readCsv(input);const start=Math.max(0,Number(arg('--start','0'))||0);const targets=arg('--limit','')?rows.slice(start,start+Number(arg('--limit'))):(process.argv.includes('--index')?rows.slice(Number(arg('--index','0')),Number(arg('--index','0'))+1):rows.slice(start));const outDir=arg('--output','previews');const browser=await chromium.launch({args:['--disable-extensions']});const page=await browser.newPage({viewport:{width:1440,height:900}});
  for(const row of targets){if(!row.website){console.log(`  Saltando ${row.name||'lead'}: sin web`);continue;}try{await assertPublicUrl(row.website);await page.goto(row.website,{waitUntil:'domcontentloaded',timeout:20000});await page.waitForTimeout(2500);const dir=path.join(outDir,slugify(row.name)||'lead');await fs.mkdir(dir,{recursive:true});await page.screenshot({path:path.join(dir,'actual.png')});console.log(`  Captura: ${row.name}`);}catch(e){console.log(`  ✗ ${row.name||'lead'}: ${String(e.message||e).slice(0,80)}`);}}
  await browser.close();console.log(`Capturas en ${outDir}/<nombre>/actual.png`);}
else if(command==='redesign'){const url=positionals()[0]||arg('--url','');if(!url)throw new Error('Uso: node teradev-web.mjs redesign <url> [--no-deploy]');
  await assertPublicUrl(url);const config=await readJson(arg('--config','agency.config.json'));
  const row={website:url,name:'',category:'',address:'',phone:'',email:'',rating:'',reviews:'',source_url:url,notes:''};
  try{const r=await fetchSafe(url,{headers:{'user-agent':UA}});if(r.ok){assertHtml(r);const $=load(await readTextLimited(r));
    row.name=clean($('meta[property="og:site_name"]').attr('content')||'')||clean($('h1').first().text())||clean(($('title').first().text()||'').split(/[|\-–—:·]/)[0]);
    row.notes=clean($('meta[name="description"]').attr('content')||$('meta[property="og:description"]').attr('content')||'').slice(0,200);}}catch(e){console.log(`  (sin extraer datos del sitio: ${String(e.message||e).slice(0,80)})`);}
  if(!row.name)row.name=url.replace(/^https?:\/\//i,'').replace(/^www\./,'').split('/')[0].split('.')[0];
  console.log(`Rediseñando ${row.name} (${url})…`);
  const st=await makeStitch();await previewLead(await projectForLead(st,row),row,config,'previews');
  if(!process.argv.includes('--no-deploy')){console.log('Publicando…');const {spawn}=await import('node:child_process');
    await new Promise(res=>{const c=spawn(process.execPath,[fileURLToPath(import.meta.url),'publish','--deploy'],{stdio:'inherit'});c.on('close',res);c.on('error',res);});
    const domain=(config.preview_domain||'').replace(/\/+$/,'');console.log(domain?`Publicado → ${domain}/${slugify(row.name)}/`:`Rediseño en previews/${slugify(row.name)}`);}}
else if(command==='publish'){const input=positionals()[0];const outDir=arg('--output','previews');const config=await readJson(arg('--config','agency.config.json'));const domain=(arg('--domain','')||config.preview_domain||'').replace(/\/+$/,'');
  const dirs=await fs.readdir(outDir).catch(()=>[]);const items=[];
  for(const d of dirs){const dd=path.join(outDir,d);if(!(await fs.stat(dd).catch(()=>null))?.isDirectory())continue;
    if(!await fileExists(path.join(dd,'index.html'))){
      const files=(await fs.readdir(dd)).filter(f=>/\.(html|png|jpe?g|webp)$/i.test(f)&&f!=='index.html');
      if(!files.length)continue;
      await fs.writeFile(path.join(dd,'index.html'),`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(d)}</title><style>body{font-family:system-ui;max-width:640px;margin:40px auto;padding:0 20px;background:#0f172a;color:#e2e8f0}a{color:#38bdf8}li{margin:10px 0}</style></head><body><h1>${escapeHtml(d)}</h1><ul>${files.map(f=>`<li><a href="./${encodeURIComponent(f)}">${escapeHtml(f)}</a></li>`).join('')}</ul></body></html>`,'utf8');
    }
    items.push(d);}
  if(items.length>=20){const aged=[];for(const d of items){const st=await fs.stat(path.join(outDir,d)).catch(()=>null);aged.push({d,t:st?st.mtimeMs:0});}
    aged.sort((a,b)=>a.t-b.t);const doomed=new Set(aged.slice(0,10).map(x=>x.d));
    for(const d of doomed)await fs.rm(path.join(outDir,d),{recursive:true,force:true});
    for(let i=items.length-1;i>=0;i--)if(doomed.has(items[i]))items.splice(i,1);
    console.log(`Limpieza automática: ${doomed.size} previews antiguos eliminados — quedan ${items.length}`);}
  const kitRoot=path.dirname(fileURLToPath(import.meta.url));const sibDir='teradev-social-kit';
  const [tpl,specsRaw,csvFiles,sibCsv,sibCfg,sibDirs]=await Promise.all([fs.readFile(path.join(kitRoot,'..','panel-page.html'),'utf8').catch(()=>null),fs.readFile(path.join(kitRoot,'..','panel-specs.json'),'utf8').catch(()=>null),fs.readdir('data').catch(()=>[]),fs.readdir(path.join(kitRoot,'..',sibDir,'data')).catch(()=>[]),readJson(path.join(kitRoot,'..',sibDir,'agency.config.json')).catch(()=>({})),fs.readdir(path.join(kitRoot,'..',sibDir,'previews')).catch(()=>[])]);
  const sibDomain=(sibCfg.preview_domain||'').replace(/\/+$/,'');const sibItems=[];
  for(const d of sibDirs){const dd=path.join(kitRoot,'..',sibDir,'previews',d);if(!(await fs.stat(dd).catch(()=>null))?.isDirectory()||!await fileExists(path.join(dd,'index.html')))continue;sibItems.push(d);}
  const allItems=items.map(d=>({slug:d,url:'./'+encodeURIComponent(d)+'/',kit:'web'})).concat(sibDomain?sibItems.map(d=>({slug:d,url:sibDomain+'/'+encodeURIComponent(d)+'/',kit:'social'})):[]);
  const safeJson=o=>JSON.stringify(o).replace(/</g,'\\u003c');
  const index=tpl&&specsRaw?injectFx(tpl.replaceAll('{{KIT}}','web').replaceAll('{{SCRIPT}}','teradev-web.mjs').replaceAll('{{AGENCY}}',escapeHtml(config.agency_name||'Tera Dev')).replace('{{SPECS}}',safeJson(JSON.parse(specsRaw))).replace('{{CSVS}}',safeJson({web:csvFiles.filter(f=>f.endsWith('.csv')),social:sibCsv.filter(f=>f.endsWith('.csv'))})).replace('{{ITEMS}}',safeJson(allItems)))
    :`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Previews — ${escapeHtml(config.agency_name||'Tera Dev')}</title><style>body{font-family:system-ui;max-width:760px;margin:40px auto;padding:0 20px;background:#0f172a;color:#e2e8f0}a{color:#38bdf8}li{margin:10px 0}</style></head><body><h1>Previews de clientes</h1><ul>${items.map(d=>`<li><a href="./${d}/">${escapeHtml(d)}</a></li>`).join('')}</ul></body></html>`;
  await fs.mkdir(outDir,{recursive:true});await fs.writeFile(path.join(outDir,'index.html'),index,'utf8');
  if(domain&&input){const rows=await readCsv(input);for(const row of rows){const s=slugify(row.name);if(items.includes(s))row.preview_url=`${domain}/${s}/`;else if(row.preview_url)row.preview_url='';}await writeCsv(input,rows);console.log(`Columna preview_url actualizada en ${input}`);}
  console.log(`Índice creado en ${outDir}/index.html (${items.length} previews)`);
  if(process.argv.includes('--deploy')){const {execFile}=await import('node:child_process');const {promisify}=await import('node:util');const fb=process.platform==='win32'?'firebase.cmd':'firebase';
    try{const {stdout,stderr}=await promisify(execFile)(fb,['deploy','--only','hosting'],{timeout:300000,shell:true});console.log(String(stdout||stderr).slice(-800));console.log(`Publicado → ${domain||'Firebase Hosting'}`);}
    catch(e){console.log(`Deploy manual: firebase deploy --only hosting\n(${String(e.message||e).slice(0,160)})`);}}}
else if(command==='audit-report'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs audit-report <priorizados.csv> [--index N | --start N --limit N] [--output reports/clientes]');const rows=await readCsv(input);const config=await readJson(arg('--config','agency.config.json'));const start=Math.max(0,Number(arg('--start','0'))||0);const targets=arg('--limit','')?rows.slice(start,start+Number(arg('--limit'))):(process.argv.includes('--index')?rows.slice(Number(arg('--index','0')),Number(arg('--index','0'))+1):rows.slice(start));const outDir=arg('--output','reports/clientes');let n=0;for(const row of targets){await fs.mkdir(outDir,{recursive:true});const f=path.join(outDir,`${slugify(row.name)||'lead'}.html`);await fs.writeFile(f,auditReportHtml(row,config),'utf8');n++;console.log(`  ${f}`);}console.log(`${n} informe(s) de cliente en ${outDir}/`);}
else if(command==='favicon'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs favicon <priorizados.csv> [--index N | --start N --limit N] [--output previews]');const rows=await readCsv(input);const start=Math.max(0,Number(arg('--start','0'))||0);const targets=arg('--limit','')?rows.slice(start,start+Number(arg('--limit'))):(process.argv.includes('--index')?rows.slice(Number(arg('--index','0')),Number(arg('--index','0'))+1):rows.slice(start));const outDir=arg('--output','previews');const browser=await chromium.launch();const page=await browser.newPage({viewport:{width:512,height:512}});
  for(const row of targets){const dir=path.join(outDir,slugify(row.name)||'lead');await fs.mkdir(dir,{recursive:true});try{await page.setContent(`<!doctype html><html>${faviconHtml(row)}</html>`);await page.screenshot({path:path.join(dir,'favicon.png'),type:'png',omitBackground:true});console.log(`  ${row.name||'lead'} → favicon.png`);}catch(e){console.log(`  favicon falló para ${row.name}: ${String(e.message||e).slice(0,60)}`);}}
  await browser.close();console.log(`Favicons en ${outDir}/<nombre>/favicon.png`);}
else if(command==='seo-plan'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs seo-plan <priorizados.csv> [--index N | --start N --limit N] [--output previews]');const rows=await readCsv(input);const start=Math.max(0,Number(arg('--start','0'))||0);const targets=arg('--limit','')?rows.slice(start,start+Number(arg('--limit'))):(process.argv.includes('--index')?rows.slice(Number(arg('--index','0')),Number(arg('--index','0'))+1):rows.slice(start));const outDir=arg('--output','previews');let n=0;for(const row of targets){const dir=path.join(outDir,slugify(row.name)||'lead');await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'seo-web.md'),seoWebMd(row),'utf8');n++;}console.log(`${n} propuesta(s) SEO web en ${outDir}/<nombre>/seo-web.md`);}
else if(command==='dashboard'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs dashboard <csv> [--output reports/dashboard.html]');await buildDashboard(input);}
else if(command==='track'){const pf=arg('--file','data/pipeline.csv');let pipe=await fileExists(pf)?await readCsv(pf):[];const key=r=>`${(r.name||'').toLowerCase().trim()}|${(r.phone||'').replace(/\D/g,'')}`;
  const addFile=arg('--add','');if(addFile){const leads=await readCsv(addFile);const have=new Set(pipe.map(key));let n=0;for(const l of leads){if(have.has(key(l)))continue;pipe.push({name:l.name,phone:l.phone,email:l.email,category:l.category||'',priority:l.priority||'',lead_score:l.lead_score||'',offer:l.recommended_offer||'',status:'nuevo',last_touch:'',next_follow:'',notes:''});n++;}console.log(`${n} lead(s) añadidos al pipeline`);}
  const mi=arg('--mark','');if(mi!==''){const i=Number(mi);if(!pipe[i])throw new Error('Índice fuera de rango');const st=arg('--status','');if(!/^(nuevo|contactado|respondio|propuesta|ganado|perdido)$/.test(st))throw new Error('--status: nuevo|contactado|respondio|propuesta|ganado|perdido');pipe[i].status=st;pipe[i].last_touch=dateStamp();const days={contactado:4,respondio:2,propuesta:7}[st];const d=new Date();d.setDate(d.getDate()+(days||0));pipe[i].next_follow=days?d.toISOString().slice(0,10):'';console.log(`${pipe[i].name} → ${st} (próximo follow-up: ${pipe[i].next_follow||'—'})`);}
  const note=arg('--note','');if(mi!==''&&note)pipe[Number(mi)].notes=note;
  const today=dateStamp();const due=pipe.map((r,i)=>({...r,i})).filter(r=>r.next_follow&&r.next_follow<=today);console.log(`Pipeline: ${pipe.length} leads — ${due.length} follow-up(s) pendientes hoy`);for(const r of due.slice(0,20))console.log(`  [${r.i}] ${r.name} — ${r.status} — ${r.phone||r.email||'sin contacto'} — ${r.offer||''}`);
  await writeCsv(pf,pipe);}
else if(command==='contacts'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs contacts <csv> --output contactos.csv [--start N --limit N]');const rows=await readCsv(input);const start=Math.max(0,Number(arg('--start','0'))||0);const end=arg('--limit','')?Math.min(rows.length,start+Number(arg('--limit'))):rows.length;const slice=rows.slice(start,end);
  const done=await mapLimit(slice,4,async r=>{if(!r.website)return r;const url=/^https?:\/\//i.test(r.website)?r.website:`https://${r.website}`;try{const response=await fetchSafe(url);if(!response.ok)throw new Error(`HTTP ${response.status}`);assertHtml(response);const $=load(await readTextLimited(response));await harvestContacts(r,$,response.url);console.log(`${r.name||r.website}: ${r.email||'sin email'} · ${r.phone||'sin tel'} · ${r.whatsapp?'WA '+r.whatsapp:'sin WA'}`);}catch(e){console.log(`  ✗ ${r.name||url}: ${String(e.message||e).slice(0,80)}`);}return r;});
  for(let i=0;i<done.length;i++)rows[start+i]=done[i];const out=arg('--output','contactos.csv');await writeCsv(out,rows);console.log(`Contactos extraídos de ${done.length} leads (filas ${start}–${end}) en ${out}`);}
else if(command==='menuflow-audit'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs menuflow-audit <leads.csv> --output menuflow.csv [--start N --limit N]');const rows=await readCsv(input);const start=Math.max(0,Number(arg('--start','0'))||0);const end=arg('--limit','')?Math.min(rows.length,start+Number(arg('--limit'))):rows.length;const slice=rows.slice(start,end);const audited=await mapLimit(slice,4,async r=>{const done=await menuflowAudit(r);console.log(`Auditado ${done.name||done.website||'lead'} — fit MinuFlow ${done.lead_score}`);return done;});for(let i=0;i<audited.length;i++)rows[start+i]=audited[i];const out=arg('--output','menuflow.csv');await writeCsv(out,rows);console.log(`Auditados ${audited.length} leads para MinuFlow (filas ${start}–${end}) en ${out}`);}
else if(command==='menuflow-pipeline'){const [q,loc]=positionals();if(!q||!loc)throw new Error('Uso: node teradev-web.mjs menuflow-pipeline "<categoría>" "<ciudad>" --limit 30 [--demos 10] [--output data/menuflow-leads.csv]');const config=await readJson(arg('--config','agency.config.json'));const out=arg('--output','data/menuflow-leads.csv');const outPrev=arg('--previews','previews');
  const rows=await searchMaps(q,loc,Number(arg('--limit','20')));await writeCsv(out,rows);console.log(`✔ ${rows.length} leads en ${out}`);
  const audited=await mapLimit(rows,4,async r=>{const done=await menuflowAudit(r);console.log(`Auditado ${done.name||done.website||'lead'} — fit ${done.lead_score}`);return done;});audited.sort((a,b)=>num(b.lead_score)-num(a.lead_score));await writeCsv(out,audited);console.log('✔ Leads priorizados para MinuFlow');
  await fs.mkdir('reports',{recursive:true});await fs.writeFile(path.join('reports','menuflow-informe.md'),menuflowReport(audited,`${q} ${loc}`),'utf8');console.log('✔ Informe en reports/menuflow-informe.md');
  const nDemos=Number(arg('--demos','10'));let d=0;for(const row of audited.filter(isFood).slice(0,nDemos)){try{const dir=path.join(outPrev,slugify(row.name)||'lead');await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'menu.html'),menuDemoHtml(row,config),'utf8');row.menu_demo=path.join(dir,'menu.html');d++;}catch(e){console.log(`  ✗ demo ${row.name}: ${String(e.message||e).slice(0,80)}`);}}
  await writeCsv(out,audited);console.log(`✔ ${d} demo(s) de menú en ${outPrev}/<nombre>/menu.html`);
  console.log(`\nPipeline MinuFlow completo → CSV: ${out} · informe: reports/menuflow-informe.md · demos: ${outPrev}/`);}
else if(command==='menuflow-report'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs menuflow-report <menuflow.csv> --output informe.md');const rows=await readCsv(input);const out=arg('--output','menuflow-informe.md');await fs.mkdir(path.dirname(path.resolve(out)),{recursive:true});await fs.writeFile(out,menuflowReport(rows,arg('--query','')),'utf8');console.log(`Informe MinuFlow creado en ${out}`);}
else if(command==='menuflow-demo'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs menuflow-demo <menuflow.csv> [--index N | --start N --limit N] [--output previews]');const rows=await readCsv(input);const config=await readJson(arg('--config','agency.config.json'));const targets=targetsOf(rows);if(!targets.length)throw new Error('Índice fuera de rango');const outDir=arg('--output','previews');let n=0;
  for(const row of targets){const dir=path.join(outDir,slugify(row.name)||'lead');await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'menu.html'),menuDemoHtml(row,config),'utf8');row.menu_demo=path.join(dir,'menu.html');n++;console.log(`  ${row.name||'lead'} → ${dir}/menu.html`);}
  await writeCsv(input,rows);console.log(`${n} demo(s) de menú en ${outDir}/<nombre>/menu.html — columna menu_demo actualizada en ${input}`);}
else if(command==='menuflow-draft'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs menuflow-draft <menuflow.csv> --index 0 [--step 1|2|3]');const rows=await readCsv(input);const i=Number(arg('--index','0'));if(!rows[i])throw new Error('Índice fuera de rango');const config=await readJson(arg('--config','agency.config.json'));const text=menuflowDraft(rows[i],config,Number(arg('--step','1'))||1);const out=arg('--output','');if(out){await fs.mkdir(path.dirname(path.resolve(out)),{recursive:true});await fs.writeFile(out,text+'\n','utf8');console.log(`Borrador MinuFlow guardado en ${out}`);}else console.log(text);}
else if(command==='menuflow-whatsapp'){const input=positionals()[0];if(!input)throw new Error('Uso: node teradev-web.mjs menuflow-whatsapp <menuflow.csv> --output data/wa-menuflow.csv [--cc 58] [--start N --limit N | --index N]');const rows=await readCsv(input);const config=await readJson(arg('--config','agency.config.json'));const cc=arg('--cc','');const targets=targetsOf(rows);const list=[];for(const row of targets){const d=waDigits(row.whatsapp||row.phone,cc);if(!d){console.log(`  Saltando ${row.name||'lead'}: sin teléfono`);continue;}const message=menuflowWa(row,config,Number(arg('--step','1'))||1);list.push({name:row.name,phone:d,category:row.category||'',lead_score:row.lead_score||'',priority:row.priority||'',wa_link:`https://wa.me/${d}?text=${encodeURIComponent(message)}`,message});}const outFile=arg('--output','data/wa-menuflow.csv');await writeCsv(outFile,list);console.log(`${list.length} mensaje(s) WhatsApp MinuFlow en ${outFile} — abre cada wa_link, revisa y envía manualmente`);}
else help();}catch(e){console.error(`Error: ${e.message}`);process.exitCode=1;}
