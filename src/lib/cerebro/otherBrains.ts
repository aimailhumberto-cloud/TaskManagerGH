/**
 * Los otros cerebros, para verlos en el 3D alrededor del propio. Solo para Owner/Admin (lo revisa la ruta), solo lectura.
 * Sale lo mínimo para dibujarlos: id, título, tipo, imagen y conexiones; el cuerpo de una ficha sale solo al tocarla
 * (otherBrainNote) y recortado. Cada consulta queda en el registro de accesos a cerebros.
 */
import { runInBrain } from '../brainContext';
import { loadBrainGraph, getBrainNodeDetail } from '../smjBrainService';
import { listBrains, vaultPathFor, logBrainAccess, PRIMARY_BRAIN_ID } from '../brains';

const IMG_KEYS = ['avatar_image', 'photo_url', 'visual_photo_url', 'visual_logo_url', 'asset_auto', 'brand', 'line', 'iso_code', 'aliases', 'preferred_name', 'visibility'];
export const OTHER_BRAIN_MAX_NODES = 160;

export interface OtherBrainNode { id: string; title: string; type: string; memory_tier?: string; frontmatter: Record<string, any> }
export interface OtherBrain { brainId: string; owner: string; total: number; nodes: OtherBrainNode[]; links: { source: string; target: string }[] }

const ctxFor = (brainId: string, vaultPath: string) => ({ brainId, vaultPath, primary: brainId === PRIMARY_BRAIN_ID, via: 'vista-3d-administrador', readOnly: true });

/** Todos los cerebros que existen menos el que se está mirando. */
export function otherBrains(viewingBrainId: string, actor: { id: string; role: string }): OtherBrain[] {
  const out: OtherBrain[] = [];
  for (const b of listBrains()) {
    if (!b.exists || b.brainId === viewingBrainId) continue;
    const vaultPath = vaultPathFor(b.brainId); if (!vaultPath) continue;
    let all: any[] = [], links: any[] = [];
    try {
      const g = runInBrain(ctxFor(b.brainId, vaultPath), () => loadBrainGraph());
      all = g.allNodes || g.nodes; links = g.links || [];
    } catch { continue; }
    // Si es grande, primero lo más conectado (el centro siempre entra).
    const degree = new Map<string, number>();
    for (const l of links) { degree.set(l.source, (degree.get(l.source) || 0) + 1); degree.set(l.target, (degree.get(l.target) || 0) + 1); }
    const picked = all.slice().sort((a, c) => Number(c.type === 'core') - Number(a.type === 'core') || (degree.get(c.id) || 0) - (degree.get(a.id) || 0)).slice(0, OTHER_BRAIN_MAX_NODES);
    const ids = new Set(picked.map(n => n.id));
    const nodes: OtherBrainNode[] = picked.map(n => {
      const fm: Record<string, any> = {};
      for (const k of IMG_KEYS) if (n.frontmatter && n.frontmatter[k] !== undefined) fm[k] = n.frontmatter[k];
      return { id: n.id, title: n.title, type: n.type, memory_tier: n.memory_tier, frontmatter: fm };
    });
    out.push({ brainId: b.brainId, owner: b.owner, total: all.length, nodes, links: links.filter(l => ids.has(l.source) && ids.has(l.target)).map(l => ({ source: l.source, target: l.target })) });
    logBrainAccess({ actor: actor.id, role: actor.role, brainId: b.brainId, path: '/api/admin/brains-graph', method: 'VIEW-3D' });
  }
  return out;
}

/** Una ficha de otro cerebro, para la tarjeta de solo lectura: título, tipo y el texto (hasta 4000 caracteres). */
export function otherBrainNote(brainId: string, nodeId: string, actor: { id: string; role: string }): { id: string; title: string; type: string; body: string; owner: string } | null {
  const b = listBrains().find(x => x.brainId === brainId && x.exists); if (!b) return null;
  const vaultPath = vaultPathFor(brainId); if (!vaultPath) return null;
  const n = runInBrain(ctxFor(brainId, vaultPath), () => getBrainNodeDetail(nodeId));
  if (!n) return null;
  logBrainAccess({ actor: actor.id, role: actor.role, brainId, path: `/api/admin/brains-graph?node=${nodeId}`, method: 'READ-3D' });
  return { id: n.id, title: n.title, type: n.type, body: String(n.body || '').slice(0, 4000), owner: b.owner };
}
