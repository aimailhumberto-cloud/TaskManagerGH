import { NextRequest } from 'next/server';
import { decryptSession } from '../session';
import { getAccount, isLocalId } from '../localAccounts';

/** La cuenta de la app con sesión (las conexiones son por cuenta). Un agente con llave nunca llega aquí. */
export function sessionAccount(req: NextRequest) {
  const s = decryptSession(req.cookies.get('hermes_session')?.value || '');
  if (!s || !isLocalId(s.userId)) return null;
  const a = getAccount(s.userId); return a?.isActive ? a : null;
}
/** Dirección pública de la app (detrás del proxy de Render también). */
export function originOf(req: NextRequest): string {
  const proto = (req.headers.get('x-forwarded-proto') || req.nextUrl.protocol.replace(':', '')).split(',')[0].trim();
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || req.nextUrl.host).split(',')[0].trim();
  return `${proto}://${host}`;
}
