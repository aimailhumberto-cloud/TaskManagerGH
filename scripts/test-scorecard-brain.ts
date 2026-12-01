/**
 * Scorecard junto al Cerebro (en un cerebro de prueba en carpeta temporal, nunca el vault real):
 * enlace por nombre, perfil desde la ficha, privacidad, la nota del mes en la ficha (con diario),
 * plan de acción como tarea colgada de la ficha y avisos para el tablero de inicio.
 * Uso: npx tsx scripts/test-scorecard-brain.ts
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

let ok = 0, bad = 0;
const t = (n: string, c: boolean, extra = '') => { c ? ok++ : (bad++, console.log('✗', n, extra)); };

const MW = `---
id: dist-morgan-williams
title: "Distributor: Morgan Williams (Canada)"
type: distributor
memory_tier: long_term
company_name: Morgan Williams International Inc.
based_in_country: Canadá
based_in_city: Toronto / Ontario
payment_terms: 30 días de crédito comercial
order_frequency: Mensual
carries_brand:
  - "[[Brand - Chubby]]"
key_contacts:
  - Jenna Hector
direct_contacts:
  email: jenna@example.com
next_followup_date: 2026-11-19
next_followup_action: Seguimiento a la campaña
---
# Morgan Williams
`;
const CHUBBY = `---
id: brand-chubby
title: "Brand: Chubby"
type: brand
memory_tier: long_term
---
# Chubby
`;
const SECRET = `---
id: dist-secret
title: "Distributor: Secret Co"
type: distributor
memory_tier: long_term
visibility: private
---
# Secret
`;

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scorecard-brain-'));
  const vault = path.join(root, 'vault');
  fs.mkdirSync(path.join(vault, '02-External-Clients'), { recursive: true });
  fs.mkdirSync(path.join(vault, '03-Portfolio-Supply'), { recursive: true });
  fs.writeFileSync(path.join(vault, '02-External-Clients', 'Distributor - Morgan Williams.md'), MW);
  fs.writeFileSync(path.join(vault, '02-External-Clients', 'Distributor - Secret.md'), SECRET);
  fs.writeFileSync(path.join(vault, '03-Portfolio-Supply', 'Brand - Chubby.md'), CHUBBY);
  process.env.SMJ_VAULT_PATH = vault; process.env.SCORECARD_DIR = path.join(root, 'sc'); process.env.LOCAL_ACCOUNTS_FILE = path.join(root, 'accounts.json');
  process.chdir(root);
  const S = await import('../src/lib/scorecard');
  const D = await import('../src/lib/scorecardStore');
  const B = await import('../src/lib/scorecardBrain');
  const owner = { id: 'u-hb', name: 'HB', role: 'Owner', canWrite: true, manager: true, top: true, teams: [] };
  const member = { id: 'u-ana', name: 'Ana', role: 'Miembro', canWrite: true, manager: false, top: false, teams: [] };
  const hb = { id: owner.id, name: owner.name };

  // A. Nombres
  t('A1 el mismo distribuidor con nombres distintos', B.core('Morgan Williams International Inc') === 'morgan williams' && B.core('Distributor: Morgan Williams (Canada)') === 'morgan williams' && B.core('Morgan Williams International Inc.') === 'morgan williams');
  t('A2 plazo de pago en palabras', B.daysFrom('30 días de crédito comercial') === 30 && B.daysFrom('Net 45 days') === 45 && B.daysFrom('contado') === null);
  t('A3 país en inglés', B.countryEn('Canadá') === 'Canada' && B.countryEn('Belice') === 'Belize' && B.countryEn('Curacao') === 'Curacao');

  // B. Enlace y perfil
  const mwd = D.getDistributor('morgan-williams-international-inc')!;
  const node = B.findNode(mwd);
  t('B1 encuentra la ficha por nombre', node?.id === 'dist-morgan-williams');
  t('B2 no inventa ficha para quien no tiene', B.findNode(D.getDistributor('lumnat-distributors-ltd')!) === null);
  const p = B.profileOf(node!, owner);
  t('B3 perfil: marcas, plazo, contacto, país', !p.locked && p.brands.includes('Chubby') && p.paymentDays === 30 && p.contacts[0]?.name === 'Jenna Hector' && p.contacts[0]?.email === 'jenna@example.com' && p.country === 'Canada', JSON.stringify({ b: p.brands, d: p.paymentDays, c: p.contacts }));
  t('B4 perfil: seguimiento', p.nextFollowup?.date === '2026-11-19' && p.openUrl === '/cerebro?node=dist-morgan-williams');
  const secret = B.brainDistributors().find(n => n.id === 'dist-secret')!;
  t('B5 una ficha privada sale con candado para otra persona', B.profileOf(secret, member).locked && B.profileOf(secret, member).brands.length === 0);
  t('B6 Owner la ve', !B.profileOf(secret, owner).locked);
  const opts = B.unlinkedBrainDistributors(D.listDistributors(), owner);
  t('B7 para crear desde el Cerebro: las que no están (no Morgan Williams)', opts.length === 1 && opts[0].id === 'dist-secret');
  t('B8 una privada no se ofrece a quien no la ve', B.unlinkedBrainDistributors(D.listDistributors(), member).length === 0);

  // C. La nota del mes pasa a la ficha (con diario)
  D.updateDistributor(mwd.slug, { brainId: node!.id, paymentTerms: 30, owner: hb, responsible: hb }, hb);
  D.setValues(mwd.slug, '2026-10', [{ kpi: 'vol', v: 97 }, { kpi: 'yoy', v: 6 }], hb);
  D.setValues(mwd.slug, '2026-11', [{ kpi: 'vol', v: 101 }, { kpi: 'yoy', v: 8 }, { kpi: 'pay', v: 33 }], hb);
  const book = D.closeMonth(mwd.slug, '2026-11', hb);
  const r = await B.gradeToFiche(D.getDistributor(mwd.slug)!, book, '2026-11', hb);
  const raw = fs.readFileSync(path.join(vault, '02-External-Clients', 'Distributor - Morgan Williams.md'), 'utf8');
  const ms = S.scoreMonth(book, '2026-11', S.SMJ, { paymentTerms: 30 });
  t('C1 la ficha recibe nota, letra, mes y una línea de historia', r.ok && raw.includes(`scorecard_score: ${ms.score}`) && raw.includes(`scorecard_grade: ${ms.grade}`) && raw.includes('scorecard_month: 2026-11') && raw.includes('2026-11: '), raw.slice(0, 900));
  t('C2 queda en el diario (se puede deshacer)', !!r.changeId && fs.existsSync(path.join(root, 'dots-sleep')));
  t('C3 no pisa lo demás de la ficha', raw.includes('company_name: Morgan Williams International Inc.') && raw.includes('Jenna Hector'));
  const r2 = await B.gradeToFiche(D.getDistributor(mwd.slug)!, book, '2026-11', hb);
  const raw2 = fs.readFileSync(path.join(vault, '02-External-Clients', 'Distributor - Morgan Williams.md'), 'utf8');
  t('C4 cerrar otra vez el mismo mes no duplica la línea', r2.ok && (raw2.match(/- "?2026-11: /g) || []).length === 1, raw2);
  t('C5 sin ficha no escribe nada', (await B.gradeToFiche(D.getDistributor('lumnat-distributors-ltd')!, D.getBook('lumnat-distributors-ltd'), '2026-11', hb)).why === 'not-linked');

  // D. Plan de acción → tarea en la ficha
  const pt = await B.planTask(D.getDistributor(mwd.slug)!, 'Review out-of-stock in Toronto', '2026-12-15', hb);
  t('D1 crea la tarea colgada de la ficha', pt.ok && !!pt.taskId && fs.readFileSync(path.join(vault, '02-External-Clients', 'Distributor - Morgan Williams.md'), 'utf8').includes('Review out-of-stock in Toronto'), JSON.stringify(pt));
  D.addPlan(mwd.slug, '2026-11', 'Review out-of-stock in Toronto', '2026-12-15', pt.taskId || null, hb);
  t('D2 el plan guarda la tarea', D.getBook(mwd.slug).plan?.[0]?.taskId === pt.taskId);
  t('D3 la tarea aparece abierta', B.taskStates([pt.taskId!])[pt.taskId!] === false);
  const done = await B.planTaskDone(pt.taskId!, hb);
  t('D4 marcarla hecha la cierra en Tasks', done.ok && B.taskStates([pt.taskId!])[pt.taskId!] === true, JSON.stringify(done));
  const prof2 = B.profileOf(B.findNode(D.getDistributor(mwd.slug)!)!, owner);
  t('D5 el perfil muestra sus tareas', prof2.tasks.some(x => x.id === pt.taskId && x.done));

  // E. Avisos para el tablero de inicio
  D.updateDistributor('lumnat-distributors-ltd', { owner: hb }, hb);
  D.setValues('united-food-brands', '2026-11', S.SMJ.kpis.map(k => ({ kpi: k.id, v: k.dir === 'hi' ? k.t[0] : k.dir === 'lo' ? k.t[0] : k.t[0] })), hb);
  D.updateDistributor('united-food-brands', { owner: hb }, hb);
  const a = D.alertsFor(owner, new Date('2026-12-05T12:00:00Z'));
  t('E1 avisos del mes pasado: sin calificar y por cerrar', a.month === '2026-11' && a.toScore === 1 && a.toClose === 1, JSON.stringify(a));
  t('E2 solo cuenta lo suyo', D.alertsFor(member, new Date('2026-12-05T12:00:00Z')).toScore === 0);
  D.setValues('united-food-brands', '2026-12', [{ kpi: 'vol', v: 60 }], hb);
  const a2 = D.alertsFor(owner, new Date('2026-12-20T12:00:00Z'));
  t('E3 avisa cuando un distribuidor baja de letra', a2.drops.some(x => x.slug === 'united-food-brands'), JSON.stringify(a2.drops));

  console.log(`\n${ok} bien, ${bad} mal`);
  fs.rmSync(root, { recursive: true, force: true });
  if (bad) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });
