import { NextRequest, NextResponse } from 'next/server';
import { requireManager, accountErrorResponse } from '@/lib/accountGuard';
import { listAccounts, listTeams, createAccount, TOP_ROLES, AccountError, ROLES } from '@/lib/localAccounts';
import { tr, withReqLang } from '@/lib/reqLang';
export const dynamic = 'force-dynamic';

async function _GET(request: NextRequest) {
  const g = await requireManager(request); if (!g.ok) return g.res;
  return NextResponse.json({ accounts: listAccounts(), roles: ROLES, teams: listTeams(), you: g.actor });
}
async function _POST(request: NextRequest) {
  const g = await requireManager(request); if (!g.ok) return g.res;
  try {
    const b = await request.json();
    if (!TOP_ROLES.includes(g.actor.role) && TOP_ROLES.includes(b?.role)) throw new AccountError(tr('Solo un Admin u Owner puede crear cuentas Admin u Owner.', 'Only an Admin or Owner can create Admin or Owner accounts.'), 403);
    const acc = createAccount({ email: b?.email, name: b?.name, role: b?.role, password: b?.password, createdBy: g.actor.id, mustChange: true });
    return NextResponse.json({ account: acc }, { status: 201 });
  } catch (e) { return accountErrorResponse(e); }
}

export const GET = withReqLang(_GET);
export const POST = withReqLang(_POST);
