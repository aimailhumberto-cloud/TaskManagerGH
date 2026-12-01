/**
 * Conexiones de cada persona (Microsoft 365: OneDrive, Outlook, Power BI). Una por cuenta, fuera del vault:
 *   <datos>/connections/<cuenta>.json  (los permisos van cifrados con AES-256-GCM)
 *   <datos>/connections/_pending.json  (inicios de sesión en curso, 10 minutos)
 * Llave: CONNECTIONS_KEY en Render; si no está, se deriva de SESSION_SECRET. CONNECTIONS_DIR (ruta absoluta) cambia la carpeta.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export type Service = 'onedrive' | 'outlook' | 'powerbi';
export const SERVICES: Service[] = ['onedrive', 'outlook', 'powerbi'];
export interface PowerBiRecipe {
  workspaceId: string; workspaceName: string; datasetId: string; datasetName: string;
  /** Columna del distribuidor y del mes, como en DAX: 'Customers'[Name], 'Calendar'[Month]. */
  distributorColumn: string; monthColumn: string;
  /** Indicador del scorecard → medida de Power BI ([Volume vs Target %]) y si viene como fracción (0.96 = 96%). */
  measures: Record<string, { measure: string; fraction: boolean }>;
}
export interface SyncState { at: string; ok: boolean; text: string }
export interface Tokens { refresh: string; graph?: { access: string; exp: number }; pbi?: { access: string; exp: number } }
export interface Connection {
  accountId: string; provider: 'microsoft'; email: string; name: string; connectedAt: string;
  sealed: string;
  services: Record<Service, boolean>;
  outlook: { folderName: string; folderId?: string; since?: string; seen: string[] };
  powerbi: { recipe?: PowerBiRecipe };
  lastSync: Partial<Record<Service, SyncState>>;
}
export class ConnectionError extends Error { constructor(message: string, public status = 400) { super(message); } }

export function connectionsDir(): string {
  if (process.env.CONNECTIONS_DIR) { if (!path.isAbsolute(process.env.CONNECTIONS_DIR)) throw new ConnectionError('CONNECTIONS_DIR must be absolute.', 500); return process.env.CONNECTIONS_DIR; }
  const { getPrimaryVaultPath } = require('../smjBrainService');
  return path.join(path.dirname(path.resolve(getPrimaryVaultPath())), 'connections');
}
const isAccount = (id: unknown): id is string => typeof id === 'string' && /^local-\d{1,6}$/.test(id);
const file = (id: string) => path.join(connectionsDir(), `${id}.json`);
function writeJson(f: string, data: unknown) { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = `${f}.${process.pid}.${Date.now()}.tmp`; fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 }); fs.renameSync(tmp, f); }
function readJson<T>(f: string): T | null { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }

// ---------------- cifrado ----------------

function key(): Buffer {
  const own = process.env.CONNECTIONS_KEY?.trim();
  if (own && own.length >= 32) return crypto.createHash('sha256').update(own).digest();
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new ConnectionError('Connections need CONNECTIONS_KEY (or SESSION_SECRET) in Render.', 500);
  return crypto.createHmac('sha256', s).update('smj-connections-v1').digest();
}
export function seal(data: unknown): string {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), enc.toString('base64url')].join('.');
}
export function unseal<T>(s: string): T {
  const [v, iv, tag, enc] = String(s || '').split('.');
  if (v !== 'v1' || !iv || !tag || !enc) throw new ConnectionError('The saved connection is damaged. Connect again.', 409);
  try { const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url')); d.setAuthTag(Buffer.from(tag, 'base64url')); return JSON.parse(Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8')); }
  catch { throw new ConnectionError('The saved connection could not be opened. Connect again.', 409); }
}

// ---------------- conexiones ----------------

export function getConnection(accountId: string): Connection | null { return isAccount(accountId) ? readJson<Connection>(file(accountId)) : null; }
export function saveConnection(c: Connection) { if (!isAccount(c.accountId)) throw new ConnectionError('Only app accounts can connect.', 400); writeJson(file(c.accountId), c); }
export function listConnections(): Connection[] {
  let names: string[] = []; try { names = fs.readdirSync(connectionsDir()).filter(f => /^local-\d+\.json$/.test(f)); } catch { return []; }
  return names.map(f => readJson<Connection>(path.join(connectionsDir(), f))).filter((c): c is Connection => !!c?.accountId);
}
export function tokensOf(c: Connection): Tokens { return unseal<Tokens>(c.sealed); }
export function storeTokens(c: Connection, t: Tokens): Connection { c.sealed = seal(t); return c; }
export function newConnection(accountId: string, profile: { email: string; name: string }, t: Tokens): Connection {
  return { accountId, provider: 'microsoft', email: profile.email, name: profile.name, connectedAt: new Date().toISOString(), sealed: seal(t), services: { onedrive: false, outlook: false, powerbi: false }, outlook: { folderName: 'Cerebro', seen: [] }, powerbi: {}, lastSync: {} };
}
export function deleteConnection(accountId: string) { if (isAccount(accountId)) fs.rmSync(file(accountId), { force: true }); log(accountId, 'disconnect'); }

// ---------------- inicios de sesión en curso ----------------

interface Pending { accountId: string; verifier: string; redirect: string; at: number }
const pendingFile = () => path.join(connectionsDir(), '_pending.json');
export function putPending(state: string, p: Omit<Pending, 'at'>) {
  const all = readJson<Record<string, Pending>>(pendingFile()) || {}; const now = Date.now();
  for (const [k, v] of Object.entries(all)) if (now - v.at > 10 * 60_000) delete all[k];
  all[state] = { ...p, at: now }; writeJson(pendingFile(), all);
}
/** Se usa una sola vez y vence a los 10 minutos. */
export function takePending(state: string): Pending | null {
  const all = readJson<Record<string, Pending>>(pendingFile()) || {}; const p = all[state];
  if (!p) return null; delete all[state]; writeJson(pendingFile(), all);
  return Date.now() - p.at > 10 * 60_000 ? null : p;
}

// ---------------- historial (para Actividad) ----------------

export function log(accountId: string, action: string, detail = '') {
  try { fs.mkdirSync(connectionsDir(), { recursive: true }); fs.appendFileSync(path.join(connectionsDir(), 'log.jsonl'), JSON.stringify({ at: new Date().toISOString(), accountId, action, detail: detail.slice(0, 300) }) + '\n'); } catch {}
}
export function readConnLog(limit = 200): { at: string; accountId: string; action: string; detail: string }[] {
  try { return fs.readFileSync(path.join(connectionsDir(), 'log.jsonl'), 'utf8').trim().split('\n').slice(-limit).map(l => JSON.parse(l)).reverse(); } catch { return []; }
}
