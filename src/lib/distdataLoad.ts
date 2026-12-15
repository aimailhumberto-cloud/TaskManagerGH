/**
 * Carga de los datos del distribuidor: archivo (.xlsx con las 6 hojas, o un .csv por tabla) → vista previa → confirmar → aplicar.
 * Igual que la carga del Scorecard (scorecardLoad.ts): la vista previa se guarda en el servidor 20 minutos y al confirmar se aplica
 * exactamente lo que se vio, nunca lo que mande la pantalla; las columnas se reconocen por nombre y lo asignado se recuerda por firma.
 * Lectura con reglas fijas: ningún dato del distribuidor va a un modelo de IA.
 */
import {
  CHANNELS, Customer, Dataset, FIELDS, FIELD_SYNONYMS, FieldDef, Forecast, Issue, Order, Params, Period, Price, REQUIRED_TABLES, Sale, SkuMaster, StockRow, TABLES, TableName,
  addDays, addMonthsTo, alertsFor, distributorLines, emptyDataset, isMonthEnd, kpisFor, merge, monthEnd, monthOf, monthStart, toDay, toMonth, toNumber,
} from './distdata';
import { LoadRecord, addLoad, getData, getEquiv, getParams, listLoads, listSkus, rememberFields, rememberedFields, saveData, saveOriginal } from './distdataStore';
import { parseDelimited } from './scorecardLoad';
import { Distributor, Person } from './scorecard';
import { XlsxError, readXlsxSheets, type Sheet, type StyledCell, type Value, type Logo } from './xlsx';

export const GENERIC_CUSTOMER = 'HISTORICAL';
const MAX_DATA_ROWS = 200_000;
const nrm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[-_/.]+/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const SHEET_NAMES: Record<TableName, string[]> = {
  sales: ['sales', 'ventas', 'sell out', 'sellout', 'venta'], stock: ['stock', 'inventario', 'inventory', 'existencias'], orders: ['orders', 'pedidos', 'ordenes', 'pos', 'po'],
  customers: ['customers', 'clientes', 'customer list', 'outlets'], forecast: ['forecast', 'pronostico', 'pronosticos'], prices: ['prices', 'precios', 'price list'],
};
export function tableOfSheet(name: string): TableName | null {
  const n = nrm(name); if (!n) return null;
  for (const t of TABLES) if (SHEET_NAMES[t].includes(n)) return t;
  for (const t of TABLES) if (SHEET_NAMES[t].some(x => n.startsWith(x + ' ') || n.endsWith(' ' + x))) return t;
  return null;
}

/** Hojas del archivo, cada una con la tabla que parece (por nombre de hoja; un .csv por su nombre de archivo o por `table`). */
export function readBook(buf: Buffer, fileName: string, table?: TableName | null): { name: string; table: TableName | null; rows: string[][] }[] {
  const isXlsx = buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
  if (isXlsx) return readXlsxSheets(buf, { maxRows: MAX_DATA_ROWS }).map(s => ({ ...s, table: tableOfSheet(s.name) }));
  const text = buf.toString('utf8').replace(/^﻿/, '');
  if (/[\x00-\x08]/.test(text.slice(0, 2000))) throw new XlsxError('This file is not an Excel (.xlsx) or a CSV in UTF-8.');
  const rows = parseDelimited(text);
  if (rows.length > MAX_DATA_ROWS) throw new XlsxError(`The CSV has more than ${MAX_DATA_ROWS.toLocaleString('en-US')} rows. Split it by period.`);
  const base = fileName.replace(/\.[a-z0-9]+$/i, '');
  return [{ name: base || 'csv', table: table || tableOfSheet(base) || tableOfSheet(base.split(/[ _-]/).pop() || ''), rows }];
}

// ---------------- columnas ----------------

export interface SheetMap { sheet: string; table: TableName; headerRow: number; headers: string[]; fields: Record<string, number>; unmapped: string[]; missing: string[]; signature: string }
const fieldNames = (t: TableName) => FIELDS[t].map(f => f.name);
function fieldFor(t: TableName, header: string): string | null {
  const h = nrm(header); if (!h) return null;
  for (const f of FIELDS[t]) if (nrm(f.name) === h) return f.name;
  for (const f of FIELDS[t]) if ((FIELD_SYNONYMS[f.name] || []).some(s => nrm(s) === h)) return f.name;
  return null;
}
const sigOf = (headers: string[]) => headers.map(nrm).join('|').slice(0, 500);
/**
 * Fila de encabezados (la de más campos reconocidos en las primeras 15) y qué columna es cada campo.
 * Manda: lo que la persona asignó en la vista previa > el nombre exacto > lo recordado por firma > los sinónimos.
 */
export function mapSheet(sheet: string, t: TableName, rows: string[][], chosen?: Record<string, string> | null): SheetMap {
  let headerRow = 0, best = -1;
  for (let r = 0; r < Math.min(15, rows.length); r++) { const n = (rows[r] || []).filter(h => fieldFor(t, h)).length; if (n > best) { best = n; headerRow = r; } }
  const headers = (rows[headerRow] || []).map(h => String(h ?? '').trim());
  const signature = sigOf(headers);
  const remembered = rememberedFields(t, signature) || {};
  const fields: Record<string, number> = {}; const unmapped: string[] = [];
  headers.forEach((h, i) => {
    if (!h) return;
    const pick = chosen?.[h] ?? (fieldNames(t).includes(h) ? h : undefined) ?? remembered[h] ?? fieldFor(t, h) ?? null;
    if (pick && pick !== 'ignore' && fieldNames(t).includes(pick) && fields[pick] === undefined) fields[pick] = i; else if (pick !== 'ignore') unmapped.push(h);
  });
  const missing = FIELDS[t].filter(f => f.req === true && fields[f.name] === undefined).map(f => f.name);
  return { sheet, table: t, headerRow, headers, fields, unmapped, missing, signature };
}

// ---------------- filas ----------------

interface Parsed { ds: Dataset; issues: Issue[]; unknownSkus: Map<string, number>; skuCodes: Set<string> }
const MAX_ISSUES = 400;

function parseRows(m: SheetMap, rows: string[][], resolveSku: (c: string) => string | null, out: Parsed) {
  const t = m.table; const defs = new Map(FIELDS[t].map(f => [f.name, f]));
  const push = (i: Issue) => { if (out.issues.length < MAX_ISSUES) out.issues.push(i); };
  for (let r = m.headerRow + 1; r < rows.length; r++) {
    const row = rows[r] || []; if (!row.some(c => String(c ?? '').trim())) continue;
    const excelRow = r + 1;
    const get = (f: string) => (m.fields[f] === undefined ? '' : String(row[m.fields[f]] ?? '').trim());
    let bad = false;
    const val = (f: string): any => {
      const d = defs.get(f) as FieldDef; const raw = get(f);
      if (!raw) { if (d.req === true) { push({ level: 'error', table: t, row: excelRow, field: f, text: `${t} row ${excelRow}: ${f} is empty.` }); bad = true; } return undefined; }
      if (d.kind === 'date') { const v = toDay(raw); if (!v) { push({ level: 'error', table: t, row: excelRow, field: f, text: `${t} row ${excelRow}: "${raw}" is not a date (use YYYY-MM-DD).` }); bad = true; } return v || undefined; }
      if (d.kind === 'month') { const v = toMonth(raw); if (!v) { push({ level: 'error', table: t, row: excelRow, field: f, text: `${t} row ${excelRow}: "${raw}" is not a month (use YYYY-MM).` }); bad = true; } return v || undefined; }
      if (d.kind === 'number') { const v = toNumber(raw); if (v === null || Number.isNaN(v)) { push({ level: 'error', table: t, row: excelRow, field: f, text: `${t} row ${excelRow}: ${f} "${raw}" is not a number.` }); bad = true; return undefined; } return v; }
      if (d.kind === 'enum') { const v = raw.toLowerCase().trim(); const ok = d.values!.map(x => x.toLowerCase()); const i = ok.indexOf(v === 'food service' ? 'foodservice' : v); if (i < 0) { push({ level: 'error', table: t, row: excelRow, field: f, text: `${t} row ${excelRow}: ${f} "${raw}" must be one of ${d.values!.slice(0, 8).join(', ')}.` }); bad = true; return undefined; } return d.values![i]; }
      if (d.kind === 'yesno') return /^(y|yes|si|sí|true|1|x)$/i.test(raw);
      return raw.slice(0, 120);
    };
    const sku = (f = 'sku_code') => {
      const code = get(f); if (!code) return undefined;
      const s = resolveSku(code); if (!s) { out.unknownSkus.set(code, (out.unknownSkus.get(code) || 0) + 1); bad = true; return undefined; }
      out.skuCodes.add(s); return s;
    };
    if (t === 'sales') {
      const rec: Partial<Sale> = { date: val('date'), customer: val('customer_code'), sku: sku(), cases: val('cases'), doc: val('doc_type') };
      const inv = val('invoice_no'), ord = val('cases_ordered'), value = val('net_value'), cur = val('currency'), rep = val('salesperson_code');
      if (rec.cases !== undefined && rec.cases < 0 && rec.doc !== 'return') { push({ level: 'error', table: t, row: excelRow, field: 'cases', text: `sales row ${excelRow}: negative cases (${rec.cases}) need doc_type = return.` }); bad = true; }
      if (value !== undefined && !cur) push({ level: 'alert', table: t, row: excelRow, field: 'currency', text: `sales row ${excelRow}: net_value without currency.` });
      if (bad) continue;
      out.ds.sales.push({ ...(rec as Sale), ...(inv ? { invoice: inv } : {}), ...(ord !== undefined ? { ordered: ord } : {}), ...(value !== undefined ? { value } : {}), ...(cur ? { currency: cur } : {}), ...(rep ? { rep } : {}) });
    } else if (t === 'stock') {
      const rec = { date: val('snapshot_date'), wh: val('warehouse_code'), sku: sku(), lot: val('lot'), bb: val('best_before'), cases: val('cases_on_hand'), status: val('status') };
      if (rec.cases !== undefined && rec.cases < 0) { push({ level: 'error', table: t, row: excelRow, field: 'cases_on_hand', text: `stock row ${excelRow}: negative stock (${rec.cases}).` }); bad = true; }
      if (bad) continue;
      const r: StockRow = { date: rec.date, wh: rec.wh, sku: rec.sku!, bb: rec.bb, cases: rec.cases, status: rec.status }; if (rec.lot) r.lot = rec.lot; out.ds.stock.push(r);
    } else if (t === 'orders') {
      const rec = { po: val('po_number'), sku: sku(), cases: val('cases'), status: val('status'), orderDate: val('order_date'), shipDate: val('ship_date'), eta: val('eta'), received: val('received_date') };
      if (!rec.po && rec.status && rec.status !== 'planned') { push({ level: 'error', table: t, row: excelRow, field: 'po_number', text: `orders row ${excelRow}: po_number is empty but status is ${rec.status} (only planned orders have no PO).` }); bad = true; }
      if (rec.status === 'received' && !rec.received) push({ level: 'alert', table: t, row: excelRow, field: 'received_date', text: `orders row ${excelRow}: received without received_date; the eta is used.` });
      if ((rec.status === 'shipped' || rec.status === 'received') && !rec.shipDate) push({ level: 'alert', table: t, row: excelRow, field: 'ship_date', text: `orders row ${excelRow}: ${rec.status} without ship_date.` });
      if (bad) continue;
      const o: Order = { sku: rec.sku!, cases: rec.cases, status: rec.status, orderDate: rec.orderDate, eta: rec.eta };
      if (rec.po) o.po = rec.po; if (rec.shipDate) o.shipDate = rec.shipDate; if (rec.received) o.received = rec.received; out.ds.orders.push(o);
    } else if (t === 'customers') {
      const rec = { code: val('customer_code'), name: val('customer_name'), chain: val('chain'), channel: val('channel'), sub: val('sub_channel'), city: val('city'), district: val('district'), lat: val('latitude'), lon: val('longitude'), rep: val('salesperson_code'), status: val('status'), target: val('target_outlet') };
      if (bad) continue;
      const c: Customer = { code: rec.code, name: rec.name, channel: rec.channel, city: rec.city, status: rec.status };
      for (const k of ['chain', 'sub', 'district', 'lat', 'lon', 'rep', 'target'] as const) if ((rec as any)[k] !== undefined) (c as any)[k] = (rec as any)[k];
      if (c.code.toUpperCase() === GENERIC_CUSTOMER) c.generic = true;
      out.ds.customers.push(c);
    } else if (t === 'forecast') {
      const rec = { made: val('forecast_date'), month: val('month'), sku: sku(), cases: val('cases') };
      if (bad) continue; out.ds.forecast.push(rec as Forecast);
    } else if (t === 'prices') {
      const rec = { from: val('valid_from'), sku: sku(), channel: val('channel'), trade: val('price_to_trade'), rsp: val('rsp'), promo: val('promo_price'), currency: val('currency') };
      if ((rec.trade !== undefined || rec.rsp !== undefined || rec.promo !== undefined) && !rec.currency) push({ level: 'alert', table: t, row: excelRow, field: 'currency', text: `prices row ${excelRow}: price without currency.` });
      if (bad) continue;
      const p: Price = { from: rec.from, sku: rec.sku! }; for (const k of ['channel', 'trade', 'rsp', 'promo', 'currency'] as const) if ((rec as any)[k] !== undefined) (p as any)[k] = (rec as any)[k];
      out.ds.prices.push(p);
    }
  }
}

/** Período de la venta: el que se diga o, si no, de la primera a la última fecha; venta por mes (todas al cierre de mes) empieza el día 1. */
export function salesPeriod(sales: Sale[], given?: { from?: string; to?: string } | null): { from: string; to: string; grain: 'day' | 'month' } | null {
  if (!sales.length) return null;
  const dates = [...new Set(sales.map(s => s.date))].sort(); const max = dates[dates.length - 1];
  const monthly = dates.every(d => isMonthEnd(d) || d === max) && dates.length <= 36 && new Set(dates.map(monthOf)).size === dates.length;
  const from = given?.from || (monthly ? monthStart(monthOf(dates[0])) : dates[0]);
  const to = given?.to || max;
  return { from, to, grain: monthly ? 'month' : 'day' };
}

// ---------------- vista previa ----------------

export interface PreviewInput { slug: string; fileName: string; buf: Buffer; table?: TableName | null; period?: { from?: string; to?: string } | null; mapping?: Record<string, Record<string, string>> | null; equiv?: Record<string, string> | null; loadId: string }
export interface Preview {
  ok: boolean; errors: Issue[]; alerts: Issue[]; errorCount: number;
  sheets: { sheet: string; table: TableName | null; rows: number; headers: string[]; fields: Record<string, number>; unmapped: string[]; missing: string[] }[];
  unknownSkus: { code: string; rows: number }[];
  counts: Partial<Record<TableName, number>>; replaced: Partial<Record<TableName, number>>;
  periods: Pick<Period, 'table' | 'from' | 'to' | 'grain'>[];
  totals: { salesCases: number; stockCases: number; ordersCases: number; customers: number };
  after: { asOf: string | null; rateDays: number; brands: { brand: string; rate: number; days: (number | null)[]; suggested: (number | null)[]; low: boolean; atRisk: number }[]; months: string[] };
  kpis: { ym: string; values: { kpi: string; v: number; note: string }[] }[];
  summary: string;
}
export interface Prepared { preview: Preview; incoming: Dataset; signatures: { table: TableName; signature: string; fields: Record<string, string> }[] }

const r0 = Math.round;
/** Arma la vista previa sin guardar nada. */
export function prepare(input: PreviewInput, d: Distributor, now = new Date()): Prepared {
  const sheets = readBook(input.buf, input.fileName, input.table);
  const master = listSkus(); const equiv = { ...getEquiv(input.slug), ...(input.equiv || {}) }; const params = getParams(input.slug);
  const saved = getData(input.slug);
  const bySku = new Set(master.map(s => s.code)); const upper = new Map(master.map(s => [s.code.toUpperCase(), s.code]));
  const resolveSku = (c: string) => (bySku.has(c) ? c : upper.get(c.toUpperCase()) || (equiv[c] && bySku.has(equiv[c]) ? equiv[c] : null));
  const parsed: Parsed = { ds: emptyDataset(), issues: [], unknownSkus: new Map(), skuCodes: new Set() };
  const maps: SheetMap[] = []; const seen = new Set<TableName>();
  const sheetInfo: Preview['sheets'] = [];
  for (const sh of sheets) {
    if (!sh.table) { if (!/^(guide|guia|readme|instructions|instrucciones)$/i.test(nrm(sh.name))) sheetInfo.push({ sheet: sh.name, table: null, rows: sh.rows.length, headers: [], fields: {}, unmapped: [], missing: [] }); continue; }
    if (seen.has(sh.table)) { parsed.issues.push({ level: 'error', table: 'file', text: `Two sheets are "${sh.table}". Keep only one.` }); continue; }
    seen.add(sh.table);
    const m = mapSheet(sh.name, sh.table, sh.rows, input.mapping?.[sh.table]); maps.push(m);
    sheetInfo.push({ sheet: sh.name, table: sh.table, rows: Math.max(0, sh.rows.length - m.headerRow - 1), headers: m.headers, fields: m.fields, unmapped: m.unmapped, missing: m.missing });
    for (const f of m.missing) parsed.issues.push({ level: 'error', table: sh.table, field: f, text: `Sheet "${sh.name}" (${sh.table}) has no column for ${f}. Name it exactly "${f}" or choose it in the list.` });
    if (!m.missing.length) parseRows(m, sh.rows, resolveSku, parsed);
  }
  const single = sheets.length === 1 && !!sheets[0].table;
  if (!single) for (const t of REQUIRED_TABLES) if (!seen.has(t) && !(t === 'customers' && saved.customers.length)) parsed.issues.push({ level: 'error', table: 'file', text: `The ${t} sheet is missing. The file needs: ${REQUIRED_TABLES.join(', ')} (forecast and prices are optional).` });
  if (!seen.size) parsed.issues.push({ level: 'error', table: 'file', text: 'No sheet looks like sales, stock, orders, customers, forecast or prices. Name the sheets (or the CSV) like the template.' });
  for (const [code, n] of parsed.unknownSkus) parsed.issues.push({ level: 'error', table: 'file', code: 'sku', text: `Product code "${code}" (${n} rows) is not in the SMJ product list nor mapped. Map it below.` });
  // Cliente genérico de la venta histórica: se agrega solo, marcado así.
  if (parsed.ds.sales.some(s => s.customer.toUpperCase() === GENERIC_CUSTOMER) && !parsed.ds.customers.some(c => c.generic) && !saved.customers.some(c => c.generic))
    parsed.ds.customers.push({ code: GENERIC_CUSTOMER, name: 'Historical sales (no customer detail)', channel: 'other', city: '-', status: 'inactive', generic: true });
  // Clientes de la venta que no están en customers.
  const known = new Set([...parsed.ds.customers, ...saved.customers].map(c => c.code));
  const missingCust = new Map<string, number>(); for (const s of parsed.ds.sales) if (!known.has(s.customer)) missingCust.set(s.customer, (missingCust.get(s.customer) || 0) + 1);
  for (const [c, n] of [...missingCust].slice(0, 30)) parsed.issues.push({ level: 'error', table: 'sales', code: 'customer', text: `Customer "${c}" (${n} sales rows) is not in the customers sheet.` });
  if (missingCust.size > 30) parsed.issues.push({ level: 'error', table: 'sales', code: 'customer', text: `…and ${missingCust.size - 30} more customer codes not in customers.` });
  // Períodos de lo que trae.
  const periods: Period[] = [];
  const sp = salesPeriod(parsed.ds.sales, input.period);
  if (sp) {
    if (input.period?.from || input.period?.to) for (const s of parsed.ds.sales) if (s.date < sp.from || s.date > sp.to) { parsed.issues.push({ level: 'error', table: 'sales', field: 'date', text: `A sale on ${s.date} is outside the period ${sp.from} to ${sp.to}.` }); break; }
    periods.push({ table: 'sales', ...sp, loadId: input.loadId, at: now.toISOString() });
  }
  for (const d0 of [...new Set(parsed.ds.stock.map(r => r.date))].sort()) periods.push({ table: 'stock', from: d0, to: d0, grain: 'day', loadId: input.loadId, at: now.toISOString() });
  if (parsed.ds.orders.length) { const ds0 = parsed.ds.orders.map(o => o.orderDate).sort(); periods.push({ table: 'orders', from: ds0[0], to: ds0[ds0.length - 1], grain: 'day', loadId: input.loadId, at: now.toISOString() }); }
  for (const d0 of [...new Set(parsed.ds.forecast.map(f => f.made))].sort()) periods.push({ table: 'forecast', from: d0, to: d0, grain: 'day', loadId: input.loadId, at: now.toISOString() });
  parsed.ds.periods = periods;

  const errors = parsed.issues.filter(i => i.level === 'error'); const alerts = [...parsed.issues.filter(i => i.level === 'alert'), ...(errors.length ? [] : alertsFor(parsed.ds, saved, master, params))];
  const after = merge(saved, parsed.ds);
  const inR = (tb: TableName, dt: string) => periods.some(p => p.table === tb && dt >= p.from && dt <= p.to);
  const replaced: Preview['replaced'] = {
    sales: saved.sales.filter(s => inR('sales', s.date)).length, stock: saved.stock.filter(r => parsed.ds.stock.some(x => x.date === r.date)).length,
    customers: saved.customers.filter(c => parsed.ds.customers.some(x => x.code === c.code)).length,
  };
  const counts: Preview['counts'] = {}; for (const tb of TABLES) if ((parsed.ds as any)[tb].length) counts[tb] = (parsed.ds as any)[tb].length;
  const proj = errors.length ? null : distributorLines(after, master, params, { closed: 0, ahead: 4 });
  const monthsTouched = new Set<string>();
  if (sp) for (let m = monthOf(sp.from); m <= monthOf(sp.to); m = addMonthsTo(m, 1)) monthsTouched.add(m);
  for (const r of parsed.ds.stock) monthsTouched.add(monthOf(r.date));
  const loadsAfter = [...listLoads(input.slug).map(l => ({ at: l.at, periods: l.periods })), { at: now.toISOString(), periods }];
  // Solo meses terminados: hasta donde llega la data (venta o foto de inventario), con una semana de holgura.
  const dataEnd = [sp?.to || '', ...parsed.ds.stock.map(r => r.date)].sort().pop() || '';
  const done = (ym: string) => !!dataEnd && monthEnd(ym) <= addDays(dataEnd, 7);
  const kpis = errors.length ? [] : [...monthsTouched].filter(done).sort().slice(-6).map(ym => ({ ym, values: kpisFor(after, master, params, ym, loadsAfter as any) })).filter(k => k.values.length);
  const totals = {
    salesCases: r0(parsed.ds.sales.reduce((a, s) => a + (s.doc === 'return' ? -Math.abs(s.cases) : s.cases), 0)),
    stockCases: r0(parsed.ds.stock.filter(r => r.status === 'available').reduce((a, r) => a + r.cases, 0)),
    ordersCases: r0(parsed.ds.orders.filter(o => o.status !== 'cancelled').reduce((a, o) => a + o.cases, 0)),
    customers: parsed.ds.customers.filter(c => !c.generic).length,
  };
  const brands = proj ? proj.lines.map(l => ({ brand: l.label, rate: Math.round(l.rate * 10) / 10, days: l.months.map(m => m.days), suggested: l.months.map(m => m.suggested), low: l.months.some(m => m.low), atRisk: l.risk.atRisk })) : [];
  const summary = [
    sp ? `Sales ${sp.from} to ${sp.to}: ${totals.salesCases.toLocaleString('en-US')} cases${sp.grain === 'month' ? ' (monthly)' : ''}` : '',
    parsed.ds.stock.length ? `stock on ${[...new Set(parsed.ds.stock.map(r => r.date))].sort().pop()}: ${totals.stockCases.toLocaleString('en-US')} cases available` : '',
    parsed.ds.orders.length ? `${new Set(parsed.ds.orders.map(o => o.po || 'planned')).size} POs, ${totals.ordersCases.toLocaleString('en-US')} cases` : '',
    totals.customers ? `${totals.customers} customers` : '',
  ].filter(Boolean).join(' · ');
  const preview: Preview = {
    ok: !errors.length, errors: errors.slice(0, 120), alerts: alerts.slice(0, 200), errorCount: errors.length, sheets: sheetInfo,
    unknownSkus: [...parsed.unknownSkus].map(([code, rows]) => ({ code, rows })).sort((a, b) => b.rows - a.rows),
    counts, replaced, periods: periods.map(({ table, from, to, grain }) => ({ table, from, to, grain })), totals,
    after: { asOf: proj?.asOf || null, rateDays: proj?.rateDays || 0, brands, months: proj?.months || [] }, kpis, summary,
  };
  const signatures = maps.map(m => ({ table: m.table, signature: m.signature, fields: Object.fromEntries(Object.entries(m.fields).map(([f, i]) => [m.headers[i], f])) }));
  void d;
  return { preview, incoming: parsed.ds, signatures };
}

// ---------------- aplicar ----------------

export interface Applied { load: LoadRecord; proposed: { ym: string; kpis: string[] }[]; fiche: { ok: boolean; why?: string; changeId?: string } | null }
/**
 * Aplica una vista previa sin errores: reemplaza los períodos que trae, guarda el original y el registro, recuerda columnas y equivalencias,
 * y deja los indicadores del mes como propuesta en el Scorecard (no cuentan hasta que alguien los acepta).
 */
export function applyPrepared(slug: string, prep: Prepared, info: { id: string; fileName: string; buf: Buffer; by: Person; equiv?: Record<string, string> | null }, deps: {
  propose: (ym: string, vals: { kpi: string; v: number; note: string }[]) => string[];
}, now = new Date()): Omit<Applied, 'fiche'> {
  if (!prep.preview.ok) throw new Error('The file still has errors.');
  const saved = getData(slug); const merged = merge(saved, prep.incoming);
  saveData(slug, merged);
  const original = saveOriginal(slug, info.id, info.fileName, info.buf);
  for (const s of prep.signatures) if (Object.keys(s.fields).length) rememberFields(s.table, s.signature, s.fields);
  const proposed: { ym: string; kpis: string[] }[] = [];
  for (const k of prep.preview.kpis) {
    try { const done = deps.propose(k.ym, k.values.map(v => ({ ...v, note: `Distributor data (load ${info.id}): ${v.note}` }))); if (done.length) proposed.push({ ym: k.ym, kpis: done }); } catch { /* mes cerrado: no se propone */ }
  }
  const p = prep.preview;
  const days = p.after.brands.map(b => `${b.brand} ${b.days[0] ?? '–'}d`).slice(0, 6).join(', ');
  const rec: LoadRecord = {
    id: info.id, at: now.toISOString(), by: info.by, file: info.fileName.slice(0, 120), original,
    periods: p.periods, counts: p.counts, replaced: p.replaced, alerts: p.alerts.map(a => a.text).slice(0, 50),
    summary: `${p.summary}${days ? `. Inventory days at the end of ${p.after.months[0] || ''}: ${days}` : ''}.`, proposed,
  };
  addLoad(slug, rec);
  return { load: rec, proposed };
}

// ---------------- plantilla ----------------

const H = (v: Value): StyledCell => ({ v, s: 'header' });
/** Plantilla vacía: hoja «Guide» con qué es cada campo y una hoja por tabla con los encabezados exactos. */
export function dataTemplate(d: Distributor | null, opts: { logo?: Logo | null; now?: Date } = {}): Sheet[] {
  const now = opts.now || new Date();
  const guideRows: (Value | StyledCell)[][] = [
    [null, { v: 'Distributor data for SMJ', s: 'title' }],
    [null, { v: `${d ? `${d.name} · ` : ''}one file a month, by day 5, with last month (standard level: every Monday with last week). Template of ${now.toISOString().slice(0, 10)}.`, s: 'subtitle' }],
    [null, { v: 'Fill the sheets with your raw data. Field names in row 1 stay exactly as they are. Quantities always in physical SMJ cases. Dates YYYY-MM-DD.', s: 'lead' }],
    [null, { v: 'Each file replaces the period it brings: if you send November again, November is replaced, not added.', s: 'lead' }],
    [],
  ];
  const tips: { range: string; title: string; text: string }[] = [];
  for (const tb of TABLES) {
    guideRows.push([null, { v: `${tb}${REQUIRED_TABLES.includes(tb) ? ' (required)' : ' (optional)'}`, s: 'group' }, { v: '', s: 'group' }, { v: '', s: 'group' }]);
    guideRows.push([null, H('field'), H('required'), H('what it is')]);
    for (const f of FIELDS[tb]) guideRows.push([null, { v: f.name, s: 'code' }, { v: f.req === true ? 'yes' : f.req === 'cond' ? 'when it applies' : 'no', s: 'cell' }, { v: f.help + (f.values ? ` Values: ${f.values.join(', ')}.` : ''), s: 'cell' }]);
    guideRows.push([]);
  }
  guideRows.push([null, { v: 'Customer channels (SMJ list)', s: 'group' }, { v: '', s: 'group' }, { v: '', s: 'group' }]);
  guideRows.push([null, { v: CHANNELS.join(', '), s: 'cell' }]);
  const guide: Sheet = { name: 'Guide', rows: guideRows, widths: [2, 24, 16, 90], grid: false, logo: opts.logo || null, heights: { 0: 40 }, tab: '0A3FBF' };
  const sheets: Sheet[] = [guide];
  for (const tb of TABLES) {
    const fs = FIELDS[tb];
    sheets.push({ name: tb, rows: [fs.map(f => H(f.name))], widths: fs.map(f => Math.max(14, f.name.length + 4)), freezeHeader: true, tips: fs.map((f, i) => ({ range: `${String.fromCharCode(65 + i)}1:${String.fromCharCode(65 + i)}5000`, title: f.name, text: f.help + (f.values ? ` Values: ${f.values.join(', ')}.` : '') })) });
  }
  void tips;
  return sheets;
}

/** Plantilla del maestro de productos (una hoja «skus»). */
export function skuTemplate(master: SkuMaster[]): Sheet[] {
  const head = ['sku_code', 'brand', 'flavour', 'size', 'units_per_case', 'shelf_life_days', 'priority', 'active'];
  return [{ name: 'skus', rows: [head.map(h => H(h)), ...master.map(s => [s.code, s.brand, s.flavour || '', s.size || '', s.unitsPerCase ?? '', s.shelfLifeDays ?? '', s.priority ? 'yes' : 'no', s.active ? 'yes' : 'no'])], widths: [16, 18, 18, 12, 14, 16, 10, 10], freezeHeader: true }];
}
/** Lee un maestro de productos (xlsx o csv) con encabezados como la plantilla. */
export function readSkuFile(buf: Buffer, fileName: string): { skus: Record<string, unknown>[]; problems: string[] } {
  const sheets = readBook(buf, fileName, null); const rows = (sheets.find(s => /sku|product/i.test(s.name)) || sheets[0])?.rows || [];
  const head = (rows[0] || []).map(nrm); const at = (n: string[]) => head.findIndex(h => n.includes(h));
  const ix = { code: at(['sku code', 'sku', 'code', 'codigo']), brand: at(['brand', 'marca']), flavour: at(['flavour', 'flavor', 'sabor']), size: at(['size', 'tamano', 'presentacion']), upc: at(['units per case', 'unidades por caja']), shelf: at(['shelf life days', 'shelf life', 'vida util', 'vida util dias']), prio: at(['priority', 'prioritario']), active: at(['active', 'activo']) };
  const problems: string[] = []; if (ix.code < 0 || ix.brand < 0) return { skus: [], problems: ['The file needs at least the columns sku_code and brand.'] };
  const skus = rows.slice(1).filter(r => String(r[ix.code] ?? '').trim()).map(r => ({ code: r[ix.code], brand: r[ix.brand], flavour: ix.flavour >= 0 ? r[ix.flavour] : '', size: ix.size >= 0 ? r[ix.size] : '', unitsPerCase: ix.upc >= 0 ? r[ix.upc] : '', shelfLifeDays: ix.shelf >= 0 ? r[ix.shelf] : '', priority: ix.prio >= 0 ? r[ix.prio] : '', active: ix.active >= 0 ? (r[ix.active] || 'yes') : 'yes' }));
  return { skus, problems };
}

/** Monto mensual del distribuidor en una línea para la ficha del Cerebro (lo que pasó con la carga). */
export const ficheLine = (d: Distributor, rec: LoadRecord) => `Distributor data loaded by ${rec.by.name}: ${rec.summary}${rec.alerts.length ? ` Alerts: ${rec.alerts.length}.` : ''}`.slice(0, 700);
export { monthEnd };
