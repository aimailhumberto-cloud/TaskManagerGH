import { NextRequest, NextResponse } from 'next/server';
import { publicOrigin, authorizationServerMetadata, CORS_HEADERS } from '@/lib/oauth';
export const dynamic = 'force-dynamic';

/** RFC 8414: dónde se registra un cliente, dónde se aprueba y dónde se canjea el código. */
export function GET(req: NextRequest) {
  return NextResponse.json(authorizationServerMetadata(publicOrigin(req)), { headers: { ...CORS_HEADERS, 'Cache-Control': 'public, max-age=300' } });
}
export const OPTIONS = () => new NextResponse(null, { status: 204, headers: CORS_HEADERS });
