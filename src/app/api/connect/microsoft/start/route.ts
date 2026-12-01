import { NextRequest, NextResponse } from 'next/server';
import { authUrl, msConfig, msReady, newState, newVerifier } from '@/lib/connections/microsoft';
import { log, putPending } from '@/lib/connections/store';
import { originOf, sessionAccount } from '@/lib/connections/session';
export const dynamic = 'force-dynamic';

/** Empieza la conexión con Microsoft 365 de la persona con sesión (OAuth con PKCE). */
export async function GET(req: NextRequest) {
  const origin = originOf(req);
  const acc = sessionAccount(req);
  if (!acc) return NextResponse.redirect(`${origin}/login`);
  if (!msReady()) return NextResponse.redirect(`${origin}/conexiones?error=not-ready`);
  const state = newState(), verifier = newVerifier();
  const redirect = msConfig().redirect || `${origin}/api/connect/microsoft/callback`;
  putPending(state, { accountId: acc.id, verifier, redirect });
  log(acc.id, 'connect-start');
  return NextResponse.redirect(authUrl(state, verifier, redirect));
}
