import { NextRequest } from 'next/server';
import { decryptSession } from '@/lib/session';
import { getAccount, isLocalId, listAccounts } from '@/lib/localAccounts';
import type { Person, Who } from '@/lib/scorecard';
import { canManageAccess, canSee, inMyTeam, whoFrom } from '@/lib/scorecardAccess';

export { canManageAccess, canSee, inMyTeam };

/**
 * Quién usa el scorecard. Solo personas con sesión (no agentes).
 * Qué ve y qué edita sale de su rol del scorecard («People & access»); si no tiene, de su rol de la app como antes.
 */
export function who(request: NextRequest): Who | null {
  const s = decryptSession(request.cookies.get('hermes_session')?.value || '');
  if (!s) return null;
  if (isLocalId(s.userId)) {
    const acc = getAccount(s.userId);
    if (!acc?.isActive) return null;
    return whoFrom({ id: acc.id, name: acc.name, role: acc.role, teams: acc.teams || [] });
  }
  return whoFrom({ id: s.userId, name: s.email || s.userId, role: s.role || '', teams: [] });
}

/** Personas activas a las que se les puede asignar un distribuidor. */
export const people = (): Person[] => { try { return listAccounts().filter(a => a.isActive).map(a => ({ id: a.id, name: a.name })); } catch { return []; } };
