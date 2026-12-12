import { NextRequest, NextResponse } from 'next/server';
import { registerClient, OAuthError, CORS_HEADERS } from '@/lib/oauth';
export const dynamic = 'force-dynamic';

/** RFC 7591: registro dinámico de clientes. Registrarse no da acceso a nada: una persona aprueba cada conexión. */
export async function POST(req: NextRequest) {
  const h = { ...CORS_HEADERS, 'Cache-Control': 'no-store' };
  let b: any; try { b = await req.json(); } catch { return NextResponse.json({ error: 'invalid_client_metadata', error_description: 'Se espera JSON.' }, { status: 400, headers: h }); }
  try {
    const { client, secret } = registerClient(b);
    return NextResponse.json({
      client_id: client.client_id, client_id_issued_at: Math.floor(Date.parse(client.created_at) / 1000),
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
      client_name: client.client_name, redirect_uris: client.redirect_uris, token_endpoint_auth_method: client.auth_method,
      grant_types: ['authorization_code'], response_types: ['code'], scope: 'cerebro',
    }, { status: 201, headers: h });
  } catch (e) {
    if (e instanceof OAuthError) return NextResponse.json({ error: e.code, error_description: e.message }, { status: e.status, headers: h });
    return NextResponse.json({ error: 'server_error' }, { status: 500, headers: h });
  }
}
export const OPTIONS = () => new NextResponse(null, { status: 204, headers: CORS_HEADERS });
