/**
 * El scorecard vive junto con el Cerebro (cerebro principal):
 * - Lee de la ficha del distribuidor quién es (marcas, clientes y canales, contactos, plazo de pago, último correo, notas, tareas).
 * - Al cerrar un mes escribe SOLO el resumen en la ficha (nota, letra, tendencia, foco y una línea por mes), con diario y deshacer.
 * - El plan de acción sale como tareas colgadas de la ficha (las mismas que ve la pantalla Tasks).
 * Respeta «quién ve cada ficha» (privacy.ts): si la persona no puede verla completa, solo ve que existe.
 */
import * as path from 'path';
import { completeBrainTask, createBrainTask, getPrimaryVaultPath, getUnifiedBrainTasks, loadBrainGraph, type BrainNode } from './smjBrainService';
import { updateNoteFile } from './vaultFiles';
import { ensureDailySnapshot } from './vaultBackup';
import { withChange } from './journal';
import { accessTo, defaultLevelFor } from './privacy';
import { getAccount, isLocalId } from './localAccounts';
import { brainIdForAccount } from './brains';
import { Book, Distributor, Person, SMJ, Who, focus, scoreMonth, trend } from './scorecard';

const PRIMARY = 'hb';
const CLIENT_TYPES = new Set(['customer', 'client', 'client_group', 'channel', 'operator', 'listing']);

// ---------------- encontrar la ficha ----------------

const LEGAL = /\b(inc|ltd|limited|llc|llp|sa|s a|co|corp|corporation|bv|plc|the|international|trading|distributors?|enterprises|agencies|wholesale|imports?|company)\b/g;
/** Nombre en forma comparable: sin «Distributor:», sin paréntesis, sin acentos, sin sufijos legales. */
export function core(name: unknown): string {
  return String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/^distributor\s*[:\-]\s*/, '').replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(LEGAL, ' ').replace(/\s+/g, ' ').trim();
}
const names = (n: BrainNode): string[] => {
  const fm = n.frontmatter || {};
  const al = Array.isArray(fm.aliases) ? fm.aliases : typeof fm.aliases === 'string' ? [fm.aliases] : [];
  return [n.title, fm.company_name, fm.legal_name, fm.preferred_name, ...al, n.id.replace(/^dist-/, '').replace(/-/g, ' ')].filter(Boolean).map(core).filter(x => x.length >= 3);
};
const graph = () => { const g = loadBrainGraph(); return { nodes: g.allNodes || g.nodes, links: g.links }; };
export const brainDistributors = (): BrainNode[] => graph().nodes.filter(n => n.type === 'distributor');

/** La ficha de un distribuidor del scorecard: por su enlace guardado o, si no tiene, por nombre (solo si hay una sola que calza). */
export function findNode(d: Pick<Distributor, 'brainId' | 'name' | 'short'>, nodes = graph().nodes): BrainNode | null {
  if (d.brainId) { const k = d.brainId.toLowerCase(); const n = nodes.find(x => x.id.toLowerCase() === k); if (n) return n; }
  const want = new Set([core(d.name), core(d.short)].filter(x => x.length >= 3));
  const hits = nodes.filter(n => n.type === 'distributor' && names(n).some(x => want.has(x)));
  return hits.length === 1 ? hits[0] : null;
}

// ---------------- perfil ----------------

export interface BrainProfile {
  id: string; title: string; locked: boolean; openUrl: string;
  country: string; city: string; address: string; market: string;
  paymentTerms: string; paymentDays: number | null; orderFrequency: string; incoterm: string;
  brands: string[]; clients: { id: string; name: string; type: string }[]; people: { id: string; name: string }[]; projects: string[];
  contacts: { name: string; email?: string; phone?: string }[];
  lastEmail: { subject: string; date: string; from: string } | null; nextFollowup: { date: string; action: string } | null;
  notes: string; recent: { date: string; summary: string }[]; photos: string[];
  tasks: { id: string; title: string; dueDate: string | null; done: boolean }[];
}
const clean = (t: unknown) => String(t || '').replace(/^(Brand|Market|Person|Customer|Project|Channel|Department|Client)\s*[:\-]\s*/i, '').replace(/\[\[|\]\]/g, '').replace(/^(Brand|Market|Person|Customer|Project|Channel) - /i, '').trim();
const s = (v: unknown, max = 300) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
export const daysFrom = (terms: unknown): number | null => { const m = String(terms || '').match(/(\d{1,3})\s*(d[ií]as|days|d\b)/i); return m ? Number(m[1]) : null; };
const COUNTRY_EN: Record<string, string> = { 'canada': 'Canada', 'panama': 'Panama', 'belice': 'Belize', 'belize': 'Belize', 'estados unidos': 'USA', 'usa': 'USA', 'united states': 'USA', 'trinidad y tobago': 'Trinidad and Tobago', 'jamaica': 'Jamaica', 'mexico': 'Mexico' };
export const countryEn = (c: unknown) => { const k = String(c || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); return COUNTRY_EN[k] || String(c || '').trim(); };

export function viewerOf(w: Who) {
  const acc = isLocalId(w.id) ? getAccount(w.id) : null;
  return { brainId: acc ? brainIdForAccount(acc) : w.id, accountId: w.id, role: w.role, teams: w.teams };
}

export function profileOf(n: BrainNode, w: Who): BrainProfile {
  const { nodes, links } = graph();
  const byId = new Map(nodes.map(x => [x.id, x]));
  const fm = n.frontmatter || {};
  const locked = accessTo(fm, PRIMARY, defaultLevelFor(PRIMARY), viewerOf(w)) !== 'full';
  const base: BrainProfile = {
    id: n.id, title: n.title, locked, openUrl: `/cerebro?node=${encodeURIComponent(n.id)}`,
    country: '', city: '', address: '', market: '', paymentTerms: '', paymentDays: null, orderFrequency: '', incoterm: '',
    brands: [], clients: [], people: [], projects: [], contacts: [], lastEmail: null, nextFollowup: null, notes: '', recent: [], photos: [], tasks: [],
  };
  if (locked) return { ...base, title: 'Private in the Brain' };
  const rel = links.filter(l => l.source === n.id || l.target === n.id).map(l => ({ l, o: byId.get(l.source === n.id ? l.target : l.source) })).filter(x => x.o) as { l: { relationType: string }; o: BrainNode }[];
  const uniq = <T,>(xs: T[], key: (x: T) => string) => { const seen = new Set<string>(); return xs.filter(x => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; }); };
  const seeable = (o: BrainNode) => accessTo(o.frontmatter, PRIMARY, defaultLevelFor(PRIMARY), viewerOf(w)) === 'full';
  const dc = fm.direct_contacts && typeof fm.direct_contacts === 'object' ? fm.direct_contacts : {};
  const key = (Array.isArray(fm.key_contacts) ? fm.key_contacts : fm.key_contacts ? [fm.key_contacts] : []).map((x: unknown) => clean(typeof x === 'object' && x ? (x as any).name : x)).filter(Boolean);
  const recent = (Array.isArray(fm.recent_actions) ? fm.recent_actions : []).filter((x: any) => x && typeof x === 'object')
    .map((x: any) => ({ date: s(x.date, 10), summary: s(x.summary, 220) })).filter((x: { summary: string }) => x.summary).sort((a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date)).slice(0, 3);
  let tasks: BrainProfile['tasks'] = [];
  try { tasks = getUnifiedBrainTasks().tasks.filter(t => t.sourceNodeId === n.id || String(t.id).startsWith(`pt-${n.id}`)).map(t => ({ id: t.id, title: t.title, dueDate: t.dueDate || null, done: !!t.isCompleted })).slice(0, 12); } catch {}
  return {
    ...base,
    country: countryEn(fm.based_in_country || n.country), city: s(fm.based_in_city, 80), address: s(fm.headquarters_address, 200), market: clean(fm.market),
    paymentTerms: s(fm.payment_terms, 120), paymentDays: daysFrom(fm.payment_terms), orderFrequency: s(fm.order_frequency, 60), incoterm: s(fm.incoterm, 120),
    brands: uniq([
      ...rel.filter(x => x.o.type === 'brand' && /carries|distributed|brand/i.test(x.l.relationType)).map(x => clean(x.o.title)),
      ...[fm.carries_brand, fm.brands_carried].flatMap(v => (Array.isArray(v) ? v : v ? [v] : [])).map(x => clean(x)).filter(Boolean),
    ], x => x.toLowerCase()),
    clients: uniq(rel.filter(x => CLIENT_TYPES.has(String(x.o.type)) && seeable(x.o)).map(x => ({ id: x.o.id, name: clean(x.o.title), type: String(x.o.type) })), x => x.id).slice(0, 30),
    people: uniq(rel.filter(x => x.o.type === 'person' && x.l.relationType !== 'references' && seeable(x.o)).map(x => ({ id: x.o.id, name: clean(x.o.title) })), x => x.id).slice(0, 12),
    projects: uniq(rel.filter(x => x.o.type === 'project' && x.l.relationType !== 'references').map(x => clean(x.o.title)), x => x),
    contacts: key.map((name: string, i: number) => ({ name, ...(i === 0 && s(dc.email) ? { email: s(dc.email, 120) } : {}), ...(i === 0 && s(dc.phone) ? { phone: s(dc.phone, 40) } : {}) })),
    lastEmail: fm.last_email_subject ? { subject: s(fm.last_email_subject, 200), date: s(fm.last_email_date, 10), from: s(fm.last_email_sender, 120) } : null,
    nextFollowup: fm.next_followup_date ? { date: s(fm.next_followup_date, 10), action: s(fm.next_followup_action, 200) } : null,
    notes: s(fm.executive_observations, 600), recent,
    photos: (Array.isArray(fm.gallery_photos) ? fm.gallery_photos : []).map((x: unknown) => s(x, 300)).filter((x: string) => /^\/[\w\-./]+$/.test(x) || /^_?blob\//.test(x)).slice(0, 6),
    tasks,
  };
}

/** Fichas de distribuidores que todavía no están en el scorecard (para crearlos con un toque). */
export function unlinkedBrainDistributors(list: Distributor[], w: Who): { id: string; name: string; country: string; city: string; paymentDays: number | null }[] {
  const nodes = graph().nodes;
  const linked = new Set(list.map(d => findNode(d, nodes)?.id).filter(Boolean) as string[]);
  return brainDistributors().filter(n => !linked.has(n.id) && accessTo(n.frontmatter, PRIMARY, defaultLevelFor(PRIMARY), viewerOf(w)) === 'full')
    .map(n => ({ id: n.id, name: s(n.frontmatter?.company_name, 120) || clean(n.title).replace(/^Distributor\s*[:\-]\s*/i, '').replace(/\s*\([^)]*\)\s*$/, ''), country: countryEn(n.frontmatter?.based_in_country || n.country), city: s(n.frontmatter?.based_in_city, 80), paymentDays: daysFrom(n.frontmatter?.payment_terms) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------- escribir en la ficha ----------------

const nodeFile = (n: BrainNode): string | null => {
  const vault = path.resolve(getPrimaryVaultPath()); const abs = path.resolve(n.filePath);
  return abs.startsWith(vault + path.sep) ? abs : null;
};

/** Al cerrar un mes: la nota pasa a la ficha (solo el resumen). Devuelve el cambio del diario o por qué no se escribió. */
export async function gradeToFiche(d: Distributor, book: Book, ym: string, by: Person): Promise<{ ok: boolean; changeId?: string; why?: string }> {
  const n = findNode(d); if (!n) return { ok: false, why: 'not-linked' };
  const abs = nodeFile(n); if (!abs) return { ok: false, why: 'outside-vault' };
  const ms = scoreMonth(book, ym, SMJ, d); if (ms.score === null) return { ok: false, why: 'no-grade' };
  const tr = trend(book, ym, SMJ, d);
  const fo = focus(ms).map(f => `${f.k.name}: ${f.reason === 'missing' ? 'no data yet' : `grade ${f.grade}`}`);
  const line = `${ym}: ${ms.score} ${ms.grade}${tr.delta != null ? ` (${tr.delta >= 0 ? '+' : ''}${tr.delta} vs ${tr.prev})` : ''}`;
  const vault = getPrimaryVaultPath();
  try { ensureDailySnapshot(vault); } catch {}
  const { result, entry } = await withChange(vault, { actor: by.id, via: 'scorecard', route: '/api/scorecard', action: 'cerrar_mes', note: `Scorecard ${d.name} ${ym}: ${ms.score} ${ms.grade}` }, () => updateNoteFile(abs, fm => {
    const hist = (Array.isArray(fm.scorecard_history) ? fm.scorecard_history : []).filter((x: unknown) => typeof x === 'string' && !x.startsWith(`${ym}:`));
    fm.scorecard_grade = ms.grade; fm.scorecard_score = ms.score; fm.scorecard_month = ym;
    fm.scorecard_trend = tr.delta; fm.scorecard_focus = fo;
    fm.scorecard_history = [line, ...hist].sort().reverse().slice(0, 24);
    fm.scorecard_closed_by = by.name;
    fm.updated_at = new Date().toISOString();
  }));
  if (!result.ok) return { ok: false, why: result.error };
  return { ok: true, ...(entry ? { changeId: entry.id } : {}) };
}

/** Un punto del plan de acción como tarea colgada de la ficha (o suelta si el distribuidor aún no tiene ficha). */
export async function planTask(d: Distributor, text: string, due: string | null, by: Person): Promise<{ ok: boolean; taskId?: string; why?: string }> {
  const n = findNode(d);
  const vault = getPrimaryVaultPath();
  try { ensureDailySnapshot(vault); } catch {}
  const { result } = await withChange(vault, { actor: by.id, via: 'scorecard', route: '/api/scorecard', action: 'plan_de_accion', note: `${d.short || d.name}: ${text}` }, () => createBrainTask({
    title: `${d.short || d.name}: ${text}`, dueDate: due || undefined, priority: 'Medium', targetNodeId: n?.id, description: `Action plan from the Distributor Scorecard. Added by ${by.name}.`, assignedBy: by.name,
  }));
  return result.ok ? { ok: true, taskId: result.taskId || result.task?.id } : { ok: false, why: result.message };
}
export async function planTaskDone(taskId: string, by: Person): Promise<{ ok: boolean; why?: string }> {
  const vault = getPrimaryVaultPath();
  const { result } = await withChange(vault, { actor: by.id, via: 'scorecard', route: '/api/scorecard', action: 'completar_tarea', note: taskId }, () => completeBrainTask(taskId, by.name));
  return result.ok ? { ok: true } : { ok: false, why: result.message };
}
export function taskStates(ids: string[]): Record<string, boolean> {
  if (!ids.length) return {};
  try { const all = getUnifiedBrainTasks().tasks; const out: Record<string, boolean> = {}; for (const id of ids) { const t = all.find(x => x.id === id); if (t) out[id] = !!t.isCompleted; } return out; } catch { return {}; }
}
