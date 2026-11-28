import { NextRequest, NextResponse } from 'next/server';
import * as fs from 'fs';
import * as path from 'path';
import { withBrain, dataRoot } from '@/lib/brains';
import { canWriteFully, currentBrain } from '@/lib/brainContext';
import { querySharedNodes, logSharedQuery, setVisibility, shareOptions, brainDefaultLevel } from '@/lib/sharing';
import { getAccount } from '@/lib/localAccounts';
import { tr } from '@/lib/reqLang';
export const dynamic = 'force-dynamic';

/**
 * GET ?q=texto → fichas que OTROS cerebros me dejan ver completas (título, tipo y extracto). Nunca devuelve lo privado.
 * GET ?opciones=1 → con quién puedo compartir (equipos y personas) y el nivel por defecto de mi cerebro.
 * GET ?accesos=<id> → quién abrió esa ficha MÍA desde otro cerebro (registro de accesos), lo más nuevo primero.
 * POST {action:'set_visibility', nodeId, visibility:'abierta|compartida|privada|confidencial', sharedWith?:[equipos o personas]}
 *   → cambia quién ve una ficha MÍA.
 */
async function _GET(req: NextRequest) {
  const ctx = currentBrain();
  const requester = ctx?.ownBrainId || ctx?.brainId; if (!ctx || !requester) return NextResponse.json({ ok: false, error: tr('Sin cerebro.', 'No brain.') }, { status: 401 });
  const u = new URL(req.url).searchParams;
  if (u.get('opciones')) {
    const o = shareOptions();
    return NextResponse.json({ ok: true, ...o, people: o.people.filter(p => p.id !== ctx.actor), porDefecto: brainDefaultLevel(ctx.brainId, ctx.vaultPath) });
  }
  const nodeId = u.get('accesos');
  if (nodeId) {
    // Solo del cerebro en curso cuando es el propio.
    if (ctx.brainId !== requester) return NextResponse.json({ ok: true, accesos: [] });
    let lines: string[] = [];
    try { lines = fs.readFileSync(path.join(dataRoot(), 'accounts', 'brain-access.jsonl'), 'utf8').split('\n'); } catch {}
    const accesos = lines.map(l => { try { return JSON.parse(l); } catch { return null; } })
      .filter(e => e && e.brainId === ctx.brainId && typeof e.path === 'string' && e.path.endsWith(`node=${nodeId}`))
      .slice(-50).reverse().map(e => ({ at: e.at, who: getAccount(e.actor)?.name || e.actor, role: e.role, confidencial: String(e.method).includes('CONFIDENCIAL') }));
    return NextResponse.json({ ok: true, accesos });
  }
  const q = u.get('q') || '';
  const results = querySharedNodes(requester, q);
  logSharedQuery({ requester, actor: ctx?.actor, q: q.slice(0, 100), results: results.length });
  return NextResponse.json({ ok: true, requester, results });
}
async function _POST(req: NextRequest) {
  const ctx = currentBrain();
  const b = await req.json().catch(() => ({}));
  if (b?.action !== 'set_visibility') return NextResponse.json({ ok: false, error: tr("action debe ser 'set_visibility'.", 'action must be \'set_visibility\'.') }, { status: 400 });
  if (!ctx || ctx.brainId !== (ctx.ownBrainId || ctx.brainId)) return NextResponse.json({ ok: false, error: tr('Solo puedes cambiar la visibilidad de fichas de tu propio cerebro.', 'You can only change the visibility of notes in your own brain.') }, { status: 403 });
  if (!canWriteFully()) return NextResponse.json({ ok: false, error: tr('Esta llave no puede cambiar qué se comparte.', 'This key cannot change what is shared.') }, { status: 403 });
  const r = setVisibility(ctx.vaultPath, String(b.nodeId || ''), String(b.visibility || ''), Array.isArray(b.sharedWith) ? b.sharedWith : []);
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
export const GET = withBrain(_GET);
export const POST = withBrain(_POST);
