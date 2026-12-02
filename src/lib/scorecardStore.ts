/**
 * Guardado del Distributor Scorecard: una carpeta propia junto al vault (en Render, el disco persistente), nunca dentro del vault.
 *   <dir>/distributors.json · <dir>/regions.json · <dir>/books/<slug>.json (valores por mes) · <dir>/log/<slug>.jsonl (quién cambió qué)
 * SCORECARD_DIR (ruta absoluta) la cambia. La primera vez se precargan los 10 distribuidores del scorecard original.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  Book, Cell, Distributor, Grade, MonthRec, ORIGINAL, ORIGINAL_MONTHS, ORIGINAL_TOP10, ORIGINAL_YEAR, Person, PlanItem, Region, SMJ, ValueSource, Who,
  addMonths, cleanNumber, cleanText, coreName, isActive, isMine, isSlug, isYm, prevActive, scoreMonth, slugify, ymOf, MAX_BONUS,
} from './scorecard';

export class ScorecardError extends Error { constructor(message: string, public status = 400) { super(message); } }

export function scorecardDir(): string {
  const configured = process.env.SCORECARD_DIR;
  if (configured) {
    if (!path.isAbsolute(configured)) throw new ScorecardError('SCORECARD_DIR must be an absolute path.', 500);
    return path.resolve(configured);
  }
  const { getPrimaryVaultPath } = require('./smjBrainService');
  return path.join(path.dirname(path.resolve(getPrimaryVaultPath())), 'scorecard');
}
const file = (...p: string[]) => path.join(scorecardDir(), ...p);

function writeJson(f: string, data: unknown) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2)); fs.renameSync(tmp, f);
}
function readJson<T>(f: string): T | null { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }

// ---------------- historial ----------------

export interface LogEntry { at: string; by: string; byId: string; action: 'value' | 'cause' | 'bonus' | 'close' | 'reopen' | 'create' | 'update' | 'assign' | 'plan' | 'link' | 'propose' | 'accept' | 'reject'; ym?: string; kpi?: string; from?: unknown; to?: unknown; src?: ValueSource; note?: string }
function log(slug: string, e: Omit<LogEntry, 'at'> & { at?: string }) {
  const f = file('log', `${slug}.jsonl`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify({ at: new Date().toISOString(), ...e }) + '\n');
}
export function readLog(slug: string, limit = 60): LogEntry[] {
  if (!isSlug(slug)) return [];
  let raw = ''; try { raw = fs.readFileSync(file('log', `${slug}.jsonl`), 'utf8'); } catch { return []; }
  return raw.trim().split('\n').filter(Boolean).slice(-limit).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse();
}

// ---------------- distribuidores ----------------

function seedDistributors(now = new Date().toISOString()): Distributor[] {
  return ORIGINAL_TOP10.map(s => ({
    slug: s.slug, name: s.name, short: s.short, country: s.country, city: '', region: s.region, regionConfirmed: false,
    owner: null, responsible: null, formula: SMJ.id, brainId: null, volume: { [String(ORIGINAL_YEAR)]: s.qty }, paymentTerms: null,
    source: 'original', createdAt: now, createdBy: null, active: true,
  }));
}
export function listDistributors(): Distributor[] {
  const f = file('distributors.json');
  const got = readJson<{ distributors: Distributor[] }>(f);
  if (got?.distributors) { applyOriginalMonths(got.distributors); return got.distributors; }
  const seeded = seedDistributors();
  writeJson(f, { distributors: seeded });
  if (!readJson(file('regions.json'))) writeJson(file('regions.json'), { regions: seedRegions() });
  applyOriginalMonths(seeded);
  return seeded;
}

/**
 * Los meses que ya estaban calificados en el scorecard original (ORIGINAL_MONTHS) entran una sola vez, con origen «original».
 * Lo vacío se llena; si alguien ya escribió otro valor en ese indicador, el del original queda como propuesta por aceptar
 * (no se pisa); un mes cerrado no se toca. Queda anotado en seeds.json y en el historial de cada distribuidor.
 */
const ORIGINAL_BY: Person = { id: 'original', name: 'Original scorecard' };
let seedingMonths = false;
function applyOriginalMonths(list: Distributor[]) {
  if (seedingMonths) return;
  const sf = file('seeds.json');
  const done = readJson<{ applied: Record<string, string> }>(sf) || { applied: {} };
  const todo = Object.keys(ORIGINAL_MONTHS).filter(ym => !done.applied[`original-${ym}`]);
  if (!todo.length) return;
  seedingMonths = true;
  try {
    for (const ym of todo) {
      const report: string[] = [];
      for (const [slug, vals] of Object.entries(ORIGINAL_MONTHS[ym])) {
        if (!list.some(d => d.slug === slug)) { report.push(`${slug}: not found`); continue; }
        const b = getBook(slug);
        if (b.months[ym]?.closed) { report.push(`${slug}: month closed, skipped`); continue; }
        const m = month(b, ym); const at = new Date().toISOString(); let n = 0;
        for (const [kpi, v] of Object.entries(vals)) {
          if (!KNOWN_KPIS.has(kpi) || typeof v !== 'number') continue;
          const cur = m.values[kpi];
          if (!cur || cur.v === null) {
            m.values[kpi] = { v, src: 'original', by: ORIGINAL_BY.name, at }; n++;
            log(slug, { by: ORIGINAL_BY.name, byId: ORIGINAL_BY.id, action: 'value', ym, kpi, from: null, to: v, src: 'original', note: 'October from the original scorecard' });
          } else if (cur.v !== v) {
            m.pending = { ...(m.pending || {}), [kpi]: { v, src: 'original', by: ORIGINAL_BY.name, at, note: 'Value in the original scorecard' } }; n++;
            log(slug, { by: ORIGINAL_BY.name, byId: ORIGINAL_BY.id, action: 'propose', ym, kpi, from: cur.v, to: v, src: 'original', note: 'Value in the original scorecard' });
          }
        }
        if (n) saveBook(b);
        report.push(`${slug}: ${n}`);
      }
      done.applied[`original-${ym}`] = `${new Date().toISOString()} · ${report.join('; ')}`;
    }
    writeJson(sf, done);
  } catch (e) { console.error('scorecard original months', e); }
  finally { seedingMonths = false; }
}
function saveDistributors(list: Distributor[]) { writeJson(file('distributors.json'), { distributors: list }); }
export const getDistributor = (slug: string): Distributor | null => (isSlug(slug) ? listDistributors().find(d => d.slug === slug) || null : null);

export function createDistributor(input: { name?: unknown; country?: unknown; city?: unknown; region?: unknown; brainId?: unknown }, by: Person): Distributor {
  const name = cleanText(input.name, 120);
  if (name.length < 2) throw new ScorecardError('Write the distributor name.');
  const list = listDistributors();
  if (list.some(d => d.name.toLowerCase() === name.toLowerCase())) throw new ScorecardError('That distributor already exists. Open it and assign it instead.', 409);
  let slug = slugify(name) || `dist-${Date.now().toString(36)}`; const base = slug; let i = 2;
  while (list.some(d => d.slug === slug)) slug = `${base}-${i++}`;
  const d: Distributor = {
    slug, name, short: name.split(/\s+/).slice(0, 3).join(' '), country: cleanText(input.country, 60), city: cleanText(input.city, 80),
    region: cleanText(input.region, 60), regionConfirmed: false, owner: by, responsible: by, formula: SMJ.id,
    brainId: cleanText(input.brainId, 120) || null, volume: {}, paymentTerms: null, source: 'created', createdAt: new Date().toISOString(), createdBy: by, active: true,
  };
  saveDistributors([...list, d]);
  log(slug, { by: by.name, byId: by.id, action: 'create', to: name });
  return d;
}

export interface DistributorPatch { name?: unknown; country?: unknown; city?: unknown; region?: unknown; zones?: unknown; paymentTerms?: unknown; volume?: { year?: unknown; qty?: unknown }; owner?: Person | null; responsible?: Person | null; active?: unknown; brainId?: unknown }
/** Zonas: lista o texto separado por comas; sin repetir, hasta 20. */
export function cleanZones(v: unknown): string[] {
  const list = Array.isArray(v) ? v : String(v ?? '').split(/[,;\n]/);
  const out: string[] = [];
  for (const z of list) { const t = cleanText(z, 60); if (t.length >= 2 && !out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t); }
  return out.slice(0, 20);
}
export function updateDistributor(slug: string, patch: DistributorPatch, by: Person): Distributor {
  const list = listDistributors();
  const i = list.findIndex(d => d.slug === slug);
  if (i < 0) throw new ScorecardError('Distributor not found.', 404);
  const d = { ...list[i] };
  const before = { ...d };
  if (patch.name !== undefined) { const n = cleanText(patch.name, 120); if (n.length >= 2) d.name = n; }
  if (patch.country !== undefined) d.country = cleanText(patch.country, 60);
  if (patch.city !== undefined) d.city = cleanText(patch.city, 80);
  if (patch.region !== undefined) { d.region = cleanText(patch.region, 60); d.regionConfirmed = listRegions().some(r => r.name === d.region && r.confirmed); }
  if (patch.zones !== undefined) d.zones = cleanZones(patch.zones);
  if (patch.paymentTerms !== undefined) d.paymentTerms = cleanNumber(patch.paymentTerms, 0, 365);
  if (patch.volume) {
    const y = String(patch.volume.year || '');
    if (!/^20\d\d$/.test(y)) throw new ScorecardError('Volume year is not valid.');
    const q = cleanNumber(patch.volume.qty, 0, 1e9);
    d.volume = { ...d.volume }; if (q === null) delete d.volume[y]; else d.volume[y] = q;
  }
  if (patch.owner !== undefined) d.owner = patch.owner;
  if (patch.responsible !== undefined) d.responsible = patch.responsible;
  if (patch.active !== undefined) d.active = patch.active !== false;
  if (patch.brainId !== undefined) d.brainId = cleanText(patch.brainId, 120) || null;
  list[i] = d; saveDistributors(list);
  const assign = patch.owner !== undefined || patch.responsible !== undefined;
  log(slug, { by: by.name, byId: by.id, action: assign ? 'assign' : 'update', from: assign ? { owner: before.owner?.name || null, responsible: before.responsible?.name || null } : undefined, to: assign ? { owner: d.owner?.name || null, responsible: d.responsible?.name || null } : Object.keys(patch).join(', ') });
  return d;
}

// ---------------- regiones ----------------

function seedRegions(): Region[] { return ['OECS', 'North America', 'Other Caribbean'].map(n => ({ id: slugify(n), name: n, confirmed: false })); }
export function listRegions(): Region[] { listDistributors(); return readJson<{ regions: Region[] }>(file('regions.json'))?.regions || seedRegions(); }
export function addRegion(name: unknown, confirmed = true): Region {
  const n = cleanText(name, 60); if (n.length < 2) throw new ScorecardError('Write the region name.');
  const list = listRegions();
  const found = list.find(r => r.name.toLowerCase() === n.toLowerCase());
  if (found) { found.confirmed = found.confirmed || confirmed; saveRegions(list); syncRegions(); return found; }
  let id = slugify(n) || `region-${Date.now().toString(36)}`; const base = id; let i = 2;
  while (list.some(x => x.id === id)) id = `${base}-${i++}`;
  const r: Region = { id, name: n, confirmed };
  saveRegions([...list, r]); syncRegions(); return r;
}

function saveRegions(list: Region[]) { writeJson(file('regions.json'), { regions: list }); }
/** Pone al día el nombre de región y si está confirmada en cada distribuidor (sin anotarlo como cambio de cada uno). */
function syncRegions(renamed?: { from: string; to: string }) {
  const regions = listRegions();
  const list = listDistributors().map(d => {
    const region = renamed && d.region === renamed.from ? renamed.to : d.region;
    return { ...d, region, regionConfirmed: regions.some(r => r.name === region && r.confirmed) };
  });
  saveDistributors(list);
}
/** Gerencia: cambia el nombre de una región o la confirma. Los distribuidores de esa región la siguen. */
export function saveRegion(id: unknown, input: { name?: unknown; confirmed?: unknown }, by: Person): Region {
  const list = listRegions();
  const r = list.find(x => x.id === id); if (!r) throw new ScorecardError('Region not found.', 404);
  const before = r.name;
  if (input.name !== undefined) {
    const n = cleanText(input.name, 60); if (n.length < 2) throw new ScorecardError('Write the region name.');
    if (list.some(x => x !== r && x.name.toLowerCase() === n.toLowerCase())) throw new ScorecardError('There is already a region with that name.', 409);
    r.name = n;
  }
  if (input.confirmed !== undefined) r.confirmed = input.confirmed === true;
  saveRegions(list);
  syncRegions(before !== r.name ? { from: before, to: r.name } : undefined);
  for (const d of listDistributors().filter(x => x.region === r.name)) log(d.slug, { by: by.name, byId: by.id, action: 'update', to: before !== r.name ? `region renamed: ${before} → ${r.name}` : `region ${r.confirmed ? 'confirmed' : 'to confirm'}` });
  return r;
}
/** Gerencia: borra una región que ya no usa ningún distribuidor. */
export function deleteRegion(id: unknown): void {
  const list = listRegions();
  const r = list.find(x => x.id === id); if (!r) throw new ScorecardError('Region not found.', 404);
  if (listDistributors().some(d => d.region === r.name)) throw new ScorecardError('Move its distributors to another region first.', 409);
  saveRegions(list.filter(x => x !== r));
}

// ---------------- valores ----------------

export function getBook(slug: string): Book {
  if (!isSlug(slug)) throw new ScorecardError('Distributor not found.', 404);
  return readJson<Book>(file('books', `${slug}.json`)) || { slug, months: {} };
}
function saveBook(b: Book) { writeJson(file('books', `${b.slug}.json`), b); }
const KNOWN_KPIS = new Set([...SMJ.kpis, ...ORIGINAL.kpis].map(k => k.id));
const month = (b: Book, ym: string): MonthRec => (b.months[ym] = b.months[ym] || { values: {} });
function editable(b: Book, ym: string) {
  if (!isYm(ym)) throw new ScorecardError('Month is not valid.');
  if (b.months[ym]?.closed) throw new ScorecardError('This month is closed. Reopen it to change it.', 409);
}

export interface ValueChange { kpi: string; v: unknown; note?: unknown }
/**
 * Guarda valores de un mes. v vacío borra el valor.
 * status «pending» = lo propone el Cerebro, un agente o el correo: queda aparte (MonthRec.pending) y no cuenta hasta que alguien lo acepta.
 * Un valor que una persona escribe a mano reemplaza la propuesta de ese indicador.
 */
export function setValues(slug: string, ym: string, changes: ValueChange[], by: Person, src: ValueSource = 'manual', status: 'ok' | 'pending' = 'ok'): Book {
  if (!getDistributor(slug)) throw new ScorecardError('Distributor not found.', 404);
  const b = getBook(slug); editable(b, ym);
  const m = month(b, ym); const at = new Date().toISOString(); let n = 0;
  for (const c of changes.slice(0, 60)) {
    if (!KNOWN_KPIS.has(c.kpi)) continue;
    const v = cleanNumber(c.v);
    if (v === null && c.v !== null && c.v !== '' && c.v !== undefined) throw new ScorecardError(`"${String(c.v).slice(0, 20)}" is not a number.`);
    if (status === 'pending') {
      if (v === null) continue;
      const note = cleanText(c.note, 500) || undefined;
      const cur = m.values[c.kpi];
      if (cur && cur.v === v) { if (m.pending?.[c.kpi]) { delete m.pending[c.kpi]; n++; } continue; }
      m.pending = { ...(m.pending || {}), [c.kpi]: { v, src, by: by.name, at, ...(note ? { note } : {}) } }; n++;
      log(slug, { by: by.name, byId: by.id, action: 'propose', ym, kpi: c.kpi, from: cur?.v ?? null, to: v, src, note });
      continue;
    }
    const prev = m.values[c.kpi];
    const note = c.note === undefined ? prev?.note : cleanText(c.note, 500) || undefined;
    if (m.pending?.[c.kpi]) { delete m.pending[c.kpi]; n++; }
    if (v === null && !note) { if (prev) { delete m.values[c.kpi]; log(slug, { by: by.name, byId: by.id, action: 'value', ym, kpi: c.kpi, from: prev.v, to: null, src }); n++; } continue; }
    if (prev && prev.v === v && prev.note === note && !prev.status) continue;
    const cell: Cell = { v, src, by: by.name, at, ...(note ? { note } : {}) };
    m.values[c.kpi] = cell; n++;
    log(slug, { by: by.name, byId: by.id, action: 'value', ym, kpi: c.kpi, from: prev?.v ?? null, to: v, src, note: note && note !== prev?.note ? note : undefined });
  }
  if (m.pending && !Object.keys(m.pending).length) delete m.pending;
  if (n) saveBook(b);
  return b;
}

/** Acepta propuestas (todas o las de esos indicadores): pasan a contar, con quién las propuso y quién las aceptó. */
export function acceptPending(slug: string, ym: string, kpis: string[] | null, by: Person): { book: Book; accepted: number } {
  const b = getBook(slug); editable(b, ym);
  const m = month(b, ym); const at = new Date().toISOString(); let accepted = 0;
  for (const [k, c] of Object.entries(m.pending || {})) {
    if (kpis && !kpis.includes(k)) continue;
    const prev = m.values[k];
    m.values[k] = { v: c.v, src: c.src, by: c.by, at, note: [c.note, `accepted by ${by.name}`].filter(Boolean).join(' · ') };
    delete m.pending![k]; accepted++;
    log(slug, { by: by.name, byId: by.id, action: 'accept', ym, kpi: k, from: prev?.v ?? null, to: c.v, src: c.src, note: `proposed by ${c.by}` });
  }
  if (m.pending && !Object.keys(m.pending).length) delete m.pending;
  if (accepted) saveBook(b);
  return { book: b, accepted };
}
export function rejectPending(slug: string, ym: string, kpis: string[] | null, by: Person): { book: Book; rejected: number } {
  const b = getBook(slug); editable(b, ym);
  const m = month(b, ym); let rejected = 0;
  for (const [k, c] of Object.entries(m.pending || {})) {
    if (kpis && !kpis.includes(k)) continue;
    delete m.pending![k]; rejected++;
    log(slug, { by: by.name, byId: by.id, action: 'reject', ym, kpi: k, to: c.v, src: c.src, note: `proposed by ${c.by}` });
  }
  if (m.pending && !Object.keys(m.pending).length) delete m.pending;
  if (rejected) saveBook(b);
  return { book: b, rejected };
}

export function setCause(slug: string, ym: string, kpi: string, reason: unknown, by: Person): Book {
  const b = getBook(slug); editable(b, ym);
  if (!KNOWN_KPIS.has(kpi)) throw new ScorecardError('Unknown KPI.');
  const r = cleanText(reason, 300); const m = month(b, ym); m.causes = { ...(m.causes || {}) };
  const prev = m.causes[kpi] || null;
  if (r) m.causes[kpi] = r; else delete m.causes[kpi];
  saveBook(b); log(slug, { by: by.name, byId: by.id, action: 'cause', ym, kpi, from: prev, to: r || null });
  return b;
}

export function setBonus(slug: string, ym: string, pts: unknown, reason: unknown, by: Person): Book {
  const b = getBook(slug); editable(b, ym);
  const p = cleanNumber(pts, -MAX_BONUS, MAX_BONUS); const r = cleanText(reason, 300);
  const m = month(b, ym); const prev = m.bonus?.pts ?? null;
  if (p === null || p === 0) m.bonus = null;
  else { if (!r) throw new ScorecardError('A bonus or penalty needs a reason.'); m.bonus = { pts: p, reason: r, by: by.name, at: new Date().toISOString() }; }
  saveBook(b); log(slug, { by: by.name, byId: by.id, action: 'bonus', ym, from: prev, to: m.bonus?.pts ?? null, note: r || undefined });
  return b;
}

export function closeMonth(slug: string, ym: string, by: Person): Book {
  const b = getBook(slug); editable(b, ym);
  const m = month(b, ym);
  if (Object.keys(m.pending || {}).length || Object.values(m.values).some(c => c.status === 'pending')) throw new ScorecardError('Accept or reject the proposed values before closing the month.', 409);
  m.closed = { by: by.name, at: new Date().toISOString(), formula: `${SMJ.id}@${SMJ.version}` };
  saveBook(b); log(slug, { by: by.name, byId: by.id, action: 'close', ym });
  return b;
}
export function reopenMonth(slug: string, ym: string, by: Person): Book {
  const b = getBook(slug);
  if (!b.months[ym]?.closed) return b;
  b.months[ym].closed = null; saveBook(b); log(slug, { by: by.name, byId: by.id, action: 'reopen', ym });
  return b;
}

// ---------------- plan de acción ----------------

export function addPlan(slug: string, ym: string, text: unknown, due: unknown, taskId: string | null, by: Person): Book {
  if (!getDistributor(slug)) throw new ScorecardError('Distributor not found.', 404);
  if (!isYm(ym)) throw new ScorecardError('Month is not valid.');
  const t = cleanText(text, 240); if (t.length < 3) throw new ScorecardError('Write the action.');
  const d = cleanText(due, 10); const dueOk = /^20\d\d-\d\d-\d\d$/.test(d) ? d : null;
  const b = getBook(slug);
  const item: PlanItem = { id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, ym, text: t, due: dueOk, taskId, by: by.name, at: new Date().toISOString() };
  b.plan = [...(b.plan || []), item].slice(-200);
  saveBook(b); log(slug, { by: by.name, byId: by.id, action: 'plan', ym, to: t, note: taskId ? `task ${taskId}` : undefined });
  return b;
}

// ---------------- avisos para el tablero de inicio ----------------

export interface ScorecardAlerts { month: string; toScore: number; toClose: number; toAccept: number; drops: { slug: string; name: string; from: Grade; to: Grade }[] }
/** Lo que espera a esta persona en SUS distribuidores (los que lleva y los de sus países): el mes pasado sin calificar o sin cerrar, valores por aceptar y caídas de letra. */
export function alertsFor(w: Who, now = new Date()): ScorecardAlerts {
  const month = addMonths(ymOf(now), -1);
  const out: ScorecardAlerts = { month, toScore: 0, toClose: 0, toAccept: 0, drops: [] };
  for (const d of listDistributors().filter(x => x.active && (isMine(w, x) || !!w.covers?.(x)))) {
    const b = getBook(d.slug);
    if (!isActive(b, month)) out.toScore++;
    else if (!b.months[month]?.closed) out.toClose++;
    for (const m of [month, ymOf(now)]) out.toAccept += Object.keys(b.months[m]?.pending || {}).length + Object.values(b.months[m]?.values || {}).filter(c => c.status === 'pending').length;
    const last = isActive(b, ymOf(now)) ? ymOf(now) : month;
    const p = prevActive(b, last);
    if (isActive(b, last) && p) {
      const a = scoreMonth(b, last, SMJ, d).grade, z = scoreMonth(b, p, SMJ, d).grade;
      if (a && z && 'ABCDF'.indexOf(a) > 'ABCDF'.indexOf(z)) out.drops.push({ slug: d.slug, name: d.short || d.name, from: z, to: a });
    }
  }
  return out;
}

// ---------------- resumen para el Cerebro (consultas y agentes) ----------------

export interface ScorecardSummary { distributor: string; url: string; month: string | null; score: number | null; grade: Grade | null; delta: number | null; prev: string | null; closed: boolean; pending: number; focus: string[]; groups: { name: string; score: number | null; grade: Grade | null }[] }
/**
 * El scorecard de la ficha de un distribuidor, para la consulta del Cerebro («¿cómo va Morgan Williams?»).
 * Quien ve todo en el scorecard (admin, «ve todo»), quien lo lleva y quien cubre su país ven el último mes con nota;
 * los demás (y un agente sin persona), solo el último mes cerrado, que es lo mismo que ya está en la ficha.
 */
export function summaryForNode(node: { id: string; title: string }, viewer?: { id?: string; role?: string } | null): ScorecardSummary | null {
  const list = listDistributors().filter(d => d.active);
  const d = list.find(x => x.brainId && x.brainId.toLowerCase() === node.id.toLowerCase()) || list.find(x => !x.brainId && coreName(x.name) === coreName(node.title));
  if (!d) return null;
  const full = (() => {
    if (!viewer?.id) return false;
    // Se carga aquí (no arriba) porque scorecardAccess usa este módulo.
    const { whoOfAccountId } = require('./scorecardAccess') as typeof import('./scorecardAccess');
    const w = whoOfAccountId(viewer.id, viewer.role);
    return !!w && w.scRole !== 'none' && (!!w.seeAll || isMine(w, d) || !!w.covers?.(d));
  })();
  const b = getBook(d.slug);
  const months = Object.keys(b.months).filter(m => (full ? isActive(b, m) : !!b.months[m]?.closed)).sort();
  const last = months[months.length - 1] || null;
  const base = { distributor: d.name, url: `/scorecard?d=${d.slug}`, month: last, score: null, grade: null, delta: null, prev: null, closed: false, pending: 0, focus: [], groups: [] };
  if (!last) return base;
  const ms = scoreMonth(b, last, SMJ, d);
  const p = prevActive(b, last);
  const before = p ? scoreMonth(b, p, SMJ, d).score : null;
  return {
    ...base, score: ms.score, grade: ms.grade, prev: p, delta: before != null && ms.score != null ? Math.round((ms.score - before) * 10) / 10 : null,
    closed: ms.closed, pending: full ? ms.pendingCount : 0,
    focus: focusList(ms), groups: ms.groups.map(g => ({ name: g.g.name, score: g.score, grade: g.grade })),
  };
}
const focusList = (ms: ReturnType<typeof scoreMonth>) => ms.kpis.filter(r => !r.cause && r.lost > 0).sort((a, b) => b.lost - a.lost).slice(0, 3).map(r => `${r.k.name}: ${r.missing ? 'no data yet' : `grade ${r.grade}`}`);
