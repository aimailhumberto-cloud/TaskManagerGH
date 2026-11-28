'use client';
// «Quién la ve»: el nivel de una ficha propia (abierta, compartida, privada, confidencial) y, si es compartida, con qué
// equipos o personas. Abajo, quién la abrió desde otro cerebro (el registro que deja la vista 3D).
// La regla que se aplica está en src/lib/privacy.ts; aquí solo se elige.
import React, { useEffect, useState } from 'react';
import { useLang } from './i18n';
import { normLevel, LEVEL_NAMES, type Level } from '@/lib/privacy';

type Opt = { id: string; name: string };
const ICON: Record<Level, string> = { public: '🌐', shared: '👥', private: '🔒', confidential: '⛔' };

export function WhoSees({ node }: { node: { id: string; type?: string; frontmatter?: Record<string, any> } }) {
  const { lang } = useLang(); const en = lang === 'en';
  const L = (es: string, e: string) => (en ? e : es);
  const fm = node.frontmatter || {};
  const [open, setOpen] = useState(false);
  const [opts, setOpts] = useState<{ teams: Opt[]; people: Opt[]; porDefecto: Level } | null>(null);
  const [level, setLevel] = useState<Level | null>(normLevel(fm.visibility));
  const [withList, setWithList] = useState<string[]>(Array.isArray(fm.shared_with) ? fm.shared_with.map(String) : []);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [accesos, setAccesos] = useState<{ at: string; who: string; confidencial?: boolean }[] | null>(null);

  // Si la ficha cambió por fuera (otro pedido, el agente), se refleja.
  useEffect(() => { setLevel(normLevel(fm.visibility)); setWithList(Array.isArray(fm.shared_with) ? fm.shared_with.map(String) : []); }, [node.id, fm.visibility, JSON.stringify(fm.shared_with || [])]);
  useEffect(() => {
    if (!open) return;
    fetch('/api/agent/shared?opciones=1', { cache: 'no-store' }).then(r => r.json()).then(d => d?.ok && setOpts({ teams: d.teams || [], people: d.people || [], porDefecto: normLevel(d.porDefecto) || 'private' })).catch(() => {});
    fetch(`/api/agent/shared?accesos=${encodeURIComponent(node.id)}`, { cache: 'no-store' }).then(r => r.json()).then(d => d?.ok && setAccesos(d.accesos || [])).catch(() => {});
  }, [open, node.id]);
  if (node.type === 'region' || node.type === 'community') return null;

  const shown: Level = level || opts?.porDefecto || 'private';
  const name = (lv: Level) => LEVEL_NAMES[lv][en ? 1 : 0];
  const desc: Record<Level, string> = {
    public: L('Toda la compañía la ve completa.', 'The whole company sees it in full.'),
    shared: L('Solo los equipos o personas que elijas; los demás la ven con candado.', 'Only the teams or people you choose; others see it locked.'),
    private: L('Los demás ven que existe y sus conexiones, con candado.', 'Others see that it exists and its links, locked.'),
    confidential: L('Nadie más la ve, ni sus conexiones.', 'Nobody else sees it, not even its links.'),
  };
  const toggle = (id: string) => setWithList(w => (w.includes(id) ? w.filter(x => x !== id) : [...w, id]));
  const save = async (lv: Level) => {
    if (lv === 'shared' && !withList.length) { setMsg(L('Elige al menos un equipo o una persona.', 'Choose at least one team or person.')); return; }
    setBusy(true); setMsg(null);
    try {
      const r = await fetch('/api/agent/shared', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set_visibility', nodeId: node.id, visibility: lv, sharedWith: lv === 'shared' ? withList : [] }) });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.ok) { setLevel(lv); setMsg(L('Guardado.', 'Saved.')); } else setMsg(d.error || L('No se pudo guardar.', 'Could not save it.'));
    } catch { setMsg(L('No se pudo guardar.', 'Could not save it.')); }
    setBusy(false);
  };

  return (
    <div className="mb-3 rounded-xl border border-gray-800 bg-gray-950/70">
      <button type="button" onClick={() => setOpen(o => !o)} className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left">
        <span className="text-[10px] font-mono uppercase tracking-wide text-gray-400">{L('Quién la ve', 'Who sees it')}</span>
        <span className="flex items-center gap-1.5 text-xs font-semibold text-sky-200">
          <span aria-hidden="true">{ICON[shown]}</span>{name(shown)}{!level && <span className="text-[10px] font-normal text-gray-500">({L('del cerebro', 'brain default')})</span>}
          <span className="text-gray-500 text-[10px]">{open ? '▴' : '▾'}</span>
        </span>
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-2">
          <div className="grid gap-1.5">
            {(['public', 'shared', 'private', 'confidential'] as Level[]).map(lv => (
              <label key={lv} className={`flex items-start gap-2 rounded-lg border px-2 py-1.5 cursor-pointer ${shown === lv ? 'border-sky-500/70 bg-sky-950/40' : 'border-gray-800 hover:border-gray-700'}`}>
                <input type="radio" name={`ver-${node.id}`} className="mt-0.5" checked={shown === lv} disabled={busy} onChange={() => (lv === 'shared' ? setLevel('shared') : save(lv))} />
                <span><span className="text-xs font-semibold text-gray-100">{ICON[lv]} {name(lv)}</span><span className="block text-[10px] text-gray-400">{desc[lv]}</span></span>
              </label>
            ))}
          </div>
          {shown === 'shared' && (
            <div className="rounded-lg border border-gray-800 p-2 space-y-1.5">
              <div className="text-[10px] text-gray-400">{L('Con quién:', 'With whom:')}</div>
              {!opts ? <div className="text-[10px] text-gray-500">{L('Cargando…', 'Loading…')}</div> : (
                <div className="flex flex-wrap gap-1.5">
                  {opts.teams.map(o => <button type="button" key={o.id} onClick={() => toggle(o.id)} className={`rounded-full px-2 py-0.5 text-[11px] border ${withList.includes(o.id) ? 'bg-sky-600 border-sky-400 text-white' : 'border-gray-700 text-gray-300'}`}>👥 {o.name}</button>)}
                  {opts.people.map(o => <button type="button" key={o.id} onClick={() => toggle(o.id)} className={`rounded-full px-2 py-0.5 text-[11px] border ${withList.includes(o.id) ? 'bg-sky-600 border-sky-400 text-white' : 'border-gray-700 text-gray-300'}`}>{o.name}</button>)}
                  {!opts.teams.length && <div className="text-[10px] text-gray-500 w-full">{L('Aún no hay equipos: se crean en Usuarios.', 'No teams yet: create them in Users.')}</div>}
                </div>
              )}
              <button type="button" disabled={busy} onClick={() => save('shared')} className="rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">{L('Guardar', 'Save')}</button>
            </div>
          )}
          {msg && <div className="text-[11px] text-sky-200">{msg}</div>}
          <div className="border-t border-gray-800 pt-2">
            <div className="text-[10px] text-gray-400 mb-1">{L('Quién la abrió desde otro cerebro', 'Who opened it from another brain')}</div>
            {accesos === null ? <div className="text-[10px] text-gray-500">…</div> : accesos.length === 0 ? <div className="text-[10px] text-gray-500">{L('Nadie todavía.', 'Nobody yet.')}</div> : (
              <ul className="space-y-0.5">{accesos.slice(0, 6).map((a, i) => <li key={i} className="text-[10px] text-gray-300">{a.who} · {new Date(a.at).toLocaleString(en ? 'en-US' : 'es-PA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{a.confidencial ? ` · ${L('confidencial', 'confidential')}` : ''}</li>)}</ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
