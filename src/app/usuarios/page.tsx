'use client';
import React, { useCallback, useEffect, useState } from 'react';
import PageHero from '@/components/PageHero';
import { usePagesT } from '@/lib/pagesI18n';

type Acc = { id: string; email: string; name: string; role: string; isActive: boolean; mustChange: boolean; createdAt: string; lastLoginAt?: string; teams?: string[] };
const genPassword = () => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; const b = crypto.getRandomValues(new Uint32Array(16)); return Array.from(b, n => a[n % a.length]).join('') + '-7'; };

type Fila = { id: string; nombre: string; correo: string; rol: string; activa: boolean; ultimoIngreso: string | null; llaves: { id: string; nombre: string; alcance: string; ultimoUso: string | null; revocada: boolean }[]; cerebro: { existe: boolean; llamadas: number; bloqueadas: number; ultimaLlamada: string | null; pedidos: number; cambios: number; ultimoCambio: string | null }; estado: 'sin_entrar' | 'sin_agente' | 'agente_sin_usar' | 'activo' | 'inactiva'; m365?: { email: string; services: string[] } | null };
type Ev = { at: string; quien: string; tipo: 'agente' | 'persona' | 'bloqueado' | 'pedido'; texto: string };
const ESTADO: Record<Fila['estado'], [string, string]> = { sin_entrar: ['Aún no ha entrado', 'bg-slate-100 text-slate-600'], sin_agente: ['Entró, sin agente', 'bg-amber-50 text-amber-800'], agente_sin_usar: ['Agente sin usar', 'bg-amber-50 text-amber-800'], activo: ['Activo', 'bg-emerald-50 text-emerald-700'], inactiva: ['Desactivada', 'bg-slate-100 text-slate-600'] };

export default function UsuariosPage() {
  const { T, locale } = usePagesT();
  const [accounts, setAccounts] = useState<Acc[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  /** Error de una acción (guardar, cambiar rol…): se muestra sin esconder la tabla. «error» queda para «sin acceso». */
  const [actionError, setActionError] = useState<string | null>(null);
  type Base = { savedAt: string; savedBy: string; auto: Record<string, boolean> | null; agentCanApprove: boolean; bigCreate: number | null; bigTouch: number | null };
  const [brains, setBrains] = useState<{ brains: { brainId: string; owner: string; exists: boolean; ajustes?: 'propios' | 'base' | 'fabrica' }[]; viewing: string | null; mine: string; base?: Base | null } | null>(null);
  const loadBrains = useCallback(async () => { const r = await fetch('/api/admin/brain-view', { cache: 'no-store' }); setBrains(r.ok ? await r.json() : null); }, []);
  /** Ajustes base: guardar los míos como base, quitarla o poner un cerebro a seguirla. */
  async function baseAction(body: Record<string, unknown>, done: string) {
    setInfo(null); setActionError(null);
    const r = await fetch('/api/admin/brain-view', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setActionError(d.error || 'No se pudo completar.'); return; }
    setInfo(done); await loadBrains();
  }
  const AUTO_LABEL: Record<string, string> = { agenda: 'agenda', novedades: 'novedades', contactos: 'contactos', cifras: 'cifras' };
  useEffect(() => { loadBrains(); }, [loadBrains]);
  async function viewBrain(brainId: string | null) { await fetch('/api/admin/brain-view', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brainId }) }); if (brainId) window.location.href = '/cerebro'; else loadBrains(); }
  const [dias, setDias] = useState<7 | 30>(7);
  const [act, setAct] = useState<{ personas: Fila[]; eventos: Ev[] } | null>(null);
  const loadAct = useCallback(async () => { const r = await fetch(`/api/admin/actividad?dias=${dias}`, { cache: 'no-store' }); setAct(r.ok ? await r.json() : null); }, [dias]);
  useEffect(() => { loadAct(); }, [loadAct]);
  const [form, setForm] = useState({ name: '', email: '', role: 'Miembro', password: genPassword() });
  const load = useCallback(async () => {
    const r = await fetch('/api/admin/users', { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setError(r.status === 401 ? 'Inicia sesión con una cuenta de gerencia para administrar usuarios.' : d.error || 'Sin acceso.'); return; }
    setError(null); setAccounts(d.accounts); setRoles(d.roles);
  }, []);
  useEffect(() => { load(); }, [load]);
  async function call(url: string, method: string, body: unknown) {
    setInfo(null); setActionError(null);
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setActionError(d.error || 'No se pudo completar.'); return false; }
    await load(); return true;
  }
  async function create(e: React.FormEvent) {
    e.preventDefault();
    const pw = form.password;
    if (await call('/api/admin/users', 'POST', form)) { setInfo(`${T('Cuenta creada. Entrégale esta contraseña temporal (no se vuelve a mostrar):')} ${pw}`); setForm({ name: '', email: '', role: 'Miembro', password: genPassword() }); }
  }
  const [edit, setEdit] = useState<{ id: string; name: string; email: string } | null>(null);
  async function saveEdit(a: Acc) {
    if (!edit) return;
    const body: { name?: string; email?: string } = {};
    if (edit.name.trim() !== a.name) body.name = edit.name;
    if (edit.email.trim().toLowerCase() !== a.email) body.email = edit.email;
    if (!body.name && !body.email) { setEdit(null); return; }
    if (await call(`/api/admin/users/${a.id}`, 'PATCH', body)) {
      setEdit(null);
      if (body.email) setInfo(`${T('Listo. Desde ahora entra con')} ${edit.email.trim().toLowerCase()} ${T('(su contraseña no cambia).')}`);
    }
  }
  async function reset(a: Acc) {
    const pw = genPassword();
    if (await call(`/api/admin/users/${a.id}`, 'PATCH', { newPassword: pw })) setInfo(`${T('Contraseña temporal de')} ${a.email} ${T('(no se vuelve a mostrar):')} ${pw}`);
  }
  const input = 'rounded-xl border border-[#dbe4f3] bg-[#f2f6fd] px-3 py-2 text-sm outline-none focus:border-[#0a3fbf]';
  return (
    <div className="min-h-full bg-[#f2f6fd] text-[#0b1f4d]" style={{ fontFamily: 'Poppins, system-ui, sans-serif' }}>
      <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
        <PageHero title={T('Usuarios y perfiles')} subtitle={T('Personas, roles y accesos al Segundo Cerebro.')} />
        <p className="text-sm text-slate-600">{T('Crea cuentas, corrige nombre o correo, cambia roles, desactiva accesos y restablece contraseñas. Las contraseñas nunca se guardan en claro. Para dejarle una tarea a alguien, usa ')}<a className="font-medium text-[#0a3fbf] underline underline-offset-2" href="/mis-tareas">{T('Asignar tarea')}</a>{T('. Las llaves de tu agente están en ')}<a className="font-medium text-[#0a3fbf] underline underline-offset-2" href="/mi-agente">{T('Mi agente')}</a>{T('. El cerebro compartido y lo que otros te comparten están en ')}<a className="font-medium text-[#0a3fbf] underline underline-offset-2" href="/compania">{T('Compañía')}</a>.</p>
        {(error || actionError) && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{T((error || actionError)!)}</p>}
        {info && <p className="break-all rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{info}</p>}
        {!error && brains && (
          <div className="rounded-2xl border border-[#dbe4f3] bg-white p-5 shadow-[0_12px_28px_-18px_rgba(11,31,77,0.22)] space-y-2">
            <h2 className="text-base font-semibold">{T('Cerebros')}</h2>
            <p className="text-xs text-slate-500">{T('Cada persona ve solo su cerebro. Como administrador puedes abrir cualquiera; cada vez que lo haces queda registrado.')}</p>
            {brains.viewing && brains.viewing !== brains.mine && (
              <p className="rounded-xl bg-amber-50 p-2 text-xs text-amber-900">{T('Estás viendo el cerebro')} «{brains.viewing}». <button className="font-medium text-[#0a3fbf] underline underline-offset-2" onClick={() => viewBrain(null)}>{T('Volver al mío')}</button></p>
            )}
            <div className="rounded-xl bg-[#f2f6fd] p-3 text-xs text-slate-700 space-y-1.5">
              <p className="font-semibold text-[#0b1f4d]">{T('Ajustes base del Cerebro')}</p>
              <p>{T('Los cerebros nuevos, y los que nunca cambiaron sus ajustes, usan estos: qué se guarda solo, qué espera aprobación y si el agente de la persona puede aprobar. El idioma es de cada persona.')}</p>
              {brains.base ? (
                <p>{T('Guardados el')} {new Date(brains.base.savedAt).toLocaleString(locale)} {T('por')} {brains.base.savedBy}. {T('Se guarda solo:')} {Object.entries(brains.base.auto || {}).filter(([, v]) => v).map(([k]) => T(AUTO_LABEL[k] || k)).join(', ') || T('nada')}. {T('El agente puede aprobar:')} {brains.base.agentCanApprove ? T('sí') : T('no')}.{brains.base.bigCreate ? ` ${T('Crear más de')} ${brains.base.bigCreate} ${T('fichas de una vez espera aprobación.')}` : ''}</p>
              ) : <p>{T('Sin base: usan los de fábrica.')}</p>}
              <div className="flex flex-wrap gap-3 pt-0.5">
                <button className="font-medium text-[#0a3fbf] underline underline-offset-2" onClick={() => baseAction({ action: 'base_save' }, T('Listo: tus ajustes del Cerebro son ahora la base.'))}>{brains.base ? T('Actualizar con mis ajustes del Cerebro') : T('Usar mis ajustes del Cerebro como base')}</button>
                {brains.base && <button className="font-medium text-slate-600 underline underline-offset-2" onClick={() => baseAction({ action: 'base_clear' }, T('Listo: ya no hay base; los cerebros que la seguían usan los de fábrica.'))}>{T('Quitar la base')}</button>}
              </div>
            </div>
            <ul className="divide-y divide-[#eef3fb] text-sm">
              {brains.brains.map(b => (
                <li key={b.brainId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                  <span>{b.owner}{b.brainId === brains.mine ? T(' · el tuyo') : ''}{!b.exists ? T(' · se crea en su primer ingreso') : ''}
                    {b.exists && b.ajustes && <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium ${b.ajustes === 'propios' ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}>{b.ajustes === 'propios' ? T('ajustes propios') : b.ajustes === 'base' ? T('usa la base') : T('de fábrica')}</span>}
                  </span>
                  <span className="flex shrink-0 gap-3 text-xs">
                    {brains.base && b.exists && b.ajustes === 'propios' && b.brainId !== brains.mine && <button className="font-medium text-[#0a3fbf] underline underline-offset-2" title={T('Sus ajustes pasan a ser los de la base. Su idioma no cambia.')} onClick={() => baseAction({ action: 'base_apply', brainId: b.brainId }, `${T('Listo:')} ${b.owner} ${T('ahora usa los ajustes base.')}`)}>{T('Usar la base')}</button>}
                    {b.brainId !== brains.mine && b.exists && <button className="font-medium text-[#0a3fbf] underline underline-offset-2" onClick={() => viewBrain(b.brainId)}>{T('Abrir su cerebro')}</button>}
                  </span>
                </li>))}
            </ul>
          </div>
        )}
        {!error && (<>
          <form onSubmit={create} className="rounded-2xl border border-[#dbe4f3] bg-white p-5 shadow-[0_12px_28px_-18px_rgba(11,31,77,0.22)] grid gap-2 sm:grid-cols-5">
            <input className={input} placeholder={T('Nombre')} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
            <input className={input} type="email" placeholder={T('Correo')} value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
            <select className={input} value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>{roles.map(r => <option key={r}>{r}</option>)}</select>
            <input className={input} value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} aria-label={T('Contraseña temporal')} />
            <button className="rounded-xl bg-[#0a3fbf] px-4 py-2 text-sm font-semibold text-white hover:bg-[#08318f]">{T('Crear usuario')}</button>
            <p className="text-xs text-slate-500 sm:col-span-5">{T('La persona deberá cambiar la contraseña temporal al entrar. Mínimo 12 caracteres.')}</p>
          </form>
          <div className="overflow-x-auto rounded-2xl border border-[#dbe4f3] bg-white shadow-[0_12px_28px_-18px_rgba(11,31,77,0.22)]">
            <table className="w-full text-sm"><thead className="bg-[#eef3fb] text-left text-xs uppercase tracking-wide text-slate-600"><tr><th className="p-3">{T('Nombre')}</th><th className="p-3">{T('Correo')}</th><th className="p-3">{T('Rol')}</th><th className="p-3">{T('Equipos')}</th><th className="p-3">{T('Estado')}</th><th className="p-3">{T('Último acceso')}</th><th className="p-3"></th></tr></thead>
              <tbody>{accounts.map(a => (
                <tr key={a.id} className="border-t border-[#eef3fb]">
                  {edit?.id === a.id ? (<>
                    <td className="p-3"><input autoFocus className="w-full min-w-[7rem] rounded-lg border border-[#dbe4f3] bg-[#f2f6fd] px-2 py-1" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') saveEdit(a); if (e.key === 'Escape') { setEdit(null); setActionError(null); } }} aria-label={T('Nombre')} /></td>
                    <td className="p-3"><input type="email" className="w-full min-w-[11rem] rounded-lg border border-[#dbe4f3] bg-[#f2f6fd] px-2 py-1" value={edit.email} onChange={e => setEdit({ ...edit, email: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') saveEdit(a); if (e.key === 'Escape') { setEdit(null); setActionError(null); } }} aria-label={T('Correo')} title={T('Es el correo con que la persona entra.')} /></td>
                  </>) : (<><td className="p-3 font-medium">{a.name}</td><td className="p-3">{a.email}</td></>)}
                  <td className="p-3"><select className="rounded-lg border border-[#dbe4f3] bg-[#f2f6fd] px-2 py-1" value={a.role} onChange={e => call(`/api/admin/users/${a.id}`, 'PATCH', { role: e.target.value })}>{roles.map(r => <option key={r}>{r}</option>)}</select></td>
                  <td className="p-3"><input key={(a.teams || []).join(',')} className="w-40 rounded-lg border border-[#dbe4f3] bg-[#f2f6fd] px-2 py-1 text-xs" defaultValue={(a.teams || []).join(', ')} placeholder={T('Comercial, Operaciones')} aria-label={T('Equipos de') + ' ' + a.name} title={T('Separados por coma. Sirven para compartir fichas con un equipo.')} onBlur={e => { const v = e.target.value.trim(); if (v !== (a.teams || []).join(', ')) call(`/api/admin/users/${a.id}`, 'PATCH', { teams: v }); }} /></td>
                  <td className="p-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${a.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{a.isActive ? T('Activa') : T('Desactivada')}</span>{a.mustChange ? T(' · debe cambiar clave') : ''}</td>
                  <td className="p-3">{a.lastLoginAt ? new Date(a.lastLoginAt).toLocaleString(locale) : T('Nunca')}</td>
                  <td className="p-3 text-xs"><div className="flex flex-col items-start gap-1.5 whitespace-nowrap">{edit?.id === a.id ? (<><button className="rounded-lg bg-[#0a3fbf] px-3 py-1 font-semibold text-white hover:bg-[#08318f]" onClick={() => saveEdit(a)}>{T('Guardar')}</button><button className="font-medium text-slate-600 underline underline-offset-2" onClick={() => { setEdit(null); setActionError(null); }}>{T('Cancelar')}</button></>) : (<><button className="font-medium text-[#0a3fbf] underline underline-offset-2" onClick={() => { setInfo(null); setActionError(null); setEdit({ id: a.id, name: a.name, email: a.email }); }}>{T('Editar')}</button><button className="font-medium text-[#0a3fbf] underline underline-offset-2" onClick={() => reset(a)}>{T('Restablecer clave')}</button><button className="font-medium text-[#0a3fbf] underline underline-offset-2" onClick={() => call(`/api/admin/users/${a.id}`, 'PATCH', { isActive: !a.isActive })}>{a.isActive ? T('Desactivar') : T('Activar')}</button></>)}</div></td>
                </tr>))}
                {accounts.length === 0 && <tr><td className="p-4 text-slate-500" colSpan={7}>{T('Aún no hay cuentas propias.')}</td></tr>}
              </tbody></table>
          </div>
          {act && (
            <div className="space-y-4 rounded-2xl border border-[#dbe4f3] bg-white p-5 shadow-[0_12px_28px_-18px_rgba(11,31,77,0.22)]" aria-labelledby="actividad">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="actividad" className="text-base font-semibold">{T('Actividad de las personas y de sus agentes')}</h2>
                <div className="flex gap-1.5">{([7, 30] as const).map(n => (<button key={n} onClick={() => setDias(n)} aria-pressed={dias === n} className="rounded-full px-3 py-1 text-xs font-semibold" style={dias === n ? { background: '#0a3fbf', color: '#fff' } : { background: '#f2f6fd', color: '#0a3fbf' }}>{n} {T('días')}</button>))}</div>
              </div>
              <p className="text-xs text-slate-500">{T('Se registra cuándo entra cada persona, lo que hace su agente y los cambios que se guardan. No se registran las pantallas que mira.')}</p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm"><thead className="bg-[#eef3fb] text-left text-xs uppercase tracking-wide text-slate-600"><tr><th className="p-2">{T('Persona')}</th><th className="p-2">{T('Estado')}</th><th className="p-2">{T('Último ingreso')}</th><th className="p-2">{T('Agente')}</th><th className="p-2 text-right" title={T('Peticiones del agente que piden algo al Cerebro. Las consultas no se cuentan: mira «Último uso».')}>{T('Peticiones')}</th><th className="p-2 text-right" title={T('Intentos del agente de escribir directo, que el Cerebro frenó.')}>{T('Bloqueadas')}</th><th className="p-2 text-right">{T('Pedidos')}</th><th className="p-2 text-right">{T('Cambios')}</th></tr></thead>
                  <tbody>{act.personas.map(p => { const vivas = p.llaves.filter(k => !k.revocada); const uso = vivas.map(k => k.ultimoUso).filter(Boolean).sort().pop(); return (
                    <tr key={p.id} className="border-t border-[#eef3fb] align-top">
                      <td className="p-2 font-medium">{p.nombre}<span className="block text-xs font-normal text-slate-500">{p.correo}</span></td>
                      <td className="p-2"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO[p.estado][1]}`}>{T(ESTADO[p.estado][0])}</span></td>
                      <td className="p-2 whitespace-nowrap">{p.ultimoIngreso ? new Date(p.ultimoIngreso).toLocaleString(locale) : T('Nunca')}</td>
                      <td className="p-2 text-xs">{vivas.length === 0 ? <span className="text-slate-500">{T('Sin llave')}</span> : <>{vivas.map(k => k.nombre).join(', ')}<span className="block text-slate-500">{uso ? `${T('Último uso:')} ${new Date(uso).toLocaleString(locale)}` : T('Sin usar')}</span></>}{p.m365 && <span className="mt-1 block text-[#0a3fbf]">Microsoft 365{p.m365.services.length ? `: ${p.m365.services.join(', ')}` : ''}</span>}</td>
                      <td className="p-2 text-right">{p.cerebro.llamadas}</td>
                      <td className="p-2 text-right" style={p.cerebro.bloqueadas ? { color: '#b45309', fontWeight: 600 } : undefined}>{p.cerebro.bloqueadas}</td>
                      <td className="p-2 text-right">{p.cerebro.pedidos}</td><td className="p-2 text-right">{p.cerebro.cambios}</td>
                    </tr>); })}
                    {act.personas.length === 0 && <tr><td className="p-3 text-slate-500" colSpan={8}>{T('Aún no hay cuentas propias.')}</td></tr>}
                  </tbody></table>
              </div>
              <div>
                <h3 className="mb-2 text-[13px] font-bold">{T('Últimos movimientos')}</h3>
                {act.eventos.length === 0 ? <p className="text-sm text-slate-500">{T('Sin movimientos en este periodo.')}</p> : (
                  <ul className="max-h-80 divide-y divide-[#eef3fb] overflow-y-auto text-sm">{act.eventos.slice(0, 40).map((e, i) => (
                    <li key={i} className="flex flex-wrap gap-x-3 py-1.5"><span className="w-40 shrink-0 text-xs text-slate-500">{new Date(e.at).toLocaleString(locale)}</span><span className="w-44 shrink-0 font-medium">{e.quien}</span><span className={e.tipo === 'bloqueado' ? 'text-amber-800' : 'text-slate-700'}>{e.texto}</span></li>))}</ul>)}
              </div>
            </div>
          )}
        </>)}
      </div>
    </div>
  );
}
