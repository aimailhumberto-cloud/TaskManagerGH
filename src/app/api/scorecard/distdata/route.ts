import { NextRequest, NextResponse } from 'next/server';
import * as fs from 'fs';
import * as path from 'path';
import { sameRequestOrigin } from '@/lib/auth';
import { Distributor, Who, canEditDistributor, canSeeCompany, isSlug } from '@/lib/scorecard';
import { getDistributor, listDistributors, setValues } from '@/lib/scorecardStore';
import { TABLES, TableName, distributorLines, kpisFor } from '@/lib/distdata';
import { DistDataError, deleteSku, getData, getEquiv, getParams, listLoads, listSkus, readOriginal, saveEquiv, saveParams, saveSkus } from '@/lib/distdataStore';
import { Prepared, applyPrepared, dataTemplate, ficheLine, prepare, readSkuFile, skuTemplate } from '@/lib/distdataLoad';
import { XlsxError, pngSize, writeXlsx } from '@/lib/xlsx';
import { dataLoadToFiche } from '@/lib/scorecardBrain';
import { canSee, who } from '../auth';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Datos del distribuidor (estándar del 15-dic): pestaña «Distribuidores», carga con vista previa, plantilla y maestros.
 * Permisos del Scorecard: cada uno ve lo suyo (canSee) y carga lo que edita (canEditDistributor); el maestro de productos, gerencia.
 * Solo personas con sesión; los agentes no entran aquí.
 */
const fail = (e: unknown) => e instanceof DistDataError || e instanceof XlsxError
  ? NextResponse.json({ error: e.message }, { status: e instanceof DistDataError ? e.status : 400 })
  : (console.error('distdata', e), NextResponse.json({ error: 'Could not complete. Try again.' }, { status: 500 }));
const noSession = () => NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });
const forbidden = (m = 'You do not have access to this distributor.') => NextResponse.json({ error: m }, { status: 403 });
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const today = () => new Date().toISOString().slice(0, 10);

// Vistas previas: 20 minutos en el servidor; al confirmar se aplica exactamente lo que se vio.
type Cached = { by: string; slug: string; at: number; prep: Prepared; buf: Buffer; fileName: string; equiv: Record<string, string> | null };
const CACHE: Map<string, Cached> = ((globalThis as any).__distdataPreviews ??= new Map());
function keep(c: Omit<Cached, 'at'>, id: string) { const now = Date.now(); for (const [k, v] of CACHE) if (now - v.at > 20 * 60_000) CACHE.delete(k); CACHE.set(id, { ...c, at: now }); }
const newLoadId = () => `L${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}${Math.random().toString(36).slice(2, 6)}`;

/** Estado del envío del mes pasado: a tiempo, tarde o falta (vence el día `closeDay`). */
function sendStatus(slug: string, now = new Date()): { state: 'on-time' | 'late' | 'missing' | 'none'; last: string | null; due: string } {
  const p = getParams(slug); const loads = listLoads(slug, 200);
  const ym = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const due = `${new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 7)}-${String(p.closeDay).padStart(2, '0')}`;
  if (!loads.length) return { state: 'none', last: null, due };
  const end = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0)).toISOString().slice(0, 10);
  // Llegó el mes si la venta llega hasta la última semana del mes o si trae la foto de inventario del cierre.
  const weekBefore = new Date(Date.parse(`${end}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
  const got = loads.filter(l => l.periods.some(x => (x.table === 'sales' && x.to >= weekBefore) || (x.table === 'stock' && x.from >= end)));
  const last = loads[0]?.at || null;
  if (got.length) return { state: got.some(l => l.at.slice(0, 10) <= due) ? 'on-time' : 'late', last, due };
  return { state: today() > due ? 'missing' : 'on-time', last, due };
}

function linesFor(d: Distributor) {
  const r = distributorLines(getData(d.slug), listSkus(), getParams(d.slug), { closed: 3, ahead: 6 });
  return r;
}

export async function GET(request: NextRequest) {
  const w = who(request); if (!w) return noSession();
  if (w.scRole === 'none') return forbidden('You do not have access to the scorecard.');
  const sp = request.nextUrl.searchParams;
  try {
    const tpl = sp.get('template');
    if (tpl === 'distributor-data' || tpl === 'skus') {
      let buf: Buffer; let name: string;
      if (tpl === 'skus') { buf = writeXlsx(skuTemplate(listSkus())); name = 'smj-products.xlsx'; }
      else {
        const d = isSlug(sp.get('d')) ? getDistributor(String(sp.get('d'))) : null;
        if (d && !canSee(w, d)) return forbidden();
        let logo = null; try { const png = fs.readFileSync(path.join(process.cwd(), 'public', 'brands', 'smjaleel-logo.png')); const sz = pngSize(png); if (sz) logo = { png, width: Math.round(sz.width * 46 / sz.height), height: 46 }; } catch {}
        buf = writeXlsx(dataTemplate(d, { logo })); name = `distributor-data${d ? `-${d.slug}` : ''}.xlsx`;
      }
      return new NextResponse(new Uint8Array(buf), { headers: { 'Content-Type': XLSX_TYPE, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' } });
    }
    const all = listDistributors().filter(x => x.active && canSee(w, x));
    const slug = sp.get('d');
    if (slug) {
      const d = all.find(x => x.slug === slug); if (!d) return forbidden();
      const orig = sp.get('original');
      if (orig) {
        if (!canEditDistributor(w, d)) return forbidden();
        const rec = listLoads(d.slug, 500).find(l => l.id === orig); const buf = rec?.original ? readOriginal(d.slug, rec.original) : null;
        if (!rec || !buf) return NextResponse.json({ error: 'That file is not there.' }, { status: 404 });
        return new NextResponse(new Uint8Array(buf), { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${rec.file.replace(/"/g, '')}"`, 'Cache-Control': 'no-store' } });
      }
      const ds = getData(d.slug);
      return NextResponse.json({
        distributor: { slug: d.slug, name: d.name, country: d.country }, canEdit: canEditDistributor(w, d), params: getParams(d.slug), equiv: getEquiv(d.slug),
        loads: listLoads(d.slug, 20), status: sendStatus(d.slug), ...linesFor(d),
        counts: Object.fromEntries(TABLES.map(t => [t, (ds as any)[t].length])), customers: { active: ds.customers.filter(c => !c.generic && c.status === 'active').length, total: ds.customers.filter(c => !c.generic).length },
      });
    }
    // La pestaña: todos los que ve, con o sin datos.
    const rows = all.map(d => {
      const loads = listLoads(d.slug, 1);
      if (!loads.length && !getData(d.slug).stock.length) return { slug: d.slug, name: d.name, country: d.country, hasData: false, canEdit: canEditDistributor(w, d) };
      const r = linesFor(d); const st = sendStatus(d.slug);
      return { slug: d.slug, name: d.name, country: d.country, hasData: true, canEdit: canEditDistributor(w, d), status: st, alerts: loads[0]?.alerts.length || 0, coverage: getParams(d.slug).coverageDays, ...r };
    }).sort((a, b) => Number(b.hasData) - Number(a.hasData) || a.name.localeCompare(b.name));
    return NextResponse.json({ me: { id: w.id, name: w.name, manager: w.manager, seeAll: canSeeCompany(w), canWrite: w.canWrite }, rows, skus: listSkus() });
  } catch (e) { return fail(e); }
}

/**
 * POST {action, d, ...}
 * preview {file (base64), fileName, table?, period?, mapping?, equiv?} · apply {previewId}
 * params {params} · equiv {map} · skus {skus, replace?} · skuDelete {code} · skuUpload {file, fileName} (gerencia)
 */
export async function POST(request: NextRequest) {
  const w = who(request); if (!w) return noSession();
  if (!sameRequestOrigin(request)) return NextResponse.json({ error: 'Request origin not allowed.' }, { status: 403 });
  if (w.scRole === 'none') return forbidden('You do not have access to the scorecard.');
  if (!w.canWrite) return forbidden('Your scorecard access is view-only.');
  const b = await request.json().catch(() => null);
  const action = String(b?.action || ''); const by = { id: w.id, name: w.name };
  try {
    if (action === 'skus' || action === 'skuDelete' || action === 'skuUpload') {
      if (!(w.editAll ?? w.manager)) return forbidden('Only scorecard administrators edit the SMJ product list.');
      if (action === 'skuDelete') { deleteSku(String(b?.code || '')); return NextResponse.json({ ok: true, skus: listSkus() }); }
      if (action === 'skuUpload') {
        const buf = Buffer.from(String(b?.file || ''), 'base64'); if (!buf.length) return NextResponse.json({ error: 'The file is empty.' }, { status: 400 });
        const r = readSkuFile(buf, String(b?.fileName || 'skus.xlsx')); if (r.problems.length) return NextResponse.json({ error: r.problems.join(' ') }, { status: 400 });
        return NextResponse.json({ ok: true, skus: saveSkus(r.skus, b?.replace === true), read: r.skus.length });
      }
      return NextResponse.json({ ok: true, skus: saveSkus(Array.isArray(b?.skus) ? b.skus : [], b?.replace === true) });
    }
    const d = isSlug(String(b?.d || '')) ? getDistributor(String(b.d)) : null;
    if (action !== 'apply' && (!d || !canSee(w, d))) return forbidden();
    if (action === 'params') { if (!canEditDistributor(w, d!)) return forbidden('You can’t change this distributor.'); return NextResponse.json({ ok: true, params: saveParams(d!.slug, b?.params || {}) }); }
    if (action === 'equiv') { if (!canEditDistributor(w, d!)) return forbidden('You can’t change this distributor.'); return NextResponse.json({ ok: true, equiv: saveEquiv(d!.slug, b?.map || {}) }); }
    if (action === 'preview') {
      if (!canEditDistributor(w, d!)) return forbidden('You can’t load data for this distributor.');
      const buf = Buffer.from(String(b?.file || ''), 'base64'); if (!buf.length) return NextResponse.json({ error: 'The file is empty.' }, { status: 400 });
      const fileName = String(b?.fileName || 'data.xlsx').slice(0, 160);
      const table = (TABLES as string[]).includes(b?.table) ? (b.table as TableName) : null;
      const period = b?.period && typeof b.period === 'object' ? { from: typeof b.period.from === 'string' && b.period.from ? b.period.from : undefined, to: typeof b.period.to === 'string' && b.period.to ? b.period.to : undefined } : null;
      const clean = (o: unknown) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o as Record<string, unknown>).filter(([, v]) => typeof v === 'string').map(([k, v]) => [String(k).slice(0, 80), String(v).slice(0, 60)])) : null);
      const mapping = b?.mapping && typeof b.mapping === 'object' ? Object.fromEntries(Object.entries(b.mapping as Record<string, unknown>).filter(([k]) => (TABLES as string[]).includes(k)).map(([k, v]) => [k, clean(v) || {}])) : null;
      const equiv = clean(b?.equiv);
      const loadId = newLoadId();
      const prep = prepare({ slug: d!.slug, fileName, buf, table, period, mapping, equiv, loadId }, d!);
      keep({ by: w.id, slug: d!.slug, prep, buf, fileName, equiv }, loadId);
      return NextResponse.json({ ok: true, previewId: loadId, preview: prep.preview });
    }
    if (action === 'apply') {
      const id = String(b?.previewId || ''); const c = CACHE.get(id);
      if (!c || c.by !== w.id) return NextResponse.json({ error: 'That preview expired. Load the file again.' }, { status: 410 });
      const dist = getDistributor(c.slug); if (!dist || !canEditDistributor(w, dist)) return forbidden('You can’t load data for this distributor.');
      if (!c.prep.preview.ok) return NextResponse.json({ error: 'The file still has errors. Fix them and load it again.' }, { status: 400 });
      if (c.equiv && Object.keys(c.equiv).length) saveEquiv(dist.slug, c.equiv);
      const r = applyPrepared(dist.slug, c.prep, { id, fileName: c.fileName, buf: c.buf, by, equiv: c.equiv }, {
        propose: (ym, vals) => { setValues(dist.slug, ym, vals.map(v => ({ kpi: v.kpi, v: v.v, note: v.note })), by, 'distributor-data', 'pending'); return vals.map(v => v.kpi); },
      });
      CACHE.delete(id);
      const fiche = await dataLoadToFiche(dist, ficheLine(dist, r.load), by).catch(() => ({ ok: false, why: 'error' }));
      return NextResponse.json({ ok: true, load: r.load, proposed: r.proposed, fiche });
    }
    if (action === 'kpis') { // recalcular propuestas de un mes con lo que ya está cargado
      if (!canEditDistributor(w, d!)) return forbidden('You can’t change this distributor.');
      const ym = String(b?.ym || ''); if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(ym)) return NextResponse.json({ error: 'ym must be YYYY-MM.' }, { status: 400 });
      const vals = kpisFor(getData(d!.slug), listSkus(), getParams(d!.slug), ym, listLoads(d!.slug, 500));
      if (vals.length) setValues(d!.slug, ym, vals, by, 'distributor-data', 'pending');
      return NextResponse.json({ ok: true, proposed: vals });
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (e) { return fail(e); }
}
