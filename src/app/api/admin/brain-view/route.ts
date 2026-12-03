import { NextRequest, NextResponse } from 'next/server';
import { requireManager } from '@/lib/accountGuard';
import { BRAIN_VIEW_COOKIE, PRIMARY_BRAIN_ID, COMPANY_BRAIN_ID, brainIdForAccount, ensureBrain, listBrains, logBrainAccess, vaultPathFor } from '@/lib/brains';
import { getAccount, TOP_ROLES } from '@/lib/localAccounts';
import { clearBase, loadBase, resetToBase, saveBase, settingsSource } from '@/lib/cerebro/settings';
import { tr, withReqLang } from '@/lib/reqLang';
import * as fs from 'fs';
export const dynamic = 'force-dynamic';

/** Ajustes base para la pantalla: qué dicen (en corto) y de dónde salen los de cada cerebro. */
function baseInfo() {
  const b = loadBase(); if (!b) return null;
  const s = b.settings as any;
  return { savedAt: b.savedAt, savedBy: b.savedBy, auto: s.auto || null, agentCanApprove: s.agentCanApprove === true, bigCreate: typeof s.bigCreate === 'number' ? s.bigCreate : null, bigTouch: typeof s.bigTouch === 'number' ? s.bigTouch : null };
}
function brainsWithSettings() {
  return listBrains().map(b => {
    const v = vaultPathFor(b.brainId);
    return { ...b, ajustes: v && fs.existsSync(v) ? settingsSource(v) : (loadBase() ? 'base' : 'fabrica') };
  });
}

/** Selector de cerebro del administrador y ajustes base. Solo Owner/Admin; cada cambio queda registrado. */
async function _GET(request: NextRequest) {
  const g = await requireManager(request); if (!g.ok) return g.res;
  if (!TOP_ROLES.includes(g.actor.role)) return NextResponse.json({ error: tr('Solo un Owner o Admin puede ver otros cerebros.', 'Only an Owner or Admin can view other brains.') }, { status: 403 });
  const mine = getAccount(g.actor.id);
  return NextResponse.json({ brains: brainsWithSettings(), viewing: request.cookies.get(BRAIN_VIEW_COOKIE)?.value || null, mine: mine ? brainIdForAccount(mine) : PRIMARY_BRAIN_ID, base: baseInfo() });
}
async function _POST(request: NextRequest) {
  const g = await requireManager(request); if (!g.ok) return g.res;
  if (!TOP_ROLES.includes(g.actor.role)) return NextResponse.json({ error: tr('Solo un Owner o Admin puede ver otros cerebros.', 'Only an Owner or Admin can view other brains.') }, { status: 403 });
  const b = await request.json().catch(() => ({}));
  const actorAcc = getAccount(g.actor.id);
  const by = actorAcc?.name || g.actor.email || g.actor.id;
  if (b?.action === 'create_company') { ensureBrain(COMPANY_BRAIN_ID, 'la compañía'); logBrainAccess({ actor: g.actor.id, role: g.actor.role, brainId: COMPANY_BRAIN_ID, path: '/api/admin/brain-view', method: 'CREATE' }); return NextResponse.json({ ok: true, created: COMPANY_BRAIN_ID }); }
  // Ajustes base: «guardar» copia los ajustes del Cerebro de quien lo pide; «quitar» vuelve a los de fábrica; «aplicar» pone un cerebro a seguir la base.
  if (b?.action === 'base_save') {
    const own = actorAcc ? brainIdForAccount(actorAcc) : PRIMARY_BRAIN_ID; const v = vaultPathFor(own);
    if (!v) return NextResponse.json({ error: tr('No encontré tu cerebro.', 'I could not find your brain.') }, { status: 404 });
    saveBase(v, by); logBrainAccess({ actor: g.actor.id, role: g.actor.role, brainId: own, path: '/api/admin/brain-view', method: 'BASE-SAVE' });
    return NextResponse.json({ ok: true, base: baseInfo(), brains: brainsWithSettings() });
  }
  if (b?.action === 'base_clear') {
    clearBase(); logBrainAccess({ actor: g.actor.id, role: g.actor.role, brainId: '*', path: '/api/admin/brain-view', method: 'BASE-CLEAR' });
    return NextResponse.json({ ok: true, base: null, brains: brainsWithSettings() });
  }
  if (b?.action === 'base_apply') {
    if (!loadBase()) return NextResponse.json({ error: tr('Primero guarda unos ajustes base.', 'Save some base settings first.') }, { status: 400 });
    const target = listBrains().find(x => x.brainId === b.brainId); const v = target ? vaultPathFor(target.brainId) : null;
    if (!target || !v || !fs.existsSync(v)) return NextResponse.json({ error: tr('Ese cerebro no existe.', 'That brain does not exist.') }, { status: 404 });
    resetToBase(v); logBrainAccess({ actor: g.actor.id, role: g.actor.role, brainId: target.brainId, path: '/api/admin/brain-view', method: 'BASE-APPLY' });
    return NextResponse.json({ ok: true, base: baseInfo(), brains: brainsWithSettings() });
  }
  const res = NextResponse.json({ ok: true, viewing: b?.brainId || null });
  if (!b?.brainId) { res.cookies.delete(BRAIN_VIEW_COOKIE); return res; }
  if (!listBrains().some(x => x.brainId === b.brainId)) return NextResponse.json({ error: tr('Ese cerebro no existe.', 'That brain does not exist.') }, { status: 404 });
  logBrainAccess({ actor: g.actor.id, role: g.actor.role, brainId: b.brainId, path: '/api/admin/brain-view', method: 'SELECT' });
  res.cookies.set(BRAIN_VIEW_COOKIE, b.brainId, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 4 });
  return res;
}

export const GET = withReqLang(_GET);
export const POST = withReqLang(_POST);
