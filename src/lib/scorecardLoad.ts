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
const TEMPLATE_KPIS = () => [...SMJ.kpis.filter(k => k.id !== 'paylate'), kpiOf('pay')!, kpiOf('paylate')!];

/** Plantilla para llenar: una fila por distribuidor, una columna por indicador, con lo que ya está cargado. */
export function templateSheets(list: Distributor[], ym: string, book: (slug: string) => Book) {
  const ks = TEMPLATE_KPIS();
  const rows: (string | number | null)[][] = [['Distributor', 'Month', ...ks.map(headerOf)]];
  for (const d of list) { const vals = book(d.slug).months[ym]?.values || {}; rows.push([d.name, ym, ...ks.map(k => vals[k.id]?.v ?? null)]); }
  return [
    { name: 'Scorecard', rows, widths: [34, 10, ...ks.map(() => 18)], freezeHeader: true },
    guideSheet(ks),
    { name: 'How to fill', rows: [['How to fill'], ['Type each value in its column. Percent as a number (96 for 96%). Days as a number.'], ['Leave a cell empty if you don’t have the value yet: it counts as zero until it is updated.'], ['Payment days: if you know them, the app works out the days late from each distributor’s terms.'], ['Do not change the headers: the code in [brackets] tells the app which KPI it is.'], ['Upload it in Scorecard → Load data. You will see what changes before anything is saved.']], widths: [110] },
  ];
}
/** Plantilla para el distribuidor: solo lo que él reporta, un mes por fila. */
export function distributorTemplate(d: Distributor, year: number, book: Book) {
  const ks = ['sellout', 'invdays', 'nd'].map(id => kpiOf(id)!);
  const rows: (string | number | null)[][] = [['Distributor', 'Month', ...ks.map(headerOf)]];
  for (let m = 1; m <= 12; m++) { const y = `${year}-${String(m).padStart(2, '0')}`; const vals = book.months[y]?.values || {}; rows.push([d.name, y, ...ks.map(k => vals[k.id]?.v ?? null)]); }
  return [{ name: 'Monthly report', rows, widths: [34, 10, 26, 30, 30], freezeHeader: true }, guideSheet(ks)];
}
function guideSheet(ks: Kpi[]) {
  return { name: 'Guide', rows: [['Code', 'KPI', 'Unit', 'Frequency', 'Scale', 'What it means'], ...ks.map(k => [k.id, k.name, unitTag(k), FREQ[k.freq] || k.freq, scaleText(k), k.desc])], widths: [12, 34, 8, 20, 54, 80], freezeHeader: true };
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
