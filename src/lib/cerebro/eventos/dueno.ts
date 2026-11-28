/**
 * Motor de eventos: LA FICHA DEL DUEÑO del cerebro (en el principal, la de HB).
 * Se reconoce por el correo de su cuenta: la ficha de persona que tiene ese correo (principal o secundario).
 * Para qué: el dueño está en casi todos los correos (De, Para o CC); por eso NO recibe una línea solo por estar ahí,
 * y lo que le toca hacer a él llega como SU tarea (los compromisos de otros quedan como seguimiento, no como sus pendientes).
 */
import { currentBrain } from '../../brainContext';
import { listAccounts } from '../../localAccounts';
import { brainIdForAccount, PRIMARY_BRAIN_ID } from '../../brains';
import { loadBrainGraph } from '../../smjBrainService';

export interface Dueno { id: string; title: string; correos: string[] }
const MAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const CAMPOS_CORREO = ['email_primary', 'email_secondary', 'email', 'emails', 'email_work', 'email_personal', 'email_other'];
/** Todos los correos que tiene una ficha, en minúsculas. */
export function correosDe(fm: any): string[] {
  const out = new Set<string>();
  for (const k of CAMPOS_CORREO) for (const v of [fm?.[k]].flat()) for (const m of String(v || '').toLowerCase().match(MAIL) || []) out.add(m);
  return [...out];
}
/** Los correos de la(s) cuenta(s) dueña(s) del cerebro en que se trabaja. */
export function correosDelDueno(brainId = currentBrain()?.brainId || PRIMARY_BRAIN_ID): string[] {
  try { return listAccounts().filter(a => a.isActive !== false && brainIdForAccount(a) === brainId).map(a => String(a.email || '').toLowerCase()).filter(Boolean); } catch { return []; }
}
/** La ficha de persona del dueño del cerebro, o null si no se reconoce. */
export function fichaDelDueno(brainId?: string): Dueno | null {
  const mails = correosDelDueno(brainId); if (!mails.length) return null;
  const n: any = (loadBrainGraph().allNodes || []).find((x: any) => x.type === 'person' && correosDe(x.frontmatter).some(m => mails.includes(m)));
  return n ? { id: n.id, title: String(n.title || n.id).replace(/^[A-Za-z ]+:\s*/, ''), correos: correosDe(n.frontmatter) } : null;
}
