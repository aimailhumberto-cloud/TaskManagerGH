/**
 * El scorecard vive junto con el Cerebro (cerebro principal):
 * - Lee de la ficha del distribuidor quién es (marcas, clientes y canales, contactos, plazo de pago, último correo, notas, tareas).
 * - Al cerrar un mes escribe SOLO el resumen en la ficha (nota, letra, tendencia, foco y una línea por mes), con diario y deshacer.
 * - El plan de acción sale como tareas colgadas de la ficha (las mismas que ve la pantalla Tasks).
 * Respeta «quién ve cada ficha» (privacy.ts): si la persona no puede verla completa, solo ve que existe.
 */
import * as path from 'path';
import { completeBrainTask, createBrainTask, getPrimaryVaultPath, getUnifiedBrainTasks, loadBrainGraph, type BrainNode } from './smjBrainService';
import { pushRecentAction, updateNoteFile } from './vaultFiles';
import { ensureDailySnapshot } from './vaultBackup';
import { withChange } from './journal';
import { accessTo, defaultLevelFor } from './privacy';
import { getAccount, isLocalId } from './localAccounts';
import { brainIdForAccount } from './brains';
import { Book, Distributor, Person, SMJ, Who, coreName, focus, scoreMonth, trend } from './scorecard';
import { COUNTRY_NAME, countryIso, locate, type Spot } from './scorecardGeo';
import { eventosDe, type Evento } from './cerebro/eventos/evento';

const PRIMARY = 'hb';
const CLIENT_TYPES = new Set(['customer', 'client', 'client_group', 'channel', 'operator', 'listing']);

// ---------------- encontrar la ficha ----------------

/** Nombre en forma comparable (ver coreName en scorecard.ts). */
export const core = coreName;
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

export interface BrainClient { id: string; name: string; type: string; channel: boolean; place: string; country: string }
export interface BrainProfile {
  id: string; title: string; locked: boolean; openUrl: string;
  country: string; city: string; address: string; market: string;
  paymentTerms: string; paymentDays: number | null; orderFrequency: string; incoterm: string;
  brands: string[]; brandLinks: { name: string; id: string | null }[]; clients: BrainClient[]; people: { id: string; name: string }[]; projects: string[];
  contacts: { name: string; email?: string; phone?: string }[];
  lastEmail: { subject: string; date: string; from: string } | null; nextFollowup: { date: string; action: string } | null;
  notes: string; recent: { date: string; summary: string }[];
  tasks: { id: string; title: string; dueDate: string | null; done: boolean }[];
}
const clean = (t: unknown) => String(t || '').replace(/^(Brand|Market|Person|Customer|Project|Channel|Department|Client)\s*[:\-]\s*/i, '').replace(/\[\[|\]\]/g, '').replace(/^(Brand|Market|Person|Customer|Project|Channel) - /i, '').trim();
const s = (v: unknown, max = 300) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
export const daysFrom = (terms: unknown): number | null => { const m = String(terms || '').match(/(\d{1,3})\s*(d[ií]as|days|d\b)/i); return m ? Number(m[1]) : null; };
const COUNTRY_EN: Record<string, string> = { 'canada': 'Canada', 'panama': 'Panama', 'belice': 'Belize', 'belize': 'Belize', 'estados unidos': 'USA', 'usa': 'USA', 'united states': 'USA', 'trinidad y tobago': 'Trinidad and Tobago', 'jamaica': 'Jamaica', 'mexico': 'Mexico' };
export const countryEn = (c: unknown) => { const k = String(c || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); return COUNTRY_EN[k] || String(c || '').trim(); };
const first = (v: unknown): string => (Array.isArray(v) ? s(v[0], 160) : s(v, 160));
/** Un cliente o canal ya no activo no cuenta (is_active: false, o un estado de cerrado). */
const inactive = (fm: Record<string, any>) => fm.is_active === false || /^(inactive|inactivo|closed|cerrado|former|lost|perdido)$/i.test(String(fm.status || ''));

export function viewerOf(w: Who) {
  const acc = isLocalId(w.id) ? getAccount(w.id) : null;
  return { brainId: acc ? brainIdForAccount(acc) : w.id, accountId: w.id, role: w.role, teams: w.teams };
}

type Rel = { l: { relationType: string }; o: BrainNode };
function relsOf(n: BrainNode, w: Who) {
  const { nodes, links } = graph();
  const byId = new Map(nodes.map(x => [x.id, x]));
  const rel = links.filter(l => l.source === n.id || l.target === n.id).map(l => ({ l, o: byId.get(l.source === n.id ? l.target : l.source) })).filter(x => x.o) as Rel[];
  const seeable = (o: BrainNode) => accessTo(o.frontmatter, PRIMARY, defaultLevelFor(PRIMARY), viewerOf(w)) === 'full';
  return { rel, seeable };
}
const uniq = <T,>(xs: T[], key: (x: T) => string) => { const seen = new Set<string>(); return xs.filter(x => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; }); };

/**
 * Lo que el scorecard muestra de la ficha. La pantalla enseña lo corto (ciudad y país, plazo, marcas, cuántos clientes, contacto principal,
 * próximo seguimiento, lo último y tareas abiertas) y pliega el resto.
 */
export function profileOf(n: BrainNode, w: Who): BrainProfile {
  const fm = n.frontmatter || {};
  const locked = accessTo(fm, PRIMARY, defaultLevelFor(PRIMARY), viewerOf(w)) !== 'full';
  const base: BrainProfile = {
    id: n.id, title: n.title, locked, openUrl: `/cerebro?node=${encodeURIComponent(n.id)}`,
    country: '', city: '', address: '', market: '', paymentTerms: '', paymentDays: null, orderFrequency: '', incoterm: '',
    brands: [], brandLinks: [], clients: [], people: [], projects: [], contacts: [], lastEmail: null, nextFollowup: null, notes: '', recent: [], tasks: [],
  };
  if (locked) return { ...base, title: 'Private in the Brain' };
  const { rel, seeable } = relsOf(n, w);
  const dc = fm.direct_contacts && typeof fm.direct_contacts === 'object' ? fm.direct_contacts : {};
  const key = (Array.isArray(fm.key_contacts) ? fm.key_contacts : fm.key_contacts ? [fm.key_contacts] : []).map((x: unknown) => clean(typeof x === 'object' && x ? (x as any).name : x)).filter(Boolean);
  const recent = (Array.isArray(fm.recent_actions) ? fm.recent_actions : []).filter((x: any) => x && typeof x === 'object')
    .map((x: any) => ({ date: s(x.date, 10), summary: s(x.summary, 220) })).filter((x: { summary: string }) => x.summary).sort((a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date)).slice(0, 2);
  let tasks: BrainProfile['tasks'] = [];
  try { tasks = getUnifiedBrainTasks().tasks.filter(t => t.sourceNodeId === n.id || String(t.id).startsWith(`pt-${n.id}`)).map(t => ({ id: t.id, title: t.title, dueDate: t.dueDate || null, done: !!t.isCompleted })).slice(0, 20); } catch {}
  const clients: BrainClient[] = uniq(rel.filter(x => CLIENT_TYPES.has(String(x.o.type)) && seeable(x.o) && !inactive(x.o.frontmatter || {})).map(x => {
    const ofm = x.o.frontmatter || {};
    return {
      id: x.o.id, name: clean(x.o.title), type: String(x.o.type), channel: x.o.type === 'channel',
      place: [first(ofm.based_in_city), first(ofm.city), s(ofm.headquarters_address, 160), clean(first(ofm.market))].filter(Boolean).join(' / '),
      country: first(ofm.based_in_country) || first(ofm.country) || clean(first(ofm.market)),
    };
  }), x => x.id).slice(0, 60);
  // Marcas: solo fichas de tipo marca (o nombres sueltos en la ficha); nunca empaques ni presentaciones («24x250ml»).
  const brandNodes = graph().nodes.filter(x => x.type === 'brand');
  const PACK = /\d+\s*(ml|l|lt|oz|cl|g|kg)\b|\d+\s*x\s*\d+|\b(pack|case|caja|botella|bottle|can|lata|pet|sku)\b/i;
  const brandLinks = uniq([
    ...rel.filter(x => x.o.type === 'brand' && /carries|distributed|brand/i.test(x.l.relationType)).map(x => ({ name: clean(x.o.title), id: x.o.id as string | null })),
    ...[fm.carries_brand, fm.brands_carried].flatMap(v => (Array.isArray(v) ? v : v ? [v] : [])).map(x => clean(x)).filter(Boolean)
      .map(name => ({ name, id: brandNodes.find(b => clean(b.title).toLowerCase() === name.toLowerCase())?.id || null })),
  ].filter(b => b.name && !PACK.test(b.name)), x => x.name.toLowerCase());
  return {
    ...base,
    country: countryEn(fm.based_in_country || n.country), city: s(fm.based_in_city, 80), address: s(fm.headquarters_address, 200), market: clean(fm.market),
    paymentTerms: s(fm.payment_terms, 120), paymentDays: daysFrom(fm.payment_terms), orderFrequency: s(fm.order_frequency, 60), incoterm: s(fm.incoterm, 120),
    brands: brandLinks.map(b => b.name),
    brandLinks,
    clients,
    people: uniq(rel.filter(x => x.o.type === 'person' && x.l.relationType !== 'references' && seeable(x.o)).map(x => ({ id: x.o.id, name: clean(x.o.title) })), x => x.id).slice(0, 12),
    projects: uniq(rel.filter(x => x.o.type === 'project' && x.l.relationType !== 'references').map(x => clean(x.o.title)), x => x),
    contacts: key.map((name: string, i: number) => ({ name, ...(i === 0 && s(dc.email) ? { email: s(dc.email, 120) } : {}), ...(i === 0 && s(dc.phone) ? { phone: s(dc.phone, 40) } : {}) })),
    lastEmail: fm.last_email_subject ? { subject: s(fm.last_email_subject, 200), date: s(fm.last_email_date, 10), from: s(fm.last_email_sender, 120) } : null,
    nextFollowup: fm.next_followup_date && fm.next_followup_completed !== true ? { date: s(fm.next_followup_date, 10), action: s(fm.next_followup_action, 200) } : null,
    notes: s(fm.executive_observations, 600), recent,
    tasks,
  };
}

// ---------------- mapa ----------------

export interface MapPoint { id: string; name: string; kind: 'brand' | 'channel' | 'client'; place: string; spot: Spot | null; url: string | null; ring: boolean }
export interface MapData { iso: string | null; country: string; home: (Spot & { label: string }) | null; zones: { name: string; spot: Spot | null }[]; points: MapPoint[] }

/** El mapa liviano: el distribuidor, sus zonas y los clientes y canales enlazados en el Cerebro que tienen un lugar conocido. */
export function mapOf(d: Distributor, p: BrainProfile | null): MapData {
  const iso = countryIso(d.country) || countryIso(p?.country) || countryIso(p?.market);
  const homeSpot = locate(d.city, iso) || locate(p?.city, iso) || locate(p?.address, iso);
  const zones = (d.zones || []).map(name => ({ name, spot: locate(name, iso) }));
  const km = (a: Spot, b: Spot) => { const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r; return Math.hypot(x, y) * 6371; };
  // Alrededor del distribuidor (anillos), salvo lo que está en otra ciudad conocida: eso va en su lugar.
  const inRing = (sp: Spot | null) => !sp || !homeSpot || km(sp, homeSpot) < Math.max(40, sp.r || 0);
  const open = !!p && !p.locked;
  const points: MapPoint[] = [
    ...(open ? p!.brandLinks : []).map(b => ({ id: b.id || `brand:${b.name.toLowerCase()}`, name: b.name, kind: 'brand' as const, place: '', spot: null, url: b.id ? `/cerebro?node=${encodeURIComponent(b.id)}` : null, ring: true })),
    ...(open ? p!.clients : []).map(c => {
      const spot = locate(c.place, countryIso(c.country) || iso);
      return { id: c.id, name: c.name, kind: c.channel ? 'channel' as const : 'client' as const, place: c.place, spot, url: `/cerebro?node=${encodeURIComponent(c.id)}`, ring: inRing(spot) };
    }),
  ];
  return { iso, country: iso ? COUNTRY_NAME[iso] || d.country : d.country, home: homeSpot ? { ...homeSpot, label: d.short || d.name } : null, zones, points };
}

// ---------------- línea de tiempo ----------------

export type TimelineKind = 'grade' | 'plan' | 'email' | 'meeting' | 'visit' | 'task' | 'note' | 'followup';
export interface TimelineItem { date: string; kind: TimelineKind; title: string; detail?: string; by?: string; url?: string; upcoming?: boolean; overdue?: boolean; ym?: string; due?: string }
const kindOf = (t: unknown): TimelineKind => {
  const k = String(t || '').toLowerCase();
  if (/correo|email|mail/.test(k)) return 'email';
  if (/visita|visit|store.?check/.test(k)) return 'visit';
  if (/reuni|meeting|llamada|call|videollamada/.test(k)) return 'meeting';
  if (/tarea|task/.test(k)) return 'task';
  return 'note';
};
const dayOf = (v: unknown) => { const t = s(v, 30); return /^\d{4}-\d\d-\d\d/.test(t) ? t.slice(0, 10) : ''; };
const sameText = (a: string, b: string) => { const k = (x: string) => x.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '').slice(0, 48); return k(a) === k(b); };

/**
 * Lo que pasó con el distribuidor, lo más nuevo primero: notas cerradas, plan de acción, lo último de su ficha, correos y reuniones
 * (motor de eventos), el próximo seguimiento y las tareas por vencer. Si la ficha es privada para quien mira, solo lo del scorecard.
 */
export function timelineOf(d: Distributor, book: Book, n: BrainNode | null, w: Who, now = new Date()): TimelineItem[] {
  const out: TimelineItem[] = [];
  for (const [ym, m] of Object.entries(book.months)) {
    if (!m.closed) continue;
    const ms = scoreMonth(book, ym, SMJ, d);
    out.push({ date: dayOf(m.closed.at) || `${ym}-28`, kind: 'grade', ym, title: `${ms.score ?? '–'}${ms.grade ? ` ${ms.grade}` : ''}`, by: m.closed.by });
  }
  for (const it of book.plan || []) out.push({ date: dayOf(it.at), kind: 'plan', title: it.text, ...(it.due ? { due: it.due } : {}), by: it.by });
  const fm = n?.frontmatter || {};
  const open = !!n && accessTo(fm, PRIMARY, defaultLevelFor(PRIMARY), viewerOf(w)) === 'full';
  if (n && open) {
    const brainUrl = `/cerebro?node=${encodeURIComponent(n.id)}`;
    let evs: Evento[] = [];
    try { evs = eventosDe(getPrimaryVaultPath(), [n.id], { dias: 365, limit: 30, now }).filter(e => !e.sensible); } catch {}
    for (const e of evs) {
      const date = dayOf(e.fecha) || dayOf(e.at); if (!date) continue;
      const who = e.participantes.map(p => clean(p.title)).filter(Boolean).slice(0, 4).join(', ');
      out.push({ date, kind: e.correo ? 'email' : kindOf(e.tipo), title: (e.correo?.asunto ? `${e.correo.asunto}: ` : '') + s(e.resumen, 240), detail: who || undefined, url: brainUrl });
    }
    for (const x of Array.isArray(fm.recent_actions) ? fm.recent_actions : []) {
      if (!x || typeof x !== 'object') continue;
      // «Nueva tarea asignada …»: la tarea misma ya sale en la línea; la nota sería repetida.
      if (/nueva_tarea|tarea_nueva|new_task/i.test(String((x as any).type || '')) || /^nueva tarea asignada/i.test(String((x as any).summary || ''))) continue;
      const date = dayOf((x as any).date), summary = s((x as any).summary, 240); if (!date || !summary) continue;
      if (out.some(o => o.date === date && sameText(o.title.replace(/^[^:]*: /, ''), summary))) continue;
      out.push({ date, kind: kindOf((x as any).type), title: summary.replace(/\s*\[pt-[^\]]+\]/g, ''), url: brainUrl });
    }
    const le = dayOf(fm.last_email_date);
    if (le && fm.last_email_subject && !out.some(o => o.kind === 'email' && o.date === le)) out.push({ date: le, kind: 'email', title: s(fm.last_email_subject, 200), detail: s(fm.last_email_sender, 120) || undefined, url: brainUrl });
    const today = now.toISOString().slice(0, 10);
    const fu = dayOf(fm.next_followup_date);
    const fuText = s(fm.next_followup_action, 200);
    if (fu && fm.next_followup_completed !== true) out.push({ date: fu, kind: 'followup', title: fuText || 'Follow-up', url: brainUrl, upcoming: fu >= today, overdue: fu < today });
    try {
      for (const t of getUnifiedBrainTasks().tasks) {
        if (t.isCompleted || String(t.id).startsWith('fu-') || !(t.sourceNodeId === n.id || String(t.id).startsWith(`pt-${n.id}`))) continue;
        const due = dayOf(t.dueDate); if (!due) continue;
        if (fu && due === fu && fuText && sameText(t.title, fuText)) continue; // el seguimiento ya está
        out.push({ date: due, kind: 'task', title: t.title, url: '/tasks', upcoming: due >= today, overdue: due < today });
      }
    } catch {}
  }
  return out.filter(x => x.date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 80);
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

/**
 * Una carga de datos del distribuidor aceptada deja una línea de novedad en su ficha (fecha, período, cajas, días, alertas),
 * por el diario (se deshace). Los datos crudos no van al vault: viven en su almacén.
 */
export async function dataLoadToFiche(d: Distributor, line: string, by: Person, date = new Date().toISOString().slice(0, 10)): Promise<{ ok: boolean; changeId?: string; why?: string }> {
  const n = findNode(d); if (!n) return { ok: false, why: 'not-linked' };
  const abs = nodeFile(n); if (!abs) return { ok: false, why: 'outside-vault' };
  const vault = getPrimaryVaultPath();
  try { ensureDailySnapshot(vault); } catch {}
  const { result, entry } = await withChange(vault, { actor: by.id, via: 'scorecard', route: '/api/scorecard/distdata', action: 'datos_distribuidor', note: `${d.short || d.name}: datos del distribuidor` }, () => updateNoteFile(abs, fm => {
    pushRecentAction(fm, { date, type: 'datos_distribuidor', summary: line, source: 'Distributor data (Scorecard)', by: by.name });
    fm.last_distributor_data_at = date;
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
