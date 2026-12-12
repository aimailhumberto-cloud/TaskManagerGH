/**
 * OAuth del conector MCP (src/lib/oauth.ts): registro dinámico, autorización con PKCE, canje del código por una llave de agente propia.
 * Carpeta temporal; sin red. Uso: npx tsx scripts/test-oauth.ts
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

let ok = 0, bad = 0;
const t = (n: string, c: boolean, extra: unknown = '') => { c ? ok++ : (bad++, console.log('✗', n, extra)); };
const throwsCode = (fn: () => unknown, code: string) => { try { fn(); return false; } catch (e: any) { return e?.code === code; } };

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oauth-'));
  process.env.AGENT_KEYS_FILE = path.join(root, 'accounts', 'agent-keys.json');
  process.env.LOCAL_ACCOUNTS_FILE = path.join(root, 'accounts', 'local-accounts.json');
  process.env.SESSION_SECRET = 's'.repeat(40);
  delete process.env.PUBLIC_BASE_URL;
  const O = await import('../src/lib/oauth');
  const K = await import('../src/lib/agentKeys');
  const A = await import('../src/lib/localAccounts');
  const owner = A.createAccount({ email: 'hb@ejemplo.com', name: 'HB', role: 'Owner', password: 'clave-larga-123', createdBy: 'setup' });
  const lector = A.createAccount({ email: 'lee@ejemplo.com', name: 'Lee', role: 'Solo lectura', password: 'clave-larga-123', createdBy: owner.id });
  const ORIGIN = 'https://cerebro.ejemplo.com';
  const CB = 'https://claude.ai/api/mcp/auth_callback';
  const verifier = crypto.randomBytes(40).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

  // ===== A. Descubrimiento =====
  const pr = O.protectedResourceMetadata(ORIGIN), as = O.authorizationServerMetadata(ORIGIN);
  t('A1 el recurso es la dirección del MCP y apunta a este servidor', pr.resource === `${ORIGIN}/api/agent/cerebro/mcp` && pr.authorization_servers[0] === ORIGIN);
  t('A2 el servidor anuncia registro, PKCE S256 y solo authorization_code', !!as.registration_endpoint && as.code_challenge_methods_supported.join() === 'S256' && as.grant_types_supported.join() === 'authorization_code');
  t('A3 el origen público respeta el proxy', O.publicOrigin({ url: 'http://localhost:10000/x', headers: { get: (n: string) => ({ 'x-forwarded-proto': 'https', 'x-forwarded-host': 'taskmanagergh.onrender.com' } as any)[n] ?? null } }) === 'https://taskmanagergh.onrender.com');

  // ===== B. Registro =====
  t('B1 sin redirect_uris no registra', throwsCode(() => O.registerClient({}), 'invalid_redirect_uri'));
  t('B2 http a otra máquina no registra', throwsCode(() => O.registerClient({ redirect_uris: ['http://malo.com/cb'] }), 'invalid_redirect_uri'));
  t('B3 http://localhost sí', !!O.registerClient({ redirect_uris: ['http://localhost:6274/cb'], token_endpoint_auth_method: 'none' }).client.client_id);
  t('B4 método de autenticación raro no registra', throwsCode(() => O.registerClient({ redirect_uris: [CB], token_endpoint_auth_method: 'private_key_jwt' }), 'invalid_client_metadata'));
  const pub = O.registerClient({ redirect_uris: [CB], client_name: 'Claude', token_endpoint_auth_method: 'none' });
  const conf = O.registerClient({ redirect_uris: [CB], client_name: 'Otro cliente', token_endpoint_auth_method: 'client_secret_post' });
  t('B5 cliente público sin secreto, confidencial con secreto', !pub.secret && !!conf.secret && conf.client.secret_hash !== conf.secret);
  t('B6 el archivo guarda solo hashes de secretos', !fs.readFileSync(O.oauthFile(), 'utf8').includes(conf.secret!));

  // ===== C. Autorización =====
  const q = (extra: Record<string, string> = {}) => ({ response_type: 'code', client_id: pub.client.client_id, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1', resource: `${ORIGIN}/api/agent/cerebro/mcp`, ...extra });
  const c1 = O.checkAuthorize(q({ client_id: 'mcp_nope' }), ORIGIN); t('C1 cliente desconocido: error en pantalla, sin redirigir', !c1.ok && c1.fatal);
  const c2 = O.checkAuthorize(q({ redirect_uri: 'https://malo.com/cb' }), ORIGIN); t('C2 regreso no registrado: error en pantalla, sin redirigir', !c2.ok && c2.fatal);
  const c3 = O.checkAuthorize(q({ code_challenge: '' }), ORIGIN); t('C3 sin PKCE: vuelve al cliente con invalid_request', !c3.ok && !c3.fatal && /error=invalid_request/.test((c3 as any).redirect) && /state=st-1/.test((c3 as any).redirect));
  const c4 = O.checkAuthorize(q({ code_challenge_method: 'plain' }), ORIGIN); t('C4 PKCE plain no se acepta', !c4.ok && !c4.fatal);
  const c5 = O.checkAuthorize(q({ resource: 'https://otro.com/mcp' }), ORIGIN); t('C5 recurso de otro servidor: invalid_target', !c5.ok && /invalid_target/.test((c5 as any).redirect));
  const c6 = O.checkAuthorize(q({ scope: 'admin' }), ORIGIN); t('C6 alcance desconocido: invalid_scope', !c6.ok && /invalid_scope/.test((c6 as any).redirect));
  const good = O.checkAuthorize(q(), ORIGIN); t('C7 petición correcta pasa', good.ok);
  if (!good.ok) throw new Error('sin petición válida');
  const deny = new URL(O.denyRedirect(good.p, ORIGIN)); t('C8 rechazar vuelve con access_denied y el state', deny.searchParams.get('error') === 'access_denied' && deny.searchParams.get('state') === 'st-1');

  // ===== D. Sello del formulario =====
  const vals = ['code', pub.client.client_id, CB, 'st-1', challenge, 'S256', '', ''];
  const seal = O.approvalSeal(owner.id, vals);
  t('D1 el sello vale para la misma persona y los mismos datos', O.sealOk(owner.id, vals, seal));
  t('D2 no vale para otra persona', !O.sealOk(lector.id, vals, seal));
  t('D3 no vale si cambian el regreso', !O.sealOk(owner.id, vals.map((v, i) => (i === 2 ? 'https://malo.com/cb' : v)), seal));

  // ===== E. Canje =====
  const codeOf = (u: string) => new URL(u).searchParams.get('code')!;
  const back = new URL(O.issueCode(good.p, owner.id, ORIGIN));
  t('E1 el regreso trae code, state e iss', !!back.searchParams.get('code') && back.searchParams.get('state') === 'st-1' && back.searchParams.get('iss') === ORIGIN);
  const code = back.searchParams.get('code')!;
  t('E2 el código no se guarda en claro', !fs.readFileSync(O.oauthFile(), 'utf8').includes(code));
  t('E3 grant_type distinto se rechaza', throwsCode(() => O.exchangeCode({ grant_type: 'refresh_token', client_id: pub.client.client_id, code, code_verifier: verifier }), 'unsupported_grant_type'));
  t('E4 verificador PKCE equivocado se rechaza (y el código sigue sirviendo)', throwsCode(() => O.exchangeCode({ grant_type: 'authorization_code', client_id: pub.client.client_id, code, redirect_uri: CB, code_verifier: crypto.randomBytes(40).toString('base64url') }), 'invalid_grant'));
  t('E5 otro cliente no puede canjear el código', throwsCode(() => O.exchangeCode({ grant_type: 'authorization_code', client_id: conf.client.client_id, client_secret: conf.secret, code, redirect_uri: CB, code_verifier: verifier }), 'invalid_grant'));
  t('E6 redirect_uri distinto se rechaza', throwsCode(() => O.exchangeCode({ grant_type: 'authorization_code', client_id: pub.client.client_id, code, redirect_uri: 'https://claude.ai/otra', code_verifier: verifier }), 'invalid_grant'));
  const tok = O.exchangeCode({ grant_type: 'authorization_code', client_id: pub.client.client_id, code, redirect_uri: CB, code_verifier: verifier });
  t('E7 el token es una llave de agente nueva y válida', tok.access_token.startsWith('tmk_') && tok.token_type === 'Bearer' && !!K.verifyKey(tok.access_token));
  const rec = K.listKeys(owner.id).find(k => k.hint === tok.keyHint)!;
  t('E8 la llave es de la persona que aprobó, alcance «cerebro», con nombre de conector', !!rec && rec.scope === 'cerebro' && rec.name === 'Conector OAuth · Claude');
  t('E9 reusar el código falla y revoca la llave que salió de él', throwsCode(() => O.exchangeCode({ grant_type: 'authorization_code', client_id: pub.client.client_id, code, redirect_uri: CB, code_verifier: verifier }), 'invalid_grant') && !K.verifyKey(tok.access_token));

  // Reconectar el mismo cliente reemplaza la llave anterior.
  const tokA = O.exchangeCode({ grant_type: 'authorization_code', client_id: pub.client.client_id, code: codeOf(O.issueCode(good.p, owner.id, ORIGIN)), redirect_uri: CB, code_verifier: verifier });
  const tokB = O.exchangeCode({ grant_type: 'authorization_code', client_id: pub.client.client_id, code: codeOf(O.issueCode(good.p, owner.id, ORIGIN)), redirect_uri: CB, code_verifier: verifier });
  t('E10 reconectar el mismo conector revoca la llave anterior', !K.verifyKey(tokA.access_token) && !!K.verifyKey(tokB.access_token) && K.listKeys(owner.id).filter(k => !k.revokedAt && k.name === 'Conector OAuth · Claude').length === 1);
  t('E11 revocar la llave en Mi agente corta el acceso', (() => { const id = K.listKeys(owner.id).find(k => k.hint === tokB.keyHint)!.id; K.revokeKey(owner.id, id); return !K.verifyKey(tokB.access_token); })());

  // Cliente confidencial: secreto obligatorio.
  const gConf = O.checkAuthorize(q({ client_id: conf.client.client_id }), ORIGIN); if (!gConf.ok) throw new Error('conf');
  const codeC = codeOf(O.issueCode(gConf.p, owner.id, ORIGIN));
  t('E12 cliente confidencial sin secreto: invalid_client', throwsCode(() => O.exchangeCode({ grant_type: 'authorization_code', client_id: conf.client.client_id, code: codeC, redirect_uri: CB, code_verifier: verifier }), 'invalid_client'));
  t('E13 con secreto equivocado: invalid_client', throwsCode(() => O.exchangeCode({ grant_type: 'authorization_code', client_id: conf.client.client_id, client_secret: 'x', code: codeC, redirect_uri: CB, code_verifier: verifier }), 'invalid_client'));
  t('E14 con su secreto: canjea', O.exchangeCode({ grant_type: 'authorization_code', client_id: conf.client.client_id, client_secret: conf.secret, code: codeC, redirect_uri: CB, code_verifier: verifier }).access_token.startsWith('tmk_'));

  // Código vencido.
  const codeV = codeOf(O.issueCode(good.p, owner.id, ORIGIN));
  const st = JSON.parse(fs.readFileSync(O.oauthFile(), 'utf8')); st.codes[st.codes.length - 1].exp = Date.now() - 1000; fs.writeFileSync(O.oauthFile(), JSON.stringify(st));
  t('E15 un código vencido no se canjea', throwsCode(() => O.exchangeCode({ grant_type: 'authorization_code', client_id: pub.client.client_id, code: codeV, redirect_uri: CB, code_verifier: verifier }), 'invalid_grant'));

  // Perfil de solo lectura: llave de lectura.
  const tokL = O.exchangeCode({ grant_type: 'authorization_code', client_id: pub.client.client_id, code: codeOf(O.issueCode(good.p, lector.id, ORIGIN)), redirect_uri: CB, code_verifier: verifier });
  t('E16 un perfil de solo lectura recibe una llave de solo lectura', K.verifyKey(tokL.access_token)?.scope === 'leer');

  // Tope de llaves: avisa antes y falla con un mensaje claro.
  for (let i = 0; i < 5; i++) { try { K.createKey(lector.id, `extra ${i}`, 'leer'); } catch {} }
  const otro = O.registerClient({ redirect_uris: [CB], client_name: 'Tercero', token_endpoint_auth_method: 'none' });
  const gO = O.checkAuthorize(q({ client_id: otro.client.client_id }), ORIGIN); if (!gO.ok) throw new Error('otro');
  t('E17 con 5 llaves activas la pantalla lo avisa', !O.roomForKey(lector.id, otro.client) && O.roomForKey(lector.id, pub.client));
  t('E18 y el canje falla con invalid_grant, sin crear llave', throwsCode(() => O.exchangeCode({ grant_type: 'authorization_code', client_id: otro.client.client_id, code: codeOf(O.issueCode(gO.p, lector.id, ORIGIN)), redirect_uri: CB, code_verifier: verifier }), 'invalid_grant'));

  // Cuenta desactivada.
  const accs = JSON.parse(fs.readFileSync(process.env.LOCAL_ACCOUNTS_FILE!, 'utf8')); const list = Array.isArray(accs) ? accs : accs.accounts;
  list.find((a: any) => a.id === owner.id).isActive = false; fs.writeFileSync(process.env.LOCAL_ACCOUNTS_FILE!, JSON.stringify(accs));
  t('E19 si la cuenta se desactivó, el código ya no sirve', throwsCode(() => O.exchangeCode({ grant_type: 'authorization_code', client_id: pub.client.client_id, code: codeOf(O.issueCode(good.p, owner.id, ORIGIN)), redirect_uri: CB, code_verifier: verifier }), 'invalid_grant'));

  fs.rmSync(root, { recursive: true, force: true });
  console.log(`oauth: ${ok} ok, ${bad} fallas`); if (bad) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });
