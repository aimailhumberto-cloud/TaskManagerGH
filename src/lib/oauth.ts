/**
 * OAuth 2.1 para el conector MCP del Cerebro (lo que piden los conectores personalizados de Claude con «Registrar automáticamente»).
 *  - Descubrimiento: /.well-known/oauth-protected-resource (RFC 9728) y /.well-known/oauth-authorization-server (RFC 8414).
 *  - Registro dinámico de clientes (RFC 7591): POST /api/oauth/register.
 *  - Autorización con PKCE S256 obligatorio: /api/oauth/authorize (una persona con sesión aprueba en pantalla).
 *  - Token: POST /api/oauth/token. El token que se entrega ES una llave de agente nueva (tmk_…), creada para esa conexión,
 *    con el alcance de agente de siempre y revocable en «Mi agente». Así la puerta, los permisos y el registro son los mismos de cualquier llave.
 * Se guarda solo el hash de los códigos y de los secretos de cliente. El archivo vive junto a las llaves de agente.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { keysFile, createKey, listKeys, revokeKey, MAX_KEYS_PER_ACCOUNT } from './agentKeys';
import { getAccount } from './localAccounts';

export const MCP_PATH = '/api/agent/cerebro/mcp';
export const OAUTH_SCOPE = 'cerebro';
export const KEY_NAME_PREFIX = 'Conector OAuth';
const CODE_TTL_MS = 5 * 60_000;
const MAX_CLIENTS = 200;
const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'] as const;
type AuthMethod = (typeof AUTH_METHODS)[number];

export interface OAuthClient { client_id: string; client_name: string; redirect_uris: string[]; auth_method: AuthMethod; secret_hash?: string; created_at: string; last_used_at?: string }
interface OAuthCode { hash: string; client_id: string; redirect_uri: string; challenge: string; accountId: string; resource?: string; exp: number; used?: boolean; keyId?: string }
interface Store { version: 1; clients: OAuthClient[]; codes: OAuthCode[] }

export class OAuthError extends Error { constructor(public code: string, message: string, public status = 400) { super(message); } }

const sha = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
const eqHash = (a: string, b: string) => { const x = Buffer.from(a, 'hex'), y = Buffer.from(b, 'hex'); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };
export const oauthFile = () => path.join(path.dirname(keysFile()), 'oauth.json');
function load(): Store { try { const d = JSON.parse(fs.readFileSync(oauthFile(), 'utf8')); return { version: 1, clients: Array.isArray(d.clients) ? d.clients : [], codes: Array.isArray(d.codes) ? d.codes : [] }; } catch { return { version: 1, clients: [], codes: [] }; } }
function save(s: Store) {
  const now = Date.now(); s.codes = s.codes.filter(c => c.exp > now - CODE_TTL_MS); // un código usado se recuerda un rato más para detectar reintentos
  const f = oauthFile(); fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 }); fs.renameSync(tmp, f);
}

/** El origen público (Render va detrás de un proxy). */
export function publicOrigin(req: { url: string; headers: { get(n: string): string | null } }): string {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
  const u = new URL(req.url); const h = (k: string) => req.headers.get(k)?.split(',')[0].trim() || '';
  return `${h('x-forwarded-proto') || u.protocol.replace(':', '')}://${h('x-forwarded-host') || h('host') || u.host}`;
}
/** Descubrimiento, registro y token se pueden llamar desde otro origen (inspectores MCP en el navegador). La aprobación, no. */
export const CORS_HEADERS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'authorization, content-type, mcp-protocol-version' };
export const resourceUrl =(origin: string) => `${origin}${MCP_PATH}`;
export const resourceMetadataUrl = (origin: string) => `${origin}/.well-known/oauth-protected-resource${MCP_PATH}`;

export const protectedResourceMetadata = (origin: string) => ({
  resource: resourceUrl(origin), authorization_servers: [origin], scopes_supported: [OAUTH_SCOPE], bearer_methods_supported: ['header'],
  resource_name: 'Segundo Cerebro SMJ',
});
export const authorizationServerMetadata = (origin: string) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/api/oauth/authorize`,
  token_endpoint: `${origin}/api/oauth/token`,
  registration_endpoint: `${origin}/api/oauth/register`,
  response_types_supported: ['code'], grant_types_supported: ['authorization_code'],
  code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: [...AUTH_METHODS],
  scopes_supported: [OAUTH_SCOPE],
});

/** Solo https, o http en la propia máquina (clientes de escritorio y pruebas). Sin fragmento. */
export function validRedirect(u: unknown): boolean {
  if (typeof u !== 'string' || u.length > 500) return false;
  try { const x = new URL(u); if (x.hash) return false; return x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname)); } catch { return false; }
}

export function registerClient(b: any): { client: OAuthClient; secret?: string } {
  const uris = Array.isArray(b?.redirect_uris) ? b.redirect_uris : [];
  if (!uris.length || uris.length > 10 || !uris.every(validRedirect)) throw new OAuthError('invalid_redirect_uri', 'redirect_uris: de 1 a 10 direcciones https (o http://localhost).');
  const method = (b?.token_endpoint_auth_method ?? 'client_secret_basic') as AuthMethod;
  if (!AUTH_METHODS.includes(method)) throw new OAuthError('invalid_client_metadata', `token_endpoint_auth_method debe ser ${AUTH_METHODS.join(', ')}.`);
  if (Array.isArray(b?.grant_types) && !b.grant_types.includes('authorization_code')) throw new OAuthError('invalid_client_metadata', 'Solo se admite authorization_code.');
  if (Array.isArray(b?.response_types) && !b.response_types.includes('code')) throw new OAuthError('invalid_client_metadata', 'Solo se admite response_type code.');
  const name = String(b?.client_name || 'Cliente sin nombre').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80) || 'Cliente sin nombre';
  const secret = method === 'none' ? undefined : crypto.randomBytes(32).toString('base64url');
  const client: OAuthClient = { client_id: `mcp_${crypto.randomBytes(12).toString('hex')}`, client_name: name, redirect_uris: [...new Set<string>(uris)], auth_method: method, ...(secret ? { secret_hash: sha(secret) } : {}), created_at: new Date().toISOString() };
  const s = load();
  // El registro es abierto (así lo pide el estándar): tope de clientes, se van primero los que nunca se usaron.
  while (s.clients.length >= MAX_CLIENTS) { const i = s.clients.findIndex(c => !c.last_used_at); s.clients.splice(i >= 0 ? i : 0, 1); }
  s.clients.push(client); save(s);
  return { client, secret };
}

export const getClient = (id: unknown): OAuthClient | undefined => typeof id === 'string' ? load().clients.find(c => c.client_id === id) : undefined;

export interface AuthorizeParams { client: OAuthClient; redirect_uri: string; state?: string; code_challenge: string; resource?: string; scope: string }
/**
 * Valida la petición de autorización. Si el cliente o la dirección de regreso no sirven, NO se redirige (error en pantalla: «fatal»).
 * El resto de errores vuelve al cliente por su dirección de regreso.
 */
export function checkAuthorize(q: Record<string, string | undefined>, origin: string): { ok: true; p: AuthorizeParams } | { ok: false; fatal: true; message: string } | { ok: false; fatal: false; redirect: string } {
  const client = getClient(q.client_id);
  if (!client) return { ok: false, fatal: true, message: 'Este conector no está registrado (client_id desconocido). Vuelve a conectarlo desde el cliente.' };
  const ru = q.redirect_uri || (client.redirect_uris.length === 1 ? client.redirect_uris[0] : '');
  if (!ru || !client.redirect_uris.includes(ru)) return { ok: false, fatal: true, message: 'La dirección de regreso no coincide con la registrada por este conector.' };
  const back = (error: string, description: string) => { const u = new URL(ru); u.searchParams.set('error', error); u.searchParams.set('error_description', description); if (q.state) u.searchParams.set('state', q.state); u.searchParams.set('iss', origin); return { ok: false as const, fatal: false as const, redirect: u.toString() }; };
  if (q.response_type !== 'code') return back('unsupported_response_type', 'Solo response_type=code.');
  if (!q.code_challenge || !/^[A-Za-z0-9_-]{43,128}$/.test(q.code_challenge)) return back('invalid_request', 'Falta code_challenge (PKCE).');
  if ((q.code_challenge_method || 'plain') !== 'S256') return back('invalid_request', 'code_challenge_method debe ser S256.');
  if (q.resource && q.resource.replace(/\/+$/, '') !== resourceUrl(origin) && q.resource.replace(/\/+$/, '') !== origin) return back('invalid_target', 'Este servidor solo emite acceso para el conector del Cerebro.');
  if (q.scope && !q.scope.split(/\s+/).filter(Boolean).every(s => s === OAUTH_SCOPE)) return back('invalid_scope', `El único alcance es «${OAUTH_SCOPE}».`);
  return { ok: true, p: { client, redirect_uri: ru, state: q.state, code_challenge: q.code_challenge, resource: q.resource, scope: OAUTH_SCOPE } };
}

/** La persona aprobó: código de un solo uso, válido 5 minutos, atado al cliente, la dirección de regreso, el reto PKCE y la cuenta. */
export function issueCode(p: AuthorizeParams, accountId: string, origin: string): string {
  const code = crypto.randomBytes(32).toString('base64url');
  const s = load(); s.codes.push({ hash: sha(code), client_id: p.client.client_id, redirect_uri: p.redirect_uri, challenge: p.code_challenge, accountId, resource: p.resource, exp: Date.now() + CODE_TTL_MS }); save(s);
  const u = new URL(p.redirect_uri); u.searchParams.set('code', code); if (p.state) u.searchParams.set('state', p.state); u.searchParams.set('iss', origin);
  return u.toString();
}
export function denyRedirect(p: AuthorizeParams, origin: string): string {
  const u = new URL(p.redirect_uri); u.searchParams.set('error', 'access_denied'); u.searchParams.set('error_description', 'La persona no aprobó la conexión.'); if (p.state) u.searchParams.set('state', p.state); u.searchParams.set('iss', origin);
  return u.toString();
}

/** Nombre de la llave de una conexión: reconectar el mismo cliente reemplaza la llave anterior en vez de acumular. */
export const keyNameFor = (client: OAuthClient) => `${KEY_NAME_PREFIX} · ${client.client_name}`.slice(0, 60);

/** ¿Cabe una llave más? (la que reemplaza a la de este mismo cliente no suma). Para avisar en la pantalla antes de aprobar. */
export function roomForKey(accountId: string, client: OAuthClient): boolean {
  const active = listKeys(accountId).filter(k => !k.revokedAt);
  return active.some(k => k.name === keyNameFor(client)) || active.length < MAX_KEYS_PER_ACCOUNT;
}

/** Intercambio del código. Devuelve la llave nueva (el token de acceso). */
export function exchangeCode(i: { client_id?: string; client_secret?: string; code?: string; redirect_uri?: string; code_verifier?: string; grant_type?: string }): { access_token: string; token_type: 'Bearer'; scope: string; keyHint: string } {
  if (i.grant_type !== 'authorization_code') throw new OAuthError('unsupported_grant_type', 'Solo grant_type=authorization_code.');
  const s = load();
  const client = s.clients.find(c => c.client_id === i.client_id);
  if (!client) throw new OAuthError('invalid_client', 'Cliente desconocido.', 401);
  if (client.auth_method !== 'none' && !(i.client_secret && client.secret_hash && eqHash(sha(i.client_secret), client.secret_hash))) throw new OAuthError('invalid_client', 'Secreto de cliente inválido.', 401);
  const code = i.code ? s.codes.find(c => eqHash(sha(i.code!), c.hash)) : undefined;
  if (!code || code.client_id !== client.client_id) throw new OAuthError('invalid_grant', 'Código inválido.');
  if (code.used) {
    // Un código usado dos veces: alguien lo copió. Se revoca la llave que salió de él.
    if (code.keyId) { try { revokeKey(code.accountId, code.keyId); } catch {} }
    throw new OAuthError('invalid_grant', 'Código ya usado; la conexión que salió de él quedó revocada.');
  }
  if (code.exp < Date.now()) throw new OAuthError('invalid_grant', 'Código vencido. Vuelve a conectar.');
  if ((i.redirect_uri || code.redirect_uri) !== code.redirect_uri) throw new OAuthError('invalid_grant', 'redirect_uri no coincide.');
  const v = i.code_verifier || '';
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(v) || crypto.createHash('sha256').update(v).digest('base64url') !== code.challenge) throw new OAuthError('invalid_grant', 'PKCE: code_verifier no coincide.');
  code.used = true; save(s); // se marca ANTES de crear la llave: un segundo intento ya no pasa
  const acc = getAccount(code.accountId);
  if (!acc?.isActive) throw new OAuthError('invalid_grant', 'La cuenta ya no está activa.');
  const name = keyNameFor(client);
  for (const k of listKeys(acc.id)) if (!k.revokedAt && k.name === name) { try { revokeKey(acc.id, k.id); } catch {} }
  const scope = acc.role === 'Solo lectura' ? 'leer' : 'cerebro';
  let out: ReturnType<typeof createKey>;
  try { out = createKey(acc.id, name, scope); } catch (e: any) { throw new OAuthError('invalid_grant', e?.message || 'No se pudo crear la llave de la conexión.'); }
  const s2 = load(); const c2 = s2.codes.find(c => c.hash === code.hash); if (c2) c2.keyId = out.record.id; const cl = s2.clients.find(c => c.client_id === client.client_id); if (cl) cl.last_used_at = new Date().toISOString(); save(s2);
  return { access_token: out.key, token_type: 'Bearer', scope: OAUTH_SCOPE, keyHint: out.record.hint };
}

/** Sello contra CSRF del formulario de aprobación: ata los parámetros a la sesión de quien aprueba. */
export function approvalSeal(accountId: string, fields: string[]): string {
  const secret = process.env.SESSION_SECRET || '';
  return crypto.createHmac('sha256', secret).update(['oauth-aprobar', accountId, ...fields].join('\n')).digest('base64url');
}
export function sealOk(accountId: string, fields: string[], given: string): boolean {
  const a = Buffer.from(approvalSeal(accountId, fields)), b = Buffer.from(String(given || ''));
  return !!process.env.SESSION_SECRET && a.length === b.length && crypto.timingSafeEqual(a, b);
}
