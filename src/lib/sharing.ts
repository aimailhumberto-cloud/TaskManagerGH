/**
 * Cerebros que se hablan. La regla de quién ve qué está en src/lib/privacy.ts (abierta, compartida, privada, confidencial,
 * y el nivel por defecto de cada cerebro). Aquí, un agente o una persona consulta lo que OTROS cerebros le dejan ver
 * completo: título, tipo y un extracto corto. Un agente nunca hereda el permiso de administrador. Cada consulta queda registrada.
 */
import * as fs from 'fs';
import * as path from 'path';
import { runInBrain } from './brainContext';
import { loadBrainGraph, getBrainNodeDetail } from './smjBrainService';
import { updateNoteFile } from './vaultFiles';
import { ensureDailySnapshot } from './vaultBackup';
import { dataRoot, listBrains, vaultPathFor, COMPANY_BRAIN_ID, PRIMARY_BRAIN_ID } from './brains';
import { tr } from './reqLang';
import { accessTo, defaultLevelFor, normLevel, TEAM_PREFIX, teamSlug, type Viewer } from './privacy';
import { loadSettings } from './cerebro/settings';
import { getAccount, listAccounts, listTeams } from './localAccounts';

/** Nivel por defecto de un cerebro (Ajustes o el de siempre). */
export const brainDefaultLevel = (brainId: string, vaultPath: string) => { let chosen: unknown = null; try { chosen = loadSettings(vaultPath).visibilidadPorDefecto; } catch {} return defaultLevelFor(brainId, chosen); };
/** Quién mira, armado desde su cerebro propio: su cuenta y sus equipos. Sin rol: así consulta un agente. */
export function viewerFor(brainId: string, role?: string): Viewer {
  const acc = brainId.startsWith('local-') ? getAccount(brainId) : listAccounts().find(a => a.createdBy === 'setup') || null;
  return { brainId, accountId: acc?.id, role, teams: acc?.teams || [] };
}

export interface SharedNode { brainId: string; owner: string; id: string; title: string; type: string; visibility: string; excerpt: string }
/** Compatibilidad: ¿lo ve completo un cerebro ajeno (sin rol de administrador)? */
export const visibleTo = (n: { visibility?: string; shared_with?: string[]; frontmatter?: Record<string, any> }, requester: string, ownerBrainId = '', brainDefault: 'public' | 'private' = 'private') =>
  accessTo(n.frontmatter || { visibility: n.visibility, shared_with: n.shared_with }, ownerBrainId, brainDefault, viewerFor(requester)) === 'full';

export function querySharedNodes(requesterBrainId: string, q = '', limit = 50): SharedNode[] {
  const needle = q.trim().toLowerCase().slice(0, 100);
  const out: SharedNode[] = [];
  const viewer = viewerFor(requesterBrainId); // como agente: sin rol, solo lo que le dejan ver
  for (const b of listBrains()) {
    // El de la compañía se consulta entero por su propia vía; el propio no es «ajeno».
    if (!b.exists || b.brainId === requesterBrainId || b.brainId === COMPANY_BRAIN_ID) continue;
    const vaultPath = vaultPathFor(b.brainId); if (!vaultPath) continue;
    const nodes = runInBrain({ brainId: b.brainId, vaultPath, primary: b.brainId === PRIMARY_BRAIN_ID, via: 'consulta-entre-cerebros' }, () => { const g = loadBrainGraph(); return g.allNodes || g.nodes; });
    const def = brainDefaultLevel(b.brainId, vaultPath);
    for (const n of nodes) {
      if (accessTo(n.frontmatter, b.brainId, def, viewer) !== 'full') continue;
      if (needle && !(`${n.title} ${n.body}`.toLowerCase().includes(needle))) continue;
      out.push({ brainId: b.brainId, owner: b.owner, id: n.id, title: n.title, type: n.type, visibility: normLevel(n.frontmatter?.visibility) || def, excerpt: (n.body || '').replace(/\s+/g, ' ').slice(0, 300) });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function logSharedQuery(e: { requester: string; actor?: string; q: string; results: number }) {
  try { const f = path.join(dataRoot(), 'accounts', 'shared-queries.jsonl'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, JSON.stringify({ at: new Date().toISOString(), ...e }) + '\n'); } catch {}
}

/** Con quién se puede compartir: equipos (equipo:<nombre>) y personas (id de cuenta), para el selector «Quién la ve». */
export function shareOptions(): { teams: { id: string; name: string }[]; people: { id: string; name: string }[] } {
  return {
    teams: listTeams().map(t => ({ id: TEAM_PREFIX + teamSlug(t), name: t })),
    people: listAccounts().filter(a => a.isActive).map(a => ({ id: a.id, name: a.name })),
  };
}

/** Cambia quién ve una ficha del cerebro en curso (debe llamarse dentro de ese cerebro).
 *  visibility: public | shared | private | confidential (o abierta, compartida, privada, confidencial).
 *  sharedWith: ids de cuenta o de cerebro, o «equipo:<nombre>» (también acepta el nombre exacto de una persona o de un equipo). */
export function setVisibility(vaultPath: string, nodeId: string, visibilityIn: string, sharedWith: string[]): { ok: boolean; error?: string } {
  const visibility = normLevel(visibilityIn);
  if (!visibility) return { ok: false, error: tr('El nivel debe ser abierta, compartida, privada o confidencial.', 'The level must be public, shared, private or confidential.') };
  const brains = new Set(listBrains().map(b => b.brainId));
  const accounts = listAccounts().filter(a => a.isActive);
  const teams = new Map(listTeams().map(t => [teamSlug(t), t]));
  const plain = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const resolve = (raw: unknown): string | null => {
    const s = String(raw || '').trim(); if (!s) return null; const low = s.toLowerCase();
    if (brains.has(low) || accounts.some(a => a.id === low)) return low;
    if (low.startsWith(TEAM_PREFIX)) { const t = teamSlug(low.slice(TEAM_PREFIX.length)); return teams.has(t) ? TEAM_PREFIX + t : null; }
    if (teams.has(teamSlug(s))) return TEAM_PREFIX + teamSlug(s);
    const byName = accounts.filter(a => plain(a.name) === plain(s)); return byName.length === 1 ? byName[0].id : null;
  };
  const resolved = (sharedWith || []).map(resolve);
  if (visibility === 'shared' && resolved.some(x => !x)) return { ok: false, error: tr('No reconozco a alguien de la lista para compartir. Usa el nombre exacto de una persona o de un equipo.', 'I do not recognize someone in the share list. Use the exact name of a person or a team.') };
  const targets = visibility === 'shared' ? Array.from(new Set(resolved as string[])) : [];
  if (visibility === 'shared' && targets.length === 0) return { ok: false, error: tr('Para compartir, indica al menos un equipo o una persona.', 'To share, give at least one team or person.') };
  const g = loadBrainGraph(); const node = (g.allNodes || g.nodes).find(n => n.id === nodeId);
  if (!node || !getBrainNodeDetail(nodeId)) return { ok: false, error: tr('Ficha no encontrada en tu cerebro.', 'Note not found in your brain.') };
  const root = path.resolve(vaultPath), abs = path.resolve(node.filePath);
  if (!abs.startsWith(root + path.sep)) return { ok: false, error: tr('Ficha fuera de la bóveda.', 'Note outside the vault.') };
  ensureDailySnapshot(vaultPath);
  const upd = updateNoteFile(abs, (fm) => { fm.visibility = visibility; if (targets.length) fm.shared_with = targets; else delete fm.shared_with; fm.last_updated_at = new Date().toISOString(); });
  return upd.ok ? { ok: true } : { ok: false, error: upd.error };
}
