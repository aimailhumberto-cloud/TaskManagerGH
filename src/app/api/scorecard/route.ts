import { NextRequest, NextResponse } from 'next/server';
import { sameRequestOrigin } from '@/lib/auth';
import {
  Distributor, ORIGINAL, SMJ, ValueSource, Who, addMonths, canEditDistributor, canSeeCompany, hasOriginalValues, isActive, isMine, isSlug, isYm, scoreMonth, trend, weighted, ymOf,
} from '@/lib/scorecard';
import {
  ScorecardError, acceptPending, addPlan, addRegion, closeMonth, createDistributor, deleteRegion, getBook, getDistributor, listDistributors, listRegions, readLog, rejectPending, reopenMonth,
  saveRegion, setBonus, setCause, setValues, updateDistributor,
} from '@/lib/scorecardStore';
import { POSITIONS, getStructure, hasTeam, renameRegionInStructure, setPerson } from '@/lib/scorecardStructure';
import { placesOf } from '@/lib/scorecardGeo';
import { getAccount } from '@/lib/localAccounts';
import {
  Item, Target, applyChanges, cleanMapping, detectLayout, distributorTemplate, parseDelimited, previewItems, rememberMapping, rememberedMapping, tableItems, templateSheets,
} from '@/lib/scorecardLoad';
import { modelRead, modelReady, readLine } from '@/lib/scorecardModel';
import { XlsxError, readXlsx, writeXlsx } from '@/lib/xlsx';
import { getConnection } from '@/lib/connections/store';
import { msReady, saveToOneDrive } from '@/lib/connections/microsoft';
import { brainDistributors, daysFrom, findNode, gradeToFiche, mapOf, planTask, planTaskDone, profileOf, taskStates, timelineOf, unlinkedBrainDistributors } from '@/lib/scorecardBrain';
import { canManageAccess, canSee, inMyTeam, people, who } from './auth';
import { SC_ROLES, accessRows, countryOptions, coversIt, readAccessLog, setAccess, undoAccess, undoable } from '@/lib/scorecardAccess';
export const dynamic = 'force-dynamic';

const fail = (e: unknown) => e instanceof ScorecardError
  ? NextResponse.json({ error: e.message }, { status: e.status })
  : (console.error('scorecard', e), NextResponse.json({ error: 'Could not complete. Try again.' }, { status: 500 }));
const noSession = () => NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });
const vol = (d: Distributor, ym: string) => d.volume?.[ym.slice(0, 4)] || 0;
const LINKER = { id: 'scorecard', name: 'Brain link' };

type View = 'company' | 'countries' | 'team' | 'portfolio';
const VIEWS: View[] = ['company', 'countries', 'team', 'portfolio'];
/** Distribuidores de una vista: la compañía (admin y «ve todo»), mis países, mi equipo (estructura) o mi cartera. */
function viewOf(w: Who, all: Distributor[], asked: string | null): { view: View; list: Distributor[] } {
  const can: Record<View, boolean> = { company: canSeeCompany(w), countries: !!w.countries?.length, team: canSeeCompany(w) || hasTeam(w), portfolio: true };
  const view = asked && (VIEWS as string[]).includes(asked) && can[asked as View] ? asked as View : VIEWS.find(v => can[v])!;
  const list = view === 'company' ? all : view === 'countries' ? all.filter(d => coversIt(w, d)) : view === 'team' ? all.filter(d => inMyTeam(w, d)) : all.filter(d => isMine(w, d));
  return { view, list };
}
const noAccess = () => NextResponse.json({ error: 'You do not have access to the scorecard. Ask a scorecard administrator.' }, { status: 403 });
/** Lo que la pantalla sabe de quien mira. */
const meOf = (w: Who) => ({ id: w.id, name: w.name, canWrite: w.canWrite, manager: w.manager, seeAll: canSeeCompany(w), lead: hasTeam(w), countries: w.countries || [], scRole: w.scRole, access: canManageAccess(w) });

// Vistas previas de carga: se guardan aquí 20 minutos y al confirmar se aplica exactamente lo que se vio (nunca lo que mande la pantalla).
type Cached = { by: string; at: number; items: Item[]; src: ValueSource; signature?: string; mapping?: Record<string, Target> | null };
const CACHE: Map<string, Cached> = ((globalThis as any).__scorecardPreviews ??= new Map());
function keep(c: Omit<Cached, 'at'>): string {
  const now = Date.now(); for (const [k, v] of CACHE) if (now - v.at > 20 * 60_000) CACHE.delete(k);
  const id = `p${now.toString(36)}${Math.random().toString(36).slice(2, 10)}`; CACHE.set(id, { ...c, at: now }); return id;
}
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function row(d: Distributor, ym: string) {
  const book = getBook(d.slug);
  const ms = scoreMonth(book, ym, SMJ, d);
  const tr = trend(book, ym, SMJ, d);
  const om = hasOriginalValues(book, ym) ? scoreMonth(book, ym, ORIGINAL, d) : null;
  return {
    orig: om && om.score !== null ? { score: om.score, grade: om.grade } : null,
    slug: d.slug, name: d.name, short: d.short, country: d.country, city: d.city, region: d.region, regionConfirmed: d.regionConfirmed,
    owner: d.owner, responsible: d.responsible, source: d.source, volume: vol(d, ym), linked: !!d.brainId,
    score: ms.score, grade: ms.grade, delta: tr.delta, filled: ms.filled, total: ms.total, pending: ms.pendingCount, closed: ms.closed,
  };
}

/** Mes que se abre por defecto: el último con nota entre lo que se ve; si no hay, el mes pasado. */
function defaultYm(list: Distributor[]): string {
  let best = '';
  for (const d of list) { const b = getBook(d.slug); for (const m of Object.keys(b.months)) if (m > best && isActive(b, m)) best = m; }
  return best || addMonths(ymOf(), -1);
}

/** Enlaza solo con su ficha del Cerebro a los que calzan por nombre (una sola ficha) y toma de ahí el plazo de pago si falta. */
function autoLink(list: Distributor[]): Distributor[] {
  let nodes: ReturnType<typeof brainDistributors> = [];
  try { nodes = brainDistributors(); } catch { return list; }
  return list.map(d => {
    if (d.brainId) return d;
    const n = findNode(d, nodes); if (!n) return d;
    const terms = d.paymentTerms == null ? daysFrom(n.frontmatter?.payment_terms) : null;
    const city = !d.city && typeof n.frontmatter?.based_in_city === 'string' ? n.frontmatter.based_in_city : undefined;
    try { return updateDistributor(d.slug, { brainId: n.id, ...(terms != null ? { paymentTerms: terms } : {}), ...(city ? { city } : {}) }, LINKER); } catch { return d; }
  });
}

/** GET ?view=company|countries|team|portfolio&ym= · ?d=slug&ym= (un distribuidor) · ?structure=1 · ?access=1 (People & access) */
export async function GET(request: NextRequest) {
  const w = who(request); if (!w) return noSession();
  try {
    const q = request.nextUrl.searchParams;
    if (q.get('access')) {
      if (!canManageAccess(w)) return NextResponse.json({ error: 'Only scorecard administrators manage access.' }, { status: 403 });
      const log = readAccessLog(40); const can = undoable(log);
      return NextResponse.json({ me: meOf(w), roles: SC_ROLES, people: accessRows(), countries: countryOptions(), log: log.map(e => ({ ...e, canUndo: can.has(e.id) })) });
    }
    if (w.scRole === 'none') return noAccess();
    const all = autoLink(listDistributors()).filter(d => d.active);
    const visible = all.filter(d => canSee(w, d));
    const ymIn = q.get('ym');
    const ym = isYm(ymIn) ? ymIn : defaultYm(visible.length ? visible : all);
    const me = meOf(w);

    if (q.get('structure')) {
      if (!w.manager) return NextResponse.json({ error: 'Only management sees the company structure.' }, { status: 403 });
      const st = getStructure(); const regions = listRegions();
      const ppl = people().map(p => { const sp = st.people[p.id]; let role = ''; try { role = getAccount(p.id)?.role || ''; } catch {} return { ...p, role, position: sp?.position || '', reportsTo: sp?.reportsTo || null, regions: sp?.regions || [] }; });
      return NextResponse.json({
        me, positions: POSITIONS,
        regions: regions.map(r => ({ ...r, count: all.filter(d => d.region === r.name).length, covered: ppl.filter(p => p.regions.includes(r.name)).map(p => p.name) })),
        people: ppl,
        distributors: all.map(d => ({ slug: d.slug, name: d.name, country: d.country, city: d.city, region: d.region, regionConfirmed: d.regionConfirmed, owner: d.owner, responsible: d.responsible, zones: d.zones || [] })).sort((a, b) => a.name.localeCompare(b.name)),
      });
    }
    const company = weighted(all.map(d => { const ms = scoreMonth(getBook(d.slug), ym, SMJ, d); return { score: ms.score, volume: vol(d, ym) }; }));
    const ranked = [...all].sort((a, b) => vol(b, ym) - vol(a, ym));
    const totalVol = ranked.reduce((a, d) => a + vol(d, ym), 0);

    const tpl = q.get('template');
    if (tpl) {
      let buf: Buffer, fname: string;
      if (tpl === 'distributor') {
        const d = all.find(x => x.slug === q.get('d'));
        if (!d || !canSee(w, d)) return NextResponse.json({ error: 'Distributor not found.' }, { status: 404 });
        buf = writeXlsx(distributorTemplate(d, Number(ym.slice(0, 4)), getBook(d.slug))); fname = `${d.slug}-monthly-report-${ym.slice(0, 4)}.xlsx`;
      } else {
        const { list } = viewOf(w, all, q.get('view'));
        buf = writeXlsx(templateSheets(list.filter(d => canEditDistributor(w, d)), ym, getBook, { for: w.name })); fname = `scorecard-${ym}.xlsx`;
      }
      return new NextResponse(new Uint8Array(buf), { headers: { 'Content-Type': XLSX_TYPE, 'Content-Disposition': `attachment; filename="${fname}"`, 'Cache-Control': 'no-store' } });
    }

    const slug = q.get('d');
    if (slug) {
      const d = all.find(x => x.slug === slug) || null;
      if (!d || !canSee(w, d)) return NextResponse.json({ error: 'Distributor not found.' }, { status: 404 });
      const book = getBook(d.slug);
      const rank = vol(d, ym) > 0 ? ranked.findIndex(x => x.slug === d.slug) + 1 : null;
      const canEdit = canEditDistributor(w, d);
      let profile = null, node = null; try { node = findNode(d); if (node) profile = profileOf(node, w); } catch (e) { console.error('scorecard profile', e); }
      let map = null, timeline: ReturnType<typeof timelineOf> = [];
      try { map = mapOf(d, profile); } catch (e) { console.error('scorecard map', e); }
      try { timeline = timelineOf(d, book, node, w); } catch (e) { console.error('scorecard timeline', e); }
      return NextResponse.json({
        me, ym, distributor: d, book, log: readLog(d.slug, 80), canEdit,
        rank, ranked: ranked.filter(x => vol(x, ym) > 0).length, share: totalVol && vol(d, ym) ? Math.round((vol(d, ym) / totalVol) * 1000) / 10 : null,
        company, regions: listRegions(), people: w.manager ? people() : [], profile,
        brainOptions: canEdit && !d.brainId ? unlinkedBrainDistributors(all, w) : [],
        planDone: taskStates((book.plan || []).map(p => p.taskId).filter(Boolean) as string[]),
        map, timeline, places: map?.iso ? placesOf(map.iso) : [],
      });
    }

    const { view, list } = viewOf(w, all, q.get('view'));
    const rows = list.map(d => row(d, ym)).sort((a, b) => b.volume - a.volume || a.name.localeCompare(b.name));
    let fromBrain: ReturnType<typeof unlinkedBrainDistributors> = [];
    if (w.canWrite) { try { fromBrain = unlinkedBrainDistributors(all, w); } catch {} }
    return NextResponse.json({
      me, ym, view, rows, summary: weighted(rows.map(r => ({ score: r.score, volume: r.volume }))), company,
      unassigned: w.manager ? all.filter(d => !d.owner).length : 0, mine: all.filter(d => isMine(w, d)).length,
      regions: listRegions(), people: w.manager ? people() : [], fromBrain,
    });
  } catch (e) { return fail(e); }
}

function brainFields(brainId: unknown) {
  const id = String(brainId || '').toLowerCase(); if (!id) return null;
  const n = brainDistributors().find(x => x.id.toLowerCase() === id);
  return n ? { brainId: n.id, paymentTerms: daysFrom(n.frontmatter?.payment_terms), city: typeof n.frontmatter?.based_in_city === 'string' ? String(n.frontmatter.based_in_city) : '' } : null;
}

/**
 * POST {action, d, ym, ...}
 * values {values:[{kpi,v,note?}]} · cause {kpi, reason} · bonus {pts, reason} · close (la nota pasa a la ficha) · reopen
 * plan {text, due} (tarea en Tasks) · planDone {taskId} · link {brainId|null}
 * create {distributor (+brainId)} · update {patch} · assign {owner, responsible} (gerencia) · region {name} (gerencia)
 */
export async function POST(request: NextRequest) {
  const w = who(request); if (!w) return noSession();
  if (!sameRequestOrigin(request)) return NextResponse.json({ error: 'Request origin not allowed.' }, { status: 403 });
  const b = await request.json().catch(() => null);
  const by = { id: w.id, name: w.name };
  const action = String(b?.action || '');
  // People & access: lo cambian los administradores del scorecard (y Owner o Admin de la app), aunque su propio rol sea de solo ver.
  if (action === 'access' || action === 'accessUndo') {
    if (!canManageAccess(w)) return NextResponse.json({ error: 'Only scorecard administrators manage access.' }, { status: 403 });
    try {
      const e = action === 'access' ? setAccess(String(b?.id || ''), { role: b?.role, edit: b?.edit, countries: b?.countries }, by) : undoAccess(String(b?.logId || ''), by);
      return NextResponse.json({ ok: true, change: e });
    } catch (e) { return fail(e); }
  }
  if (w.scRole === 'none') return noAccess();
  if (!w.canWrite) return NextResponse.json({ error: 'Your scorecard access is view-only.' }, { status: 403 });
  try {
    if (action === 'create') {
      const input = b?.distributor || {};
      const bf = input.brainId ? brainFields(input.brainId) : null;
      if (input.brainId && !bf) return NextResponse.json({ error: 'That Brain profile was not found.' }, { status: 404 });
      if (bf && listDistributors().some(d => d.brainId === bf.brainId)) return NextResponse.json({ error: 'That Brain profile is already in the scorecard.' }, { status: 409 });
      let d = createDistributor({ ...input, brainId: bf?.brainId }, by);
      if (bf?.paymentTerms != null) d = updateDistributor(d.slug, { paymentTerms: bf.paymentTerms }, by);
      return NextResponse.json({ ok: true, distributor: d });
    }
    if (action === 'loadPreview') return await loadPreview(w, b);
    if (action === 'loadApply') {
      const c = CACHE.get(String(b?.previewId || ''));
      if (!c || c.by !== w.id) return NextResponse.json({ error: 'That preview expired. Load it again.' }, { status: 410 });
      const list = listDistributors().filter(x => x.active && canSee(w, x));
      const pv = previewItems(c.items, w, list, getBook);
      const r = applyChanges(pv.changes, by, c.src, setValues);
      if (c.signature && c.mapping) { try { rememberMapping(c.signature, c.mapping); } catch {} }
      CACHE.delete(String(b.previewId));
      return NextResponse.json({ ok: true, ...r, problems: [...pv.problems, ...r.failed] });
    }
    if (action === 'region') {
      if (!w.manager) return NextResponse.json({ error: 'Only management creates regions.' }, { status: 403 });
      return NextResponse.json({ ok: true, region: addRegion(b?.name), regions: listRegions() });
    }
    // Estructura de la empresa (gerencia): regiones, puestos y a quién reporta cada uno, y asignar en bloque.
    if (action === 'regionSave' || action === 'regionDelete' || action === 'person' || action === 'bulk') {
      if (!w.manager) return NextResponse.json({ error: 'Only management changes the company structure.' }, { status: 403 });
      if (action === 'regionSave') {
        const before = listRegions().find(r => r.id === b?.id)?.name;
        const r = saveRegion(b?.id, { name: b?.name, confirmed: b?.confirmed }, by);
        if (before && before !== r.name) renameRegionInStructure(before, r.name);
        return NextResponse.json({ ok: true, region: r });
      }
      if (action === 'regionDelete') { deleteRegion(b?.id); return NextResponse.json({ ok: true }); }
      if (action === 'person') {
        const known = new Set(people().map(p => p.id));
        const st = setPerson(String(b?.id || ''), { position: b?.position, reportsTo: b?.reportsTo, regions: b?.regions }, known);
        return NextResponse.json({ ok: true, person: st.people[String(b.id)] || null });
      }
      const slugs: string[] = Array.isArray(b?.slugs) ? b.slugs.map((x: unknown) => String(x)).filter(isSlug).slice(0, 200) : [];
      if (!slugs.length) return NextResponse.json({ error: 'Pick at least one distributor.' }, { status: 400 });
      const list = people(); const pick = (id: unknown) => (id === undefined ? undefined : id === null || id === '' ? null : list.find(p => p.id === id) || false);
      const owner = pick(b?.owner), responsible = pick(b?.responsible);
      if (owner === false || responsible === false) return NextResponse.json({ error: 'That person was not found.' }, { status: 400 });
      const region = b?.region === undefined ? undefined : String(b.region || '');
      if (region && !listRegions().some(r => r.name === region)) return NextResponse.json({ error: 'That region does not exist. Create it first.' }, { status: 400 });
      let changed = 0;
      for (const slug of slugs) {
        const cur = getDistributor(slug); if (!cur) continue;
        // Al dar dueño a uno sin responsable, el dueño queda también como responsable.
        const resp = responsible !== undefined ? responsible : owner && !cur.responsible ? owner : undefined;
        updateDistributor(slug, { ...(owner !== undefined ? { owner } : {}), ...(resp !== undefined ? { responsible: resp } : {}), ...(region !== undefined ? { region } : {}) }, by); changed++;
      }
      return NextResponse.json({ ok: true, changed });
    }
    const slug = String(b?.d || '');
    const d = isSlug(slug) ? getDistributor(slug) : null;
    if (!d || !canSee(w, d)) return NextResponse.json({ error: 'Distributor not found.' }, { status: 404 });
    if (action === 'assign') {
      if (!w.manager) return NextResponse.json({ error: 'Only management assigns distributors.' }, { status: 403 });
      const list = people(); const pick = (id: unknown) => (id === null || id === '' ? null : list.find(p => p.id === id) || undefined);
      const owner = pick(b?.owner), responsible = pick(b?.responsible);
      if (owner === undefined || responsible === undefined) return NextResponse.json({ error: 'That person was not found.' }, { status: 400 });
      return NextResponse.json({ ok: true, distributor: updateDistributor(slug, { owner, responsible }, by) });
    }
    if (!canEditDistributor(w, d)) return NextResponse.json({ error: 'Only the owner, the responsible person or management can change this scorecard.' }, { status: 403 });
    if (action === 'update') {
      const p = b?.patch || {};
      return NextResponse.json({ ok: true, distributor: updateDistributor(slug, { country: p.country, city: p.city, region: p.region, zones: p.zones, paymentTerms: p.paymentTerms, volume: p.volume, name: p.name }, by) });
    }
    if (action === 'link') {
      if (!b?.brainId) return NextResponse.json({ ok: true, distributor: updateDistributor(slug, { brainId: null }, by) });
      const bf = brainFields(b.brainId); if (!bf) return NextResponse.json({ error: 'That Brain profile was not found.' }, { status: 404 });
      if (listDistributors().some(x => x.slug !== slug && x.brainId === bf.brainId)) return NextResponse.json({ error: 'That Brain profile is already linked to another distributor.' }, { status: 409 });
      return NextResponse.json({ ok: true, distributor: updateDistributor(slug, { brainId: bf.brainId, ...(d.paymentTerms == null && bf.paymentTerms != null ? { paymentTerms: bf.paymentTerms } : {}), ...(!d.city && bf.city ? { city: bf.city } : {}) }, by) });
    }
    if (action === 'planDone') {
      const id = String(b?.taskId || '');
      if (!(getBook(slug).plan || []).some(p => p.taskId === id)) return NextResponse.json({ error: 'That action is not in this plan.' }, { status: 404 });
      const r = await planTaskDone(id, by);
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.why || 'Could not complete the task.' }, { status: 409 });
    }
    const ym = String(b?.ym || '');
    if (!isYm(ym)) return NextResponse.json({ error: 'Month is not valid.' }, { status: 400 });
    if (action === 'values') return NextResponse.json({ ok: true, book: setValues(slug, ym, Array.isArray(b?.values) ? b.values : [], by, 'manual') });
    if (action === 'cause') return NextResponse.json({ ok: true, book: setCause(slug, ym, String(b?.kpi || ''), b?.reason, by) });
    if (action === 'bonus') return NextResponse.json({ ok: true, book: setBonus(slug, ym, b?.pts, b?.reason, by) });
    if (action === 'reopen') return NextResponse.json({ ok: true, book: reopenMonth(slug, ym, by) });
    const kpis = Array.isArray(b?.kpis) ? b.kpis.map((x: unknown) => String(x)).slice(0, 40) : null;
    if (action === 'accept') return NextResponse.json({ ok: true, ...acceptPending(slug, ym, kpis, by) });
    if (action === 'reject') return NextResponse.json({ ok: true, ...rejectPending(slug, ym, kpis, by) });
    if (action === 'close') {
      const book = closeMonth(slug, ym, by);
      let fiche: { ok: boolean; changeId?: string; why?: string };
      try { fiche = await gradeToFiche(d, book, ym, by); } catch (e) { console.error('scorecard fiche', e); fiche = { ok: false, why: 'error' }; }
      return NextResponse.json({ ok: true, book, fiche });
    }
    if (action === 'plan') {
      const text = String(b?.text || '').trim(); if (text.length < 3) return NextResponse.json({ error: 'Write the action.' }, { status: 400 });
      const due = /^20\d\d-\d\d-\d\d$/.test(String(b?.due || '')) ? String(b.due) : null;
      const t = await planTask(d, text, due, by);
      if (!t.ok) return NextResponse.json({ error: t.why || 'Could not create the task.' }, { status: 409 });
      return NextResponse.json({ ok: true, book: addPlan(slug, ym, text, due, t.taskId || null, by), taskId: t.taskId });
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (e) { return fail(e); }
}

/**
 * Vista previa de una carga. source: paste (texto de Excel o CSV) · file (Excel o CSV en base64) · line (la línea para el Cerebro) · photo.
 * Devuelve lo que cambiaría y un previewId para confirmar.
 */
async function loadPreview(w: Who, b: any) {
  const src = String(b?.source || '');
  const all = listDistributors().filter(x => x.active);
  const list = all.filter(x => canSee(w, x));
  const d = isSlug(String(b?.d || '')) ? list.find(x => x.slug === b.d) || null : null;
  const ym = isYm(b?.ym) ? String(b.ym) : null;
  const ctx = { slug: d?.slug || null, ym, year: Number((ym || ymOf()).slice(0, 4)) };
  if (src === 'paste' || src === 'file') {
    let rows: string[][];
    try {
      if (src === 'paste') rows = parseDelimited(String(b?.text || '').slice(0, 2_000_000));
      else {
        const buf = Buffer.from(String(b?.file || ''), 'base64');
        if (!buf.length) return NextResponse.json({ error: 'The file is empty.' }, { status: 400 });
        rows = buf.subarray(0, 2).toString('latin1') === 'PK' ? readXlsx(buf) : parseDelimited(buf.toString('utf8'));
      }
    } catch (e) { return NextResponse.json({ error: e instanceof XlsxError ? e.message : 'Could not read that file.' }, { status: 400 }); }
    if (!rows.length) return NextResponse.json({ error: 'There is nothing to read.' }, { status: 400 });
    const asked = cleanMapping(b?.mapping);
    let layout = detectLayout(rows, asked);
    if (!asked) { const rem = rememberedMapping(layout.signature); if (rem) layout = detectLayout(rows, rem); }
    const { items, problems } = tableItems(rows, layout, ctx, list);
    const preview = previewItems(items, w, list, getBook, problems);
    const previewId = keep({ by: w.id, items, src: 'file', signature: layout.signature, mapping: asked });
    return NextResponse.json({ ok: true, previewId, preview, mode: layout.mode, columns: layout.mode === 'wide' ? layout.columns.map(c => ({ index: c.index, header: c.header, target: c.target })) : [] });
  }
  if (src === 'line' || src === 'photo') {
    if (!d) return NextResponse.json({ error: 'Open the distributor first.' }, { status: 400 });
    const text = String(b?.text || '').slice(0, 2000);
    const extra: { text: string }[] = [];
    let found: { kpi: string; v: number; raw: string }[] = [], month = ym, usedModel = false, photoNote = '';
    const context = `Distributor: ${d.name}. Month being scored: ${ym || 'not given'}.`;
    if (src === 'line') {
      if (text.trim().length < 3) return NextResponse.json({ error: 'Write what to load, for example: “Nov: 96% of target, pays in 38 days”.' }, { status: 400 });
      const r = await readLine(text, ctx, context); found = r.items; month = r.ym || ym; usedModel = r.usedModel; for (const n of r.notes) extra.push({ text: n });
    } else {
      const img = String(b?.image || '').replace(/^data:image\/[a-z]+;base64,/, '');
      if (!img || img.length > 11_000_000) return NextResponse.json({ error: 'Send one photo of up to 8 MB.' }, { status: 400 });
      if (!modelReady()) return NextResponse.json({ error: 'Reading photos needs the Brain model, which is not connected.' }, { status: 503 });
      try { const r = await modelRead({ imageBase64: img, text, year: ctx.year, context }); usedModel = true; found = r.items; month = r.ym || ym; if (r.unclear) extra.push({ text: `The Brain could not read: ${r.unclear}` }); }
      catch (e: any) { return NextResponse.json({ error: `The Brain could not read the photo: ${String(e?.message || e).slice(0, 160)}` }, { status: 502 }); }
      extra.push({ text: 'Read from a photo: check each value before loading.' });
      // Con OneDrive prendido, la foto queda como evidencia en la carpeta de la app y su enlace va en la nota de cada valor.
      const conn = getConnection(w.id);
      if (conn?.services.onedrive && msReady()) {
        try { const f = await saveToOneDrive(conn, `Scorecard/${d.slug}/${month || ym || 'photo'}/photo-${Date.now()}.jpg`, Buffer.from(img, 'base64'), 'image/jpeg'); photoNote = f.webUrl ? `Photo: ${f.webUrl}` : ''; extra.push({ text: 'The photo was saved in your OneDrive.' }); }
        catch (e: any) { extra.push({ text: `The photo could not be saved in OneDrive (${String(e?.message || e).slice(0, 100)}).` }); }
      }
    }
    if (!month) return NextResponse.json({ error: 'Say which month, for example “Nov 2026”.' }, { status: 400 });
    const items: Item[] = found.map(f => ({ row: 0, slug: d.slug, name: d.name, ym: month!, kpi: f.kpi, v: f.v, raw: f.raw, ...(photoNote ? { note: photoNote } : {}) }));
    const preview = previewItems(items, w, list, getBook, extra);
    const previewId = keep({ by: w.id, items, src: 'brain' });
    return NextResponse.json({ ok: true, previewId, preview, usedModel, month });
  }
  return NextResponse.json({ error: 'Unknown source.' }, { status: 400 });
}
