'use client';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import PageHero from '@/components/PageHero';
import { useUiLang } from '@/lib/uiLang';
import { DistributorsPage, DistDataLoad } from './DistributorsView';
import {
  ORIGINAL, SMJ, WHAT_CHANGED, addMonths, cleanNumber, focus, hasOriginalValues, monthsOfYear, movers, prevActive, round1, scaleText, scoreMonth, trend,
  type Book, type Distributor, type Grade, type Kpi, type KpiResult, type MonthScore, type Person, type Region, type ScRole,
} from '@/lib/scorecard';

/* Distributor Scorecard: la nota mensual de cada distribuidor. Inglés primero (la compañía trabaja en inglés), con español. */

type View = 'company' | 'countries' | 'team' | 'portfolio';
type Tab = 'overview' | 'score' | 'followup';
/** manager = administrador del scorecard; seeAll = ve todos los países; access = puede abrir «People & access». */
type Me = { id: string; name: string; canWrite: boolean; manager: boolean; seeAll?: boolean; lead?: boolean; countries?: string[]; scRole?: ScRole; access?: boolean };
type Summary = { score: number | null; grade: Grade | null; scored: number; total: number };
type Row = { slug: string; name: string; short: string; country: string; city: string; region: string; regionConfirmed: boolean; owner: Person | null; responsible: Person | null; source: string; volume: number; linked: boolean; score: number | null; grade: Grade | null; delta: number | null; filled: number; total: number; pending: number; closed: boolean; orig?: { score: number; grade: Grade | null } | null };
type FromBrain = { id: string; name: string; country: string; city: string; paymentDays: number | null };
type HomeData = { me: Me; ym: string; view: View; rows: Row[]; summary: Summary; company: Summary; unassigned: number; mine: number; regions: Region[]; people: Person[]; fromBrain: FromBrain[] };
type BrainProfile = {
  id: string; title: string; locked: boolean; openUrl: string; country: string; city: string; address: string; market: string;
  paymentTerms: string; paymentDays: number | null; orderFrequency: string; incoterm: string;
  brands: string[]; clients: { id: string; name: string; type: string; channel: boolean; place: string; country: string }[]; people: { id: string; name: string }[]; projects: string[];
  contacts: { name: string; email?: string; phone?: string }[];
  lastEmail: { subject: string; date: string; from: string } | null; nextFollowup: { date: string; action: string } | null;
  notes: string; recent: { date: string; summary: string }[]; tasks: { id: string; title: string; dueDate: string | null; done: boolean }[];
};
type Spot = { name: string; iso: string; lat: number; lon: number; r: number | null };
type MapData = { iso: string | null; country: string; home: (Spot & { label: string }) | null; zones: { name: string; spot: Spot | null }[]; points: { id: string; name: string; kind: 'brand' | 'channel' | 'client'; place: string; spot: Spot | null; url: string | null; ring: boolean }[] };
type TimelineItem = { date: string; kind: 'grade' | 'plan' | 'email' | 'meeting' | 'visit' | 'task' | 'note' | 'followup'; title: string; detail?: string; by?: string; url?: string; upcoming?: boolean; overdue?: boolean; ym?: string; due?: string };
type LogEntry = { at: string; by: string; action: string; ym?: string; kpi?: string; from?: unknown; to?: unknown; src?: string; note?: string };
type DistData = { me: Me; ym: string; distributor: Distributor; book: Book; log: LogEntry[]; canEdit: boolean; rank: number | null; ranked: number; share: number | null; company: Summary; regions: Region[]; people: Person[]; profile: BrainProfile | null; brainOptions: FromBrain[]; planDone: Record<string, boolean>; map: MapData | null; timeline: TimelineItem[]; places: string[] };
type Post = (b: Record<string, unknown>, ok?: string) => Promise<any>;

const card = 'rounded-2xl border border-[#dbe4f3] bg-white p-4 shadow-[0_12px_28px_-18px_rgba(11,31,77,0.22)]';
const btn = 'rounded-xl bg-[#0a3fbf] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#08318f] disabled:opacity-50';
const ghost = 'rounded-xl border border-[#dbe4f3] bg-[#f2f6fd] px-3 py-2 text-sm font-semibold text-[#0a3fbf] hover:bg-[#e8eef9] disabled:opacity-50';
const input = 'w-full rounded-xl border border-[#dbe4f3] bg-white px-3 py-2 text-[15px] text-slate-800 outline-none focus:border-[#0a3fbf]';
const lbl = 'mb-1 block text-xs font-semibold text-slate-600';
const GRADE: Record<Grade, string> = { A: 'bg-[#dee9f9] text-[#1b4e9e]', B: 'bg-[#d9f2e3] text-[#0b7a3b]', C: 'bg-[#fbeecb] text-[#8a5d00]', D: 'bg-[#fadcd9] text-[#b3261e]', F: 'bg-[#fadcd9] text-[#b3261e]' };
const fmt = (n: number | null | undefined) => (n == null ? '–' : String(round1(n)));
const num = (n: number, locale: string) => n.toLocaleString(locale === 'es-PA' ? 'es-PA' : 'en-US');
const unitOf = (k: Kpi) => (k.unit === '%' ? '%' : k.unit === 'days' ? 'days' : 'pts');
const monthName = (ym: string, locale: string, style: 'long' | 'short' = 'long') => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1, 1).toLocaleString(locale, style === 'long' ? { month: 'long', year: 'numeric' } : { month: 'short' });
const kpiName = (id?: string) => SMJ.kpis.find(k => k.id === id)?.name || ORIGINAL.kpis.find(k => k.id === id)?.name || id || '';

function Badge({ g, big }: { g: Grade | null; big?: boolean }) {
  return <span className={`inline-flex items-center justify-center rounded-lg font-bold ${big ? 'h-14 w-14 text-3xl' : 'h-7 min-w-[28px] px-1 text-sm'} ${g ? GRADE[g] : 'bg-slate-100 text-slate-400'}`}>{g || '–'}</span>;
}
function Delta({ d }: { d: number | null }) {
  if (d == null) return <span className="text-slate-400">–</span>;
  return <span className={`font-semibold ${d > 0 ? 'text-emerald-700' : d < 0 ? 'text-rose-700' : 'text-slate-500'}`}>{d > 0 ? '▲ +' : d < 0 ? '▼ ' : '= '}{fmt(d)}</span>;
}
const Chip = ({ children, tone = 'blue' }: { children: React.ReactNode; tone?: 'blue' | 'rose' | 'amber' | 'slate' | 'green' }) => (
  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${{ blue: 'bg-[#f2f6fd] text-[#0a3fbf]', rose: 'bg-rose-100 text-rose-800', amber: 'bg-amber-100 text-amber-800', slate: 'bg-slate-100 text-slate-600', green: 'bg-emerald-100 text-emerald-800' }[tone]}`}>{children}</span>
);

function MonthPicker({ ym, onChange, locale }: { ym: string; onChange: (ym: string) => void; locale: string }) {
  const y = Number(ym.slice(0, 4)), now = new Date().getFullYear();
  const options = [...monthsOfYear(Math.min(y, now) - 1), ...monthsOfYear(Math.min(y, now)), ...(Math.max(y, now) > Math.min(y, now) ? monthsOfYear(Math.max(y, now)) : [])];
  return (
    <div className="flex items-center gap-1.5">
      <button type="button" className={ghost} aria-label="Previous month" onClick={() => onChange(addMonths(ym, -1))}>‹</button>
      <select className="rounded-xl border border-[#dbe4f3] bg-white px-3 py-2 text-sm font-semibold text-slate-800" value={ym} onChange={e => onChange(e.target.value)} aria-label="Month">
        {options.map(m => <option key={m} value={m}>{monthName(m, locale)}</option>)}
      </select>
      <button type="button" className={ghost} aria-label="Next month" onClick={() => onChange(addMonths(ym, 1))}>›</button>
    </div>
  );
}

function setUrl(params: Record<string, string>) {
  try { const u = new URL(window.location.href); u.search = ''; for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v); window.history.replaceState(null, '', u.toString()); } catch {}
}

export default function ScorecardPage() {
  const { L, locale } = useUiLang();
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View | ''>('');
  const [ym, setYm] = useState('');
  const [slug, setSlug] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [structure, setStructure] = useState(false);
  const [access, setAccess] = useState(false);
  const [dists, setDists] = useState(false);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const v = q.get('view'); if (v === 'company' || v === 'countries' || v === 'team' || v === 'portfolio') setView(v); if (v === 'structure') setStructure(true); if (v === 'access') setAccess(true); if (v === 'distributors') setDists(true);
    const m = q.get('ym'); if (m && /^20\d\d-(0[1-9]|1[0-2])$/.test(m)) setYm(m);
    const d = q.get('d'); if (d) setSlug(d);
    const t = q.get('tab'); if (t === 'score' || t === 'followup' || t === 'overview') setTab(t);
    setReady(true);
  }, []);
  useEffect(() => { if (ready) setUrl(slug ? { d: slug, ym, tab: tab === 'overview' ? '' : tab } : structure ? { view: 'structure' } : access ? { view: 'access' } : dists ? { view: 'distributors' } : { view: view || '', ym }); }, [ready, slug, ym, tab, view, structure, access, dists]);

  if (!ready) return <Shell L={L}><p className="text-sm text-slate-500">{L('Cargando…', 'Loading…')}</p></Shell>;
  if (slug) return <DistributorPage slug={slug} ym={ym} setYm={setYm} tab={tab} setTab={setTab} back={() => { setSlug(''); setTab('overview'); }} L={L} locale={locale} />;
  if (structure) return <StructurePage back={() => setStructure(false)} open={s => { setStructure(false); setSlug(s); setTab('overview'); }} L={L} />;
  if (access) return <AccessPage back={() => setAccess(false)} L={L} locale={locale} />;
  if (dists) return <DistributorsPage back={() => setDists(false)} open={s => { setDists(false); setSlug(s); setTab('overview'); }} L={L} locale={locale} />;
  return <HomePage view={view} setView={setView} ym={ym} setYm={setYm} open={(s, t) => { setSlug(s); setTab(t || 'overview'); }} openStructure={() => setStructure(true)} openAccess={() => setAccess(true)} openDists={() => setDists(true)} L={L} locale={locale} />;
}

function Shell({ children, L, compact }: { children: React.ReactNode; L: (es: string, en: string) => string; compact?: boolean }) {
  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 pb-32 pt-4 sm:px-6">
      {!compact && <PageHero title="Distributor Scorecard" subtitle={L('La nota mensual de cada distribuidor: ventas, mercado, operación, comercial y relación.', 'Monthly grade for each distributor: sales, market, operations, commercial and partnership.')} />}
      {children}
    </div>
  );
}

/* ---------------- inicio ---------------- */

function HomePage({ view, setView, ym, setYm, open, openStructure, openAccess, openDists, L, locale }: { view: View | ''; setView: (v: View) => void; ym: string; setYm: (m: string) => void; open: (slug: string, tab?: Tab) => void; openStructure: () => void; openAccess: () => void; openDists: () => void; L: (es: string, en: string) => string; locale: string }) {
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    const q = new URLSearchParams(); if (view) q.set('view', view); if (ym) q.set('ym', ym);
    const r = await fetch(`/api/scorecard?${q}`, { cache: 'no-store' }); const d = await r.json().catch(() => ({}));
    if (!r.ok) { setError(d.error || L('Sin acceso.', 'No access.')); return; }
    setData(d); setError(''); if (!ym) setYm(d.ym); if (!view) setView(d.view);
  }, [view, ym, L, setYm, setView]);
  useEffect(() => { load(); }, [load]);

  if (error) return <Shell L={L}><div className={card}><p className="text-sm text-rose-700">{error}</p></div></Shell>;
  if (!data) return <Shell L={L}><p className="text-sm text-slate-500">{L('Cargando…', 'Loading…')}</p></Shell>;
  const seeAll = data.me.seeAll ?? data.me.manager;
  const views: [View, string][] = [
    ...(seeAll ? [['company', L('Compañía', 'Company')]] as [View, string][] : []),
    ...(data.me.countries?.length ? [['countries', L('Mis países', 'My countries')]] as [View, string][] : []),
    ...(seeAll || data.me.lead ? [['team', L('Mi equipo', 'My team')]] as [View, string][] : []),
    ['portfolio', L('Mi cartera', 'My portfolio')],
  ];
  const maxVol = Math.max(1, ...data.rows.map(r => r.volume));
  const pending = data.rows.reduce((a, r) => a + r.pending, 0);
  const scope = data.view === 'company' ? L('Nota de la compañía', 'Company grade') : data.view === 'countries' ? L('Nota de mis países', 'My countries grade') : data.view === 'team' ? L('Nota de mi equipo', 'My team grade') : L('Nota de mi cartera', 'My portfolio grade');

  return (
    <Shell L={L}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {views.map(([v, label]) => <button key={v} type="button" onClick={() => setView(v)} className={`rounded-full border px-4 py-2 text-sm font-semibold ${data.view === v ? 'border-[#0a3fbf] bg-[#0a3fbf] text-white' : 'border-[#dbe4f3] bg-white text-slate-700'}`}>{label}</button>)}
          <button type="button" onClick={openDists} className="rounded-full border border-[#dbe4f3] bg-white px-4 py-2 text-sm font-semibold text-slate-700">{L('Distribuidores: inventario y pedidos', 'Distributors: stock & orders')}</button>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <MonthPicker ym={data.ym} onChange={setYm} locale={locale} />
          {data.me.canWrite && <a className={ghost} href={`/api/scorecard?template=mine&view=${data.view}&ym=${data.ym}`}>{L('Bajar plantilla', 'Download template')}</a>}
          {data.me.canWrite && <button type="button" className={ghost} onClick={() => setLoading(a => !a)}>{L('Cargar datos', 'Load data')}</button>}
          {data.me.manager && <button type="button" className={ghost} onClick={openStructure}>{L('Estructura', 'Company structure')}</button>}
          {data.me.access && <button type="button" className={ghost} onClick={openAccess}>{L('Personas y acceso', 'People & access')}</button>}
          {data.me.canWrite && <button type="button" className={btn} onClick={() => setAdding(a => !a)}>{L('+ Nuevo distribuidor', '+ New distributor')}</button>}
        </div>
      </div>

      {loading && <LoadPanel ym={data.ym} onDone={() => load()} L={L} locale={locale} />}
      {adding && <NewDistributor regions={data.regions} fromBrain={data.fromBrain || []} L={L} onDone={s => { setAdding(false); open(s); }} onCancel={() => setAdding(false)} />}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className={card}>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{scope} · {L('ponderada por volumen', 'weighted by volume')}</p>
          <div className="mt-2 flex items-center gap-3"><span className="text-3xl font-bold text-slate-900">{fmt(data.summary.score)}</span><Badge g={data.summary.grade} /></div>
          {data.view !== 'company' && <p className="mt-1 text-xs text-slate-500">{L('Compañía', 'Company')}: {fmt(data.company.score)} · {data.company.grade || '–'}</p>}
        </div>
        <div className={card}>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{L('Calificados en', 'Scored in')} {monthName(data.ym, locale)}</p>
          <p className="mt-2 text-3xl font-bold text-slate-900">{data.summary.scored} <span className="text-base font-medium text-slate-500">{L('de', 'of')} {data.summary.total}</span></p>
          {data.me.manager && data.unassigned > 0 && <p className="mt-1 text-xs text-slate-500">{data.unassigned} {L('por asignar', 'unassigned')}</p>}
        </div>
        <div className={card}>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{L('Por aceptar', 'To accept')}</p>
          <p className="mt-2 text-3xl font-bold text-slate-900">{pending}</p>
          {pending > 0 ? <div className="mt-1 flex flex-wrap gap-1.5">{data.rows.filter(r => r.pending > 0).map(r => <button key={r.slug} type="button" className="text-xs font-semibold text-[#0a3fbf]" onClick={() => open(r.slug, 'score')}>{r.short} ({r.pending})</button>)}</div>
            : <p className="mt-1 text-xs text-slate-500">{L('Valores que propone el Cerebro y esperan a una persona.', 'Values the Brain proposes, waiting for a person.')}</p>}
        </div>
      </div>

      <div className={`${card} overflow-x-auto p-0`}>
        {data.rows.length === 0 ? (
          <div className="p-8 text-center">
            <h3 className="text-base font-semibold text-slate-900">{data.view === 'portfolio' ? L('Todavía no tienes distribuidores', 'You have no distributors yet') : L('No hay distribuidores en esta vista', 'No distributors in this view')}</h3>
            <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">{data.view === 'portfolio' ? L('Crea uno con «+ Nuevo distribuidor» o pide a gerencia que te asigne los tuyos.', 'Create one with “+ New distributor” or ask management to assign yours.') : data.view === 'countries' ? L(`Todavía no hay distribuidores en ${data.me.countries?.join(', ')}.`, `There are no distributors in ${data.me.countries?.join(', ')} yet.`) : L('En «Estructura», di quién reporta a quién y qué regiones cubre cada uno para ver la vista de equipo.', 'In “Company structure”, set who reports to whom and which regions each person covers to see the team view.')}</p>
          </div>
        ) : (
          <table className="w-full min-w-[760px] text-sm">
            <thead><tr className="border-b border-[#dbe4f3] text-left text-[11px] uppercase tracking-wide text-slate-500">
              <th className="px-4 py-3">#</th><th className="px-2 py-3">{L('Distribuidor', 'Distributor')}</th><th className="px-2 py-3">{L('Región', 'Region')}</th><th className="px-2 py-3">{L('Dueño', 'Owner')}</th>
              <th className="px-2 py-3 text-right">{L('Volumen del año', 'Volume YTD')}</th><th className="w-28 px-2 py-3" /><th className="px-2 py-3 text-center">{L('Nota', 'Grade')}</th><th className="px-2 py-3 text-right">{L('Tend.', 'Trend')}</th><th className="px-4 py-3 text-right">KPIs</th>
            </tr></thead>
            <tbody>
              {data.rows.map((r, i) => (
                <tr key={r.slug} tabIndex={0} onClick={() => open(r.slug)} onKeyDown={e => { if (e.key === 'Enter') open(r.slug); }} className="cursor-pointer border-b border-[#eef2f9] hover:bg-[#f7f9fe]">
                  <td className="px-4 py-3 text-slate-500">{r.volume ? i + 1 : ''}</td>
                  <td className="px-2 py-3"><p className="font-semibold text-slate-900">{r.name}{r.linked && <span className="ml-1.5 align-middle"><Chip tone="slate">Brain</Chip></span>}</p><p className="text-xs text-slate-500">{[r.city, r.country].filter(Boolean).join(', ')}</p></td>
                  <td className="px-2 py-3 text-slate-700"><p>{r.region || '–'}</p>{r.region && !r.regionConfirmed && <p className="text-[11px] text-amber-700">{L('por confirmar', 'to confirm')}</p>}</td>
                  <td className="px-2 py-3 text-slate-700">{r.owner?.name || <span className="text-amber-700">{L('Por asignar', 'Unassigned')}</span>}</td>
                  <td className="px-2 py-3 text-right tabular-nums text-slate-800">{r.volume ? num(r.volume, locale) : '–'}</td>
                  <td className="px-2 py-3"><div className="h-2 rounded bg-[#c9d8f2]" style={{ width: `${Math.round((r.volume / maxVol) * 100)}%` }} /></td>
                  <td className="px-2 py-3 text-center"><div className="flex items-center justify-center gap-2"><Badge g={r.grade} /><span className="w-10 text-left tabular-nums text-slate-700">{fmt(r.score)}</span></div>{r.orig && <p className="mt-0.5 whitespace-nowrap text-[11px] text-slate-500" title={L('Nota con la fórmula del scorecard original', 'Grade with the original scorecard formula')}>{L('Original', 'Original')} {fmt(r.orig.score)} · {r.orig.grade}</p>}</td>
                  <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums"><Delta d={r.delta} /></td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-500">{r.filled}/{r.total}{r.pending > 0 && <span className="ml-1"><Chip tone="amber">{r.pending}</Chip></span>}{r.closed && <span className="ml-1 text-emerald-700">✓</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="text-xs text-slate-500">{L('Lo que falta cuenta cero hasta que se actualiza. Fórmula SMJ v1: 20 indicadores en 5 grupos.', 'Missing data counts as zero until it is updated. SMJ formula v1: 20 KPIs in 5 groups.')}</p>
    </Shell>
  );
}

function NewDistributor({ regions, fromBrain, L, onDone, onCancel }: { regions: Region[]; fromBrain: FromBrain[]; L: (es: string, en: string) => string; onDone: (slug: string) => void; onCancel: () => void }) {
  const [f, setF] = useState({ name: '', country: '', city: '', region: '', brainId: '' });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr('');
    const r = await fetch('/api/scorecard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create', distributor: f }) });
    const d = await r.json().catch(() => ({})); setBusy(false);
    if (!r.ok) { setErr(d.error || L('No se pudo crear.', 'Could not create.')); return; }
    onDone(d.distributor.slug);
  }
  return (
    <form onSubmit={submit} className={`${card} grid gap-3 sm:grid-cols-4`}>
      {fromBrain.length > 0 && (
        <div className="sm:col-span-4"><label className={lbl} htmlFor="nd-brain">{L('Desde su ficha del Cerebro', 'From its Brain profile')}</label>
          <select id="nd-brain" className={input} value={f.brainId} onChange={e => { const b = fromBrain.find(x => x.id === e.target.value); setF(b ? { ...f, brainId: b.id, name: b.name, country: b.country, city: b.city } : { ...f, brainId: '' }); }}>
            <option value="">{L('— Ninguna: lo escribo yo —', '— None: I will type it —')}</option>
            {fromBrain.map(b => <option key={b.id} value={b.id}>{b.name}{b.country ? ` · ${b.country}` : ''}</option>)}
          </select>
          <p className="mt-1 text-xs text-slate-500">{L('Trae nombre, país, ciudad y plazo de pago, y queda enlazado a la ficha.', 'Brings name, country, city and payment terms, and stays linked to the profile.')}</p>
        </div>
      )}
      <div className="sm:col-span-2"><label className={lbl} htmlFor="nd-name">{L('Nombre', 'Name')}</label><input id="nd-name" className={input} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="MEDIMEX" required /></div>
      <div><label className={lbl} htmlFor="nd-country">{L('País', 'Country')}</label><input id="nd-country" className={input} value={f.country} onChange={e => setF({ ...f, country: e.target.value })} placeholder="Panama" /></div>
      <div><label className={lbl} htmlFor="nd-city">{L('Ciudad', 'City')}</label><input id="nd-city" className={input} value={f.city} onChange={e => setF({ ...f, city: e.target.value })} /></div>
      <div className="sm:col-span-2"><label className={lbl} htmlFor="nd-region">{L('Región', 'Region')}</label>
        <input id="nd-region" className={input} list="nd-regions" value={f.region} onChange={e => setF({ ...f, region: e.target.value })} placeholder={L('Elige o escribe una', 'Pick or type one')} />
        <datalist id="nd-regions">{regions.map(r => <option key={r.id} value={r.name} />)}</datalist>
      </div>
      <div className="flex items-end gap-2 sm:col-span-2">
        <button className={btn} disabled={busy || f.name.trim().length < 2}>{busy ? L('Creando…', 'Creating…') : L('Crear y abrir', 'Create and open')}</button>
        <button type="button" className={ghost} onClick={onCancel}>{L('Cancelar', 'Cancel')}</button>
        {err && <span className="text-sm text-rose-700">{err}</span>}
      </div>
      <p className="text-xs text-slate-500 sm:col-span-4">{L('Quedas como dueño y responsable. Gerencia lo puede reasignar.', 'You become owner and responsible. Management can reassign it.')}</p>
    </form>
  );
}

/* ---------------- Estructura de la empresa (gerencia) ---------------- */

type StRegion = Region & { count: number; covered: string[] };
type StPerson = Person & { role: string; position: string; reportsTo: string | null; regions: string[] };
type StDist = { slug: string; name: string; country: string; city: string; region: string; regionConfirmed: boolean; owner: Person | null; responsible: Person | null; zones: string[] };
type StData = { positions: string[]; regions: StRegion[]; people: StPerson[]; distributors: StDist[] };

function StructurePage({ back, open, L }: { back: () => void; open: (slug: string) => void; L: (es: string, en: string) => string }) {
  const [data, setData] = useState<StData | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch('/api/scorecard?structure=1', { cache: 'no-store' }); const d = await r.json().catch(() => ({}));
    if (!r.ok) { setError(d.error || L('Sin acceso.', 'No access.')); return; } setData(d); setError('');
  }, [L]);
  useEffect(() => { load(); }, [load]);
  const post = useCallback(async (body: Record<string, unknown>, ok?: string) => {
    setBusy(true); setMsg(null);
    const r = await fetch('/api/scorecard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({})); setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: d.error || L('No se pudo guardar.', 'Could not save.') }); return null; }
    if (ok) setMsg({ ok: true, text: ok }); await load(); return d;
  }, [L, load]);
  if (error) return <Shell L={L} compact><button className={ghost} onClick={back}>‹ Scorecard</button><div className={card}><p className="text-sm text-rose-700">{error}</p></div></Shell>;
  if (!data) return <Shell L={L} compact><p className="text-sm text-slate-500">{L('Cargando…', 'Loading…')}</p></Shell>;
  return (
    <Shell L={L} compact>
      <button type="button" className="text-sm font-semibold text-[#0a3fbf]" onClick={back}>‹ {L('Todos los distribuidores', 'All distributors')}</button>
      <div className={card}>
        <h1 className="text-2xl font-bold text-slate-900">{L('Estructura de la empresa', 'Company structure')}</h1>
        <p className="mt-1 text-sm text-slate-600">{L('Regiones, puestos, quién reporta a quién y quién lleva cada distribuidor. Un jefe ve los distribuidores de su gente y de las regiones que cubre; solo gerencia cambia esto.', 'Regions, positions, who reports to whom and who handles each distributor. A boss sees the distributors of their people and of the regions they cover; only management changes this.')}</p>
      </div>
      {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}
      <RegionsCard data={data} post={post} busy={busy} L={L} />
      <PeopleCard data={data} post={post} busy={busy} L={L} />
      <AssignCard data={data} post={post} busy={busy} open={open} L={L} />
    </Shell>
  );
}

function RegionsCard({ data, post, busy, L }: { data: StData; post: Post; busy: boolean; L: (es: string, en: string) => string }) {
  const [name, setName] = useState(''); const [edit, setEdit] = useState<Record<string, string>>({});
  return (
    <section className={card}>
      <h2 className="text-sm font-semibold text-slate-900">{L('Regiones', 'Regions')}</h2>
      <ul className="mt-2 divide-y divide-[#eef2f9]">
        {data.regions.map(r => {
          const v = edit[r.id] ?? r.name; const dirty = v.trim() !== r.name;
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <input className="min-w-[160px] flex-1 rounded-lg border border-[#dbe4f3] px-2 py-1.5" value={v} aria-label={L('Nombre de la región', 'Region name')} onChange={e => setEdit({ ...edit, [r.id]: e.target.value })} />
              {dirty && <button type="button" className={ghost} disabled={busy || v.trim().length < 2} onClick={async () => { if (await post({ action: 'regionSave', id: r.id, name: v }, L('Región renombrada.', 'Region renamed.'))) setEdit({ ...edit, [r.id]: undefined as any }); }}>{L('Guardar', 'Save')}</button>}
              <label className="flex items-center gap-1.5 text-xs text-slate-700"><input type="checkbox" checked={r.confirmed} disabled={busy} onChange={e => post({ action: 'regionSave', id: r.id, confirmed: e.target.checked })} />{L('Confirmada', 'Confirmed')}</label>
              <span className="text-xs text-slate-500">{r.count} {L('distribuidores', 'distributors')}{r.covered.length ? ` · ${L('la cubre', 'covered by')} ${r.covered.join(', ')}` : ''}</span>
              <button type="button" className="ml-auto text-xs font-semibold text-rose-700 disabled:opacity-40" disabled={busy || r.count > 0} title={r.count > 0 ? L('Primero mueve sus distribuidores', 'Move its distributors first') : ''} onClick={() => { if (window.confirm(L(`¿Borrar la región «${r.name}»?`, `Delete the region “${r.name}”?`))) post({ action: 'regionDelete', id: r.id }, L('Región borrada.', 'Region deleted.')); }}>{L('Borrar', 'Delete')}</button>
            </li>
          );
        })}
      </ul>
      <form className="mt-2 flex flex-wrap gap-2" onSubmit={async e => { e.preventDefault(); if (await post({ action: 'region', name }, L('Región creada.', 'Region created.'))) setName(''); }}>
        <input className={`${input} max-w-xs`} value={name} onChange={e => setName(e.target.value)} placeholder={L('Nueva región (por ejemplo, Central America)', 'New region (for example, Central America)')} aria-label={L('Nueva región', 'New region')} />
        <button className={ghost} disabled={busy || name.trim().length < 2}>{L('+ Región', '+ Region')}</button>
      </form>
    </section>
  );
}

function PeopleCard({ data, post, busy, L }: { data: StData; post: Post; busy: boolean; L: (es: string, en: string) => string }) {
  const [edit, setEdit] = useState<Record<string, { position: string; reportsTo: string; regions: string[] }>>({});
  const name = (id: string | null) => data.people.find(p => p.id === id)?.name || '';
  return (
    <section className={card}>
      <h2 className="text-sm font-semibold text-slate-900">{L('Personas', 'People')} <span className="font-normal text-slate-500">· {L('puesto, a quién reporta y regiones que cubre', 'position, who they report to and regions they cover')}</span></h2>
      <datalist id="st-positions">{data.positions.map(x => <option key={x} value={x} />)}</datalist>
      <ul className="mt-2 divide-y divide-[#eef2f9]">
        {data.people.map(p => {
          const e = edit[p.id] || { position: p.position, reportsTo: p.reportsTo || '', regions: p.regions };
          const dirty = e.position !== p.position || (e.reportsTo || null) !== p.reportsTo || e.regions.join('|') !== p.regions.join('|');
          const set = (patch: Partial<typeof e>) => setEdit({ ...edit, [p.id]: { ...e, ...patch } });
          const team = data.people.filter(x => x.reportsTo === p.id).map(x => x.name);
          return (
            <li key={p.id} className="space-y-2 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-[140px] font-semibold text-slate-900">{p.name}</span>{p.role && <Chip tone="slate">{p.role}</Chip>}
                {team.length > 0 && <span className="text-xs text-slate-500">{L('A cargo', 'Team')}: {team.join(', ')}</span>}
              </div>
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <input className="rounded-lg border border-[#dbe4f3] px-2 py-1.5" list="st-positions" value={e.position} onChange={x => set({ position: x.target.value })} placeholder={L('Puesto', 'Position')} aria-label={`${L('Puesto de', 'Position of')} ${p.name}`} />
                <select className="rounded-lg border border-[#dbe4f3] bg-white px-2 py-1.5" value={e.reportsTo} onChange={x => set({ reportsTo: x.target.value })} aria-label={`${L('Jefe de', 'Boss of')} ${p.name}`}>
                  <option value="">{L('Reporta a: nadie', 'Reports to: nobody')}</option>
                  {data.people.filter(x => x.id !== p.id).map(x => <option key={x.id} value={x.id}>{L('Reporta a', 'Reports to')} {x.name}</option>)}
                </select>
                {dirty ? <div className="flex gap-2"><button type="button" className={btn} disabled={busy} onClick={async () => { if (await post({ action: 'person', id: p.id, position: e.position, reportsTo: e.reportsTo || null, regions: e.regions }, `${p.name}: ${L('guardado', 'saved')}.`)) setEdit(({ [p.id]: _, ...rest }) => rest); }}>{L('Guardar', 'Save')}</button><button type="button" className={ghost} onClick={() => setEdit(({ [p.id]: _, ...rest }) => rest)}>{L('Deshacer', 'Undo')}</button></div> : <span className="self-center text-xs text-slate-400">{p.reportsTo ? `↑ ${name(p.reportsTo)}` : ''}</span>}
              </div>
              <div className="flex flex-wrap items-center gap-1.5"><span className="text-xs text-slate-500">{L('Cubre', 'Covers')}:</span>{data.regions.map(r => { const on = e.regions.includes(r.name); return <button key={r.id} type="button" aria-pressed={on} onClick={() => set({ regions: on ? e.regions.filter(x => x !== r.name) : [...e.regions, r.name] })} className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${on ? 'border-[#0a3fbf] bg-[#e8eef9] text-[#0a3fbf]' : 'border-[#dbe4f3] bg-white text-slate-500'}`}>{on ? '✓ ' : ''}{r.name}</button>; })}</div>
            </li>
          );
        })}
      </ul>
      {data.people.length === 0 && <p className="mt-2 text-sm text-slate-500">{L('No hay personas activas. Créalas en Usuarios.', 'There are no active people. Create them in Users.')}</p>}
    </section>
  );
}

function AssignCard({ data, post, busy, open, L }: { data: StData; post: Post; busy: boolean; open: (slug: string) => void; L: (es: string, en: string) => string }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState({ owner: '', responsible: '', region: '' });
  const [only, setOnly] = useState<'all' | 'unassigned'>('all');
  const rows = data.distributors.filter(d => only === 'all' || !d.owner);
  const toggle = (slug: string) => { const n = new Set(picked); if (n.has(slug)) n.delete(slug); else n.add(slug); setPicked(n); };
  const one = (slug: string, patch: Record<string, unknown>) => post({ action: 'bulk', slugs: [slug], ...patch }, L('Guardado.', 'Saved.'));
  const personSel = (value: string, onChange: (v: string) => void, label: string, empty: string) => (
    <select className="w-full rounded-lg border border-[#dbe4f3] bg-white px-2 py-1.5 text-sm" value={value} onChange={e => onChange(e.target.value)} aria-label={label}>
      <option value="">{empty}</option>{data.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
  const unassigned = data.distributors.filter(d => !d.owner).length;
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-slate-900">{L('Quién lleva cada distribuidor', 'Who handles each distributor')}</h2>
        <div className="ml-auto flex gap-1.5">{(['all', 'unassigned'] as const).map(v => <button key={v} type="button" onClick={() => setOnly(v)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${only === v ? 'border-[#0a3fbf] bg-[#0a3fbf] text-white' : 'border-[#dbe4f3] bg-white text-slate-600'}`}>{v === 'all' ? L('Todos', 'All') : `${L('Por asignar', 'Unassigned')} (${unassigned})`}</button>)}</div>
      </div>
      {picked.size > 0 && (
        <div className="mt-3 grid gap-2 rounded-xl border border-[#0a3fbf]/30 bg-[#f2f6fd] p-3 sm:grid-cols-4">
          <p className="text-sm font-semibold text-slate-800 sm:col-span-4">{picked.size} {L('elegidos: cambiar a todos', 'picked: change all of them')}</p>
          {personSel(bulk.owner, v => setBulk({ ...bulk, owner: v }), L('Dueño', 'Owner'), L('Dueño: sin cambio', 'Owner: no change'))}
          {personSel(bulk.responsible, v => setBulk({ ...bulk, responsible: v }), L('Responsable', 'Responsible'), L('Responsable: sin cambio', 'Responsible: no change'))}
          <select className="w-full rounded-lg border border-[#dbe4f3] bg-white px-2 py-1.5 text-sm" value={bulk.region} onChange={e => setBulk({ ...bulk, region: e.target.value })} aria-label={L('Región', 'Region')}><option value="">{L('Región: sin cambio', 'Region: no change')}</option>{data.regions.map(r => <option key={r.id} value={r.name}>{r.name}</option>)}</select>
          <div className="flex gap-2">
            <button type="button" className={btn} disabled={busy || (!bulk.owner && !bulk.responsible && !bulk.region)} onClick={async () => { const r = await post({ action: 'bulk', slugs: [...picked], ...(bulk.owner ? { owner: bulk.owner } : {}), ...(bulk.responsible ? { responsible: bulk.responsible } : {}), ...(bulk.region ? { region: bulk.region } : {}) }); if (r) { setPicked(new Set()); setBulk({ owner: '', responsible: '', region: '' }); } }}>{L('Aplicar', 'Apply')}</button>
            <button type="button" className={ghost} onClick={() => setPicked(new Set())}>{L('Cancelar', 'Cancel')}</button>
          </div>
        </div>
      )}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
            <th className="w-8 py-2"><input type="checkbox" aria-label={L('Elegir todos', 'Pick all')} checked={rows.length > 0 && rows.every(r => picked.has(r.slug))} onChange={e => setPicked(e.target.checked ? new Set(rows.map(r => r.slug)) : new Set())} /></th>
            <th className="py-2">{L('Distribuidor', 'Distributor')}</th><th className="px-2 py-2">{L('Región', 'Region')}</th><th className="px-2 py-2">{L('Dueño', 'Owner')}</th><th className="px-2 py-2">{L('Responsable', 'Responsible')}</th>
          </tr></thead>
          <tbody>
            {rows.map(d => (
              <tr key={d.slug} className="border-t border-[#eef2f9]">
                <td className="py-2"><input type="checkbox" checked={picked.has(d.slug)} onChange={() => toggle(d.slug)} aria-label={d.name} /></td>
                <td className="py-2 pr-2"><button type="button" className="text-left font-semibold text-slate-900 hover:text-[#0a3fbf]" onClick={() => open(d.slug)}>{d.name}</button><p className="text-xs text-slate-500">{[d.city, d.country].filter(Boolean).join(', ')}{d.zones.length ? ` · ${d.zones.join(', ')}` : ''}</p></td>
                <td className="px-2 py-2"><select className="w-full rounded-lg border border-[#dbe4f3] bg-white px-2 py-1.5 text-sm" value={d.region} disabled={busy} onChange={e => one(d.slug, { region: e.target.value })} aria-label={`${L('Región de', 'Region of')} ${d.name}`}><option value="">–</option>{data.regions.map(r => <option key={r.id} value={r.name}>{r.name}</option>)}</select></td>
                <td className="px-2 py-2">{personSel(d.owner?.id || '', v => one(d.slug, { owner: v || null }), `${L('Dueño de', 'Owner of')} ${d.name}`, L('Por asignar', 'Unassigned'))}</td>
                <td className="px-2 py-2">{personSel(d.responsible?.id || '', v => one(d.slug, { responsible: v || null }), `${L('Responsable de', 'Responsible for')} ${d.name}`, '–')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="py-4 text-center text-sm text-slate-500">{L('Todos tienen dueño.', 'All have an owner.')}</p>}
      </div>
    </section>
  );
}

/* ---------------- People & access (administradores del scorecard) ---------------- */

type AcEntry = { role: ScRole; edit?: boolean; countries: string[] };
type AcPerson = { id: string; name: string; appRole: string; explicit: boolean; role: ScRole; edit: boolean; countries: string[]; sees: number; edits: number };
type AcLog = { id: string; at: string; by: string; personName: string; before: AcEntry | null; after: AcEntry | null; undoOf?: string; canUndo: boolean };
type AcData = { me: Me; roles: ScRole[]; people: AcPerson[]; countries: { name: string; count: number }[]; log: AcLog[] };
/** Lo de antes, según el rol de la app (igual que en el servidor). */
const appFallback = (appRole: string): ScRole => (/owner|admin|gerente|manager/i.test(appRole) ? 'admin' : /lectura|read/i.test(appRole) ? 'readonly' : 'territory');

function roleText(r: ScRole, L: (es: string, en: string) => string): string {
  return { admin: L('Admin del scorecard', 'Scorecard admin'), all: L('Ve todo', 'Sees everything'), territory: L('Por territorio', 'By territory'), readonly: L('Solo lectura', 'Read only'), none: L('Sin acceso', 'No access') }[r];
}
function roleHelp(r: ScRole, L: (es: string, en: string) => string): string {
  return {
    admin: L('Ve todos los países y edita todo. Asigna roles, países, estructura y responsables.', 'Sees every country and edits everything. Assigns roles, countries, structure and owners.'),
    all: L('Ve todos los países. Solo mira, salvo que se prenda «También edita».', 'Sees every country. View only, unless “Can also edit” is on.'),
    territory: L('Ve y trabaja sus países, los distribuidores que lleva y, sin editar, los de su gente.', 'Sees and works their countries and the distributors they handle; their people’s, view only.'),
    readonly: L('Ve sus países, sus distribuidores y los de su gente, sin editar.', 'Sees their countries, their distributors and their people’s, without editing.'),
    none: L('No entra al scorecard.', 'Cannot open the scorecard.'),
  }[r];
}
function entryText(e: AcEntry | null, appRole: string | undefined, L: (es: string, en: string) => string): string {
  if (!e) return L('según su rol de la app', 'from their app role') + (appRole ? ` (${roleText(appFallback(appRole), L)})` : '');
  return `${roleText(e.role, L)}${e.role === 'all' && e.edit ? ` + ${L('edita', 'edits')}` : ''}${e.countries.length ? `: ${e.countries.join(', ')}` : ''}`;
}

function AccessPage({ back, L, locale }: { back: () => void; L: (es: string, en: string) => string; locale: string }) {
  const [data, setData] = useState<AcData | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch('/api/scorecard?access=1', { cache: 'no-store' }); const d = await r.json().catch(() => ({}));
    if (!r.ok) { setError(d.error || L('Sin acceso.', 'No access.')); return; } setData(d); setError('');
  }, [L]);
  useEffect(() => { load(); }, [load]);
  const post = useCallback(async (body: Record<string, unknown>, ok?: string) => {
    setBusy(true); setMsg(null);
    const r = await fetch('/api/scorecard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({})); setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: d.error || L('No se pudo guardar.', 'Could not save.') }); return null; }
    if (ok) setMsg({ ok: true, text: ok }); await load(); return d;
  }, [L, load]);
  if (error) return <Shell L={L} compact><button className={ghost} onClick={back}>‹ Scorecard</button><div className={card}><p className="text-sm text-rose-700">{error}</p></div></Shell>;
  if (!data) return <Shell L={L} compact><p className="text-sm text-slate-500">{L('Cargando…', 'Loading…')}</p></Shell>;
  const appRoleOf = (name: string) => data.people.find(p => p.name === name)?.appRole;
  return (
    <Shell L={L} compact>
      <button type="button" className="text-sm font-semibold text-[#0a3fbf]" onClick={back}>‹ {L('Todos los distribuidores', 'All distributors')}</button>
      <div className={card}>
        <h1 className="text-2xl font-bold text-slate-900">{L('Personas y acceso', 'People & access')}</h1>
        <p className="mt-1 text-sm text-slate-600">{L('Quién ve y quién edita en el scorecard. A quien no le pongas un rol aquí, sigue con el de la app. Siempre queda al menos un administrador del scorecard, y cada cambio se puede deshacer abajo.', 'Who sees and who edits in the scorecard. Anyone without a role here keeps the one from their app role. At least one scorecard admin always remains, and every change can be undone below.')}</p>
        <ul className="mt-3 grid gap-1.5 text-xs text-slate-600 sm:grid-cols-2">
          {data.roles.map(r => <li key={r}><b className="text-slate-800">{roleText(r, L)}</b>: {roleHelp(r, L)}</li>)}
        </ul>
      </div>
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}
      <section className={card}>
        <h2 className="text-sm font-semibold text-slate-900">{L('Personas', 'People')}</h2>
        <datalist id="ac-countries">{data.countries.map(c => <option key={c.name} value={c.name} />)}</datalist>
        <ul className="mt-2 divide-y divide-[#eef2f9]">
          {data.people.map(p => <AccessRow key={`${p.id}:${p.explicit}:${p.role}:${p.edit}:${p.countries.join('|')}`} p={p} data={data} post={post} busy={busy} L={L} />)}
        </ul>
        {data.people.length === 0 && <p className="mt-2 text-sm text-slate-500">{L('No hay personas activas. Créalas en Usuarios.', 'There are no active people. Create them in Users.')}</p>}
      </section>
      <section className={card}>
        <h2 className="text-sm font-semibold text-slate-900">{L('Cambios', 'Changes')}</h2>
        {data.log.length === 0 ? <p className="mt-2 text-sm text-slate-500">{L('Todavía no hay cambios.', 'No changes yet.')}</p> : (
          <ul className="mt-2 divide-y divide-[#eef2f9]">
            {data.log.map(e => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="text-xs text-slate-500">{new Date(e.at).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                <span className="text-slate-800"><b>{e.by}</b> {e.undoOf ? L('deshizo un cambio de', 'undid a change for') : L('cambió a', 'changed')} <b>{e.personName}</b>: {entryText(e.before, appRoleOf(e.personName), L)} → {entryText(e.after, appRoleOf(e.personName), L)}</span>
                {e.canUndo && <button type="button" className="ml-auto text-xs font-semibold text-[#0a3fbf] disabled:opacity-40" disabled={busy} onClick={() => post({ action: 'accessUndo', logId: e.id }, L('Cambio deshecho.', 'Change undone.'))}>{L('Deshacer', 'Undo')}</button>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </Shell>
  );
}

function AccessRow({ p, data, post, busy, L }: { p: AcPerson; data: AcData; post: Post; busy: boolean; L: (es: string, en: string) => string }) {
  const start = { role: p.explicit ? p.role : '' as ScRole | '', edit: p.edit, countries: p.countries };
  const [e, setE] = useState(start);
  const [add, setAdd] = useState('');
  const dirty = e.role !== start.role || (e.role === 'all' && e.edit !== start.edit) || ((e.role === 'territory' || e.role === 'readonly') && e.countries.join('|') !== start.countries.join('|'));
  const shown = e.role || appFallback(p.appRole);
  const withCountries = shown === 'territory' || shown === 'readonly';
  const chips = [...data.countries.filter(c => c.count > 0).map(c => c.name), ...e.countries.filter(c => !data.countries.some(x => x.count > 0 && x.name === c))];
  const toggle = (c: string) => setE({ ...e, countries: e.countries.includes(c) ? e.countries.filter(x => x !== c) : [...e.countries, c] });
  const save = () => post({ action: 'access', id: p.id, role: e.role || null, edit: e.edit, countries: e.countries }, `${p.name}: ${L('guardado', 'saved')}.`);
  return (
    <li className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-[140px] font-semibold text-slate-900">{p.name}</span>{p.appRole && <Chip tone="slate">{L('App', 'App')}: {p.appRole}</Chip>}
        <span className="text-xs text-slate-500">{L('Ve', 'Sees')} {p.sees} · {L('edita', 'edits')} {p.edits}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select className="rounded-lg border border-[#dbe4f3] bg-white px-2 py-1.5" value={e.role} disabled={busy} onChange={x => setE({ ...e, role: x.target.value as ScRole | '', edit: false })} aria-label={`${L('Rol del scorecard de', 'Scorecard role of')} ${p.name}`}>
          <option value="">{L('Según su rol de la app', 'From app role')} ({roleText(appFallback(p.appRole), L)})</option>
          {data.roles.map(r => <option key={r} value={r}>{roleText(r, L)}</option>)}
        </select>
        {e.role === 'all' && <label className="flex items-center gap-1.5 text-xs text-slate-700"><input type="checkbox" checked={e.edit} disabled={busy} onChange={x => setE({ ...e, edit: x.target.checked })} />{L('También edita', 'Can also edit')}</label>}
        {dirty && <div className="flex gap-2"><button type="button" className={btn} disabled={busy} onClick={save}>{L('Guardar', 'Save')}</button><button type="button" className={ghost} disabled={busy} onClick={() => setE(start)}>{L('Descartar', 'Discard')}</button></div>}
      </div>
      <p className="text-xs text-slate-500">{roleHelp(shown, L)}</p>
      {withCountries && (e.role ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-500">{L('Países', 'Countries')}:</span>
          {chips.map(c => { const on = e.countries.includes(c); const n = data.countries.find(x => x.name === c)?.count || 0; return <button key={c} type="button" aria-pressed={on} disabled={busy} onClick={() => toggle(c)} className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${on ? 'border-[#0a3fbf] bg-[#e8eef9] text-[#0a3fbf]' : 'border-[#dbe4f3] bg-white text-slate-600'}`}>{c}{n > 0 ? ` · ${n}` : ''}</button>; })}
          <form className="flex gap-1.5" onSubmit={x => { x.preventDefault(); const c = add.trim(); if (c.length >= 2 && !e.countries.includes(c)) setE({ ...e, countries: [...e.countries, c] }); setAdd(''); }}>
            <input className="w-40 rounded-lg border border-[#dbe4f3] px-2 py-1 text-xs" list="ac-countries" value={add} onChange={x => setAdd(x.target.value)} placeholder={L('Otro país', 'Another country')} aria-label={`${L('Agregar país a', 'Add a country for')} ${p.name}`} />
            <button className="text-xs font-semibold text-[#0a3fbf] disabled:opacity-40" disabled={busy || add.trim().length < 2}>{L('+ Agregar', '+ Add')}</button>
          </form>
        </div>
      ) : <p className="text-xs text-slate-500">{L('Para darle países, elige «Por territorio» o «Solo lectura».', 'To give countries, pick “By territory” or “Read only”.')}</p>)}
    </li>
  );
}

/* ---------------- un distribuidor ---------------- */

function DistributorPage({ slug, ym, setYm, tab, setTab, back, L, locale }: { slug: string; ym: string; setYm: (m: string) => void; tab: Tab; setTab: (t: Tab) => void; back: () => void; L: (es: string, en: string) => string; locale: string }) {
  const [data, setData] = useState<DistData | null>(null);
  const [error, setError] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [present, setPresent] = useState(false);
  const [dataLoad, setDataLoad] = useState(false);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ d: slug }); if (ym) q.set('ym', ym);
    const r = await fetch(`/api/scorecard?${q}`, { cache: 'no-store' }); const d = await r.json().catch(() => ({}));
    if (!r.ok) { setError(d.error || L('Sin acceso.', 'No access.')); return; }
    setData(d); setError(''); if (!ym) setYm(d.ym);
  }, [slug, ym, L, setYm]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setEdits({}); setMsg(null); }, [ym, slug]);

  const post = useCallback(async (body: Record<string, unknown>, ok?: string) => {
    setBusy(true); setMsg(null);
    const r = await fetch('/api/scorecard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ d: slug, ym, ...body }) });
    const d = await r.json().catch(() => ({})); setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: d.error || L('No se pudo guardar.', 'Could not save.') }); return null; }
    if (d.fiche) setMsg({ ok: !!d.fiche.ok || d.fiche.why === 'not-linked', text: d.fiche.ok ? L('Mes cerrado. La nota pasó a la ficha del distribuidor en el Cerebro.', 'Month closed. The grade went to the distributor profile in the Brain.') : d.fiche.why === 'not-linked' ? L('Mes cerrado. Este distribuidor no tiene ficha en el Cerebro: la nota queda aquí.', 'Month closed. This distributor has no Brain profile: the grade stays here.') : L('Mes cerrado, pero no se pudo escribir en la ficha del Cerebro.', 'Month closed, but the Brain profile could not be updated.') });
    else if (ok) setMsg({ ok: true, text: ok });
    await load(); return d;
  }, [slug, ym, L, load]);

  // El libro con lo que se está escribiendo, para ver la nota cambiar al teclear.
  const live = useMemo(() => {
    if (!data) return null;
    const book: Book = JSON.parse(JSON.stringify(data.book));
    const m = (book.months[data.ym] = book.months[data.ym] || { values: {} });
    for (const [k, raw] of Object.entries(edits)) {
      const v = cleanNumber(raw);
      if (raw.trim() === '') { if (m.values[k]) m.values[k] = { ...m.values[k], v: null }; }
      else if (v !== null) m.values[k] = { ...(m.values[k] || { src: 'manual', by: '', at: '' }), v, status: 'ok' };
    }
    return book;
  }, [data, edits]);

  if (error) return <Shell L={L} compact><button className={ghost} onClick={back}>‹ {L('Todos los distribuidores', 'All distributors')}</button><div className={card}><p className="text-sm text-rose-700">{error}</p></div></Shell>;
  if (!data || !live) return <Shell L={L} compact><p className="text-sm text-slate-500">{L('Cargando…', 'Loading…')}</p></Shell>;
  const d = data.distributor;
  const ms = scoreMonth(live, data.ym, SMJ, d);
  const saved = scoreMonth(data.book, data.ym, SMJ, d);
  const tr = trend(data.book, data.ym, SMJ, d);
  const orig = hasOriginalValues(data.book, data.ym) ? scoreMonth(data.book, data.ym, ORIGINAL, d) : null;
  const dirty = Object.keys(edits).filter(k => { const c = data.book.months[data.ym]?.values?.[k]; const v = cleanNumber(edits[k]); return (c?.v ?? null) !== v; });
  const tabs: [Tab, string][] = [['overview', 'Overview'], ['score', 'Score'], ['followup', 'Follow-up']];

  return (
    <Shell L={L} compact>
      <button type="button" className="text-sm font-semibold text-[#0a3fbf]" onClick={back}>‹ {L('Todos los distribuidores', 'All distributors')}</button>
      <div className={`${card} flex flex-col gap-4 sm:flex-row sm:items-start`}>
        <div className="min-w-0 sm:flex-1">
          <h1 className="text-2xl font-bold text-slate-900">{d.name}</h1>
          <p className="mt-1 text-sm text-slate-600">{[d.city, d.country].filter(Boolean).join(', ') || L('Sin país', 'No country')}{d.region && <> · {d.region}{!d.regionConfirmed && <span className="text-amber-700"> ({L('por confirmar', 'to confirm')})</span>}</>}</p>
          <Assign data={data} post={post} L={L} />
          <p className="mt-1 text-xs text-slate-500">{SMJ.name}{d.source === 'original' && <> · {L('precargado del scorecard original', 'preloaded from the original scorecard')}</>}</p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <Badge g={saved.grade} big />
          <div><p className="text-3xl font-bold text-slate-900">{fmt(saved.score)}</p><p className="text-xs text-slate-500"><Delta d={tr.delta} />{tr.prev && <> {L('vs', 'vs')} {monthName(tr.prev, locale, 'short')}</>}</p>{orig?.score != null && <p className="text-xs text-slate-500">{L('Fórmula original', 'Original formula')}: {fmt(orig.score)} · {orig.grade}</p>}</div>
          {data.canEdit && <button type="button" className={ghost} onClick={() => setDataLoad(x => !x)}>{L('Cargar datos del distribuidor', 'Load distributor data')}</button>}
          <button type="button" className={btn} onClick={() => setPresent(true)}>Present</button>
        </div>
      </div>
      {dataLoad && <DistDataLoad slug={d.slug} onDone={text => { setDataLoad(false); setMsg({ ok: true, text }); load(); }} L={L} locale={locale} />}

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1 rounded-xl border border-[#dbe4f3] bg-white p-1">
          {tabs.map(([t, label]) => <button key={t} type="button" onClick={() => setTab(t)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab === t ? 'bg-[#0a3fbf] text-white' : 'text-slate-600'}`}>{label}</button>)}
        </div>
        <div className="ml-auto"><MonthPicker ym={data.ym} onChange={m => { if (dirty.length && !window.confirm(L('Hay cambios sin guardar. ¿Cambiar de mes y perderlos?', 'You have unsaved changes. Change month and lose them?'))) return; setYm(m); }} locale={locale} /></div>
      </div>
      {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}

      {tab === 'overview' && <Overview data={data} ms={saved} post={post} busy={busy} L={L} locale={locale} />}
      {tab === 'score' && <ScoreTab data={data} ms={ms} edits={edits} setEdits={setEdits} post={post} reload={load} busy={busy} L={L} locale={locale} />}
      {tab === 'followup' && <FollowUp data={data} post={post} busy={busy} L={L} locale={locale} />}

      {tab === 'score' && data.canEdit && (
        <div className="fixed inset-x-0 bottom-16 z-30 border-t border-[#dbe4f3] bg-white/95 px-4 py-3 backdrop-blur lg:bottom-0 lg:left-64" style={{ paddingBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))' }}>
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3">
            <Badge g={ms.grade} /><span className="text-2xl font-bold tabular-nums text-slate-900">{fmt(ms.score)}</span>
            <span className="text-xs text-slate-500">{ms.filled}/{ms.total} KPIs · {L('cobertura', 'coverage')} {fmt(ms.coverage)}%{ms.bonus ? ` · ${L('bono', 'bonus')} ${ms.bonus > 0 ? '+' : ''}${ms.bonus}` : ''}</span>
            <div className="ml-auto flex gap-2">
              {dirty.length > 0 && <button type="button" className={ghost} disabled={busy} onClick={() => setEdits({})}>{L('Descartar', 'Discard')}</button>}
              <button type="button" className={btn} disabled={busy || !dirty.length || saved.closed} onClick={async () => { if (await post({ action: 'values', values: dirty.map(k => ({ kpi: k, v: edits[k] })) }, L('Guardado.', 'Saved.'))) setEdits({}); }}>{L('Guardar', 'Save')}{dirty.length ? ` (${dirty.length})` : ''}</button>
            </div>
          </div>
        </div>
      )}
      {present && <Present data={data} ms={saved} orig={orig} onClose={() => setPresent(false)} L={L} locale={locale} />}
    </Shell>
  );
}

function Assign({ data, post, L }: { data: DistData; post: (b: Record<string, unknown>, ok?: string) => Promise<boolean>; L: (es: string, en: string) => string }) {
  const d = data.distributor;
  if (!data.me.manager) return <p className="mt-1 text-sm text-slate-700">{L('Dueño', 'Owner')}: <b>{d.owner?.name || L('Por asignar', 'Unassigned')}</b> · {L('Responsable', 'Responsible')}: <b>{d.responsible?.name || '–'}</b></p>;
  const sel = (value: string, onChange: (v: string) => void, id: string) => (
    <select id={id} className="rounded-lg border border-[#dbe4f3] bg-white px-2 py-1 text-sm" value={value} onChange={e => onChange(e.target.value)}>
      <option value="">{L('Por asignar', 'Unassigned')}</option>
      {data.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
  const owner = d.owner?.id || '', resp = d.responsible?.id || '';
  return (
    <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-slate-700">
      <label htmlFor="as-owner">{L('Dueño', 'Owner')}</label>{sel(owner, v => post({ action: 'assign', owner: v || null, responsible: resp || (v || null) }, L('Asignado.', 'Assigned.')), 'as-owner')}
      <label htmlFor="as-resp">{L('Responsable', 'Responsible')}</label>{sel(resp, v => post({ action: 'assign', owner: owner || null, responsible: v || null }, L('Asignado.', 'Assigned.')), 'as-resp')}
    </div>
  );
}

/* ---------------- Overview ---------------- */

function Overview({ data, ms, post, busy, L, locale }: { data: DistData; ms: MonthScore; post: Post; busy: boolean; L: (es: string, en: string) => string; locale: string }) {
  const d = data.distributor; const year = data.ym.slice(0, 4);
  const p = prevActive(data.book, data.ym);
  const mv = p ? movers(ms, scoreMonth(data.book, p, SMJ, d)) : [];
  const fo = focus(ms);
  const tiles: [string, string][] = [
    [L(`Volumen ${year} a la fecha`, `Volume ${year} YTD`), d.volume?.[year] ? num(d.volume[year], locale) : '–'],
    [L('Puesto por volumen', 'Rank by volume'), data.rank ? `#${data.rank} ${L('de', 'of')} ${data.ranked}` : '–'],
    [L('Del volumen de la compañía', 'Of company volume'), data.share != null ? `${data.share}%` : '–'],
    [L('Plazo de pago', 'Payment terms'), d.paymentTerms != null ? `${d.paymentTerms} ${L('días', 'days')}` : L('Sin dato', 'Not set')],
  ];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">{tiles.map(([k, v]) => <div key={k} className={card}><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{k}</p><p className="mt-2 text-xl font-bold text-slate-900">{v}</p></div>)}</div>
      <BrainCard data={data} post={post} busy={busy} L={L} locale={locale} />
      <DistributorMap data={data} post={post} busy={busy} L={L} />
      {!ms.active && <div className={`${card} text-sm text-slate-600`}>{L('Este mes todavía no tiene valores. Ve a Score para cargarlos.', 'This month has no values yet. Go to Score to enter them.')}</div>}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={card}>
          <h3 className="mb-3 text-sm font-semibold text-slate-900">{L('Grupos', 'Groups')} <span className="font-normal text-slate-500">· {monthName(data.ym, locale)}</span></h3>
          <div className="space-y-3">
            {ms.groups.map(g => (
              <div key={g.g.id}>
                <div className="flex items-baseline gap-2 text-sm"><span className="font-semibold text-slate-800">{g.g.name}</span><span className="text-xs text-slate-500">{g.g.w}%</span><span className="ml-auto tabular-nums font-semibold text-slate-800">{fmt(g.score)}</span><Badge g={g.grade} /></div>
                <p className="text-xs text-slate-500">{g.g.line}</p>
                <div className="mt-1 h-2 overflow-hidden rounded bg-slate-100"><div className="h-full rounded bg-[#0a3fbf]" style={{ width: `${g.score ?? 0}%` }} /></div>
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-4">
          <div className={card}>
            <h3 className="mb-2 text-sm font-semibold text-slate-900">Focus of the month</h3>
            {!ms.active ? <p className="text-sm text-slate-500">–</p> : fo.length === 0 ? <p className="text-sm text-slate-600">{L('Todo en A este mes.', 'Everything at A this month.')}</p> : (
              <ol className="space-y-2 text-sm">
                {fo.map((f, i) => <li key={f.k.id} className="flex gap-2"><span className="font-semibold text-slate-500">{i + 1}.</span><span className="text-slate-800"><b>{f.k.name}</b>: {f.reason === 'missing' ? L('falta el dato (cuenta cero)', 'no data yet (counts zero)') : `${L('letra', 'grade')} ${f.grade} (${fmt(f.v)} ${unitOf(f.k)})`} <span className="text-xs text-slate-500">−{fmt(f.lost)} pts</span></span></li>)}
              </ol>
            )}
          </div>
          <div className={card}>
            <h3 className="mb-2 text-sm font-semibold text-slate-900">{L('Qué subió y qué bajó', 'What moved')} {p && <span className="font-normal text-slate-500">· {L('vs', 'vs')} {monthName(p, locale, 'short')}</span>}</h3>
            {!p ? <p className="text-sm text-slate-500">{L('Hace falta otro mes con nota.', 'Needs another scored month.')}</p> : mv.length === 0 ? <p className="text-sm text-slate-500">{L('Ningún indicador cambió de letra.', 'No KPI changed grade.')}</p> : (
              <ul className="space-y-1 text-sm">{mv.slice(0, 6).map(m => <li key={m.k.id} className="flex justify-between gap-2"><span className="text-slate-800">{m.k.name}</span><span className={m.delta > 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-rose-700'}>{m.from} → {m.to}</span></li>)}</ul>
            )}
          </div>
          <div className={`${card} text-sm text-slate-600`}>{L('Compañía', 'Company')}: <b>{fmt(data.company.score)} · {data.company.grade || '–'}</b> <span className="text-xs text-slate-500">({data.company.scored} {L('de', 'of')} {data.company.total} {L('calificados', 'scored')})</span></div>
        </div>
      </div>
      <div className={card}><h3 className="mb-2 text-sm font-semibold text-slate-900">{L('Nota por mes', 'Grade by month')} <span className="font-normal text-slate-500">· {year}</span></h3><TrendChart book={data.book} d={d} year={Number(year)} locale={locale} /></div>
    </div>
  );
}

function TrendChart({ book, d, year, locale }: { book: Book; d: Distributor; year: number; locale: string }) {
  const W = 640, H = 200, Lp = 34, R = 12, T = 12, B = 26, iw = W - Lp - R, ih = H - T - B;
  const months = monthsOfYear(year);
  const pts = months.map((m, i) => ({ m, i, s: scoreMonth(book, m, SMJ, d).score })).filter(p => p.s !== null) as { m: string; i: number; s: number }[];
  const x = (i: number) => Lp + (iw * i) / 11, y = (v: number) => T + ih * (1 - v / 100);
  const path = pts.map((p, j) => `${j ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.s).toFixed(1)}`).join('');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="Grade by month">
      {[0, 40, 55, 70, 85, 100].map(v => <g key={v}><line x1={Lp} x2={W - R} y1={y(v)} y2={y(v)} stroke={v && v < 100 ? '#c9d8f2' : '#e5ebf5'} strokeDasharray={v && v < 100 ? '3 4' : undefined} /><text x={Lp - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="#7a8aa3">{v}</text></g>)}
      {[['A', 85], ['B', 70], ['C', 55], ['D', 40]].map(([g, v]) => <text key={g} x={W - R - 2} y={y(v as number) - 3} textAnchor="end" fontSize="9.5" fontWeight="700" fill="#7a8aa3">{g} {v}+</text>)}
      {months.map((m, i) => <text key={m} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill="#7a8aa3">{monthName(m, locale, 'short').slice(0, 3)}</text>)}
      {pts.length > 1 && <path d={path} fill="none" stroke="#0a3fbf" strokeWidth="2.25" strokeLinejoin="round" />}
      {pts.map(p => <g key={p.m}><circle cx={x(p.i)} cy={y(p.s)} r="4" fill="#fff" stroke="#0a3fbf" strokeWidth="2" /><text x={x(p.i)} y={y(p.s) - 9} textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#0b1f4d">{fmt(p.s)}</text></g>)}
      {!pts.length && <text x={W / 2} y={H / 2} textAnchor="middle" fontSize="12" fill="#7a8aa3">–</text>}
    </svg>
  );
}

/* ---------------- Propuestas por aceptar ---------------- */

function Proposals({ data, post, busy, L }: { data: DistData; post: Post; busy: boolean; L: (es: string, en: string) => string }) {
  const m = data.book.months[data.ym];
  const list = Object.entries(m?.pending || {});
  if (!list.length) return null;
  return (
    <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold text-amber-900">{L(`Se proponen ${list.length} valores`, `${list.length} proposed values`)}</h3>
        <span className="text-xs text-amber-800">{L('No cuentan en la nota hasta que los aceptas.', 'They don’t count until you accept them.')}</span>
        {data.canEdit && <span className="ml-auto flex gap-2"><button type="button" className={btn} disabled={busy} onClick={() => post({ action: 'accept' }, L('Aceptados.', 'Accepted.'))}>{L('Aceptar todos', 'Accept all')}</button><button type="button" className={ghost} disabled={busy} onClick={() => post({ action: 'reject' }, L('Rechazados.', 'Rejected.'))}>{L('Rechazar todos', 'Reject all')}</button></span>}
      </div>
      <ul className="mt-2 divide-y divide-amber-200 text-sm">
        {list.map(([k, c]) => (
          <li key={k} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <span className="min-w-0 flex-1 font-semibold text-slate-800">{kpiName(k)}</span>
            <span className="font-mono text-slate-500">{fmt(m?.values?.[k]?.v ?? null)}</span><span className="text-slate-400">→</span><span className="font-mono font-semibold text-slate-900">{fmt(c.v)}</span>
            <span className="text-xs text-slate-600">{c.src} · {c.by}{c.note ? ` · “${c.note}”` : ''}</span>
            {data.canEdit && <span className="flex gap-2 text-xs font-semibold"><button type="button" className="text-emerald-700" disabled={busy} onClick={() => post({ action: 'accept', kpis: [k] }, L('Aceptado.', 'Accepted.'))}>{L('Aceptar', 'Accept')}</button><button type="button" className="text-rose-700" disabled={busy} onClick={() => post({ action: 'reject', kpis: [k] }, L('Rechazado.', 'Rejected.'))}>{L('Rechazar', 'Reject')}</button></span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------------- Cargar datos ---------------- */

type Change = { slug: string; name: string; ym: string; kpi: string; kpiName: string; unit: string; from: number | null; to: number | null; row?: number };
type PreviewData = { previewId: string; preview: { changes: Change[]; unchanged: number; problems: { row?: number; text: string }[]; distributors: number; months: string[] }; columns?: { index: number; header: string; target: string }[]; usedModel?: boolean };
type LoadMode = 'line' | 'paste' | 'file' | 'photo';
const TARGETS: [string, string][] = [['ignore', '— ignore —'], ['distributor', 'Distributor'], ['month', 'Month'], ...[...SMJ.kpis, ORIGINAL.kpis.find(k => k.id === 'pay')!].map(k => [`kpi:${k.id}`, k.name] as [string, string])];
const toBase64 = (blob: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).replace(/^data:[^;]*;base64,/, '')); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
async function shrinkPhoto(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 400_000) return file;
  try { const bmp = await createImageBitmap(file); const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height)); const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height); const out: Blob | null = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85)); return out && out.size < file.size ? out : file; } catch { return file; }
}

function LoadPanel({ d, ym, onDone, L, locale }: { d?: string; ym: string; onDone: () => void; L: (es: string, en: string) => string; locale: string }) {
  const modes: [LoadMode, string][] = d ? [['line', L('Dile al Cerebro', 'Tell the Brain')], ['paste', L('Pegar de Excel', 'Paste from Excel')], ['file', L('Subir Excel o CSV', 'Upload Excel or CSV')], ['photo', L('Foto', 'Photo')]] : [['paste', L('Pegar de Excel', 'Paste from Excel')], ['file', L('Subir Excel o CSV', 'Upload Excel or CSV')]];
  const [mode, setMode] = useState<LoadMode>(modes[0][0]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pv, setPv] = useState<PreviewData | null>(null);
  const [req, setReq] = useState<Record<string, unknown> | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const reset = () => { setPv(null); setReq(null); setMapping({}); };
  async function preview(body: Record<string, unknown>) {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch('/api/scorecard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'loadPreview', d, ym, ...body }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg({ ok: false, text: j.error || L('No se pudo leer.', 'Could not read it.') }); setPv(null); return; }
      setPv(j); setReq(body);
    } finally { setBusy(false); }
  }
  async function apply() {
    if (!pv) return; setBusy(true);
    const r = await fetch('/api/scorecard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'loadApply', previewId: pv.previewId }) });
    const j = await r.json().catch(() => ({})); setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: j.error || L('No se pudo guardar.', 'Could not save.') }); return; }
    setMsg({ ok: true, text: L(`Cargados ${j.saved} valores.`, `Loaded ${j.saved} values.`) }); reset(); setText(''); onDone();
  }
  const remap = (index: number, target: string) => { const m = { ...mapping, ...Object.fromEntries((pv?.columns || []).map(c => [String(c.index), mapping[String(c.index)] || c.target])), [String(index)]: target }; setMapping(m); if (req) preview({ ...req, mapping: m }); };
  const ch = pv?.preview.changes || [];
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-2 text-sm font-semibold text-slate-900">{L('Cargar datos', 'Load data')}</h3>
        {modes.map(([m, label]) => <button key={m} type="button" onClick={() => { setMode(m); reset(); setMsg(null); }} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${mode === m ? 'border-[#0a3fbf] bg-[#0a3fbf] text-white' : 'border-[#dbe4f3] bg-white text-slate-700'}`}>{label}</button>)}
        <span className="ml-auto flex flex-wrap gap-3 text-xs font-semibold">
          <a className="text-[#0a3fbf]" href={`/api/scorecard?template=mine&view=portfolio&ym=${ym}`}>{L('Bajar plantilla', 'Download template')}</a>
          {d && <a className="text-[#0a3fbf]" href={`/api/scorecard?template=distributor&d=${d}&ym=${ym}`}>{L('Plantilla para el distribuidor', 'Template for the distributor')}</a>}
        </span>
      </div>
      <div className="mt-3">
        {mode === 'line' && (
          <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); preview({ source: 'line', text }); }}>
            <input className={`${input} min-w-[240px] flex-1`} value={text} onChange={e => setText(e.target.value)} aria-label="Tell the Brain" placeholder={L('Ej.: noviembre: 96% de la meta, paga a 38 días, corrige reclamos a 1.5', 'E.g. November: 96% of target, pays in 38 days, change claims to 1.5')} />
            <button className={btn} disabled={busy || text.trim().length < 3}>{busy ? L('Leyendo…', 'Reading…') : L('Ver qué carga', 'See what it loads')}</button>
          </form>
        )}
        {mode === 'paste' && (
          <div className="space-y-2">
            <textarea className={`${input} h-28 font-mono text-xs`} value={text} onChange={e => setText(e.target.value)} aria-label="Paste" placeholder={L('Copia las celdas en Excel (con los encabezados) y pégalas aquí.', 'Copy the cells in Excel (with the headers) and paste them here.')} />
            <button type="button" className={btn} disabled={busy || !text.trim()} onClick={() => preview({ source: 'paste', text })}>{busy ? L('Leyendo…', 'Reading…') : L('Ver qué carga', 'See what it loads')}</button>
          </div>
        )}
        {mode === 'file' && (
          <label className="flex cursor-pointer flex-wrap items-center gap-3 text-sm text-slate-700">
            <input type="file" accept=".xlsx,.csv,text/csv" className="text-sm" disabled={busy} onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; if (f.size > 15 * 1024 * 1024) { setMsg({ ok: false, text: L('El archivo pasa de 15 MB.', 'The file is larger than 15 MB.') }); return; } preview({ source: 'file', file: await toBase64(f), fileName: f.name }); }} />
            <span className="text-xs text-slate-500">{L('La plantilla, o cualquier Excel o CSV con encabezados.', 'The template, or any Excel or CSV with headers.')}</span>
          </label>
        )}
        {mode === 'photo' && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <input className={`${input} min-w-[200px] flex-1`} value={text} onChange={e => setText(e.target.value)} placeholder={L('Nota opcional (por ejemplo, «es el reporte de noviembre»)', 'Optional note (for example, “this is the November report”)')} aria-label="Note" />
            <label className={`${btn} cursor-pointer`}>{busy ? L('Leyendo…', 'Reading…') : L('Elegir foto', 'Choose photo')}<input type="file" accept="image/*" className="hidden" disabled={busy} onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; preview({ source: 'photo', image: await toBase64(await shrinkPhoto(f)), text }); }} /></label>
            <span className="w-full text-xs text-slate-500">{L('El Cerebro lee la foto una vez. Revisa cada valor antes de cargar.', 'The Brain reads the photo once. Check each value before loading.')}</span>
          </div>
        )}
      </div>
      {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}
      {pv && (
        <div className="mt-4 space-y-3 border-t border-[#eef2f9] pt-3">
          {!!pv.columns?.length && (
            <details className="text-xs" open={!ch.length}>
              <summary className="cursor-pointer font-semibold text-slate-700">{L('Qué es cada columna', 'What each column is')}</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">{pv.columns.map(c => <label key={c.index} className="flex items-center gap-2"><span className="w-32 truncate text-slate-600" title={c.header}>{c.header || `#${c.index + 1}`}</span><select className="min-w-0 flex-1 rounded-lg border border-[#dbe4f3] bg-white px-2 py-1" value={mapping[String(c.index)] || c.target} onChange={e => remap(c.index, e.target.value)}>{TARGETS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>)}</div>
              <p className="mt-1 text-slate-500">{L('La app recuerda lo que elijas para la próxima vez.', 'The app remembers your choice for next time.')}</p>
            </details>
          )}
          <p className="text-sm font-semibold text-slate-900">{ch.length ? L(`Esto voy a cargar: ${ch.length} valores`, `This is what will load: ${ch.length} values`) : L('No hay nada nuevo que cargar.', 'There is nothing new to load.')}{pv.preview.unchanged ? <span className="font-normal text-slate-500"> · {pv.preview.unchanged} {L('ya estaban igual', 'already the same')}</span> : null}{pv.usedModel && <span className="font-normal text-slate-500"> · {L('leído por el Cerebro', 'read by the Brain')}</span>}</p>
          {ch.length > 0 && (
            <div className="max-h-80 overflow-auto rounded-xl border border-[#eef2f9]">
              <table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500"><th className="px-3 py-2">{L('Distribuidor', 'Distributor')}</th><th className="px-2 py-2">{L('Mes', 'Month')}</th><th className="px-2 py-2">KPI</th><th className="px-2 py-2 text-right">{L('Ahora', 'Now')}</th><th className="px-3 py-2 text-right">{L('Nuevo', 'New')}</th></tr></thead>
                <tbody>{ch.map((c, i) => <tr key={i} className="border-t border-[#eef2f9]"><td className="px-3 py-1.5 text-slate-800">{c.name}</td><td className="px-2 py-1.5 text-slate-600">{monthName(c.ym, locale, 'short')} {c.ym.slice(0, 4)}</td><td className="px-2 py-1.5 text-slate-800">{c.kpiName}</td><td className="px-2 py-1.5 text-right font-mono text-slate-500">{fmt(c.from)}</td><td className="px-3 py-1.5 text-right font-mono font-semibold text-slate-900">{fmt(c.to)}</td></tr>)}</tbody></table>
            </div>
          )}
          {pv.preview.problems.length > 0 && <ul className="space-y-1 text-xs text-amber-800">{pv.preview.problems.map((p, i) => <li key={i}>⚠ {p.row ? `${L('Fila', 'Row')} ${p.row}: ` : ''}{p.text}</li>)}</ul>}
          <div className="flex gap-2">
            <button type="button" className={btn} disabled={busy || !ch.length} onClick={apply}>{L(`Cargar ${ch.length} valores`, `Load ${ch.length} values`)}</button>
            <button type="button" className={ghost} onClick={reset}>{L('Cancelar', 'Cancel')}</button>
          </div>
        </div>
      )}
    </section>
  );
}

/* ---------------- Ficha del Cerebro ---------------- */

function BrainCard({ data, post, busy, L, locale }: { data: DistData; post: Post; busy: boolean; L: (es: string, en: string) => string; locale: string }) {
  const p = data.profile; const [pick, setPick] = useState(''); const [showClients, setShowClients] = useState(false);
  const h = <h3 className="text-sm font-semibold text-slate-900">{L('Ficha en el Cerebro', 'Brain profile')}</h3>;
  if (!p) return (
    <div className={card}>
      {h}
      <p className="mt-1 text-sm text-slate-600">{L('Este distribuidor todavía no está enlazado a una ficha del Cerebro. Al enlazarlo se ven aquí sus marcas, clientes, contacto y seguimiento, y la nota de cada mes cerrado pasa a su ficha.', 'This distributor is not linked to a Brain profile yet. Once linked, its brands, clients, contact and follow-up show here, and each closed month’s grade goes to its profile.')}</p>
      {data.canEdit && data.brainOptions.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <select className="rounded-xl border border-[#dbe4f3] bg-white px-3 py-2 text-sm" value={pick} onChange={e => setPick(e.target.value)} aria-label="Brain profile">
            <option value="">{L('Elige su ficha', 'Pick its profile')}</option>
            {data.brainOptions.map(b => <option key={b.id} value={b.id}>{b.name}{b.country ? ` · ${b.country}` : ''}</option>)}
          </select>
          <button type="button" className={ghost} disabled={!pick || busy} onClick={() => post({ action: 'link', brainId: pick }, L('Enlazado a su ficha.', 'Linked to its profile.'))}>{L('Enlazar', 'Link')}</button>
        </div>
      )}
    </div>
  );
  if (p.locked) return <div className={card}>{h}<p className="mt-1 text-sm text-slate-600">🔒 {L('Su ficha en el Cerebro es privada.', 'Its Brain profile is private.')}</p></div>;
  const openTasks = p.tasks.filter(t => !t.done);
  const clients = p.clients.filter(c => !c.channel), channels = p.clients.filter(c => c.channel);
  const date = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '');
  const where = [p.city.split(/\s*\/\s*/)[0], p.country].filter(Boolean).join(', ');
  const pay = p.paymentDays != null ? `${p.paymentDays} ${L('días', 'days')}` : p.paymentTerms.slice(0, 40);
  const contact = p.contacts[0];
  const Fact = ({ k, children }: { k: string; children: React.ReactNode }) => <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{k}</p><div className="mt-0.5 text-sm text-slate-800">{children}</div></div>;
  const more = !!(p.address || p.market || p.orderFrequency || p.incoterm || p.people.length || p.projects.length || p.lastEmail || p.notes || (contact && p.contacts.length > 1));
  return (
    <div className={card}>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">{h}<a href={p.openUrl} className="ml-auto text-sm font-semibold text-[#0a3fbf]">{L('Abrir en el Cerebro', 'Open in the Brain')} →</a></div>
      <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Fact k={L('Dónde', 'Where')}>{where || '–'}</Fact>
        <Fact k={L('Plazo de pago', 'Payment terms')}>{pay || '–'}</Fact>
        <Fact k={L('Marcas', 'Brands')}><div className="flex flex-wrap gap-1">{p.brands.length ? <>{p.brands.slice(0, 5).map(b => <Chip key={b}>{b}</Chip>)}{p.brands.length > 5 && <Chip tone="slate">+{p.brands.length - 5}</Chip>}</> : <span className="text-slate-500">–</span>}</div></Fact>
        <Fact k={L('Clientes activos', 'Active clients')}>
          {p.clients.length ? <button type="button" className="font-semibold text-[#0a3fbf]" aria-expanded={showClients} onClick={() => setShowClients(x => !x)}>{clients.length}{channels.length > 0 && <span className="font-normal text-slate-600"> · {channels.length} {L(channels.length === 1 ? 'canal' : 'canales', channels.length === 1 ? 'channel' : 'channels')}</span>} {showClients ? '▴' : '▾'}</button> : <span className="text-slate-500">{L('Ninguno en la ficha', 'None in the profile')}</span>}
        </Fact>
      </div>
      {showClients && p.clients.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5 rounded-xl bg-[#f7f9fe] p-2">
          {p.clients.map(c => <a key={c.id} href={`/cerebro?node=${encodeURIComponent(c.id)}`} className="rounded-full border border-[#dbe4f3] bg-white px-2.5 py-1 text-xs text-slate-700 hover:border-[#0a3fbf]">{c.name}{c.channel && <span className="text-slate-400"> · {L('canal', 'channel')}</span>}</a>)}
        </div>
      )}
      <div className="mt-3 grid gap-x-6 gap-y-3 border-t border-[#eef2f9] pt-3 sm:grid-cols-2">
        <Fact k={L('Contacto principal', 'Main contact')}>{contact ? <p className="truncate"><b>{contact.name}</b>{contact.email && <span className="select-all text-slate-600"> · {contact.email}</span>}{contact.phone && <span className="select-all text-slate-600"> · {contact.phone}</span>}</p> : <span className="text-slate-500">–</span>}</Fact>
        <Fact k={L('Próximo seguimiento', 'Next follow-up')}>{p.nextFollowup ? <p className="truncate" title={p.nextFollowup.action}><b className="text-[#0a3fbf]">{date(p.nextFollowup.date)}</b> · {p.nextFollowup.action || L('Seguimiento', 'Follow-up')}</p> : <span className="text-slate-500">–</span>}</Fact>
        <Fact k={L('Lo último', 'Latest')}>{p.recent.length ? p.recent.slice(0, 2).map((r, i) => <p key={i} className="truncate" title={r.summary}><span className="text-slate-500">{date(r.date)}</span> · {r.summary}</p>) : <span className="text-slate-500">–</span>}</Fact>
        <Fact k={L('Tareas abiertas', 'Open tasks')}>{openTasks.length ? <a href="/tasks" className="font-semibold text-[#0a3fbf]">{openTasks.length} {L(openTasks.length === 1 ? 'abierta' : 'abiertas', 'open')} →</a> : <span className="text-slate-500">{L('Ninguna', 'None')}</span>}</Fact>
      </div>
      {more && (
        <details className="mt-3 border-t border-[#eef2f9] pt-2 text-sm">
          <summary className="cursor-pointer text-xs font-semibold text-slate-500">{L('Más de la ficha', 'More from the profile')}</summary>
          <div className="mt-2 space-y-1 text-xs text-slate-600">
            {p.address && <p>{L('Dirección', 'Address')}: {p.address}</p>}
            {p.market && <p>{L('Mercado', 'Market')}: {p.market}</p>}
            {(p.orderFrequency || p.incoterm) && <p>{[p.orderFrequency && `${L('Pedidos', 'Orders')}: ${p.orderFrequency}`, p.incoterm && `Incoterm: ${p.incoterm}`].filter(Boolean).join(' · ')}</p>}
            {p.contacts.length > 1 && <p>{L('Otros contactos', 'Other contacts')}: {p.contacts.slice(1).map(c => c.name).join(', ')}</p>}
            {p.people.length > 0 && <p>{L('Con quién coordina', 'Works with')}: {p.people.map(x => x.name).join(', ')}</p>}
            {p.projects.length > 0 && <p>{L('Proyectos', 'Projects')}: {p.projects.join(', ')}</p>}
            {p.lastEmail && <p>{L('Último correo', 'Last email')} {date(p.lastEmail.date)}: {p.lastEmail.subject}</p>}
            {p.notes && <p className="line-clamp-4">{p.notes}</p>}
          </div>
        </details>
      )}
    </div>
  );
}

/* ---------------- Mapa liviano ---------------- */

type Shape = { name: string; box: [number, number, number, number]; rings: number[][] };
type Ring = { pts: number[]; box: [number, number, number, number] };
let SHAPES: Promise<Record<string, { name: string; box: [number, number, number, number]; rings: Ring[] }>> | null = null;
/** Las siluetas (Natural Earth) se bajan una sola vez, y solo cuando se abre un mapa. */
function loadShapes() {
  SHAPES ??= import('@/lib/geoShapes.json').then(mod => {
    const raw = ((mod as any).default || mod) as Record<string, Shape>;
    const out: Record<string, { name: string; box: [number, number, number, number]; rings: Ring[] }> = {};
    for (const [iso, sh] of Object.entries(raw)) out[iso] = { name: sh.name, box: sh.box, rings: sh.rings.map(pts => { let a = 180, b = 90, c = -180, d = -90; for (let i = 0; i < pts.length; i += 2) { a = Math.min(a, pts[i]); c = Math.max(c, pts[i]); b = Math.min(b, pts[i + 1]); d = Math.max(d, pts[i + 1]); } return { pts, box: [a, b, c, d] as [number, number, number, number] }; }) };
    return out;
  });
  return SHAPES;
}

function DistributorMap({ data, post, busy, L }: { data: DistData; post: Post; busy: boolean; L: (es: string, en: string) => string }) {
  const m = data.map;
  const [shapes, setShapes] = useState<Awaited<ReturnType<typeof loadShapes>> | null>(null);
  const [whole, setWhole] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [zones, setZones] = useState((data.distributor.zones || []).join(', '));
  // El dibujo usa el ancho real (así las letras no se achican en el celular).
  const [box, setBox] = useState<HTMLDivElement | null>(null); const [W, setW] = useState(640);
  useEffect(() => { if (!box) return; const ro = new ResizeObserver(e => { const w = Math.round(e[0].contentRect.width); if (w > 0) setW(w); }); ro.observe(box); return () => ro.disconnect(); }, [box]);
  useEffect(() => { setZones((data.distributor.zones || []).join(', ')); }, [data.distributor.zones]);
  useEffect(() => { if (m?.iso) loadShapes().then(setShapes).catch(() => setShapes({})); }, [m?.iso]);
  if (!m) return null;
  const head = (
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <h3 className="text-sm font-semibold text-slate-900">{L('Mapa', 'Map')} <span className="font-normal text-slate-500">· {m.country || '–'}</span></h3>
      <div className="ml-auto flex gap-2">
        {m.iso && <button type="button" className="text-xs font-semibold text-[#0a3fbf]" onClick={() => setWhole(x => !x)}>{whole ? L('Acercar a lo suyo', 'Zoom to activity') : L('Todo el país', 'Whole country')}</button>}
        {data.canEdit && <button type="button" className="text-xs font-semibold text-[#0a3fbf]" onClick={() => setEditing(x => !x)}>{L('Zonas', 'Zones')}</button>}
      </div>
    </div>
  );
  const zoneEditor = editing && data.canEdit && (
    <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async e => { e.preventDefault(); if (await post({ action: 'update', patch: { zones } }, L('Zonas guardadas.', 'Zones saved.'))) setEditing(false); }}>
      <div className="min-w-[220px] flex-1"><label className={lbl} htmlFor="mz">{L('Zonas que cubre (separadas por coma)', 'Zones it covers (comma separated)')}</label><input id="mz" className={input} list="mz-places" value={zones} onChange={e => setZones(e.target.value)} placeholder="Toronto, Ontario, Quebec" /><datalist id="mz-places">{data.places.map(x => <option key={x} value={x} />)}</datalist></div>
      <button className={ghost} disabled={busy}>{L('Guardar zonas', 'Save zones')}</button>
    </form>
  );
  const sh = m.iso && shapes ? shapes[m.iso] : null;
  if (!m.iso || (shapes && !sh)) return <div className={card}>{head}<p className="text-sm text-slate-500">{m.iso ? L('Todavía no hay mapa para este país.', 'There is no map for this country yet.') : L('Pon el país del distribuidor para ver su mapa.', 'Set the distributor country to see its map.')}</p>{zoneEditor}</div>;
  if (!sh) return <div className={card}>{head}<div className="h-48 animate-pulse rounded-xl bg-[#f2f6fd]" />{zoneEditor}</div>;

  // El distribuidor siempre en su ciudad (si no se sabe, al centro del país). Alrededor, en anillos: marcas, canales y clientes.
  // Lo que está en otra ciudad conocida va en su lugar, unido al distribuidor con una línea.
  const home = m.home || { lat: (sh.box[1] + sh.box[3]) / 2, lon: (sh.box[0] + sh.box[2]) / 2, label: data.distributor.short || data.distributor.name, name: '', iso: m.iso, r: null };
  const away = m.points.filter(p => !p.ring && p.spot);
  const spots: { lat: number; lon: number; r: number }[] = [...m.zones.filter(z => z.spot).map(z => ({ ...z.spot!, r: (z.spot!.r || 0) / 111 })), ...away.map(p => ({ ...p.spot!, r: 0 }))];
  let [x0, y0, x1, y1] = sh.box;
  if (!whole) {
    // Centrado en el distribuidor, con lo de afuera (zonas y clientes en otra ciudad) adentro.
    const cosH = Math.cos((home.lat * Math.PI) / 180);
    let hy = 1.3, hx = 1.3 / cosH;
    for (const p of spots) { hy = Math.max(hy, (Math.abs(p.lat - home.lat) + p.r) * 1.25); hx = Math.max(hx, (Math.abs(p.lon - home.lon) + p.r / cosH) * 1.25); }
    x0 = home.lon - hx; x1 = home.lon + hx; y0 = home.lat - hy; y1 = home.lat + hy;
  }
  const H = Math.round(Math.min(440, Math.max(280, W * 0.6))), k = Math.cos((((y0 + y1) / 2) * Math.PI) / 180);
  const sc = Math.min(W / ((x1 - x0) * k), H / (y1 - y0));
  const ox = (W - (x1 - x0) * k * sc) / 2, oy = (H - (y1 - y0) * sc) / 2;
  const px = (lon: number) => ox + (lon - x0) * k * sc, py = (lat: number) => oy + (y1 - lat) * sc;
  const vx0 = x0 - (ox / (k * sc)), vx1 = x1 + (ox / (k * sc)), vy0 = y0 - oy / sc, vy1 = y1 + oy / sc;
  const paths: { iso: string; d: string }[] = [];
  for (const [iso, c] of Object.entries(shapes!)) {
    if (c.box[2] < vx0 || c.box[0] > vx1 || c.box[3] < vy0 || c.box[1] > vy1) continue;
    let d = '';
    for (const r of c.rings) { if (r.box[2] < vx0 || r.box[0] > vx1 || r.box[3] < vy0 || r.box[1] > vy1) continue; for (let i = 0; i < r.pts.length; i += 2) d += `${i ? 'L' : 'M'}${px(r.pts[i]).toFixed(1)},${py(r.pts[i + 1]).toFixed(1)}`; d += 'Z'; }
    if (d) paths.push({ iso, d });
  }
  const hx0 = px(home.lon), hy0 = py(home.lat);
  // Anillos: uno por grupo; si un grupo no cabe en su anillo, sigue en el siguiente.
  const groups = (['brand', 'channel', 'client'] as const).map(kind => m.points.filter(p => p.ring && p.kind === kind)).filter(g => g.length);
  const maxR = Math.max(60, Math.min(W, H) / 2 - 26);
  const plan: { kind: MapData['points'][number]['kind']; items: MapData['points'] }[] = [];
  const cap = (r: number) => Math.max(4, Math.floor((2 * Math.PI * r) / 30));
  {
    let guess = groups.length;
    for (let pass = 0; pass < 3; pass++) {
      plan.length = 0; let i = 0;
      for (const g of groups) { let rest = g; while (rest.length) { const r = (maxR * (i + 1)) / Math.max(1, guess); const c = cap(r); plan.push({ kind: g[0].kind, items: rest.slice(0, c) }); rest = rest.slice(c); i++; } }
      if (plan.length === guess) break; guess = plan.length;
    }
  }
  const ringR = (i: number) => (maxR * (i + 1)) / Math.max(1, plan.length);
  const COLOR: Record<string, string> = { brand: '#6b4fd8', channel: '#c47f00', client: '#0b7a3b' };
  type Dot = MapData['points'][number] & { x: number; y: number; a: number; ringIndex: number; label: boolean };
  const dots: Dot[] = [];
  plan.forEach((ring, i) => {
    const r = ringR(i), n = ring.items.length, turn = i * 0.5;
    // Nada justo arriba ni abajo del distribuidor (ahí va su nombre).
    const a0 = n === 1 ? 0 : -Math.PI / 2 + Math.PI / n;
    ring.items.forEach((p, j) => { const a = a0 + turn + (2 * Math.PI * j) / n; dots.push({ ...p, x: hx0 + r * Math.cos(a), y: hy0 + r * Math.sin(a), a, ringIndex: i, label: n <= 14 }); });
  });
  for (const p of away) dots.push({ ...p, x: px(p.spot!.lon), y: py(p.spot!.lat), a: 0, ringIndex: -1, label: true });
  const picked = dots.find(d => d.id === sel) || null;
  const unplaced: MapData['points'] = [];
  const missingZones = m.zones.filter(z => z.spot === null);
  const short = (t: string) => (t.length > 18 ? `${t.slice(0, 17)}…` : t);
  const kindName = (k: string) => (k === 'brand' ? L('Marca', 'Brand') : k === 'channel' ? L('Canal', 'Channel') : L('Cliente', 'Client'));
  return (
    <div className={card}>
      {head}
      <div ref={setBox}><svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full rounded-xl bg-[#eaf2fb]" role="img" aria-label={`Map of ${m.country}`} onClick={() => setSel(null)}>
        {paths.map(p => <path key={p.iso} d={p.d} fill={p.iso === m.iso ? '#ffffff' : '#f3f5f9'} stroke={p.iso === m.iso ? '#9fb6dc' : '#d5dde9'} strokeWidth={p.iso === m.iso ? 1 : 0.7} strokeLinejoin="round" />)}
        {m.zones.filter(z => z.spot).map(z => { const r = Math.max(14, ((z.spot!.r || 0) / 111) * sc); return <g key={z.name} pointerEvents="none"><circle cx={px(z.spot!.lon)} cy={py(z.spot!.lat)} r={r} fill="rgba(10,63,191,0.08)" stroke="#0a3fbf" strokeOpacity="0.4" strokeDasharray="4 4" /><text x={px(z.spot!.lon)} y={py(z.spot!.lat) - r - 4} textAnchor="middle" fontSize="11" fontWeight="600" fill="#1b4e9e" paintOrder="stroke" stroke="#eaf2fb" strokeWidth="3">{z.name}</text></g>; })}
        {plan.map((ring, i) => <circle key={`ring${i}`} cx={hx0} cy={hy0} r={ringR(i)} fill="none" stroke={COLOR[ring.kind]} strokeOpacity="0.35" strokeDasharray="2 4" pointerEvents="none" />)}
        {dots.filter(d => d.ringIndex < 0).map(d => <line key={`l${d.id}`} x1={hx0} y1={hy0} x2={d.x} y2={d.y} stroke={COLOR[d.kind]} strokeOpacity="0.5" strokeWidth="1.2" strokeDasharray="5 4" pointerEvents="none" />)}
        {dots.map(d => {
          // Etiqueta al lado de afuera del anillo; si no cabe en el borde (celular), se da vuelta.
          const tw = short(d.name).length * 6 + 12;
          let right = d.ringIndex < 0 ? true : Math.cos(d.a) >= -0.2; const below = d.ringIndex >= 0 && Math.sin(d.a) > 0.6;
          if (right && d.x + tw > W) right = false; else if (!right && d.x - tw < 0) right = true;
          return (
            <g key={d.id} role="button" tabIndex={0} aria-label={`${kindName(d.kind)}: ${d.name}`} className="cursor-pointer outline-none" onClick={e => { e.stopPropagation(); setSel(d.id === sel ? null : d.id); }} onKeyDown={e => { if (e.key === 'Enter') setSel(d.id); }}>
              <circle cx={d.x} cy={d.y} r="13" fill="transparent" />
              {d.kind === 'brand' ? <rect x={d.x - 6} y={d.y - 6} width="12" height="12" rx="3" fill={COLOR.brand} stroke="#fff" strokeWidth="2" transform={d.id === sel ? `rotate(45 ${d.x} ${d.y})` : undefined} /> : <circle cx={d.x} cy={d.y} r={d.id === sel ? 7 : 5.5} fill={COLOR[d.kind]} stroke="#fff" strokeWidth="2" />}
              {d.label && <text x={d.x + (below ? 0 : right ? 10 : -10)} y={d.y + (below ? 18 : 4)} textAnchor={below ? 'middle' : right ? 'start' : 'end'} fontSize="10.5" fontWeight={d.kind === 'brand' ? 700 : 500} fill="#0b1f4d" paintOrder="stroke" stroke="#ffffff" strokeWidth="3">{short(d.name)}</text>}
              <title>{d.name}</title>
            </g>
          );
        })}
        <g pointerEvents="none"><circle cx={hx0} cy={hy0} r="10" fill="#0a3fbf" stroke="#fff" strokeWidth="3" /><text x={hx0} y={hy0 + 26} textAnchor="middle" fontSize="12.5" fontWeight="700" fill="#0b1f4d" paintOrder="stroke" stroke="#eaf2fb" strokeWidth="3.5">{home.label}</text></g>
      </svg></div>
      {picked && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-[#dbe4f3] bg-[#f7f9fe] px-3 py-2 text-sm">
          <span className="font-semibold text-slate-900">{picked.name}</span><span className="text-xs text-slate-500">{kindName(picked.kind)}{picked.ringIndex < 0 && picked.spot ? ` · ${picked.spot.name}` : picked.kind !== 'brand' && !picked.spot ? ` · ${L('sin ciudad en su ficha', 'no city in its profile')}` : ''}</span>
          {picked.url && <a href={picked.url} className="ml-auto text-xs font-semibold text-[#0a3fbf]">{L('Abrir en el Cerebro', 'Open in the Brain')} →</a>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-[#0a3fbf] align-middle" />{L('Distribuidor', 'Distributor')}</span>
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#6b4fd8] align-middle" />{L('Marca', 'Brand')}</span>
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-[#c47f00] align-middle" />{L('Canal', 'Channel')}</span>
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-[#0b7a3b] align-middle" />{L('Cliente', 'Client')}</span>
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full border border-dashed border-[#0a3fbf] bg-[#dfe8f7] align-middle" />{L('Zona', 'Zone')}</span>
        {!m.home && <span className="text-amber-700">{L('No se sabe su ciudad: va al centro del país.', 'Its city is unknown: shown at the center of the country.')}</span>}
        {!m.points.length && <span>{L('Sin marcas, canales ni clientes en su ficha.', 'No brands, channels or clients in its profile.')}</span>}
        {!m.zones.length && <span>{data.canEdit ? L('Sin zonas: agrégalas en «Zonas».', 'No zones yet: add them in “Zones”.') : L('Sin zonas.', 'No zones yet.')}</span>}
      </div>
      {(unplaced.length > 0 || missingZones.length > 0) && (
        <details className="mt-2 text-xs text-slate-600">
          <summary className="cursor-pointer font-semibold text-slate-500">{L('Zonas sin ubicación', 'Zones not on the map')} ({missingZones.length})</summary>
          <div className="mt-1 flex flex-wrap gap-1.5">{missingZones.map(z => <span key={z.name} className="rounded-full border border-dashed border-[#9fb6dc] px-2 py-0.5">{z.name}</span>)}</div>
        </details>
      )}
      {zoneEditor}
    </div>
  );
}

/* ---------------- Plan de acción ---------------- */

function ActionPlan({ data, post, busy, L, locale }: { data: DistData; post: Post; busy: boolean; L: (es: string, en: string) => string; locale: string }) {
  const [text, setText] = useState(''); const [due, setDue] = useState('');
  const items = (data.book.plan || []).slice().reverse();
  return (
    <div className={card}>
      <h3 className="text-sm font-semibold text-slate-900">{L('Plan de acción', 'Action plan')} <span className="font-normal text-slate-500">· {L('cada punto es una tarea en Tasks', 'each item is a task in Tasks')}{data.distributor.brainId ? L(', colgada de su ficha', ', attached to its profile') : ''}</span></h3>
      {data.canEdit && (
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={async e => { e.preventDefault(); if (await post({ action: 'plan', text, due }, L('Agregado a Tasks.', 'Added to Tasks.'))) { setText(''); setDue(''); } }}>
          <input className={`${input} min-w-[220px] flex-1`} value={text} onChange={e => setText(e.target.value)} aria-label="Action" placeholder={L('Qué se va a hacer (por ejemplo, revisar agotados en Toronto)', 'What will be done (for example, review out-of-stock in Toronto)')} />
          <input type="date" className="rounded-xl border border-[#dbe4f3] bg-white px-3 py-2 text-sm" value={due} onChange={e => setDue(e.target.value)} aria-label="Due date" />
          <button className={btn} disabled={busy || text.trim().length < 3}>{L('Agregar', 'Add')}</button>
        </form>
      )}
      {items.length === 0 ? <p className="mt-3 text-sm text-slate-500">{L('Todavía no hay acciones. Sale del foco del mes: qué se hará para subir la nota.', 'No actions yet. It comes from the focus of the month: what will be done to raise the grade.')}</p> : (
        <ul className="mt-3 divide-y divide-[#eef2f9] text-sm">
          {items.map(it => {
            const done = it.taskId ? data.planDone[it.taskId] : false;
            return (
              <li key={it.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className={done ? 'text-emerald-700' : 'text-slate-400'}>{done ? '✓' : '○'}</span>
                <span className={`min-w-0 flex-1 ${done ? 'text-slate-500 line-through' : 'text-slate-800'}`}>{it.text}</span>
                <span className="text-xs text-slate-500">{monthName(it.ym, locale, 'short')} {it.ym.slice(0, 4)}{it.due ? ` · ${L('vence', 'due')} ${new Date(`${it.due}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}` : ''} · {it.by}</span>
                {!it.taskId && <Chip tone="amber">{L('No está en Tasks', 'Not in Tasks')}</Chip>}
                {it.taskId && !done && data.canEdit && <button type="button" className="text-xs font-semibold text-[#0a3fbf]" disabled={busy} onClick={() => post({ action: 'planDone', taskId: it.taskId }, L('Hecho.', 'Done.'))}>{L('Marcar hecho', 'Mark done')}</button>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* ---------------- Score ---------------- */

function ScoreTab({ data, ms, edits, setEdits, post, reload, busy, L, locale }: { data: DistData; ms: MonthScore; edits: Record<string, string>; setEdits: React.Dispatch<React.SetStateAction<Record<string, string>>>; post: Post; reload: () => void; busy: boolean; L: (es: string, en: string) => string; locale: string }) {
  const m = data.book.months[data.ym];
  const closed = m?.closed;
  const ro = !data.canEdit || !!closed;
  return (
    <div className="space-y-4">
      <Proposals data={data} post={post} busy={busy} L={L} />
      {data.canEdit && !closed && <LoadPanel d={data.distributor.slug} ym={data.ym} onDone={reload} L={L} locale={locale} />}
      {closed && <div className={`${card} flex flex-wrap items-center gap-3 text-sm`}><span>✓ {L('Mes cerrado por', 'Month closed by')} <b>{closed.by}</b> · {new Date(closed.at).toLocaleDateString(locale)}</span>{data.canEdit && <button type="button" className={`${ghost} ml-auto`} disabled={busy} onClick={() => post({ action: 'reopen' }, L('Mes reabierto.', 'Month reopened.'))}>{L('Reabrir', 'Reopen')}</button>}</div>}
      {!data.canEdit && <div className={`${card} text-sm text-slate-600`}>{L('Solo lectura: lo cambian el dueño, el responsable o gerencia.', 'Read only: the owner, the responsible person or management can change it.')}</div>}
      {SMJ.groups.map(g => {
        const rows = ms.kpis.filter(r => r.k.group === g.id); const gr = ms.groups.find(x => x.g.id === g.id)!;
        return (
          <section key={g.id} className={card}>
            <div className="mb-2 flex flex-wrap items-baseline gap-2 border-b-2 border-[#0a3fbf] pb-2">
              <h2 className="text-sm font-bold uppercase tracking-wide text-[#0a3fbf]">{g.name}</h2>
              <span className="text-xs text-slate-500">{g.line}</span>
              <span className="ml-auto text-xs text-slate-500">{g.w}% {L('de la nota', 'of the grade')}</span>
              <span className="tabular-nums text-sm font-semibold text-slate-800">{fmt(gr.score)}</span><Badge g={gr.grade} />
            </div>
            <div className="divide-y divide-[#eef2f9]">{rows.map(r => <KpiRow key={r.k.id} r={r} data={data} raw={edits[r.k.id]} setRaw={v => setEdits(e => ({ ...e, [r.k.id]: v }))} ro={ro} post={post} busy={busy} L={L} locale={locale} />)}</div>
          </section>
        );
      })}
      <Bonus data={data} ro={ro} post={post} busy={busy} L={L} />
      <DistributorData data={data} post={post} busy={busy} L={L} />
      {data.canEdit && !closed && (
        <div className={`${card} flex flex-wrap items-center gap-3 text-sm`}>
          <span className="text-slate-600">{L('Cerrar el mes deja la nota fija y la manda a la ficha del distribuidor.', 'Closing the month freezes the grade and sends it to the distributor profile.')}</span>
          <button type="button" className={`${btn} ml-auto`} disabled={busy || !ms.active || ms.pendingCount > 0 || Object.keys(edits).length > 0} onClick={() => post({ action: 'close' }, L('Mes cerrado.', 'Month closed.'))}>{L('Cerrar el mes', 'Close month')}</button>
        </div>
      )}
    </div>
  );
}

const FREQ: Record<string, string> = { monthly: 'Monthly', weekly: 'Weekly', quarterly: 'Quarterly', audit: 'Audit', semiannual: 'Every 6 months' };
const SOURCE: Record<string, string> = { powerbi: 'Power BI', distributor: 'Distributor', storecheck: 'Store check', smj: 'SMJ', email: 'Email', calendar: 'Calendar', survey: 'Survey' };

function KpiRow({ r, data, raw, setRaw, ro, post, busy, L, locale }: { r: KpiResult; data: DistData; raw: string | undefined; setRaw: (v: string) => void; ro: boolean; post: (b: Record<string, unknown>, ok?: string) => Promise<boolean>; busy: boolean; L: (es: string, en: string) => string; locale: string }) {
  const own = data.book.months[data.ym]?.values?.[r.k.id];
  const shown = raw ?? (own?.v != null ? String(own.v) : '');
  const [open, setOpen] = useState<'' | 'note' | 'cause'>('');
  const [text, setText] = useState('');
  const k = r.k;
  return (
    <div className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5"><span className="font-semibold text-slate-900">{k.name}</span><Chip tone="slate">{FREQ[k.freq]}</Chip><Chip tone="slate">{SOURCE[k.source]}</Chip>{k.origin === 'new' && <Chip tone="green">New</Chip>}{k.origin === 'contract' && <Chip>Contract</Chip>}{k.draftScale && <Chip tone="amber">Draft scale</Chip>}<span className="text-xs text-slate-500">{k.w}%</span></div>
        <p className="mt-0.5 text-xs text-slate-600">{k.desc}</p>
        <p className="mt-0.5 font-mono text-[11px] text-slate-500">{scaleText(k)}</p>
        <div className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
          {r.cause ? <Chip tone="blue">SMJ cause: {r.cause}</Chip> : r.missing ? <Chip tone="rose">{L('Falta: cuenta cero', 'Missing: counts zero')}</Chip> : null}
          {r.carried && r.from && <Chip tone="slate">{L('De', 'From')} {monthName(r.from, locale, 'short')} ({FREQ[k.freq].toLowerCase()})</Chip>}
          {r.derived && <Chip tone="slate">{L('Sale de días de pago menos el plazo', 'From payment days minus terms')}</Chip>}
          {r.pending && <Chip tone="amber">{L('Propuesto', 'Proposed')}: {fmt(r.pending.v)} ({r.pending.src})</Chip>}
          {own && own.v != null && <span className="text-slate-500">{own.src} · {own.by} · {own.at ? new Date(own.at).toLocaleDateString(locale) : ''}</span>}
          {own?.note && <span className="text-slate-600">“{own.note}”</span>}
        </div>
        {open && !ro && (
          <div className="mt-2 flex flex-wrap gap-2">
            <input className={`${input} max-w-md`} value={text} onChange={e => setText(e.target.value)} placeholder={open === 'note' ? L('Nota sobre este valor', 'Note about this value') : L('Por qué fue causa de SMJ', 'Why it was SMJ’s cause')} aria-label={open === 'note' ? 'Note' : 'SMJ cause'} />
            <button type="button" className={ghost} disabled={busy} onClick={async () => { const ok = open === 'note' ? await post({ action: 'values', values: [{ kpi: k.id, v: own?.v ?? '', note: text }] }, L('Nota guardada.', 'Note saved.')) : await post({ action: 'cause', kpi: k.id, reason: text }, L('Guardado.', 'Saved.')); if (ok) setOpen(''); }}>{L('Guardar', 'Save')}</button>
            <button type="button" className={ghost} onClick={() => setOpen('')}>{L('Cancelar', 'Cancel')}</button>
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 sm:justify-end">
        <input className="w-24 rounded-lg border border-[#c9d8f2] bg-white px-2 py-1.5 text-right font-mono text-[15px] tabular-nums text-slate-900 outline-none focus:border-[#0a3fbf] disabled:bg-slate-50" inputMode="decimal" aria-label={k.name} disabled={ro || !!r.cause} value={r.derived && raw === undefined && !own ? String(r.v ?? '') : shown} onChange={e => setRaw(e.target.value)} />
        <span className="w-9 text-xs text-slate-500">{unitOf(k)}</span>
        <Badge g={r.cause ? null : r.grade} />
        {!ro && (
          <div className="flex flex-col gap-1 text-[11px]">
            <button type="button" className="text-left font-semibold text-[#0a3fbf]" onClick={() => { setOpen(open === 'note' ? '' : 'note'); setText(own?.note || ''); }}>{L('Nota', 'Note')}</button>
            {r.cause ? <button type="button" className="text-left font-semibold text-[#0a3fbf]" disabled={busy} onClick={() => post({ action: 'cause', kpi: k.id, reason: '' }, L('Vuelve a contar.', 'Counts again.'))}>{L('Quitar causa', 'Remove cause')}</button>
              : <button type="button" className="text-left font-semibold text-[#0a3fbf]" onClick={() => { setOpen(open === 'cause' ? '' : 'cause'); setText(''); }}>{L('Causa SMJ', 'SMJ cause')}</button>}
          </div>
        )}
      </div>
    </div>
  );
}

function Bonus({ data, ro, post, busy, L }: { data: DistData; ro: boolean; post: (b: Record<string, unknown>, ok?: string) => Promise<boolean>; busy: boolean; L: (es: string, en: string) => string }) {
  const b = data.book.months[data.ym]?.bonus;
  const [pts, setPts] = useState(b ? String(b.pts) : ''); const [reason, setReason] = useState(b?.reason || '');
  useEffect(() => { setPts(b ? String(b.pts) : ''); setReason(b?.reason || ''); }, [b]);
  return (
    <section className={card}>
      <h3 className="text-sm font-semibold text-slate-900">{L('Bono o descuento', 'Bonus or penalty')} <span className="font-normal text-slate-500">· {L('hasta ±5 puntos, siempre con motivo', 'up to ±5 points, always with a reason')}</span></h3>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input className="w-20 rounded-lg border border-[#c9d8f2] px-2 py-1.5 text-right font-mono" inputMode="decimal" aria-label="Points" disabled={ro} value={pts} onChange={e => setPts(e.target.value)} placeholder="0" />
        <input className={`${input} max-w-lg`} disabled={ro} value={reason} onChange={e => setReason(e.target.value)} placeholder={L('Motivo (por ejemplo, lanzamiento muy bien hecho)', 'Reason (for example, a great launch)')} aria-label="Reason" />
        {!ro && <button type="button" className={ghost} disabled={busy} onClick={() => post({ action: 'bonus', pts, reason }, L('Guardado.', 'Saved.'))}>{L('Guardar', 'Save')}</button>}
        {b && <span className="text-xs text-slate-500">{b.by}</span>}
      </div>
    </section>
  );
}

function DistributorData({ data, post, busy, L }: { data: DistData; post: (b: Record<string, unknown>, ok?: string) => Promise<boolean>; busy: boolean; L: (es: string, en: string) => string }) {
  const d = data.distributor; const year = data.ym.slice(0, 4);
  const [f, setF] = useState({ country: d.country, city: d.city, region: d.region, paymentTerms: d.paymentTerms == null ? '' : String(d.paymentTerms), volume: d.volume?.[year] == null ? '' : String(d.volume[year]) });
  useEffect(() => { setF({ country: d.country, city: d.city, region: d.region, paymentTerms: d.paymentTerms == null ? '' : String(d.paymentTerms), volume: d.volume?.[year] == null ? '' : String(d.volume[year]) }); }, [d, year]);
  if (!data.canEdit) return null;
  const field = (key: keyof typeof f, label: string, extra?: React.InputHTMLAttributes<HTMLInputElement>) => <div><label className={lbl} htmlFor={`dd-${key}`}>{label}</label><input id={`dd-${key}`} className={input} value={f[key]} onChange={e => setF({ ...f, [key]: e.target.value })} {...extra} /></div>;
  return (
    <section className={card}>
      <h3 className="mb-2 text-sm font-semibold text-slate-900">{L('Datos del distribuidor', 'Distributor data')}</h3>
      <div className="grid gap-3 sm:grid-cols-5">
        {field('country', L('País', 'Country'))}{field('city', L('Ciudad', 'City'))}
        <div><label className={lbl} htmlFor="dd-region">{L('Región', 'Region')}</label><input id="dd-region" className={input} list="dd-regions" value={f.region} onChange={e => setF({ ...f, region: e.target.value })} /><datalist id="dd-regions">{data.regions.map(r => <option key={r.id} value={r.name} />)}</datalist></div>
        {field('paymentTerms', L('Plazo de pago (días)', 'Payment terms (days)'), { inputMode: 'numeric' })}
        {field('volume', L(`Volumen ${year} a la fecha`, `Volume ${year} YTD`), { inputMode: 'numeric' })}
      </div>
      <button type="button" className={`${ghost} mt-3`} disabled={busy} onClick={() => post({ action: 'update', patch: { country: f.country, city: f.city, region: f.region, paymentTerms: f.paymentTerms, volume: { year, qty: f.volume } } }, L('Datos guardados.', 'Data saved.'))}>{L('Guardar datos', 'Save data')}</button>
    </section>
  );
}

/* ---------------- Follow-up ---------------- */

function FollowUp({ data, post, busy, L, locale }: { data: DistData; post: Post; busy: boolean; L: (es: string, en: string) => string; locale: string }) {
  const say = (e: LogEntry) => {
    const v = (x: unknown) => (x === null || x === undefined || x === '' ? '–' : typeof x === 'object' ? Object.entries(x as Record<string, unknown>).map(([k, y]) => `${k}: ${y ?? '–'}`).join(', ') : String(x));
    switch (e.action) {
      case 'value': return `${kpiName(e.kpi)}: ${v(e.from)} → ${v(e.to)}${e.src && e.src !== 'manual' ? ` (${e.src})` : ''}${e.note ? ` · “${e.note}”` : ''}`;
      case 'cause': return `${kpiName(e.kpi)}: ${e.to ? `SMJ cause “${e.to}”` : 'SMJ cause removed'}`;
      case 'bonus': return `${L('Bono', 'Bonus')}: ${v(e.from)} → ${v(e.to)}${e.note ? ` · “${e.note}”` : ''}`;
      case 'close': return L('Cerró el mes', 'Closed the month');
      case 'reopen': return L('Reabrió el mes', 'Reopened the month');
      case 'create': return L('Creó el distribuidor', 'Created the distributor');
      case 'assign': return `${L('Asignación', 'Assignment')}: ${v(e.to)}`;
      case 'plan': return `${L('Plan de acción', 'Action plan')}: ${v(e.to)}`;
      default: return `${L('Cambió', 'Changed')} ${v(e.to)}`;
    }
  };
  return (
    <div className="space-y-4">
    <ActionPlan data={data} post={post} busy={busy} L={L} locale={locale} />
    <Timeline data={data} L={L} locale={locale} />
    <details className={card}>
      <summary className="cursor-pointer text-sm font-semibold text-slate-900">{L('Quién cambió qué en el scorecard', 'Who changed what in the scorecard')} <span className="font-normal text-slate-500">({data.log.length})</span></summary>
      {data.log.length === 0 ? <p className="mt-3 text-sm text-slate-500">{L('Todavía no hay cambios.', 'No changes yet.')}</p> : (
        <ul className="mt-3 divide-y divide-[#eef2f9] text-sm">
          {data.log.map((e, i) => <li key={i} className="flex flex-wrap gap-x-3 py-2"><span className="w-36 shrink-0 text-xs text-slate-500">{new Date(e.at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</span><span className="font-semibold text-slate-700">{e.by}</span>{e.ym && <span className="text-xs text-slate-500">{monthName(e.ym, locale, 'short')} {e.ym.slice(0, 4)}</span>}<span className="min-w-0 flex-1 text-slate-800">{say(e)}</span></li>)}
        </ul>
      )}
    </details>
    </div>
  );
}

const TL_KIND: Record<TimelineItem['kind'], { en: string; es: string; dot: string }> = {
  grade: { en: 'Grade', es: 'Nota', dot: 'bg-[#0a3fbf]' }, plan: { en: 'Action', es: 'Acción', dot: 'bg-[#6b4fd8]' }, email: { en: 'Email', es: 'Correo', dot: 'bg-[#0b7a3b]' },
  meeting: { en: 'Meeting', es: 'Reunión', dot: 'bg-[#c47f00]' }, visit: { en: 'Visit', es: 'Visita', dot: 'bg-[#b3261e]' }, task: { en: 'Task', es: 'Tarea', dot: 'bg-slate-500' },
  note: { en: 'Note', es: 'Nota del Cerebro', dot: 'bg-[#7a8aa3]' }, followup: { en: 'Follow-up', es: 'Seguimiento', dot: 'bg-[#0a3fbf]' },
};
type TlFilter = 'all' | 'grade' | 'email' | 'meeting' | 'note' | 'task';

/** Línea de tiempo: lo que viene arriba; lo que pasó, por mes. */
function Timeline({ data, L, locale }: { data: DistData; L: (es: string, en: string) => string; locale: string }) {
  const [f, setF] = useState<TlFilter>('all'); const [all, setAll] = useState(false);
  const match = (x: TimelineItem) => f === 'all' || (f === 'grade' ? x.kind === 'grade' || x.kind === 'plan' : f === 'meeting' ? x.kind === 'meeting' || x.kind === 'visit' : f === 'task' ? x.kind === 'task' || x.kind === 'followup' : x.kind === f);
  const items = (data.timeline || []).filter(match);
  const coming = items.filter(x => x.upcoming).sort((a, b) => a.date.localeCompare(b.date));
  const past = items.filter(x => !x.upcoming);
  const shown = all ? past : past.slice(0, 15);
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  const filters: [TlFilter, string][] = [['all', L('Todo', 'All')], ['grade', L('Notas y acciones', 'Grades and actions')], ['email', L('Correos', 'Emails')], ['meeting', L('Reuniones y visitas', 'Meetings and visits')], ['note', L('Notas del Cerebro', 'Brain notes')], ['task', L('Tareas', 'Tasks')]];
  const Item = ({ x }: { x: TimelineItem }) => {
    const k = TL_KIND[x.kind];
    const sub = [x.due && `${L('vence', 'due')} ${day(x.due)}`, x.detail, x.by].filter(Boolean).join(' · ');
    const body = <><span className="text-slate-800">{x.kind === 'grade' ? `${L('Mes cerrado', 'Month closed')}: ${x.ym ? monthName(x.ym, locale) : ''} · ${x.title}` : x.title}</span>{x.overdue && <span className="ml-2 align-middle"><Chip tone="amber">{L('Vencida', 'Overdue')}</Chip></span>}{sub && <span className="block text-xs text-slate-500">{sub}</span>}</>;
    return (
      <li className="relative flex gap-3 py-2 pl-5">
        <span className={`absolute left-0 top-3.5 h-2.5 w-2.5 rounded-full ${k.dot}`} />
        <span className="w-14 shrink-0 text-xs text-slate-500">{day(x.date)}</span>
        <span className="w-24 shrink-0 text-xs font-semibold text-slate-600">{L(k.es, k.en)}</span>
        <span className="min-w-0 flex-1 text-sm">{x.url ? <a href={x.url} className="hover:underline">{body}</a> : body}</span>
      </li>
    );
  };
  let lastMonth = '';
  return (
    <div className={card}>
      <h3 className="text-sm font-semibold text-slate-900">{L('Línea de tiempo', 'Timeline')} <span className="font-normal text-slate-500">· {L('notas, correos, reuniones y lo que viene', 'grades, emails, meetings and what is coming')}</span></h3>
      <div className="mt-2 flex flex-wrap gap-1.5">{filters.map(([v, label]) => <button key={v} type="button" onClick={() => setF(v)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${f === v ? 'border-[#0a3fbf] bg-[#0a3fbf] text-white' : 'border-[#dbe4f3] bg-white text-slate-600'}`}>{label}</button>)}</div>
      {coming.length > 0 && <div className="mt-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-[#0a3fbf]">{L('Lo que viene', 'Coming up')}</p><ul className="border-l-2 border-[#dbe4f3]">{coming.map((x, i) => <Item key={`c${i}`} x={x} />)}</ul></div>}
      {past.length === 0 && coming.length === 0 ? <p className="mt-3 text-sm text-slate-500">{data.profile ? L('Todavía no hay nada en esta vista.', 'Nothing here yet.') : L('Al enlazar su ficha del Cerebro, aquí salen sus correos, reuniones y notas.', 'Once linked to its Brain profile, its emails, meetings and notes show here.')}</p> : (
        <ul className="mt-3">
          {shown.map((x, i) => {
            const mo = x.date.slice(0, 7); const headr = mo !== lastMonth; lastMonth = mo;
            return <React.Fragment key={i}>{headr && <li className="pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{monthName(mo, locale)}</li>}<Item x={x} /></React.Fragment>;
          })}
        </ul>
      )}
      {past.length > shown.length && <button type="button" className="mt-2 text-xs font-semibold text-[#0a3fbf]" onClick={() => setAll(true)}>{L(`Ver todo (${past.length})`, `See all (${past.length})`)}</button>}
    </div>
  );
}

/* ---------------- Present ---------------- */

function Present({ data, ms, orig, onClose, L, locale }: { data: DistData; ms: MonthScore; orig: MonthScore | null; onClose: () => void; L: (es: string, en: string) => string; locale: string }) {
  const d = data.distributor; const [i, setI] = useState(0);
  const tr = trend(data.book, data.ym, SMJ, d);
  const graded = ms.kpis.filter(r => r.grade && !r.cause);
  const strengths = [...graded].sort((a, b) => (b.pts - a.pts) || (b.k.w - a.k.w)).slice(0, 3);
  const fo = focus(ms);
  const eye = <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#0a3fbf]">SMJ Export · {[d.region, d.country].filter(Boolean).join(' · ')}</p>;
  const slides: React.ReactNode[] = [
    <div key="1" className="flex h-full flex-col">{eye}<h2 className="mt-2 text-3xl font-bold text-slate-900">{d.name}</h2><p className="text-slate-500">Distributor scorecard · {monthName(data.ym, locale)}</p>
      <div className="flex flex-1 items-end gap-6"><span className="text-[96px] font-bold leading-none text-slate-900">{fmt(ms.score)}</span><Badge g={ms.grade} big /></div>
      <p className="text-slate-600">{ms.filled} of {ms.total} KPIs{tr.delta != null && tr.prev ? ` · ${tr.delta >= 0 ? '+' : ''}${fmt(tr.delta)} vs ${monthName(tr.prev, locale)}` : ''}{d.volume?.[data.ym.slice(0, 4)] ? ` · Volume YTD ${num(d.volume[data.ym.slice(0, 4)], locale)}` : ''}{data.rank ? ` · #${data.rank} of ${data.ranked}` : ''}{orig?.score != null ? ` · Original formula ${fmt(orig.score)} ${orig.grade}` : ''}</p></div>,
    <div key="2" className="flex h-full flex-col">{eye}<h2 className="mt-2 text-3xl font-bold text-slate-900">Groups</h2><p className="text-slate-500">{monthName(data.ym, locale)} · weighted, out of 100</p>
      <div className="mt-6 grid flex-1 content-center gap-3 sm:grid-cols-5">{ms.groups.map(g => <div key={g.g.id} className="rounded-xl border border-[#dbe4f3] bg-[#f7f9fe] p-4"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{g.g.name} · {g.g.w}%</p><div className="mt-2 flex items-center gap-2"><span className="text-3xl font-bold text-slate-900">{fmt(g.score)}</span><Badge g={g.grade} /></div></div>)}</div></div>,
    <div key="3" className="flex h-full flex-col">{eye}<h2 className="mt-2 text-3xl font-bold text-slate-900">Strengths and focus</h2><p className="text-slate-500">{monthName(data.ym, locale)}</p>
      <div className="mt-6 grid flex-1 content-start gap-8 sm:grid-cols-2">
        <div><h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Strengths</h4>{strengths.length ? strengths.map(r => <div key={r.k.id} className="flex items-center gap-3 border-b border-[#eef2f9] py-2 text-lg"><Badge g={r.grade} /><span className="text-slate-800">{r.k.name}</span><span className="ml-auto font-mono text-slate-500">{fmt(r.v)} {unitOf(r.k)}</span></div>) : <p className="text-slate-500">–</p>}</div>
        <div><h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Focus of the month</h4>{fo.length ? fo.map(f => <div key={f.k.id} className="flex items-center gap-3 border-b border-[#eef2f9] py-2 text-lg"><Badge g={f.grade} /><span className="text-slate-800">{f.k.name}</span><span className="ml-auto font-mono text-slate-500">{f.reason === 'missing' ? 'no data' : `${fmt(f.v)} ${unitOf(f.k)}`}</span></div>) : <p className="text-slate-500">All at A</p>}</div>
      </div></div>,
    <div key="4" className="flex h-full flex-col">{eye}<h2 className="mt-2 text-3xl font-bold text-slate-900">KPI detail</h2><p className="text-slate-500">{monthName(data.ym, locale)}</p>
      <div className="mt-3 flex-1 overflow-auto"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500"><th className="py-1">KPI</th><th>Group</th><th className="text-right">Actual</th><th className="text-center">Grade</th><th className="text-right">Weight</th></tr></thead><tbody>
        {ms.kpis.map(r => <tr key={r.k.id} className="border-t border-[#eef2f9]"><td className="py-1 text-slate-800">{r.k.name}</td><td className="text-slate-500">{SMJ.groups.find(g => g.id === r.k.group)?.name}</td><td className="text-right font-mono">{r.cause ? 'SMJ cause' : r.v == null ? '–' : `${fmt(r.v)} ${unitOf(r.k)}`}</td><td className="text-center"><Badge g={r.cause ? null : r.grade} /></td><td className="text-right font-mono">{r.k.w}%</td></tr>)}
      </tbody></table></div></div>,
    <div key="5" className="flex h-full flex-col">{eye}<h2 className="mt-2 text-3xl font-bold text-slate-900">What changed</h2><p className="text-slate-500">From the original draft to the SMJ formula</p>
      <div className="mt-3 flex-1 overflow-auto"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500"><th className="py-1">Type</th><th>Before</th><th>Now</th></tr></thead><tbody>
        {WHAT_CHANGED.map((w, j) => <tr key={j} className="border-t border-[#eef2f9] align-top"><td className="py-1 pr-2 font-semibold text-slate-700">{w.kind}</td><td className="pr-2 text-slate-500">{w.before}</td><td className="text-slate-800">{w.now}</td></tr>)}
      </tbody></table></div></div>,
  ];
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); setI(x => Math.min(slides.length - 1, x + 1)); } else if (e.key === 'ArrowLeft') setI(x => Math.max(0, x - 1)); else if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [slides.length, onClose]);
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#eef3fb]" role="dialog" aria-label="Present">
      <div className="flex min-h-0 flex-1 items-center justify-center p-4"><div className="aspect-video w-full max-w-5xl overflow-hidden rounded-2xl border border-[#dbe4f3] bg-white p-8 shadow-xl">{slides[i]}</div></div>
      <div className="flex items-center gap-2 border-t border-[#dbe4f3] bg-white px-4 py-3" style={{ paddingBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))' }}>
        <button type="button" className={ghost} disabled={i === 0} onClick={() => setI(i - 1)}>← Prev</button>
        <button type="button" className={ghost} disabled={i === slides.length - 1} onClick={() => setI(i + 1)}>Next →</button>
        <span className="ml-auto font-mono text-sm text-slate-500">{i + 1} / {slides.length}</span>
        <button type="button" className={btn} onClick={onClose}>{L('Cerrar', 'Close')}</button>
      </div>
    </div>
  );
}
