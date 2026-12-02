/**
 * Scorecard: «People & access» (rol propio del scorecard y países por persona), en carpetas temporales con personas de prueba.
 * Nunca toca el vault ni las cuentas reales.
 * Uso: npx tsx scripts/test-scorecard-access.ts
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

let ok = 0, bad = 0;
const t = (n: string, c: boolean, extra = '') => { c ? ok++ : (bad++, console.log('✗', n, extra)); };
const throws = (fn: () => unknown, re: RegExp) => { try { fn(); return false; } catch (e: any) { return re.test(String(e?.message || e)); } };

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-access-'));
  const vault = path.join(root, 'vault'); fs.mkdirSync(vault, { recursive: true });
  const acc = (id: string, name: string, role: string, teams: string[] = []) => ({ id, email: `${id}@example.com`, name, role, isActive: true, salt: 'x', hash: 'x', mustChange: false, createdAt: '2026-01-01T00:00:00Z', createdBy: 'test', teams });
  fs.writeFileSync(path.join(root, 'accounts.json'), JSON.stringify({ version: 1, accounts: [
    acc('local-hb', 'HB Prueba', 'Owner'), acc('local-ivan', 'Ivo Prueba', 'Miembro'), acc('local-jefe', 'Jefa Prueba', 'Gerente'),
    acc('local-ana', 'Ana Prueba', 'Miembro', ['Comercial']), acc('local-leo', 'Leo Prueba', 'Solo lectura'), acc('local-sam', 'Sam Prueba', 'Miembro', ['Comercial']),
  ] }));
  process.env.SMJ_VAULT_PATH = vault; process.env.SCORECARD_DIR = path.join(root, 'sc'); process.env.LOCAL_ACCOUNTS_FILE = path.join(root, 'accounts.json');
  process.chdir(root);

  const S = await import('../src/lib/scorecard');
  const D = await import('../src/lib/scorecardStore');
  const A = await import('../src/lib/scorecardAccess');
  const ST = await import('../src/lib/scorecardStructure');
  const LA = await import('../src/lib/localAccounts');
  const me = (id: string) => { const a = LA.getAccount(id)!; return A.whoFrom({ id: a.id, name: a.name, role: a.role, teams: a.teams || [] }); };
  const all = () => D.listDistributors().filter(d => d.active);
  const sees = (id: string) => all().filter(d => A.canSee(me(id), d)).map(d => d.slug).sort();
  const edits = (id: string) => all().filter(d => S.canEditDistributor(me(id), d)).map(d => d.slug).sort();
  const hb = { id: 'local-hb', name: 'HB Prueba' }, ivan = { id: 'local-ivan', name: 'Ivo Prueba' };
  const N = all().length;

  // A. Sin nada puesto, todo es como antes (según el rol de la app).
  const h0 = me('local-hb');
  t('A1 hay distribuidores de la precarga', N === 10, String(N));
  t('A2 Owner sin rol del scorecard = admin, ve y edita todo', h0.scRole === 'admin' && !h0.explicit && h0.manager && S.canSeeCompany(h0) && sees('local-hb').length === N && edits('local-hb').length === N);
  t('A3 Gerente = admin', me('local-jefe').scRole === 'admin');
  t('A4 Miembro = por territorio sin países: no ve nada que no lleve', me('local-ana').scRole === 'territory' && sees('local-ana').length === 0 && me('local-ana').canWrite && !S.canSeeCompany(me('local-ana')));
  t('A5 Solo lectura = solo lectura, no escribe', me('local-leo').scRole === 'readonly' && !me('local-leo').canWrite);
  t('A6 sesión que no es cuenta local: por el nombre del rol', A.whoFrom({ id: 'g-1', name: 'x', role: 'manager' }).scRole === 'admin' && A.whoFrom({ id: 'g-2', name: 'y', role: 'viewer' }).scRole === 'territory');

  // B. Países: se comparan por código.
  t('B1 nombres distintos del mismo país se juntan', JSON.stringify(A.cleanCountries(['St Lucia', 'Saint Lucia', 'santa lucía', 'Grenada', ''])) === JSON.stringify(['Saint Lucia', 'Grenada']));
  t('B2 un país que no está en la lista se guarda tal cual', JSON.stringify(A.cleanCountries(['Atlantis'])) === JSON.stringify(['Atlantis']));
  const opts = A.countryOptions();
  t('B3 opciones: primero los países con distribuidores', opts[0].count > 0 && opts.filter(o => o.count > 0).length === 10 && opts.some(o => o.name === 'Panama' && o.count === 0));

  // C. Iván admin, HB por territorio con 4 países, la jefa ve todo.
  const c1 = A.setAccess('local-ivan', { role: 'admin' }, hb);
  t('C1 HB nombra a Iván admin del scorecard', !!c1 && me('local-ivan').scRole === 'admin' && me('local-ivan').explicit === true && sees('local-ivan').length === N);
  A.setAccess('local-hb', { role: 'territory', countries: ['St. Lucia', 'Saint Vincent', 'Grenada', 'Dominica'] }, ivan);
  const h1 = me('local-hb');
  const four = ['facey-trading-svg-limited', 'geo-f-huggins-co-grenada-ltd', 'lumnat-distributors-ltd', 'springfield-trading-1959-ltd'];
  t('C2 Iván pone a HB por territorio: ve solo sus 4 países', JSON.stringify(sees('local-hb')) === JSON.stringify(four), sees('local-hb').join(','));
  t('C3 y los edita', JSON.stringify(edits('local-hb')) === JSON.stringify(four));
  t('C4 ya no ve la compañía', !S.canSeeCompany(h1) && !h1.manager);
  t('C5 sigue pudiendo abrir People & access (Owner de la app)', A.canManageAccess(h1));
  t('C6 una persona por territorio no administra el acceso', !A.canManageAccess(me('local-ana')));
  A.setAccess('local-jefe', { role: 'all' }, ivan);
  const j = me('local-jefe');
  t('C7 la jefa ve todo y solo mira', j.scRole === 'all' && S.canSeeCompany(j) && sees('local-jefe').length === N && edits('local-jefe').length === 0 && !j.canWrite && !A.canManageAccess(j));
  A.setAccess('local-jefe', { role: 'all', edit: true }, ivan);
  t('C8 con «También edita», edita todo pero no administra', edits('local-jefe').length === N && !A.canManageAccess(me('local-jefe')));
  t('C9 los países solo cuentan para territorio y solo lectura', (A.setAccess('local-jefe', { role: 'all', edit: true, countries: ['Canada'] }, ivan) === null) && (A.getAccess().people['local-jefe'].countries.length === 0));

  // D. Siempre queda un admin.
  t('D1 no se puede quitar al último admin', throws(() => A.setAccess('local-ivan', { role: 'territory' }, ivan), /at least one scorecard administrator/i));
  t('D2 ni volverlo «ve todo»', throws(() => A.setAccess('local-ivan', { role: 'all', edit: true }, ivan), /at least one/i) && me('local-ivan').scRole === 'admin');
  t('D3 rol que no existe', throws(() => A.setAccess('local-ana', { role: 'king' }, ivan), /does not exist/));
  t('D4 persona que no existe', throws(() => A.setAccess('local-nadie', { role: 'admin' }, ivan), /not found/));
  t('D5 sin cambios no se anota nada', A.setAccess('local-ivan', { role: 'admin' }, ivan) === null);

  // E. Solo lectura y sin acceso.
  A.setAccess('local-leo', { role: 'readonly', countries: ['Canada'] }, ivan);
  t('E1 solo lectura ve su país y no edita', JSON.stringify(sees('local-leo')) === JSON.stringify(['morgan-williams-international-inc']) && edits('local-leo').length === 0);
  A.setAccess('local-sam', { role: 'none' }, ivan);
  t('E2 sin acceso no ve nada, ni lo que lleva', (() => { D.updateDistributor('ram-s-trading-limited', { owner: { id: 'local-sam', name: 'Sam Prueba' } }, ivan); return sees('local-sam').length === 0 && !A.inMyTeam(me('local-sam'), D.getDistributor('ram-s-trading-limited')!); })());

  // F. El arreglo: «My team» nunca muestra algo que después da 404.
  D.updateDistributor('prime-distributors-ltd', { owner: { id: 'local-ana', name: 'Ana Prueba' }, responsible: { id: 'local-ana', name: 'Ana Prueba' } }, ivan);
  A.setAccess('local-sam', { role: 'territory' }, ivan);
  const sam = me('local-sam');
  t('F1 compartir un equipo de Usuarios ya no mete distribuidores ajenos en «My team»', !A.inMyTeam(sam, D.getDistributor('prime-distributors-ltd')!));
  t('F2 todo lo de «My team» se puede abrir, para todos', ['local-hb', 'local-ivan', 'local-jefe', 'local-ana', 'local-leo', 'local-sam'].every(id => all().filter(d => A.inMyTeam(me(id), d)).every(d => A.canSee(me(id), d))));

  // G. Estructura: el jefe por territorio ve a su gente (sin editarla).
  ST.setPerson('local-ana', { reportsTo: 'local-hb' }, new Set(LA.listAccounts().map(a => a.id)));
  const h2 = me('local-hb');
  t('G1 HB ve además lo de Ana (su gente)', sees('local-hb').includes('prime-distributors-ltd') && A.inMyTeam(h2, D.getDistributor('prime-distributors-ltd')!));
  t('G2 pero no lo edita', !edits('local-hb').includes('prime-distributors-ltd'));

  // H. Deshacer.
  const log = A.readAccessLog(50);
  const hbChange = log.find(e => e.person === 'local-hb')!;
  t('H1 el historial guarda antes y después', hbChange.before === null && hbChange.after?.role === 'territory' && hbChange.by === 'Ivo Prueba' && hbChange.personName === 'HB Prueba');
  t('H2 el último cambio de cada persona se puede deshacer', A.undoable(log).has(hbChange.id) && !A.undoable(log).has(log.filter(e => e.person === 'local-jefe').slice(-1)[0].id));
  const u = A.undoAccess(hbChange.id, ivan);
  t('H3 deshacer devuelve a HB a su rol de la app', u.undoOf === hbChange.id && me('local-hb').scRole === 'admin' && !me('local-hb').explicit);
  t('H4 lo ya deshecho no se deshace dos veces', throws(() => A.undoAccess(hbChange.id, ivan), /changed again/));
  t('H5 deshacer también respeta el último admin', (() => {
    A.setAccess('local-hb', { role: 'territory', countries: ['Grenada'] }, ivan); A.setAccess('local-jefe', { role: 'all' }, ivan);
    const first = A.readAccessLog(50).find(e => e.person === 'local-ivan' && e.after?.role === 'admin')!; // Iván volvería a Miembro: sin admins
    return throws(() => A.undoAccess(first.id, ivan), /at least one/i) && me('local-ivan').scRole === 'admin';
  })());

  // I. Lo que lee el resto de la app.
  D.setValues('geo-f-huggins-co-grenada-ltd', '2026-11', [{ kpi: 'vol', v: 95 }], ivan, 'manual');
  const alerts = D.alertsFor(me('local-hb'), new Date('2026-12-05T12:00:00Z'));
  t('I1 el tablero de inicio cuenta los distribuidores de mis países', alerts.toClose + alerts.toScore >= 1, JSON.stringify(alerts));
  const node = { id: 'dist-geo', title: 'Distributor: Geo F. Huggins & Co. (Grenada) Ltd.' };
  const full = D.summaryForNode(node, { id: 'local-hb', role: 'Owner' });
  const partial = D.summaryForNode(node, { id: 'local-ana', role: 'Miembro' });
  t('I2 en la consulta del Cerebro, quien cubre el país ve el mes abierto', full?.month === '2026-11' && partial?.month === null, `${full?.month} ${partial?.month}`);
  const rows = A.accessRows();
  const rHb = rows.find(r => r.id === 'local-hb')!;
  t('I3 la pantalla dice cuántos ve y edita cada uno', rHb.explicit && rHb.role === 'territory' && rHb.sees === 2 && rHb.edits === 1 && rows.length === 6, JSON.stringify(rHb));
  t('I4 se guarda fuera del vault', fs.existsSync(path.join(root, 'sc', 'access.json')) && fs.existsSync(path.join(root, 'sc', 'access-log.jsonl')) && fs.readdirSync(vault).length === 0);

  console.log(`\nscorecard acceso: ${ok} bien, ${bad} mal`);
  try { process.chdir(os.tmpdir()); fs.rmSync(root, { recursive: true, force: true }); } catch {}
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
