/**
 * Quién ve y quién edita en el Distributor Scorecard («People & access»). Lo arma un administrador en pantalla, no el código.
 *
 * Cada persona puede tener un rol propio del scorecard y los países que cubre. Si no tiene, vale su rol de la app,
 * igual que antes: Owner, Admin y Gerente = admin; Solo lectura = readonly; los demás = territory sin países.
 *   admin      ve todos los países, edita todo; asigna roles, países, estructura y responsables
 *   all        ve todos los países; edita solo si «edit» está prendido
 *   territory  ve sus países, sus distribuidores y los de su gente (estructura); edita sus países y sus distribuidores
 *   readonly   ve lo mismo que territory, no edita
 *   none       no entra al scorecard
 * Lo cambian los administradores del scorecard y, como red de seguridad, el Owner o Admin de la app.
 * Siempre queda al menos un administrador del scorecard activo.
 * Se guarda en <scorecard>/access.json; cada cambio queda en access-log.jsonl con el antes y el después, y se puede deshacer.
 */
import * as fs from 'fs';
import * as path from 'path';
import { Distributor, ScRole, Who, canEditDistributor, cleanText, isMine } from './scorecard';
import { ScorecardError, listDistributors, scorecardDir } from './scorecardStore';
import { leads } from './scorecardStructure';
import { COUNTRY_NAME, countryIso } from './scorecardGeo';
import { getAccount, listAccounts } from './localAccounts';

export const SC_ROLES: ScRole[] = ['admin', 'all', 'territory', 'readonly', 'none'];
export interface AccessEntry { role: ScRole; edit?: boolean; countries: string[] }
interface AccessFile { people: Record<string, AccessEntry> }
export interface AccessLogEntry {
  id: string; at: string; by: string; byId: string; person: string; personName: string;
  /** null = sigue su rol de la app. */
  before: AccessEntry | null; after: AccessEntry | null;
  undoOf?: string;
}

const file = () => path.join(scorecardDir(), 'access.json');
const logFile = () => path.join(scorecardDir(), 'access-log.jsonl');

export function getAccess(): AccessFile {
  try { const j = JSON.parse(fs.readFileSync(file(), 'utf8')); if (j && typeof j.people === 'object') return { people: j.people || {} }; } catch {}
  return { people: {} };
}
function save(a: AccessFile) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(a, null, 2)); fs.renameSync(tmp, file());
}
export function readAccessLog(limit = 40): AccessLogEntry[] {
  try {
    const lines = fs.readFileSync(logFile(), 'utf8').split('\n').filter(Boolean);
    return lines.slice(-limit).map(l => { try { return JSON.parse(l) as AccessLogEntry; } catch { return null; } }).filter(Boolean).reverse() as AccessLogEntry[];
  } catch { return []; }
}
function appendLog(e: AccessLogEntry) {
  fs.mkdirSync(path.dirname(logFile()), { recursive: true });
  fs.appendFileSync(logFile(), JSON.stringify(e) + '\n');
}

// ---------------- países ----------------

const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Clave para comparar países: el código si se conoce («St. Lucia» y «Saint Lucia» = LC); si no, el nombre limpio. */
export const countryKey = (s: unknown) => countryIso(s) || norm(s);
/** Nombre con que se guarda y se muestra un país. */
export function countryLabel(s: unknown): string { const iso = countryIso(s); return iso ? COUNTRY_NAME[iso] : cleanText(s, 60); }
export function cleanCountries(v: unknown): string[] {
  const out: string[] = []; const seen = new Set<string>();
  for (const raw of Array.isArray(v) ? v : []) {
    const label = countryLabel(raw); const k = countryKey(label);
    if (label.length < 2 || !k || seen.has(k)) continue;
    seen.add(k); out.push(label);
  }
  return out.slice(0, 40);
}

// ---------------- rol efectivo ----------------

/** Lo de antes, según el rol de la app (también para sesiones que no son cuentas locales). */
export function fallbackRole(appRole: string): ScRole {
  if (/owner|admin|gerente|manager/i.test(appRole)) return 'admin';
  if (/lectura|read/i.test(appRole)) return 'readonly';
  return 'territory';
}
export function effectiveAccess(id: string, appRole: string, a = getAccess()): AccessEntry & { explicit: boolean } {
  const e = a.people[id];
  if (e && SC_ROLES.includes(e.role)) return { role: e.role, edit: e.role === 'all' ? !!e.edit : undefined, countries: e.countries || [], explicit: true };
  return { role: fallbackRole(appRole), countries: [], explicit: false };
}

/** Arma a quién usa el scorecard a partir de su cuenta: su rol del scorecard (o el de la app) y sus países. */
export function whoFrom(p: { id: string; name: string; role: string; teams?: string[] }, a = getAccess()): Who {
  const eff = effectiveAccess(p.id, p.role, a);
  const admin = eff.role === 'admin';
  const seeAll = admin || eff.role === 'all';
  const editAll = admin || (eff.role === 'all' && !!eff.edit);
  const canWrite = admin || eff.role === 'territory' || editAll;
  const keys = new Set(eff.countries.map(countryKey));
  return {
    id: p.id, name: p.name, role: p.role, teams: p.teams || [],
    top: /owner|admin/i.test(p.role), manager: admin, canWrite,
    scRole: eff.role, explicit: eff.explicit, seeAll, editAll, countries: eff.countries,
    covers: (d: Distributor) => keys.size > 0 && !!d.country && keys.has(countryKey(d.country)),
  };
}
/** Lo mismo desde el id de una cuenta (tablero de inicio, conexiones, consultas del Cerebro). */
export function whoOfAccountId(id: string, role?: string): Who | null {
  let acc: ReturnType<typeof getAccount> = null; try { acc = getAccount(id); } catch {}
  if (acc && !acc.isActive) return null;
  // Sin cuenta local (la persona de un agente, una sesión externa): vale lo que diga su rol; sin rol, ve lo que lleva.
  return whoFrom({ id, name: acc?.name || id, role: acc?.role || role || '', teams: acc?.teams || [] });
}

// ---------------- quién ve qué ----------------

/** Lo cubre por país. */
export const coversIt = (w: Who, d: Distributor) => !!w.covers?.(d);
/** Ve un distribuidor: admin y «ve todo», quien lo lleva, su jefe (estructura) y quien cubre su país. «none» no ve nada. */
export const canSee = (w: Who, d: Distributor) => w.scRole !== 'none' && ((w.seeAll ?? w.manager) || isMine(w, d) || leads(w, d) || coversIt(w, d));
/** «My team»: los míos y los de mi gente y mis regiones (la estructura de la empresa). */
export const inMyTeam = (w: Who, d: Distributor) => w.scRole !== 'none' && (isMine(w, d) || leads(w, d));
/** Puede abrir «People & access»: administradores del scorecard y, como red de seguridad, Owner o Admin de la app. */
export const canManageAccess = (w: Who) => !!w.manager || !!w.top;

// ---------------- cambiar ----------------

const same = (a: AccessEntry | null, b: AccessEntry | null) => JSON.stringify(a) === JSON.stringify(b);
function cleanEntry(input: { role?: unknown; edit?: unknown; countries?: unknown }): AccessEntry | null {
  if (input.role === null || input.role === '' || input.role === 'default') return null;
  const role = String(input.role) as ScRole;
  if (!SC_ROLES.includes(role)) throw new ScorecardError('That scorecard role does not exist.');
  const e: AccessEntry = { role, countries: role === 'territory' || role === 'readonly' ? cleanCountries(input.countries) : [] };
  if (role === 'all') e.edit = input.edit === true;
  return e;
}
/** Cuántos administradores del scorecard quedan entre las cuentas activas. */
function adminsLeft(a: AccessFile): number {
  let n = 0;
  for (const acc of listAccounts()) if (acc.isActive && effectiveAccess(acc.id, acc.role, a).role === 'admin') n++;
  return n;
}
function apply(id: string, next: AccessEntry | null, by: { id: string; name: string }, undoOf?: string): AccessLogEntry {
  const acc = (() => { try { return getAccount(id); } catch { return null; } })();
  if (!acc || !acc.isActive) throw new ScorecardError('That person was not found.', 404);
  const a = getAccess();
  const before = a.people[id] ? { ...a.people[id] } : null;
  if (next) a.people[id] = next; else delete a.people[id];
  if (adminsLeft(a) === 0) throw new ScorecardError('At least one scorecard administrator must remain. Make someone else Admin first.');
  save(a);
  const e: AccessLogEntry = {
    id: `x${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: new Date().toISOString(),
    by: by.name, byId: by.id, person: id, personName: acc.name, before, after: next, ...(undoOf ? { undoOf } : {}),
  };
  appendLog(e);
  return e;
}
/** Pone (o quita, con role null) el rol del scorecard y los países de una persona. */
export function setAccess(id: string, input: { role?: unknown; edit?: unknown; countries?: unknown }, by: { id: string; name: string }): AccessLogEntry | null {
  const next = cleanEntry(input);
  const cur = getAccess().people[id] || null;
  if (same(cur, next)) return null;
  return apply(id, next, by);
}
/** El último cambio de esa persona se puede deshacer si nadie la cambió después. */
export function undoable(log: AccessLogEntry[], a = getAccess()): Set<string> {
  const out = new Set<string>(); const seen = new Set<string>();
  for (const e of log) { // del más nuevo al más viejo
    if (seen.has(e.person)) continue; seen.add(e.person);
    if (same(a.people[e.person] || null, e.after)) out.add(e.id);
  }
  return out;
}
export function undoAccess(logId: string, by: { id: string; name: string }): AccessLogEntry {
  const log = readAccessLog(500);
  const e = log.find(x => x.id === logId);
  if (!e) throw new ScorecardError('That change was not found.', 404);
  if (!undoable(log).has(e.id)) throw new ScorecardError('That person was changed again after this. Undo the newer change first.', 409);
  return apply(e.person, e.before, by, e.id);
}

// ---------------- para la pantalla ----------------

export interface AccessRow { id: string; name: string; appRole: string; explicit: boolean; role: ScRole; edit: boolean; countries: string[]; sees: number; edits: number }
export function accessRows(): AccessRow[] {
  const a = getAccess();
  const all = listDistributors().filter(d => d.active);
  return listAccounts().filter(x => x.isActive).map(x => {
    const w = whoFrom({ id: x.id, name: x.name, role: x.role, teams: x.teams || [] }, a);
    return {
      id: x.id, name: x.name, appRole: x.role, explicit: !!w.explicit, role: w.scRole!, edit: !!w.editAll && w.scRole === 'all', countries: w.countries || [],
      sees: all.filter(d => canSee(w, d)).length, edits: all.filter(d => canEditDistributor(w, d)).length,
    };
  }).sort((p, q) => p.name.localeCompare(q.name));
}
/** Países para elegir: primero los que tienen distribuidores (con cuántos), luego los demás que se conocen. */
export function countryOptions(): { name: string; count: number }[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const d of listDistributors().filter(x => x.active && x.country)) {
    const name = countryLabel(d.country), k = countryKey(name);
    const c = counts.get(k) || { name, count: 0 }; c.count++; counts.set(k, c);
  }
  for (const e of Object.values(getAccess().people)) for (const c of e.countries || []) { const k = countryKey(c); if (!counts.has(k)) counts.set(k, { name: c, count: 0 }); }
  const withDist = [...counts.values()].sort((p, q) => q.count - p.count || p.name.localeCompare(q.name));
  const rest = Object.values(COUNTRY_NAME).filter(n => !counts.has(countryKey(n))).sort().map(name => ({ name, count: 0 }));
  return [...withDist, ...rest];
}
