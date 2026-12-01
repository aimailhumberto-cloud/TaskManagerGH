import { NextRequest, NextResponse } from 'next/server';
import { sameRequestOrigin } from '@/lib/auth';
import { msConfig, msReady } from '@/lib/connections/microsoft';
import { ConnectionError, SERVICES, Service, deleteConnection, getConnection, log, saveConnection } from '@/lib/connections/store';
import { cleanRecipe, datasets, findFolder, runRecipe, syncService, workspaces } from '@/lib/connections/sync';
import { sessionAccount } from '@/lib/connections/session';
import { SMJ, ORIGINAL } from '@/lib/scorecard';
export const dynamic = 'force-dynamic';

const fail = (e: unknown) => e instanceof ConnectionError ? NextResponse.json({ error: e.message }, { status: e.status }) : (console.error('connections', e), NextResponse.json({ error: 'Could not complete. Try again.' }, { status: 500 }));
const KPIS = [...SMJ.kpis, ORIGINAL.kpis.find(k => k.id === 'pay')!].map(k => ({ id: k.id, name: k.name, unit: k.unit, source: k.source }));

/** Estado de las conexiones de la persona. Nunca devuelve permisos ni llaves. */
export async function GET(req: NextRequest) {
  const acc = sessionAccount(req); if (!acc) return NextResponse.json({ error: 'Connections need an app account.' }, { status: 401 });
  const c = getConnection(acc.id); const cfg = msConfig();
  return NextResponse.json({
    ready: msReady(), tenant: cfg.tenant, kpis: KPIS,
    connection: c ? { email: c.email, name: c.name, connectedAt: c.connectedAt, services: c.services, lastSync: c.lastSync, outlook: { folderName: c.outlook.folderName, folderFound: !!c.outlook.folderId, since: c.outlook.since || null }, powerbi: { recipe: c.powerbi.recipe || null } } : null,
  });
}

/** POST {action}: toggle {service,on} · disconnect · sync {service} · recipe {recipe} · test {recipe} · workspaces · datasets {workspaceId} · folder */
export async function POST(req: NextRequest) {
  const acc = sessionAccount(req); if (!acc) return NextResponse.json({ error: 'Connections need an app account.' }, { status: 401 });
  if (!sameRequestOrigin(req)) return NextResponse.json({ error: 'Request origin not allowed.' }, { status: 403 });
  try {
    const b = await req.json().catch(() => null); const action = String(b?.action || '');
    if (action === 'disconnect') { deleteConnection(acc.id); return NextResponse.json({ ok: true }); }
    const c = getConnection(acc.id); if (!c) return NextResponse.json({ error: 'Connect Microsoft 365 first.' }, { status: 409 });
    if (!msReady()) return NextResponse.json({ error: 'Waiting for SMJ IT to register the app.' }, { status: 503 });
    const service = String(b?.service || '') as Service;
    if (action === 'toggle') {
      if (!SERVICES.includes(service)) return NextResponse.json({ error: 'Unknown service.' }, { status: 400 });
      c.services = { ...c.services, [service]: b?.on === true };
      if (service === 'outlook' && b?.on === true) { try { const f = await findFolder(c); c.outlook.folderId = f?.id; } catch {} }
      saveConnection(c); log(acc.id, `${b?.on ? 'on' : 'off'}-${service}`);
      return NextResponse.json({ ok: true, services: c.services });
    }
    if (action === 'sync') { if (service !== 'outlook' && service !== 'powerbi') return NextResponse.json({ error: 'Unknown service.' }, { status: 400 }); return NextResponse.json({ ok: true, result: await syncService(acc.id, service) }); }
    if (action === 'folder') { const f = await findFolder(c); if (f) { c.outlook.folderId = f.id; saveConnection(c); } return NextResponse.json({ ok: true, found: !!f }); }
    if (action === 'workspaces') return NextResponse.json({ ok: true, workspaces: await workspaces(c) });
    if (action === 'datasets') return NextResponse.json({ ok: true, datasets: await datasets(c, String(b?.workspaceId || '')) });
    if (action === 'test') { const r = cleanRecipe(b?.recipe); const rows = await runRecipe(c, r); return NextResponse.json({ ok: true, rows: rows.slice(0, 12), total: rows.length }); }
    if (action === 'recipe') { c.powerbi.recipe = cleanRecipe(b?.recipe); saveConnection(c); log(acc.id, 'recipe', c.powerbi.recipe.datasetName); return NextResponse.json({ ok: true, recipe: c.powerbi.recipe }); }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (e) { return fail(e); }
}
