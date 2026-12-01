import { NextRequest, NextResponse } from 'next/server';
import { sameRequestOrigin } from '@/lib/auth';
import {
  Distributor, SMJ, addMonths, canEditDistributor, canSeeCompany, isActive, isMine, isSlug, isYm, scoreMonth, trend, weighted, ymOf,
} from '@/lib/scorecard';
import {
  ScorecardError, addPlan, addRegion, closeMonth, createDistributor, getBook, getDistributor, listDistributors, listRegions, readLog, reopenMonth,
  setBonus, setCause, setValues, updateDistributor,
} from '@/lib/scorecardStore';
import { brainDistributors, daysFrom, findNode, gradeToFiche, planTask, planTaskDone, profileOf, taskStates, unlinkedBrainDistributors } from '@/lib/scorecardBrain';
import { canSee, inMyTeam, people, who } from './auth';
export const dynamic = 'force-dynamic';

const fail = (e: unknown) => e instanceof ScorecardError
  ? NextResponse.json({ error: e.message }, { status: e.status })
  : (console.error('scorecard', e), NextResponse.json({ error: 'Could not complete. Try again.' }, { status: 500 }));
const noSession = () => NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });
const vol = (d: Distributor, ym: string) => d.volume?.[ym.slice(0, 4)] || 0;
const LINKER = { id: 'scorecard', name: 'Brain link' };

function row(d: Distributor, ym: string) {
  const book = getBook(d.slug);
  const ms = scoreMonth(book, ym, SMJ, d);
  const tr = trend(book, ym, SMJ, d);
  return {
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

/** GET ?view=company|team|portfolio&ym= · ?d=slug&ym= (un distribuidor) */
export async function GET(request: NextRequest) {
  const w = who(request); if (!w) return noSession();
  try {
    const q = request.nextUrl.searchParams;
    const all = autoLink(listDistributors()).filter(d => d.active);
    const visible = all.filter(d => canSee(w, d));
    const ymIn = q.get('ym');
    const ym = isYm(ymIn) ? ymIn : defaultYm(visible.length ? visible : all);
    const me = { id: w.id, name: w.name, canWrite: w.canWrite, manager: w.manager };
    const company = weighted(all.map(d => { const ms = scoreMonth(getBook(d.slug), ym, SMJ, d); return { score: ms.score, volume: vol(d, ym) }; }));
    const ranked = [...all].sort((a, b) => vol(b, ym) - vol(a, ym));
    const totalVol = ranked.reduce((a, d) => a + vol(d, ym), 0);

    const slug = q.get('d');
    if (slug) {
      const d = all.find(x => x.slug === slug) || null;
      if (!d || !canSee(w, d)) return NextResponse.json({ error: 'Distributor not found.' }, { status: 404 });
      const book = getBook(d.slug);
      const rank = vol(d, ym) > 0 ? ranked.findIndex(x => x.slug === d.slug) + 1 : null;
      const canEdit = canEditDistributor(w, d);
      let profile = null; try { const n = findNode(d); if (n) profile = profileOf(n, w); } catch (e) { console.error('scorecard profile', e); }
      return NextResponse.json({
        me, ym, distributor: d, book, log: readLog(d.slug, 80), canEdit,
        rank, ranked: ranked.filter(x => vol(x, ym) > 0).length, share: totalVol && vol(d, ym) ? Math.round((vol(d, ym) / totalVol) * 1000) / 10 : null,
        company, regions: listRegions(), people: w.manager ? people() : [], profile,
        brainOptions: canEdit && !d.brainId ? unlinkedBrainDistributors(all, w) : [],
        planDone: taskStates((book.plan || []).map(p => p.taskId).filter(Boolean) as string[]),
      });
    }

    const view = q.get('view') === 'company' && canSeeCompany(w) ? 'company' : q.get('view') === 'team' && w.manager ? 'team' : q.get('view') === 'portfolio' ? 'portfolio' : canSeeCompany(w) ? 'company' : 'portfolio';
    const list = view === 'company' ? all : view === 'team' ? all.filter(d => inMyTeam(w, d)) : all.filter(d => isMine(w, d));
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
  if (!w.canWrite) return NextResponse.json({ error: 'Your profile is read-only.' }, { status: 403 });
  try {
    const b = await request.json().catch(() => null);
    const by = { id: w.id, name: w.name };
    const action = String(b?.action || '');
    if (action === 'create') {
      const input = b?.distributor || {};
      const bf = input.brainId ? brainFields(input.brainId) : null;
      if (input.brainId && !bf) return NextResponse.json({ error: 'That Brain profile was not found.' }, { status: 404 });
      if (bf && listDistributors().some(d => d.brainId === bf.brainId)) return NextResponse.json({ error: 'That Brain profile is already in the scorecard.' }, { status: 409 });
      let d = createDistributor({ ...input, brainId: bf?.brainId }, by);
      if (bf?.paymentTerms != null) d = updateDistributor(d.slug, { paymentTerms: bf.paymentTerms }, by);
      return NextResponse.json({ ok: true, distributor: d });
    }
    if (action === 'region') {
      if (!w.manager) return NextResponse.json({ error: 'Only management creates regions.' }, { status: 403 });
      return NextResponse.json({ ok: true, region: addRegion(b?.name), regions: listRegions() });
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
      return NextResponse.json({ ok: true, distributor: updateDistributor(slug, { country: p.country, city: p.city, region: p.region, paymentTerms: p.paymentTerms, volume: p.volume, name: p.name }, by) });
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

