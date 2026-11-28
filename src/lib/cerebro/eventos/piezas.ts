/**
 * Motor de eventos, paso 2: DESARMAR (solo código, sin modelo).
 * De un pedido, un correo o una nota saca las piezas sobre las que después decide Jev: quién aparece (fichas que ya
 * existen, nombres dudosos, personas nuevas con su correo), qué fechas y horas se dicen, qué compromisos hay, qué cifras,
 * qué archivos o enlaces, y la cabecera del correo (asunto, de, para, copia, fecha, hilo).
 * Nada de esto decide ni escribe: solo junta. Lo que no se reconoce con seguridad queda como pieza dudosa.
 */
import { resolveEntities, peopleMentioned, nameAmbiguities, unknownPeople, words } from '../../brainLens';
import { loadBrainGraph } from '../../smjBrainService';

export interface Sobre {
  asunto?: string; hilo?: string; de?: string; para?: string[] | string; cc?: string[] | string; fecha?: string;
  archivos?: { nombre?: string; enlace?: string; ruta?: string }[];
}
export interface Entidad { id: string; title: string; type: string; via: 'nombre' | 'persona' | 'correo' | 'sobre'; email?: string }
export interface Ambigua { palabra: string; opciones: { id: string; title: string }[] }
export interface Fecha { iso: string; hora?: string; frase: string }
export interface Cifra { valor: number; unidad: string; texto: string; frase: string }
export interface Enlace { nombre: string; url?: string; ruta?: string; tipo: 'drive' | 'sharepoint' | 'web' | 'ruta' | 'adjunto' }
export interface Correo { asunto?: string; hilo?: string; de?: string; deCorreo?: string; para: string[]; cc: string[]; fecha?: string }
export interface Compromiso { frase: string; fecha: Fecha }
export interface PersonaNueva { nombre: string; correo: string; dominio: string }
export interface Piezas {
  correo: Correo | null; entidades: Entidad[]; ambiguas: Ambigua[]; desconocidas: string[]; nuevas: PersonaNueva[];
  fechas: Fecha[]; compromisos: Compromiso[]; cifras: Cifra[]; enlaces: Enlace[];
}

const MAX_ENT = 16;
const SKIP_TYPES = new Set(['core', 'region', 'community', 'working_memory', 'consolidation_session', 'catalog_listing', 'sku', 'packaging', 'flavor', 'multipack', 'catalog']);
const isCatalog = (t: string) => SKIP_TYPES.has(t) || /^catalog|listing$/.test(t);
const COMPANY_TYPES = new Set(['distributor', 'customer', 'organization', 'company', 'client_group', 'operator', 'supplier']);
const domainOf = (e: unknown) => { const m = /@([a-z0-9.-]+\.[a-z]{2,})\s*$/i.exec(String(e || '').trim()); return m ? m[1].toLowerCase() : ''; };
const linkId = (v: unknown) => String(v || '').replace(/^\[\[|\]\]$/g, '').split('|')[0].trim();
/** Una ficha por su id, por su título o por su nombre de archivo («[[Distributor - SanCas Belize]]» también vale). */
function refIndex(all: any[]): Map<string, any> {
  const m = new Map<string, any>(); const k = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  for (const n of all) { for (const key of [n.id, titleOf(n.title), String(n.filePath || '').split(/[\\/]/).pop()?.replace(/\.md$/i, '') || '']) if (key && !m.has(k(key))) m.set(k(key), n); }
  return { get: (ref: unknown) => { const r = linkId(ref); return r ? m.get(k(r)) || m.get(k(r.replace(/^[A-Za-z]+ - /, ''))) : undefined; } } as any;
}
/** Dominio de correo → empresa: por los correos o la web de la empresa, o por la empresa de las personas que usan ese dominio. */
function companyByDomain(): Map<string, any> {
  const all = loadBrainGraph().allNodes || []; const byRef = refIndex(all); const m = new Map<string, any>();
  // El dominio de la propia compañía (smjaleel.com) no es «una empresa del correo»: lo usan todos los de adentro.
  const core = all.find((n: any) => n.type === 'core'); const coreWords = words(titleOf(core?.title || '')).filter(w => w.length >= 5);
  const internal = (d: string) => coreWords.some(w => d.replace(/[^a-z]/g, '').includes(w)) || [core?.frontmatter?.website, core?.frontmatter?.email_primary].some(x => String(x || '').toLowerCase().includes(d));
  const setD = (d: string, n: any) => { if (d && !GENERIC.has(d) && !internal(d) && !m.has(d)) m.set(d, n); };
  for (const n of all) {
    if (!COMPANY_TYPES.has(n.type)) continue; const fm = n.frontmatter || {}; const dc = fm.direct_contacts && typeof fm.direct_contacts === 'object' ? fm.direct_contacts : {};
    for (const e of [fm.email_primary, fm.email_orders, fm.email_accounting, dc.email]) setD(domainOf(e), n);
    const w = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9.-]+\.[a-z]{2,})/i.exec(String(fm.website || fm.web || '')); if (w) setD(w[1].toLowerCase(), n);
  }
  for (const n of all) {
    if (n.type !== 'person') continue; const d = domainOf(n.frontmatter?.email_primary); if (!d || GENERIC.has(d) || internal(d) || m.has(d)) continue;
    const org = byRef.get(n.frontmatter?.organization); if (org && COMPANY_TYPES.has(org.type)) m.set(d, org);
  }
  // Último recurso: el dominio lleva el nombre de una empresa conocida (guixens.com → Guixens, medimex.com → MEDIMEX).
  const GENERIC_WORDS = new Set(['group', 'inc', 'food', 'foods', 'international', 'ltd', 'llc', 'limited', 'company', 'corp', 'trading', 'imports', 'import', 'export', 'exports', 'distribution', 'wholesale', 'canada', 'belize', 'panama', 'primary', 'central', 'hub']);
  const byName = all.filter((n: any) => COMPANY_TYPES.has(n.type)).map((n: any) => ({ n, ws: words(titleOf(n.title)).filter(w => w.length >= 5 && !GENERIC_WORDS.has(w)) })).filter(x => x.ws.length);
  const base = m.get.bind(m);
  const lookup = (d: string) => { const hit = base(d); if (hit || !d || GENERIC.has(d) || internal(d)) return hit; const label = d.split('.')[0].replace(/[^a-z]/g, ''); const c = byName.filter(x => x.ws.every(w => label.includes(w))).sort((a, b) => b.ws.length - a.ws.length || a.n.id.length - b.n.id.length)[0]; return c?.n; };
  (m as any).get = lookup; (m as any).has = (d: string) => !!lookup(d);
  return m;
}
const list = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(/[;,]/) : []).map(x => String(x).trim()).filter(Boolean);
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const GENERIC = new Set(['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'icloud.com', 'live.com', 'msn.com', 'aol.com', 'protonmail.com']);

/** Oraciones del texto (para citar la frase de donde sale cada pieza). */
export function oraciones(t: string): string[] {
  return t.replace(/\r/g, '').split(/\n+|(?<=[.!?;])\s+(?=[A-ZÁÉÍÓÚÑ¿¡0-9«"“])/).map(s => s.trim()).filter(s => s.length > 2);
}

// ---------- Cabecera del correo ----------
const HDR: Record<string, keyof Correo | 'skip'> = {
  de: 'de', from: 'de', para: 'para', to: 'para', cc: 'cc', copia: 'cc', asunto: 'asunto', subject: 'asunto', fecha: 'fecha', date: 'fecha', enviado: 'fecha', sent: 'fecha',
};
/** Lee la cabecera de un correo pegado («De:», «Para:», «Asunto:»…) y la junta con el sobre si vino. */
export function leerCorreo(text: string, sobre?: Sobre): Correo | null {
  const c: Correo = { para: [], cc: [] };
  for (const line of text.replace(/\r/g, '').split('\n').slice(0, 60)) {
    const m = /^\s*\**\s*(De|From|Para|To|Cc|CC|Copia|Asunto|Subject|Fecha|Date|Enviado|Sent)\s*\**\s*:\s*(.+)$/i.exec(line); if (!m) continue;
    const k = HDR[m[1].toLowerCase()]; const v = m[2].trim(); if (!k || k === 'skip') continue;
    if (k === 'para' || k === 'cc') (c[k] as string[]).push(...v.split(/[;,](?![^<]*>)/).map(s => s.trim()).filter(Boolean));
    else if (!c[k]) (c as any)[k] = v.slice(0, 300);
  }
  if (sobre) {
    if (sobre.asunto) c.asunto = String(sobre.asunto).slice(0, 300);
    if (sobre.hilo) c.hilo = String(sobre.hilo).slice(0, 200);
    if (sobre.de) c.de = String(sobre.de).slice(0, 300);
    if (sobre.fecha) c.fecha = String(sobre.fecha).slice(0, 60);
    c.para.push(...list(sobre.para)); c.cc.push(...list(sobre.cc));
  }
  if (c.de) { const e = c.de.match(EMAIL_RE); if (e) c.deCorreo = e[0].toLowerCase(); }
  c.para = [...new Set(c.para)].slice(0, 30); c.cc = [...new Set(c.cc)].slice(0, 30);
  return c.asunto || c.de || c.para.length || c.cc.length || c.hilo ? c : null;
}

// ---------- Fechas ----------
const WD: Record<string, number> = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6, sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
const MES: Record<string, number> = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  ene: 1, feb: 2, mar: 3, abr: 4, jun: 6, jul: 7, ago: 8, sep: 9, sept: 9, oct: 10, nov: 11, dic: 12, jan: 1, apr: 4, aug: 8, dec: 12 };
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const valid = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
const addDays = (hoy: string, n: number) => { const t = new Date(`${hoy}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
/** Un día y mes sin año: el de este año si no pasó hace más de 2 meses; si no, el del año que viene. */
const yearFor = (hoy: string, m: number, d: number) => { const y = Number(hoy.slice(0, 4)); const cand = iso(y, m, d); return cand < addDays(hoy, -60) ? y + 1 : y; };
function hora(frase: string): string | undefined {
  const m = /\b([01]?\d|2[0-3])(?::([0-5]\d))\s*(a\.?\s?m\.?|p\.?\s?m\.?|am|pm|h)?\b/i.exec(frase) || /\b(1[0-2]|0?[1-9])\s*(a\.?\s?m\.?|p\.?\s?m\.?|am|pm)\b/i.exec(frase);
  if (!m) return undefined;
  let h = Number(m[1]); const mi = m[2] && /^\d+$/.test(m[2]) ? Number(m[2]) : 0; const ap = plain(String(m[3] || m[2] || ''));
  if (/p/.test(ap) && h < 12) h += 12; if (/a/.test(ap) && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}
/** Fechas que dice el texto, ya en AAAA-MM-DD, con la frase de donde salen. */
export function fechas(text: string, hoy: string): Fecha[] {
  const out: Fecha[] = []; const seen = new Set<string>();
  const push = (d: string, frase: string) => { const k = `${d}|${frase}`; if (seen.has(k) || out.length >= 12) return; seen.add(k); out.push({ iso: d, hora: hora(frase), frase: frase.slice(0, 300) }); };
  for (const frase of oraciones(text)) {
    const p = plain(frase);
    for (const m of frase.matchAll(/\b(20\d\d)-(\d{2})-(\d{2})\b/g)) if (valid(+m[1], +m[2], +m[3])) push(iso(+m[1], +m[2], +m[3]), frase);
    for (const m of p.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) { const d = +m[1], mo = +m[2]; const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : yearFor(hoy, mo, d); if (mo <= 12 && valid(y, mo, d)) push(iso(y, mo, d), frase); }
    const MON = Object.keys(MES).sort((a, b) => b.length - a.length).join('|');
    for (const m of p.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:de\\s+|of\\s+)?(${MON})\\.?(?:\\s*(?:de|del|,)?\\s*(20\\d\\d))?\\b`, 'g'))) { const d = +m[1], mo = MES[m[2]]; const y = m[3] ? +m[3] : yearFor(hoy, mo, d); if (valid(y, mo, d)) push(iso(y, mo, d), frase); }
    for (const m of p.matchAll(new RegExp(`\\b(${MON})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(20\\d\\d))?\\b`, 'g'))) { const mo = MES[m[1]], d = +m[2]; const y = m[3] ? +m[3] : yearFor(hoy, mo, d); if (valid(y, mo, d)) push(iso(y, mo, d), frase); }
    if (/\bpasado manana\b|\bday after tomorrow\b/.test(p)) push(addDays(hoy, 2), frase);
    else if (/\bmanana\b(?! en la)|\btomorrow\b/.test(p) && !/\bde la manana\b|\bpor la manana\b/.test(p)) push(addDays(hoy, 1), frase);
    if (/\bhoy\b|\btoday\b/.test(p)) push(hoy, frase);
    // Día de la semana: el próximo que viene (si hoy es ese día, el de la semana que viene cuando dice «próximo»).
    for (const m of p.matchAll(/\b(?:(este|esta|el|la|proximo|proxima|next|this|on)\s+)?(domingo|lunes|martes|miercoles|jueves|viernes|sabado|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b(?:\s+(\d{1,2}))?/g)) {
      const want = WD[m[2]]; const now = new Date(`${hoy}T12:00:00Z`).getUTCDay();
      let delta = (want - now + 7) % 7; if (delta === 0 && /proxim|next/.test(m[1] || '')) delta = 7;
      let d = addDays(hoy, delta);
      if (m[3]) { const n = +m[3]; for (let k = 0; k < 6; k++) { const c = addDays(d, 7 * k); if (+c.slice(8) === n) { d = c; break; } } }
      push(d, frase);
    }
  }
  return out;
}

// ---------- Cifras ----------
const UNIT = '(cajas?|cases?|boxes|unidades|units|pallets?|paletas?|contenedores|containers?|reefers?|%|usd|us\\$|cad|ttd|bzd|jmd|pab|d[oó]lares|dollars)';
export function cifras(text: string): Cifra[] {
  const out: Cifra[] = [];
  for (const frase of oraciones(text)) {
    for (const m of frase.matchAll(new RegExp(`(?:(US\\$|\\$|USD|CAD|TTD)\\s?)?\\b(\\d{1,3}(?:[,.]\\d{3})+|\\d+(?:[.,]\\d+)?)\\s*(k|mil|m|millones)?\\s*${UNIT}?`, 'gi'))) {
      const unit = (m[1] || m[4] || '').toLowerCase(); if (!unit) continue;
      let raw = m[2]; raw = /[,.]\d{3}(?!\d)/.test(raw) && !/[,.]\d{1,2}$/.test(raw) ? raw.replace(/[,.]/g, '') : raw.replace(',', '.');
      let v = Number(raw); if (!Number.isFinite(v)) continue;
      const mult = String(m[3] || '').toLowerCase(); if (mult === 'k' || mult === 'mil') v *= 1000; if (mult === 'm' || mult === 'millones') v *= 1e6;
      if (unit !== '%' && v < 2) continue;
      out.push({ valor: v, unidad: unit.replace('us$', 'usd').replace('$', 'usd'), texto: m[0].trim(), frase: frase.slice(0, 300) });
      if (out.length >= 10) return out;
    }
  }
  return out;
}

// ---------- Archivos y enlaces ----------
export function enlaces(text: string, sobre?: Sobre): Enlace[] {
  const out: Enlace[] = []; const seen = new Set<string>();
  const push = (e: Enlace) => { const k = (e.url || e.ruta || e.nombre).toLowerCase(); const nk = e.nombre.toLowerCase(); if (!k || seen.has(k) || (e.tipo === 'adjunto' && seen.has('n:' + nk)) || out.length >= 10) return; seen.add(k); seen.add('n:' + nk); out.push(e); };
  for (const a of sobre?.archivos || []) push({ nombre: String(a.nombre || a.ruta || a.enlace || 'archivo').slice(0, 160), url: a.enlace ? String(a.enlace).slice(0, 500) : undefined, ruta: a.ruta ? String(a.ruta).slice(0, 300) : undefined, tipo: /drive\.google|docs\.google/.test(String(a.enlace || '')) ? 'drive' : /sharepoint|onedrive/.test(String(a.enlace || '')) ? 'sharepoint' : a.ruta ? 'ruta' : 'adjunto' });
  for (const m of text.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) {
    const url = m[0].replace(/[.,;]+$/, ''); const tipo = /drive\.google|docs\.google/.test(url) ? 'drive' : /sharepoint|onedrive|1drv\.ms/.test(url) ? 'sharepoint' : 'web';
    if (tipo === 'web' && !/\.(pdf|xlsx?|docx?|pptx?|csv)(\?|$)/i.test(url)) continue; // una página web cualquiera no es un archivo
    push({ nombre: decodeURIComponent(url.split('/').filter(Boolean).pop() || url).slice(0, 160), url: url.slice(0, 500), tipo });
  }
  for (const m of text.matchAll(/(?:^|[\s«"“(])((?:\/|Mi unidad\/|My Drive\/|Drive\/)[^\s«»"”)]*\/[^\s«»"”)]+\.(?:pdf|xlsx?|docx?|pptx?|csv|png|jpe?g))/gi)) push({ nombre: m[1].split('/').pop() || m[1], ruta: m[1].slice(0, 300), tipo: 'ruta' });
  for (const m of text.matchAll(/(?:adjunt\w*|attached|attachment|archivo|file)[^.\n]{0,60}?([\w\-() ]{2,80}\.(?:pdf|xlsx?|docx?|pptx?|csv))/gi)) push({ nombre: m[1].trim(), tipo: 'adjunto' });
  return out;
}

// ---------- Personas y fichas ----------
function nodeByEmail(): Map<string, any> {
  const m = new Map<string, any>();
  for (const n of loadBrainGraph().allNodes || []) { const e = String(n.frontmatter?.email_primary || '').trim().toLowerCase(); if (e) m.set(e, n); }
  return m;
}
const titleOf = (t: string) => String(t || '').replace(/^[A-Za-z][A-Za-z &]{1,22}:\s+/, '');
/** «Karen Smith <karen@mw.ca>» → nombre y correo. */
function persona(s: string): { nombre: string; correo: string } | null {
  const e = s.match(EMAIL_RE); if (!e) return null;
  const nombre = s.replace(/<[^>]*>/g, '').replace(EMAIL_RE, '').replace(/["'()]/g, '').trim();
  return { nombre, correo: e[0].toLowerCase() };
}

export function desarmar(text: string, opts: { hoy: string; sobre?: Sobre }): Piezas {
  const t = String(text || '').slice(0, 30000);
  const correo = leerCorreo(t, opts.sobre);
  const ents: Entidad[] = []; const ids = new Set<string>();
  // Nombres dudosos primero: una persona que puede ser otra NO se elige por su nombre (decide Jev o se pregunta); solo por su correo.
  let ambRaw: ReturnType<typeof nameAmbiguities> = []; try { ambRaw = nameAmbiguities(t.slice(0, 6000)); } catch {}
  const ambIds = new Set(ambRaw.flatMap(a => a.people.map(p => p.id)));
  const add = (n: any, via: Entidad['via'], email?: string) => {
    if (!n || isCatalog(n.type) || ents.length >= MAX_ENT) return;
    if (ambIds.has(n.id) && (via === 'nombre' || via === 'persona')) return;
    const had = ents.find(e => e.id === n.id); if (had) { if (email && !had.email) had.email = email; return; }
    ids.add(n.id); ents.push({ id: n.id, title: titleOf(n.title), type: n.type, via, ...(email ? { email } : {}) });
  };
  const byEmail = nodeByEmail(); const byId = new Map<string, any>((loadBrainGraph().allNodes || []).map((n: any) => [n.id, n])); const byDomain = companyByDomain();
  const persons = (loadBrainGraph().allNodes || []).filter((n: any) => n.type === 'person');
  /** Una persona de la cabecera cuyo nombre completo ya es de una ficha («Humberto Bouche <hb@…>»): es ella, aunque su ficha no tenga ese correo. */
  const byName = (nombre: string) => { const w = words(nombre).join(' '); if (w.split(' ').length < 2) return null; const hits = persons.filter((n: any) => words(titleOf(n.title)).join(' ') === w || (Array.isArray(n.frontmatter?.aliases) && n.frontmatter.aliases.some((a: unknown) => words(String(a)).join(' ') === w))); return hits.length === 1 ? hits[0] : null; };
  // 1) Correos que ya son de alguien (lo más seguro), y la empresa del dominio.
  const nuevas: PersonaNueva[] = [];
  const headerPeople = [correo?.de, ...(correo?.para || []), ...(correo?.cc || [])].filter(Boolean) as string[];
  const seenMail = new Set<string>();
  for (const raw of [...headerPeople, ...(t.match(EMAIL_RE) || [])]) {
    const p = persona(raw); if (!p || seenMail.has(p.correo)) continue; seenMail.add(p.correo);
    const via: Entidad['via'] = headerPeople.includes(raw) ? 'sobre' : 'correo';
    const n = byEmail.get(p.correo) || (p.nombre ? byName(p.nombre) : null);
    if (n) add(n, via, p.correo);
    else if (p.nombre && p.nombre.split(/\s+/).length >= 2 && p.nombre.length <= 60) nuevas.push({ nombre: p.nombre, correo: p.correo, dominio: domainOf(p.correo) });
    const co = byDomain.get(domainOf(p.correo)); if (co) add(co, via);
  }
  // 2) Personas nombradas sin duda (nombre completo o nombre de pila único).
  for (const p of peopleMentioned(t)) add(byId.get(p.id), 'persona');
  // Nombre completo sin el trato («Miss Ana Mohamed» se nombra «Ana Mohamed») y por sus alias de dos o más palabras.
  { const nt = ' ' + words(t).join(' ') + ' '; const HON = /^(dr|dra|doc|doctor|doctora|miss|ms|mrs|mr|mx|sr|sra|srta|sir|madam|prof|lic|ing|arq)$/;
    for (const n of persons) { const al = Array.isArray(n.frontmatter?.aliases) ? n.frontmatter.aliases.map(String) : [];
      for (const nm of [titleOf(n.title), ...al]) { const w = words(nm).filter((x, i) => !(i === 0 && HON.test(x))); if (w.length >= 2 && nt.includes(' ' + w.join(' ') + ' ')) { add(n, 'persona'); break; } } } }
  // 2b) La empresa de cada persona reconocida (si no es la propia compañía): la de quien va en la cabecera, como participante; la de los demás, para que Jev decida.
  const refs = refIndex(loadBrainGraph().allNodes || []);
  for (const e of [...ents]) {
    if (e.type !== 'person') continue; const org = refs.get(byId.get(e.id)?.frontmatter?.organization);
    if (org && COMPANY_TYPES.has(org.type)) add(org, e.via === 'sobre' ? 'sobre' : 'nombre');
  }
  // 3) Empresas, mercados, marcas, proyectos: por tramos, para que un correo largo no se quede con las 4 primeras.
  const chunks = t.length > 400 ? oraciones(t).slice(0, 60) : [t];
  // (las personas NO se reconocen por una palabra suelta: «Héctor» no es Jenna Hector; para eso están el nombre completo, el correo y la cabecera)
  for (const c of chunks) { try { for (const n of resolveEntities(c.slice(0, 600))) if (n.type !== 'person') add(n, 'nombre'); } catch {} if (ents.length >= MAX_ENT) break; }
  // 4) Nombres dudosos (dos Richard, o «Luis» que solo se parece a «Luisa») y nombres que nadie tiene.
  const ambiguas: Ambigua[] = ambRaw.map(a => ({ palabra: a.word, opciones: a.people.slice(0, 6) })).filter(a => a.opciones.every(o => !ids.has(o.id)));
  let desconocidas: string[] = []; try { desconocidas = unknownPeople(t.slice(0, 6000)); } catch {}
  const desconocidasExtra: string[] = [];
  // Una persona nueva solo cuenta si su dominio es el de una empresa conocida: así se sabe dónde trabaja (si no, queda como nombre suelto).
  const known = new Set(nuevas.filter(n => byDomain.has(n.dominio)).map(n => n.correo));
  for (const n of nuevas) if (!known.has(n.correo) && !desconocidasExtra.includes(n.nombre)) desconocidasExtra.push(n.nombre);
  const fs_ = fechas(t, opts.hoy);
  const VERB = /\b(esperamos|nos vemos|cita|visitamos|almuerzo|oficinas|webinar|teams|zoom|see you|meet you|enviar|envi[aeo]|mandar|mand[aeo]|revisar|revis[aeo]|confirmar|confirm[aeo]|llamar|llam[aeo]|reuni[rn]|reunión|reunion|entregar|entreg[aeo]|pagar|despachar|despach[aeo]|cerrar|preparar|prepar[aeo]|responder|respond[aeo]|visitar|visita|seguimiento|send|review|confirm|call|meet|meeting|deliver|ship|pay|follow up|prepare|reply|visit|deadline|vence|due)\b/i;
  const compromisos: Compromiso[] = [];
  for (const f of fs_) if (f.iso >= opts.hoy && VERB.test(f.frase) && compromisos.length < 6 && !compromisos.some(c => c.frase === f.frase)) compromisos.push({ frase: f.frase, fecha: f });
  return { correo, entidades: ents, ambiguas, desconocidas: [...desconocidas.filter(d => !nuevas.some(n => words(n.nombre).includes(words(d)[0]))), ...desconocidasExtra].slice(0, 8), nuevas: nuevas.filter(n => known.has(n.correo)).slice(0, 6), fechas: fs_, compromisos, cifras: cifras(t), enlaces: enlaces(t, opts.sobre) };
}
/** La empresa de una persona nueva, por el dominio de su correo. */
export const empresaDeDominio = (dominio: string): { id: string; title: string } | null => { const n = companyByDomain().get(dominio.toLowerCase()); return n ? { id: n.id, title: titleOf(n.title) } : null; };
export const esDominioGenerico = (d: string) => GENERIC.has(d.toLowerCase());
