/**
 * Lo que traen las conexiones de cada persona:
 * - Outlook: SOLO los correos que la persona mueve a la carpeta «Cerebro». Cada uno entra al Cerebro de esa persona por la
 *   misma puerta que un correo pegado (modo «leer»): el Cerebro propone; las cifras del scorecard quedan por aceptar.
 * - Power BI: la receta de la persona (su dataset y sus medidas), con SU usuario (Power BI decide qué ve). Las cifras quedan
 *   POR ACEPTAR en el scorecard, marcadas «powerbi».
 * Cada día después de las 3 a.m. de Panamá se trae solo; también con «Traer ahora». CONNECTIONS_SYNC_DISABLED=1 lo apaga.
 */
import { Connection, ConnectionError, PowerBiRecipe, Service, SyncState, getConnection, listConnections, log, saveConnection } from './store';
import { graphGet, msReady, pbiGet, pbiPost } from './microsoft';
import { Who, addMonths, canEditDistributor, cleanNumber, ymOf } from '../scorecard';
import { kpiOf, matchDistributor, parseMonth } from '../scorecardLoad';

// ---------------- quién es (para permisos del scorecard) ----------------

export function whoOfAccount(accountId: string): Who | null {
  const { getAccount, MANAGER_ROLES, TOP_ROLES } = require('../localAccounts');
  const a = getAccount(accountId); if (!a?.isActive) return null;
  return { id: a.id, name: a.name, role: a.role, canWrite: a.role !== 'Solo lectura', manager: MANAGER_ROLES.includes(a.role), top: TOP_ROLES.includes(a.role), teams: a.teams || [] };
}

// ---------------- Outlook ----------------

export interface Mail { id: string; text: string; sobre: { asunto?: string; hilo?: string; de?: string; para?: string[]; cc?: string[]; fecha?: string } }
const q = (s: string) => encodeURIComponent(s);
export async function findFolder(c: Connection): Promise<{ id: string; name: string } | null> {
  const name = (c.outlook.folderName || 'Cerebro').replace(/'/g, "''");
  for (const p of [`/v1.0/me/mailFolders?$filter=${q(`displayName eq '${name}'`)}&$select=id,displayName`, `/v1.0/me/mailFolders/inbox/childFolders?$filter=${q(`displayName eq '${name}'`)}&$select=id,displayName`]) {
    const d = await graphGet(c, p); const f = Array.isArray(d?.value) ? d.value[0] : null;
    if (f?.id) return { id: String(f.id), name: String(f.displayName || name) };
  }
  return null;
}
const addr = (x: any) => String(x?.emailAddress?.address || '').toLowerCase();
const named = (x: any) => { const n = String(x?.emailAddress?.name || ''), a = addr(x); return n && n.toLowerCase() !== a ? `${n} <${a}>` : a; };

/** Trae los correos nuevos de la carpeta «Cerebro» (hasta 10 por vez, los más viejos primero) y los manda al Cerebro. */
export async function syncOutlook(c: Connection, send: (m: Mail) => Promise<string>): Promise<SyncState> {
  const at = new Date().toISOString();
  const folder = await findFolder(c);
  if (!folder) return { at, ok: false, text: `Create a folder named “${c.outlook.folderName || 'Cerebro'}” in Outlook and move into it the emails the Brain should read.` };
  c.outlook.folderId = folder.id;
  const filter = c.outlook.since ? `&$filter=${q(`receivedDateTime ge ${c.outlook.since}`)}` : '';
  const d = await graphGet(c, `/v1.0/me/mailFolders/${q(folder.id)}/messages?$top=25&$orderby=${q('receivedDateTime desc')}&$select=id,subject,from,toRecipients,ccRecipients,receivedDateTime,conversationId,body${filter}`, { Prefer: 'outlook.body-content-type="text"' });
  const seen = new Set(c.outlook.seen || []);
  const fresh = (Array.isArray(d?.value) ? d.value : []).filter((m: any) => m?.id && !seen.has(m.id)).reverse().slice(0, 10);
  let sent = 0, unread = 0; const fails: string[] = [];
  for (const m of fresh) {
    const to = (m.toRecipients || []).map(addr).filter(Boolean), cc = (m.ccRecipients || []).map(addr).filter(Boolean);
    const body = String(m.body?.content || '').replace(/\r/g, '').slice(0, 20_000);
    const mail: Mail = {
      id: m.id,
      text: [`De: ${named(m.from)}`, to.length ? `Para: ${to.join(', ')}` : '', cc.length ? `CC: ${cc.join(', ')}` : '', `Asunto: ${m.subject || ''}`, `Fecha: ${m.receivedDateTime || ''}`, '', body].filter(x => x !== '').join('\n'),
      sobre: { asunto: m.subject || undefined, hilo: m.conversationId || undefined, de: addr(m.from) || undefined, para: to, cc, fecha: String(m.receivedDateTime || '').slice(0, 10) || undefined },
    };
    try { const st = await send(mail); sent++; if (st === 'fallo') unread++; seen.add(m.id); }
    catch (e: any) { fails.push(String(e?.message || e).slice(0, 80)); }
    if (m.receivedDateTime && (!c.outlook.since || m.receivedDateTime > c.outlook.since)) c.outlook.since = m.receivedDateTime;
  }
  c.outlook.seen = [...seen].slice(-500);
  return { at, ok: !fails.length, text: fresh.length ? `${sent} ${sent === 1 ? 'email' : 'emails'} sent to the Brain${unread ? `; the Brain could not read ${unread} (see them in Ask)` : ''}${fails.length ? `; ${fails.length} failed (${fails[0]})` : ''}.` : 'No new emails in the folder.' };
}

/** Manda un correo al Cerebro de la persona, como un correo pegado (modo «leer»). */
export async function sendToBrain(accountId: string, mail: Mail): Promise<string> {
  const { getAccount } = require('../localAccounts');
  const { brainIdForAccount, vaultPathFor, ensureBrain } = require('../brains');
  const { runInBrain } = require('../brainContext');
  const a = getAccount(accountId); if (!a?.isActive) throw new ConnectionError('The account is not active.');
  const brainId = brainIdForAccount(a); const vaultPath = brainId === 'hb' ? vaultPathFor('hb') : ensureBrain(brainId, a.name);
  if (!vaultPath) throw new ConnectionError('Your Brain was not found.');
  return runInBrain({ brainId, vaultPath, primary: brainId === 'hb', actor: accountId, via: 'outlook', role: a.role, ownBrainId: brainId }, async () => {
    const { pedir } = require('../cerebro/engine');
    const r = await pedir({ text: mail.text, kind: 'leer', sobre: mail.sobre });
    return String(r?.status || 'ok');
  });
}

// ---------------- Power BI ----------------

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COL = /^'?[\p{L}\p{N} _.\-&()]{1,80}'?\[[\p{L}\p{N} _.\-%&()/]{1,80}\]$/u;
const MEAS = /^('?[\p{L}\p{N} _.\-&()]{1,80}'?)?\[[\p{L}\p{N} _.\-%&()/]{1,100}\]$/u;
/** Revisa la receta: ids de Power BI, columnas y medidas con forma de DAX (nada más que eso entra a la consulta). */
export function cleanRecipe(x: any): PowerBiRecipe {
  const s = (v: unknown, n = 120) => String(v ?? '').trim().slice(0, n);
  const r: PowerBiRecipe = { workspaceId: s(x?.workspaceId), workspaceName: s(x?.workspaceName), datasetId: s(x?.datasetId), datasetName: s(x?.datasetName), distributorColumn: s(x?.distributorColumn), monthColumn: s(x?.monthColumn), measures: {} };
  if (!GUID.test(r.workspaceId) || !GUID.test(r.datasetId)) throw new ConnectionError('Pick the workspace and the dataset.');
  if (!COL.test(r.distributorColumn)) throw new ConnectionError("Distributor column must look like 'Customers'[Name].");
  if (!COL.test(r.monthColumn)) throw new ConnectionError("Month column must look like 'Calendar'[Month].");
  for (const [k, m] of Object.entries(x?.measures || {})) {
    const kpi = kpiOf(String(k)); const measure = s((m as any)?.measure, 200); if (!kpi || !measure) continue;
    if (!MEAS.test(measure)) throw new ConnectionError(`${kpi.name}: the measure must look like [Volume vs Target %].`);
    r.measures[kpi.id] = { measure, fraction: kpi.unit === '%' ? (m as any)?.fraction !== false : false };
  }
  if (!Object.keys(r.measures).length) throw new ConnectionError('Add at least one measure.');
  return r;
}
export const buildDax = (r: PowerBiRecipe) => `EVALUATE SUMMARIZECOLUMNS(${r.distributorColumn}, ${r.monthColumn}, ${Object.entries(r.measures).map(([k, m]) => `"k_${k}", ${m.measure}`).join(', ')})`;
const colKey = (c: string) => c.replace(/'/g, '');

export interface PbiRow { distributor: string; month: string | null; values: Record<string, number | null> }
export async function runRecipe(c: Connection, r: PowerBiRecipe, year = Number(ymOf().slice(0, 4))): Promise<PbiRow[]> {
  const d = await pbiPost(c, `/v1.0/myorg/groups/${r.workspaceId}/datasets/${r.datasetId}/executeQueries`, { queries: [{ query: buildDax(r) }], serializerSettings: { includeNulls: true } });
  const rows: any[] = d?.results?.[0]?.tables?.[0]?.rows || [];
  return rows.slice(0, 5000).map(row => {
    const values: Record<string, number | null> = {};
    for (const [k, m] of Object.entries(r.measures)) { const raw = row[`[k_${k}]`]; const n = typeof raw === 'number' ? raw : cleanNumber(raw); values[k] = n == null ? null : Math.round((m.fraction ? n * 100 : n) * 100) / 100; }
    const mv = row[colKey(r.monthColumn)];
    return { distributor: String(row[colKey(r.distributorColumn)] ?? ''), month: mv == null ? null : parseMonth(String(mv).slice(0, 10), year) || parseMonth(String(mv), year), values };
  });
}

/** Trae las cifras de los meses pedidos y las deja POR ACEPTAR en el scorecard. Solo distribuidores que la persona puede cambiar. */
export async function syncPowerBI(c: Connection, months: string[] = [addMonths(ymOf(), -1), ymOf()]): Promise<SyncState & { proposed: number }> {
  const at = new Date().toISOString();
  if (!c.powerbi.recipe) return { at, ok: false, text: 'Set your Power BI recipe first.', proposed: 0 };
  const w = whoOfAccount(c.accountId); if (!w) return { at, ok: false, text: 'The account is not active.', proposed: 0 };
  const { listDistributors, setValues } = require('../scorecardStore');
  const list = listDistributors().filter((d: any) => d.active);
  const rows = await runRecipe(c, c.powerbi.recipe, Number(months[months.length - 1].slice(0, 4)));
  let proposed = 0; const unknown = new Set<string>(), problems: string[] = [];
  for (const row of rows) {
    if (!row.month || !months.includes(row.month)) continue;
    const d = matchDistributor(row.distributor, list); if (!d) { if (row.distributor) unknown.add(row.distributor); continue; }
    if (!canEditDistributor(w, d)) continue;
    const vals = Object.entries(row.values).filter(([, v]) => v !== null).map(([kpi, v]) => ({ kpi, v, note: `Power BI · ${c.powerbi.recipe!.datasetName || 'dataset'}` }));
    if (!vals.length) continue;
    try { setValues(d.slug, row.month, vals, { id: c.accountId, name: `Power BI (${w.name})` }, 'powerbi', 'pending'); proposed += vals.length; }
    catch (e: any) { problems.push(`${d.short || d.name} ${row.month}: ${String(e?.message || e).slice(0, 80)}`); }
  }
  const u = [...unknown].slice(0, 5);
  return { at, ok: !problems.length, proposed, text: `${proposed} ${proposed === 1 ? 'value' : 'values'} proposed for ${months.join(' and ')}${u.length ? `; not in the scorecard: ${u.join(', ')}` : ''}${problems.length ? `; ${problems[0]}` : ''}.` };
}

export async function workspaces(c: Connection) { const d = await pbiGet(c, '/v1.0/myorg/groups?$top=200'); return (d?.value || []).map((g: any) => ({ id: String(g.id), name: String(g.name) })); }
export async function datasets(c: Connection, ws: string) { if (!GUID.test(ws)) throw new ConnectionError('Pick a workspace.'); const d = await pbiGet(c, `/v1.0/myorg/groups/${ws}/datasets`); return (d?.value || []).map((x: any) => ({ id: String(x.id), name: String(x.name) })); }

// ---------------- traer ahora y cada día ----------------

export async function syncService(accountId: string, service: Service, send: (m: Mail) => Promise<string> = m => sendToBrain(accountId, m)): Promise<SyncState> {
  const c = getConnection(accountId); if (!c) throw new ConnectionError('Connect Microsoft 365 first.', 409);
  if (service === 'onedrive') return { at: new Date().toISOString(), ok: true, text: 'OneDrive saves photos when they are loaded; nothing to bring.' };
  let st: SyncState;
  try { st = service === 'outlook' ? await syncOutlook(c, send) : await syncPowerBI(c); }
  catch (e: any) { st = { at: new Date().toISOString(), ok: false, text: String(e?.message || e).slice(0, 200) }; }
  const fresh = getConnection(accountId) || c; // los permisos pudieron renovarse mientras tanto
  fresh.lastSync = { ...fresh.lastSync, [service]: st };
  if (service === 'outlook') fresh.outlook = c.outlook;
  saveConnection(fresh); log(accountId, `sync-${service}`, st.text);
  return st;
}

const panamaNow = (now: Date) => new Date(now.getTime() - 5 * 3600_000);
/** Lo que toca traer hoy: cada servicio prendido que no se trajo desde las 3 a.m. de Panamá. */
export function dueToday(now = new Date()): { accountId: string; service: Service }[] {
  const p = panamaNow(now); if (p.getUTCHours() < 3) return [];
  const today = p.toISOString().slice(0, 10);
  return listConnections().flatMap(c => (['outlook', 'powerbi'] as Service[]).filter(s => c.services[s] && (!c.lastSync[s] || panamaNow(new Date(c.lastSync[s]!.at)).toISOString().slice(0, 10) < today)).map(service => ({ accountId: c.accountId, service })));
}
const g = globalThis as unknown as { __connTimer?: NodeJS.Timeout; __connRunning?: boolean };
export function startConnectionsSync() {
  if (g.__connTimer || process.env.CONNECTIONS_SYNC_DISABLED === '1') return;
  const tick = async () => {
    if (g.__connRunning || !msReady()) return; g.__connRunning = true;
    try { for (const j of dueToday()) { try { await syncService(j.accountId, j.service); } catch (e: any) { console.error('[conexiones]', j.accountId, j.service, e?.message || e); } } }
    finally { g.__connRunning = false; }
  };
  g.__connTimer = setInterval(tick, 30 * 60_000); g.__connTimer.unref?.();
}
