import { NextRequest } from 'next/server';
import { decryptSession } from '@/lib/session';
import { getAccount, isLocalId, listAccounts, MANAGER_ROLES, TOP_ROLES } from '@/lib/localAccounts';
import type { Distributor, Person, Who } from '@/lib/scorecard';
import { isMine } from '@/lib/scorecard';
import { leads } from '@/lib/scorecardStructure';

/** Quién usa el scorecard. Solo personas con sesión (no agentes). Owner, Admin y Gerente ven la compañía y editan todo. */
export function who(request: NextRequest): Who | null {
  const s = decryptSession(request.cookies.get('hermes_session')?.value || '');
  if (!s) return null;
  if (isLocalId(s.userId)) {
    const acc = getAccount(s.userId);
    if (!acc?.isActive) return null;
    return { id: acc.id, name: acc.name, role: acc.role, canWrite: acc.role !== 'Solo lectura', manager: MANAGER_ROLES.includes(acc.role), top: TOP_ROLES.includes(acc.role), teams: acc.teams || [] };
  }
  const role = s.role || '';
  return { id: s.userId, name: s.email || s.userId, role, canWrite: !/lectura|read/i.test(role), manager: /owner|admin|gerente|manager/i.test(role), top: /owner|admin/i.test(role), teams: [] };
}

/** Personas activas a las que se les puede asignar un distribuidor. */
export const people = (): Person[] => { try { return listAccounts().filter(a => a.isActive).map(a => ({ id: a.id, name: a.name })); } catch { return []; } };

/** Distribuidores de mi equipo: los míos, los de mi gente y mis regiones (estructura de la empresa) y los de quien comparte un equipo conmigo. */
export function inMyTeam(w: Who, d: Distributor): boolean {
  if (isMine(w, d) || leads(w, d)) return true;
  if (!w.teams.length) return false;
  const ids = [d.owner?.id, d.responsible?.id].filter(Boolean) as string[];
  return ids.some(id => { try { return (getAccount(id)?.teams || []).some(t => w.teams.includes(t)); } catch { return false; } });
}
/** Gerencia ve todos; cada persona, los suyos; un jefe, también los de su gente y sus regiones (solo ver). */
export const canSee = (w: Who, d: Distributor) => w.manager || isMine(w, d) || leads(w, d);
