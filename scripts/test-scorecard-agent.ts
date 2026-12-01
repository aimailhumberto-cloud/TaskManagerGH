/**
 * Scorecard por la puerta del Cerebro (Pedir y agentes): la operación calificar_distribuidor deja valores POR ACEPTAR,
 * y la consulta de un distribuidor trae su scorecard según quién mira. Cerebro de prueba en carpeta temporal.
 * Uso: npx tsx scripts/test-scorecard-agent.ts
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
payment_terms: 30 días de crédito comercial
---
# Morgan Williams
`;

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scorecard-agent-'));
  const vault = path.join(root, 'vault'); fs.mkdirSync(path.join(vault, '02-External-Clients'), { recursive: true });
  fs.writeFileSync(path.join(vault, '02-External-Clients', 'Distributor - Morgan Williams.md'), MW);
  process.env.SMJ_VAULT_PATH = vault; process.env.SCORECARD_DIR = path.join(root, 'sc'); process.env.LOCAL_ACCOUNTS_FILE = path.join(root, 'accounts.json');
  process.chdir(root);
  const O = await import('../src/lib/cerebro/ops');
  const D = await import('../src/lib/scorecardStore');
  const Lens = await import('../src/lib/brainLens');
  const slug = 'morgan-williams-international-inc'; const hb = { id: 'u-hb', name: 'HB' };
  D.updateDistributor(slug, { brainId: 'dist-morgan-williams', owner: hb, responsible: hb, paymentTerms: 30 }, hb);

  // A. La operación
  const op = { name: 'calificar_distribuidor', args: { distribuidor: 'dist-morgan-williams', mes: '2026-11', valores: { vol: 96, 'días de pago': 38, nada: 3 }, nota: 'Correo de Jenna 9-nov' } };
  t('A1 está en el menú como herramienta con valores de tipo objeto', O.toolDefs().some(d => d.function.name === 'calificar_distribuidor' && (d.function.parameters as any).properties.valores.type === 'object'));
  t('A2 se valida', O.validateOp(op) === null, String(O.validateOp(op)));
  t('A3 por nombre también', O.validateOp({ ...op, args: { ...op.args, distribuidor: 'Morgan Williams' } }) === null);
  t('A4 distribuidor que no está', /no está en el scorecard/.test(String(O.validateOp({ ...op, args: { ...op.args, distribuidor: 'Nadie' } }))));
  t('A5 mes mal escrito', /AAAA-MM/.test(String(O.validateOp({ ...op, args: { ...op.args, mes: 'noviembre' } }))));
  t('A6 sin valores conocidos', /valores/.test(String(O.validateOp({ ...op, args: { ...op.args, valores: { nada: 1 } } }))));
  t('A7 valores como texto también', O.scorecardValues('{"vol": 97}')[0]?.v === 97 && O.scorecardValues('vol: 95, oos: 4')[1]?.kpi === 'oos');
  t('A8 se describe en palabras', /Morgan Williams.*vol 96.*pay 38.*por aceptar/.test(O.describeOp(op)), O.describeOp(op));
  t('A9 cuenta como cifras (Ajustes decide si espera)', O.kindOf(op) === 'cifras');
  const msg = O.executeOp(op);
  const b = D.getBook(slug);
  t('A10 deja los valores POR ACEPTAR, con la nota', /2 valores propuestos/.test(msg) && b.months['2026-11'].pending?.vol?.v === 96 && b.months['2026-11'].pending?.pay?.v === 38 && b.months['2026-11'].pending?.vol?.note === 'Correo de Jenna 9-nov' && !b.months['2026-11'].values.vol, msg);
  t('A11 no toca fichas', fs.readFileSync(path.join(vault, '02-External-Clients', 'Distributor - Morgan Williams.md'), 'utf8') === MW);

  // B. Resumen según quién mira
  D.acceptPending(slug, '2026-11', null, hb);
  D.setValues(slug, '2026-10', [{ kpi: 'vol', v: 90 }], hb); D.closeMonth(slug, '2026-10', hb);
  const node = { id: 'dist-morgan-williams', title: 'Distributor: Morgan Williams (Canada)' };
  const own = D.summaryForNode(node, { id: 'u-hb' });
  t('B1 quien lo lleva ve el último mes con nota', own?.month === '2026-11' && own?.score != null && own?.prev === '2026-10' && own.url === `/scorecard?d=${slug}`, JSON.stringify(own));
  const other = D.summaryForNode(node, { id: 'u-otro', role: 'Miembro' });
  t('B2 otra persona solo ve lo cerrado', other?.month === '2026-10' && other.pending === 0);
  t('B3 un agente sin persona, igual', D.summaryForNode(node, null)?.month === '2026-10');
  t('B4 gerencia ve el último', D.summaryForNode(node, { id: 'u-x', role: 'Gerente' })?.month === '2026-11');
  t('B5 una ficha que no está en el scorecard', D.summaryForNode({ id: 'dist-x', title: 'Distributor: Nobody' }, null) === null);

  // C. La consulta del Cerebro («¿cómo va Morgan Williams?»)
  const r: any = Lens.dossier({ q: 'Morgan Williams' });
  t('C1 la respuesta trae el scorecard', r.ok && Array.isArray(r.scorecard) && r.scorecard[0]?.month === '2026-10' && /Scorecard 2026-10: /.test(r.answer), JSON.stringify({ a: r.answer, s: r.scorecard }));

  console.log(`\n${ok} bien, ${bad} mal`);
  fs.rmSync(root, { recursive: true, force: true });
  if (bad) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });
