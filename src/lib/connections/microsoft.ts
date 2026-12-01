/**
 * Microsoft 365 para cada persona: un solo inicio de sesión (OAuth 2.0 con PKCE, permisos delegados) da OneDrive,
 * Outlook y Power BI. Queda apagado hasta que TI de SMJ registre la app y ponga en Render:
 *   MS_CLIENT_ID, MS_CLIENT_SECRET y MS_TENANT_ID (opcional MS_REDIRECT_URI).
 * MS_LOGIN_BASE, MS_GRAPH_BASE y MS_PBI_BASE solo existen para probar con un Microsoft simulado.
 */
import * as crypto from 'crypto';
import { Connection, ConnectionError, Tokens, saveConnection, storeTokens, tokensOf } from './store';

export const GRAPH_SCOPES = ['offline_access', 'openid', 'profile', 'User.Read', 'Files.ReadWrite.AppFolder', 'Mail.Read'];
export const PBI_SCOPES = ['https://analysis.windows.net/powerbi/api/Dataset.Read.All', 'https://analysis.windows.net/powerbi/api/Workspace.Read.All'];

export function msConfig() {
  return {
    clientId: process.env.MS_CLIENT_ID?.trim() || '', secret: process.env.MS_CLIENT_SECRET?.trim() || '', tenant: process.env.MS_TENANT_ID?.trim() || 'organizations',
    redirect: process.env.MS_REDIRECT_URI?.trim() || '',
    login: (process.env.MS_LOGIN_BASE || 'https://login.microsoftonline.com').replace(/\/$/, ''),
    graph: (process.env.MS_GRAPH_BASE || 'https://graph.microsoft.com').replace(/\/$/, ''),
    pbi: (process.env.MS_PBI_BASE || 'https://api.powerbi.com').replace(/\/$/, ''),
  };
}
/** ¿Ya registró TI la app? Sin esto, la pantalla Connections muestra «esperando a TI». */
export const msReady = () => { const c = msConfig(); return !!(c.clientId && c.secret); };

const b64url = (b: Buffer) => b.toString('base64url');
export const newState = () => b64url(crypto.randomBytes(24));
export const newVerifier = () => b64url(crypto.randomBytes(48));
export const challengeOf = (verifier: string) => b64url(crypto.createHash('sha256').update(verifier).digest());

export function authUrl(state: string, verifier: string, redirect: string): string {
  const c = msConfig();
  const q = new URLSearchParams({
    client_id: c.clientId, response_type: 'code', redirect_uri: redirect, response_mode: 'query',
    scope: [...GRAPH_SCOPES, ...PBI_SCOPES].join(' '), state, code_challenge: challengeOf(verifier), code_challenge_method: 'S256', prompt: 'select_account',
  });
  return `${c.login}/${encodeURIComponent(c.tenant)}/oauth2/v2.0/authorize?${q}`;
}

async function tokenCall(form: Record<string, string>): Promise<{ access_token: string; refresh_token?: string; expires_in?: number }> {
  const c = msConfig();
  const r = await fetch(`${c.login}/${encodeURIComponent(c.tenant)}/oauth2/v2.0/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.clientId, client_secret: c.secret, ...form }), signal: AbortSignal.timeout(20_000) });
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new ConnectionError(d.error === 'invalid_grant' ? 'Microsoft asked to sign in again. Connect again.' : `Microsoft said no (${String(d.error_description || d.error || r.status).slice(0, 160)}).`, r.status === 400 ? 409 : 502);
  return d;
}
/** Cambia el código de vuelta por los permisos (con el verificador PKCE). */
export async function exchangeCode(code: string, verifier: string, redirect: string): Promise<Tokens> {
  const d = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier, scope: GRAPH_SCOPES.join(' ') });
  if (!d.refresh_token) throw new ConnectionError('Microsoft did not allow staying connected (offline access).', 502);
  return { refresh: d.refresh_token, graph: { access: d.access_token, exp: Date.now() + (Number(d.expires_in) || 3600) * 1000 } };
}

/** Un permiso vigente para Graph (OneDrive, Outlook) o Power BI. Si venció, se renueva y se guarda la nueva llave. */
export async function accessFor(c: Connection, kind: 'graph' | 'pbi'): Promise<string> {
  const t = tokensOf(c); const cur = t[kind];
  if (cur && cur.exp - Date.now() > 60_000) return cur.access;
  const d = await tokenCall({ grant_type: 'refresh_token', refresh_token: t.refresh, scope: (kind === 'graph' ? GRAPH_SCOPES : [...PBI_SCOPES, 'offline_access']).join(' ') });
  const next: Tokens = { ...t, refresh: d.refresh_token || t.refresh, [kind]: { access: d.access_token, exp: Date.now() + (Number(d.expires_in) || 3600) * 1000 } };
  saveConnection(storeTokens(c, next));
  return d.access_token;
}

async function call(c: Connection, kind: 'graph' | 'pbi', p: string, init: RequestInit = {}): Promise<any> {
  const base = kind === 'graph' ? msConfig().graph : msConfig().pbi;
  const token = await accessFor(c, kind);
  const r = await fetch(`${base}${p}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) }, signal: AbortSignal.timeout(45_000) });
  const d: any = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) throw new ConnectionError(kind === 'pbi' ? 'Power BI did not allow it. Check that your user can see that dataset.' : 'Microsoft did not allow it. Connect again.', 403);
  if (!r.ok) throw new ConnectionError(`${kind === 'pbi' ? 'Power BI' : 'Microsoft'} answered ${r.status}: ${String(d?.error?.message || d?.error?.code || '').slice(0, 160)}`, 502);
  return d;
}
export const graphGet = (c: Connection, p: string, headers: Record<string, string> = {}) => call(c, 'graph', p, { headers });
export const pbiGet = (c: Connection, p: string) => call(c, 'pbi', p);
export const pbiPost = (c: Connection, p: string, body: unknown) => call(c, 'pbi', p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Quién es la persona conectada. */
export async function profileFrom(c: Connection): Promise<{ email: string; name: string }> {
  const me = await graphGet(c, '/v1.0/me?$select=displayName,mail,userPrincipalName');
  return { email: String(me.mail || me.userPrincipalName || ''), name: String(me.displayName || '') };
}

/** Sube un archivo a la carpeta propia de la app en OneDrive (Apps › …). Solo esa carpeta: no ve lo demás. Hasta 4 MB. */
export async function saveToOneDrive(c: Connection, relPath: string, buf: Buffer, mime = 'application/octet-stream'): Promise<{ id: string; webUrl: string; name: string }> {
  if (buf.length > 4 * 1024 * 1024) throw new ConnectionError('Files over 4 MB are not uploaded to OneDrive yet.', 413);
  const safe = relPath.split('/').map(s => s.replace(/[^\w .\-()]+/g, '-').replace(/^\.+/, '').slice(0, 80)).filter(Boolean).join('/');
  if (!safe) throw new ConnectionError('File name is not valid.');
  const d = await call(c, 'graph', `/v1.0/me/drive/special/approot:/${safe.split('/').map(encodeURIComponent).join('/')}:/content`, { method: 'PUT', headers: { 'Content-Type': mime }, body: new Uint8Array(buf) });
  return { id: String(d.id || ''), webUrl: String(d.webUrl || ''), name: String(d.name || safe) };
}
