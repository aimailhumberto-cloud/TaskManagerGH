import { NextRequest, NextResponse } from 'next/server';
import { requireManager } from '@/lib/accountGuard';
import { BRAIN_VIEW_COOKIE, PRIMARY_BRAIN_ID, brainIdForAccount } from '@/lib/brains';
import { getAccount, TOP_ROLES } from '@/lib/localAccounts';
import { otherBrains, otherBrainNote } from '@/lib/cerebro/otherBrains';
import { tr, withReqLang } from '@/lib/reqLang';
export const dynamic = 'force-dynamic';

/**
 * Otros cerebros para la vista 3D. Solo Owner/Admin y solo lectura; cada consulta queda registrada.
 * GET → { brains: [...] } (todos menos el que se está mirando).
 * GET ?brain=<id>&node=<id> → una ficha de ese cerebro para la tarjeta de solo lectura.
 */
async function _GET(request: NextRequest) {
  const g = await requireManager(request); if (!g.ok) return g.res;
  if (!TOP_ROLES.includes(g.actor.role)) return NextResponse.json({ ok: false, error: tr('Solo un Owner o Admin puede ver otros cerebros.', 'Only an Owner or Admin can view other brains.') }, { status: 403 });
  const u = new URL(request.url);
  const brain = u.searchParams.get('brain'), node = u.searchParams.get('node');
  if (brain && node) {
    const note = otherBrainNote(brain, node, g.actor);
    return note ? NextResponse.json({ ok: true, note }) : NextResponse.json({ ok: false, error: tr('No se encontró esa ficha.', 'That note was not found.') }, { status: 404 });
  }
  // El que se está mirando: el elegido en el selector de administrador o, si no, el propio.
  const view = request.cookies.get(BRAIN_VIEW_COOKIE)?.value;
  const me = getAccount(g.actor.id);
  const viewAcc = view && view !== PRIMARY_BRAIN_ID ? getAccount(view) : null;
  const viewing = view ? (view === PRIMARY_BRAIN_ID ? PRIMARY_BRAIN_ID : viewAcc ? brainIdForAccount(viewAcc) : view) : me ? brainIdForAccount(me) : PRIMARY_BRAIN_ID;
  return NextResponse.json({ ok: true, viewing, brains: otherBrains(viewing, g.actor) });
}

export const GET = withReqLang(_GET);
