import { NextRequest, NextResponse } from 'next/server';
import { exchangeCode, profileFrom } from '@/lib/connections/microsoft';
import { ConnectionError, getConnection, log, newConnection, saveConnection, takePending } from '@/lib/connections/store';
import { originOf, sessionAccount } from '@/lib/connections/session';
export const dynamic = 'force-dynamic';

/** Vuelta de Microsoft: cambia el código por los permisos (cifrados) y deja la conexión de esa persona. */
export async function GET(req: NextRequest) {
  const origin = originOf(req); const q = req.nextUrl.searchParams;
  const back = (p: string) => NextResponse.redirect(`${origin}/conexiones?${p}`);
  const state = q.get('state') || ''; const pending = state ? takePending(state) : null;
  if (q.get('error')) return back(`error=${encodeURIComponent((q.get('error_description') || q.get('error') || '').slice(0, 160))}`);
  const acc = sessionAccount(req);
  if (!pending || !acc || pending.accountId !== acc.id || !q.get('code')) return back('error=expired');
  try {
    const tokens = await exchangeCode(String(q.get('code')), pending.verifier, pending.redirect);
    const temp = newConnection(acc.id, { email: '', name: '' }, tokens);
    const prof = await profileFrom(temp);
    const prev = getConnection(acc.id);
    saveConnection(prev ? { ...prev, ...prof, sealed: temp.sealed, connectedAt: new Date().toISOString() } : { ...temp, ...prof });
    log(acc.id, 'connect', prof.email);
    return back('connected=1');
  } catch (e) {
    log(acc.id, 'connect-failed', e instanceof Error ? e.message : '');
    return back(`error=${encodeURIComponent(e instanceof ConnectionError ? e.message : 'Microsoft did not answer. Try again.')}`);
  }
}
