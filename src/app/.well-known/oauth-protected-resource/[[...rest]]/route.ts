import { NextRequest, NextResponse } from 'next/server';
import { publicOrigin, protectedResourceMetadata, CORS_HEADERS } from '@/lib/oauth';
export const dynamic = 'force-dynamic';

/** RFC 9728: qué servidor de autorización protege el conector MCP. Responde en la raíz y en /…/api/agent/cerebro/mcp. */
export function GET(req: NextRequest) {
  return NextResponse.json(protectedResourceMetadata(publicOrigin(req)), { headers: { ...CORS_HEADERS, 'Cache-Control': 'public, max-age=300' } });
}
export const OPTIONS = () => new NextResponse(null, { status: 204, headers: CORS_HEADERS });
