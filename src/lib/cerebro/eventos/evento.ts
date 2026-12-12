/**
 * Motor de eventos, paso 4: EL EVENTO Y LA MEMORIA DEL DÍA.
 * Lo que pasó se guarda UNA vez como evento (archivo por mes, una línea JSON por versión; manda la última versión de cada id).
 * El evento lleva su plan: cada acción (qué ficha, qué se escribe) con lo que decidió Jev y su estado (hecho, espera, fallo).
 * La «memoria del día» (00-Working-Memory/Memoria del dia AAAA-MM-DD.md) es la vista para personas y agentes: se reescribe
 * entera desde los eventos del día, así nunca queda a medias. Es privada: es el log de trabajo del dueño del cerebro.
 * La consulta lee estos mismos eventos (eventosDe) para armar la verdad de una cuenta o una persona.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { serializeNote } from '../../vaultFiles';
import { cerebroDir } from '../settings';
import { tr } from '../../reqLang';
import { readJournal } from '../../journal';
import type { Correo, Enlace } from './piezas';

export type EstadoAccion = 'hecho' | 'espera' | 'fallo' | 'omitido' | 'ensayo';
export interface Accion { op: string; ficha?: string; texto: string; estado: EstadoAccion; jev?: string }
export interface Evento {
  id: string; at: string; fecha: string; tipo: string; resumen: string; fuente: string; by: string; caseId: string;
  tema: { id: string; title: string } | null;
  participantes: { id: string; title: string; papel: 'principal' | 'participo'; seguridad?: number }[];
  mencionados: { id: string; title: string }[];
  correo: Correo | null; archivos: Enlace[]; cifras: { texto: string; guardar: number | null }[];
  /** Lo que quedó por hacer: lo del dueño del cerebro (su tarea) y lo que deben otros (seguimiento). */
  pendientes?: { titulo: string; vence?: string; quien: 'dueno' | 'otro' }[];
  sensible?: string; acciones: Accion[]; changeId?: string; modelo?: string;
  uso?: { inputTokens: number; outputTokens: number; ms: number };
  jev: { llamadas: number; ms: number; fallas: string[] };
}

const dir = (vault: string) => path.join(cerebroDir(vault), 'eventos');
const fileFor = (vault: string, month: string) => path.join(dir(vault), `${month}.jsonl`);
export const nuevoIdEvento = () => `ev-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`;

/** Guarda (o actualiza) un evento: se agrega una línea; al leer manda la última de cada id. */
export function guardarEvento(vault: string, ev: Evento): void {
  try { fs.mkdirSync(dir(vault), { recursive: true }); fs.appendFileSync(fileFor(vault, ev.at.slice(0, 7)), JSON.stringify(ev) + '\n'); } catch { /* el evento es memoria: si falla, lo guardado en las fichas queda igual */ }
  try { notaDelDia(vault, ev.at.slice(0, 10)); } catch {}
}

/** Meses a leer: el actual y los anteriores (por defecto 3). */
function months(now: Date, n: number): string[] { const out: string[] = []; const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)); for (let i = 0; i < n; i++) { out.push(d.toISOString().slice(0, 7)); d.setUTCMonth(d.getUTCMonth() - 1); } return out; }
export function leerEventos(vault: string, opts: { meses?: number; now?: Date } = {}): Evento[] {
  const last = new Map<string, Evento>();
  for (const m of months(opts.now || new Date(), opts.meses || 3).reverse()) {
    let txt = ''; try { txt = fs.readFileSync(fileFor(vault, m), 'utf8'); } catch { continue; }
    for (const line of txt.split('\n')) { if (!line.trim()) continue; try { const e = JSON.parse(line) as Evento; if (e?.id) last.set(e.id, e); } catch {} }
  }
  return [...last.values()].sort((a, b) => b.at.localeCompare(a.at));
}
/**
 * Eventos que tocan alguna de estas fichas (como tema, participante o mencionada), lo más nuevo primero.
 * `soloParticipo`: fichas que cuentan solo si fueron el tema o participaron (no por una mención suelta):
 * la gente alrededor de una ficha no arrastra a ella todo evento donde la nombraron.
 */
export function eventosDe(vault: string, ids: Iterable<string>, opts: { dias?: number; limit?: number; now?: Date; soloParticipo?: Iterable<string> } = {}): Evento[] {
  const want = new Set([...ids].map(String)); const part = new Set([...(opts.soloParticipo || [])].map(String)); if (!want.size && !part.size) return [];
  const isPart = (id: string) => want.has(id) || part.has(id);
  const desde = new Date((opts.now || new Date()).getTime() - (opts.dias || 90) * 864e5).toISOString();
  // Un evento que se deshizo ya no cuenta como algo que pasó.
  let deshechos = new Set<string>(); try { deshechos = new Set(readJournal(vault, { since: desde, limit: 2000 }).filter(j => j.undoneAt).map(j => j.id)); } catch {}
  return leerEventos(vault, { meses: Math.ceil((opts.dias || 90) / 30) + 1, now: opts.now })
    .filter(e => e.at >= desde && !(e.changeId && deshechos.has(e.changeId)) && e.acciones.some(a => a.estado === 'hecho' || a.estado === 'espera'))
    .filter(e => (e.tema && isPart(e.tema.id)) || e.participantes.some(p => isPart(p.id)) || e.mencionados.some(p => want.has(p.id)))
    .slice(0, opts.limit || 20);
}
/** Un evento por su caso (para marcar como hecho lo que esperaba cuando se aprueba). */
export function eventoDeCaso(vault: string, caseId: string): Evento | null { return leerEventos(vault).find(e => e.caseId === caseId) || null; }

const oneLine = (s: string, n: number) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const MARK: Record<EstadoAccion, [string, string]> = { hecho: ['hecho', 'done'], espera: ['esperando aprobación', 'waiting for approval'], fallo: ['falló', 'failed'], omitido: ['no se hizo', 'not done'], ensayo: ['ensayo', 'dry run'] };

/** Reescribe la memoria del día desde los eventos de esa fecha. */
export function notaDelDia(vault: string, fecha: string): void {
  const evs = leerEventos(vault, { meses: 1, now: new Date(`${fecha}T12:00:00Z`) }).filter(e => e.at.slice(0, 10) === fecha).sort((a, b) => a.at.localeCompare(b.at));
  if (!evs.length) return;
  const touches = [...new Set(evs.flatMap(e => [e.tema?.id, ...e.participantes.map(p => p.id), ...e.mencionados.map(m => m.id)]).filter(Boolean) as string[])].map(id => `[[${id}]]`);
  const fm = {
    id: `memoria-dia-${fecha}`, title: `${tr('Memoria del día', 'Memory of the day')} ${fecha}`, type: 'working_memory', memory_tier: 'working', status: 'pulsing',
    source: 'Cerebro (motor de eventos)', day_log: true, visibility: 'private', updated_at: new Date().toISOString(), relations: { touches },
  };
  const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-PA', { timeZone: 'America/Panama', hour: '2-digit', minute: '2-digit', hour12: false });
  const body = [`# ${fm.title}`, '', tr(`${evs.length} evento(s). Cada uno se guardó una vez y se repartió a las fichas que tocaba.`, `${evs.length} event(s). Each one was stored once and distributed to the notes it touched.`), ''];
  for (const e of evs) {
    body.push(`## ${hora(e.at)} · ${e.tipo}${e.tema ? ` · [[${e.tema.id}|${e.tema.title}]]` : ''}${e.correo?.asunto ? ` · «${oneLine(e.correo.asunto, 120)}»` : ''}`, '');
    body.push(oneLine(e.resumen, 600), '');
    body.push(`- ${tr('Fuente', 'Source')}: ${oneLine(e.fuente, 200)} · ${tr('pidió', 'requested by')} ${e.by}${e.changeId ? ` · ${tr('cambio', 'change')} ${e.changeId}` : ''}`);
    if (e.participantes.length) body.push(`- ${tr('Participaron', 'Took part')}: ${e.participantes.map(p => `[[${p.id}|${p.title}]]`).join(', ')}`);
    if (e.mencionados.length) body.push(`- ${tr('Mencionados', 'Mentioned')}: ${e.mencionados.map(p => `[[${p.id}|${p.title}]]`).join(', ')}`);
    if (e.archivos.length) body.push(`- ${tr('Archivos', 'Files')}: ${e.archivos.map(a => `${a.nombre}${a.url ? ` (${a.url})` : a.ruta ? ` (${a.ruta})` : ''}`).join('; ')}`);
    if (e.correo?.hilo) body.push(`- ${tr('Hilo', 'Thread')}: ${oneLine(e.correo.hilo, 120)}`);
    body.push('', `**${tr('Acciones', 'Actions')}**`);
    for (const a of e.acciones) body.push(`- [${a.estado === 'hecho' ? 'x' : ' '}] ${oneLine(a.texto, 300)} — ${MARK[a.estado][tr('es', 'en') === 'es' ? 0 : 1]}${a.jev ? ` · Jev: ${a.jev}` : ''}`);
    body.push('');
  }
  const f = path.join(vault, '00-Working-Memory', `Memoria del dia ${fecha}.md`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, serializeNote(fm, body.join('\n')), 'utf-8'); fs.renameSync(tmp, f);
}

/** Cambia los ids de las fichas del evento por sus nombres (para que la memoria del día se lea como texto). */
export function conNombres(ev: Pick<Evento, 'tema' | 'participantes' | 'mencionados'>, texto: string): string {
  const pares = [...(ev.tema ? [ev.tema] : []), ...ev.participantes, ...ev.mencionados].sort((a, b) => b.id.length - a.id.length);
  let out = texto; for (const p of pares) out = out.split(p.id).join(p.title); return out;
}
/** Cierra el evento con el estado de cada acción (lo que se guardó, lo que espera, lo que falló) y el cambio para deshacer. */
export function cerrarEvento(ev: Evento, ops: { name: string; args: Record<string, any> }[], estado: (op: { name: string; args: Record<string, any> }) => EstadoAccion, jevDe: Map<any, string>, describir: (op: any) => string, changeId?: string): Evento {
  return { ...ev, ...(changeId ? { changeId } : {}), acciones: ops.map(op => ({ op: op.name, ...(op.args?.ficha ? { ficha: String(op.args.ficha) } : {}), texto: conNombres(ev, describir(op)), estado: estado(op), ...(jevDe.get(op) ? { jev: jevDe.get(op) } : {}) })) };
}
/** Cuando una persona aprueba (o rechaza) lo que esperaba, el evento de ese caso lo refleja. */
export function resolverEspera(vault: string, caseId: string, aplicadas: string[] | null, changeId?: string): void {
  const ev = eventoDeCaso(vault, caseId); if (!ev || !ev.acciones.some(a => a.estado === 'espera')) return;
  const set = new Set((aplicadas || []).flatMap(x => [x, conNombres(ev, x)]));
  guardarEvento(vault, { ...ev, ...(changeId && !ev.changeId ? { changeId } : {}), acciones: ev.acciones.map(a => a.estado !== 'espera' ? a : { ...a, estado: aplicadas === null ? 'omitido' : set.has(a.texto) ? 'hecho' : a.estado }) });
}
