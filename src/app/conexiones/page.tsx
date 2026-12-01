'use client';
import React, { useCallback, useEffect, useState } from 'react';
import PageHero from '@/components/PageHero';
import { useUiLang } from '@/lib/uiLang';

/* Connections: cada persona conecta su Microsoft 365 una vez (OneDrive, Outlook, Power BI). Sirve a todo el Cerebro. */

type Service = 'onedrive' | 'outlook' | 'powerbi';
type Sync = { at: string; ok: boolean; text: string };
type Recipe = { workspaceId: string; workspaceName: string; datasetId: string; datasetName: string; distributorColumn: string; monthColumn: string; measures: Record<string, { measure: string; fraction: boolean }> };
type Kpi = { id: string; name: string; unit: string; source: string };
type Status = {
  ready: boolean; tenant: string; kpis: Kpi[];
  connection: null | { email: string; name: string; connectedAt: string; services: Record<Service, boolean>; lastSync: Partial<Record<Service, Sync>>; outlook: { folderName: string; folderFound: boolean; since: string | null }; powerbi: { recipe: Recipe | null } };
};
const card = 'rounded-2xl border border-[#dbe4f3] bg-white p-4 shadow-[0_12px_28px_-18px_rgba(11,31,77,0.22)]';
const btn = 'rounded-xl bg-[#0a3fbf] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#08318f] disabled:opacity-50';
const ghost = 'rounded-xl border border-[#dbe4f3] bg-[#f2f6fd] px-3 py-2 text-sm font-semibold text-[#0a3fbf] hover:bg-[#e8eef9] disabled:opacity-50';
const input = 'w-full rounded-xl border border-[#dbe4f3] bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-[#0a3fbf] disabled:bg-slate-50';
const lbl = 'mb-1 block text-xs font-semibold text-slate-600';

export default function ConnectionsPage() {
  const { L, locale } = useUiLang();
  const [st, setSt] = useState<Status | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    const r = await fetch('/api/connections', { cache: 'no-store' }); const d = await r.json().catch(() => ({}));
    if (!r.ok) { setErr(d.error || L('Sin acceso.', 'No access.')); return; } setSt(d);
  }, [L]);
  useEffect(() => {
    load();
    const q = new URLSearchParams(window.location.search);
    if (q.get('connected')) setMsg({ ok: true, text: L('Microsoft 365 conectado. Ahora prende lo que quieras usar.', 'Microsoft 365 connected. Now turn on what you want to use.') });
    if (q.get('error')) setMsg({ ok: false, text: q.get('error') === 'not-ready' ? L('Todavía falta que TI de SMJ registre la app.', 'SMJ IT has not registered the app yet.') : q.get('error') === 'expired' ? L('El inicio de sesión venció. Prueba otra vez.', 'The sign-in expired. Try again.') : String(q.get('error')) });
    if (q.get('connected') || q.get('error')) try { window.history.replaceState(null, '', '/conexiones'); } catch {}
  }, [load, L]);
  const post = async (body: Record<string, unknown>, okText?: string) => {
    setBusy(String(body.action) + (body.service || '')); setMsg(null);
    const r = await fetch('/api/connections', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({})); setBusy('');
    if (!r.ok) { setMsg({ ok: false, text: d.error || L('No se pudo.', 'Could not do it.') }); return null; }
    if (okText) setMsg({ ok: true, text: okText }); else if (d.result) setMsg({ ok: d.result.ok, text: d.result.text });
    await load(); return d;
  };
  const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '');

  if (err) return <Shell L={L}><div className={card}><p className="text-sm text-rose-700">{err}</p></div></Shell>;
  if (!st) return <Shell L={L}><p className="text-sm text-slate-500">{L('Cargando…', 'Loading…')}</p></Shell>;
  const c = st.connection; const off = !st.ready || !c;
  const last = (s: Service) => c?.lastSync[s] ? <p className={`mt-2 text-xs ${c.lastSync[s]!.ok ? 'text-slate-500' : 'text-amber-700'}`}>{L('Última vez', 'Last time')}: {fmt(c.lastSync[s]!.at)} · {c.lastSync[s]!.text}</p> : null;
  const Toggle = ({ s }: { s: Service }) => (
    <label className="ml-auto flex items-center gap-2 text-sm font-semibold text-slate-700">
      <input type="checkbox" className="h-5 w-5 accent-[#0a3fbf]" disabled={off || !!busy} checked={!!c?.services[s]} onChange={e => post({ action: 'toggle', service: s, on: e.target.checked })} />
      {c?.services[s] ? L('Prendido', 'On') : L('Apagado', 'Off')}
    </label>
  );

  return (
    <Shell L={L}>
      {!st.ready && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">{L('Listo, esperando a TI de SMJ', 'Ready, waiting for SMJ IT')}</p>
          <p className="mt-1">{L('Todo está construido. Se prende cuando TI de SMJ registre la app en Microsoft 365 y ponga su identificador, el del tenant y un secreto en Render. Mientras, puedes ver cómo va a funcionar.', 'Everything is built. It turns on when SMJ IT registers the app in Microsoft 365 and puts its client ID, tenant ID and a secret in Render. Until then you can see how it will work.')}</p>
        </div>
      )}
      {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}

      <section className={`${card} flex flex-wrap items-center gap-3`}>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-slate-900">Microsoft 365</h2>
          <p className="text-sm text-slate-600">{c ? <>{L('Conectado como', 'Connected as')} <b>{c.name || c.email}</b>{c.email && c.name ? ` (${c.email})` : ''} · {L('desde', 'since')} {fmt(c.connectedAt)}</> : L('Un solo inicio de sesión con tu cuenta de SMJ da OneDrive, Outlook y Power BI. La app nunca ve tu contraseña.', 'One sign-in with your SMJ account gives OneDrive, Outlook and Power BI. The app never sees your password.')}</p>
        </div>
        {c ? <button type="button" className={ghost} disabled={!!busy} onClick={() => post({ action: 'disconnect' }, L('Desconectado. Se borraron los permisos guardados.', 'Disconnected. Saved permissions were deleted.'))}>{L('Desconectar', 'Disconnect')}</button>
          : st.ready ? <a className={btn} href="/api/connect/microsoft/start">{L('Conectar Microsoft 365', 'Connect Microsoft 365')}</a>
            : <button type="button" className={btn} disabled>{L('Conectar Microsoft 365', 'Connect Microsoft 365')}</button>}
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold text-slate-900">OneDrive</h3><Toggle s="onedrive" /></div>
        <p className="mt-1 text-sm text-slate-600">{L('Las fotos grandes (visitas, exhibiciones, evidencias, fotos que lee el scorecard) van a una carpeta que solo esta app puede ver, dentro de Apps. El Cerebro guarda la foto chica y el enlace.', 'Full-size photos (visits, displays, evidence, photos the scorecard reads) go to a folder only this app can see, inside Apps. The Brain keeps a small copy and the link.')}</p>
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold text-slate-900">Outlook</h3><Toggle s="outlook" /></div>
        <p className="mt-1 text-sm text-slate-600">{L('El Cerebro lee SOLO los correos que muevas a una carpeta llamada «Cerebro» en tu Outlook. Cada uno entra a tu Cerebro como un correo pegado: propone novedades, tareas y cifras; las del scorecard quedan por aceptar.', 'The Brain reads ONLY the emails you move to a folder named “Cerebro” in your Outlook. Each one goes to your Brain like a pasted email: it proposes updates, tasks and figures; scorecard figures wait to be accepted.')}</p>
        {c && c.services.outlook && (
          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
            <span className={c.outlook.folderFound ? 'text-emerald-700' : 'text-amber-700'}>{c.outlook.folderFound ? L('Carpeta «Cerebro» encontrada.', 'Folder “Cerebro” found.') : L('Crea la carpeta «Cerebro» en Outlook.', 'Create the folder “Cerebro” in Outlook.')}</span>
            {!c.outlook.folderFound && <button type="button" className={ghost} disabled={!!busy} onClick={() => post({ action: 'folder' })}>{L('Revisar otra vez', 'Check again')}</button>}
            <button type="button" className={ghost} disabled={!!busy} onClick={() => post({ action: 'sync', service: 'outlook' })}>{busy === 'syncoutlook' ? L('Trayendo…', 'Bringing…') : L('Traer ahora', 'Bring now')}</button>
          </div>
        )}
        {last('outlook')}
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold text-slate-900">Power BI</h3><Toggle s="powerbi" /></div>
        <p className="mt-1 text-sm text-slate-600">{L('Trae cada mes las cifras de tu receta: qué dato de tu Power BI va a cada indicador del scorecard. Corre con tu usuario, así Power BI solo da lo que ya puedes ver. Las cifras quedan por aceptar en el scorecard.', 'Brings each month the figures of your recipe: which value in your Power BI goes to each scorecard KPI. It runs with your user, so Power BI only gives what you can already see. Figures wait to be accepted in the scorecard.')}</p>
        <RecipeEditor st={st} disabled={off || !c?.services.powerbi} post={post} busy={busy} L={L} />
        {c && c.services.powerbi && c.powerbi.recipe && <div className="mt-3 flex flex-wrap items-center gap-3"><button type="button" className={ghost} disabled={!!busy} onClick={() => post({ action: 'sync', service: 'powerbi' })}>{busy === 'syncpowerbi' ? L('Trayendo…', 'Bringing…') : L('Traer ahora', 'Bring now')}</button><a className="text-sm font-semibold text-[#0a3fbf]" href="/scorecard?view=portfolio">{L('Aceptar en el scorecard', 'Accept in the scorecard')} →</a></div>}
        {last('powerbi')}
      </section>

      <p className="text-xs text-slate-500">{L('Cada día después de las 3 a.m. de Panamá se trae solo lo que esté prendido. Los permisos se guardan cifrados, fuera del Cerebro; al desconectar se borran. Ningún agente usa estas conexiones.', 'Every day after 3 a.m. Panama time, whatever is on is brought automatically. Permissions are stored encrypted, outside the Brain, and deleted when you disconnect. No agent uses these connections.')}</p>
    </Shell>
  );
}

function Shell({ children, L }: { children: React.ReactNode; L: (es: string, en: string) => string }) {
  return (
    <div className="mx-auto max-w-4xl space-y-4 px-4 pb-28 pt-4 sm:px-6">
      <PageHero title={L('Conexiones', 'Connections')} subtitle={L('Conecta tu Microsoft 365 una vez: OneDrive, Outlook y Power BI, para todo el Cerebro.', 'Connect your Microsoft 365 once: OneDrive, Outlook and Power BI, for the whole Brain.')} />
      {children}
    </div>
  );
}

function RecipeEditor({ st, disabled, post, busy, L }: { st: Status; disabled: boolean; post: (b: Record<string, unknown>, ok?: string) => Promise<any>; busy: string; L: (es: string, en: string) => string }) {
  const saved = st.connection?.powerbi.recipe || null;
  const empty: Recipe = { workspaceId: '', workspaceName: '', datasetId: '', datasetName: '', distributorColumn: '', monthColumn: '', measures: {} };
  const [r, setR] = useState<Recipe>(saved || empty);
  const [ws, setWs] = useState<{ id: string; name: string }[]>([]);
  const [ds, setDs] = useState<{ id: string; name: string }[]>([]);
  const [rows, setRows] = useState<{ distributor: string; month: string | null; values: Record<string, number | null> }[] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => { if (saved) setR(saved); }, [saved]);
  const kpis = all ? st.kpis : st.kpis.filter(k => k.source === 'powerbi');
  const setM = (id: string, patch: Partial<{ measure: string; fraction: boolean }>) => setR(x => ({ ...x, measures: { ...x.measures, [id]: { ...{ measure: '', fraction: true }, ...(x.measures[id] || {}), ...patch } } }));
  const clean = (): Recipe => ({ ...r, measures: Object.fromEntries(Object.entries(r.measures).filter(([, m]) => m.measure.trim())) });
  return (
    <div className={`mt-3 space-y-3 ${disabled ? 'opacity-60' : ''}`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={lbl} htmlFor="pbi-ws">{L('Espacio de trabajo', 'Workspace')}</label>
          <div className="flex gap-2"><select id="pbi-ws" className={input} disabled={disabled} value={r.workspaceId} onChange={e => { const w = ws.find(x => x.id === e.target.value); setR({ ...r, workspaceId: e.target.value, workspaceName: w?.name || '', datasetId: '', datasetName: '' }); setDs([]); if (e.target.value) post({ action: 'datasets', workspaceId: e.target.value }).then(d => d && setDs(d.datasets)); }}>
            <option value="">{r.workspaceName || L('— elige —', '— pick —')}</option>{ws.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
            <button type="button" className={ghost} disabled={disabled || !!busy} onClick={() => post({ action: 'workspaces' }).then(d => d && setWs(d.workspaces))}>{L('Cargar', 'Load')}</button></div></div>
        <div><label className={lbl} htmlFor="pbi-ds">Dataset</label>
          <select id="pbi-ds" className={input} disabled={disabled} value={r.datasetId} onChange={e => { const x = ds.find(y => y.id === e.target.value); setR({ ...r, datasetId: e.target.value, datasetName: x?.name || '' }); }}>
            <option value="">{r.datasetName || L('— elige —', '— pick —')}</option>{ds.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        <div><label className={lbl} htmlFor="pbi-dc">{L('Columna del distribuidor', 'Distributor column')}</label><input id="pbi-dc" className={`${input} font-mono`} disabled={disabled} value={r.distributorColumn} onChange={e => setR({ ...r, distributorColumn: e.target.value })} placeholder="'Customers'[Name]" /></div>
        <div><label className={lbl} htmlFor="pbi-mc">{L('Columna del mes', 'Month column')}</label><input id="pbi-mc" className={`${input} font-mono`} disabled={disabled} value={r.monthColumn} onChange={e => setR({ ...r, monthColumn: e.target.value })} placeholder="'Calendar'[Month]" /></div>
      </div>
      <div>
        <div className="mb-1 flex items-center gap-2"><span className={lbl}>{L('Medida de Power BI para cada indicador', 'Power BI measure for each KPI')}</span><label className="ml-auto flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />{L('Ver todos los indicadores', 'Show all KPIs')}</label></div>
        <div className="divide-y divide-[#eef2f9] rounded-xl border border-[#eef2f9]">
          {kpis.map(k => (
            <div key={k.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="w-56 text-slate-800">{k.name}</span>
              <input className={`${input} min-w-[200px] flex-1 font-mono`} disabled={disabled} aria-label={k.name} value={r.measures[k.id]?.measure || ''} onChange={e => setM(k.id, { measure: e.target.value })} placeholder="[Measure name]" />
              {k.unit === '%' && <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" disabled={disabled} checked={r.measures[k.id]?.fraction !== false} onChange={e => setM(k.id, { fraction: e.target.checked })} />{L('viene como 0.96', 'comes as 0.96')}</label>}
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={ghost} disabled={disabled || !!busy} onClick={() => post({ action: 'test', recipe: clean() }).then(d => d && setRows(d.rows))}>{busy === 'test' ? L('Probando…', 'Testing…') : L('Probar', 'Test')}</button>
        <button type="button" className={btn} disabled={disabled || !!busy} onClick={() => post({ action: 'recipe', recipe: clean() }, L('Receta guardada.', 'Recipe saved.'))}>{L('Guardar receta', 'Save recipe')}</button>
      </div>
      {rows && (
        <div className="overflow-x-auto rounded-xl border border-[#eef2f9]">
          {rows.length === 0 ? <p className="p-3 text-sm text-slate-500">{L('La consulta no trajo filas.', 'The query brought no rows.')}</p> : (
            <table className="w-full text-xs"><thead><tr className="text-left text-slate-500"><th className="px-3 py-2">{L('Distribuidor', 'Distributor')}</th><th className="px-2 py-2">{L('Mes', 'Month')}</th>{Object.keys(rows[0].values).map(k => <th key={k} className="px-2 py-2 text-right">{k}</th>)}</tr></thead>
              <tbody>{rows.map((x, i) => <tr key={i} className="border-t border-[#eef2f9]"><td className="px-3 py-1.5">{x.distributor}</td><td className="px-2 py-1.5">{x.month || '?'}</td>{Object.values(x.values).map((v, j) => <td key={j} className="px-2 py-1.5 text-right font-mono">{v ?? '–'}</td>)}</tr>)}</tbody></table>
          )}
        </div>
      )}
    </div>
  );
}
