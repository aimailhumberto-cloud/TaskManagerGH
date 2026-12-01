/**
 * Conexiones de Microsoft 365 por persona, contra un Microsoft SIMULADO (servidor local): inicio de sesión con PKCE,
 * permisos cifrados y renovados, Outlook (solo la carpeta «Cerebro»), Power BI (receta → valores por aceptar),
 * OneDrive (carpeta de la app) y el horario diario. Carpeta temporal; no toca el vault ni Microsoft real.
 * Uso: npx tsx scripts/test-connections.ts
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';

let ok = 0, bad = 0;
const t = (n: string, c: boolean, extra = '') => { c ? ok++ : (bad++, console.log('✗', n, extra)); };

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'connections-'));
  // Microsoft simulado
  let challenge = '', folderExists = true, lastAuth = '';
  const seen: string[] = [];
  const srv = http.createServer((req, res) => {
    let raw = ''; req.on('data', c => (raw += c)); req.on('end', () => {
      const u = new URL(req.url || '/', 'http://x'); seen.push(`${req.method} ${u.pathname}`); lastAuth = String(req.headers.authorization || '');
      const json = (code: number, d: unknown) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(d)); };
      if (u.pathname.endsWith('/oauth2/v2.0/token')) {
        const f = new URLSearchParams(raw);
        if (f.get('client_secret') !== 'secret-test') return json(401, { error: 'invalid_client' });
        if (f.get('grant_type') === 'authorization_code') {
          const ch = crypto.createHash('sha256').update(String(f.get('code_verifier'))).digest('base64url');
          if (f.get('code') !== 'good-code' || ch !== challenge) return json(400, { error: 'invalid_grant' });
          return json(200, { access_token: 'g1', refresh_token: 'r1', expires_in: 3600 });
        }
        if (f.get('grant_type') === 'refresh_token') {
          if (!['r1', 'r2'].includes(String(f.get('refresh_token')))) return json(400, { error: 'invalid_grant' });
          const pbi = String(f.get('scope')).includes('analysis.windows.net');
          return json(200, { access_token: pbi ? 'pbi-access' : 'g2', refresh_token: 'r2', expires_in: 3600 });
        }
        return json(400, { error: 'unsupported_grant_type' });
      }
      const graphOk = /^Bearer g[12]$/.test(lastAuth), pbiOk = lastAuth === 'Bearer pbi-access';
      if (u.pathname === '/v1.0/me') return graphOk ? json(200, { displayName: 'HB Test', mail: 'hb@smjaleel.com' }) : json(401, {});
      if (u.pathname === '/v1.0/me/mailFolders') return json(200, { value: [] });
      if (u.pathname === '/v1.0/me/mailFolders/inbox/childFolders') return json(200, { value: folderExists && /Cerebro/.test(u.searchParams.get('$filter') || '') ? [{ id: 'f1', displayName: 'Cerebro' }] : [] });
      if (u.pathname === '/v1.0/me/mailFolders/f1/messages') {
        if (!/outlook\.body-content-type="text"/.test(String(req.headers.prefer))) return json(400, { error: { message: 'want text' } });
        return json(200, { value: [
          { id: 'm2', subject: 'Nov figures', from: { emailAddress: { name: 'Jenna Hector', address: 'jenna@morganwilliams.ca' } }, toRecipients: [{ emailAddress: { address: 'hb@smjaleel.com' } }], ccRecipients: [], receivedDateTime: '2026-11-20T15:00:00Z', conversationId: 'c1', body: { content: 'Sell-out +6% in November. DOH 48.' } },
          { id: 'm1', subject: 'Forecast Q1', from: { emailAddress: { address: 'jenna@morganwilliams.ca' } }, toRecipients: [], ccRecipients: [], receivedDateTime: '2026-11-18T15:00:00Z', conversationId: 'c0', body: { content: 'Forecast attached.' } },
        ] });
      }
      if (req.method === 'PUT' && u.pathname.startsWith('/v1.0/me/drive/special/approot:/')) return graphOk ? json(201, { id: 'file1', name: decodeURIComponent(u.pathname.split(':/')[1].replace(/:\/content$/, '')), webUrl: 'https://onedrive.example/file1' }) : json(401, {});
      if (u.pathname === '/v1.0/myorg/groups') return pbiOk ? json(200, { value: [{ id: '11111111-1111-1111-1111-111111111111', name: 'Export Sales' }] }) : json(403, {});
      if (u.pathname.endsWith('/datasets') && req.method === 'GET') return json(200, { value: [{ id: '22222222-2222-2222-2222-222222222222', name: 'Distributor KPIs' }] });
      if (u.pathname.endsWith('/executeQueries')) {
        if (!pbiOk) return json(403, {});
        const q = JSON.parse(raw).queries[0].query as string;
        if (!q.startsWith("EVALUATE SUMMARIZECOLUMNS('Customers'[Name], 'Calendar'[Month], \"k_vol\", [Volume vs Target %]")) return json(400, { error: { message: 'bad dax ' + q } });
        return json(200, { results: [{ tables: [{ rows: [
          { 'Customers[Name]': 'Morgan Williams International Inc.', 'Calendar[Month]': '2026-11-01T00:00:00', '[k_vol]': 0.965, '[k_pay]': 33 },
          { 'Customers[Name]': 'Morgan Williams International Inc.', 'Calendar[Month]': '2026-08-01T00:00:00', '[k_vol]': 0.9, '[k_pay]': 40 },
          { 'Customers[Name]': 'Ghost Traders', 'Calendar[Month]': '2026-11-01T00:00:00', '[k_vol]': 1.0, '[k_pay]': 30 },
        ] }] }] });
      }
      json(404, { error: { message: `no ${u.pathname}` } });
    });
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  Object.assign(process.env, { CONNECTIONS_DIR: path.join(root, 'conn'), SCORECARD_DIR: path.join(root, 'sc'), LOCAL_ACCOUNTS_FILE: path.join(root, 'accounts.json'), SESSION_SECRET: 'test-secret-0123456789-0123456789-abcdef', MS_LOGIN_BASE: base, MS_GRAPH_BASE: base, MS_PBI_BASE: base, MS_TENANT_ID: 'tenant-test' });
  process.chdir(root);
  const St = await import('../src/lib/connections/store');
  const Ms = await import('../src/lib/connections/microsoft');
  const Sy = await import('../src/lib/connections/sync');
  const A = await import('../src/lib/localAccounts');
  const D = await import('../src/lib/scorecardStore');

  // A. Apagado hasta que TI registre la app
  t('A1 sin los datos de TI está apagado', !Ms.msReady());
  process.env.MS_CLIENT_ID = 'client-test'; process.env.MS_CLIENT_SECRET = 'secret-test';
  t('A2 con ellos se prende', Ms.msReady());

  // B. Cifrado
  const sealed = St.seal({ refresh: 'super-secret-refresh' });
  t('B1 cifra y descifra', St.unseal<any>(sealed).refresh === 'super-secret-refresh' && !sealed.includes('super-secret'));
  let err = ''; try { St.unseal(sealed.slice(0, -4) + 'AAAA'); } catch (e: any) { err = e.message; }
  t('B2 un cambio en lo cifrado se detecta', /could not be opened|damaged/.test(err));

  // C. Inicio de sesión con PKCE
  const acc = A.createAccount({ email: 'hb@test.local', name: 'HB Test', role: 'Owner', password: 'una-clave-larga-123', createdBy: 'setup' });
  const state = Ms.newState(), verifier = Ms.newVerifier();
  const url = new URL(Ms.authUrl(state, verifier, 'https://app.example/api/connect/microsoft/callback'));
  challenge = url.searchParams.get('code_challenge') || '';
  t('C1 pide los permisos de la propuesta, con PKCE', url.pathname === '/tenant-test/oauth2/v2.0/authorize' && url.searchParams.get('code_challenge_method') === 'S256' && ['Files.ReadWrite.AppFolder', 'Mail.Read', 'offline_access', 'Dataset.Read.All'].every(s => url.searchParams.get('scope')!.includes(s)) && !url.searchParams.get('scope')!.includes('Files.ReadWrite.All') && url.searchParams.get('state') === state);
  St.putPending(state, { accountId: acc.id, verifier, redirect: 'https://app.example/api/connect/microsoft/callback' });
  const p = St.takePending(state);
  t('C2 el inicio en curso se usa una sola vez', p?.accountId === acc.id && St.takePending(state) === null);
  err = ''; try { await Ms.exchangeCode('bad-code', verifier, p!.redirect); } catch (e: any) { err = e.message; }
  t('C3 un código malo no entra', /sign in again/.test(err));
  err = ''; try { await Ms.exchangeCode('good-code', 'otro-verificador', p!.redirect); } catch (e: any) { err = e.message; }
  t('C4 sin el verificador correcto (PKCE) no entra', /sign in again/.test(err));
  const tokens = await Ms.exchangeCode('good-code', verifier, p!.redirect);
  const conn0 = St.newConnection(acc.id, { email: '', name: '' }, tokens);
  const prof = await Ms.profileFrom(conn0);
  St.saveConnection({ ...conn0, ...prof });
  const onDisk = fs.readFileSync(path.join(root, 'conn', `${acc.id}.json`), 'utf8');
  t('C5 queda conectado; en disco no hay llaves legibles', prof.email === 'hb@smjaleel.com' && !onDisk.includes('r1') && !onDisk.includes('"g1"') && onDisk.includes('"sealed": "v1.'));
  t('C6 todo empieza apagado', Object.values(St.getConnection(acc.id)!.services).every(v => v === false));

  // D. Renovar permisos
  const c1 = St.getConnection(acc.id)!;
  St.saveConnection(St.storeTokens(c1, { ...St.tokensOf(c1), graph: { access: 'old', exp: Date.now() - 1000 } }));
  const fresh = await Ms.accessFor(St.getConnection(acc.id)!, 'graph');
  t('D1 un permiso vencido se renueva y la llave nueva queda guardada', fresh === 'g2' && St.tokensOf(St.getConnection(acc.id)!).refresh === 'r2');
  t('D2 Power BI pide su propio permiso', (await Ms.accessFor(St.getConnection(acc.id)!, 'pbi')) === 'pbi-access');

  // E. Outlook: solo la carpeta «Cerebro»
  const sent: any[] = [];
  const st1 = await Sy.syncService(acc.id, 'outlook', async m => { sent.push(m); return 'ok'; });
  t('E1 manda al Cerebro los correos de la carpeta, del más viejo al más nuevo', st1.ok && sent.length === 2 && sent[0].id === 'm1' && sent[1].sobre.de === 'jenna@morganwilliams.ca' && sent[1].sobre.asunto === 'Nov figures' && /Sell-out \+6%/.test(sent[1].text) && sent[1].sobre.hilo === 'c1', JSON.stringify(st1));
  const st2 = await Sy.syncService(acc.id, 'outlook', async m => { sent.push(m); return 'ok'; });
  t('E2 no repite correos ya enviados', sent.length === 2 && /No new emails/.test(st2.text), st2.text);
  t('E3 recuerda hasta dónde leyó', St.getConnection(acc.id)!.outlook.since === '2026-11-20T15:00:00Z' && St.getConnection(acc.id)!.lastSync.outlook?.ok === true);
  folderExists = false;
  const c2 = St.getConnection(acc.id)!; c2.outlook.folderId = undefined; St.saveConnection(c2);
  const st3 = await Sy.syncService(acc.id, 'outlook', async () => 'ok');
  t('E4 sin carpeta, dice cómo crearla', !st3.ok && /Create a folder named “Cerebro”/.test(st3.text));
  folderExists = true;
  t('E5 nunca pide toda la bandeja', !seen.some(s => /\/me\/messages/.test(s)));

  // F. Power BI: receta → valores por aceptar
  err = ''; try { Sy.cleanRecipe({ workspaceId: '11111111-1111-1111-1111-111111111111', datasetId: '22222222-2222-2222-2222-222222222222', distributorColumn: "x')) EVALUATE ROW(\"a\",1", monthColumn: "'Calendar'[Month]", measures: { vol: { measure: '[Volume vs Target %]' } } }); } catch (e: any) { err = e.message; }
  t('F1 una columna que no es columna se rechaza', /Distributor column/.test(err));
  const recipe = Sy.cleanRecipe({ workspaceId: '11111111-1111-1111-1111-111111111111', workspaceName: 'Export Sales', datasetId: '22222222-2222-2222-2222-222222222222', datasetName: 'Distributor KPIs', distributorColumn: "'Customers'[Name]", monthColumn: "'Calendar'[Month]", measures: { vol: { measure: '[Volume vs Target %]' }, pay: { measure: '[Payment Days]', fraction: true }, nada: { measure: '[X]' } } });
  t('F2 receta limpia: solo indicadores conocidos; días no son fracción', Object.keys(recipe.measures).join() === 'vol,pay' && recipe.measures.vol.fraction && !recipe.measures.pay.fraction);
  t('F3 la consulta DAX', Sy.buildDax(recipe) === `EVALUATE SUMMARIZECOLUMNS('Customers'[Name], 'Calendar'[Month], "k_vol", [Volume vs Target %], "k_pay", [Payment Days])`);
  const c3 = St.getConnection(acc.id)!; c3.powerbi.recipe = recipe; c3.services.powerbi = true; St.saveConnection(c3);
  t('F4 lista espacios y datasets con el usuario', (await Sy.workspaces(St.getConnection(acc.id)!))[0]?.name === 'Export Sales' && (await Sy.datasets(St.getConnection(acc.id)!, recipe.workspaceId))[0]?.name === 'Distributor KPIs');
  const mw = 'morgan-williams-international-inc';
  const pb = await Sy.syncPowerBI(St.getConnection(acc.id)!, ['2026-10', '2026-11']);
  const b = D.getBook(mw);
  t('F5 deja las cifras POR ACEPTAR, marcadas Power BI, en porcentaje', pb.proposed === 2 && b.months['2026-11'].pending?.vol?.v === 96.5 && b.months['2026-11'].pending?.vol?.src === 'powerbi' && b.months['2026-11'].pending?.pay?.v === 33 && !b.months['2026-11'].values.vol, JSON.stringify(pb));
  t('F6 solo los meses pedidos; avisa lo que no está en el scorecard', !b.months['2026-08'] && /Ghost Traders/.test(pb.text));
  const other = A.createAccount({ email: 'ana@test.local', name: 'Ana', role: 'Miembro', password: 'una-clave-larga-123', createdBy: 'hb' });
  St.saveConnection({ ...St.getConnection(acc.id)!, accountId: other.id });
  const pb2 = await Sy.syncPowerBI(St.getConnection(other.id)!, ['2026-11']);
  t('F7 una persona sin permiso sobre ese distribuidor no le propone nada', pb2.proposed === 0);

  // G. OneDrive: solo la carpeta de la app
  const f = await Ms.saveToOneDrive(St.getConnection(acc.id)!, 'Scorecard/../../secret/photo 1.jpg', Buffer.from('jpg'), 'image/jpeg');
  t('G1 sube a la carpeta de la app y devuelve el enlace', f.webUrl === 'https://onedrive.example/file1' && seen.some(s => /^PUT \/v1\.0\/me\/drive\/special\/approot:\//.test(s)));
  t('G2 no deja salir de la carpeta', !f.name.includes('..'), f.name);

  // H. Cada día y desconectar
  const c4 = St.getConnection(acc.id)!; c4.services.outlook = true; c4.lastSync = { outlook: { at: '2026-11-30T12:00:00Z', ok: true, text: '' }, powerbi: { at: '2026-12-01T09:00:00Z', ok: true, text: '' } }; St.saveConnection(c4);
  const due = Sy.dueToday(new Date('2026-12-01T10:00:00Z')).filter(j => j.accountId === acc.id);
  t('H1 después de las 3 a.m. de Panamá toca lo que no se trajo hoy', due.length === 1 && due[0].service === 'outlook', JSON.stringify(due));
  t('H2 antes de las 3 a.m. no toca nada', Sy.dueToday(new Date('2026-12-01T07:00:00Z')).length === 0);
  t('H3 el historial lo cuenta', St.readConnLog().some(l => l.action === 'sync-outlook') && St.readConnLog().some(l => l.action === 'sync-powerbi' || l.action === 'sync-outlook'));
  St.deleteConnection(acc.id);
  t('H4 desconectar borra los permisos', St.getConnection(acc.id) === null && !fs.existsSync(path.join(root, 'conn', `${acc.id}.json`)));

  srv.close();
  console.log(`\n${ok} bien, ${bad} mal`);
  fs.rmSync(root, { recursive: true, force: true });
  if (bad) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });
