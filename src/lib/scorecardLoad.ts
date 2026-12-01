/**
 * Carga fácil del scorecard: pegar desde Excel, subir un Excel o CSV, bajar y subir la plantilla, y la línea para el Cerebro.
 * Todo pasa por lo mismo: se reconoce qué es cada columna (indicador, distribuidor, mes), se arma la vista previa
 * («esto voy a cargar», con lo que cambia) y solo al confirmar se guarda. Lo que se aplica se vuelve a leer en el
 * servidor: nunca se confía en una vista previa que mande la pantalla.
 * Reglas puras (sin disco) salvo `rememberMapping` / `rememberedMapping` y `applyItems` (usan el guardado).
 */
import * as fs from 'fs';
import * as path from 'path';
import { Book, Distributor, Kpi, ORIGINAL, SMJ, ValueSource, Who, canEditDistributor, cleanNumber, cleanText, coreName, isYm, scaleText } from './scorecard';
import { type Logo, type Sheet, type StyledCell, type Value, colName, pngSize } from './xlsx';

// ---------------- indicadores por nombre ----------------

/** Cómo llama la gente a cada indicador (inglés y español). Lo más largo gana: «days late» antes que «days». */
export const SYNONYMS: Record<string, string[]> = {
  vol: ['volume vs target ytd', 'volume vs target', 'volumen vs meta', 'volumen contra meta', 'vs target', 'de la meta', 'contra la meta', 'cumplimiento de meta', 'cumplimiento', 'target', 'meta', 'volume', 'volumen'],
  yoy: ['growth vs last year ytd', 'growth vs last year', 'volume growth yoy', 'crecimiento vs ano pasado', 'crecimiento', 'vs last year', 'vs ano pasado', 'growth', 'yoy'],
  sellout: ['sell out vs last year', 'sell out', 'sellout', 'venta al consumidor', 'rotacion'],
  sku: ['priority skus listed and selling', 'priority sku listing', 'priority skus', 'priority sku', 'skus prioritarios', 'productos prioritarios', 'listing'],
  nd: ['numeric distribution nnd', 'numeric distribution', 'distribucion numerica', 'active clients', 'clientes activos', 'nnd', 'nd'],
  oos: ['out of stock rate', 'out of stock', 'stockouts', 'agotados', 'agotado', 'quiebres', 'oos'],
  pog: ['shelf and pos compliance', 'merchandising compliance', 'merchandising', 'planogram', 'exhibicion', 'shelf compliance', 'pos compliance'],
  promo: ['activations on time and in full', 'activation execution', 'activations', 'activation', 'activaciones', 'promociones', 'promotions'],
  price: ['shelf price vs suggested', 'precio en gondola', 'precio sugerido', 'shelf price', 'precio', 'price'],
  fresh: ['freshness and cold', 'freshness', 'frescura', 'cooler', 'cold', 'frio', 'fresh'],
  fc: ['forecast accuracy', 'acierto del pronostico', 'pronostico', 'forecast'],
  ontime: ['orders placed on time', 'on time order placement', 'pedidos a tiempo', 'pedido a tiempo', 'orders on time', 'on time'],
  invdays: ['inventory days at distributor', 'dias de inventario', 'inventory days', 'days of inventory', 'stock days', 'inventario', 'doh', 'doi'],
  backorders: ['back orders distributor', 'back orders', 'backorders', 'back order', 'pedidos pendientes', 'backlog'],
  paylate: ['days late vs payment terms', 'dias de atraso', 'days late', 'atraso'],
  pay: ['payment days', 'dias de pago', 'paga a', 'pagan a', 'paid in', 'pays in', 'paid at', 'pays at', 'paying at', 'payment', 'pago', 'dso', 'pay'],
  tradefund: ['trade fund used with proof', 'fondo de trade', 'trade fund', 'trade spend', 'fondo'],
  claim: ['invoice claims', 'reclamos', 'reclamo', 'claims', 'claim'],
  rep: ['reports and data on time', 'market report submission', 'reportes de mercado', 'data sharing', 'datos a tiempo', 'reportes', 'reports'],
  reviews: ['business reviews held', 'business reviews', 'business review', 'top to top', 'reuniones', 'revisiones', 'reviews'],
  survey: ['service survey', 'encuesta de servicio', 'encuesta', 'survey'],
};
export const KPIS: Kpi[] = [...SMJ.kpis, ORIGINAL.kpis.find(k => k.id === 'pay')!];
const kpiById = new Map(KPIS.map(k => [k.id, k]));
export const kpiOf = (id: string) => kpiById.get(id) || null;
export const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[-_/]+/g, ' ').replace(/[^a-z0-9%. ]+/g, ' ').replace(/\s+/g, ' ').trim();
const PHRASES: { id: string; p: string }[] = Object.entries(SYNONYMS).flatMap(([id, ps]) => [...ps, norm(kpiById.get(id)?.name)].filter(Boolean).map(p => ({ id, p: norm(p) }))).sort((a, b) => b.p.length - a.p.length);
const has = (hay: string, p: string) => new RegExp(`(^| )${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(hay);

/** El indicador de un encabezado o un pedazo de texto. «[vol]» al final (como en la plantilla) manda. */
export function kpiFrom(text: unknown): string | null {
  const raw = String(text ?? '');
  const tag = raw.match(/\[([a-z]{2,12})\]\s*$/i); if (tag && kpiById.has(tag[1].toLowerCase())) return tag[1].toLowerCase();
  const n = norm(raw.replace(/\([^)]*\)/g, ' '));
  if (!n) return null;
  for (const { id, p } of PHRASES) if (n === p) return id;
  for (const { id, p } of PHRASES) if (p.length >= 3 && has(n, p)) return id;
  for (const { id, p } of PHRASES) if (p.length < 3 && has(n, p)) return id;
  return null;
}

// ---------------- meses ----------------

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, ene: 1, enero: 1, feb: 2, february: 2, febrero: 2, mar: 3, march: 3, marzo: 3, apr: 4, april: 4, abr: 4, abril: 4,
  may: 5, mayo: 5, jun: 6, june: 6, junio: 6, jul: 7, july: 7, julio: 7, aug: 8, august: 8, ago: 8, agosto: 8,
  sep: 9, sept: 9, september: 9, septiembre: 9, setiembre: 9, oct: 10, october: 10, octubre: 10, nov: 11, november: 11, noviembre: 11, dec: 12, december: 12, dic: 12, diciembre: 12,
};
const ym = (y: number, m: number) => (y >= 2000 && y <= 2099 && m >= 1 && m <= 12 ? `${y}-${String(m).padStart(2, '0')}` : null);
/** Un mes escrito como sea: 2026-11, 2026-11-01, 11/2026, Nov 2026, noviembre 2026, Nov-26, «nov» (con el año de contexto). */
export function parseMonth(v: unknown, year: number): string | null {
  const s = norm(v).replace(/\./g, ' ').trim(); if (!s) return null;
  let m = s.match(/^(20\d\d) (\d{1,2})( \d{1,2})?$/) || String(v).trim().match(/^(20\d\d)[-/](\d{1,2})(?:[-/]\d{1,2})?$/);
  if (m) return ym(Number(m[1]), Number(m[2]));
  m = String(v).trim().match(/^(\d{1,2})[-/](20\d\d)$/); if (m) return ym(Number(m[2]), Number(m[1]));
  let word = '', yr = '';
  if ((m = s.match(/^([a-z]+) ?(\d{2}|\d{4})?$/))) { word = m[1]; yr = m[2] || ''; }
  else if ((m = s.match(/^(\d{2}|\d{4}) ([a-z]+)$/))) { word = m[2]; yr = m[1]; }
  if (word && MONTHS[word]) { const y = yr ? (yr.length === 2 ? 2000 + Number(yr) : Number(yr)) : year; return ym(y, MONTHS[word]); }
  return null;
}
/** Primer mes nombrado dentro de un texto libre («octubre: 96% de la meta»). */
export function monthIn(text: string, year: number): string | null {
  const n = norm(text);
  const iso = String(text).match(/\b(20\d\d)-(0[1-9]|1[0-2])\b/); if (iso) return `${iso[1]}-${iso[2]}`;
  for (const w of n.split(' ')) { if (MONTHS[w] && w !== 'may' && w !== 'mar') { const after = n.split(w)[1]?.trim().split(' ')[0] || ''; const y = /^20\d\d$/.test(after) ? Number(after) : year; return ym(y, MONTHS[w]); } }
  return null;
}

// ---------------- distribuidores ----------------

export function matchDistributor(name: unknown, list: Distributor[]): Distributor | null {
  const raw = String(name ?? '').trim(); if (!raw) return null;
  const bySlug = list.find(d => d.slug === raw.toLowerCase()); if (bySlug) return bySlug;
  const c = coreName(raw); if (c.length < 3) return null;
  const hits = list.filter(d => [d.name, d.short, d.slug.replace(/-/g, ' ')].some(x => coreName(x) === c));
  if (hits.length === 1) return hits[0];
  const loose = list.filter(d => coreName(d.name).startsWith(c) || c.startsWith(coreName(d.name)));
  return loose.length === 1 ? loose[0] : null;
}

// ---------------- tablas (pegado, CSV, Excel) ----------------

/** Texto pegado de Excel (tabulado) o CSV (coma o punto y coma) a filas. */
export function parseDelimited(text: string): string[][] {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').filter(l => l.trim()).slice(0, 5000);
  if (!lines.length) return [];
  const sep = lines[0].includes('\t') ? '\t' : (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ';' : ',';
  const row = (l: string) => { const out: string[] = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === sep) { out.push(cur.trim()); cur = ''; } else cur += ch; } out.push(cur.trim()); return out.slice(0, 200); };
  return lines.map(row);
}

export type Target = string; // 'kpi:<id>' | 'distributor' | 'month' | 'ignore'
export interface Column { index: number; header: string; target: Target }
export interface Layout { headerRow: number; columns: Column[]; mode: 'wide' | 'long'; signature: string; kpiCol?: number; valueCol?: number }
const DIST_WORDS = ['distributor', 'distribuidor', 'customer', 'cliente', 'account', 'cuenta', 'distributor id', 'name', 'nombre'];
const MONTH_WORDS = ['month', 'mes', 'period', 'periodo', 'date', 'fecha'];
const KPI_WORDS = ['kpi', 'indicator', 'indicador', 'metric', 'metrica', 'criterio', 'criterion'];
const VALUE_WORDS = ['value', 'valor', 'actual', 'real', 'resultado', 'result'];
const targetOf = (h: string): Target => { const n = norm(h); if (!n) return 'ignore'; const k = kpiFrom(h); if (k) return `kpi:${k}`; if (DIST_WORDS.includes(n) || /distribu/.test(n)) return 'distributor'; if (MONTH_WORDS.includes(n)) return 'month'; return 'ignore'; };
export const signatureOf = (headers: string[]) => headers.map(norm).join('|').slice(0, 500);

/** Qué es cada columna. Si la tabla es «una fila por indicador» (columna indicador + columna valor), lo dice. */
export function detectLayout(rows: string[][], remembered?: Record<string, Target> | null): Layout {
  let headerRow = 0, best = -1;
  // La fila de encabezados: la que más nombres reconocibles tiene; una fila con números casi nunca es de encabezados.
  for (let r = 0; r < Math.min(10, rows.length); r++) {
    const cells = rows[r] || [];
    const score = cells.filter(h => targetOf(h) !== 'ignore' || KPI_WORDS.includes(norm(h)) || VALUE_WORDS.includes(norm(h))).length - 2 * cells.filter(h => String(h).trim() && cleanNumber(h) !== null).length;
    if (score > best) { best = score; headerRow = r; }
  }
  const headers = rows[headerRow] || [];
  const signature = signatureOf(headers);
  const columns = headers.map((h, index) => ({ index, header: h, target: remembered?.[String(index)] || targetOf(h) }));
  if (columns.some(c => c.target.startsWith('kpi:'))) return { headerRow, columns, mode: 'wide', signature };
  // Una fila por indicador: la columna cuyas celdas son nombres de indicadores, y la primera numérica después.
  const body = rows.slice(headerRow + 1, headerRow + 60);
  const width = Math.max(0, ...body.map(r => r.length), headers.length);
  let kpiCol = -1, valueCol = -1;
  for (let c = 0; c < width; c++) { const hits = body.filter(r => kpiFrom(r[c])).length; if (hits >= Math.max(1, Math.ceil(body.length * 0.5))) { kpiCol = c; break; } }
  if (kpiCol < 0) { const kc = headers.findIndex(h => KPI_WORDS.includes(norm(h))); if (kc >= 0) kpiCol = kc; }
  if (kpiCol >= 0) {
    const vc = headers.findIndex((h, i) => i !== kpiCol && VALUE_WORDS.includes(norm(h)));
    valueCol = vc >= 0 ? vc : [...Array(width).keys()].find(c => c > kpiCol && body.filter(r => cleanNumber(r[c]) !== null).length >= Math.max(1, Math.ceil(body.length * 0.5))) ?? -1;
  }
  const headerLooksLikeData = kpiCol >= 0 && kpiFrom(headers[kpiCol]) !== null;
  return { headerRow: headerLooksLikeData ? -1 : headerRow, columns, mode: 'long', signature, kpiCol, valueCol };
}

export interface Item { row: number; slug: string | null; name: string; ym: string | null; kpi: string; v: number | null; raw: string; note?: string }
export interface Context { slug?: string | null; ym?: string | null; year: number }

/** Las filas de la tabla a valores (distribuidor, mes, indicador, número). */
export function tableItems(rows: string[][], layout: Layout, ctx: Context, list: Distributor[]): { items: Item[]; problems: { row: number; text: string }[] } {
  const items: Item[] = [], problems: { row: number; text: string }[] = [];
  const col = (t: Target) => layout.columns.find(c => c.target === t)?.index ?? -1;
  const dc = col('distributor'), mc = col('month');
  const ctxD = ctx.slug ? list.find(d => d.slug === ctx.slug) || null : null;
  const start = layout.headerRow + 1;
  for (let r = start; r < rows.length; r++) {
    const row = rows[r] || []; if (!row.some(c => String(c).trim())) continue;
    const dName = dc >= 0 ? row[dc] : '';
    const d = dc >= 0 && dName ? matchDistributor(dName, list) : ctxD;
    const name = d?.name || dName || '';
    if (!d) { problems.push({ row: r + 1, text: dName ? `Distributor “${dName}” was not found.` : 'No distributor: add a Distributor column or load it from the distributor’s page.' }); continue; }
    const month = mc >= 0 && row[mc] ? parseMonth(row[mc], ctx.year) : ctx.ym || null;
    if (!month) { problems.push({ row: r + 1, text: mc >= 0 ? `Month “${row[mc]}” is not clear (use 2026-11 or Nov 2026).` : 'No month: add a Month column.' }); continue; }
    if (layout.mode === 'wide') {
      for (const c of layout.columns) {
        if (!c.target.startsWith('kpi:')) continue;
        const raw = String(row[c.index] ?? '').trim(); if (!raw) continue;
        const v = cleanNumber(raw);
        if (v === null) { problems.push({ row: r + 1, text: `“${raw.slice(0, 20)}” in ${c.header || 'a column'} is not a number.` }); continue; }
        items.push({ row: r + 1, slug: d.slug, name, ym: month, kpi: c.target.slice(4), v, raw });
      }
    } else {
      const kpi = layout.kpiCol != null && layout.kpiCol >= 0 ? kpiFrom(row[layout.kpiCol]) : null;
      const raw = layout.valueCol != null && layout.valueCol >= 0 ? String(row[layout.valueCol] ?? '').trim() : '';
      if (!kpi) { if (raw) problems.push({ row: r + 1, text: `“${String(row[layout.kpiCol ?? 0] ?? '').slice(0, 40)}” is not a KPI this scorecard knows.` }); continue; }
      if (!raw) continue;
      const v = cleanNumber(raw);
      if (v === null) { problems.push({ row: r + 1, text: `“${raw.slice(0, 20)}” is not a number.` }); continue; }
      items.push({ row: r + 1, slug: d.slug, name, ym: month, kpi, v, raw });
    }
  }
  return { items, problems };
}

// ---------------- la línea para el Cerebro ----------------

/**
 * «octubre: 96% de la meta, paga a 38 días, corrige reclamos a 1.5» → valores. Sin modelo: por palabras.
 * Lo que tiene número pero no se entendió queda en `leftovers` (ahí entra el modelo, si está).
 */
const RELATIVE = /\b(off by|by \d|more than|less than|up by|down by|increased? by|decreased? by|grew by|fell by|dropped by|rose by|m[aá]s que|menos que|subi[oó] en|baj[oó] en|aument[oó] en|cay[oó] en|por encima|por debajo)\b/i;
export function parseLine(text: string, ctx: Context): { ym: string | null; items: { kpi: string; v: number; raw: string }[]; leftovers: string[] } {
  const t = String(text || '').slice(0, 2000);
  const month = monthIn(t, ctx.year) || ctx.ym || null;
  // La coma entre dígitos es decimal («0,8%»): no separa.
  const parts = t.split(/(?<!\d),|,(?!\d)|[;\n]|\s+y\s+|\s+and\s+|\.\s+/i).map(s => s.trim()).filter(Boolean);
  const items: { kpi: string; v: number; raw: string }[] = [], leftovers: string[] = [];
  for (const p of parts) {
    const nums = [...p.matchAll(/-?\d+(?:[.,]\d+)?/g)].map(m => m[0]).filter(n => !/^20\d\d$/.test(n));
    if (!nums.length) continue;
    const kpi = kpiFrom(p.replace(/-?\d+(?:[.,]\d+)?\s*%?/g, ' '));
    const v = cleanNumber(nums[nums.length === 1 ? 0 : nums.length - 1]);
    // «off by 9», «12% más que el año pasado», «subió en 3»: es una diferencia, no el valor. Eso lo decide el modelo.
    if (RELATIVE.test(p)) { leftovers.push(p); continue; }
    if (kpi && v !== null && nums.length === 1) { const i = items.findIndex(x => x.kpi === kpi); if (i >= 0) items.splice(i, 1); items.push({ kpi, v, raw: p }); }
    else leftovers.push(p);
  }
  return { ym: month, items, leftovers };
}

// ---------------- vista previa y guardar ----------------

export interface Change { slug: string; name: string; ym: string; kpi: string; kpiName: string; unit: string; from: number | null; to: number | null; row?: number; note?: string }
export interface Preview { changes: Change[]; unchanged: number; problems: { row?: number; text: string }[]; distributors: number; months: string[] }

/** Lo que se va a cargar, comparado con lo que ya hay. Sin permiso o con el mes cerrado no entra. */
export function previewItems(items: Item[], w: Who, list: Distributor[], book: (slug: string) => Book, extraProblems: { row?: number; text: string }[] = []): Preview {
  const problems = [...extraProblems]; const changes: Change[] = []; let unchanged = 0;
  const seen = new Map<string, number>();
  for (const it of items) {
    const d = list.find(x => x.slug === it.slug); if (!d || !it.ym || !isYm(it.ym)) continue;
    if (!canEditDistributor(w, d)) { problems.push({ row: it.row, text: `You can’t change ${d.name}.` }); continue; }
    const b = book(d.slug); const m = b.months[it.ym];
    const k = kpiOf(it.kpi); if (!k) continue;
    if ((m?.values?.[it.kpi]?.v ?? null) === it.v) { unchanged++; continue; }
    if (m?.closed) { problems.push({ row: it.row, text: `${d.name} ${it.ym} is closed. Reopen it to change it.` }); continue; }
    if (k.unit === '%' && it.v !== null && Math.abs(it.v) > 1000) { problems.push({ row: it.row, text: `${k.name} for ${d.name}: ${it.raw} looks like an amount, not a percent. Check the column.` }); continue; }
    const key = `${d.slug}|${it.ym}|${it.kpi}`;
    const from = m?.values?.[it.kpi]?.v ?? null;
    const ch: Change = { slug: d.slug, name: d.name, ym: it.ym, kpi: it.kpi, kpiName: k.name, unit: k.unit, from, to: it.v, row: it.row, ...(it.note ? { note: it.note } : {}) };
    if (seen.has(key)) { changes[seen.get(key)!] = ch; continue; }
    if (from === it.v) { unchanged++; continue; }
    seen.set(key, changes.length); changes.push(ch);
  }
  const seenText = new Set<string>();
  const uniq = problems.filter(p => { const k = p.text; if (seenText.has(k)) return false; seenText.add(k); return true; });
  return { changes, unchanged, problems: uniq.slice(0, 50), distributors: new Set(changes.map(c => c.slug)).size, months: [...new Set(changes.map(c => c.ym))].sort() };
}

// ---------------- plantillas ----------------

const unitTag = (k: Kpi) => (k.unit === '%' ? '%' : k.unit === 'days' ? 'days' : 'pts');
export const headerOf = (k: Kpi) => `${k.name} (${unitTag(k)}) [${k.id}]`;
const FREQ: Record<string, string> = { monthly: 'Monthly', weekly: 'Weekly', quarterly: 'Quarterly', audit: 'Audit (valid 3 months)', semiannual: 'Every 6 months' };
/** Todos los de la fórmula SMJ, con «días de pago» junto a «días de atraso» (el atraso sale del pago y el plazo). */
const TEMPLATE_KPIS = () => SMJ.kpis.flatMap(k => (k.id === 'paylate' ? [kpiOf('pay')!, k] : [k]));
/** Lo que reporta el distribuidor: los indicadores de la fórmula SMJ con fuente «distributor». */
export const distributorKpis = () => SMJ.kpis.filter(k => k.source === 'distributor');

/** logo: null = sin logo (si no viene, se lee de public/brands). now: fecha de «Generated». for: a quién va. */
export interface TemplateOptions { logo?: Logo | null; now?: Date; for?: string | null }
type Row = (Value | StyledCell)[];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAME = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** «Nov 2026» (parseMonth lo entiende al subirla). */
const monthShort = (ym: string) => `${MON[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
const monthLong = (ym: string) => `${MONTH_NAME[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
/** Hoy en Panamá (UTC−5 todo el año): «1 Dec 2026». */
const today = (d: Date = new Date()) => { const p = new Date(d.getTime() - 5 * 3600_000); return `${p.getUTCDate()} ${MON[p.getUTCMonth()]} ${p.getUTCFullYear()}`; };
const groupName = (k: Kpi) => SMJ.groups.find(g => g.id === k.group)?.name || ORIGINAL.groups.find(g => g.id === k.group)?.name || k.group;
/** Cómo se escribe el valor, con un ejemplo sacado de la escala. */
function howToType(k: Kpi): string {
  const ex = k.dir === 'range' ? Math.round((k.t[0] + k.t[1]) / 2) : k.t[1];
  if (k.unit === '%') return `Percent, as a number: ${ex} means ${ex}%.${k.t.some(x => x < 0) ? ' Use a minus when it went down: -3 means -3%.' : ''}`;
  return k.unit === 'days' ? `Number of days, e.g. ${ex}.` : `Points out of 100, e.g. ${ex}.`;
}
const tipOf = (k: Kpi, range: string) => ({ range, title: k.name, text: `${k.desc}\n${howToType(k)}\nGrade: ${scaleText(k)}`, number: true });
/** Alto de fila para texto con ajuste: líneas que ocupa el texto más largo, según el ancho de su columna. */
const fitHeight = (cells: { text: string; width: number }[], pt = 10, min = 18) =>
  Math.round(Math.max(min, ...cells.map(c => Math.ceil(c.text.length / Math.max(4, c.width * (11 / pt) * 1.05)) * (pt * 1.35) + 8)));

let logoCache: Logo | null = null;
/** El logo de SMJ (public/brands/smjaleel-logo.png), 60 px de alto. Si no está, la plantilla sale sin logo. */
function smjLogo(): Logo | null {
  if (logoCache) return logoCache;
  const roots = [process.cwd()];
  try { roots.push(path.join(__dirname, '..', '..')); } catch { /* sin __dirname */ }
  for (const root of roots) {
    try {
      const png = fs.readFileSync(path.join(root, 'public', 'brands', 'smjaleel-logo.png')); const sz = pngSize(png);
      if (sz) { const height = 60; return (logoCache = { png, height, width: Math.round((sz.width * height) / sz.height), dx: 10, dy: 16 }); }
    } catch { /* probar el siguiente */ }
  }
  return null;
}
const logoOf = (o: TemplateOptions) => (o.logo !== undefined ? o.logo : smjLogo());

/**
 * Franja de arriba: logo (en A), título, subtítulo y la línea con la fecha, con una raya azul debajo.
 * Ojo: la fila de encabezados de la tabla tiene que quedar entre las 10 primeras (así la busca detectLayout).
 */
function band(logo: Logo | null, last: number, subtitle: string, meta: string) {
  const c0 = logo ? 1 : 0;
  const at = (cell: StyledCell): Row => [...Array<null>(c0).fill(null), cell];
  const rule: Row = Array.from({ length: last + 1 }, (_, i) => ({ v: i === c0 ? meta : null, s: 'meta' as const }));
  const rows: Row[] = [at({ v: 'S.M. Jaleel · Distributor Scorecard', s: 'title' }), at({ v: subtitle, s: 'subtitle' }), rule];
  const merges = c0 < last ? [0, 1, 2].map(r => `${colName(c0)}${r + 1}:${colName(last)}${r + 1}`) : [];
  return { rows, merges, heights: { 0: 36, 1: 20, 2: 24 } as Record<number, number> };
}

/** Plantilla para llenar: una fila por distribuidor, una columna por indicador, con lo que ya está cargado. */
export function templateSheets(list: Distributor[], ym: string, book: (slug: string) => Book, opts: TemplateOptions = {}): Sheet[] {
  const ks = TEMPLATE_KPIS(); const last = ks.length + 1; const logo = logoOf(opts);
  const b = band(logo, last, `Monthly scorecard · ${monthLong(ym)} · ${list.length} distributor${list.length === 1 ? '' : 's'}${opts.for ? ` · prepared for ${opts.for}` : ''}`,
    `Generated ${today(opts.now)} · Type each value in its white cell · Click a cell to see what it means · Upload it in Scorecard → Load data`);
  // Fila de grupos (Sales & Sell-out 30%, …) sobre sus columnas.
  const H = 4; const groups: Row = [null, null]; const merges = [...b.merges];
  ks.forEach((k, i) => {
    const prev = ks[i - 1]; if (prev && prev.group === k.group) { groups.push({ v: null, s: 'group' }); return; }
    const g = SMJ.groups.find(x => x.id === k.group); const n = ks.slice(i).findIndex(x => x.group !== k.group); const span = n < 0 ? ks.length - i : n;
    groups.push({ v: g ? `${g.name} · ${g.w}%` : groupName(k), s: 'group' });
    if (span > 1) merges.push(`${colName(i + 2)}${H}:${colName(i + 1 + span)}${H}`);
  });
  const rows: Row[] = [
    ...b.rows, groups,
    [{ v: 'Distributor', s: 'headerLeft' }, { v: 'Month', s: 'header' }, ...ks.map(k => ({ v: headerOf(k), s: 'header' as const }))],
  ];
  for (const d of list) { const vals = book(d.slug).months[ym]?.values || {}; rows.push([{ v: d.name, s: 'info' }, { v: monthShort(ym), s: 'infoCenter' }, ...ks.map(k => ({ v: vals[k.id]?.v ?? null, s: 'input' as const }))]); }
  const heights: Record<number, number> = { ...b.heights, 3: 22, 4: 56 }; list.forEach((_, i) => (heights[H + 1 + i] = 20));
  const first = H + 2, lastRow = H + 1 + list.length;
  const tips = list.length ? ks.map((k, i) => tipOf(k, `${colName(i + 2)}${first}:${colName(i + 2)}${lastRow}`)) : [];
  return [
    { name: 'Scorecard', rows, widths: [34, 11, ...ks.map(() => 19)], freeze: { rows: H + 1, cols: 2 }, grid: false, heights, merges, tips, logo, tab: '0A3FBF', landscape: true },
    guideSheet(ks, false),
    howToFillSheet(ym),
  ];
}

/** Plantilla para el distribuidor: solo lo que él reporta, un mes por fila, con qué es cada dato y cómo devolverla. */
export function distributorTemplate(d: Distributor, year: number, book: Book, opts: TemplateOptions = {}): Sheet[] {
  const ks = distributorKpis(); const last = ks.length + 1; const logo = logoOf(opts);
  const contact = d.responsible?.name || d.owner?.name || '';
  const place = [d.city, d.country].filter(Boolean).join(', ');
  const b = band(logo, last, `Monthly report ${year} · ${d.name}${place ? ` · ${place}` : ''}`, `Generated ${today(opts.now)}${contact ? ` · Your SMJ contact: ${contact}` : ''}`);
  const W = 30; const widths = [34, 12, ...ks.map(() => W)];
  const steps = `1. Type your numbers in the white cells, one row per month.   2. Save the file as it is (.xlsx).   3. Email it back to ${contact ? `${contact}, your SMJ contact` : 'your SMJ contact'}.   Please keep the headers as they are: the code in [brackets] is how we read each column.`;
  // Panel de ayuda: etiqueta en A:B y, debajo de cada indicador, qué es, cómo se escribe y cómo se califica.
  const info = (label: string, texts: string[]): Row => [{ v: label, s: 'label' }, { v: null, s: 'label' }, ...texts.map(t => ({ v: t, s: 'help' as const }))];
  const what = ks.map(k => k.desc), how = ks.map(k => `${howToType(k)} ${FREQ[k.freq] || k.freq}: one value per month.`), grade = ks.map(k => scaleText(k));
  const H = 7;
  const rows: Row[] = [
    ...b.rows,
    [{ v: 'How it works', s: 'label' }, { v: null, s: 'label' }, { v: steps, s: 'lead' }, ...ks.slice(1).map(() => ({ v: null, s: 'lead' as const }))],
    info('What we need', what), info('How to fill it', how), info('How we grade it', grade),
    [{ v: 'Distributor', s: 'headerLeft' }, { v: 'Month', s: 'header' }, ...ks.map(k => ({ v: headerOf(k), s: 'header' as const }))],
  ];
  for (let m = 1; m <= 12; m++) { const y = `${year}-${String(m).padStart(2, '0')}`; const vals = book.months[y]?.values || {}; rows.push([{ v: d.name, s: 'info' }, { v: monthShort(y), s: 'infoCenter' }, ...ks.map(k => ({ v: vals[k.id]?.v ?? null, s: 'input' as const }))]); }
  const merges = [...b.merges, ...[3, 4, 5, 6].map(r => `A${r + 1}:B${r + 1}`), ...(ks.length > 1 ? [`C4:${colName(last)}4`] : [])];
  const fit = (texts: string[]) => fitHeight(texts.map(t => ({ text: t, width: W })), 9, 30);
  const heights: Record<number, number> = { ...b.heights, 3: fitHeight([{ text: steps, width: W * ks.length }], 10, 34), 4: fit(what), 5: fit(how), 6: fit(grade), 7: 42 };
  for (let i = 0; i < 12; i++) heights[H + 1 + i] = 20;
  const tips = ks.map((k, i) => tipOf(k, `${colName(i + 2)}${H + 2}:${colName(i + 2)}${H + 13}`));
  return [
    { name: 'Monthly report', rows, widths, grid: false, heights, merges, tips, logo, tab: '0A3FBF', landscape: true },
    guideSheet(ks, true),
  ];
}

/** Hoja «Guide»: qué es cada indicador, cómo se escribe y cómo se califica. */
function guideSheet(ks: Kpi[], forDistributor: boolean): Sheet {
  const head = ['Code', 'KPI', 'Group', 'Unit', 'How often', 'How we grade it (A best, F worst)', 'What it means'];
  const widths = [12, 30, 20, 8, 22, 48, 72];
  const rows: Row[] = [
    [{ v: 'Guide · what each KPI means', s: 'title' }],
    [{ v: forDistributor ? 'The numbers we ask you for each month, and how each one is graded.' : `${SMJ.name}. The code in [brackets] in each column header is how the app reads the file.`, s: 'subtitle' }],
    Array.from({ length: head.length }, (_, i) => ({ v: i ? null : 'Each KPI gets a grade from A to F with its scale. An empty value counts as zero until it is filled in.', s: 'meta' as const })),
    [],
    head.map((h, i) => ({ v: h, s: i ? ('header' as const) : ('headerLeft' as const) })),
    ...ks.map(k => [{ v: k.id, s: 'code' as const }, { v: k.name, s: 'cellBold' as const }, { v: groupName(k), s: 'cell' as const }, { v: unitTag(k), s: 'cell' as const }, { v: FREQ[k.freq] || k.freq, s: 'cell' as const }, { v: scaleText(k), s: 'cell' as const }, { v: k.desc, s: 'cell' as const }]),
  ];
  const heights: Record<number, number> = { 0: 34, 1: 20, 2: 24, 3: 8, 4: 26 };
  ks.forEach((k, i) => (heights[5 + i] = fitHeight([{ text: k.name, width: 30 }, { text: scaleText(k), width: 48 }, { text: k.desc, width: 72 }, { text: FREQ[k.freq] || k.freq, width: 22 }], 10, 20)));
  return { name: 'Guide', rows, widths, freeze: { rows: 5 }, grid: false, heights, merges: ['A1:G1', 'A2:G2', 'A3:G3'], landscape: true };
}

/** Hoja «How to fill» de la plantilla general: pasos numerados. */
function howToFillSheet(ym: string): Sheet {
  const steps = [
    'Type each value in its white cell. Percent as a number (96 for 96%). Days as a number.',
    'Leave a cell empty if you don’t have the value yet: it counts as zero until it is updated.',
    'Payment days: if you know them, the app works out the days late from each distributor’s terms.',
    'Do not change the headers: the code in [brackets] tells the app which KPI it is.',
    'Click a white cell to see what the KPI means and how it is graded. The Guide sheet has all of them.',
    'Upload it in Scorecard → Load data. You will see what changes before anything is saved.',
  ];
  const rows: Row[] = [
    [{ v: 'How to fill this file', s: 'title' }],
    [{ v: `Monthly scorecard · ${monthLong(ym)}`, s: 'subtitle' }],
    [{ v: 'Six steps. Nothing is saved until you confirm the preview in the app.', s: 'meta' }, { v: null, s: 'meta' }],
    [],
  ];
  const heights: Record<number, number> = { 0: 34, 1: 20, 2: 24, 3: 10 };
  steps.forEach((t, i) => { rows.push([{ v: i + 1, s: 'stepNum' }, { v: t, s: 'step' }], []); heights[4 + i * 2] = 28; heights[5 + i * 2] = 6; });
  return { name: 'How to fill', rows, widths: [6, 100], grid: false, heights, merges: ['A1:B1', 'A2:B2', 'A3:B3'], landscape: true };
}

// ---------------- columnas recordadas ----------------

const mapFile = () => { const { scorecardDir } = require('./scorecardStore'); return path.join(scorecardDir(), 'mappings.json'); };
export function rememberedMapping(signature: string): Record<string, Target> | null {
  try { const all = JSON.parse(fs.readFileSync(mapFile(), 'utf8')); return all?.[signature] || null; } catch { return null; }
}
export function rememberMapping(signature: string, mapping: Record<string, Target>) {
  const f = mapFile(); let all: Record<string, unknown> = {}; try { all = JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch {}
  const clean: Record<string, Target> = {};
  for (const [k, v] of Object.entries(mapping || {})) if (/^\d{1,3}$/.test(k) && (v === 'distributor' || v === 'month' || v === 'ignore' || (/^kpi:[a-z]+$/.test(v) && kpiOf(v.slice(4))))) clean[k] = v;
  all[signature] = clean;
  const keys = Object.keys(all); if (keys.length > 200) delete all[keys[0]];
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(all, null, 2));
}
export const cleanMapping = (m: unknown): Record<string, Target> | null => {
  if (!m || typeof m !== 'object') return null; const out: Record<string, Target> = {};
  for (const [k, v] of Object.entries(m as Record<string, unknown>)) { const t = cleanText(v, 20); if (/^\d{1,3}$/.test(k) && (t === 'distributor' || t === 'month' || t === 'ignore' || (/^kpi:[a-z]+$/.test(t) && kpiOf(t.slice(4))))) out[k] = t; }
  return Object.keys(out).length ? out : null;
};

/** Guarda los cambios de una vista previa ya revisada en el servidor. */
export function applyChanges(changes: Change[], by: { id: string; name: string }, src: ValueSource, set: (slug: string, ym: string, vals: { kpi: string; v: unknown; note?: unknown }[], by: { id: string; name: string }, src: ValueSource) => unknown): { saved: number; groups: number; failed: { text: string }[] } {
  const groups = new Map<string, Change[]>(); const failed: { text: string }[] = []; let saved = 0;
  for (const c of changes) { const k = `${c.slug}|${c.ym}`; groups.set(k, [...(groups.get(k) || []), c]); }
  for (const [k, cs] of groups) {
    const [slug, ym] = k.split('|');
    try { set(slug, ym, cs.map(c => ({ kpi: c.kpi, v: c.to, ...(c.note ? { note: c.note } : {}) })), by, src); saved += cs.length; }
    catch (e: any) { failed.push({ text: `${cs[0].name} ${ym}: ${String(e?.message || e).slice(0, 160)}` }); }
  }
  return { saved, groups: groups.size, failed };
}
