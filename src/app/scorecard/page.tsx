'use client';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import PageHero from '@/components/PageHero';
import { useUiLang } from '@/lib/uiLang';
import {
  ORIGINAL, SMJ, WHAT_CHANGED, addMonths, cleanNumber, focus, hasOriginalValues, monthsOfYear, movers, prevActive, round1, scaleText, scoreMonth, trend,
  type Book, type Distributor, type Grade, type Kpi, type KpiResult, type MonthScore, type Person, type Region,
} from '@/lib/scorecard';

/* Distributor Scorecard: la nota mensual de cada distribuidor. Inglés primero (la compañía trabaja en inglés), con español. */

type View = 'company' | 'team' | 'portfolio';
type Tab = 'overview' | 'score' | 'followup';
type Me = { id: string; name: string; canWrite: boolean; manager: boolean };
type Summary = { score: number | null; grade: Grade | null; scored: number; total: number };
type Row = { slug: string; name: string; short: string; country: string; city: string; region: string; regionConfirmed: boolean; owner: Person | null; responsible: Person | null; source: string; volume: number; linked: boolean; score: number | null; grade: Grade | null; delta: number | null; filled: number; total: number; pending: number; closed: boolean };
type FromBrain = { id: string; name: string; country: string; city: string; paymentDays: number | null };
type HomeData = { me: Me; ym: string; view: View; rows: Row[]; summary: Summary; company: Summary; unassigned: number; mine: number; regions: Region[]; people: Person[]; fromBrain: FromBrain[] };
type BrainProfile = {
  id: string; title: string; locked: boolean; openUrl: string; country: string; city: string; address: string; market: string;
  paymentTerms: string; paymentDays: number | null; orderFrequency: string; incoterm: string;
  brands: string[]; clients: { id: string; name: string; type: string }[]; people: { id: string; name: string }[]; projects: string[];
  contacts: { name: string; email?: string; phone?: string }[];
  lastEmail: { subject: string; date: string; from: string } | null; nextFollowup: { date: string; action: string } | null;
  notes: string; recent: { date: string; summary: string }[]; photos: string[]; tasks: { id: string; title: string; dueDate: string | null; done: boolean }[];
};
type LogEntry = { at: string; by: string; action: string; ym?: string; kpi?: string; from?: unknown; to?: unknown; src?: string; note?: string };
type DistData = { me: Me; ym: string; distributor: Distributor; book: Book; log: LogEntry[]; canEdit: boolean; rank: number | null; ranked: number; share: number | null; company: Summary; regions: Region[]; people: Person[]; profile: BrainProfile | null; brainOptions: FromBrain[]; planDone: Record<string, boolean> };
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

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const v = q.get('view'); if (v === 'company' || v === 'team' || v === 'portfolio') setView(v);
    const m = q.get('ym'); if (m && /^20\d\d-(0[1-9]|1[0-2])$/.test(m)) setYm(m);
    const d = q.get('d'); if (d) setSlug(d);
    const t = q.get('tab'); if (t === 'score' || t === 'followup' || t === 'overview') setTab(t);
    setReady(true);
  }, []);
  useEffect(() => { if (ready) setUrl(slug ? { d: slug, ym, tab: tab === 'overview' ? '' : tab } : { view: view || '', ym }); }, [ready, slug, ym, tab, view]);

  if (!ready) return <Shell L={L}><p className="text-sm text-slate-500">{L('Cargando…', 'Loading…')}</p></Shell>;
  if (slug) return <DistributorPage slug={slug} ym={ym} setYm={setYm} tab={tab} setTab={setTab} back={() => { setSlug(''); setTab('overview'); }} L={L} locale={locale} />;
  return <HomePage view={view} setView={setView} ym={ym} setYm={setYm} open={(s, t) => { setSlug(s); setTab(t || 'overview'); }} L={L} locale={locale} />;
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

function HomePage({ view, setView, ym, setYm, open, L, locale }: { view: View | ''; setView: (v: View) => void; ym: string; setYm: (m: string) => void; open: (slug: string, tab?: Tab) => void; L: (es: string, en: string) => string; locale: string }) {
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
  const views: [View, string][] = [...(data.me.manager ? [['company', L('Compañía', 'Company')], ['team', L('Mi equipo', 'My team')]] as [View, string][] : []), ['portfolio', L('Mi cartera', 'My portfolio')]];
  const maxVol = Math.max(1, ...data.rows.map(r => r.volume));
  const pending = data.rows.reduce((a, r) => a + r.pending, 0);
  const scope = data.view === 'company' ? L('Nota de la compañía', 'Company grade') : data.view === 'team' ? L('Nota de mi equipo', 'My team grade') : L('Nota de mi cartera', 'My portfolio grade');

  return (
    <Shell L={L}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {views.map(([v, label]) => <button key={v} type="button" onClick={() => setView(v)} className={`rounded-full border px-4 py-2 text-sm font-semibold ${data.view === v ? 'border-[#0a3fbf] bg-[#0a3fbf] text-white' : 'border-[#dbe4f3] bg-white text-slate-700'}`}>{label}</button>)}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <MonthPicker ym={data.ym} onChange={setYm} locale={locale} />
          {data.me.canWrite && <a className={ghost} href={`/api/scorecard?template=mine&view=${data.view}&ym=${data.ym}`}>{L('Bajar plantilla', 'Download template')}</a>}
          {data.me.canWrite && <button type="button" className={ghost} onClick={() => setLoading(a => !a)}>{L('Cargar datos', 'Load data')}</button>}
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
            <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">{data.view === 'portfolio' ? L('Crea uno con «+ Nuevo distribuidor» o pide a gerencia que te asigne los tuyos.', 'Create one with “+ New distributor” or ask management to assign yours.') : L('Asigna personas a los distribuidores para ver la vista de equipo.', 'Assign people to distributors to see the team view.')}</p>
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
                  <td className="px-2 py-3 text-center"><div className="flex items-center justify-center gap-2"><Badge g={r.grade} /><span className="w-10 text-left tabular-nums text-slate-700">{fmt(r.score)}</span></div></td>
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

/* ---------------- un distribuidor ---------------- */

function DistributorPage({ slug, ym, setYm, tab, setTab, back, L, locale }: { slug: string; ym: string; setYm: (m: string) => void; tab: Tab; setTab: (t: Tab) => void; back: () => void; L: (es: string, en: string) => string; locale: string }) {
  const [data, setData] = useState<DistData | null>(null);
  const [error, setError] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [present, setPresent] = useState(false);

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
          <button type="button" className={btn} onClick={() => setPresent(true)}>Present</button>
        </div>
      </div>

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
  const p = data.profile; const [pick, setPick] = useState('');
  const h = <h3 className="text-sm font-semibold text-slate-900">{L('Ficha en el Cerebro', 'Brain profile')}</h3>;
  if (!p) return (
    <div className={card}>
      {h}
      <p className="mt-1 text-sm text-slate-600">{L('Este distribuidor todavía no está enlazado a una ficha del Cerebro. Al enlazarlo se ven aquí sus marcas, clientes, contactos y seguimiento, y la nota de cada mes cerrado pasa a su ficha.', 'This distributor is not linked to a Brain profile yet. Once linked, its brands, clients, contacts and follow-up show here, and each closed month’s grade goes to its profile.')}</p>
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
  const Sec = ({ title, children }: { title: string; children: React.ReactNode }) => <div className="min-w-0"><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{title}</p><div className="space-y-1 text-sm text-slate-800">{children}</div></div>;
  const date = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '');
  return (
    <div className={card}>
      <div className="mb-3 flex flex-wrap items-baseline gap-2">{h}<span className="text-xs text-slate-500">{p.title}</span><a href={p.openUrl} className="ml-auto text-sm font-semibold text-[#0a3fbf]">{L('Abrir en el Cerebro', 'Open in the Brain')} →</a></div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Sec title={L('Quién es', 'Who they are')}>
          <p>{[p.city, p.country].filter(Boolean).join(', ') || '–'}</p>
          {p.address && <p className="text-xs text-slate-500">{p.address}</p>}
          {p.market && <p className="text-xs text-slate-600">{L('Mercado', 'Market')}: {p.market}</p>}
          {p.paymentTerms && <p className="text-xs text-slate-600">{L('Pago', 'Payment')}: {p.paymentTerms}</p>}
          {p.orderFrequency && <p className="text-xs text-slate-600">{L('Pedidos', 'Orders')}: {p.orderFrequency}</p>}
          {p.incoterm && <p className="text-xs text-slate-600">Incoterm: {p.incoterm}</p>}
        </Sec>
        <Sec title={L('Qué carga y a quién vende', 'What they carry and who they sell to')}>
          <div className="flex flex-wrap gap-1">{p.brands.length ? p.brands.map(b => <Chip key={b}>{b}</Chip>) : <span className="text-slate-500">{L('Sin marcas en la ficha', 'No brands in the profile')}</span>}</div>
          {p.clients.length > 0 && <p className="text-xs text-slate-600">{L('Clientes y canales', 'Clients and channels')} ({p.clients.length}): {p.clients.slice(0, 8).map(c => c.name).join(', ')}{p.clients.length > 8 ? '…' : ''}</p>}
          {p.projects.length > 0 && <p className="text-xs text-slate-600">{L('Proyectos', 'Projects')}: {p.projects.join(', ')}</p>}
        </Sec>
        <Sec title={L('Gente y seguimiento', 'People and follow-up')}>
          {p.contacts.map(c => <p key={c.name}><b>{c.name}</b>{c.email && <span className="select-all text-xs text-slate-600"> · {c.email}</span>}{c.phone && <span className="select-all text-xs text-slate-600"> · {c.phone}</span>}</p>)}
          {p.people.length > 0 && <p className="text-xs text-slate-600">{L('Con quién coordina', 'Works with')}: {p.people.map(x => x.name).join(', ')}</p>}
          {p.lastEmail && <p className="text-xs text-slate-600">{L('Último correo', 'Last email')} {date(p.lastEmail.date)}: {p.lastEmail.subject}</p>}
          {p.nextFollowup && <p className="text-xs font-semibold text-[#0a3fbf]">{L('Próximo seguimiento', 'Next follow-up')} {date(p.nextFollowup.date)}: {p.nextFollowup.action}</p>}
        </Sec>
      </div>
      {p.notes && <p className="mt-3 line-clamp-3 text-sm text-slate-600">{p.notes}</p>}
      {(p.recent.length > 0 || openTasks.length > 0) && (
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {p.recent.length > 0 && <Sec title={L('Lo último', 'Latest')}>{p.recent.map((r, i) => <p key={i} className="text-xs text-slate-700"><span className="text-slate-500">{date(r.date)}</span> · {r.summary}</p>)}</Sec>}
          {openTasks.length > 0 && <Sec title={L('Tareas abiertas', 'Open tasks')}>{openTasks.slice(0, 5).map(t => <p key={t.id} className="text-xs text-slate-700">○ {t.title}{t.dueDate && <span className="text-slate-500"> · {date(t.dueDate)}</span>}</p>)}<a href="/tasks" className="text-xs font-semibold text-[#0a3fbf]">{L('Ver en Tasks', 'See in Tasks')} →</a></Sec>}
        </div>
      )}
      {p.photos.length > 0 && (
        <div className="mt-3 flex gap-2 overflow-x-auto">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {p.photos.map(src => <img key={src} src={src} alt="" loading="lazy" className="h-16 w-auto rounded-lg border border-[#dbe4f3] bg-white object-contain" />)}
        </div>
      )}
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
    <div className={card}>
      <h3 className="mb-3 text-sm font-semibold text-slate-900">{L('Historial', 'History')}</h3>
      {data.log.length === 0 ? <p className="text-sm text-slate-500">{L('Todavía no hay cambios.', 'No changes yet.')}</p> : (
        <ul className="divide-y divide-[#eef2f9] text-sm">
          {data.log.map((e, i) => <li key={i} className="flex flex-wrap gap-x-3 py-2"><span className="w-36 shrink-0 text-xs text-slate-500">{new Date(e.at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</span><span className="font-semibold text-slate-700">{e.by}</span>{e.ym && <span className="text-xs text-slate-500">{monthName(e.ym, locale, 'short')} {e.ym.slice(0, 4)}</span>}<span className="min-w-0 flex-1 text-slate-800">{say(e)}</span></li>)}
        </ul>
      )}
    </div>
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
