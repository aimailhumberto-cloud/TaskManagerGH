import { NextRequest, NextResponse } from 'next/server';
import { requireManager } from '@/lib/accountGuard';
import { BRAIN_VIEW_COOKIE, PRIMARY_BRAIN_ID, brainIdForAccount } from '@/lib/brains';
import { getAccount, isLocalId, TOP_ROLES } from '@/lib/localAccounts';
import { decryptSession } from '@/lib/session';
import { otherBrains, otherBrainNote, type Actor } from '@/lib/cerebro/otherBrains';
import { tr, withReqLang } from '@/lib/reqLang';
export const dynamic = 'force-dynamic';

/**
 * Otros cerebros para la vista 3D, solo lectura y con registro. Cada persona ve lo que le permiten los niveles de cada ficha
 * (src/lib/privacy.ts); Owner y Admin ven todo.
 * GET → { brains: [...] } (todos menos el que se está mirando).
 * GET ?brain=<id>&node=<id> → una ficha de ese cerebro para la tarjeta de solo lectura (solo si se ve completa).
 */
async function who(request: NextRequest): Promise<{ ok: true; actor: Actor } | { ok: false; res: Response }> {
  const session = decryptSession(request.cookies.get('hermes_session')?.value || '');
  if (session && isLocalId(session.userId)) {
    const acc = getAccount(session.userId);
    if (!acc?.isActive) return { ok: false, res: NextResponse.json({ ok: false, error: tr('Sesión revocada.', 'Session revoked.') }, { status: 401 }) };
    return { ok: true, actor: { id: acc.id, role: acc.role } };
  }
  // Sesión del sistema anterior o llave: solo Owner/Admin, como antes.
  const g = await requireManager(request); if (!g.ok) return { ok: false, res: g.res };
  if (!TOP_ROLES.includes(g.actor.role)) return { ok: false, res: NextResponse.json({ ok: false, error: tr('Sin acceso.', 'No access.') }, { status: 403 }) };
  return { ok: true, actor: { id: g.actor.id, role: g.actor.role } };
}

async function _GET(request: NextRequest) {
  const w = await who(request); if (!w.ok) return w.res;
  const u = new URL(request.url);
  const brain = u.searchParams.get('brain'), node = u.searchParams.get('node');
  if (brain && node) {
    const note = otherBrainNote(brain, node, w.actor);
    return note ? NextResponse.json({ ok: true, note }) : NextResponse.json({ ok: false, error: tr('Esa ficha no está disponible para ti.', 'That note is not available to you.') }, { status: 404 });
  }
  // El que se está mirando: el elegido en el selector de administrador (solo Owner/Admin) o, si no, el propio.
  const me = getAccount(w.actor.id);
  const own = me ? brainIdForAccount(me) : PRIMARY_BRAIN_ID;
  const view = TOP_ROLES.includes(w.actor.role) ? request.cookies.get(BRAIN_VIEW_COOKIE)?.value : undefined;
  const viewAcc = view && view !== PRIMARY_BRAIN_ID ? getAccount(view) : null;
  const viewing = view ? (view === PRIMARY_BRAIN_ID ? PRIMARY_BRAIN_ID : viewAcc ? brainIdForAccount(viewAcc) : view) : own;
  return NextResponse.json({ ok: true, viewing, brains: otherBrains(viewing, w.actor) });
}

export const GET = withReqLang(_GET);
