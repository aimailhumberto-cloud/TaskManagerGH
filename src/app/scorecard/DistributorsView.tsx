'use client';
import React, { useCallback, useEffect, useState } from 'react';

/*
 * Pestaña «Distribuidores» (estándar de datos del 15-dic): por distribuidor y marca, mes a mes, días de inventario al cierre
 * (real en meses cerrados, proyectado en los que vienen), pedido sugerido, pedido real y diferencia. Todo lo calcula el servidor
 * a partir de los datos cargados (src/lib/distdata.ts); aquí solo se muestra. Carga con vista previa, parámetros y productos SMJ.
 */

type L = (es: string, en: string) => string;
type Cell = { month: string; kind: 'closed' | 'projected'; days: number | null; endStock: number | null; arrivals: number; simulated: number; suggested: number | null; real: number; diff: number | null; stockout?: boolean; low?: boolean };
type Line = { key: string; label: string; rate: number; startStock: number; coverage: number; months: Cell[]; risk: { atRisk: number; soon: number; expired: number }; skus?: Line[] };
type Status = { state: 'on-time' | 'late' | 'missing' | 'none'; last: string | null; due: string };
type Row = { slug: string; name: string; country: string; hasData: boolean; canEdit: boolean; status?: Status; alerts?: number; coverage?: number; asOf?: string | null; rateFrom?: string | null; rateTo?: string | null; rateDays?: number; months?: string[]; closedMonths?: string[]; lines?: Line[]; unknownSkus?: string[] };
type Sku = { code: string; brand: string; flavour?: string; size?: string; unitsPerCase?: number; shelfLifeDays?: number; priority: boolean; active: boolean };
type Data = { me: { id: string; name: string; manager: boolean; seeAll: boolean; canWrite: boolean }; rows: Row[]; skus: Sku[] };
type Issue = { level: 'error' | 'alert'; table: string; row?: number; field?: string; text: string; code?: string };
type Preview = {
  ok: boolean; errors: Issue[]; alerts: Issue[]; errorCount: number;
  sheets: { sheet: string; table: string | null; rows: number; headers: string[]; fields: Record<string, number>; unmapped: string[]; missing: string[] }[];
  unknownSkus: { code: string; rows: number }[]; counts: Record<string, number>; replaced: Record<string, number>;
  periods: { table: string; from: string; to: string; grain: string }[]; totals: { salesCases: number; stockCases: number; ordersCases: number; customers: number };
  after: { asOf: string | null; rateDays: number; months: string[]; brands: { brand: string; rate: number; days: (number | null)[]; suggested: (number | null)[]; low: boolean; atRisk: number }[] };
  kpis: { ym: string; values: { kpi: string; v: number; note: string }[] }[]; summary: string;
};
type Params = { coverageDays: number; leadTimeDays: number; orderDay: number; orderAheadDays: number; closeDay: number; universe: number | null; paymentTerms: number | null; level: 'basic' | 'standard' };

const card = 'rounded-2xl border border-[#dbe4f3] bg-white p-4 shadow-[0_12px_28px_-18px_rgba(11,31,77,0.22)]';
const btn = 'rounded-xl bg-[#0a3fbf] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#08318f] disabled:opacity-50';
const ghost = 'rounded-xl border border-[#dbe4f3] bg-[#f2f6fd] px-3 py-2 text-sm font-semibold text-[#0a3fbf] hover:bg-[#e8eef9] disabled:opacity-50';
const input = 'w-full rounded-xl border border-[#dbe4f3] bg-white px-3 py-2 text-[15px] text-slate-800 outline-none focus:border-[#0a3fbf]';
const lbl = 'mb-1 block text-xs font-semibold text-slate-600';
const FIELDS: Record<string, string[]> = {
  sales: ['date', 'customer_code', 'sku_code', 'cases', 'doc_type', 'invoice_no', 'cases_ordered', 'net_value', 'currency', 'salesperson_code'],
  stock: ['snapshot_date', 'warehouse_code', 'sku_code', 'lot', 'best_before', 'cases_on_hand', 'status'],
  orders: ['po_number', 'sku_code', 'cases', 'status', 'order_date', 'ship_date', 'eta', 'received_date'],
  customers: ['customer_code', 'customer_name', 'chain', 'channel', 'sub_channel', 'city', 'district', 'latitude', 'longitude', 'salesperson_code', 'status', 'target_outlet'],
  forecast: ['forecast_date', 'month', 'sku_code', 'cases'], prices: ['valid_from', 'sku_code', 'channel', 'price_to_trade', 'rsp', 'promo_price', 'currency'],
};
const n0 = (n: number | null | undefined, locale: string) => (n == null ? '–' : Math.round(n).toLocaleString(locale === 'es-PA' ? 'es-PA' : 'en-US'));
const mon = (ym: string, locale: string) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1, 1).toLocaleString(locale, { month: 'short', year: '2-digit' });
const toB64 = (f: File) => new Promise<string>((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => ko(r.error); r.readAsDataURL(f); });
async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/scorecard/distdata', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); return { ok: r.ok, j };
}

export function DistributorsPage({ back, open, L, locale }: { back: () => void; open: (slug: string) => void; L: L; locale: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState<string>('');
  const [products, setProducts] = useState(false);
  const [done, setDone] = useState<{ slug: string; text: string } | null>(null);
  const load = useCallback(async () => {
    const r = await fetch('/api/scorecard/distdata', { cache: 'no-store' }); const j = await r.json().catch(() => ({}));
    if (!r.ok) { setError(j.error || L('Sin acceso.', 'No access.')); return; } setData(j); setError('');
  }, [L]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="mx-auto max-w-[1400px] space-y-4 px-4 pb-32 pt-4 sm:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="text-sm font-semibold text-[#0a3fbf]" onClick={back}>‹ {L('Scorecard', 'Scorecard')}</button>
        <h1 className="mr-auto text-xl font-bold text-slate-900">{L('Distribuidores: inventario y pedidos', 'Distributors: inventory and orders')}</h1>
        <a className={ghost} href="/api/scorecard/distdata?template=distributor-data">{L('Plantilla de datos', 'Data template')}</a>
        {data?.me.manager && <button type="button" className={ghost} onClick={() => setProducts(p => !p)}>{L('Productos SMJ', 'SMJ products')} ({data.skus.length})</button>}
      </div>
      <p className="text-sm text-slate-600">{L('Días = inventario al cierre del mes / venta diaria. Sugerido = pedido a colocar ese mes para llegar a la cobertura objetivo. Real = lo que pidió el distribuidor. Todo sale de los datos cargados.', 'Days = stock at month end / daily sales. Suggested = order to place that month to reach the target coverage. Actual = what the distributor ordered. Everything comes from the loaded data.')}</p>
      {error && <div className={card}><p className="text-sm text-rose-700">{error}</p></div>}
      {!data && !error && <p className="text-sm text-slate-500">{L('Cargando…', 'Loading…')}</p>}
      {data && products && <Products skus={data.skus} onChange={load} L={L} />}
      {data && !data.skus.length && <div className={`${card} border-amber-300 bg-amber-50`}><p className="text-sm text-amber-900">{L('Todavía no hay productos SMJ cargados. Sin ellos no se puede validar ni agrupar por marca.', 'There are no SMJ products yet. Without them nothing can be validated or grouped by brand.')} {data.me.manager ? L('Súbelos en «Productos SMJ».', 'Upload them in “SMJ products”.') : L('Pídeselo a un administrador del scorecard.', 'Ask a scorecard administrator.')}</p></div>}
      {data?.rows.map(r => (
        <section key={r.slug} className={card}>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="text-left text-base font-semibold text-slate-900 hover:text-[#0a3fbf]" onClick={() => open(r.slug)}>{r.name}</button>
            <span className="text-sm text-slate-500">{r.country}</span>
            {r.hasData && r.status && <StatusChip s={r.status} L={L} />}
            {!!r.alerts && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">{L('Alertas en la última carga', 'Alerts in the last load')}: {r.alerts}</span>}
            {r.asOf && <span className="text-xs text-slate-500">{L('Inventario al', 'Stock as of')} {r.asOf} · {L('venta diaria de', 'daily sales from')} {r.rateFrom} {L('a', 'to')} {r.rateTo} ({r.rateDays} {L('días', 'days')})</span>}
            {r.canEdit && <button type="button" className={`${ghost} ml-auto`} onClick={() => setLoading(l => (l === r.slug ? '' : r.slug))}>{L('Cargar datos del distribuidor', 'Load distributor data')}</button>}
          </div>
          {done?.slug === r.slug && <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{done.text}</p>}
          {loading === r.slug && <div className="mt-3"><DistDataLoad slug={r.slug} onDone={text => { setLoading(''); setDone({ slug: r.slug, text }); load(); }} L={L} locale={locale} /></div>}
          {!r.hasData ? <p className="mt-2 text-sm text-slate-500">{L('Sin datos todavía.', 'No data yet.')}</p> : <LinesTable r={r} L={L} locale={locale} />}
          {!!r.unknownSkus?.length && <p className="mt-2 text-xs text-amber-800">{L('Productos sin marca en el maestro SMJ', 'Products with no brand in the SMJ list')}: {r.unknownSkus.join(', ')}</p>}
          {r.hasData && r.canEdit && <ParamsEditor slug={r.slug} L={L} onSaved={load} />}
        </section>
      ))}
    </div>
  );
}

function StatusChip({ s, L }: { s: Status; L: L }) {
  const map = { 'on-time': ['bg-emerald-100 text-emerald-800', L('a tiempo', 'on time')], late: ['bg-amber-100 text-amber-800', L('tarde', 'late')], missing: ['bg-rose-100 text-rose-800', L('falta el envío', 'file missing')], none: ['bg-slate-100 text-slate-700', L('sin cargas', 'no loads')] } as const;
  const [c, t] = map[s.state];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${c}`}>{t}{s.last && <> · {L('última carga', 'last load')} {s.last.slice(0, 10)}</>}</span>;
}

function LinesTable({ r, L, locale }: { r: Row; L: L; locale: string }) {
  const [openB, setOpenB] = useState<Record<string, boolean>>({});
  const months = [...(r.closedMonths || []), ...(r.months || [])];
  const head = 'whitespace-nowrap px-2 py-1.5 text-right text-[11px] font-semibold uppercase tracking-wide text-slate-500';
  const row = (l: Line, sub: boolean) => (
    <tr key={l.key} className={sub ? 'bg-slate-50/60' : 'border-t border-[#eef2f9]'}>
      <td className={`sticky left-0 z-10 whitespace-nowrap bg-white px-2 py-1.5 text-sm ${sub ? 'pl-6 text-slate-600' : 'font-semibold text-slate-900'}`}>
        {!sub && l.skus?.length ? <button type="button" className="mr-1 text-[#0a3fbf]" onClick={() => setOpenB(o => ({ ...o, [l.key]: !o[l.key] }))}>{openB[l.key] ? '▾' : '▸'}</button> : null}
        {l.label}
        <span className="ml-2 text-xs font-normal text-slate-500">{Math.round(l.rate * 10) / 10}/{L('día', 'day')}</span>
        {l.risk.atRisk > 0 && <span className="ml-2 rounded bg-rose-100 px-1.5 text-[11px] font-semibold text-rose-800" title={L('Cajas que no se venden antes de su best before al ritmo actual', 'Cases that won’t sell before their best-before at the current pace')}>{n0(l.risk.atRisk, locale)} {L('en riesgo', 'at risk')}</span>}
      </td>
      {l.months.map(m => {
        const red = m.kind === 'projected' && (m.low || m.stockout) || (m.kind === 'closed' && m.days != null && m.days < l.coverage);
        return (
          <td key={m.month} className={`whitespace-nowrap px-2 py-1.5 text-right align-top text-sm ${m.kind === 'closed' ? 'bg-slate-50' : ''}`}>
            <div className={`font-semibold ${red ? 'text-rose-700' : 'text-slate-900'}`}>{m.days == null ? '–' : `${m.days}d`}{m.stockout && ' ⚠'}</div>
            {m.kind === 'projected' && <div className="text-[11px] text-slate-500">{L('sug.', 'sug.')} {n0(m.suggested, locale)}</div>}
            {(m.real > 0 || m.kind === 'projected') && <div className="text-[11px] text-slate-500">{L('real', 'actual')} {m.real ? n0(m.real, locale) : '–'}{m.diff != null && <span className={m.diff < 0 ? ' text-rose-700' : ' text-emerald-700'}> ({m.diff > 0 ? '+' : ''}{n0(m.diff, locale)})</span>}</div>}
            {m.arrivals > 0 && <div className="text-[11px] text-[#0a3fbf]">↓ {n0(m.arrivals, locale)}</div>}
          </td>
        );
      })}
    </tr>
  );
  const lines = r.lines || [];
  const totals = months.map((m, i) => ({ sug: lines.reduce((a, l) => a + (l.months[i]?.suggested || 0), 0), real: lines.reduce((a, l) => a + (l.months[i]?.real || 0), 0), month: m }));
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="min-w-full border-collapse">
        <thead><tr><th className={`${head} sticky left-0 z-10 bg-white text-left`}>{L('Marca', 'Brand')}</th>{months.map((m, i) => <th key={m} className={`${head} ${i < (r.closedMonths?.length || 0) ? 'bg-slate-50' : ''}`}>{mon(m, locale)}{i < (r.closedMonths?.length || 0) ? ` · ${L('real', 'actual')}` : ''}</th>)}</tr></thead>
        <tbody>
          {lines.map(l => <React.Fragment key={l.key}>{row(l, false)}{openB[l.key] && l.skus?.map(s => row(s, true))}</React.Fragment>)}
          <tr className="border-t-2 border-[#dbe4f3]"><td className="sticky left-0 z-10 bg-white px-2 py-1.5 text-sm font-semibold">{L('Total', 'Total')}</td>{totals.map((t, i) => <td key={t.month} className="px-2 py-1.5 text-right text-[11px] text-slate-600">{i >= (r.closedMonths?.length || 0) && <div>{L('sug.', 'sug.')} {n0(t.sug, locale)}</div>}{t.real > 0 && <div>{L('real', 'actual')} {n0(t.real, locale)}</div>}</td>)}</tr>
        </tbody>
      </table>
      <p className="mt-1 text-[11px] text-slate-500">{L('Rojo: por debajo de la cobertura objetivo', 'Red: below the target coverage')} ({r.coverage} {L('días', 'days')}) {L('o se acaba el inventario (⚠). ↓ = llegada de POs.', 'or stock runs out (⚠). ↓ = PO arrivals.')}</p>
    </div>
  );
}

export function DistDataLoad({ slug, onDone, L, locale }: { slug: string; onDone: (message: string) => void; L: L; locale: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [period, setPeriod] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const [mapping, setMapping] = useState<Record<string, Record<string, string>>>({});
  const [equiv, setEquiv] = useState<Record<string, string>>({});
  const [pv, setPv] = useState<{ previewId: string; preview: Preview } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function preview(over?: { mapping?: typeof mapping; equiv?: typeof equiv }) {
    if (!file) return; setBusy(true); setMsg(null);
    try {
      const b64 = await toB64(file);
      const { ok, j } = await post({ action: 'preview', d: slug, file: b64, fileName: file.name, period: period.from || period.to ? period : null, mapping: over?.mapping ?? mapping, equiv: over?.equiv ?? equiv });
      if (!ok) { setMsg({ ok: false, text: j.error || L('No se pudo leer.', 'Could not read it.') }); setPv(null); return; }
      setPv(j);
    } finally { setBusy(false); }
  }
  async function apply() {
    if (!pv) return; setBusy(true);
    const { ok, j } = await post({ action: 'apply', previewId: pv.previewId }); setBusy(false);
    if (!ok) { setMsg({ ok: false, text: j.error || L('No se pudo guardar.', 'Could not save.') }); return; }
    const kp = (j.proposed || []).reduce((a: number, p: { kpis: string[] }) => a + p.kpis.length, 0);
    const text = `${L('Carga aceptada.', 'Load accepted.')} ${kp ? L(`${kp} indicadores quedaron por aceptar en el Score.`, `${kp} indicators are waiting to be accepted in Score.`) : ''} ${j.fiche?.ok ? L('La ficha del Cerebro recibió la novedad.', 'The Brain profile got the update.') : ''}`.trim();
    setMsg({ ok: true, text }); setPv(null); setFile(null); onDone(text);
  }
  const p = pv?.preview;
  return (
    <div className="rounded-xl border border-[#dbe4f3] bg-[#f8faff] p-3">
      <div className="flex flex-wrap items-end gap-3">
        <div><label className={lbl}>{L('Archivo (.xlsx con las hojas, o un .csv por tabla)', 'File (.xlsx with the sheets, or one .csv per table)')}</label><input type="file" accept=".xlsx,.csv,.txt" onChange={e => { setFile(e.target.files?.[0] || null); setPv(null); setMsg(null); }} className="text-sm" /></div>
        <div><label className={lbl}>{L('Período desde (opcional)', 'Period from (optional)')}</label><input type="date" className={input} value={period.from} onChange={e => setPeriod(x => ({ ...x, from: e.target.value }))} /></div>
        <div><label className={lbl}>{L('hasta', 'to')}</label><input type="date" className={input} value={period.to} onChange={e => setPeriod(x => ({ ...x, to: e.target.value }))} /></div>
        <button type="button" className={btn} disabled={!file || busy} onClick={() => preview()}>{busy ? L('Leyendo…', 'Reading…') : L('Ver vista previa', 'Preview')}</button>
        <a className="text-xs font-semibold text-[#0a3fbf]" href={`/api/scorecard/distdata?template=distributor-data&d=${slug}`}>{L('Plantilla para este distribuidor', 'Template for this distributor')}</a>
      </div>
      {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}
      {p && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-slate-800">{p.summary || L('Nada que cargar.', 'Nothing to load.')}</p>
          {!!p.errorCount && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-2">
              <p className="text-sm font-semibold text-rose-800">{p.errorCount} {L('errores: hay que corregirlos antes de cargar', 'errors: fix them before loading')}</p>
              <ul className="mt-1 max-h-48 list-disc overflow-auto pl-5 text-xs text-rose-800">{p.errors.filter(e => e.code !== 'sku').map((e, i) => <li key={i}>{e.text}</li>)}</ul>
            </div>
          )}
          {!!p.unknownSkus.length && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2">
              <p className="text-sm font-semibold text-amber-900">{L('Códigos que no están en el maestro SMJ: dime a qué producto SMJ corresponde cada uno (se recuerda para este distribuidor).', 'Codes not in the SMJ list: say which SMJ product each one is (remembered for this distributor).')}</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">{p.unknownSkus.slice(0, 60).map(u => <label key={u.code} className="flex items-center gap-2 text-xs"><span className="w-40 truncate font-mono">{u.code} ({u.rows})</span><input className={input} placeholder="SMJ sku_code" value={equiv[u.code] || ''} onChange={e => setEquiv(x => ({ ...x, [u.code]: e.target.value }))} /></label>)}</div>
              <button type="button" className={`${ghost} mt-2`} disabled={busy} onClick={() => preview({ equiv })}>{L('Aplicar equivalencias y volver a revisar', 'Apply mappings and check again')}</button>
            </div>
          )}
          {p.sheets.filter(s => s.table && (s.unmapped.length || s.missing.length)).map(s => (
            <div key={s.sheet} className="rounded-lg border border-[#dbe4f3] bg-white p-2">
              <p className="text-xs font-semibold text-slate-700">{L('Hoja', 'Sheet')} «{s.sheet}» ({s.table}): {L('columnas sin asignar', 'unassigned columns')}</p>
              <div className="mt-1 flex flex-wrap gap-2">{s.unmapped.map(h => <label key={h} className="flex items-center gap-1 text-xs"><span className="font-mono">{h}</span>
                <select className="rounded border border-[#dbe4f3] px-1 py-0.5 text-xs" value={mapping[s.table!]?.[h] || ''} onChange={e => { const m = { ...mapping, [s.table!]: { ...(mapping[s.table!] || {}), [h]: e.target.value } }; setMapping(m); preview({ mapping: m }); }}>
                  <option value="">—</option><option value="ignore">{L('ignorar', 'ignore')}</option>{(FIELDS[s.table!] || []).map(f => <option key={f} value={f}>{f}</option>)}
                </select></label>)}</div>
            </div>
          ))}
          {!!p.alerts.length && (
            <details className="rounded-lg border border-amber-200 bg-amber-50 p-2" open={p.alerts.length <= 6}>
              <summary className="cursor-pointer text-sm font-semibold text-amber-900">{p.alerts.length} {L('alertas (dejan cargar; revísalas antes de aceptar)', 'alerts (you can load; check them before accepting)')}</summary>
              <ul className="mt-1 max-h-48 list-disc overflow-auto pl-5 text-xs text-amber-900">{p.alerts.map((a, i) => <li key={i}>{a.text}</li>)}</ul>
            </details>
          )}
          {p.ok && (
            <>
              <div className="flex flex-wrap gap-3 text-xs text-slate-600">
                {p.periods.map((x, i) => <span key={i}>{x.table}: {x.from === x.to ? x.from : `${x.from} → ${x.to}`}{x.grain === 'month' ? ` (${L('por mes', 'monthly')})` : ''}</span>)}
                {Object.entries(p.replaced).filter(([, v]) => v).map(([k, v]) => <span key={k} className="text-amber-800">{L('reemplaza', 'replaces')} {v} {k}</span>)}
              </div>
              {!!p.after.brands.length && (
                <div className="overflow-x-auto"><table className="text-xs"><thead><tr><th className="px-2 text-left">{L('Marca', 'Brand')}</th><th className="px-2 text-right">{L('venta/día', 'sales/day')}</th>{p.after.months.map(m => <th key={m} className="px-2 text-right">{mon(m, locale)}</th>)}</tr></thead>
                  <tbody>{p.after.brands.map(b => <tr key={b.brand} className="border-t border-[#eef2f9]"><td className="px-2 font-semibold">{b.brand}</td><td className="px-2 text-right">{b.rate}</td>{b.days.map((dd, i) => <td key={i} className="px-2 text-right">{dd ?? '–'}d · {L('sug.', 'sug.')} {n0(b.suggested[i], locale)}</td>)}</tr>)}</tbody></table></div>
              )}
              {!!p.kpis.length && <div className="text-xs text-slate-700"><p className="font-semibold">{L('Indicadores que quedarán por aceptar en el Score', 'Indicators that will wait to be accepted in Score')}:</p>{p.kpis.map(k => <p key={k.ym}>{k.ym}: {k.values.map(v => `${v.kpi} ${v.v}`).join(' · ')}</p>)}</div>}
              <button type="button" className={btn} disabled={busy} onClick={apply}>{L('Aceptar y cargar', 'Accept and load')}</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ParamsEditor({ slug, L, onSaved }: { slug: string; L: L; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [p, setP] = useState<Params | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { if (open && !p) fetch(`/api/scorecard/distdata?d=${slug}`, { cache: 'no-store' }).then(r => r.json()).then(j => setP(j.params || null)).catch(() => {}); }, [open, p, slug]);
  const f = (k: keyof Params, label: string) => <label className="text-xs"><span className={lbl}>{label}</span><input className={input} type="number" value={p?.[k] == null ? '' : String(p[k])} onChange={e => setP(x => (x ? { ...x, [k]: e.target.value === '' ? null : Number(e.target.value) } as Params : x))} /></label>;
  return (
    <details className="mt-3" open={open} onToggle={e => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-xs font-semibold text-[#0a3fbf]">{L('Parámetros del distribuidor', 'Distributor settings')}</summary>
      {p && <div className="mt-2 grid gap-2 sm:grid-cols-4">
        {f('coverageDays', L('Cobertura objetivo (días)', 'Target coverage (days)'))}{f('leadTimeDays', L('Tránsito (días)', 'Lead time (days)'))}{f('orderDay', L('Día del pedido', 'Order day'))}{f('orderAheadDays', L('Anticipación acordada (días)', 'Agreed lead (days)'))}
        {f('closeDay', L('Día límite del envío', 'File due day'))}{f('universe', L('Universo de puntos objetivo', 'Target outlets'))}{f('paymentTerms', L('Plazo de pago (días)', 'Payment terms (days)'))}
        <label className="text-xs"><span className={lbl}>{L('Nivel de envío', 'Sending level')}</span><select className={input} value={p.level} onChange={e => setP({ ...p, level: e.target.value as Params['level'] })}><option value="basic">basic</option><option value="standard">standard</option></select></label>
        <div className="sm:col-span-4"><button type="button" className={ghost} onClick={async () => { const { ok, j } = await post({ action: 'params', d: slug, params: p }); setMsg(ok ? L('Guardado.', 'Saved.') : j.error || ''); if (ok) onSaved(); }}>{L('Guardar', 'Save')}</button> <span className="text-xs text-slate-600">{msg}</span></div>
      </div>}
    </details>
  );
}

function Products({ skus, onChange, L }: { skus: Sku[]; onChange: () => void; L: L }) {
  const [msg, setMsg] = useState('');
  const [row, setRow] = useState<Sku>({ code: '', brand: '', priority: false, active: true });
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold text-slate-900">{L('Productos SMJ (maestro)', 'SMJ products (master)')}</h2>
        <a className={ghost} href="/api/scorecard/distdata?template=skus">{L('Bajar en Excel', 'Download as Excel')}</a>
        <label className={`${ghost} cursor-pointer`}>{L('Subir Excel o CSV', 'Upload Excel or CSV')}<input type="file" accept=".xlsx,.csv" className="hidden" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; const { ok, j } = await post({ action: 'skuUpload', file: await toB64(f), fileName: f.name }); setMsg(ok ? L(`Leídos ${j.read} productos.`, `Read ${j.read} products.`) : j.error); if (ok) onChange(); }} /></label>
      </div>
      <p className="mt-1 text-xs text-slate-500">{L('Columnas: sku_code, brand, flavour, size, units_per_case, shelf_life_days, priority (yes/no), active (yes/no). El código es el de Epicor.', 'Columns: sku_code, brand, flavour, size, units_per_case, shelf_life_days, priority (yes/no), active (yes/no). The code is the Epicor one.')}</p>
      {msg && <p className="mt-1 text-sm text-slate-700">{msg}</p>}
      <div className="mt-2 flex flex-wrap items-end gap-2 text-xs">
        {(['code', 'brand', 'flavour', 'size'] as const).map(k => <label key={k}><span className={lbl}>{k}</span><input className={input} value={(row as any)[k] || ''} onChange={e => setRow({ ...row, [k]: e.target.value })} /></label>)}
        <label><span className={lbl}>shelf_life_days</span><input className={input} type="number" value={row.shelfLifeDays ?? ''} onChange={e => setRow({ ...row, shelfLifeDays: e.target.value ? Number(e.target.value) : undefined })} /></label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={row.priority} onChange={e => setRow({ ...row, priority: e.target.checked })} /> priority</label>
        <button type="button" className={ghost} disabled={!row.code || !row.brand} onClick={async () => { const { ok, j } = await post({ action: 'skus', skus: [row] }); setMsg(ok ? L('Guardado.', 'Saved.') : j.error); if (ok) { setRow({ code: '', brand: '', priority: false, active: true }); onChange(); } }}>{L('Agregar', 'Add')}</button>
      </div>
      <div className="mt-3 max-h-80 overflow-auto"><table className="w-full text-xs"><thead><tr className="text-left text-slate-500"><th className="px-2">code</th><th className="px-2">brand</th><th className="px-2">flavour</th><th className="px-2">size</th><th className="px-2">shelf life</th><th className="px-2">priority</th><th /></tr></thead>
        <tbody>{skus.map(s => <tr key={s.code} className="border-t border-[#eef2f9]"><td className="px-2 font-mono">{s.code}</td><td className="px-2">{s.brand}</td><td className="px-2">{s.flavour}</td><td className="px-2">{s.size}</td><td className="px-2">{s.shelfLifeDays ?? ''}</td><td className="px-2">{s.priority ? '★' : ''}</td><td className="px-2 text-right"><button type="button" className="text-rose-700" onClick={async () => { if (!confirm(`${s.code}?`)) return; await post({ action: 'skuDelete', code: s.code }); onChange(); }}>×</button></td></tr>)}</tbody></table></div>
    </section>
  );
}
