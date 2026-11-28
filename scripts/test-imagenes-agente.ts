// Un agente puede SUBIR imágenes a la biblioteca y ASIGNARLAS a una ficha (con diario y deshacer). Nada más de imágenes.
import * as fs from 'fs'; import * as os from 'os'; import * as path from 'path';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'img-agente-'));
const vault = path.join(root, 'vault'); fs.mkdirSync(path.join(vault, '02-External-Clients'), { recursive: true });
const FICHA = path.join(vault, '02-External-Clients', 'Distributor - Prueba.md');
fs.writeFileSync(FICHA, '---\nid: dist-prueba\ntitle: "Distributor: Prueba"\ntype: distributor\n---\n# Prueba\n');
process.env.SMJ_VAULT_PATH = vault; process.env.LOCAL_ACCOUNTS_FILE = path.join(root, 'accounts', 'accounts.json'); process.env.AGENT_KEYS_FILE = path.join(root, 'accounts', 'keys.json'); process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef'; process.env.LOGIN_REQUIRED = '1';
process.chdir(root);
import { NextRequest } from 'next/server';
let ok = 0, bad = 0; const t = (n: string, c: boolean, d = '') => { if (c) { ok++; console.log('ok', n); } else { bad++; console.error('MAL', n, d); } };
// PNG de 1x1 válido
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

(async () => {
  const { createAccount } = await import('../src/lib/localAccounts');
  const { createKey } = await import('../src/lib/agentKeys');
  const route = await import('../src/app/api/agent/assets/route');
  const { undoChange, readJournal } = await import('../src/lib/journal');
  const hb = createAccount({ email: 'hb@t.co', name: 'HB', role: 'Owner', password: 'Clave-larga-123', createdBy: 'setup' });
  const kCerebro = createKey(hb.id, 'Lumen', 'cerebro').key; const kLeer = createKey(hb.id, 'Lector', 'leer').key;
  const call = async (key: string, body: any) => { const req = new NextRequest('http://localhost/api/agent/assets', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }); const r = await route.POST(req); return { status: r.status, body: await r.json() }; };

  const up = await call(kCerebro, { action: 'upload', name: 'Logo Prueba', brand: 'otros', kind: 'logo', dataBase64: PNG });
  t('1 el agente sube una imagen a la biblioteca', up.status === 200 && up.body.ok && /^\/api\/agent\/assets\/file\//.test(up.body.asset?.url || ''), JSON.stringify(up.body).slice(0, 200));
  t('2 subir no toca ninguna ficha', !/avatar_image/.test(fs.readFileSync(FICHA, 'utf8')));
  const as = await call(kCerebro, { action: 'assign', nodeId: 'dist-prueba', assetId: up.body.asset?.id });
  t('3 el agente asigna la imagen a la ficha', as.status === 200 && as.body.ok && fs.readFileSync(FICHA, 'utf8').includes(`avatar_image: ${up.body.asset?.url}`), JSON.stringify(as.body).slice(0, 200));
  t('4 la asignación queda en el diario, con su cambio', !!as.body.changeId && readJournal(vault).some(j => j.id === as.body.changeId && j.route === '/api/agent/assets'), JSON.stringify(as.body));
  t('5 la respuesta dice cómo verificar', /avatar_image/.test(as.body.verificar || ''), String(as.body.verificar));
  const u = await undoChange(vault, as.body.changeId, { actor: 'prueba' });
  t('6 se puede deshacer', u.ok && !/avatar_image/.test(fs.readFileSync(FICHA, 'utf8')), JSON.stringify(u).slice(0, 200));
  const un = await call(kCerebro, { action: 'unassign', nodeId: 'dist-prueba' });
  t('7 quitar imágenes sigue cerrado para agentes', un.status === 403, `${un.status} ${JSON.stringify(un.body).slice(0, 160)}`);
  const lo = await call(kCerebro, { action: 'localize', dryRun: true });
  t('8 copiar en tanda sigue cerrado para agentes', lo.status === 403, `${lo.status}`);
  const rd = await call(kLeer, { action: 'upload', name: 'x', dataBase64: PNG });
  t('9 una llave de solo leer no sube', rd.status === 403, `${rd.status}`);
  const big = await call(kCerebro, { action: 'upload', name: 'grande', dataBase64: 'A'.repeat(3 * 1024 * 1024) });
  t('10 una imagen de más de 2 MB se rechaza', big.status === 413 || big.status === 400, `${big.status}`);
  const noimg = await call(kCerebro, { action: 'assign', nodeId: 'dist-prueba', assetId: 'no-existe' });
  t('11 asignar una imagen que no está en la biblioteca: no', noimg.status === 404, `${noimg.status}`);
  console.log(`\n${ok} bien, ${bad} mal`); if (bad) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
