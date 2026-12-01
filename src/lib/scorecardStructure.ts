/**
 * Estructura de la empresa para el scorecard (la escribe gerencia en «Company structure»):
 * el puesto de cada persona, a quién reporta y qué regiones cubre.
 * Con eso «el jefe ve su equipo»: quien tiene gente a cargo (directa o indirecta) o cubre una región
 * ve los distribuidores de esa gente y de esa región (solo ver; editar sigue siendo de quien lo lleva y de gerencia).
 * Se guarda en <scorecard>/structure.json, fuera del vault.
 */
import * as fs from 'fs';
import * as path from 'path';
import { Distributor, Structure, StructurePerson, Who, cleanText } from './scorecard';
import { ScorecardError, listRegions, scorecardDir } from './scorecardStore';

const file = () => path.join(scorecardDir(), 'structure.json');
export function getStructure(): Structure {
  try { const j = JSON.parse(fs.readFileSync(file(), 'utf8')); if (j && typeof j.people === 'object') return { people: j.people || {} }; } catch {}
  return { people: {} };
}
function save(st: Structure) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(st, null, 2)); fs.renameSync(tmp, file());
}
export const POSITIONS = ['CEO', 'VP Export', 'Export Director', 'Regional Manager', 'Country Manager', 'Distribution Manager', 'Key Account Manager', 'Sales Executive', 'Export Coordinator', 'Trade Marketing'];

/** Quiénes reportan a esta persona, directa o indirectamente. */
export function reportsOf(st: Structure, id: string): Set<string> {
  const out = new Set<string>(); const queue = [id];
  while (queue.length) { const boss = queue.shift()!; for (const [pid, p] of Object.entries(st.people)) if (p.reportsTo === boss && !out.has(pid) && pid !== id) { out.add(pid); queue.push(pid); } }
  return out;
}

/** Guarda el puesto, el jefe y las regiones de una persona. No deja reportar a sí mismo ni hacer un círculo. */
export function setPerson(id: string, input: { position?: unknown; reportsTo?: unknown; regions?: unknown }, known: Set<string>): Structure {
  if (!known.has(id)) throw new ScorecardError('That person was not found.', 404);
  const st = getStructure();
  const cur: StructurePerson = st.people[id] || { position: '', reportsTo: null, regions: [] };
  const next: StructurePerson = { ...cur };
  if (input.position !== undefined) next.position = cleanText(input.position, 60);
  if (input.reportsTo !== undefined) {
    const boss = input.reportsTo === null || input.reportsTo === '' ? null : String(input.reportsTo);
    if (boss && !known.has(boss)) throw new ScorecardError('That person was not found.', 404);
    if (boss === id) throw new ScorecardError('A person cannot report to themselves.');
    if (boss && reportsOf(st, id).has(boss)) throw new ScorecardError('That would make a loop: that person already reports to them.');
    next.reportsTo = boss;
  }
  if (input.regions !== undefined) {
    const names = new Set(listRegions().map(r => r.name));
    next.regions = (Array.isArray(input.regions) ? input.regions : []).map(r => String(r)).filter(r => names.has(r)).filter((r, i, a) => a.indexOf(r) === i).slice(0, 20);
  }
  if (!next.position && !next.reportsTo && !next.regions.length) delete st.people[id]; else st.people[id] = next;
  save(st); return st;
}
/** Al renombrar una región, las personas que la cubren la siguen. */
export function renameRegionInStructure(from: string, to: string) {
  const st = getStructure(); let changed = false;
  for (const p of Object.values(st.people)) if (p.regions.includes(from)) { p.regions = p.regions.map(r => (r === from ? to : r)); changed = true; }
  if (changed) save(st);
}

/** Lo que una persona ve como jefe: su gente (directa o indirecta) y las regiones que cubre. Se calcula una vez por pedido. */
export interface Scope { people: Set<string>; regions: Set<string> }
const SCOPES = new WeakMap<Who, Scope>();
export function scopeOf(w: Who): Scope {
  const got = SCOPES.get(w); if (got) return got;
  let sc: Scope = { people: new Set(), regions: new Set() };
  try { const st = getStructure(); sc = { people: reportsOf(st, w.id), regions: new Set(st.people[w.id]?.regions || []) }; } catch {}
  SCOPES.set(w, sc); return sc;
}
export const hasTeam = (w: Who) => { const sc = scopeOf(w); return sc.people.size > 0 || sc.regions.size > 0; };
/** El distribuidor lo lleva alguien de mi gente, o está en una región que cubro. */
export function leads(w: Who, d: Distributor): boolean {
  const sc = scopeOf(w);
  return (!!d.region && sc.regions.has(d.region)) || [d.owner?.id, d.responsible?.id].some(id => !!id && sc.people.has(id));
}
