// Otros cerebros en el 3D: solo Owner/Admin, solo lectura, sin el que se está mirando, sin cuerpos en el listado y con registro.
import * as fs from 'fs'; import * as os from 'os'; import * as path from 'path';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'otros-'));
const pv = path.join(root, 'vault'); fs.mkdirSync(pv, { recursive: true });
const note = (dir: string, id: string, title: string, type: string, extra: string, body: string) =>
  fs.writeFileSync(path.join(dir, id + '.md'), `---\nid: ${id}\ntitle: "${title}"\ntype: ${type}\n${extra}\n---\n${body}\n`);
note(pv, 'core-hb', 'S.M. Jaleel', 'core', '', 'Centro');
note(pv, 'person-ana-mohamed', 'Person: Miss Ana Mohamed', 'person', 'aliases: [Anna Mohammed]', 'Ficha HB [[core-hb]]');
process.env.SMJ_VAULT_PATH = pv; process.env.LOCAL_ACCOUNTS_FILE = path.join(root, 'accounts', 'accounts.json'); process.env.AGENT_KEYS_FILE = path.join(root, 'accounts', 'k.json'); process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef';
process.chdir(root);
import * as B from '../src/lib/brains';
import { otherBrains, otherBrainNote, OTHER_BRAIN_MAX_NODES } from '../src/lib/cerebro/otherBrains';
import { createAccount } from '../src/lib/localAccounts';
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
  const tv = B.ensureBrain(tomas.id, 'Tomás Casas')!;
  note(tv, 'person-anna-mohammed', 'Anna Mohammed', 'person', '', 'SECRETO-TOMAS sobre Ana [[core-' + tomas.id + ']]');
  note(tv, 'brand-busta', 'Busta', 'brand', 'visual_logo_url: /api/agent/assets/file/busta.png', 'Marca');

  // Lógica
  const list = otherBrains('hb', { id: hb.id, role: 'Owner' });
  eq('ve el de Tomás y no el propio', list.map(b => b.brainId), [tomas.id]);
  const t = list[0];
  eq('dueño', t.owner, 'Tomás Casas');
  eq('el centro va primero', t.nodes[0].type, 'core');
  eq('trae las fichas', t.nodes.map(n => n.id).sort(), ['brand-busta', `core-${tomas.id}`, 'person-anna-mohammed'].sort());
  eq('sin cuerpos en el listado', JSON.stringify(list).includes('SECRETO'), false);
  eq('trae la imagen', t.nodes.find(n => n.id === 'brand-busta')!.frontmatter.visual_logo_url, '/api/agent/assets/file/busta.png');
  eq('conexión del cerebro de Tomás', t.links.some(l => l.source === 'person-anna-mohammed' && l.target === `core-${tomas.id}`), true);
  eq('desde el de Tomás se ve el de HB', otherBrains(tomas.id, { id: hb.id, role: 'Owner' }).map(b => b.brainId), ['hb']);
  eq('tope de fichas', OTHER_BRAIN_MAX_NODES >= 100, true);
  const nt = otherBrainNote(tomas.id, 'person-anna-mohammed', { id: hb.id, role: 'Owner' });
  eq('la tarjeta sí trae el texto', !!nt && nt.body.includes('SECRETO-TOMAS'), true);
  eq('ficha inexistente', otherBrainNote(tomas.id, 'no-existe', { id: hb.id, role: 'Owner' }), null);
  eq('cerebro inexistente', otherBrainNote('local-999', 'x', { id: hb.id, role: 'Owner' }), null);
  const log = fs.readFileSync(path.join(root, 'accounts', 'brain-access.jsonl'), 'utf8');
  eq('queda registrado el vistazo', log.includes('"method":"VIEW-3D"'), true);
  eq('queda registrada la lectura', log.includes('"method":"READ-3D"'), true);

  // La ruta
  const tok = (a: any) => encryptSession({ userId: a.id, personId: a.id, email: a.email, role: a.role, brain: B.brainIdForAccount(a), createdAt: new Date().toISOString() });
  const call = async (a: any | null, qs = '', view?: string) => {
    const cookies = [a ? `hermes_session=${tok(a)}` : '', view ? `brain_view=${view}` : ''].filter(Boolean).join('; ');
    const req = new NextRequest(`http://localhost/api/admin/brains-graph${qs}`, { headers: cookies ? { cookie: cookies } : {} });
    const r = await GET(req); return { status: r.status, body: await r.json() };
  };
  eq('sin sesión: 401', (await call(null)).status, 401);
  eq('Miembro: 403', (await call(tomas)).status, 403);
  eq('Gerente: 403', (await call(gerente)).status, 403);
  const own = await call(hb);
  eq('Owner: 200 y ve a Tomás', [own.status, own.body.viewing, own.body.brains.map((b: any) => b.brainId)], [200, 'hb', [tomas.id, admin.id].filter(id => fs.existsSync(B.vaultPathFor(id)!))]);
  const ad = await call(admin);
  eq('Admin: no se ve a sí mismo', ad.body.brains.some((b: any) => b.brainId === admin.id), false);
  eq('Admin: ve el de HB', ad.body.brains.some((b: any) => b.brainId === 'hb'), true);
  const viewingTomas = await call(hb, '', tomas.id);
  eq('mirando el de Tomás, no lo repite', viewingTomas.body.brains.some((b: any) => b.brainId === tomas.id), false);
  const card = await call(hb, `?brain=${tomas.id}&node=brand-busta`);
  eq('tarjeta por la ruta', [card.status, card.body.note.title, card.body.note.owner], [200, 'Busta', 'Tomás Casas']);
  eq('tarjeta de Miembro: 403', (await call(tomas, `?brain=hb&node=core-hb`)).status, 403);

  if (fail) { console.error(fail + ' fallas'); process.exit(1); } console.log('otros cerebros: todo ok');
})();
