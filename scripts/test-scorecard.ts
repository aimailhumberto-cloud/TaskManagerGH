/**
 * Distributor Scorecard: calificación, matemática nueva (lo que falta cuenta cero, frecuencias, causa SMJ, bonos),
 * nota del original como referencia, promedio ponderado por volumen, permisos y guardado en carpeta temporal.
 * No toca el vault. Uso: npx tsx scripts/test-scorecard.ts
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

let ok = 0, bad = 0;
const t = (n: string, c: boolean, extra = '') => { c ? ok++ : (bad++, console.log('✗', n, extra)); };

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scorecard-'));
  process.env.SCORECARD_DIR = path.join(root, 'sc'); process.chdir(root);
  const S = await import('../src/lib/scorecard');
  const D = await import('../src/lib/scorecardStore');
  const hb = { id: 'local-1', name: 'HB' };
  const k = (id: string) => S.SMJ.kpis.find(x => x.id === id)!;

  // A. Fórmulas
  t('A1 la fórmula SMJ suma 100 y tiene 20 indicadores', S.SMJ.kpis.reduce((a, x) => a + x.w, 0) === 100 && S.SMJ.kpis.length === 20);
  t('A2 cada grupo suma su peso', S.SMJ.groups.every(g => S.SMJ.kpis.filter(x => x.group === g.id).reduce((a, x) => a + x.w, 0) === g.w));
  t('A3 el original suma 100 con 11 indicadores', S.ORIGINAL.kpis.reduce((a, x) => a + x.w, 0) === 100 && S.ORIGINAL.kpis.length === 11);
  t('A4 los id compartidos significan lo mismo', ['vol', 'yoy', 'sku', 'nd', 'oos', 'fc', 'pog', 'promo', 'rep', 'claim'].every(id => S.SMJ.kpis.some(x => x.id === id) && S.ORIGINAL.kpis.some(x => x.id === id)));
  t('A5 lo que no está en el borrador pesa 46 (38 nuevos + 8 de días de atraso, que sale del plazo)', S.SMJ.kpis.filter(x => !S.ORIGINAL.kpis.some(o => o.id === x.id)).reduce((a, x) => a + x.w, 0) === 46);

  // B. Letras
  t('B1 más es mejor', S.grade(k('vol'), 100) === 'A' && S.grade(k('vol'), 94.9) === 'C' && S.grade(k('vol'), 79) === 'F');
  t('B2 menos es mejor', S.grade(k('oos'), 3) === 'A' && S.grade(k('oos'), 5.1) === 'C' && S.grade(k('oos'), 13) === 'F');
  t('B3 rango (inventario 30–60 días)', S.grade(k('invdays'), 45) === 'A' && S.grade(k('invdays'), 65) === 'B' && S.grade(k('invdays'), 12) === 'C' && S.grade(k('invdays'), 100) === 'F');
  t('B4 vacío no tiene letra', S.grade(k('vol'), null) === null && S.grade(k('vol'), NaN) === null);
  t('B5 letra de la nota', S.letter(85) === 'A' && S.letter(84.9) === 'B' && S.letter(39) === 'F' && S.letter(null) === null);

  // C. Matemática nueva
  const cell = (v: number, src: any = 'manual') => ({ v, src, by: 'HB', at: '2026-11-01T00:00:00Z' });
  const allA: any = {}; for (const x of S.ORIGINAL.kpis) allA[x.id] = cell(x.dir === 'hi' ? x.t[0] + 1 : Math.max(0, x.t[0] - 0.5), 'original');
  const book: any = { slug: 'x', months: { '2026-10': { values: allA } } };
  const smj = S.scoreMonth(book, '2026-10', S.SMJ, { paymentTerms: 30 });
  t('C1 con A en las 11 del original y el plazo de pago conocido, la fórmula SMJ da 62 (lo nuevo cuenta cero)', smj.score === 62 && smj.grade === 'C', String(smj.score));
  const sinPlazo = S.scoreMonth(book, '2026-10');
  t('C1b sin el plazo de pago, los días de atraso también cuentan cero: 54', sinPlazo.score === 54 && sinPlazo.grade === 'D', String(sinPlazo.score));
  const orig = S.scoreMonth(book, '2026-10', S.ORIGINAL);
  t('C2 la nota del original (referencia) da 100', orig.score === 100 && orig.grade === 'A', String(orig.score));
  t('C3 lo que falta queda marcado', smj.kpis.filter(r => r.missing).length === 9 && sinPlazo.kpis.filter(r => r.missing).length === 10, String(smj.kpis.filter(r => r.missing).length));
  t('C4 un mes vacío no saca cero: queda sin nota', S.scoreMonth(book, '2026-11').score === null);
  const one: any = { slug: 'y', months: { '2026-11': { values: { vol: cell(120) } } } };
  t('C5 un solo indicador en A no da 100 (da 12)', S.scoreMonth(one, '2026-11').score === 12);
  t('C6 el original con un solo indicador sí da 100 (por eso se cambió)', S.scoreMonth(one, '2026-11', S.ORIGINAL).score === 100);

  // D. Frecuencias
  const fq: any = { slug: 'z', months: { '2026-01': { values: { sku: cell(95), oos: cell(2), survey: cell(90) } }, '2026-02': { values: { vol: cell(100) } }, '2026-04': { values: { vol: cell(100) } }, '2026-05': { values: { vol: cell(100) } } } };
  t('D1 trimestral vale en su trimestre', S.effective(fq, k('sku'), '2026-03').v === 95 && S.effective(fq, k('sku'), '2026-03').carried);
  t('D2 trimestral no pasa al trimestre siguiente', S.effective(fq, k('sku'), '2026-04').v === null);
  t('D3 auditoría vale 3 meses', S.effective(fq, k('oos'), '2026-03').v === 2 && S.effective(fq, k('oos'), '2026-04').v === null);
  t('D4 semestral vale 6 meses', S.effective(fq, k('survey'), '2026-06').v === 90 && S.effective(fq, k('survey'), '2026-07').v === null);
  t('D5 mensual no se arrastra', S.effective(fq, k('vol'), '2026-03').v === null);

  // E. Causa SMJ, bonos, días de atraso
  const ce: any = { slug: 'w', months: { '2026-11': { values: { vol: cell(50) }, causes: { vol: 'Late shipment from SMJ' } } } };
  const cs = S.scoreMonth(ce, '2026-11');
  t('E1 causa SMJ: el indicador no cuenta', cs.score === 0 && cs.kpis.find(r => r.k.id === 'vol')!.cause === 'Late shipment from SMJ');
  const ce2: any = { slug: 'w', months: { '2026-11': { values: { vol: cell(120), yoy: cell(20) }, causes: { sellout: 'x' } } } };
  t('E2 causa SMJ saca su peso del total', S.scoreMonth(ce2, '2026-11').score === S.round1(17 / 92 * 100), String(S.scoreMonth(ce2, '2026-11').score));
  const bo: any = { slug: 'v', months: { '2026-11': { values: { vol: cell(120) }, bonus: { pts: 9, reason: 'Launch', by: 'HB', at: '' } } } };
  t('E3 bono tope +5', S.scoreMonth(bo, '2026-11').score === 17 && S.scoreMonth(bo, '2026-11').bonus === 5);
  const pay: any = { slug: 'u', months: { '2026-11': { values: { pay: cell(38, 'original') } } } };
  t('E4 días de atraso salen de días de pago menos el plazo', S.effective(pay, k('paylate'), '2026-11', { paymentTerms: 30 }).v === 8 && S.effective(pay, k('paylate'), '2026-11', { paymentTerms: 30 }).derived);
  t('E5 sin plazo no se inventa el atraso', S.effective(pay, k('paylate'), '2026-11', { paymentTerms: null }).v === null);

  // F. Tendencia, foco, ponderado
  const tr: any = { slug: 't', months: { '2026-09': { values: { vol: cell(100) } }, '2026-11': { values: { vol: cell(100), yoy: cell(10) } } } };
  const td = S.trend(tr, '2026-11');
  t('F1 la tendencia compara con el último mes con nota', td.prev === '2026-09' && td.delta === 5);
  const fo = S.focus(S.scoreMonth(tr, '2026-11'));
  t('F2 el foco empieza por lo que más resta', fo.length === 3 && fo[0].k.id === 'sellout' && fo[0].reason === 'missing', fo.map(x => x.k.id).join());
  const w = S.weighted([{ score: 80, volume: 340348 }, { score: 50, volume: 62471 }, { score: null, volume: 1000 }]);
  t('F3 ponderado por volumen (Lumnat 80 y Ram\'s 50 da 75.3)', w.score === 75.3 && w.scored === 2 && w.total === 3, String(w.score));
  t('F4 sin volumen, promedio simple', S.weighted([{ score: 80, volume: 0 }, { score: 60, volume: 0 }]).score === 70);
  t('F5 promedio del año con meses con nota', S.periodScore(tr, S.ytdMonths('2026-11')).months === 2);

  // G. Permisos
  const who = (o: any) => ({ id: 'local-2', name: 'Ana', role: 'Miembro', canWrite: true, manager: false, top: false, teams: [], ...o });
  const dist: any = { owner: { id: 'local-2', name: 'Ana' }, responsible: null };
  t('G1 el dueño edita lo suyo', S.canEditDistributor(who({}), dist));
  t('G2 otra persona no', !S.canEditDistributor(who({ id: 'local-3' }), dist));
  t('G3 gerencia edita todo y ve la compañía', S.canEditDistributor(who({ id: 'local-9', manager: true }), dist) && S.canSeeCompany(who({ manager: true })));
  t('G4 solo lectura no edita', !S.canEditDistributor(who({ canWrite: false }), dist));

  // H. Guardado
  const list = D.listDistributors();
  t('H1 precarga los 10 del original, sin dueño', list.length === 10 && list.every(d => d.source === 'original' && !d.owner) && list[0].volume['2026'] === 340348);
  t('H2 regiones del original por confirmar', D.listRegions().length === 3 && D.listRegions().every(r => !r.confirmed));
  t('H3 la precarga no se repite', D.listDistributors().length === 10);
  const mw = 'morgan-williams-international-inc';
  D.setValues(mw, '2026-11', [{ kpi: 'vol', v: '96,5 %' }, { kpi: 'oos', v: 4, note: 'From Store check' }, { kpi: 'nada', v: 1 }], hb);
  let b = D.getBook(mw);
  t('H4 guarda valores con coma y %, ignora indicadores desconocidos', b.months['2026-11'].values.vol.v === 96.5 && !b.months['2026-11'].values.nada && b.months['2026-11'].values.oos.note === 'From Store check');
  let err = ''; try { D.setValues(mw, '2026-11', [{ kpi: 'vol', v: 'abc' }], hb); } catch (e: any) { err = e.message; }
  t('H5 rechaza lo que no es número', /not a number/.test(err) && D.getBook(mw).months['2026-11'].values.vol.v === 96.5);
  D.setValues(mw, '2026-11', [{ kpi: 'oos', v: '' }], hb);
  t('H6 vacío con nota guarda la nota sin valor', D.getBook(mw).months['2026-11'].values.oos?.v === null);
  D.setValues(mw, '2026-11', [{ kpi: 'oos', v: '', note: '' }], hb);
  t('H7 vacío sin nota borra', !D.getBook(mw).months['2026-11'].values.oos);
  D.setCause(mw, '2026-11', 'sellout', 'No data from SMJ system', hb);
  D.setBonus(mw, '2026-11', 3, 'Great launch', hb);
  b = D.getBook(mw);
  t('H8 causa y bono quedan guardados', b.months['2026-11'].causes?.sellout === 'No data from SMJ system' && b.months['2026-11'].bonus?.pts === 3);
  err = ''; try { D.setBonus(mw, '2026-11', 2, '', hb); } catch (e: any) { err = e.message; }
  t('H9 bono sin motivo se rechaza', /reason/.test(err));
  D.setValues(mw, '2026-11', [{ kpi: 'fc', v: 88 }], hb, 'brain', 'pending');
  err = ''; try { D.closeMonth(mw, '2026-11', hb); } catch (e: any) { err = e.message; }
  t('H10 no se cierra con valores por aceptar', /Accept/.test(err));
  t('H11 lo pendiente no cuenta en la nota', S.scoreMonth(D.getBook(mw), '2026-11').kpis.find(r => r.k.id === 'fc')!.missing);
  D.setValues(mw, '2026-11', [{ kpi: 'fc', v: 88 }], hb, 'manual', 'ok');
  D.closeMonth(mw, '2026-11', hb);
  err = ''; try { D.setValues(mw, '2026-11', [{ kpi: 'vol', v: 90 }], hb); } catch (e: any) { err = e.message; }
  t('H12 un mes cerrado no se cambia', /closed/.test(err) && D.getBook(mw).months['2026-11'].closed?.formula === 'smj@1');
  D.reopenMonth(mw, '2026-11', hb); D.setValues(mw, '2026-11', [{ kpi: 'vol', v: 90 }], hb);
  t('H13 reabrir permite cambiar', D.getBook(mw).months['2026-11'].values.vol.v === 90);
  const logs = D.readLog(mw);
  t('H14 el historial guarda quién, qué y de dónde', logs.length >= 8 && logs.some(l => l.action === 'value' && l.kpi === 'vol' && l.from === 96.5 && l.to === 90 && l.by === 'HB') && logs.some(l => l.src === 'brain'));
  const nd = D.createDistributor({ name: 'MEDIMEX', country: 'Panama', region: 'Central America' }, hb);
  t('H15 crear distribuidor: queda a nombre de quien lo crea', nd.slug === 'medimex' && nd.owner?.id === 'local-1' && nd.source === 'created' && D.listDistributors().length === 11);
  err = ''; try { D.createDistributor({ name: 'medimex' }, hb); } catch (e: any) { err = e.message; }
  t('H16 no se duplica', /already exists/.test(err));
  D.updateDistributor(mw, { owner: hb, responsible: hb, paymentTerms: '30', volume: { year: 2026, qty: '235767' } }, hb);
  const mwd = D.getDistributor(mw)!;
  t('H17 asignar y datos', mwd.owner?.name === 'HB' && mwd.paymentTerms === 30 && mwd.volume['2026'] === 235767 && D.readLog(mw)[0].action === 'assign');
  D.addRegion('North America');
  t('H18 confirmar una región existente', D.listRegions().find(r => r.name === 'North America')!.confirmed && D.listRegions().length === 3);
  t('H19 un slug raro no lee archivos', D.getDistributor('../../etc') === null);
  t('H20 nada se escribe dentro del vault', !fs.existsSync(path.join(root, 'vault')));

  console.log(`\n${ok} bien, ${bad} mal`);
  fs.rmSync(root, { recursive: true, force: true });
  if (bad) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });
