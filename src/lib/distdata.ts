/**
 * Estándar de datos del distribuidor (diseño aprobado por HB el 15-dic): las 6 tablas, sus reglas y TODOS los cálculos.
 * Modelo puro: no lee ni escribe disco. Los números (venta diaria, días de inventario, pedido sugerido, riesgo de vencimiento
 * e indicadores del Scorecard) se calculan siempre aquí a partir de la data cargada; nunca se guardan como cifras fijas.
 *
 * Reglas del cálculo (las del prototipo de Belice, «Distribuidores - inventario y pedidos por mes»):
 *   venta diaria   = cajas vendidas (sale + free − return) en el período cargado de los últimos 90 días / días de ese período.
 *                    Un período mensual (venta por mes) cuenta entero: «sep a 25 nov» son 86 días.
 *   días           = inventario available / venta diaria.
 *   sugerido (mes) = pedido colocado el día `orderDay` llega `leadTimeDays` después; lleva la marca a la cobertura objetivo
 *                    al cierre del mes de llegada (con tope de vida útil: shelf_life − 28 días de edad al llegar − 30 para la tienda).
 *                    Si ese mes ya hay pedido real (orders colocados), los meses siguientes usan el real.
 */

// ---------------- tablas ----------------

export type DocType = 'sale' | 'return' | 'free';
export type StockStatus = 'available' | 'blocked' | 'damaged';
export type OrderStatus = 'planned' | 'placed' | 'shipped' | 'received' | 'cancelled';
export type Channel = 'supermarket' | 'minimarket' | 'convenience' | 'wholesale' | 'foodservice' | 'other';
export const CHANNELS: Channel[] = ['supermarket', 'minimarket', 'convenience', 'wholesale', 'foodservice', 'other'];
export const CURRENCIES = ['BZD', 'CAD', 'USD', 'PAB', 'TTD', 'JMD', 'BBD', 'XCD', 'GYD', 'SRD', 'ZAR', 'EUR', 'GBP'];

export interface Sale { date: string; customer: string; sku: string; cases: number; doc: DocType; invoice?: string; ordered?: number; value?: number; currency?: string; rep?: string }
export interface StockRow { date: string; wh: string; sku: string; lot?: string; bb: string; cases: number; status: StockStatus }
export interface Order { po?: string; sku: string; cases: number; status: OrderStatus; orderDate: string; shipDate?: string; eta: string; received?: string }
export interface Customer { code: string; name: string; chain?: string; channel: Channel; sub?: string; city: string; district?: string; lat?: number; lon?: number; rep?: string; status: 'active' | 'inactive'; target?: boolean; generic?: boolean }
export interface Forecast { made: string; month: string; sku: string; cases: number }
export interface Price { from: string; sku: string; channel?: string; trade?: number; rsp?: number; promo?: number; currency?: string }

export type TableName = 'sales' | 'stock' | 'orders' | 'customers' | 'forecast' | 'prices';
export const TABLES: TableName[] = ['sales', 'stock', 'orders', 'customers', 'forecast', 'prices'];
export const REQUIRED_TABLES: TableName[] = ['sales', 'stock', 'orders', 'customers'];

/** Un campo de una tabla: nombre exacto (en inglés), si es obligatorio y qué es (para la hoja «Guide» y la vista previa). */
export interface FieldDef { name: string; kind: 'date' | 'text' | 'number' | 'enum' | 'month' | 'yesno'; req: boolean | 'cond'; help: string; values?: readonly string[] }
export const FIELDS: Record<TableName, FieldDef[]> = {
  sales: [
    { name: 'date', kind: 'date', req: true, help: 'Invoice or delivery date (YYYY-MM-DD). Monthly level: the last day of the month.' },
    { name: 'customer_code', kind: 'text', req: true, help: 'Customer code in your system. It must be in the customers sheet.' },
    { name: 'sku_code', kind: 'text', req: true, help: 'SMJ product code (Epicor), or your own code once it is mapped.' },
    { name: 'cases', kind: 'number', req: true, help: 'Physical SMJ cases. Returns go negative with doc_type = return.' },
    { name: 'doc_type', kind: 'enum', req: true, values: ['sale', 'return', 'free'], help: 'sale, return or free (promotion, sample).' },
    { name: 'invoice_no', kind: 'text', req: false, help: 'Invoice number, to avoid counting twice.' },
    { name: 'cases_ordered', kind: 'number', req: false, help: 'What the customer ordered; with it we measure back orders.' },
    { name: 'net_value', kind: 'number', req: false, help: 'Net value in local currency, without taxes.' },
    { name: 'currency', kind: 'enum', req: 'cond', values: CURRENCIES, help: 'BZD, CAD, USD, PAB… Required when net_value is given.' },
    { name: 'salesperson_code', kind: 'text', req: false, help: 'Salesperson or route.' },
  ],
  stock: [
    { name: 'snapshot_date', kind: 'date', req: true, help: 'Day of the count or system close.' },
    { name: 'warehouse_code', kind: 'text', req: true, help: 'Warehouse (e.g. MIA, TPA).' },
    { name: 'sku_code', kind: 'text', req: true, help: 'SMJ product code.' },
    { name: 'lot', kind: 'text', req: false, help: 'SMJ lot.' },
    { name: 'best_before', kind: 'date', req: true, help: 'Best-before date of the lot. One row per date if a lot has several.' },
    { name: 'cases_on_hand', kind: 'number', req: true, help: 'Physical cases.' },
    { name: 'status', kind: 'enum', req: true, values: ['available', 'blocked', 'damaged'], help: 'available, blocked or damaged. Only available counts for inventory days.' },
  ],
  orders: [
    { name: 'po_number', kind: 'text', req: 'cond', help: 'PO number. Empty only when status = planned.' },
    { name: 'sku_code', kind: 'text', req: true, help: 'SMJ product code.' },
    { name: 'cases', kind: 'number', req: true, help: 'Cases ordered.' },
    { name: 'status', kind: 'enum', req: true, values: ['planned', 'placed', 'shipped', 'received', 'cancelled'], help: 'planned is not an order yet; placed, shipped, received or cancelled.' },
    { name: 'order_date', kind: 'date', req: true, help: 'Date it was placed (or is planned to be placed).' },
    { name: 'ship_date', kind: 'date', req: 'cond', help: 'Departure from Trinidad. Required once shipped.' },
    { name: 'eta', kind: 'date', req: true, help: 'Estimated arrival at your warehouse.' },
    { name: 'received_date', kind: 'date', req: 'cond', help: 'Actual arrival at your warehouse. Required once received.' },
  ],
  customers: [
    { name: 'customer_code', kind: 'text', req: true, help: 'Same code as in sales. It never changes.' },
    { name: 'customer_name', kind: 'text', req: true, help: 'Name of the outlet.' },
    { name: 'chain', kind: 'text', req: false, help: 'Chain or banner.' },
    { name: 'channel', kind: 'enum', req: true, values: CHANNELS, help: 'SMJ list: supermarket, minimarket, convenience, wholesale, foodservice, other.' },
    { name: 'sub_channel', kind: 'text', req: false, help: 'Your own channel, as is.' },
    { name: 'city', kind: 'text', req: true, help: 'City or town.' },
    { name: 'district', kind: 'text', req: false, help: 'District or zone.' },
    { name: 'latitude', kind: 'number', req: false, help: 'If you have it.' },
    { name: 'longitude', kind: 'number', req: false, help: 'If you have it.' },
    { name: 'salesperson_code', kind: 'text', req: false, help: 'Assigned salesperson.' },
    { name: 'status', kind: 'enum', req: true, values: ['active', 'inactive'], help: 'active or inactive. Customers are never deleted.' },
    { name: 'target_outlet', kind: 'yesno', req: false, help: 'yes if it is part of the target universe.' },
  ],
  forecast: [
    { name: 'forecast_date', kind: 'date', req: true, help: 'When the forecast was made.' },
    { name: 'month', kind: 'month', req: true, help: 'Month forecast (YYYY-MM).' },
    { name: 'sku_code', kind: 'text', req: true, help: 'SMJ product code.' },
    { name: 'cases', kind: 'number', req: true, help: 'Cases you expect to order.' },
  ],
  prices: [
    { name: 'valid_from', kind: 'date', req: true, help: 'Date the price starts.' },
    { name: 'sku_code', kind: 'text', req: true, help: 'SMJ product code.' },
    { name: 'channel', kind: 'text', req: false, help: 'Channel, if the price depends on it.' },
    { name: 'price_to_trade', kind: 'number', req: false, help: 'Price to the outlet.' },
    { name: 'rsp', kind: 'number', req: false, help: 'Recommended shelf price.' },
    { name: 'promo_price', kind: 'number', req: false, help: 'Promotion price.' },
    { name: 'currency', kind: 'enum', req: 'cond', values: CURRENCIES, help: 'Required when a price is given.' },
  ],
};

/** Otros nombres con que llegan los campos (inglés y español). El nombre exacto siempre gana; lo demás se recuerda por firma. */
export const FIELD_SYNONYMS: Record<string, string[]> = {
  date: ['fecha', 'invoice date', 'fecha factura', 'delivery date'], customer_code: ['customer', 'cliente', 'codigo cliente', 'customer id', 'client code', 'cod cliente'],
  sku_code: ['sku', 'item', 'item code', 'product code', 'codigo', 'codigo producto', 'producto', 'part', 'part number'], cases: ['cajas', 'qty', 'quantity', 'cantidad', 'units cases'],
  doc_type: ['type', 'tipo', 'document type', 'tipo documento'], invoice_no: ['invoice', 'factura', 'invoice number', 'no factura'], cases_ordered: ['ordered', 'pedido', 'cajas pedidas'],
  net_value: ['value', 'valor', 'net', 'monto', 'amount'], currency: ['moneda', 'curr'], salesperson_code: ['salesperson', 'vendedor', 'route', 'ruta', 'rep'],
  snapshot_date: ['fecha inventario', 'stock date', 'as of', 'fecha corte'], warehouse_code: ['warehouse', 'bodega', 'almacen', 'wh'], lot: ['lote', 'batch'],
  best_before: ['bb', 'best before', 'vencimiento', 'expiry', 'expiration', 'fecha vencimiento', 'bbd'], cases_on_hand: ['on hand', 'stock', 'inventario', 'cajas en mano', 'qty on hand'],
  status: ['estado', 'estatus'], po_number: ['po', 'po no', 'orden', 'purchase order', 'numero po'], order_date: ['fecha pedido', 'fecha orden', 'po date'],
  ship_date: ['fecha embarque', 'shipped', 'departure'], eta: ['llegada', 'arrival', 'fecha llegada', 'eta date'], received_date: ['recibido', 'fecha recibido', 'received'],
  customer_name: ['name', 'nombre', 'cliente nombre', 'outlet', 'customer name'], chain: ['cadena', 'banner'], channel: ['canal'], sub_channel: ['subcanal', 'sub canal', 'channel of distribution'],
  city: ['ciudad', 'town', 'pueblo'], district: ['distrito', 'zona', 'zone'], latitude: ['lat', 'latitud'], longitude: ['lon', 'lng', 'longitud'],
  target_outlet: ['target', 'objetivo', 'universo'], forecast_date: ['fecha forecast', 'made'], month: ['mes', 'period'], valid_from: ['desde', 'from', 'vigente desde'],
  price_to_trade: ['price', 'precio', 'precio al trade', 'trade price'], rsp: ['precio publico', 'shelf price', 'pvp'], promo_price: ['precio promo', 'promo'],
};

// ---------------- maestros (los pone SMJ) ----------------

export interface SkuMaster { code: string; brand: string; flavour?: string; size?: string; unitsPerCase?: number; shelfLifeDays?: number; priority: boolean; active: boolean }
export interface Params {
  /** Días de cobertura objetivo al cierre del mes de llegada. */
  coverageDays: number;
  /** Días desde que se coloca un pedido hasta que llega a la bodega del distribuidor. */
  leadTimeDays: number;
  /** Día del mes en que se coloca el pedido. */
  orderDay: number;
  /** Anticipación mínima acordada entre el pedido y la entrega, en días (orders on time). En Belice, 6 semanas. */
  orderAheadDays: number;
  /** Día del mes en que vence el envío del mes anterior. */
  closeDay: number;
  /** Universo de puntos objetivo (si no, los clientes con target_outlet = yes; si no, los activos). */
  universe: number | null;
  paymentTerms: number | null;
  level: 'basic' | 'standard';
}
export const DEFAULT_PARAMS: Params = { coverageDays: 45, leadTimeDays: 70, orderDay: 15, orderAheadDays: 42, closeDay: 5, universe: null, paymentTerms: null, level: 'basic' };
/** Edad del producto al llegar y días que necesita la tienda: el tope de cobertura por vida útil (libro de reposición). */
export const AGE_AT_ARRIVAL = 28, SHOP_DAYS = 30;

/** Un período cargado de una tabla (lo que trajo un envío); con él se sabe qué días cubre la venta. */
export interface Period { table: TableName; from: string; to: string; grain: 'day' | 'month'; loadId: string; at: string }
export interface Dataset { sales: Sale[]; stock: StockRow[]; orders: Order[]; customers: Customer[]; forecast: Forecast[]; prices: Price[]; periods: Period[] }
export const emptyDataset = (): Dataset => ({ sales: [], stock: [], orders: [], customers: [], forecast: [], prices: [], periods: [] });

// ---------------- fechas ----------------

export const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const DAY = 86_400_000;
const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => new Date(t(d) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((t(b) - t(a)) / DAY); // b − a
export const monthOf = (d: string) => d.slice(0, 7);
export const monthStart = (m: string) => `${m}-01`;
export const monthEnd = (m: string) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
export const daysInMonth = (m: string) => Number(monthEnd(m).slice(8));
export const addMonthsTo = (m: string, n: number) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };
export const isMonthEnd = (d: string) => monthEnd(monthOf(d)) === d;

/** Convierte lo que venga en una fecha AAAA-MM-DD: «2026-11-30», «30/11/2026», «11/30/2026» (si es inequívoco), número de Excel. */
export function toDay(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim(); if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) { const d = s.slice(0, 10); return isDay(d) ? d : null; }
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]), y = m[3];
    // Día primero (como escribe la región); si el primero no puede ser día pero sí mes, mes primero.
    const [dd, mm] = a > 12 ? [a, b] : b > 12 ? [b, a] : [a, b];
    const d = `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`; return isDay(d) ? d : null;
  }
  m = s.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/);
  if (m) { const d = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`; return isDay(d) ? d : null; }
  if (/^\d{5}(\.\d+)?$/.test(s)) { const n = Number(s); if (n > 30000 && n < 80000) return new Date(Math.round((n - 25569) * DAY)).toISOString().slice(0, 10); }
  return null;
}
export function toMonth(v: unknown): string | null {
  const s = String(v ?? '').trim(); if (isMonth(s)) return s;
  const mm = /^(\d{1,2})[/.-](\d{4})$/.exec(s); if (mm) { const r = `${mm[2]}-${mm[1].padStart(2, '0')}`; return isMonth(r) ? r : null; }
  const d = toDay(s); return d ? monthOf(d) : null;
}
/** Número de una celda: acepta «1,250» (miles), «1.250,5» y «-3». Vacío = null; texto = NaN. */
export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  let s = String(v).trim().replace(/\s/g, ''); if (!s) return null;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); // 1.250,5
  else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, ''); // 1,250.5
  else if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.'); // 12,5
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}

// ---------------- venta diaria ----------------

const net = (s: Sale) => (s.doc === 'return' ? -Math.abs(s.cases) : s.cases);
const ms = (d: string) => t(d);

/**
 * Días cubiertos por la venta cargada que cuentan para el ritmo a la fecha `asOf`: los últimos 90 días.
 * Un período diario se recorta a la ventana; uno mensual entra con sus meses completos (el período cargado), como el prototipo.
 */
export function rateWindow(ds: Pick<Dataset, 'periods'>, asOf: string, days = 90): { from: string; to: string }[] {
  const winFrom = addDays(asOf, -(days - 1));
  const out: { from: string; to: string }[] = [];
  for (const p of ds.periods.filter(x => x.table === 'sales' && x.from <= asOf && x.to >= winFrom)) {
    const from = p.grain === 'day' ? (p.from > winFrom ? p.from : winFrom) : (p.from > monthStart(monthOf(winFrom)) ? p.from : monthStart(monthOf(winFrom)));
    const to = p.to < asOf ? p.to : asOf;
    if (from <= to) out.push({ from, to });
  }
  // Unir rangos que se pisan.
  out.sort((a, b) => a.from.localeCompare(b.from));
  const merged: { from: string; to: string }[] = [];
  for (const r of out) { const last = merged[merged.length - 1]; if (last && r.from <= addDays(last.to, 1)) { if (r.to > last.to) last.to = r.to; } else merged.push({ ...r }); }
  return merged;
}
const covered = (rs: { from: string; to: string }[]) => rs.reduce((a, r) => a + daysBetween(r.from, r.to) + 1, 0);
const inRanges = (d: string, rs: { from: string; to: string }[]) => rs.some(r => d >= r.from && d <= r.to);

/** Venta diaria por sku a la fecha `asOf` (cajas por día), y los días que la sostienen. */
export function dailyRates(ds: Dataset, asOf: string): { rates: Map<string, number>; days: number; from: string | null; to: string | null } {
  const win = rateWindow(ds, asOf); const days = covered(win);
  const rates = new Map<string, number>();
  if (!days) return { rates, days: 0, from: null, to: null };
  for (const s of ds.sales) if (inRanges(s.date, win)) rates.set(s.sku, (rates.get(s.sku) || 0) + net(s));
  for (const [k, v] of rates) rates.set(k, Math.max(0, v) / days);
  return { rates, days, from: win[0].from, to: win[win.length - 1].to };
}

// ---------------- inventario ----------------

/** La foto de inventario más reciente hasta `asOf` (o la última). */
export function lastSnapshot(ds: Dataset, asOf?: string): string | null {
  let best: string | null = null;
  for (const r of ds.stock) if ((!asOf || r.date <= asOf) && (!best || r.date > best)) best = r.date;
  return best;
}
/** Cajas available por sku en una foto. */
export function stockAt(ds: Dataset, date: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of ds.stock) if (r.date === date && r.status === 'available') m.set(r.sku, (m.get(r.sku) || 0) + r.cases);
  return m;
}

/**
 * Riesgo de vencimiento: cajas que no se venden antes de su best_before al ritmo actual (primero lo que vence primero).
 * `soon`: cajas que vencen en menos de 30 días (o ya vencidas).
 */
export function expiryRisk(ds: Dataset, asOf: string, rate: number, sku: string): { atRisk: number; soon: number; expired: number } {
  const lots = ds.stock.filter(r => r.date === asOf && r.sku === sku && r.status === 'available' && r.cases > 0).sort((a, b) => a.bb.localeCompare(b.bb));
  let sold = 0, atRisk = 0, soon = 0, expired = 0;
  for (const l of lots) {
    const days = daysBetween(asOf, l.bb);
    if (days <= 0) { expired += l.cases; atRisk += l.cases; continue; }
    if (days < 30) soon += l.cases;
    const canSell = Math.max(0, rate * days - sold);
    const sells = Math.min(l.cases, canSell); sold += sells; atRisk += l.cases - sells;
  }
  return { atRisk: Math.round(atRisk), soon: Math.round(soon), expired: Math.round(expired) };
}

// ---------------- proyección por mes y pedido sugerido ----------------

export interface MonthCell {
  month: string;
  /** cerrado = inventario real de una foto al cierre; proyectado = calculado. */
  kind: 'closed' | 'projected';
  days: number | null;
  endStock: number | null;
  /** Llegadas de POs conocidos (orders) en el mes. */
  arrivals: number;
  /** Llegadas de pedidos sugeridos de meses sin pedido real (simuladas). */
  simulated: number;
  suggested: number | null;
  real: number;
  diff: number | null;
  /** Se acaba el inventario antes del cierre del mes. */
  stockout?: boolean;
  low?: boolean;
}
export interface Line { key: string; label: string; rate: number; startStock: number; coverage: number; months: MonthCell[]; risk: { atRisk: number; soon: number; expired: number }; skus?: Line[] }

const r0 = (n: number) => Math.round(n);
/** Mes al que llega un pedido colocado en el mes `m`. */
export const arrivalMonth = (m: string, p: Params) => monthOf(addDays(`${m}-${String(Math.min(p.orderDay, daysInMonth(m))).padStart(2, '0')}`, p.leadTimeDays));
/** Cobertura efectiva: la objetivo, con tope por vida útil si se conoce. */
export const coverageFor = (p: Params, shelfLife?: number) => (shelfLife && shelfLife > 0 ? Math.max(0, Math.min(p.coverageDays, shelfLife - AGE_AT_ARRIVAL - SHOP_DAYS)) : p.coverageDays);

/**
 * Proyecta un grupo (una marca o un sku) mes a mes desde la foto `asOf`.
 * `arrivals`: llegadas conocidas por mes (POs colocados por eta; recibidos después de la foto por su fecha).
 * `realByMonth`: pedido real colocado en cada mes (orders colocados por order_date).
 */
export interface Arrival { month: string; orderMonth: string; cases: number }
export function project(input: { asOf: string; startStock: number; rate: number; coverage: number; arrivals: Arrival[]; realByMonth: Map<string, number>; months: string[]; params: Params }): MonthCell[] {
  const { asOf, rate, coverage, realByMonth, months, params } = input;
  const sumArr = (m: string, before?: string) => input.arrivals.filter(a => a.month === m && (!before || a.orderMonth < before)).reduce((x, a) => x + a.cases, 0);
  const target = rate * coverage;
  const simulated = new Map<string, number>();
  const out: MonthCell[] = months.map(m => ({ month: m, kind: 'projected', days: null, endStock: null, arrivals: sumArr(m), simulated: 0, suggested: null, real: realByMonth.get(m) || 0, diff: null }));
  // Inventario al cierre de cada mes con lo conocido + lo simulado hasta ahora (se recalcula al agregar cada sugerido).
  // `before`: al decidir el pedido de un mes solo cuentan los pedidos colocados antes de ese mes (el real del mismo mes es lo que se compara).
  const ends = (before?: string) => {
    let stock = input.startStock; const res: { end: number; out: boolean }[] = [];
    for (const m of months) {
      const from = monthStart(m) > asOf ? monthStart(m) : addDays(asOf, 1);
      const days = from > monthEnd(m) ? 0 : daysBetween(from, monthEnd(m)) + 1;
      stock = stock + sumArr(m, before) + (simulated.get(m) || 0) - rate * days;
      const out = stock < 0; if (out) stock = 0;
      res.push({ end: stock, out });
    }
    return res;
  };
  for (let i = 0; i < months.length; i++) {
    const m = months[i];
    const a = arrivalMonth(m, params); const ai = months.indexOf(a);
    if (ai < 0) continue; // llega fuera del horizonte: no se sugiere
    const e = ends(m);
    const sug = Math.max(0, r0(target - e[ai].end));
    out[i].suggested = sug;
    const real = realByMonth.get(m) || 0;
    // Sin pedido real ese mes, se asume que se coloca el sugerido; con pedido real, el real ya está en las llegadas (por su eta)
    // y los meses siguientes lo ven (sus decisiones cuentan lo colocado antes de ellos).
    if (!real && sug > 0) simulated.set(a, (simulated.get(a) || 0) + sug);
    out[i].diff = real ? real - sug : null;
  }
  const e = ends();
  months.forEach((m, i) => {
    out[i].simulated = simulated.get(m) || 0;
    out[i].endStock = r0(e[i].end);
    out[i].days = rate > 0 ? r0(e[i].end / rate) : null;
    if (e[i].out) out[i].stockout = true;
    out[i].low = rate > 0 && e[i].end / rate < coverage - 0.5;
  });
  return out;
}

/** Orders que cuentan: no planeados ni cancelados. */
const live = (o: Order) => o.status === 'placed' || o.status === 'shipped' || o.status === 'received';

/** Llegadas por mes después de la foto: lo recibido por su fecha real; lo demás por su eta (si la eta ya pasó, llega el mes siguiente a la foto). */
function arrivalsBy(ds: Dataset, asOf: string, skus: Set<string>): Arrival[] {
  const m: Arrival[] = []; const first = monthOf(addDays(asOf, 1));
  for (const o of ds.orders) {
    if (!live(o) || !skus.has(o.sku)) continue;
    const when = o.status === 'received' ? (o.received || o.eta) : o.eta;
    if (o.status === 'received' && when <= asOf) continue; // ya está en el inventario
    const mon = when <= asOf ? first : monthOf(when);
    m.push({ month: mon, orderMonth: monthOf(o.orderDate), cases: o.cases });
  }
  return m;
}
function realBy(ds: Dataset, skus: Set<string>): Map<string, number> {
  const m = new Map<string, number>();
  for (const o of ds.orders) if (live(o) && skus.has(o.sku)) { const mon = monthOf(o.orderDate); m.set(mon, (m.get(mon) || 0) + o.cases); }
  return m;
}

/**
 * Lo que ve HB en la pestaña «Distribuidores»: por marca (y dentro, por sku), los 3 meses cerrados y `ahead` meses hacia adelante.
 * Meses cerrados: días con la foto de inventario de ese cierre (si se cargó) y el pedido real colocado.
 */
export function distributorLines(ds: Dataset, master: SkuMaster[], p: Params, opts: { asOf?: string; closed?: number; ahead?: number; equiv?: Record<string, string> } = {}): { asOf: string | null; rateFrom: string | null; rateTo: string | null; rateDays: number; months: string[]; closedMonths: string[]; lines: Line[]; unknownSkus: string[] } {
  const asOf = opts.asOf || lastSnapshot(ds);
  if (!asOf) return { asOf: null, rateFrom: null, rateTo: null, rateDays: 0, months: [], closedMonths: [], lines: [], unknownSkus: [] };
  const first = monthOf(addDays(asOf, 1));
  const months = Array.from({ length: opts.ahead ?? 6 }, (_, i) => addMonthsTo(first, i));
  // Se simula más allá de lo que se muestra, para que los últimos meses también tengan su sugerido (llega ~2 meses después).
  const simMonths = Array.from({ length: (opts.ahead ?? 6) + Math.ceil(p.leadTimeDays / 28) + 1 }, (_, i) => addMonthsTo(first, i));
  const closedMonths = Array.from({ length: opts.closed ?? 3 }, (_, i) => addMonthsTo(first, i - (opts.closed ?? 3)));
  const { rates, days, from, to } = dailyRates(ds, asOf);
  const stock = stockAt(ds, asOf);
  const bySku = new Map(master.map(s => [s.code, s]));
  const skusSeen = new Set<string>([...rates.keys(), ...stock.keys(), ...ds.orders.map(o => o.sku)]);
  const unknownSkus = [...skusSeen].filter(s => !bySku.has(s)).sort();
  const brandOf = (sku: string) => bySku.get(sku)?.brand || 'Unmapped';
  const brands = new Map<string, string[]>();
  for (const s of skusSeen) { const b = brandOf(s); brands.set(b, [...(brands.get(b) || []), s]); }

  const closedCell = (m: string, skus: Set<string>, rateNow: number): MonthCell => {
    // La última foto de ese mes (al cierre o lo más cerca), con el ritmo a esa fecha.
    const snaps = [...new Set(ds.stock.filter(r => monthOf(r.date) === m).map(r => r.date))].sort();
    const snap = snaps[snaps.length - 1];
    const real = [...realBy(ds, skus)].filter(([k]) => k === m).reduce((a, [, v]) => a + v, 0);
    if (!snap) return { month: m, kind: 'closed', days: null, endStock: null, arrivals: 0, simulated: 0, suggested: null, real, diff: null };
    const st = [...stockAt(ds, snap)].filter(([k]) => skus.has(k)).reduce((a, [, v]) => a + v, 0);
    const rr = dailyRates(ds, snap).rates; const rate = [...rr].filter(([k]) => skus.has(k)).reduce((a, [, v]) => a + v, 0) || rateNow;
    return { month: m, kind: 'closed', days: rate > 0 ? r0(st / rate) : null, endStock: r0(st), arrivals: 0, simulated: 0, suggested: null, real, diff: null };
  };
  const lineOf = (key: string, label: string, skus: string[], shelf?: number): Line => {
    const set = new Set(skus);
    const rate = skus.reduce((a, s) => a + (rates.get(s) || 0), 0);
    const startStock = skus.reduce((a, s) => a + (stock.get(s) || 0), 0);
    const coverage = coverageFor(p, shelf);
    const proj = project({ asOf, startStock, rate, coverage, arrivals: arrivalsBy(ds, asOf, set), realByMonth: realBy(ds, set), months: simMonths, params: p }).slice(0, months.length);
    const risk = skus.reduce((a, s) => { const r = expiryRisk(ds, asOf, rates.get(s) || 0, s); return { atRisk: a.atRisk + r.atRisk, soon: a.soon + r.soon, expired: a.expired + r.expired }; }, { atRisk: 0, soon: 0, expired: 0 });
    return { key, label, rate, startStock, coverage, months: [...closedMonths.map(m => closedCell(m, set, rate)), ...proj], risk };
  };
  const lines = [...brands].map(([b, skus]) => {
    // Tope de vida útil de la marca: el más corto de sus productos.
    const shelves = skus.map(s => bySku.get(s)?.shelfLifeDays).filter((x): x is number => !!x && x > 0);
    const line = lineOf(`brand:${b}`, b, skus, shelves.length ? Math.min(...shelves) : undefined);
    line.skus = skus.sort().map(s => lineOf(`sku:${s}`, [s, bySku.get(s)?.flavour, bySku.get(s)?.size].filter(Boolean).join(' · '), [s], bySku.get(s)?.shelfLifeDays));
    return line;
  }).sort((a, b) => b.rate - a.rate || a.label.localeCompare(b.label));
  return { asOf, rateFrom: from, rateTo: to, rateDays: days, months, closedMonths, lines, unknownSkus };
}

// ---------------- validaciones ----------------

export interface Issue { level: 'error' | 'alert'; table: TableName | 'file'; row?: number; field?: string; text: string; code?: string }

/** Alertas que necesitan lo ya guardado (cuadre, repetidos, saltos de venta, PO desconocido). Los errores de forma los da el lector. */
export function alertsFor(incoming: Dataset, saved: Dataset, master: SkuMaster[], p: Params, knownPos?: Set<string> | null): Issue[] {
  const out: Issue[] = [];
  // Filas repetidas: misma factura, producto y cliente.
  const seen = new Map<string, number>();
  incoming.sales.forEach((s, i) => { if (!s.invoice) return; const k = `${s.invoice}|${s.sku}|${s.customer}|${s.doc}`; if (seen.has(k)) out.push({ level: 'alert', table: 'sales', row: i + 2, text: `Repeated row: invoice ${s.invoice}, ${s.sku}, customer ${s.customer} (also row ${seen.get(k)! + 2}).`, code: 'dup' }); else seen.set(k, i); });
  // Días o semanas sin venta (nivel estándar).
  const salesPeriods = incoming.periods.filter(x => x.table === 'sales' && x.grain === 'day');
  for (const per of salesPeriods) {
    const days = new Set(incoming.sales.map(s => s.date));
    let gap = 0, gapFrom = '';
    for (let d = per.from; d <= per.to; d = addDays(d, 1)) {
      const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
      if (dow === 0) continue;
      if (days.has(d)) { if (gap >= 7) out.push({ level: 'alert', table: 'sales', text: `No sales from ${gapFrom} for ${gap} days.`, code: 'gap' }); gap = 0; continue; }
      if (!gap) gapFrom = d; gap++;
    }
    if (gap >= 7) out.push({ level: 'alert', table: 'sales', text: `No sales from ${gapFrom} for ${gap} days.`, code: 'gap' });
  }
  // Vencido o con menos de 30 días.
  const snap = lastSnapshot(incoming);
  if (snap) for (const r of incoming.stock.filter(x => x.date === snap && x.status === 'available' && x.cases > 0)) {
    const d = daysBetween(snap, r.bb);
    if (d < 30) out.push({ level: 'alert', table: 'stock', text: `${r.sku}${r.lot ? ` lot ${r.lot}` : ''}: ${r.cases} cases ${d <= 0 ? 'already past' : `${d} days from`} best-before (${r.bb}).`, code: 'bb' });
  }
  // Cuadre: stock anterior + recibido − vendido vs stock nuevo, más de 2 % por sku.
  const prevSnap = snap ? lastSnapshot(saved, addDays(snap, -1)) : null;
  if (snap && prevSnap) {
    const before = stockAt(saved, prevSnap), after = stockAt(incoming, snap);
    const sold = new Map<string, number>(); for (const s of [...saved.sales.filter(s => !incoming.periods.some(per => per.table === 'sales' && s.date >= per.from && s.date <= per.to)), ...incoming.sales]) if (s.date > prevSnap && s.date <= snap) sold.set(s.sku, (sold.get(s.sku) || 0) + net(s));
    const recv = new Map<string, number>(); for (const o of [...saved.orders, ...incoming.orders]) { const d = o.received || (o.status === 'received' ? o.eta : ''); if (o.status === 'received' && d > prevSnap && d <= snap) recv.set(o.sku, (recv.get(o.sku) || 0) + o.cases); }
    for (const sku of new Set([...before.keys(), ...after.keys()])) {
      const expect = (before.get(sku) || 0) + (recv.get(sku) || 0) - (sold.get(sku) || 0); const got = after.get(sku) || 0;
      const base = Math.max(Math.abs(expect), Math.abs(got), 1);
      if (Math.abs(expect - got) / base > 0.02 && Math.abs(expect - got) >= 1) out.push({ level: 'alert', table: 'stock', text: `${sku}: stock does not add up. ${prevSnap} ${r0(before.get(sku) || 0)} + received ${r0(recv.get(sku) || 0)} − sold ${r0(sold.get(sku) || 0)} = ${r0(expect)}, but ${snap} says ${r0(got)}.`, code: 'balance' });
    }
  }
  // Venta de un sku 3 veces mayor o menor que su promedio de 3 meses.
  const inMonths = [...new Set(incoming.sales.map(s => monthOf(s.date)))];
  for (const m of inMonths) {
    const prev3 = [1, 2, 3].map(k => addMonthsTo(m, -k));
    const byMonth = (rows: Sale[], mm: string) => { const x = new Map<string, number>(); for (const s of rows) if (monthOf(s.date) === mm) x.set(s.sku, (x.get(s.sku) || 0) + net(s)); return x; };
    const now = byMonth(incoming.sales, m);
    const hist = prev3.map(mm => byMonth(saved.sales, mm)); if (hist.every(h => !h.size)) continue;
    for (const [sku, v] of now) {
      const avg = hist.reduce((a, h) => a + (h.get(sku) || 0), 0) / 3; if (avg <= 0) continue;
      // Un mes cargado a medias (período que no llega al fin de mes) se compara por día.
      const per = incoming.periods.find(x => x.table === 'sales' && monthOf(x.to) === m);
      const share = per && per.to < monthEnd(m) ? (daysBetween(monthStart(m) > per.from ? monthStart(m) : per.from, per.to) + 1) / daysInMonth(m) : 1;
      const ratio = v / (avg * share);
      if (ratio >= 3 || ratio <= 1 / 3) out.push({ level: 'alert', table: 'sales', text: `${sku} in ${m}: ${r0(v)} cases, ${ratio >= 3 ? `${ratio.toFixed(1)} times` : `a third or less of`} its 3-month average (${r0(avg)}).`, code: 'jump' });
    }
  }
  // PO colocado que SMJ no conoce (solo si hay lista de SMJ).
  if (knownPos) for (const o of incoming.orders) if (o.po && o.status === 'placed' && !knownPos.has(o.po)) out.push({ level: 'alert', table: 'orders', text: `PO ${o.po} is placed but SMJ does not have it.`, code: 'po' });
  void master; void p;
  return out;
}

// ---------------- reemplazo por período ----------------

/**
 * Junta lo cargado con lo guardado. Cada envío reemplaza su período entero por tabla (no se suma):
 * sales por fecha, stock por fecha de la foto, forecast por fecha en que se hizo, orders por (PO, sku) y los planeados por mes;
 * customers y prices se actualizan por clave.
 */
export function merge(saved: Dataset, incoming: Dataset): Dataset {
  const out = emptyDataset();
  const ranges = (tb: TableName) => incoming.periods.filter(x => x.table === tb);
  const inR = (tb: TableName, d: string) => ranges(tb).some(r => d >= r.from && d <= r.to);
  out.sales = [...saved.sales.filter(s => !inR('sales', s.date)), ...incoming.sales];
  const snaps = new Set(incoming.stock.map(r => r.date));
  out.stock = [...saved.stock.filter(r => !snaps.has(r.date)), ...incoming.stock];
  const made = new Set(incoming.forecast.map(f => f.made));
  out.forecast = [...saved.forecast.filter(f => !made.has(f.made)), ...incoming.forecast];
  const okey = (o: Order) => `${o.po}|${o.sku}`;
  const inPo = new Set(incoming.orders.filter(o => o.po).map(okey));
  const plannedMonths = new Set(incoming.orders.filter(o => !o.po).map(o => monthOf(o.orderDate)));
  out.orders = [...saved.orders.filter(o => (o.po ? !inPo.has(okey(o)) : !plannedMonths.has(monthOf(o.orderDate)))), ...incoming.orders];
  const ckeys = new Set(incoming.customers.map(c => c.code));
  out.customers = [...saved.customers.filter(c => !ckeys.has(c.code)), ...incoming.customers];
  const pkey = (x: Price) => `${x.from}|${x.sku}|${x.channel || ''}`;
  const pkeys = new Set(incoming.prices.map(pkey));
  out.prices = [...saved.prices.filter(x => !pkeys.has(pkey(x))), ...incoming.prices];
  // Los períodos nuevos reemplazan a los que tapan.
  out.periods = [...saved.periods.filter(x => !incoming.periods.some(n => n.table === x.table && n.from <= x.from && n.to >= x.to)), ...incoming.periods];
  return out;
}

// ---------------- indicadores del Scorecard (smj@1) ----------------

export interface KpiValue { kpi: string; v: number; note: string }
const pct = (n: number) => Math.round(n * 1000) / 10;

/**
 * Los 8 indicadores que salen de estos datos, para el mes `ym`. Solo los que se pueden calcular; cada uno dice cómo salió.
 * Quedan como propuesta en el Scorecard: no cuentan hasta que una persona los acepta.
 */
export function kpisFor(ds: Dataset, master: SkuMaster[], p: Params, ym: string, loads: { at: string; periods: { table: TableName; from: string; to: string }[] }[] = []): KpiValue[] {
  const out: KpiValue[] = [];
  const end = monthEnd(ym); const y = ym.slice(0, 4);
  const salesTo = (from: string, to: string, filter?: (s: Sale) => boolean) => ds.sales.filter(s => s.date >= from && s.date <= to && (!filter || filter(s))).reduce((a, s) => a + net(s), 0);
  const covers = (from: string, to: string) => covered(rateWindowAll(ds, from, to)) >= daysBetween(from, to) + 1 - 0; // todo el rango cargado
  // sellout: año a la fecha vs el mismo período del año anterior.
  const ytdFrom = `${y}-01-01`, lyFrom = `${Number(y) - 1}-01-01`, lyTo = `${Number(y) - 1}${end.slice(4)}`;
  if (covers(ytdFrom, end) && covers(lyFrom, lyTo)) {
    const now = salesTo(ytdFrom, end), ly = salesTo(lyFrom, lyTo);
    if (ly > 0) out.push({ kpi: 'sellout', v: pct(now / ly - 1), note: `${r0(now)} cases Jan–${ym.slice(5)} ${y} vs ${r0(ly)} the same months of ${Number(y) - 1}.` });
  }
  // nd: clientes con compra en los últimos 90 días / universo.
  const real = ds.customers.filter(c => !c.generic);
  if (real.length) {
    const from90 = addDays(end, -89);
    const buyers = new Set(ds.sales.filter(s => s.date >= from90 && s.date <= end && s.doc === 'sale' && s.cases > 0).map(s => s.customer));
    const genericCodes = new Set(ds.customers.filter(c => c.generic).map(c => c.code));
    const targets = real.filter(c => c.target);
    const universe = p.universe || (targets.length ? targets.length : real.filter(c => c.status === 'active').length);
    const active = [...buyers].filter(c => !genericCodes.has(c) && (targets.length ? targets.some(t => t.code === c) : true)).length;
    if (universe > 0 && buyers.size && [...buyers].some(c => !genericCodes.has(c))) out.push({ kpi: 'nd', v: Math.min(100, pct(active / universe)), note: `${active} outlets bought in the 90 days to ${end}, of ${universe} target outlets.` });
  }
  // sku: prioritarios con venta en el trimestre en ≥10 % de los clientes activos / total de prioritarios.
  const prio = master.filter(s => s.priority && s.active);
  if (prio.length && real.length) {
    const q = Math.floor((Number(ym.slice(5)) - 1) / 3); const qFrom = `${y}-${String(q * 3 + 1).padStart(2, '0')}-01`;
    const activeCust = real.filter(c => c.status === 'active').length;
    const genericCodes = new Set(ds.customers.filter(c => c.generic).map(c => c.code));
    const qSales = ds.sales.filter(s => s.date >= qFrom && s.date <= end && s.doc === 'sale' && s.cases > 0 && !genericCodes.has(s.customer));
    if (activeCust && qSales.length) {
      const ok = prio.filter(sk => new Set(qSales.filter(s => s.sku === sk.code).map(s => s.customer)).size >= 0.1 * activeCust).length;
      out.push({ kpi: 'sku', v: pct(ok / prio.length), note: `${ok} of ${prio.length} priority SKUs sold to at least 10% of ${activeCust} active customers this quarter.` });
    }
  }
  // fc: 1 − |pedido real − forecast hecho 2 meses antes| / forecast.
  const madeIn = addMonthsTo(ym, -2);
  const fc = ds.forecast.filter(f => f.month === ym && monthOf(f.made) === madeIn);
  if (fc.length) {
    const lastMade = fc.reduce((a, f) => (f.made > a ? f.made : a), '');
    const fcases = fc.filter(f => f.made === lastMade).reduce((a, f) => a + f.cases, 0);
    const realCases = ds.orders.filter(o => live(o) && monthOf(o.orderDate) === ym).reduce((a, o) => a + o.cases, 0);
    if (fcases > 0) out.push({ kpi: 'fc', v: Math.max(0, pct(1 - Math.abs(realCases - fcases) / fcases)), note: `Ordered ${r0(realCases)} cases in ${ym} vs ${r0(fcases)} forecast on ${lastMade}.` });
  }
  // ontime: POs colocados en el mes con la anticipación acordada.
  const pos = new Map<string, { orderDate: string; eta: string }>();
  for (const o of ds.orders) if (live(o) && o.po && monthOf(o.orderDate) === ym) { const cur = pos.get(o.po); if (!cur || o.eta < cur.eta) pos.set(o.po, { orderDate: o.orderDate, eta: o.eta }); }
  if (pos.size) {
    const ok = [...pos.values()].filter(x => daysBetween(x.orderDate, x.eta) >= p.orderAheadDays).length;
    out.push({ kpi: 'ontime', v: pct(ok / pos.size), note: `${ok} of ${pos.size} POs placed in ${ym} at least ${p.orderAheadDays} days before delivery.` });
  }
  // invdays: inventario available de la foto del cierre / venta diaria.
  const snap = lastSnapshot(ds, end);
  if (snap && monthOf(snap) === ym && snap >= addDays(end, -7)) { // la foto del cierre (última semana del mes)
    const st = [...stockAt(ds, snap).values()].reduce((a, b) => a + b, 0);
    const rate = [...dailyRates(ds, snap).rates.values()].reduce((a, b) => a + b, 0);
    if (rate > 0) out.push({ kpi: 'invdays', v: r0(st / rate), note: `${r0(st)} cases available on ${snap} / ${Math.round(rate * 10) / 10} cases a day.` });
  }
  // backorders: (pedido por clientes − servido) / pedido, solo con cases_ordered.
  const withOrd = ds.sales.filter(s => monthOf(s.date) === ym && s.doc === 'sale' && typeof s.ordered === 'number' && s.ordered > 0);
  if (withOrd.length) {
    const ord = withOrd.reduce((a, s) => a + (s.ordered || 0), 0), served = withOrd.reduce((a, s) => a + Math.min(s.cases, s.ordered || 0), 0);
    out.push({ kpi: 'backorders', v: pct((ord - served) / ord), note: `${r0(ord - served)} of ${r0(ord)} cases ordered by customers in ${ym} were not served.` });
  }
  // rep: envíos aceptados a tiempo (mensual: el día `closeDay` del mes siguiente; estándar: cada lunes con la semana anterior).
  const deadline = `${addMonthsTo(ym, 1)}-${String(p.closeDay).padStart(2, '0')}`;
  if (loads.length) {
    if (p.level === 'standard') {
      const weeks: string[] = []; for (let d = monthStart(ym); d <= end; d = addDays(d, 1)) if (new Date(`${d}T00:00:00Z`).getUTCDay() === 0) weeks.push(d);
      if (weeks.length) {
        const ok = weeks.filter(sun => loads.some(l => l.periods.some(x => x.table === 'sales' && x.to >= sun && x.from <= addDays(sun, -6)) && l.at.slice(0, 10) <= addDays(sun, 1))).length;
        out.push({ kpi: 'rep', v: pct(ok / weeks.length), note: `${ok} of ${weeks.length} weekly files of ${ym} arrived by Monday.` });
      }
    } else {
      const got = loads.filter(l => l.periods.some(x => x.table === 'sales' && x.to >= end && x.from <= monthStart(ym)));
      if (got.length || deadline < new Date().toISOString().slice(0, 10)) {
        const onTime = got.some(l => l.at.slice(0, 10) <= deadline);
        out.push({ kpi: 'rep', v: onTime ? 100 : 0, note: onTime ? `The ${ym} data arrived by ${deadline}.` : got.length ? `The ${ym} data arrived after ${deadline}.` : `The ${ym} data did not arrive by ${deadline}.` });
      }
    }
  }
  return out;
}
/** Días de venta cargados dentro de un rango (períodos completos, sin la regla de 90 días). */
function rateWindowAll(ds: Dataset, from: string, to: string) {
  const rs = ds.periods.filter(x => x.table === 'sales' && x.from <= to && x.to >= from).map(x => ({ from: x.from > from ? x.from : from, to: x.to < to ? x.to : to })).sort((a, b) => a.from.localeCompare(b.from));
  const merged: { from: string; to: string }[] = [];
  for (const r of rs) { const last = merged[merged.length - 1]; if (last && r.from <= addDays(last.to, 1)) { if (r.to > last.to) last.to = r.to; } else merged.push({ ...r }); }
  return merged;
}
