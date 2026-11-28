// Otros cerebros en el 3D: solo lectura, sin el que se está mirando, sin cuerpos en el listado, con registro,
// y con los niveles de cada ficha (abierta, compartida, privada con candado, confidencial oculta). Owner/Admin ven todo.
import * as fs from 'fs'; import * as os from 'os'; import * as path from 'path';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'otros-'));
const pv = path.join(root, 'vault'); fs.mkdirSync(pv, { recursive: true });
const note = (dir: string, id: string, title: string, type: string, extra: string, body: string) =>
  fs.writeFileSync(path.join(dir, id + '.md'), `---\nid: ${id}\ntitle: "${title}"\ntype: ${type}\n${extra}\n---\n${body}\n`);
note(pv, 'core-hb', 'S.M. Jaleel', 'core', '', 'Centro');
note(pv, 'person-ana-mohamed', 'Person: Miss Ana Mohamed', 'person', 'aliases: [Anna Mohammed]', 'ABIERTA-HB [[core-hb]]');
note(pv, 'person-privada', 'Persona Privada', 'person', 'visibility: private', 'SECRETO-PRIVADO [[core-hb]]');
note(pv, 'person-conf', 'Persona Confidencial', 'person', 'visibility: confidential', 'SECRETO-CONF [[core-hb]]');
note(pv, 'person-equipo', 'Plan Comercial', 'project', 'visibility: shared\nshared_with: ["equipo:comercial"]', 'SOLO-COMERCIAL [[core-hb]]');
process.env.SMJ_VAULT_PATH = pv; process.env.LOCAL_ACCOUNTS_FILE = path.join(root, 'accounts', 'accounts.json'); process.env.AGENT_KEYS_FILE = path.join(root, 'accounts', 'k.json'); process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef';
process.chdir(root);
import * as B from '../src/lib/brains';
import { otherBrains, otherBrainNote, OTHER_BRAIN_MAX_NODES } from '../src/lib/cerebro/otherBrains';
import { createAccount, updateAccount } from '../src/lib/localAccounts';
import { encryptSession } from '../src/lib/session';
import { NextRequest } from 'next/server';
import { GET } from '../src/app/api/admin/brains-graph/route';

let fail = 0;
const eq = (n: string, a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) { fail++; console.error('FALLA', n, JSON.stringify(a), '!=', JSON.stringify(b)); } else console.log('ok', n); };

(async () => {
  const hb = createAccount({ email: 'hb@t.co', name: 'HB', role: 'Owner', password: 'Clave-larga-123', createdBy: 'setup' });
  const tomas = createAccount({ email: 'tomas@t.co', name: 'Tomás Casas', role: 'Miembro', password: 'Clave-larga-123', createdBy: hb.id });
  const gerente = createAccount({ email: 'g@t.co', name: 'Gerente', role: 'Gerente', password: 'Clave-larga-123', createdBy: hb.id });
  const admin = createAccount({ email: 'a@t.co', name: 'Admin', role: 'Admin', password: 'Clave-larga-123', createdBy: hb.id });
  updateAccount(tomas.id, { teams: ['Comercial', 'comercial', 'Ventas'] }, { id: hb.id, role: 'Owner' });
  const tv = B.ensureBrain(tomas.id, 'Tomás Casas')!;
  note(tv, 'person-anna-mohammed', 'Anna Mohammed', 'person', '', 'SECRETO-TOMAS sobre Ana [[core-' + tomas.id + ']]');
  note(tv, 'brand-busta', 'Busta', 'brand', 'visibility: public\nvisual_logo_url: /api/agent/assets/file/busta.png', 'Marca abierta');
  const own = { id: hb.id, role: 'Owner' };
  const ids = (b: any) => b.nodes.map((n: any) => n.id).sort();

  // Lógica, como Owner: ve todo
  const list = otherBrains('hb', own);
  eq('ve el de Tomás y no el propio', list.map(b => b.brainId), [tomas.id]);
  const t = list[0];
  eq('dueño', t.owner, 'Tomás Casas');
  eq('el centro va primero', t.nodes[0].type, 'core');
  eq('Owner ve las fichas privadas de Tomás', ids(t), ['brand-busta', `core-${tomas.id}`, 'person-anna-mohammed'].sort());
  eq('sin cuerpos en el listado', JSON.stringify(list).includes('SECRETO'), false);
  eq('trae la imagen', t.nodes.find(n => n.id === 'brand-busta')!.frontmatter.visual_logo_url, '/api/agent/assets/file/busta.png');
  eq('conexión del cerebro de Tomás', t.links.some(l => l.source === 'person-anna-mohammed' && l.target === `core-${tomas.id}`), true);
  eq('tope de fichas', OTHER_BRAIN_MAX_NODES >= 100, true);
  const ownSeesHb = otherBrains(tomas.id, own).find(b => b.brainId === 'hb');
  eq('desde el de Tomás, Owner ve el de HB con lo confidencial', ownSeesHb && ownSeesHb.nodes.some(n => n.id === 'person-conf'), true);

  // Como Tomás (Miembro, equipo Comercial)
  const tm = { id: tomas.id, role: 'Miembro' };
  const hbForTomas = otherBrains(tomas.id, tm).find(b => b.brainId === 'hb')!;
  const byId = (id: string) => hbForTomas.nodes.find(n => n.id === id);
  const lockedOne = hbForTomas.nodes.find(n => n.locked)!;
  eq('el candado no deja ver el id', [lockedOne.id.startsWith('privada-'), JSON.stringify(hbForTomas).includes('person-privada')], [true, false]);
  eq('sus conexiones siguen (con el código)', hbForTomas.links.some(l => l.source === lockedOne.id || l.target === lockedOne.id), true);
  eq('Tomás ve lo abierto (sin nivel en el principal)', byId('person-ana-mohamed')?.title, 'Person: Miss Ana Mohamed');
  eq('Tomás ve la privada con candado', [lockedOne.locked, lockedOne.title, lockedOne.type], [true, '', 'locked']);
  eq('Tomás no ve la confidencial', byId('person-conf'), undefined);
  eq('ni sus conexiones', hbForTomas.links.some(l => l.source === 'person-conf' || l.target === 'person-conf'), false);
  eq('Tomás ve la compartida con su equipo', byId('person-equipo')?.title, 'Plan Comercial');
  eq('el candado no trae imagen ni nombre', JSON.stringify(lockedOne).includes('Privada'), false);
  eq('tarjeta abierta para Tomás', otherBrainNote('hb', 'person-ana-mohamed', tm)?.body.includes('ABIERTA-HB'), true);
  eq('tarjeta privada para Tomás: no', otherBrainNote('hb', 'person-privada', tm), null);
  eq('tarjeta confidencial para Tomás: no', otherBrainNote('hb', 'person-conf', tm), null);

  // Como Gerente (sin equipo): la compartida con Comercial le sale con candado; lo de Tomás (privado por defecto) también
  const gm = { id: gerente.id, role: 'Gerente' };
  const forG = otherBrains(B.brainIdForAccount(gerente as any), gm);
  const hbG = forG.find(b => b.brainId === 'hb')!, tG = forG.find(b => b.brainId === tomas.id)!;
  eq('Gerente: compartida con otro equipo → candado', [hbG.nodes.some(n => n.id === 'person-equipo'), hbG.nodes.filter(n => n.locked).length], [false, 2]);
  eq('Gerente: lo de Tomás sin nivel es privado → candado', [tG.nodes.some(n => n.id === 'person-anna-mohammed'), tG.nodes.filter(n => n.locked).length], [false, 1]);
  eq('Gerente: lo que Tomás abrió se ve', tG.nodes.find(n => n.id === 'brand-busta')?.title, 'Busta');
  eq('Gerente: el centro de Tomás se ve', tG.nodes.find(n => n.type === 'core')?.locked, undefined);

  // Admin: todo, y abrir una confidencial queda marcado
  eq('Admin abre la confidencial', otherBrainNote('hb', 'person-conf', { id: admin.id, role: 'Admin' })?.body.includes('SECRETO-CONF'), true);
  const log = fs.readFileSync(path.join(root, 'accounts', 'brain-access.jsonl'), 'utf8');
  eq('queda registrado el vistazo', log.includes('"method":"VIEW-3D"'), true);
  eq('queda registrada la lectura', log.includes('"method":"READ-3D"'), true);
  eq('la lectura confidencial queda marcada', log.includes('"method":"READ-3D-CONFIDENCIAL"'), true);

  // La ruta
  const tok = (a: any) => encryptSession({ userId: a.id, personId: a.id, email: a.email, role: a.role, brain: B.brainIdForAccount(a), createdAt: new Date().toISOString() });
  const call = async (a: any | null, qs = '', view?: string) => {
    const cookies = [a ? `hermes_session=${tok(a)}` : '', view ? `brain_view=${view}` : ''].filter(Boolean).join('; ');
    const req = new NextRequest(`http://localhost/api/admin/brains-graph${qs}`, { headers: cookies ? { cookie: cookies } : {} });
    const r = await GET(req); return { status: r.status, body: await r.json() };
  };
  eq('sin sesión: 401', (await call(null)).status, 401);
  const asTomas = await call(tomas);
  eq('Miembro: 200, ve el de HB filtrado', [asTomas.status, asTomas.body.brains.find((b: any) => b.brainId === 'hb')?.nodes.some((n: any) => n.id === 'person-conf')], [200, false]);
  eq('Miembro: el selector de administrador no le cambia la vista', (await call(tomas, '', 'hb')).body.viewing, tomas.id);
  const ownR = await call(hb);
  eq('Owner: 200 y ve a Tomás', [ownR.status, ownR.body.viewing, ownR.body.brains.some((b: any) => b.brainId === tomas.id)], [200, 'hb', true]);
  const ad = await call(admin);
  eq('Admin: no se ve a sí mismo', ad.body.brains.some((b: any) => b.brainId === admin.id), false);
  eq('Admin: ve el de HB', ad.body.brains.some((b: any) => b.brainId === 'hb'), true);
  eq('mirando el de Tomás, no lo repite', (await call(hb, '', tomas.id)).body.brains.some((b: any) => b.brainId === tomas.id), false);
  const card = await call(hb, `?brain=${tomas.id}&node=brand-busta`);
  eq('tarjeta por la ruta', [card.status, card.body.note.title, card.body.note.owner], [200, 'Busta', 'Tomás Casas']);
  eq('tarjeta privada de HB para Tomás: 404', (await call(tomas, '?brain=hb&node=person-privada')).status, 404);
  eq('tarjeta abierta de HB para Tomás: 200', (await call(tomas, '?brain=hb&node=person-ana-mohamed')).status, 200);

  if (fail) { console.error(fail + ' fallas'); process.exit(1); } console.log('otros cerebros: todo ok');
})();
