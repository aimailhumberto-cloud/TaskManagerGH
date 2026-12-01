import { NextRequest, NextResponse } from 'next/server';
import { sameRequestOrigin } from '@/lib/auth';
import {
  Distributor, SMJ, addMonths, canEditDistributor, canSeeCompany, isActive, isMine, isSlug, isYm, scoreMonth, trend, weighted, ymOf,
} from '@/lib/scorecard';
import {
  ScorecardError, addRegion, closeMonth, createDistributor, getBook, getDistributor, listDistributors, listRegions, readLog, reopenMonth,
  setBonus, setCause, setValues, updateDistributor,
} from '@/lib/scorecardStore';
import { canSee, inMyTeam, people, who } from './auth';
export const dynamic = 'force-dynamic';

const fail = (e: unknown) => e instanceof ScorecardError
  ? NextResponse.json({ error: e.message }, { status: e.status })
  : (console.error('scorecard', e), NextResponse.json({ error: 'Could not complete. Try again.' }, { status: 500 }));
const noSession = () => NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });
const vol = (d: Distributor, ym: string) => d.volume?.[ym.slice(0, 4)] || 0;

function row(d: Distributor, ym: string) {
  const book = getBook(d.slug);
  const ms = scoreMonth(book, ym, SMJ, d);
  const tr = trend(book, ym, SMJ, d);
  return {
    slug: d.slug, name: d.name, short: d.short, country: d.country, city: d.city, region: d.region, regionConfirmed: d.regionConfirmed,
    owner: d.owner, responsible: d.responsible, source: d.source, volume: vol(d, ym),
    score: ms.score, grade: ms.grade, delta: tr.delta, filled: ms.filled, total: ms.total, pending: ms.pendingCount, closed: ms.closed,
  };
}

/** Mes que se abre por defecto: el último con nota entre lo que se ve; si no hay, el mes pasado. */
function defaultYm(list: Distributor[]): string {
  let best = '';
  for (const d of list) { const b = getBook(d.slug); for (const m of Object.keys(b.months)) if (m > best && isActive(b, m)) best = m; }
  return best || addMonths(ymOf(), -1);
}

/** GET ?view=company|team|portfolio&ym= · ?d=slug&ym= (un distribuidor) */
export async function GET(request: NextRequest) {
  const w = who(request); if (!w) return noSession();
  try {
    const q = request.nextUrl.searchParams;
    const all = listDistributors().filter(d => d.active);
    const visible = all.filter(d => canSee(w, d));
    const ymIn = q.get('ym');
    const ym = isYm(ymIn) ? ymIn : defaultYm(visible.length ? visible : all);
    const me = { id: w.id, name: w.name, canWrite: w.canWrite, manager: w.manager };
    const company = weighted(all.map(d => { const ms = scoreMonth(getBook(d.slug), ym, SMJ, d); return { score: ms.score, volume: vol(d, ym) }; }));
    const ranked = [...all].sort((a, b) => vol(b, ym) - vol(a, ym));
    const totalVol = ranked.reduce((a, d) => a + vol(d, ym), 0);

    const slug = q.get('d');
    if (slug) {
      const d = getDistributor(slug);
      if (!d || !canSee(w, d)) return NextResponse.json({ error: 'Distributor not found.' }, { status: 404 });
      const rank = vol(d, ym) > 0 ? ranked.findIndex(x => x.slug === d.slug) + 1 : null;
      return NextResponse.json({
        me, ym, distributor: d, book: getBook(d.slug), log: readLog(d.slug, 80), canEdit: canEditDistributor(w, d),
        rank, ranked: ranked.filter(x => vol(x, ym) > 0).length, share: totalVol && vol(d, ym) ? Math.round((vol(d, ym) / totalVol) * 1000) / 10 : null,
        company, regions: listRegions(), people: w.manager ? people() : [],
      });
    }

    const view = q.get('view') === 'company' && canSeeCompany(w) ? 'company' : q.get('view') === 'team' && w.manager ? 'team' : q.get('view') === 'portfolio' ? 'portfolio' : canSeeCompany(w) ? 'company' : 'portfolio';
    const list = view === 'company' ? all : view === 'team' ? all.filter(d => inMyTeam(w, d)) : all.filter(d => isMine(w, d));
    const rows = list.map(d => row(d, ym)).sort((a, b) => b.volume - a.volume || a.name.localeCompare(b.name));
    return NextResponse.json({
      me, ym, view, rows, summary: weighted(rows.map(r => ({ score: r.score, volume: r.volume }))), company,
      unassigned: w.manager ? all.filter(d => !d.owner).length : 0, mine: all.filter(d => isMine(w, d)).length,
      regions: listRegions(), people: w.manager ? people() : [],
    });
  } catch (e) { return fail(e); }
}

/**
 * POST {action, d, ym, ...}
 * values {values:[{kpi,v,note?}]} · cause {kpi, reason} · bonus {pts, reason} · close · reopen
 * create {distributor} · update {patch} · assign {owner, responsible} (gerencia) · region {name} (gerencia)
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
      const d = createDistributor(b?.distributor || {}, by);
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
    const ym = String(b?.ym || '');
    if (!isYm(ym)) return NextResponse.json({ error: 'Month is not valid.' }, { status: 400 });
    if (action === 'values') return NextResponse.json({ ok: true, book: setValues(slug, ym, Array.isArray(b?.values) ? b.values : [], by, 'manual') });
    if (action === 'cause') return NextResponse.json({ ok: true, book: setCause(slug, ym, String(b?.kpi || ''), b?.reason, by) });
    if (action === 'bonus') return NextResponse.json({ ok: true, book: setBonus(slug, ym, b?.pts, b?.reason, by) });
    if (action === 'close') return NextResponse.json({ ok: true, book: closeMonth(slug, ym, by) });
    if (action === 'reopen') return NextResponse.json({ ok: true, book: reopenMonth(slug, ym, by) });
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (e) { return fail(e); }
}
