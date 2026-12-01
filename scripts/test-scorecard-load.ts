/**
 * Carga fácil del scorecard: encabezados, meses, pegado, Excel de ida y vuelta, la línea para el Cerebro, vista previa,
 * propuestas por aceptar y el modelo (con un servidor falso, sin gastar). Carpeta temporal; no toca el vault.
 * Uso: npx tsx scripts/test-scorecard-load.ts
 */
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';

let ok = 0, bad = 0;
const t = (n: string, c: boolean, extra = '') => { c ? ok++ : (bad++, console.log('✗', n, extra)); };

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scorecard-load-'));
  process.env.SCORECARD_DIR = path.join(root, 'sc'); process.chdir(root);
  const S = await import('../src/lib/scorecard');
  const D = await import('../src/lib/scorecardStore');
  const Ld = await import('../src/lib/scorecardLoad');
  const X = await import('../src/lib/xlsx');
  const hb = { id: 'u-hb', name: 'HB' };
  const owner = { id: 'u-hb', name: 'HB', role: 'Owner', canWrite: true, manager: true, top: true, teams: [] };
  const member = { id: 'u-ana', name: 'Ana', role: 'Miembro', canWrite: true, manager: false, top: false, teams: [] };
  const list = D.listDistributors();
  const MW = 'morgan-williams-international-inc';

  // A. Encabezados → indicador
  const h: [string, string | null][] = [
    ['Volume vs target, YTD (%) [vol]', 'vol'], ['Volumen vs meta', 'vol'], ['Días de pago', 'pay'], ['Payment days', 'pay'], ['Days late', 'paylate'],
    ['Agotados', 'oos'], ['Out of stock rate (%)', 'oos'], ['Sell-out', 'sellout'], ['Inventory days', 'invdays'], ['Días de inventario', 'invdays'],
    ['Numeric distribution', 'nd'], ['NND', 'nd'], ['Reclamos', 'claim'], ['Forecast accuracy', 'fc'], ['Back orders', 'backorders'],
    ['Encuesta de servicio', 'survey'], ['Trade fund', 'tradefund'], ['Cases', null], ['Distributor', null], ['Metric tons', null],
  ];
  for (const [hh, want] of h) t(`A ${hh} → ${want}`, Ld.kpiFrom(hh) === want, String(Ld.kpiFrom(hh)));

  // B. Meses
  const m: [string, string | null][] = [['2026-11', '2026-11'], ['2026-11-01', '2026-11'], ['11/2026', '2026-11'], ['Nov 2026', '2026-11'], ['noviembre 2026', '2026-11'], ['Nov-26', '2026-11'], ['nov', '2026-11'], ['2026 nov', '2026-11'], ['Sept 2026', '2026-09'], ['xyz', null], ['2026-13', null]];
  for (const [x, want] of m) t(`B ${x} → ${want}`, Ld.parseMonth(x, 2026) === want, String(Ld.parseMonth(x, 2026)));
  t('B monthIn encuentra el mes en una frase', Ld.monthIn('octubre: 96% de la meta', 2026) === '2026-10' && Ld.monthIn('may we load this', 2026) === null);

  // C. Pegado y CSV
  t('C1 tabulado (pegado de Excel)', JSON.stringify(Ld.parseDelimited('Distributor\tVolume\nLumnat\t96%\n')) === JSON.stringify([['Distributor', 'Volume'], ['Lumnat', '96%']]));
  t('C2 CSV con comillas', JSON.stringify(Ld.parseDelimited('"Geo F. Huggins & Co., Ltd",92\n')) === JSON.stringify([['Geo F. Huggins & Co., Ltd', '92']]));
  t('C3 punto y coma (Excel en español)', Ld.parseDelimited('Distribuidor;Agotados\nLumnat;4,5\n')[1][1] === '4,5');

  // D. Tabla ancha y larga
  const wide = [['Distribuidor', 'Mes', 'Volumen vs meta', 'Días de pago', 'Agotados', 'Notas'], ['Morgan Williams', 'Nov 2026', '96.5%', '38', '4', 'ok'], ['Lumnat', '2026-11', '92', '', 'abc', ''], ['Nadie SA', '2026-11', '90', '', '', '']];
  const L1 = Ld.detectLayout(wide);
  t('D1 detecta columnas', L1.mode === 'wide' && L1.columns[0].target === 'distributor' && L1.columns[1].target === 'month' && L1.columns[2].target === 'kpi:vol' && L1.columns[3].target === 'kpi:pay' && L1.columns[5].target === 'ignore');
  const T1 = Ld.tableItems(wide, L1, { year: 2026 }, list);
  t('D2 valores por distribuidor y mes', T1.items.length === 4 && T1.items.some(i => i.slug === MW && i.kpi === 'vol' && i.v === 96.5 && i.ym === '2026-11') && T1.items.some(i => i.slug === 'lumnat-distributors-ltd' && i.kpi === 'vol' && i.v === 92), JSON.stringify(T1.items));
  t('D3 avisa lo que no entiende', T1.problems.some(p => /abc/.test(p.text)) && T1.problems.some(p => /Nadie SA/.test(p.text)));
  const long = [['KPI', 'Value'], ['Volume vs target', '101'], ['Payment days', '33'], ['Something else', '5']];
  const L2 = Ld.detectLayout(long);
  const T2 = Ld.tableItems(long, L2, { slug: MW, ym: '2026-11', year: 2026 }, list);
  t('D4 una fila por indicador, con el distribuidor de la página', L2.mode === 'long' && T2.items.length === 2 && T2.items[0].kpi === 'vol' && T2.items[0].v === 101 && T2.problems.length === 1, JSON.stringify({ L2, T2 }));
  const L3 = Ld.detectLayout(wide, { '5': 'kpi:claim' });
  t('D5 una columna se puede reasignar a mano', L3.columns[5].target === 'kpi:claim');

  // E. La línea para el Cerebro
  const p1 = Ld.parseLine('noviembre: 96% de la meta, paga a 38 días, corrige reclamos a 1.5', { year: 2026 });
  t('E1 entiende la frase de HB', p1.ym === '2026-11' && p1.items.find(i => i.kpi === 'vol')?.v === 96 && p1.items.find(i => i.kpi === 'pay')?.v === 38 && p1.items.find(i => i.kpi === 'claim')?.v === 1.5 && !p1.leftovers.length, JSON.stringify(p1));
  const p2 = Ld.parseLine('sell-out 7 y inventario 45 días; agotados 4%', { year: 2026, ym: '2026-10' });
  t('E2 varias cosas, mes de contexto', p2.ym === '2026-10' && p2.items.length === 3 && p2.items.find(i => i.kpi === 'invdays')?.v === 45, JSON.stringify(p2));
  const p3 = Ld.parseLine('volumen 96 vs meta 100, algo raro 5', { year: 2026, ym: '2026-11' });
  t('E3 lo dudoso queda para el modelo', p3.leftovers.length === 2 && p3.items.length === 0, JSON.stringify(p3));

  // F. Vista previa
  D.setValues(MW, '2026-11', [{ kpi: 'vol', v: 90 }, { kpi: 'pay', v: 38 }], hb);
  const items = [...T1.items, { row: 9, slug: MW, name: 'MW', ym: '2026-11', kpi: 'vol', v: 250000, raw: '250000' }];
  const pv = Ld.previewItems(items, owner, list, D.getBook);
  t('F1 muestra antes y después, y lo que ya estaba igual', pv.changes.some(c => c.kpi === 'vol' && c.from === 90 && c.to === 96.5) && pv.unchanged === 1, JSON.stringify(pv));
  t('F2 un porcentaje enorme es una cantidad: no entra', pv.problems.some(p => /looks like an amount/.test(p.text)) && !pv.changes.some(c => c.to === 250000));
  t('F3 sin permiso no entra', Ld.previewItems(T1.items, member, list, D.getBook).changes.length === 0 && Ld.previewItems(T1.items, member, list, D.getBook).problems.some(p => /can’t change/.test(p.text)));
  D.setValues('lumnat-distributors-ltd', '2026-11', [{ kpi: 'fc', v: 80 }], hb); D.closeMonth('lumnat-distributors-ltd', '2026-11', hb);
  t('F4 mes cerrado no entra', Ld.previewItems(T1.items, owner, list, D.getBook).problems.some(p => /closed/.test(p.text)));
  const r = Ld.applyChanges(pv.changes, hb, 'file', D.setValues);
  t('F5 guarda lo de la vista previa; un mes que se cerró entretanto se salta y se avisa', r.saved === pv.changes.filter(c => c.slug !== 'lumnat-distributors-ltd').length && r.failed.some(f => /closed/.test(f.text)) && D.getBook(MW).months['2026-11'].values.vol.v === 96.5 && D.getBook(MW).months['2026-11'].values.vol.src === 'file');

  // G. Plantilla de ida y vuelta (con la franja de arriba, el logo y los estilos)
  const now = new Date('2026-12-01T15:00:00Z');
  const buf = X.writeXlsx(Ld.templateSheets(list, '2026-11', D.getBook, { now, for: 'HB' }));
  const rows = X.readXlsx(buf); const L0 = Ld.detectLayout(rows); const H = L0.headerRow; const hdr = rows[H] || [];
  t('G1 la plantilla trae lo cargado, con la tabla debajo de la franja', H === 4 && /Distributor Scorecard/.test(rows[0].join(' ')) && /November 2026/.test(rows[1].join(' ')) && /prepared for HB/.test(rows[1].join(' ')) && /1 Dec 2026/.test(rows[2].join(' '))
    && hdr.includes('Volume vs target, YTD (%) [vol]') && rows.some(rw => rw[0] === 'Morgan Williams International Inc' && rw.includes('96.5')), JSON.stringify(rows.slice(0, 6)));
  const parts = X.xlsxParts(buf); const sheet1 = parts.get('xl/worksheets/sheet1.xml')!.toString('utf8');
  t('G1b el logo va adentro (dibujo, imagen y tipos)', parts.has('xl/media/image1.png') && X.pngSize(parts.get('xl/media/image1.png')) !== null && parts.has('xl/drawings/drawing1.xml') && /<drawing r:id="rId1"\/>/.test(sheet1) && /Extension="png"/.test(parts.get('[Content_Types].xml')!.toString()));
  t('G1c sin cuadrícula, encabezado y distribuidor fijos, ayuda en cada indicador', /showGridLines="0"/.test(sheet1) && /xSplit="2" ySplit="5" topLeftCell="C6"/.test(sheet1) && (sheet1.match(/<dataValidation\b/g) || []).length === 21);
  rows[H + 1][hdr.indexOf('Sell-out vs last year (%) [sellout]')] = '7';
  rows[H + 2][hdr.indexOf('Inventory days at distributor (days) [invdays]')] = '45';
  const back = X.readXlsx(X.writeXlsx([{ name: 'S', rows }]));
  const L4 = Ld.detectLayout(back); const T4 = Ld.tableItems(back, L4, { year: 2026 }, list);
  t('G2 se sube llena y la app sabe qué es cada columna', L4.headerRow === H && L4.columns.filter(c => c.target.startsWith('kpi:')).length === 21 && T4.items.some(i => i.kpi === 'sellout' && i.v === 7) && T4.items.some(i => i.kpi === 'invdays' && i.v === 45) && !T4.problems.length, String(L4.columns.filter(c => c.target.startsWith('kpi:')).length));
  // Todos los indicadores de dos distribuidores, cada uno con su número: vuelven al distribuidor, mes e indicador correctos.
  const ks = [...S.SMJ.kpis, Ld.kpiOf('pay')!];
  const SX = 'satex-agencies-bv', PR = 'prime-distributors-ltd';
  D.setValues(SX, '2026-08', ks.map((k, i) => ({ kpi: k.id, v: 10 + i })), hb); D.setValues(PR, '2026-08', ks.map((k, i) => ({ kpi: k.id, v: 50.5 + i })), hb);
  const fullBuf = X.writeXlsx(Ld.templateSheets(list, '2026-08', D.getBook, { now }));
  const full = X.readXlsx(fullBuf); const L6 = Ld.detectLayout(full); const T6 = Ld.tableItems(full, L6, { year: 2026 }, list);
  const want6 = ks.flatMap((k, i) => [{ slug: SX, kpi: k.id, v: 10 + i }, { slug: PR, kpi: k.id, v: 50.5 + i }]);
  t('G2b ida y vuelta de la plantilla con estilos: cada valor vuelve a su lugar', T6.items.length === want6.length && want6.every(w => T6.items.some(i => i.slug === w.slug && i.kpi === w.kpi && i.v === w.v && i.ym === '2026-08')) && !T6.problems.length, JSON.stringify({ n: T6.items.length, p: T6.problems.slice(0, 3) }));
  t('G2c encabezados exactos «Nombre (unidad) [id]», uno por indicador', ks.every(k => full[L6.headerRow].filter(h => h === Ld.headerOf(k)).length === 1));
  // Como la guarda Excel: textos compartidos y una fila vacía con alto propio escrita como <row …/>.
  const p7 = X.xlsxParts(fullBuf); const sst: string[] = [];
  let sx7 = p7.get('xl/worksheets/sheet1.xml')!.toString('utf8').replace(/<c r="([A-Z]+\d+)" t="inlineStr"((?: s="\d+")?)><is><t xml:space="preserve">([\s\S]*?)<\/t><\/is><\/c>/g, (_m, r, s, txt) => { sst.push(txt); return `<c r="${r}"${s} t="s"><v>${sst.length - 1}</v></c>`; });
  sx7 = sx7.replace(/<row r="4"[^>]*>[\s\S]*?<\/row>/, '<row r="4" spans="1:23" ht="22" customHeight="1"/>').replace(/<row r="(\d+)"/g, '<row r="$1" spans="1:23"');
  p7.set('xl/worksheets/sheet1.xml', Buffer.from(sx7)); p7.set('xl/sharedStrings.xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sst.length}" uniqueCount="${sst.length}">${sst.map(s => `<si><t xml:space="preserve">${s}</t></si>`).join('')}</sst>`));
  const ex = X.readXlsx(X.xlsxFromParts(p7)); const L7 = Ld.detectLayout(ex); const T7 = Ld.tableItems(ex, L7, { year: 2026 }, list);
  t('G2d guardada por Excel (textos compartidos, fila vacía <row/>) se lee igual', sst.length > 20 && !ex[3].length && L7.headerRow === 4 && T7.items.length === want6.length && !T7.problems.length, JSON.stringify({ h: L7.headerRow, n: T7.items.length, r3: ex[3] }));
  const noLogo = X.xlsxParts(X.writeXlsx(Ld.templateSheets(list, '2026-08', D.getBook, { now, logo: null })));
  t('G2e sin logo: sin dibujo, y la tabla igual', ![...noLogo.keys()].some(n => /drawing|media/.test(n)) && Ld.detectLayout(X.readXlsx(X.writeXlsx(Ld.templateSheets(list, '2026-08', D.getBook, { logo: null })))).headerRow === 4);

  // Plantilla del distribuidor: lo que reporta él (fuente «distributor» en la fórmula SMJ), 12 meses, con la explicación arriba.
  const dks = Ld.distributorKpis(); const SF = 'sunfoods-enterprises';
  const dt = X.readXlsx(X.writeXlsx(Ld.distributorTemplate(D.getDistributor(MW)!, 2026, D.getBook(MW), { now }))); const L5 = Ld.detectLayout(dt);
  t('G3 plantilla del distribuidor: todos los suyos y 12 meses', dks.length >= 3 && dks.every(k => k.source === 'distributor') && dks.length === S.SMJ.kpis.filter(k => k.source === 'distributor').length
    && L5.headerRow === 7 && L5.columns.filter(c => c.target.startsWith('kpi:')).map(c => c.target.slice(4)).join() === dks.map(k => k.id).join() && dt.length === 20 && dt[18][1] === 'Nov 2026', JSON.stringify({ h: L5.headerRow, n: dt.length }));
  const flat = dt.flat().join('\n');
  t('G3b dice qué es cada dato, en qué unidad, cómo se califica y cómo devolverla', dks.every(k => flat.includes(k.desc) && flat.includes(S.scaleText(k))) && /Percent, as a number/.test(flat) && /Number of days/.test(flat) && /Email it back/.test(flat) && /Monthly report 2026/.test(flat));
  for (let m = 1; m <= 12; m++) D.setValues(SF, `2026-${String(m).padStart(2, '0')}`, dks.map((k, i) => ({ kpi: k.id, v: m * 10 + i })), hb);
  const sf = X.readXlsx(X.writeXlsx(Ld.distributorTemplate(D.getDistributor(SF)!, 2026, D.getBook(SF), { now })));
  const T8 = Ld.tableItems(sf, Ld.detectLayout(sf), { year: 2026 }, list); const T9 = Ld.tableItems(sf, Ld.detectLayout(sf), { slug: SF, year: 2026 }, list);
  const ok8 = (T: typeof T8) => T.items.length === 12 * dks.length && !T.problems.length && T.items.every(i => i.slug === SF && i.v === Number(i.ym!.slice(5)) * 10 + dks.findIndex(k => k.id === i.kpi));
  t('G3c ida y vuelta del distribuidor: cada mes y cada dato en su lugar (también desde su página)', ok8(T8) && ok8(T9), JSON.stringify({ n: T8.items.length, p: T8.problems.slice(0, 3) }));

  // H. Columnas recordadas
  Ld.rememberMapping(L1.signature, { '5': 'kpi:claim', '9': 'nada' as any });
  t('H1 recuerda la columna elegida', Ld.rememberedMapping(L1.signature)?.['5'] === 'kpi:claim' && !Ld.rememberedMapping(L1.signature)?.['9']);

  // I. Propuestas por aceptar
  D.setValues(MW, '2026-11', [{ kpi: 'fc', v: 88, note: 'From Jenna’s email' }, { kpi: 'vol', v: 96.5 }], { id: 'agent', name: 'Lumen' }, 'agent', 'pending');
  let b = D.getBook(MW);
  t('I1 lo propuesto queda aparte y no cuenta', b.months['2026-11'].pending?.fc?.v === 88 && !b.months['2026-11'].values.fc && S.scoreMonth(b, '2026-11').kpis.find(k => k.k.id === 'fc')!.missing);
  t('I2 proponer el mismo valor que ya está no molesta', !b.months['2026-11'].pending?.vol);
  t('I3 cuenta como por aceptar', S.scoreMonth(b, '2026-11').pendingCount === 1 && D.alertsFor(owner, new Date('2026-12-05')).toAccept >= 0);
  const acc = D.acceptPending(MW, '2026-11', ['fc'], hb);
  b = D.getBook(MW);
  t('I4 aceptar la pasa a contar, con quién la propuso y quién la aceptó', acc.accepted === 1 && b.months['2026-11'].values.fc.v === 88 && b.months['2026-11'].values.fc.src === 'agent' && /accepted by HB/.test(b.months['2026-11'].values.fc.note || '') && !b.months['2026-11'].pending);
  D.setValues(MW, '2026-11', [{ kpi: 'oos', v: 9 }], { id: 'agent', name: 'Lumen' }, 'agent', 'pending');
  t('I5 rechazar la borra sin tocar lo que ya estaba', D.rejectPending(MW, '2026-11', null, hb).rejected === 1 && D.getBook(MW).months['2026-11'].values.oos.v === 4 && !D.getBook(MW).months['2026-11'].pending);
  D.setValues(MW, '2026-11', [{ kpi: 'claim', v: 3 }], { id: 'agent', name: 'Lumen' }, 'agent', 'pending');
  D.setValues(MW, '2026-11', [{ kpi: 'claim', v: 1.2 }], hb);
  t('I6 si una persona escribe el valor, la propuesta se descarta', D.getBook(MW).months['2026-11'].values.claim.v === 1.2 && !D.getBook(MW).months['2026-11'].pending);
  t('I7 el historial lo cuenta', D.readLog(MW).some(l => l.action === 'propose') && D.readLog(MW).some(l => l.action === 'accept') && D.readLog(MW).some(l => l.action === 'reject'));

  // K. Banco de mensajes: lo que se entiende por palabras tiene que salir bien; lo dudoso no se adivina (va al modelo).
  const Bk = await import('../src/lib/scorecardBank');
  for (const c of Bk.BANK) {
    const p = Ld.parseLine(c.text, { year: 2026, ym: c.ym });
    if (c.via === 'palabras') { const g = Bk.grade(c, p.items, p.ym); t(`K ${c.id} ${c.text}`, g.ok, g.why); }
    else t(`K ${c.id} no adivina: ${c.text}`, !p.items.some(i => i.kpi in c.expect && c.expect[i.kpi] !== i.v), JSON.stringify(p.items));
  }

  // J. El modelo (servidor falso)
  let lastBody: any = null;
  const srv = http.createServer((req, res) => { let raw = ''; req.on('data', c => (raw += c)); req.on('end', () => { lastBody = JSON.parse(raw || '{}'); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ model: 'fake', message: { content: '', tool_calls: [{ function: { name: 'scorecard_values', arguments: { month: 'Nov 2026', values: [{ kpi: 'vol', value: 97 }, { kpi: 'nada', value: 5 }, { kpi: 'pay', value: 'x' }, { kpi: 'invdays', value: 52, note: 'DOH 52' }], unclear: 'a number without label' } } }] } })); }); });
  await new Promise<void>(res => srv.listen(0, '127.0.0.1', () => res()));
  process.env.OLLAMA_HOST = `http://127.0.0.1:${(srv.address() as any).port}`; process.env.OLLAMA_API_KEY = 'dummy-for-test';
  const M = await import('../src/lib/scorecardModel');
  const mr = await M.modelRead({ text: 'vol 97, DOH 52, otro 5', year: 2026, context: 'Distributor: MW' });
  t('J1 el modelo solo deja indicadores conocidos con número', mr.items.length === 2 && mr.items[0].kpi === 'vol' && mr.items[1].kpi === 'invdays' && mr.ym === '2026-11' && /without label/.test(mr.unclear), JSON.stringify(mr));
  t('J2 se le da la lista de indicadores como herramienta', lastBody?.tools?.[0]?.function?.name === 'scorecard_values' && lastBody.tools[0].function.parameters.properties.values.items.properties.kpi.enum.includes('sellout'));
  await M.modelRead({ imageBase64: 'aGVsbG8=', year: 2026 });
  t('J3 la foto viaja como imagen', Array.isArray(lastBody?.messages?.[1]?.images) && lastBody.messages[1].images[0] === 'aGVsbG8=');
  srv.close();

  console.log(`\n${ok} bien, ${bad} mal`);
  fs.rmSync(root, { recursive: true, force: true });
  if (bad) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });
