import { NextRequest, NextResponse } from 'next/server';
import { exchangeCode, OAuthError, CORS_HEADERS } from '@/lib/oauth';
export const dynamic = 'force-dynamic';

/** Canje del código por el token (una llave de agente nueva, solo para esta conexión). Formulario urlencoded o JSON; secreto por Basic o en el cuerpo. */
export async function POST(req: NextRequest) {
  const h = { ...CORS_HEADERS, 'Cache-Control': 'no-store', Pragma: 'no-cache' };
  const ct = req.headers.get('content-type') || '';
  let f: Record<string, string> = {};
  try {
    if (ct.includes('application/json')) { const j = await req.json(); for (const [k, v] of Object.entries(j || {})) if (typeof v === 'string') f[k] = v; }
    else f = Object.fromEntries(new URLSearchParams(await req.text()));
  } catch { return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers: h }); }
  const basic = /^basic\s+(.+)$/i.exec(req.headers.get('authorization') || '');
  if (basic) {
    try {
      const [id, secret] = Buffer.from(basic[1], 'base64').toString('utf8').split(':');
      f.client_id = f.client_id || decodeURIComponent(id || ''); f.client_secret = decodeURIComponent(secret || '');
    } catch { return NextResponse.json({ error: 'invalid_client' }, { status: 401, headers: h }); }
  }
  try {
    const t = exchangeCode(f);
    return NextResponse.json({ access_token: t.access_token, token_type: t.token_type, scope: t.scope }, { headers: h });
  } catch (e) {
    if (e instanceof OAuthError) return NextResponse.json({ error: e.code, error_description: e.message }, { status: e.status, headers: h });
    return NextResponse.json({ error: 'server_error' }, { status: 500, headers: h });
  }
}
export const OPTIONS = () => new NextResponse(null, { status: 204, headers: CORS_HEADERS });
