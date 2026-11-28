/**
 * Los otros cerebros, para verlos en el 3D alrededor del propio. Solo lectura, y con la regla de src/lib/privacy.ts:
 *   completa → se ve con su título, tipo e imagen;  con candado → se ve la esfera y sus conexiones, sin título ni contenido;
 *   oculta (confidencial) → no sale, ni sus conexiones.  Owner y Admin ven todo.
 * Sale lo mínimo para dibujarlos; el cuerpo de una ficha sale solo al tocarla (otherBrainNote), recortado y solo si se ve completa.
 * Cada consulta queda en el registro de accesos a cerebros; abrir una ficha confidencial queda marcado como tal.
 */
import * as crypto from 'crypto';
import { runInBrain } from '../brainContext';
import { loadBrainGraph, getBrainNodeDetail } from '../smjBrainService';
import { listBrains, vaultPathFor, logBrainAccess, brainIdForAccount, PRIMARY_BRAIN_ID } from '../brains';
import { getAccount } from '../localAccounts';
import { accessTo, levelOf, type Access } from '../privacy';
import { brainDefaultLevel, viewerFor } from '../sharing';

const IMG_KEYS = ['avatar_image', 'photo_url', 'visual_photo_url', 'visual_logo_url', 'asset_auto', 'brand', 'line', 'iso_code', 'aliases', 'preferred_name'];
export const OTHER_BRAIN_MAX_NODES = 160;

export interface OtherBrainNode { id: string; title: string; type: string; memory_tier?: string; frontmatter: Record<string, any>; locked?: boolean }
export interface OtherBrain { brainId: string; owner: string; total: number; nodes: OtherBrainNode[]; links: { source: string; target: string }[] }
export interface Actor { id: string; role: string }

const ctxFor = (brainId: string, vaultPath: string) => ({ brainId, vaultPath, primary: brainId === PRIMARY_BRAIN_ID, via: 'vista-3d', readOnly: true });
/** Quien mira, como persona (con su rol, sus equipos y su cerebro propio). */
const personViewer = (actor: Actor) => { const acc = getAccount(actor.id); return viewerFor(acc ? brainIdForAccount(acc) : PRIMARY_BRAIN_ID, actor.role); };
const accessOf = (n: any, brainId: string, def: ReturnType<typeof brainDefaultLevel>, viewer: ReturnType<typeof personViewer>): Access =>
  n.type === 'core' ? 'full' : accessTo(n.frontmatter, brainId, def, viewer); // el centro siempre se ve: es «Cerebro de …»

/** Todos los cerebros que existen menos el que se está mirando, con lo que esta persona puede ver de cada uno. */
export function otherBrains(viewingBrainId: string, actor: Actor): OtherBrain[] {
  const out: OtherBrain[] = [];
  const viewer = personViewer(actor);
  for (const b of listBrains()) {
    if (!b.exists || b.brainId === viewingBrainId) continue;
    const vaultPath = vaultPathFor(b.brainId); if (!vaultPath) continue;
    let all: any[] = [], links: any[] = [];
    try {
      const g = runInBrain(ctxFor(b.brainId, vaultPath), () => loadBrainGraph());
      all = g.allNodes || g.nodes; links = g.links || [];
    } catch { continue; }
    const def = brainDefaultLevel(b.brainId, vaultPath);
    const access = new Map<string, Access>(all.map(n => [n.id, accessOf(n, b.brainId, def, viewer)]));
    const seen = all.filter(n => access.get(n.id) !== 'hidden');
    // Si es grande, primero lo más conectado (el centro siempre entra).
    const degree = new Map<string, number>();
    for (const l of links) { degree.set(l.source, (degree.get(l.source) || 0) + 1); degree.set(l.target, (degree.get(l.target) || 0) + 1); }
    const picked = seen.slice().sort((a, c) => Number(c.type === 'core') - Number(a.type === 'core') || (degree.get(c.id) || 0) - (degree.get(a.id) || 0)).slice(0, OTHER_BRAIN_MAX_NODES);
    const ids = new Set(picked.map(n => n.id));
    // Una ficha con candado no deja ver ni su id (suele llevar el nombre): sale con un código opaco, también en sus conexiones.
    const pub = (id: string) => access.get(id) === 'locked' ? 'privada-' + crypto.createHash('sha256').update(`${b.brainId}|${id}`).digest('hex').slice(0, 12) : id;
    const nodes: OtherBrainNode[] = picked.map(n => {
      if (access.get(n.id) === 'locked') return { id: pub(n.id), title: '', type: 'locked', frontmatter: {}, locked: true };
      const fm: Record<string, any> = {};
      for (const k of IMG_KEYS) if (n.frontmatter && n.frontmatter[k] !== undefined) fm[k] = n.frontmatter[k];
      return { id: n.id, title: n.title, type: n.type, memory_tier: n.memory_tier, frontmatter: fm };
    });
    out.push({ brainId: b.brainId, owner: b.owner, total: seen.length, nodes, links: links.filter(l => ids.has(l.source) && ids.has(l.target)).map(l => ({ source: pub(l.source), target: pub(l.target) })) });
    logBrainAccess({ actor: actor.id, role: actor.role, brainId: b.brainId, path: '/api/admin/brains-graph', method: 'VIEW-3D' });
  }
  return out;
}

/** Una ficha de otro cerebro, para la tarjeta de solo lectura: título, tipo y el texto (hasta 4000 caracteres).
 *  Solo si quien mira la puede ver completa; si no, como si no existiera. */
export function otherBrainNote(brainId: string, nodeId: string, actor: Actor): { id: string; title: string; type: string; body: string; owner: string } | null {
  const b = listBrains().find(x => x.brainId === brainId && x.exists); if (!b) return null;
  const vaultPath = vaultPathFor(brainId); if (!vaultPath) return null;
  const n = runInBrain(ctxFor(brainId, vaultPath), () => getBrainNodeDetail(nodeId));
  if (!n) return null;
  const def = brainDefaultLevel(brainId, vaultPath);
  if (accessOf(n, brainId, def, personViewer(actor)) !== 'full') return null;
  const level = levelOf(n.frontmatter, def);
  logBrainAccess({ actor: actor.id, role: actor.role, brainId, path: `/api/admin/brains-graph?node=${nodeId}`, method: level === 'confidential' ? 'READ-3D-CONFIDENCIAL' : 'READ-3D' });
  return { id: n.id, title: n.title, type: n.type, body: String(n.body || '').slice(0, 4000), owner: b.owner };
}
