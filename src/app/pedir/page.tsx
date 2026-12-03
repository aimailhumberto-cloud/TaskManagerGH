'use client';
import React, { useCallback, useEffect, useState } from 'react';
import PageHero from '@/components/PageHero';
import { useUiLang } from '@/lib/uiLang';
import { caseOf } from '@/lib/cerebro/cases';

type Req = { partial?: { saved: string[]; changeId?: string }; waitWhy?: string[]; id: string; at: string; by: string; text: string; status: string; plan: string[]; why?: string; results?: string[]; message?: string; changeId?: string; model?: string; ms?: number; confidence?: number | null; decidedBy?: string; decidedVia?: string; decidedAt?: string; dialog?: { q: string; a?: string }[]; recognized?: { id: string; name: string; type: string; verification?: string; isNew?: boolean }[]; links?: { label: string; href: string }[]; summary?: string; kind?: string; obs?: { supuso: string[]; fuertes: string[]; avisos: string[]; falta: string[]; jev?: { fiel: number | null; coherente?: number | null; error?: string; motivo?: string } }; esperaPersona?: boolean; report?: { hecho: string[]; esperando: string[]; noHice: string[] }; replacedBy?: string; closedAt?: string; approvalWords?: string; confirm?: { phrase: string; first?: string } };
type Auto = { agenda: boolean; novedades: boolean; contactos: boolean; cifras: boolean };
type Settings = { workLang?: 'es' | 'en'; workLangSet?: boolean; models: { rapido: string; grande: string }; mode: 'proponer' | 'auto' | 'mixto'; auto: Auto; bigTouch: number; bigCreate: number; agentCanApprove: boolean; threshold: number; visibilidadPorDefecto?: 'public' | 'private' | 'confidential' | null; motorEventos?: boolean };
type Msg = { id: string; at: string; role: 'user' | 'brain'; text: string; kind?: 'answer' | 'talk' | 'request' | 'error'; requestId?: string; sources?: string[]; lang?: string; model?: string };
type FollowUp = { total: number; viejos: number; texto: string };
type State = { ajustesDe?: 'propios' | 'base' | 'fabrica'; followUp?: FollowUp | null; chat?: Msg[]; chatRequests?: Record<string, Req>; ready: boolean; jev: boolean; settings: Settings; usage: { today: { calls: number; usd: number }; month: { calls: number; usd: number }; avgMs: number; unknownPrice: boolean }; canApprove: boolean; pending: Req[]; questions?: Req[]; review?: { id: string; kind: string; text: string; at: string }[]; recent: Req[] };
const card = 'rounded-2xl border border-[#dbe4f3] bg-white p-5 shadow-[0_12px_28px_-18px_rgba(11,31,77,0.22)]';
const input = 'w-full rounded-xl border border-[#dbe4f3] bg-white px-3 py-2 text-sm outline-none focus:border-[#0a3fbf]';
const btn = 'rounded-xl bg-[#0a3fbf] px-4 py-2 text-sm font-semibold text-white hover:bg-[#08318f] disabled:opacity-50';
const ghost = 'rounded-xl border border-[#dbe4f3] bg-white px-4 py-2 text-sm font-semibold text-[#0a3fbf] hover:bg-[#eef3fb] disabled:opacity-50';

export default function PedirPage() {
  const { L, lang, locale } = useUiLang();
  const [st, setSt] = useState<State | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<Req | null>(null);
  const [models, setModels] = useState<string[] | null>(null);
  const [test, setTest] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [reply, setReply] = useState('');
  const [omit, setOmit] = useState<Record<string, number[]>>({});
  const [phrase, setPhrase] = useState<Record<string, string>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [exp, setExp] = useState<Record<string, string | null>>({}); // expediente abierto por caso
  const [motive, setMotive] = useState<Record<string, string | undefined>>({}); // motivo al cancelar un caso
  const [pending, setPending] = useState<string | null>(null); // mensaje que se está enviando
  const [readMode, setReadMode] = useState(false);
  const [detail, setDetail] = useState<Record<string, string>>({});
  const [listening, setListening] = useState(false);
  type Call = { id: string; at: string; actor: string; method: string; action?: string; campos: string[]; tieneMd: boolean; mdChars: number; textChars: number; arreglos: string[]; status?: number; blocked?: boolean; repeated?: boolean; salida?: { status?: string; mensaje?: string } };
  const [calls, setCalls] = useState<Call[] | null>(null);
  const loadCalls = async () => { const r = await fetch('/api/agent/cerebro?caja=1&n=30', { cache: 'no-store' }); const d = await r.json().catch(() => ({})); setCalls(r.ok ? d.llamadas || [] : []); };
  const endRef = React.useRef<HTMLDivElement>(null);
  const taRef = React.useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/agent/cerebro?uiLang=${lang}`, { cache: 'no-store' }); const d = await r.json().catch(() => ({}));
    if (r.ok) setSt(d); else setError(d.error || L('Sin acceso.', 'No access.'));
  }, [lang]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  const post = async (body: unknown) => {
    const r = await fetch('/api/agent/cerebro', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uiLang: lang, ...(body as object) }) });
    return { r, d: await r.json().catch(() => ({})) };
  };
  async function send() {
    const t = text.trim(); if (t.length < 2 || pending) return;
    setPending(t); setText(''); setError(null);
    const { r, d } = await post({ action: 'chat', text: t, ...(readMode ? { mode: 'leer' } : {}) });
    if (!r.ok && !d.added) { setError(d.error || L('No se pudo.', 'That did not work.')); setText(t); }
    if (readMode) setReadMode(false);
    setPending(null); await load();
  }
  async function newThread() { if (!confirm(L('¿Empezar un hilo nuevo? El anterior se borra de esta pantalla (los cambios hechos siguen en el diario).', 'Start a new thread? The old one is cleared from this screen (changes made stay in the journal).'))) return; await post({ action: 'chat_reset' }); setDetail({}); load(); }
  async function moreDetail(m: Msg, q: string) {
    setBusy('detail' + m.id);
    const { r, d } = await post({ action: 'consultar', q, size: 'completo' });
    if (r.ok) setDetail(x => ({ ...x, [m.id]: d.answer })); else setError(d.error || L('No encontré más.', 'I found nothing more.'));
    setBusy(null);
  }
  function dictate() {
    const SR = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;
    if (!SR) { setError(L('Tu navegador no dicta. En el celular usa el micrófono del teclado.', 'Your browser cannot dictate. On your phone use the keyboard microphone.')); return; }
    const rec = new SR(); rec.lang = lang === 'en' ? 'en-US' : 'es-PA'; rec.interimResults = false; rec.continuous = false;
    rec.onresult = (e: any) => { const tr = Array.from(e.results).map((x: any) => x[0]?.transcript || '').join(' ').trim(); if (tr) setText(p => (p ? `${p} ${tr}` : tr)); };
    rec.onend = () => setListening(false); rec.onerror = () => setListening(false);
    setListening(true); rec.start();
  }
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [st?.chat?.length, pending]);
  useEffect(() => { const el = taRef.current; if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 140) + 'px'; } }, [text]);
  async function responder(id: string) {
    if (!reply.trim()) return;
    setBusy('responder'); setError(null);
    const { d } = await post({ action: 'responder', id, text: reply });
    if (d?.id) { setLast(d); setReply(''); if (d.status === 'aplicado' || d.status === 'pendiente') setText(''); } else setError(d.error || L('No se pudo.', 'That did not work.'));
    setBusy(null); load();
  }
  async function decide(id: string, action: 'aprobar' | 'rechazar') {
    setBusy(id); setError(null);
    const { r, d } = await post({ action, id, ...(action === 'aprobar' && omit[id]?.length ? { omitir: omit[id] } : {}), ...(action === 'aprobar' && typed[id] ? { text: typed[id] } : {}) });
    if (d.needsPhrase) setPhrase(p => ({ ...p, [id]: d.needsPhrase }));
    if (!r.ok) setError(d.error || L('No se pudo.', 'That did not work.')); else if (last?.id === id) setLast(d.request);
    setBusy(null); load();
  }
  async function revisado(id: string) { await post({ action: 'revisado', id }); load(); }
  async function undo(changeId: string) {
    setBusy(changeId); setError(null);
    const r = await fetch('/api/agent/changes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'undo', changeId }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) setError(d.error || L('No se pudo deshacer.', 'Could not undo it.')); else { setLast(null); setError(null); setTest(d.message || L('Deshecho.', 'Undone.')); }
    setBusy(null); load();
  }
  async function saveSettings(patch: Partial<Settings>) { const { r, d } = await post({ action: 'ajustes', ...patch }); if (r.ok) setSt(s => (s ? { ...s, settings: d.settings } : s)); else setError(d.error || L('No se pudo guardar.', 'Could not save it.')); }
  async function openSettings() {
    setOpen(o => !o);
    if (models) return;
    const r = await fetch('/api/agent/cerebro?models=1'); const d = await r.json().catch(() => ({}));
    setModels(r.ok ? d.models : []);
  }
  async function probar() {
    setBusy('probar'); setTest(null);
    const { d } = await post({ action: 'probar' });
    const t = d.test || {}; setTest(Object.entries(t).map(([k, v]: [string, any]) => `${k === 'rapido' ? L('Rápido', 'Fast') : L('Grande', 'Large')} (${v.model}): ${v.ok ? `${L('responde en', 'answers in')} ${(v.ms / 1000).toFixed(1)} s` : v.error}`).join(' · ') || d.error || L('Sin respuesta.', 'No answer.'));
    setBusy(null);
  }
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const STATUS: Record<string, [string, string]> = {
    aplicado: [L('Hecho', 'Done'), 'bg-emerald-100 text-emerald-800'], pendiente: [L('Por aprobar', 'To approve'), 'bg-amber-100 text-amber-800'], rechazado: [L('Rechazado', 'Rejected'), 'bg-slate-100 text-slate-600'], reemplazado: [L('Reemplazada', 'Replaced'), 'bg-slate-100 text-slate-600'], sin_cambios: [L('Sin cambios', 'No changes'), 'bg-slate-100 text-slate-600'], cancelado: [L('Cancelado', 'Cancelled'), 'bg-slate-100 text-slate-600'],
    pregunta: [L('Falta un dato', 'Needs detail'), 'bg-sky-100 text-sky-800'], no_entendido: [L('No entendido', 'Not understood'), 'bg-rose-100 text-rose-700'], fallo: [L('Falló', 'Failed'), 'bg-rose-100 text-rose-700'],
  };
  const Badge = ({ s }: { s: string }) => <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[s]?.[1] || 'bg-slate-100'}`}>{STATUS[s]?.[0] || s}</span>;
  const TYPE: Record<string, string> = { person: L('persona', 'person'), distributor: L('distribuidor', 'distributor'), brand: L('marca', 'brand'), market: L('mercado', 'market'), customer: L('cliente', 'customer'), organization: L('organización', 'organization'), department: L('departamento', 'department') };
  async function toggleExp(id: string) {
    if (exp[id] != null) { setExp(e => ({ ...e, [id]: null })); return; }
    try { const d = await (await fetch(`/api/agent/cerebro?id=${encodeURIComponent(id)}`)).json(); setExp(e => ({ ...e, [id]: d.expedienteMd || L('Este caso no tiene expediente.', 'This case has no case file.') })); } catch { setError(L('No se pudo abrir el expediente.', 'The case file could not be opened.')); }
  }
  async function cancelCase(id: string) {
    setBusy(id); setError(null);
    const { r, d } = await post({ action: 'cancelar', id, motivo: motive[id] || '' });
    if (!r.ok) setError(d.error || L('No se pudo.', 'That did not work.')); else { setMotive(m => ({ ...m, [id]: undefined })); if (last?.id === id) setLast(d.request); }
    setBusy(null); load();
  }
  // El caso: abierto o cerrado, qué se guardó, qué no y qué quedó por confirmar; y su expediente.
  const CaseHead = ({ r }: { r: Req }) => {
    const c = caseOf(r as any, { canApprove: !!st?.canApprove });
    const kind = c.tipo === 'completo' ? L('completo', 'complete') : c.tipo === 'parcial' ? L('parcial', 'partial') : L('sin cambios', 'no changes');
    const label = c.cerrado ? `${L('Caso cerrado', 'Case closed')} · ${kind}` : c.estado === 'espera_respuesta' ? (r.esperaPersona ? L('Caso abierto · espera a que consultes', 'Case open · waiting for you to check') : L('Caso abierto · espera tu respuesta', 'Case open · waiting for your answer')) : L('Caso abierto · espera aprobación', 'Case open · waiting for approval');
    return (
      <div className={`mt-2 rounded-xl border p-3 text-xs ${c.cerrado ? 'border-emerald-200 bg-emerald-50/60' : 'border-amber-200 bg-amber-50/60'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold text-[#0b1f4d]">{label}</p>
          <button type="button" className="font-semibold text-[#0a3fbf] underline" onClick={() => toggleExp(r.id)}>{exp[r.id] != null ? L('Ocultar expediente', 'Hide case file') : L('Ver expediente', 'See case file')}</button>
        </div>
        {!c.cerrado && <p className="mt-1 text-slate-700">{L('Todavía no se guardó nada.', 'Nothing has been saved yet.')}{c.motivo ? ` ${c.motivo}` : ''}</p>}
        {c.cerrado && <p className="mt-1 text-slate-700">{L('Guardado:', 'Saved:')} {c.guardado.length || L('nada', 'nothing')}{c.porConfirmar.length ? ` · ${L('Por confirmar:', 'To confirm:')} ${c.porConfirmar.length}` : ''}{c.decididoPor ? ` · ${L('Aprobó:', 'Approved by:')} ${c.decididoPor}` : ''}</p>}
        {c.noGuardado.map((t, i) => <p key={i} className="mt-1 text-rose-700"><span className="font-semibold">{L('No guardado:', 'Not saved:')}</span> {t}</p>)}
        {!c.cerrado && (motive[r.id] === undefined
          ? <button type="button" className="mt-2 font-semibold text-rose-700 underline" onClick={() => setMotive(m => ({ ...m, [r.id]: '' }))}>{L('Cancelar este caso', 'Cancel this case')}</button>
          : <form className="mt-2 flex gap-2" onSubmit={e => { e.preventDefault(); cancelCase(r.id); }}><input className={input} value={motive[r.id] || ''} onChange={e => setMotive(m => ({ ...m, [r.id]: e.target.value }))} placeholder={L('¿Por qué se cancela?', 'Why is it cancelled?')} /><button className={ghost} disabled={!!busy || (motive[r.id] || '').trim().length < 3}>{L('Cancelar caso', 'Cancel case')}</button></form>)}
        {exp[r.id] != null && <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3 text-[11px] leading-relaxed text-slate-700">{exp[r.id]}</pre>}
      </div>
    );
  };
  const Plan = ({ r }: { r: Req }) => (
    <>
      <CaseHead r={r} />
      {!!r.recognized?.length && <p className="mt-2 text-xs text-slate-600">{L('Reconocí a:', 'I recognized:')} {r.recognized.map(x => `${x.name} (${TYPE[x.type] || x.type}${x.isNew ? `, ${L('NUEVA', 'NEW')}` : x.verification === 'verified' ? `, ${L('verificada', 'verified')}` : `, ${L('sin verificar', 'unverified')}`})`).join(' · ')}</p>}
      {r.decidedBy && (r.status === 'aplicado' || r.status === 'rechazado') && <p className="mt-2 text-xs text-slate-500">{r.status === 'rechazado' ? L('Rechazado', 'Rejected') : L('Aprobado', 'Approved')} {r.decidedVia === 'agente' ? L('por el agente', 'by the agent') : L('manualmente', 'manually')} · {r.decidedBy}{r.decidedAt ? ` · ${new Date(r.decidedAt).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}</p>}
      {r.summary && <p className="mt-2 text-sm font-semibold">{L('Encontré:', 'I found:')} {r.summary}</p>}
      {r.status === 'pendiente' && r.plan.length > 1 && st?.canApprove
        ? <ul className="mt-2 space-y-1 text-sm text-[#0b1f4d]">{r.plan.map((p, i) => { const off = (omit[r.id] || []).includes(i); return (<li key={i}><label className="flex cursor-pointer items-start gap-2"><input type="checkbox" className="mt-1" checked={!off} onChange={() => setOmit(o => ({ ...o, [r.id]: off ? (o[r.id] || []).filter(x => x !== i) : [...(o[r.id] || []), i] }))} /><span className={off ? 'text-slate-400 line-through' : ''}>{p}</span></label></li>); })}</ul>
        : <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-[#0b1f4d]">{(r.results?.length ? r.results : r.plan).map((p, i) => <li key={i}>{p}</li>)}</ol>}
      {r.obs && (r.obs.supuso.length + r.obs.fuertes.length + r.obs.avisos.length + r.obs.falta.length > 0 || r.obs.jev?.fiel != null || !!r.obs.jev?.error) && (
        <div className="mt-3 space-y-1 rounded-xl bg-[#f7f9fd] p-3 text-xs text-slate-700">
          <p className="font-semibold text-[#0b1f4d]">{L('Observaciones', 'Notes')}{r.obs.jev?.fiel != null ? ` · Jev: ${Math.round(r.obs.jev.fiel * 100)} % ${L('de confianza en el plan', 'confidence in the plan')}` : ''}{r.obs.jev?.error ? ` · ${L('Jev no respondió', 'Jev did not answer')}` : ''}{r.obs.jev?.coherente != null ? ` · ${Math.round(r.obs.jev.coherente * 100)} % ${L('coherente con lo anterior', 'consistent with before')}` : ''}</p>
          {r.obs.supuso.map((t, i) => <p key={'s' + i}><span className="font-semibold">{L('Supuse:', 'Assumed:')}</span> {t}</p>)}
          {r.obs.fuertes.map((t, i) => <p key={'f' + i} className="text-amber-800"><span className="font-semibold">{L('Ojo:', 'Check:')}</span> {t}</p>)}
          {r.obs.avisos.map((t, i) => <p key={'a' + i} className="text-amber-800"><span className="font-semibold">{L('Aviso:', 'Note:')}</span> {t}</p>)}
          {r.obs.falta.map((t, i) => <p key={'m' + i}><span className="font-semibold">{L('Falta:', 'Missing:')}</span> {t}</p>)}
        </div>)}
      {r.status === 'aplicado' && !!r.links?.length && <p className="mt-3 flex flex-wrap gap-2 text-xs">{L('Ver dónde quedó:', 'See where it went:')}{r.links.map(l => <a key={l.href} href={l.href} className="rounded-full bg-[#eef3fb] px-2.5 py-1 font-semibold text-[#0a3fbf] hover:bg-[#dbe7fb]">{l.label} →</a>)}</p>}
    </>
  );
  const Talk = ({ r }: { r: Req }) => (
    <div className="mt-2 space-y-2">
      {(r.dialog || []).map((d, i) => (<div key={i} className="space-y-1 text-sm"><p className="rounded-xl bg-[#eef3fb] px-3 py-2"><span className="font-semibold">{L('El Cerebro:', 'The brain:')}</span> {d.q}</p>{d.a && <p className="ml-6 rounded-xl bg-[#0a3fbf] px-3 py-2 text-white">{d.a}</p>}</div>))}
      {r.status === 'pregunta' && (
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); responder(r.id); }}>
          <input autoFocus className={input} value={reply} onChange={e => setReply(e.target.value)} placeholder={L('Responde solo lo que falta…', 'Answer just what is missing…')} />
          <button className={btn} disabled={!!busy}>{busy === 'responder' ? L('Pensando…', 'Thinking…') : L('Responder', 'Reply')}</button>
        </form>)}
    </div>
  );
  const Actions = ({ r }: { r: Req }) => r.status === 'pendiente' && st?.canApprove ? (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {phrase[r.id] && <label className="w-full text-sm">{L('Para borrar, escribe exactamente:', 'To delete, type exactly:')} <b>{phrase[r.id]}</b><input className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" value={typed[r.id] || ''} onChange={e => setTyped(t => ({ ...t, [r.id]: e.target.value }))} /></label>}
      <button className={btn} disabled={!!busy} onClick={() => decide(r.id, 'aprobar')}>{busy === r.id ? L('Aplicando…', 'Applying…') : L('Aprobar', 'Approve')}</button>
      <button className={ghost} disabled={!!busy} onClick={() => decide(r.id, 'rechazar')}>{L('Rechazar', 'Reject')}</button>
    </div>
  ) : r.status === 'aplicado' && r.changeId ? (
    <button className="mt-3 text-xs font-medium text-rose-700 underline underline-offset-2" disabled={!!busy} onClick={() => undo(r.changeId!)}>{L('Deshacer', 'Undo')}</button>
  ) : null;
  const s = st?.settings;

  return (
    <div className="min-h-full bg-[#f2f6fd] text-[#0b1f4d]" style={{ fontFamily: 'Poppins, system-ui, sans-serif' }}>
      <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
        <PageHero title={L('Habla con el Cerebro', 'Chat with the Brain')} subtitle={L('Pregunta o pide cambios en una sola conversación. Responde corto.', 'Ask or request changes in a single conversation. Short answers.')} />
        {st && !st.ready && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{L('El Cerebro aún no tiene modelo conectado (falta la llave de Ollama en Render). Mientras tanto responde con los datos del cerebro, sin redactar.', 'The brain has no model connected yet (Ollama key missing in Render). Meanwhile it answers from the brain data, unwritten.')}</p>}
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {test && <p className="rounded-xl bg-[#eef3fb] p-3 text-sm text-[#0b1f4d]">{test}</p>}
        <div className="flex flex-col rounded-2xl border border-[#dbe4f3] bg-white shadow-[0_12px_28px_-18px_rgba(11,31,77,0.22)]">
          <div className="flex items-center justify-between border-b border-[#eef3fb] px-4 py-2 text-xs text-slate-500">
            <span>{s?.mode === 'auto' ? L('Lo simple se aplica solo; lo grande y lo delicado espera tu aprobación.', 'Simple things apply on their own; big or sensitive ones wait for your approval.') : s?.mode === 'proponer' ? L('Nada cambia hasta que apruebes.', 'Nothing changes until you approve.') : L('Lo que marcaste como automático se aplica solo; el resto espera tu aprobación.', 'What you set as automatic applies on its own; the rest waits for your approval.')}</span>
            {!!st?.followUp?.total && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-800" title={st.followUp.texto}>{st.followUp.total} {L('pendientes de seguimiento', 'follow-up items')}</span>}
            {!!st?.chat?.length && <button className="font-semibold text-[#0a3fbf] underline underline-offset-2" onClick={newThread}>{L('Nuevo hilo', 'New thread')}</button>}
          </div>
          <div className="max-h-[min(58vh,calc(100dvh_-_470px))] min-h-[200px] space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
            {st && !st.chat?.length && !pending && (
              <div className="space-y-2 py-6 text-center text-sm text-slate-500">
                <p className="text-base font-semibold text-[#0b1f4d]">{L('¿En qué te ayudo?', 'How can I help?')}</p>
                <p>{L('Pregunta lo que el cerebro sabe o pide un cambio, con tus palabras.', 'Ask what the brain knows or request a change, in your own words.')}</p>
                <div className="flex flex-wrap justify-center gap-2 pt-1">{[L('¿Qué sabemos de MEDIMEX?', 'What do we know about MEDIMEX?'), L('Agenda una reunión con Richard mañana a las 8', 'Schedule a meeting with Richard tomorrow at 8'), L('¿Qué tengo para hoy?', 'What do I have for today?')].map(x => <button key={x} className="rounded-full border border-[#dbe4f3] px-3 py-1.5 text-xs font-medium text-[#0a3fbf] hover:bg-[#eef3fb]" onClick={() => { setText(x); taRef.current?.focus(); }}>{x}</button>)}</div>
              </div>)}
            {(st?.chat || []).map((m, i, all) => {
              const r = m.requestId ? st?.chatRequests?.[m.requestId] : undefined;
              if (m.role === 'user') return <div key={m.id} className="flex justify-end"><p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-[#0a3fbf] px-3.5 py-2 text-sm text-white">{m.text.length > 600 ? m.text.slice(0, 600) + '…' : m.text}</p></div>;
              const q = [...all.slice(0, i)].reverse().find(x => x.role === 'user')?.text || '';
              return (
                <div key={m.id} className="flex justify-start"><div className="max-w-[92%] rounded-2xl rounded-bl-md bg-[#eef3fb] px-3.5 py-2.5 text-sm">
                  {m.kind === 'error' ? <p className="text-rose-700">{m.text}</p> : (
                    <>
                      {r && <div className="mb-1"><Badge s={r.status} /></div>}
                      {m.text && !(r?.status === 'aplicado' && m.text.length < 10) && <p className="whitespace-pre-wrap leading-relaxed">{m.text}</p>}
                      {r?.why && r.status === 'pendiente' && <p className="mt-1 text-xs text-amber-700">{r.why}</p>}
                      {r && r.plan?.length > 0 && r.status !== 'pregunta' && <Plan r={r} />}
                      {r && <Actions r={r} />}
                      {m.kind === 'answer' && (<>
                        {!!m.sources?.length && <p className="mt-2 text-[11px] text-slate-500">{L('Fuentes:', 'Sources:')} {m.sources.join(' · ')}</p>}
                        {detail[m.id] ? <p className="mt-2 whitespace-pre-wrap border-t border-white pt-2 text-[13px] leading-relaxed">{detail[m.id]}</p> : <button className="mt-2 text-xs font-semibold text-[#0a3fbf] underline underline-offset-2" disabled={!!busy} onClick={() => moreDetail(m, q)}>{busy === 'detail' + m.id ? L('Buscando…', 'Searching…') : L('Más detalle', 'More detail')}</button>}
                      </>)}
                    </>)}
                </div></div>);
            })}
            {pending && (<>
              <div className="flex justify-end"><p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-[#0a3fbf]/80 px-3.5 py-2 text-sm text-white">{pending.length > 600 ? pending.slice(0, 600) + '…' : pending}</p></div>
              <div className="flex justify-start"><p className="rounded-2xl rounded-bl-md bg-[#eef3fb] px-3.5 py-2 text-sm text-slate-500">{L('Pensando…', 'Thinking…')}</p></div>
            </>)}
            <div ref={endRef} />
          </div>
          <form className="border-t border-[#eef3fb] p-3" onSubmit={e => { e.preventDefault(); send(); }}>
            <div className="flex items-end gap-2">
              <textarea ref={taRef} rows={1} className={`${input} max-h-[140px] resize-none`} value={text} maxLength={60000} disabled={!!pending}
                onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
                placeholder={readMode ? L('Pega aquí el correo o la nota…', 'Paste the email or note here…') : L('Escribe o dicta: una pregunta o un cambio…', 'Type or dictate: a question or a change…')} aria-label={L('Mensaje para el Cerebro', 'Message for the Brain')} />
              <button type="button" onClick={dictate} aria-label={L('Dictar', 'Dictate')} className={`${ghost} px-3 ${listening ? 'animate-pulse !border-rose-300 !text-rose-600' : ''}`}>🎤</button>
              <button className={btn} disabled={!!pending || text.trim().length < 2}>{L('Enviar', 'Send')}</button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <button type="button" aria-pressed={readMode} onClick={() => setReadMode(v => !v)} className={`rounded-full border px-3 py-1 font-semibold ${readMode ? 'border-[#0a3fbf] bg-[#0a3fbf] text-white' : 'border-[#dbe4f3] text-[#0a3fbf] hover:bg-[#eef3fb]'}`}>{L('Leer correo o nota', 'Read an email or note')}</button>
              <span className="text-slate-400">{readMode ? L('Saca personas, fechas, compromisos y cifras del texto pegado.', 'Pulls people, dates, commitments and figures from the pasted text.') : L('Enter envía · Shift+Enter, línea nueva', 'Enter sends · Shift+Enter, new line')}</span>
            </div>
          </form>
        </div>
        {last && (
          <div className={card}>
            <div className="flex items-center gap-2"><Badge s={last.status} />{last.ms ? <span className="text-xs text-slate-500">{(last.ms / 1000).toFixed(1)} s · {last.model}</span> : null}</div>
            {last.status === 'pregunta' ? <Talk r={last} /> : last.message && <p className="mt-2 text-sm">{last.message}</p>}
            {last.why && last.status === 'pendiente' && <p className="mt-1 text-xs text-amber-700">{last.why}</p>}
            {last.plan?.length > 0 && <Plan r={last} />}
            <Actions r={last} />
          </div>
        )}
        {!!st?.questions?.filter(q => q.id !== last?.id && !st.chatRequests?.[q.id]).length && (
          <div className={card}>
            <h2 className="text-base font-semibold">{L('El Cerebro espera tu respuesta', 'The brain is waiting for your answer')}</h2>
            <div className="mt-2 divide-y divide-[#eef3fb]">
              {st.questions.filter(q => q.id !== last?.id && !st.chatRequests?.[q.id]).map(r => (
                <div key={r.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0"><p className="text-xs text-slate-500">«{r.text.length > 90 ? r.text.slice(0, 90) + '…' : r.text}» · {r.by}</p><p className="mt-0.5">{r.message}</p></div>
                  <button className={ghost} onClick={() => { setLast(r); setReply(''); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>{L('Responder', 'Reply')}</button>
                </div>))}
            </div>
          </div>)}
        <h2 className="px-1 pt-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{L('Acciones y ajustes', 'Actions and settings')}</h2>
        <div className={card}>
          <h2 className="text-base font-semibold">{L('Por aprobar', 'To approve')} {st?.pending.length ? <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{st.pending.length}</span> : null}</h2>
          {st && st.pending.length === 0 && <p className="mt-2 text-sm text-slate-500">{L('Nada pendiente.', 'Nothing pending.')}</p>}
          <div className="mt-2 divide-y divide-[#eef3fb]">
            {st?.pending.map(r => (
              <div key={r.id} className="py-3">
                <p className="text-xs text-slate-500">{r.by} · {when(r.at)}</p>
                <p className="mt-1 text-sm font-medium">«{r.text.length > 220 ? r.text.slice(0, 220) + '…' : r.text}»</p>
                {r.why && <p className="mt-1 text-xs text-amber-700">{r.why}</p>}
                {!!r.partial?.saved?.length && <p className="mt-1 text-xs text-emerald-700">{L('Ya guardado', 'Already saved')}: {r.partial.saved.join(' · ')}</p>}
                <Plan r={r} /><Actions r={r} />
              </div>))}
          </div>
        </div>
        {!!st?.review?.length && (
          <div className={card}>
            <h2 className="text-base font-semibold">{L('Por revisar', 'To review')} <span className="ml-1 rounded-full bg-[#eef3fb] px-2 py-0.5 text-xs text-[#0a3fbf]">{st.review.length}</span></h2>
            <p className="mt-1 text-xs text-slate-500">{L('Pendientes de calidad. No bloquean nada; ciérralos cuando los resuelvas.', 'Quality follow-ups. They block nothing; close them once resolved.')}</p>
            <div className="mt-2 divide-y divide-[#eef3fb]">
              {st.review.slice(0, 15).map(i => (
                <div key={i.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                  <p className="min-w-0"><span className={`mr-2 rounded-full px-2 py-0.5 text-xs font-semibold ${i.kind === 'falta' ? 'bg-slate-100 text-slate-600' : 'bg-amber-100 text-amber-800'}`}>{i.kind === 'falta' ? L('Falta', 'Missing') : L('Aviso', 'Note')}</span>{i.text}</p>
                  <button className="shrink-0 text-xs font-semibold text-[#0a3fbf] underline underline-offset-2" onClick={() => revisado(i.id)}>{L('Listo', 'Done')}</button>
                </div>))}
            </div>
          </div>)}
        <div className={card}>
          <h2 className="text-base font-semibold">{L('Últimos pedidos', 'Recent requests')}</h2>
          <div className="mt-2 divide-y divide-[#eef3fb]">
            {st?.recent.map(r => (
              <details key={r.id} className="py-2 text-sm">
                <summary className="cursor-pointer list-none"><Badge s={r.status} /> <span className="ml-1">{r.text.length > 110 ? r.text.slice(0, 110) + '…' : r.text}</span> <span className="text-xs text-slate-500">· {r.by} · {when(r.at)}</span></summary>
                {r.message && <p className="mt-2 text-xs text-slate-600">{r.message}</p>}
                {r.plan?.length > 0 && <Plan r={r} />}<Actions r={r} />
              </details>))}
            {st && st.recent.length === 0 && <p className="py-2 text-sm text-slate-500">{L('Aún no hay pedidos.', 'No requests yet.')}</p>}
          </div>
        </div>
        <div className={card}>
          <details onToggle={e => { if ((e.target as HTMLDetailsElement).open && calls === null) loadCalls(); }}>
            <summary className="cursor-pointer text-base font-semibold">{L('Llamadas de agentes (caja negra)', 'Agent calls (black box)')}</summary>
            <p className="mt-1 text-xs text-slate-500">{L('Lo que cada agente mandó de verdad, y lo que el Cerebro entendió y contestó.', 'What each agent really sent, and what the brain understood and answered.')}</p>
            {calls && calls.length === 0 && <p className="mt-2 text-sm text-slate-500">{L('Aún no hay llamadas de agentes.', 'No agent calls yet.')}</p>}
            <div className="mt-2 divide-y divide-[#eef3fb]">
              {calls?.map(c => (
                <div key={c.id} className="py-2 text-xs">
                  <p><span className="font-semibold">{c.actor}</span> · {c.method} {c.action || '—'} · {when(c.at)} · {c.status}{c.blocked ? ` · ${L('bloqueado', 'blocked')}` : ''}{c.repeated ? ` · ${L('repetido', 'repeated')}` : ''}</p>
                  <p className="text-slate-500">{L('Campos', 'Fields')}: {c.campos.join(', ') || '—'} · {L('texto', 'text')} {c.textChars} · {c.tieneMd ? `MD ${c.mdChars}` : L('sin MD', 'no MD')}</p>
                  {c.arreglos.map((a, i) => <p key={i} className="text-amber-700">{a}</p>)}
                  {c.salida?.mensaje && <p className="text-slate-600">→ {c.salida.status ? `${c.salida.status}: ` : ''}{c.salida.mensaje}</p>}
                </div>))}
            </div>
            {calls && <button className={`${ghost} mt-2`} onClick={loadCalls}>{L('Actualizar', 'Refresh')}</button>}
          </details>
        </div>
        <div className={card}>
          <button className="flex w-full items-center justify-between text-left text-base font-semibold" onClick={openSettings}>{L('Ajustes de la IA del cerebro', 'Brain AI settings')}<span className="text-sm text-[#0a3fbf]">{open ? '−' : '+'}</span></button>
          {st && <p className="mt-1 text-xs text-slate-500">{L('Hoy', 'Today')}: {st.usage.today.calls} {L('llamadas', 'calls')} · US$ {st.usage.today.usd.toFixed(3)} · {L('Mes', 'Month')}: {st.usage.month.calls} · US$ {st.usage.month.usd.toFixed(2)}{st.usage.avgMs ? ` · ${(st.usage.avgMs / 1000).toFixed(1)} s ${L('en promedio', 'average')}` : ''}{st.usage.unknownPrice ? ` · ${L('costo aproximado', 'approximate cost')}` : ''} · Jev: {st.jev ? L('conectado', 'connected') : L('no conectado', 'not connected')}</p>}
          {open && s && (
            <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              {(['rapido', 'grande'] as const).map(k => (
                <label key={k} className="space-y-1"><span className="text-xs font-semibold text-slate-600">{k === 'rapido' ? L('Modelo rápido (archivar y responder)', 'Fast model (filing and answers)') : L('Modelo grande (pedidos largos)', 'Large model (long requests)')}</span>
                  <select className={input} value={s.models[k]} onChange={e => saveSettings({ models: { ...s.models, [k]: e.target.value } })}>
                    {[...new Set([s.models[k], ...(models || [])])].map(m => <option key={m} value={m}>{m}</option>)}
                  </select></label>))}
              {st?.ajustesDe === 'base' && <p className="rounded-xl bg-emerald-50 p-2 text-xs text-emerald-800 sm:col-span-2">{L('Este cerebro usa los ajustes base que puso un administrador. Si cambias algo aquí (menos el idioma), pasan a ser tuyos.', 'This brain uses the base settings an administrator set. If you change something here (other than the language), they become your own.')}</p>}
              <div className="space-y-1.5 sm:col-span-2"><span className="text-xs font-semibold text-slate-600">{L('Qué se aplica solo (lo demás espera tu aprobación)', 'What applies on its own (the rest waits for you)')}</span>
                {([['agenda', L('Tareas y agenda', 'Tasks and agenda')], ['novedades', L('Novedades y datos de fichas', 'Updates and note data')], ['contactos', L('Fichas nuevas: contactos y empresas', 'New notes: contacts and companies')], ['cifras', L('Cifras e indicadores', 'Figures and indicators')]] as [keyof Auto, string][]).map(([k, name]) => (
                  <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={!!s.auto?.[k]} onChange={e => saveSettings({ auto: { ...s.auto, [k]: e.target.checked } })} /><span>{name}</span></label>))}
              </div>
              <label className="space-y-1"><span className="text-xs font-semibold text-slate-600">{L('Confianza mínima de Jev', 'Minimum Jev confidence')} ({Math.round(s.threshold * 100)} %)</span>
                <input type="range" min={30} max={100} step={5} className="w-full" value={Math.round(s.threshold * 100)} onChange={e => saveSettings({ threshold: Number(e.target.value) / 100 })} /></label>
              <label className="space-y-1"><span className="text-xs font-semibold text-slate-600">{L('Pedido grande si toca más de… fichas', 'Big request if it touches more than… notes')}</span>
                <input type="number" min={1} max={500} className={input} defaultValue={s.bigTouch} onBlur={e => saveSettings({ bigTouch: Number(e.target.value) })} /></label>
              <label className="space-y-1"><span className="text-xs font-semibold text-slate-600">{L('…o crea más de… fichas', '…or creates more than… notes')}</span>
                <input type="number" min={1} max={500} className={input} defaultValue={s.bigCreate} onBlur={e => saveSettings({ bigCreate: Number(e.target.value) })} /></label>
              <label className="space-y-1 sm:col-span-2"><span className="text-xs font-semibold text-slate-600">{L('Idioma de lo que la app escribe dentro de las fichas (títulos, bitácora)', 'Language of what the app writes inside notes (titles, log)')}</span>
                <select className={input} value={s.workLang || 'es'} onChange={e => saveSettings({ workLang: e.target.value as 'es' | 'en' })}><option value="es">Español</option><option value="en">English</option></select>
                <span className="block text-xs text-slate-500">{L('Lo que tú o tu gente escribe se guarda tal cual, sin traducir. El Cerebro responde en el idioma en que le escriben.', 'What you or your people write is saved as is, never translated. The Brain answers in the language it is written to in.')}</span></label>
              <label className="flex flex-col gap-1 text-sm sm:col-span-2"><span>{L('Quién ve las fichas que no tienen nivel propio', 'Who sees notes without their own level')}</span>
                <select className={input} value={s.visibilidadPorDefecto || ''} onChange={e => saveSettings({ visibilidadPorDefecto: (e.target.value || null) as any })}>
                  <option value=''>{L('Lo de siempre (el cerebro principal abierto; el de cada persona privado)', 'The usual (main brain open; each person’s brain private)')}</option>
                  <option value='public'>{L('Abierta: toda la compañía', 'Open: the whole company')}</option>
                  <option value='private'>{L('Privada: los demás la ven con candado', 'Private: others see it locked')}</option>
                  <option value='confidential'>{L('Confidencial: nadie más la ve', 'Confidential: nobody else sees it')}</option>
                </select>
                <span className="text-xs opacity-70">{L('Cada ficha puede cambiarlo en su tarjeta («Quién la ve»).', 'Each note can change it on its card (“Who sees it”).')}</span></label>
              <label className="flex items-start gap-2 sm:col-span-2"><input type="checkbox" className="mt-1" checked={!!s.motorEventos} onChange={e => saveSettings({ motorEventos: e.target.checked })} /><span>{L('Motor de eventos: Jev decide qué fichas tocar y el modelo escribe; lo que pasó se reparte a todas las fichas que participaron, con el hilo y los archivos', 'Event engine: Jev decides which notes to touch and the model writes; what happened is distributed to every note that took part, with the thread and the files')}<span className="block text-xs opacity-70">{L('Apagado, todo funciona como antes. Cada evento se puede deshacer entero.', 'Off, everything works as before. Each event can be undone as a whole.')}</span></span></label>
              <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" checked={s.agentCanApprove} onChange={e => saveSettings({ agentCanApprove: e.target.checked })} /><span>{L('Mi agente puede aprobar propuestas (con llave de alcance «Escribir»)', 'My agent may approve proposals (key with “Write” scope)')}</span></label>
              <div className="sm:col-span-2"><button className={ghost} disabled={!!busy || !st?.ready} onClick={probar}>{busy === 'probar' ? L('Probando…', 'Testing…') : L('Probar conexión', 'Test connection')}</button></div>
              <p className="text-xs text-slate-500 sm:col-span-2">{L('Borrar, marcar verificado y compartir siempre esperan a una persona, en cualquier modo. La llave de Ollama vive en Render, nunca aquí.', 'Deleting, verifying and sharing always wait for a person, in any mode. The Ollama key lives in Render, never here.')}</p>
            </div>)}
        </div>
      </div>
    </div>
  );
}
