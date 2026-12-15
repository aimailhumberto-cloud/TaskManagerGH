/**
 * Distributor Scorecard: fórmulas, calificación y matemática. Reglas puras (sin disco); el guardado está en scorecardStore.ts.
 * Vive aparte del vault (carpeta propia, como Store check). La nota del mes pasa a la ficha del distribuidor en el Cerebro.
 *
 * Reglas (decididas con HB, ver el documento «Scorecard de distribuidores: evaluación y plan»):
 * - Fórmula SMJ: 20 indicadores en 5 grupos. Lo que falta cuenta CERO y queda marcado como pendiente.
 * - Fórmula del original (borrador de 11): solo cuenta lo cargado. Se muestra al lado como referencia.
 * - Cada indicador respeta su frecuencia: trimestral vale para su trimestre, auditoría 3 meses, semestral 6.
 * - «Causa SMJ»: si el mal resultado vino de SMJ, ese indicador no cuenta ese mes (con motivo).
 * - Bonos y descuentos: hasta ±5 puntos sobre la nota, siempre con motivo.
 * - La nota general de varios distribuidores se pondera por volumen del año a la fecha.
 */

export type Dir = 'hi' | 'lo' | 'range';
export type Freq = 'monthly' | 'weekly' | 'quarterly' | 'audit' | 'semiannual';
export type Source = 'powerbi' | 'distributor' | 'storecheck' | 'smj' | 'email' | 'calendar' | 'survey';
export type Origin = 'draft' | 'contract' | 'draft+contract' | 'new';
export type Grade = 'A' | 'B' | 'C' | 'D' | 'F';
export type Unit = '%' | 'days' | 'pts';

/** t: cortes de A, B, C y D (hi: «desde», lo: «hasta»). range: [desde, hasta, paso] = A dentro del rango, B a un paso, C a dos, D a tres. */
export interface Kpi { id: string; group: string; name: string; desc: string; unit: Unit; dir: Dir; t: number[]; w: number; freq: Freq; source: Source; origin: Origin; draftScale?: boolean }
export interface Group { id: string; name: string; line: string; w: number }
export interface Formula { id: string; version: number; name: string; rule: 'zero' | 'renormalize'; groups: Group[]; kpis: Kpi[]; note: string }

export const PTS: Record<Grade, number> = { A: 4, B: 3, C: 2, D: 1, F: 0 };
export const MAX_BONUS = 5;

// ---------------- fórmulas ----------------

/** El scorecard original (Top 10 Distributor Scorecards), tal como estaba: 11 indicadores en 4 grupos. Solo como referencia. */
export const ORIGINAL: Formula = {
  id: 'original', version: 1, name: 'Original draft (11 KPIs)', rule: 'renormalize', note: 'As shared: 11 KPIs in 4 weighted categories; only entered KPIs count.',
  groups: [
    { id: 'sales', name: 'Sales Performance', line: '', w: 35 },
    { id: 'dist', name: 'Distribution & Availability', line: '', w: 25 },
    { id: 'trade', name: 'Trade Marketing & Execution', line: '', w: 25 },
    { id: 'comm', name: 'Commercial & Compliance', line: '', w: 15 },
  ],
  kpis: [
    { id: 'vol', group: 'sales', name: 'Volume vs target', desc: "Cases shipped as % of the month's agreed volume target.", unit: '%', dir: 'hi', t: [100, 95, 90, 80], w: 20, freq: 'monthly', source: 'powerbi', origin: 'draft' },
    { id: 'yoy', group: 'sales', name: 'Volume growth YoY', desc: 'Change in cases vs the same month last year.', unit: '%', dir: 'hi', t: [10, 5, 0, -5], w: 10, freq: 'monthly', source: 'powerbi', origin: 'draft' },
    { id: 'sku', group: 'sales', name: 'Priority SKU listing', desc: '% of SMJ priority SKUs listed and active in the market.', unit: '%', dir: 'hi', t: [90, 80, 70, 60], w: 5, freq: 'quarterly', source: 'powerbi', origin: 'draft' },
    { id: 'nd', group: 'dist', name: 'Numeric distribution', desc: '% of target outlets carrying at least one SMJ SKU.', unit: '%', dir: 'hi', t: [85, 75, 65, 55], w: 10, freq: 'monthly', source: 'distributor', origin: 'draft' },
    { id: 'oos', group: 'dist', name: 'Out-of-stock rate', desc: '% of audited outlets with a priority SKU out of stock. Lower is better.', unit: '%', dir: 'lo', t: [3, 5, 8, 12], w: 8, freq: 'audit', source: 'storecheck', origin: 'draft' },
    { id: 'fc', group: 'dist', name: 'Forecast accuracy', desc: "Actual orders vs the distributor's rolling forecast.", unit: '%', dir: 'hi', t: [90, 85, 80, 70], w: 7, freq: 'monthly', source: 'powerbi', origin: 'draft' },
    { id: 'pog', group: 'trade', name: 'Merchandising compliance', desc: '% of audited outlets meeting planogram, shelf share and POS standards.', unit: '%', dir: 'hi', t: [90, 80, 70, 60], w: 8, freq: 'audit', source: 'storecheck', origin: 'draft' },
    { id: 'promo', group: 'trade', name: 'Activation execution', desc: '% of agreed promotions and activations run on time and in full.', unit: '%', dir: 'hi', t: [95, 85, 75, 65], w: 10, freq: 'monthly', source: 'smj', origin: 'draft' },
    { id: 'rep', group: 'trade', name: 'Market report submission', desc: '% of weekly market activity reports received on time.', unit: '%', dir: 'hi', t: [95, 85, 75, 60], w: 7, freq: 'weekly', source: 'email', origin: 'draft' },
    { id: 'pay', group: 'comm', name: 'Payment days', desc: 'Average days from invoice to payment. Lower is better.', unit: 'days', dir: 'lo', t: [30, 45, 60, 75], w: 10, freq: 'monthly', source: 'powerbi', origin: 'draft' },
    { id: 'claim', group: 'comm', name: 'Invoice claims', desc: '% of invoices with a pricing, quantity or damage claim. Lower is better.', unit: '%', dir: 'lo', t: [1, 2, 4, 6], w: 5, freq: 'monthly', source: 'powerbi', origin: 'draft' },
  ],
};

/**
 * Fórmula SMJ v1: 20 indicadores en 5 grupos. Usa los mismos id que el original donde el indicador es el mismo,
 * así lo precargado del original cuenta aquí sin copiarlo. Las escalas marcadas draftScale son propuesta (las ajusta gerencia).
 */
export const SMJ: Formula = {
  id: 'smj', version: 1, name: 'SMJ formula v1 (20 KPIs)', rule: 'zero',
  note: 'Draft + contract + new KPIs. Missing data counts as zero until it is updated. Volume and growth read year to date.',
  groups: [
    { id: 'sales', name: 'Sales & Sell-out', line: 'How much we sell in, and how fast it sells out', w: 30 },
    { id: 'market', name: 'Market Execution', line: 'What we see in stores: availability, shelf, price, freshness, activations', w: 25 },
    { id: 'ops', name: 'Operations', line: 'Orders, forecast, inventory and back orders', w: 20 },
    { id: 'comm', name: 'Commercial', line: 'Payments, claims and trade fund', w: 15 },
    { id: 'partner', name: 'Partnership & Data', line: 'Reports, business reviews and service survey', w: 10 },
  ],
  kpis: [
    { id: 'vol', group: 'sales', name: 'Volume vs target, YTD', desc: 'Cases shipped year to date as % of the target for the same period.', unit: '%', dir: 'hi', t: [100, 95, 90, 80], w: 12, freq: 'monthly', source: 'powerbi', origin: 'draft' },
    { id: 'yoy', group: 'sales', name: 'Growth vs last year, YTD', desc: 'Change in cases year to date vs the same period last year.', unit: '%', dir: 'hi', t: [10, 5, 0, -5], w: 5, freq: 'monthly', source: 'powerbi', origin: 'draft' },
    { id: 'sellout', group: 'sales', name: 'Sell-out vs last year', desc: "Distributor's sales to its customers vs the same period last year.", unit: '%', dir: 'hi', t: [10, 5, 0, -5], w: 8, freq: 'monthly', source: 'distributor', origin: 'new', draftScale: true },
    { id: 'sku', group: 'sales', name: 'Priority SKUs listed and selling', desc: '% of SMJ priority SKUs listed and selling in the market.', unit: '%', dir: 'hi', t: [90, 80, 70, 60], w: 5, freq: 'quarterly', source: 'powerbi', origin: 'draft' },
    { id: 'nd', group: 'market', name: 'Numeric distribution (NND)', desc: 'Active clients: % of target outlets carrying at least one SMJ SKU.', unit: '%', dir: 'hi', t: [85, 75, 65, 55], w: 6, freq: 'monthly', source: 'distributor', origin: 'draft+contract' },
    { id: 'oos', group: 'market', name: 'Out-of-stock rate', desc: '% of audited outlets with a priority SKU out of stock. Lower is better.', unit: '%', dir: 'lo', t: [3, 5, 8, 12], w: 5, freq: 'audit', source: 'storecheck', origin: 'draft' },
    { id: 'pog', group: 'market', name: 'Shelf and POS compliance', desc: '% of audited outlets meeting planogram, shelf share and POS standards.', unit: '%', dir: 'hi', t: [90, 80, 70, 60], w: 4, freq: 'audit', source: 'storecheck', origin: 'draft+contract' },
    { id: 'promo', group: 'market', name: 'Activations on time and in full', desc: '% of agreed promotions and activations run on time and in full, with proof.', unit: '%', dir: 'hi', t: [95, 85, 75, 65], w: 4, freq: 'monthly', source: 'smj', origin: 'draft' },
    { id: 'price', group: 'market', name: 'Shelf price vs suggested', desc: '% of audited SKUs priced within ±5% of the suggested price.', unit: '%', dir: 'hi', t: [90, 80, 70, 60], w: 3, freq: 'audit', source: 'storecheck', origin: 'new', draftScale: true },
    { id: 'fresh', group: 'market', name: 'Freshness and cold', desc: '% of audited outlets with fresh product and SMJ product in the cooler.', unit: '%', dir: 'hi', t: [95, 90, 80, 70], w: 3, freq: 'audit', source: 'storecheck', origin: 'new', draftScale: true },
    { id: 'fc', group: 'ops', name: 'Forecast accuracy', desc: "Actual orders vs the distributor's rolling forecast.", unit: '%', dir: 'hi', t: [90, 85, 80, 70], w: 6, freq: 'monthly', source: 'powerbi', origin: 'draft+contract' },
    { id: 'ontime', group: 'ops', name: 'Orders placed on time', desc: '% of orders placed by the agreed date.', unit: '%', dir: 'hi', t: [95, 90, 80, 70], w: 5, freq: 'monthly', source: 'powerbi', origin: 'contract', draftScale: true },
    { id: 'invdays', group: 'ops', name: 'Inventory days at distributor', desc: 'Stock on hand divided by daily sales. A inside 30–60 days; each 10 days outside drops a grade.', unit: 'days', dir: 'range', t: [30, 60, 10], w: 5, freq: 'monthly', source: 'distributor', origin: 'new', draftScale: true },
    { id: 'backorders', group: 'ops', name: 'Back orders (distributor)', desc: "% of the distributor's order lines it could not serve. Lower is better.", unit: '%', dir: 'lo', t: [2, 4, 6, 10], w: 4, freq: 'monthly', source: 'powerbi', origin: 'contract', draftScale: true },
    { id: 'paylate', group: 'comm', name: 'Days late vs payment terms', desc: 'Average days paid after the agreed terms. Lower is better. Worked out from payment days when the terms are known.', unit: 'days', dir: 'lo', t: [0, 7, 15, 30], w: 8, freq: 'monthly', source: 'powerbi', origin: 'draft', draftScale: true },
    { id: 'tradefund', group: 'comm', name: 'Trade fund used with proof', desc: '% of the agreed trade fund used, with photos or invoices.', unit: '%', dir: 'hi', t: [90, 80, 70, 60], w: 4, freq: 'quarterly', source: 'smj', origin: 'new', draftScale: true },
    { id: 'claim', group: 'comm', name: 'Invoice claims', desc: '% of invoices with a pricing, quantity or damage claim. Lower is better.', unit: '%', dir: 'lo', t: [1, 2, 4, 6], w: 3, freq: 'monthly', source: 'powerbi', origin: 'draft' },
    { id: 'rep', group: 'partner', name: 'Reports and data on time', desc: '% of market reports and sell-out data received on time.', unit: '%', dir: 'hi', t: [95, 85, 75, 60], w: 4, freq: 'monthly', source: 'email', origin: 'draft+contract' },
    { id: 'reviews', group: 'partner', name: 'Business reviews held', desc: 'Business and top-to-top reviews held vs agreed.', unit: '%', dir: 'hi', t: [100, 75, 50, 25], w: 3, freq: 'quarterly', source: 'calendar', origin: 'contract', draftScale: true },
    { id: 'survey', group: 'partner', name: 'Service survey', desc: 'Score of the service survey, out of 100.', unit: 'pts', dir: 'hi', t: [85, 75, 65, 50], w: 3, freq: 'semiannual', source: 'survey', origin: 'contract', draftScale: true },
  ],
};

export const FORMULAS: Record<string, Formula> = { smj: SMJ, original: ORIGINAL };
export const formulaKey = (f: Formula) => `${f.id}@${f.version}`;

/** Lo que cambió frente al borrador (para la lámina «What changed» y el «show»). */
export const WHAT_CHANGED: { kind: 'KPIs' | 'Rules' | 'Process' | 'Connections'; before: string; now: string }[] = [
  { kind: 'KPIs', before: '11 KPIs in 4 groups', now: '20 in 5 groups: 5 new (sell-out, inventory, shelf price, freshness and cold, trade fund) and 4 from the contract' },
  { kind: 'KPIs', before: 'Partnership not measured', now: 'New group: Partnership & Data (10%)' },
  { kind: 'KPIs', before: 'What SMJ could not serve is invisible', now: 'Shown next to the grade; triggers the SMJ-cause rule' },
  { kind: 'Rules', before: 'Monthly volume: one container swings A to F', now: 'Year to date vs the target for the same period' },
  { kind: 'Rules', before: 'Payment days, same for everyone', now: 'Days late vs each distributor’s terms' },
  { kind: 'Rules', before: 'Only entered KPIs count', now: 'Missing data counts as zero and is flagged; each KPI keeps its frequency' },
  { kind: 'Rules', before: 'Same targets for every market', now: 'Targets per distributor, same KPIs and weights' },
  { kind: 'Rules', before: 'No adjustments', now: 'SMJ cause, and bonus or penalty up to ±5 points, always with a reason' },
  { kind: 'Rules', before: 'One fixed formula', now: 'Formulas with versions: draft, contract and SMJ' },
  { kind: 'Process', before: '2026 only', now: 'Every year' },
  { kind: 'Process', before: 'Fixed list of 10', now: 'Each person sees their own; the boss sees the team and the CEO sees all' },
  { kind: 'Process', before: 'No trail', now: 'Each value keeps who, when, where it came from and a note' },
  { kind: 'Process', before: 'No month close', now: 'The owner closes the month; what the Brain loads waits to be accepted' },
  { kind: 'Process', before: 'No follow-up', now: 'Monthly action plan per distributor' },
  { kind: 'Connections', before: 'All by hand', now: 'Brain, agent, Excel, photo, Power BI, email, OneDrive and Store check' },
];

// ---------------- distribuidores del original (precarga) ----------------

export interface SeedDistributor { slug: string; name: string; short: string; country: string; region: string; qty: number }
/** Los 10 del scorecard original, igual que estaban (Sales Qty del año a la fecha, Export Third Party). */
export const ORIGINAL_TOP10: SeedDistributor[] = [
  { slug: 'lumnat-distributors-ltd', name: 'Lumnat Distributors Ltd', short: 'Lumnat', country: 'St. Lucia', region: 'OECS', qty: 340348 },
  { slug: 'morgan-williams-international-inc', name: 'Morgan Williams International Inc', short: 'Morgan Williams', country: 'Canada', region: 'North America', qty: 235767 },
  { slug: 'united-food-brands', name: 'United Food Brands', short: 'United Food Brands', country: 'USA', region: 'North America', qty: 123522 },
  { slug: 'satex-agencies-bv', name: 'Satex Agencies BV', short: 'Satex Agencies', country: 'Curacao', region: 'Other Caribbean', qty: 103645 },
  { slug: 'facey-trading-svg-limited', name: 'Facey Trading (SVG) Limited', short: 'Facey Trading', country: 'St. Vincent', region: 'OECS', qty: 88083 },
  { slug: 'sunfoods-enterprises', name: 'Sunfoods Enterprises', short: 'Sunfoods', country: 'Guyana', region: 'Other Caribbean', qty: 85424 },
  { slug: 'springfield-trading-1959-ltd', name: 'Springfield Trading (1959) Ltd.', short: 'Springfield', country: 'Dominica', region: 'OECS', qty: 80342 },
  { slug: 'geo-f-huggins-co-grenada-ltd', name: 'Geo F. Huggins & Co. (Grenada) Ltd.', short: 'Geo F. Huggins', country: 'Grenada', region: 'OECS', qty: 77784 },
  { slug: 'prime-distributors-ltd', name: 'Prime Distributors Ltd.', short: 'Prime Distributors', country: 'St. Maarten', region: 'Other Caribbean', qty: 67068 },
  { slug: 'ram-s-trading-limited', name: "Ram's Trading Limited", short: "Ram's Trading", country: 'St. Kitts', region: 'OECS', qty: 62471 },
];
export const ORIGINAL_YEAR = 2026;
/**
 * Los meses ya calificados en el scorecard original, igual que estaban (pestaña Grade de cada distribuidor, copiada por HB el 1-dic).
 * Vacío en el original = no viene aquí. Con la fórmula original dan: Lumnat 75 B, Morgan Williams 33.2 F, United Food Brands 36.5 F,
 * Satex 63.5 C, Facey 35.3 F, Sunfoods 58.2 C, Springfield 47.6 D, Geo F. Huggins 88 A, Prime 68 C, Ram's 56 C (promedio 56.1).
 * Se cargan una sola vez con origen «original» (ver applyOriginalMonths en scorecardStore.ts).
 */
export const ORIGINAL_MONTHS: Record<string, Record<string, Record<string, number>>> = {
  '2026-10': {
    'lumnat-distributors-ltd': { vol: 90, yoy: 100, sku: 80, nd: 75, oos: 4, fc: 80, pog: 70, promo: 100, rep: 90, pay: 0, claim: 0 },
    'morgan-williams-international-inc': { vol: 13, yoy: 29, sku: 80, nd: 60, oos: 80, fc: 10, pog: 10, promo: 80, rep: 90, pay: 57 },
    'united-food-brands': { vol: 85, yoy: -23, sku: 70, nd: 65, oos: 90, fc: 80, pog: 60, promo: 10, rep: 80, pay: -5, claim: 0 },
    'satex-agencies-bv': { vol: 85, yoy: -24, sku: 80, nd: 85, oos: 4, fc: 85, pog: 70, promo: 85, rep: 95, pay: -5, claim: 0 },
    'facey-trading-svg-limited': { vol: 73, yoy: -4, sku: 80, nd: 60, oos: 8, fc: 85, pog: 60, promo: 75, rep: 85, pay: 86.6, claim: 0 },
    'sunfoods-enterprises': { vol: 100, yoy: -15, sku: 90, rep: 85, pay: 110 },
    'springfield-trading-1959-ltd': { vol: 93, yoy: 5, sku: 85, nd: 0, oos: 14, fc: 105, pog: 0, promo: 80, rep: 100, pay: 60 },
    'geo-f-huggins-co-grenada-ltd': { vol: 111, yoy: 126, sku: 85, nd: 75, oos: 3, fc: 85, pog: 70, promo: 85, rep: 95, pay: 3.62, claim: 0 },
    'prime-distributors-ltd': { vol: 106, yoy: -21, sku: 85, nd: 85, oos: 0, fc: 90, pog: 70, promo: 10, rep: 85, pay: -6.74, claim: 8 },
    'ram-s-trading-limited': { vol: 50, yoy: -68, sku: 80, nd: 75, oos: 5, fc: 85, pog: 70, promo: 85, rep: 95, pay: 26, claim: 0 },
  },
};

// ---------------- datos ----------------

export interface Person { id: string; name: string }
export interface Distributor {
  slug: string; name: string; short: string; country: string; city: string;
  region: string; regionConfirmed: boolean;
  owner: Person | null; responsible: Person | null;
  formula: string; brainId: string | null;
  /** Volumen del año a la fecha, por año («2026»: 235767). */
  volume: Record<string, number>;
  /** Plazo de pago acordado, en días (para «días de atraso»). */
  paymentTerms: number | null;
  /** Zonas que cubre dentro de su país (ciudades, provincias o estados: «Toronto», «Ontario»). Salen en el mapa. */
  zones?: string[];
  source: 'original' | 'created'; createdAt: string; createdBy: Person | null; active: boolean;
}
export type ValueSource = 'manual' | 'original' | 'brain' | 'agent' | 'file' | 'powerbi' | 'storecheck' | 'email' | 'distributor-data';
export const VALUE_SOURCES: ValueSource[] = ['manual', 'original', 'brain', 'agent', 'file', 'powerbi', 'storecheck', 'email', 'distributor-data'];
export interface Cell { v: number | null; src: ValueSource; by: string; at: string; note?: string; status?: 'ok' | 'pending' }
export interface MonthRec {
  values: Record<string, Cell>;
  /** Propuestas (del Cerebro, un agente, el correo…) que esperan a una persona. No cuentan en la nota hasta aceptarlas. */
  pending?: Record<string, Cell>;
  causes?: Record<string, string>;
  bonus?: { pts: number; reason: string; by: string; at: string } | null;
  closed?: { by: string; at: string; formula: string } | null;
}
/** Un punto del plan de acción: sale como tarea en Tasks (colgada de la ficha del distribuidor). */
export interface PlanItem { id: string; ym: string; text: string; due: string | null; taskId: string | null; by: string; at: string }
export interface Book { slug: string; months: Record<string, MonthRec>; plan?: PlanItem[] }
export interface Region { id: string; name: string; confirmed: boolean }
/** Estructura de la empresa (la escribe gerencia): puesto de cada persona, a quién reporta y qué regiones cubre. */
export interface StructurePerson { position: string; reportsTo: string | null; regions: string[] }
export interface Structure { people: Record<string, StructurePerson> }

// ---------------- meses ----------------

export const isYm = (v: unknown): v is string => typeof v === 'string' && /^20\d\d-(0[1-9]|1[0-2])$/.test(v);
export const ymOf = (d = new Date()) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
export function addMonths(ym: string, n: number): string {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5)) - 1 + n;
  const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, '0')}`;
}
export const monthsOfYear = (year: number) => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
const quarterOf = (ym: string) => Math.floor((Number(ym.slice(5)) - 1) / 3);
export const monthsOfQuarter = (ym: string) => { const y = Number(ym.slice(0, 4)), q = quarterOf(ym); return [1, 2, 3].map(i => `${y}-${String(q * 3 + i).padStart(2, '0')}`); };

// ---------------- calificación ----------------

export function grade(k: Kpi, v: number | null | undefined): Grade | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const t = k.t;
  if (k.dir === 'hi') return v >= t[0] ? 'A' : v >= t[1] ? 'B' : v >= t[2] ? 'C' : v >= t[3] ? 'D' : 'F';
  if (k.dir === 'lo') return v <= t[0] ? 'A' : v <= t[1] ? 'B' : v <= t[2] ? 'C' : v <= t[3] ? 'D' : 'F';
  const [lo, hi, step] = t; const off = v < lo ? lo - v : v > hi ? v - hi : 0;
  return off === 0 ? 'A' : off <= step ? 'B' : off <= 2 * step ? 'C' : off <= 3 * step ? 'D' : 'F';
}
export const letter = (s: number | null | undefined): Grade | null => (s == null || !Number.isFinite(s) ? null : s >= 85 ? 'A' : s >= 70 ? 'B' : s >= 55 ? 'C' : s >= 40 ? 'D' : 'F');
const unitShort = (k: Kpi) => (k.unit === '%' ? '%' : k.unit === 'days' ? 'd' : '');
export function scaleText(k: Kpi): string {
  const u = unitShort(k);
  if (k.dir === 'range') { const [lo, hi, s] = k.t; return `A ${lo}–${hi}${u} · B within ${s} · C within ${2 * s} · D within ${3 * s} · F beyond`; }
  const op = k.dir === 'hi' ? '≥' : '≤';
  return ['A', 'B', 'C', 'D'].map((g, i) => `${g} ${op}${k.t[i]}${u}`).join(' · ') + (k.dir === 'hi' ? ` · F <${k.t[3]}${u}` : ` · F >${k.t[3]}${u}`);
}
export const round1 = (n: number) => Math.round(n * 10) / 10;

/** Ventana en meses hacia atrás en la que un valor sigue valiendo (trimestral: su trimestre). */
const BACK: Record<Freq, number> = { monthly: 0, weekly: 0, quarterly: 0, audit: 2, semiannual: 5 };

export interface Effective { v: number | null; from: string | null; carried: boolean; derived: boolean; pending: Cell | null; cell: Cell | null }

const usable = (c: Cell | undefined): c is Cell => !!c && c.status !== 'pending' && c.v !== null && Number.isFinite(c.v);

/** El valor que cuenta para un indicador en un mes: el del mes, o el que sigue valiendo por su frecuencia. */
export function effective(book: Book | null, k: Kpi, ym: string, d?: Pick<Distributor, 'paymentTerms'> | null): Effective {
  const months = book?.months || {};
  const own = months[ym]?.values?.[k.id];
  const pending = months[ym]?.pending?.[k.id] || (own && own.status === 'pending' ? own : null);
  const hit = (m: string): Effective | null => { const c = months[m]?.values?.[k.id]; return usable(c) ? { v: c.v, from: m, carried: m !== ym, derived: false, pending, cell: c } : null; };
  let found: Effective | null = hit(ym);
  if (!found && k.freq === 'quarterly') {
    const q = monthsOfQuarter(ym);
    for (const m of q.filter(m => m < ym).reverse()) { found = hit(m); if (found) break; }
    if (!found) for (const m of q.filter(m => m > ym)) { found = hit(m); if (found) break; }
  }
  if (!found) for (let i = 1; i <= BACK[k.freq]; i++) { found = hit(addMonths(ym, -i)); if (found) break; }
  // Días de atraso: si no se cargaron, salen de «días de pago» menos el plazo acordado.
  if (!found && k.id === 'paylate' && d?.paymentTerms != null) {
    const pay = effective(book, { ...k, id: 'pay' }, ym, null);
    if (pay.v !== null) found = { v: Math.max(0, round1(pay.v - d.paymentTerms)), from: pay.from, carried: pay.carried, derived: true, pending, cell: pay.cell };
  }
  return found || { v: null, from: null, carried: false, derived: false, pending, cell: own || null };
}

export interface KpiResult { k: Kpi; v: number | null; grade: Grade | null; pts: number; lost: number; from: string | null; carried: boolean; derived: boolean; missing: boolean; cause: string | null; pending: Cell | null; cell: Cell | null }
export interface GroupResult { g: Group; score: number | null; grade: Grade | null; weight: number }
export interface MonthScore {
  ym: string; formula: string; active: boolean; closed: boolean;
  score: number | null; base: number | null; grade: Grade | null; bonus: number;
  groups: GroupResult[]; kpis: KpiResult[];
  filled: number; total: number; coverage: number; pendingCount: number;
}

/** Un mes «cuenta» si tiene al menos un valor propio cargado (o está cerrado). Un mes vacío no saca cero: queda sin nota. */
export const isActive = (book: Book | null, ym: string) => { const m = book?.months?.[ym]; return !!m && (!!m.closed || Object.values(m.values || {}).some(usable)); };

export function scoreMonth(book: Book | null, ym: string, f: Formula = SMJ, d?: Pick<Distributor, 'paymentTerms'> | null): MonthScore {
  const m = book?.months?.[ym];
  const causes = m?.causes || {};
  const kpis: KpiResult[] = f.kpis.map(k => {
    const e = effective(book, k, ym, d);
    const g = grade(k, e.v);
    const pts = g ? PTS[g] : 0;
    return { k, v: e.v, grade: g, pts, lost: causes[k.id] ? 0 : k.w * (4 - pts) / 4, from: e.from, carried: e.carried, derived: e.derived, missing: e.v === null, cause: causes[k.id] || null, pending: e.pending, cell: e.cell };
  });
  const sum = (rows: KpiResult[]) => {
    let got = 0, wt = 0;
    for (const r of rows) {
      if (r.cause) continue;
      if (f.rule === 'renormalize' && !r.grade) continue;
      wt += r.k.w; got += r.k.w * r.pts / 4;
    }
    return wt ? (got / wt) * 100 : null;
  };
  const active = isActive(book, ym);
  const groups = f.groups.map(g => { const rows = kpis.filter(r => r.k.group === g.id); const s = active ? sum(rows) : null; return { g, score: s === null ? null : round1(s), grade: letter(s), weight: g.w }; });
  const base = active ? sum(kpis) : null;
  const bonus = active && m?.bonus ? Math.max(-MAX_BONUS, Math.min(MAX_BONUS, m.bonus.pts)) : 0;
  const score = base === null ? null : round1(Math.max(0, Math.min(100, base + bonus)));
  const counted = kpis.filter(r => !r.cause);
  const totalW = counted.reduce((a, r) => a + r.k.w, 0);
  const filledW = counted.filter(r => !r.missing).reduce((a, r) => a + r.k.w, 0);
  return {
    ym, formula: formulaKey(f), active, closed: !!m?.closed, score, base: base === null ? null : round1(base), grade: letter(score), bonus, groups, kpis,
    filled: kpis.filter(r => !r.missing).length, total: kpis.length, coverage: totalW ? round1((filledW / totalW) * 100) : 0,
    pendingCount: Object.keys(m?.pending || {}).length + Object.values(m?.values || {}).filter(c => c.status === 'pending').length,
  };
}

/** Mes anterior con nota (para la tendencia). */
export function prevActive(book: Book | null, ym: string, limit = 24): string | null {
  for (let i = 1; i <= limit; i++) { const m = addMonths(ym, -i); if (isActive(book, m)) return m; }
  return null;
}
export interface Trend { prev: string | null; delta: number | null }
export function trend(book: Book | null, ym: string, f: Formula = SMJ, d?: Pick<Distributor, 'paymentTerms'> | null): Trend {
  const now = scoreMonth(book, ym, f, d); const p = prevActive(book, ym);
  if (now.score === null || !p) return { prev: p, delta: null };
  const before = scoreMonth(book, p, f, d).score;
  return { prev: p, delta: before === null ? null : round1(now.score - before) };
}

/** Promedio de los meses con nota de un período (trimestre o año a la fecha). */
export function periodScore(book: Book | null, months: string[], f: Formula = SMJ, d?: Pick<Distributor, 'paymentTerms'> | null): { score: number | null; grade: Grade | null; months: number } {
  const s = months.map(m => scoreMonth(book, m, f, d).score).filter((x): x is number => x !== null);
  const avg = s.length ? round1(s.reduce((a, b) => a + b, 0) / s.length) : null;
  return { score: avg, grade: letter(avg), months: s.length };
}
export const ytdMonths = (ym: string) => monthsOfYear(Number(ym.slice(0, 4))).filter(m => m <= ym);

/** Foco del mes: lo que más puntos le quita a la nota (primero lo que falta, que cuenta cero). */
export function focus(ms: MonthScore, n = 3): { k: Kpi; reason: 'missing' | 'low'; grade: Grade | null; v: number | null; lost: number }[] {
  return ms.kpis.filter(r => !r.cause && r.lost > 0)
    .sort((a, b) => b.lost - a.lost || Number(b.missing) - Number(a.missing))
    .slice(0, n)
    .map(r => ({ k: r.k, reason: r.missing ? 'missing' : 'low', grade: r.grade, v: r.v, lost: round1(r.lost) }));
}

/** Indicadores que cambiaron de letra entre dos meses. */
export function movers(a: MonthScore, b: MonthScore): { k: Kpi; from: Grade; to: Grade; delta: number }[] {
  const prev = new Map(b.kpis.map(r => [r.k.id, r.grade]));
  return a.kpis.flatMap(r => { const g0 = prev.get(r.k.id); if (!r.grade || !g0 || g0 === r.grade) return []; return [{ k: r.k, from: g0, to: r.grade, delta: PTS[r.grade] - PTS[g0] }]; })
    .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
}

/** Nota general de varios distribuidores, ponderada por volumen (si nadie tiene volumen, promedio simple). */
export function weighted(rows: { score: number | null; volume: number }[]): { score: number | null; grade: Grade | null; scored: number; total: number } {
  const s = rows.filter(r => r.score !== null) as { score: number; volume: number }[];
  const vol = s.reduce((a, r) => a + Math.max(0, r.volume || 0), 0);
  const val = !s.length ? null : vol > 0 ? s.reduce((a, r) => a + r.score * Math.max(0, r.volume || 0), 0) / vol : s.reduce((a, r) => a + r.score, 0) / s.length;
  const score = val === null ? null : round1(val);
  return { score, grade: letter(score), scored: s.length, total: rows.length };
}

/** ¿El original tiene valores cargados ese mes? (para mostrar su nota como referencia). */
export const hasOriginalValues = (book: Book | null, ym: string) => Object.values(book?.months?.[ym]?.values || {}).some(c => c.src === 'original');

// ---------------- permisos ----------------

/**
 * Rol propio del scorecard («People & access»; lo asigna un administrador en pantalla, ver scorecardAccess.ts).
 * admin: ve y edita todo, asigna roles, países, estructura y responsables · all: ve todos los países (edita solo con «edit»)
 * territory: sus países, sus distribuidores y los de su gente · readonly: lo mismo, sin editar · none: no entra.
 */
export type ScRole = 'admin' | 'all' | 'territory' | 'readonly' | 'none';
/**
 * Quién usa el scorecard. `role` y `top` son los de la app; `manager` = administrador del scorecard.
 * Los campos de acceso los llena scorecardAccess (whoFrom); si faltan, vale `manager` como antes.
 */
export interface Who {
  id: string; name: string; role: string; canWrite: boolean; manager: boolean; top: boolean; teams: string[];
  scRole?: ScRole; explicit?: boolean; seeAll?: boolean; editAll?: boolean; countries?: string[];
  /** ¿El país del distribuidor está entre los que cubre esta persona? */
  covers?: (d: Distributor) => boolean;
}
export const isMine = (w: Who, d: Distributor) => d.owner?.id === w.id || d.responsible?.id === w.id;
/** Edita: quien edita todo (admin, o «ve todo» con edición), quien lo lleva y quien cubre su país; siempre que pueda escribir. */
export const canEditDistributor = (w: Who, d: Distributor) => w.canWrite && ((w.editAll ?? w.manager) || isMine(w, d) || !!w.covers?.(d));
/** Vista Company (todos los países): admin y «ve todo». Los demás ven lo suyo y solo el promedio de la compañía. */
export const canSeeCompany = (w: Who) => w.seeAll ?? w.manager;

// ---------------- limpieza ----------------

const str = (v: unknown, max = 300) => (typeof v === 'string' ? v : v == null ? '' : String(v)).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim().slice(0, max);
export const cleanText = str;
/** Número que llega de una pantalla, una plantilla o el Cerebro: acepta coma decimal, «%» y espacios. Vacío = null. */
export function cleanNumber(v: unknown, min = -1e6, max = 1e7): number | null {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= min && v <= max ? Math.round(v * 100) / 100 : null;
  const txt = String(v).trim().replace(/\s|%/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(txt)) return null;
  const n = Number(txt);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 100) / 100 : null;
}
export const slugify = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
export const isSlug = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{1,60}$/.test(v);

const LEGAL = /\b(inc|ltd|limited|llc|llp|sa|s a|co|corp|corporation|bv|plc|the|international|trading|distributors?|enterprises|agencies|wholesale|imports?|company)\b/g;
/** Nombre en forma comparable: sin «Distributor:», sin paréntesis, sin acentos, sin sufijos legales. */
export function coreName(name: unknown): string {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/^distributor\s*[:\-]\s*/, '').replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(LEGAL, ' ').replace(/\s+/g, ' ').trim();
}
