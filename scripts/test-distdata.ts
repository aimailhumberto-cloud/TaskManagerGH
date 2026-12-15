/**
 * Estándar de datos del distribuidor y pestaña «Distribuidores» (15-dic). Carpeta temporal; sin red; sin modelo.
 *   A. Belice por el camino completo (archivo → vista previa → aplicar): los mismos días y sugeridos que el prototipo
 *      (Turbo 85 días a fin de dic, 136/día, sugerido ≈2,646 dic y ≈4,216 ene; Busta 185; Chubby 112). Todo sale de fórmulas.
 *   B. Reemplazo por período: cargar dos veces lo mismo no duplica; un envío corregido reemplaza.
 *   C. Errores que bloquean y equivalencias.  D. Alertas.  E. Indicadores del Scorecard como propuesta.
 *   F. Aislamiento por la puerta de verdad (sesión): un usuario de un territorio no ve datos de otro distribuidor.
 *   G. Plantilla y lector de varias hojas.
 * Uso: npx tsx scripts/test-distdata.ts
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

let ok = 0, bad = 0;
const t = (n: string, c: boolean, extra = '') => { c ? ok++ : (bad++, console.log('✗', n, extra)); };

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'distdata-'));
  const vault = path.join(root, 'vault'); fs.mkdirSync(vault, { recursive: true });
  const acc = (id: string, name: string, role: string) => ({ id, email: `${id}@example.com`, name, role, isActive: true, salt: 'x', hash: 'x', mustChange: false, createdAt: '2026-01-01T00:00:00Z', createdBy: 'test', teams: [] });
  fs.writeFileSync(path.join(root, 'accounts.json'), JSON.stringify({ version: 1, accounts: [acc('local-hb', 'HB Prueba', 'Owner'), acc('local-ana', 'Ana Prueba', 'Miembro'), acc('local-leo', 'Leo Prueba', 'Miembro')] }));
  process.env.SMJ_VAULT_PATH = vault; process.env.SCORECARD_DIR = path.join(root, 'sc'); process.env.DISTDATA_DIR = path.join(root, 'dd');
  process.env.LOCAL_ACCOUNTS_FILE = path.join(root, 'accounts.json'); process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef';
  process.chdir(root);
  const M = await import('../src/lib/distdata');
  const St = await import('../src/lib/distdataStore');
  const Ld = await import('../src/lib/distdataLoad');
  const X = await import('../src/lib/xlsx');
  const D = await import('../src/lib/scorecardStore');
  const A = await import('../src/lib/scorecardAccess');
  const S = await import('../src/lib/scorecard');

  const hb = { id: 'local-hb', name: 'HB Prueba' };
  const belize = D.createDistributor({ name: 'Santiago Castillo Ltd', country: 'Belize', city: 'Belize City' }, hb);
  const canada = D.createDistributor({ name: 'Northern Test Distributors', country: 'Canada', city: 'Toronto' }, hb);
  St.saveSkus([
    { code: 'TUR-250', brand: 'Turbo', flavour: 'Original', size: '250ml', shelfLifeDays: 365, priority: 'yes' },
    { code: 'BUS-2L', brand: 'Busta', flavour: 'Kola Champion', size: '2L', shelfLifeDays: 270, priority: 'yes' },
    { code: 'CHU-250', brand: 'Chubby', flavour: 'Assorted', size: '250ml', shelfLifeDays: 300, priority: 'no' },
    { code: 'VIV-1', brand: 'Viva' }, { code: 'FRT-1', brand: 'Frutopia' }, { code: 'CC-1', brand: 'Caribbean Cool' }, { code: 'OAS-1', brand: 'Oasis' },
  ]);

  // ================= A. Belice (los números del prototipo) =================
  // Venta por producto sep a 25 nov (mensual, con el cliente genérico HISTORICAL), inventario al 30 nov, POs que llegan en dic y ene.
  const sales: (string | number)[][] = [['date', 'customer_code', 'sku_code', 'cases', 'doc_type']];
  const totals: Record<string, number> = { 'TUR-250': 136 * 86, 'BUS-2L': 1823, 'CHU-250': 18 * 86 };
  for (const [sku, tot] of Object.entries(totals)) { sales.push(['2026-09-30', 'HISTORICAL', sku, Math.round(tot * 0.34), 'sale']); sales.push(['2026-10-31', 'HISTORICAL', sku, Math.round(tot * 0.36), 'sale']); sales.push(['2026-11-25', 'HISTORICAL', sku, tot - Math.round(tot * 0.34) - Math.round(tot * 0.36), 'sale']); }
  const stock = [['snapshot_date', 'warehouse_code', 'sku_code', 'lot', 'best_before', 'cases_on_hand', 'status'],
    ['2026-11-30', 'BZE', 'TUR-250', 'L1', '2027-08-01', 10464, 'available'], ['2026-11-30', 'BZE', 'BUS-2L', 'L2', '2027-06-01', 934, 'available'],
    ['2026-11-30', 'BZE', 'CHU-250', 'L3', '2027-07-01', 382, 'available'], ['2026-11-30', 'BZE', 'CHU-250', 'L9', '2027-07-01', 40, 'damaged']];
  const orders = [['po_number', 'sku_code', 'cases', 'status', 'order_date', 'ship_date', 'eta', 'received_date'],
    ['30506', 'TUR-250', 2625, 'shipped', '2026-10-01', '2026-11-20', '2026-12-08', ''], ['30592', 'TUR-250', 2625, 'shipped', '2026-10-05', '2026-11-22', '2026-12-12', ''],
    ['30658', 'BUS-2L', 3645, 'shipped', '2026-10-10', '2026-11-25', '2026-12-15', ''], ['30665', 'CHU-250', 1100, 'shipped', '2026-10-12', '2026-11-26', '2026-12-16', ''],
    ['30683', 'CHU-250', 1100, 'placed', '2026-10-20', '', '2026-12-20', ''], ['30683', 'VIV-1', 792, 'placed', '2026-10-20', '', '2026-12-20', ''], ['30683', 'FRT-1', 320, 'placed', '2026-10-20', '', '2026-12-20', ''],
    ['30683', 'CC-1', 200, 'placed', '2026-10-20', '', '2026-12-20', ''], ['30683', 'OAS-1', 140, 'placed', '2026-10-20', '', '2026-12-20', ''], ['30858', 'BUS-2L', 1692, 'placed', '2026-11-10', '', '2027-01-12', ''], ['30858', 'CHU-250', 900, 'placed', '2026-11-10', '', '2027-01-12', ''],
    ['', 'TUR-250', 3500, 'planned', '2026-12-15', '', '2027-02-20', '']];
  const customers = [['customer_code', 'customer_name', 'chain', 'channel', 'sub_channel', 'city', 'status', 'target_outlet'],
    ['C001', 'Brodies Mile 2', 'Brodies', 'supermarket', 'Supermarket', 'Belize City', 'active', 'yes'], ['C002', 'Save-U', '', 'supermarket', 'Supermarket', 'Belize City', 'active', 'yes'], ['C003', 'Corner Shop', '', 'minimarket', 'Shop', 'Orange Walk', 'active', 'yes']];
  const xlsx = X.writeXlsx([{ name: 'Guide', rows: [['notes']] }, { name: 'sales', rows: sales }, { name: 'stock', rows: stock }, { name: 'orders', rows: orders }, { name: 'customers', rows: customers }]);
  const pos = orders.slice(1).filter(r => r[0]).reduce((a, r) => a + Number(r[2]), 0);
  t('A0 los POs del archivo suman 15,139 cajas, como los de Santiago Castillo', pos === 15139, String(pos));

  const prep1 = Ld.prepare({ slug: belize.slug, fileName: 'belize-2026-11.xlsx', buf: xlsx, loadId: 'L1' }, belize);
  const p1 = prep1.preview;
  t('A1 la vista previa no tiene errores', p1.ok, JSON.stringify(p1.errors.slice(0, 3)));
  t('A2 lee las 4 hojas y no toma «Guide» como tabla', p1.counts.sales === 9 && p1.counts.stock === 4 && p1.counts.orders === 12 && p1.counts.customers === 4, JSON.stringify(p1.counts));
  t('A3 el período de venta es mensual: 1 sep a 25 nov', p1.periods.some(x => x.table === 'sales' && x.from === '2026-09-01' && x.to === '2026-11-25' && x.grain === 'month'), JSON.stringify(p1.periods));
  t('A4 el cliente HISTORICAL se agrega solo, marcado como genérico', prep1.incoming.customers.some(c => c.code === 'HISTORICAL' && c.generic));
  const turboPv = p1.after.brands.find(b => b.brand === 'Turbo');
  t('A5 la vista previa ya muestra cómo queda: Turbo 85 días a fin de dic', turboPv?.days[0] === 85, JSON.stringify(turboPv));
  t('A6 nada se guardó todavía', !St.getData(belize.slug).sales.length);
  const ap = Ld.applyPrepared(belize.slug, prep1, { id: 'L1', fileName: 'belize-2026-11.xlsx', buf: xlsx, by: hb }, { propose: (ym, vals) => { D.setValues(belize.slug, ym, vals, hb, 'distributor-data', 'pending'); return vals.map(v => v.kpi); } });
  const ds1 = St.getData(belize.slug);
  t('A7 al aplicar se guarda la data cruda fuera del vault, con el original', ds1.sales.length === 9 && fs.existsSync(path.join(root, 'dd', belize.slug, ap.load.original!)) && !fs.readdirSync(vault).length);
  const r = M.distributorLines(ds1, St.listSkus(), St.getParams(belize.slug), { closed: 3, ahead: 6 });
  const line = (b: string) => r.lines.find(l => l.label === b)!;
  const proj = (b: string) => line(b).months.filter(m => m.kind === 'projected');
  const tur = proj('Turbo'), bus = proj('Busta'), chu = proj('Chubby');
  t('A8 venta diaria de Turbo 136/día (sep a 25 nov, 86 días)', Math.abs(line('Turbo').rate - 136) < 1e-9 && r.rateDays === 86, `${line('Turbo').rate} ${r.rateDays}`);
  t('A9 Turbo 85 días a fin de diciembre', tur[0].month === '2026-12' && tur[0].days === 85, JSON.stringify(tur[0]));
  t('A10 sugerido de Turbo ≈2,646 en dic y ≈4,216 en ene', tur[0].suggested === 2646 && tur[1].suggested === 4216, `${tur[0].suggested} ${tur[1].suggested}`);
  t('A11 Turbo: 54 días en ene y 45 (la cobertura) desde feb', tur[1].days === 54 && tur[2].days === 45 && tur[3].days === 45);
  t('A12 Busta 185 días a fin de dic (y 234 en ene, con el PO 30858)', bus[0].days === 185 && bus[1].days === 234, `${bus[0].days} ${bus[1].days}`);
  t('A13 Chubby 112 días a fin de dic; lo dañado no cuenta', chu[0].days === 112 && line('Chubby').startStock === 382, `${chu[0].days} ${line('Chubby').startStock}`);
  t('A14 Chubby: sugerido 46 en feb y 558 en mar, como el prototipo', chu[2].suggested === 46 && chu[3].suggested === 558, `${chu[2].suggested} ${chu[3].suggested}`);
  t('A15 lo planeado (3,500 de Turbo) no cuenta como pedido real', tur[0].real === 0 && !tur.some(m => m.arrivals === 3500));
  t('A16 se ven 3 meses cerrados y 6 hacia adelante', JSON.stringify(r.closedMonths) === JSON.stringify(['2026-09', '2026-10', '2026-11']) && r.months.length === 6 && r.months[0] === '2026-12');
  t('A17 noviembre (cerrado) usa la foto real del 30 nov', line('Turbo').months.find(m => m.month === '2026-11')?.days === Math.round(10464 / 136));
  // Fórmulas, no números fijos: cambia la cobertura y cambia todo.
  St.saveParams(belize.slug, { coverageDays: 60 });
  const r60 = M.distributorLines(St.getData(belize.slug), St.listSkus(), St.getParams(belize.slug));
  const t60 = r60.lines.find(l => l.label === 'Turbo')!.months.filter(m => m.kind === 'projected');
  t('A18 con cobertura de 60 días el sugerido de dic sube (2,646 + 15×136) y feb cierra en 60 días', t60[0].suggested === 2646 + 15 * 136 && t60[2].days === 60, `${t60[0].suggested} ${t60[2].days}`);
  St.saveParams(belize.slug, { coverageDays: 45 });
  // Con pedido real ese mes, los meses siguientes usan el real.
  const withReal = { ...St.getData(belize.slug) }; withReal.orders = [...withReal.orders, { po: '40001', sku: 'TUR-250', cases: 2000, status: 'placed', orderDate: '2026-12-10', eta: '2027-02-18' }];
  const rr = M.distributorLines(withReal, St.listSkus(), St.getParams(belize.slug)).lines.find(l => l.label === 'Turbo')!.months.filter(m => m.kind === 'projected');
  t('A19 pedido real en dic (2,000 vs sugerido 2,646): diferencia −646 y feb cierra con lo real', rr[0].real === 2000 && rr[0].diff === -646 && rr[2].endStock === 6120 - 646, `${rr[0].real} ${rr[0].diff} ${rr[2].endStock}`);
  t('A20 y el sugerido de ene compensa la diferencia', rr[1].suggested === 4216 + 646, String(rr[1].suggested));

  // ================= B. Reemplazo por período =================
  const before = St.getData(belize.slug);
  const prep2 = Ld.prepare({ slug: belize.slug, fileName: 'belize-2026-11.xlsx', buf: xlsx, loadId: 'L2' }, belize);
  t('B1 la segunda vista previa avisa que reemplaza lo de ese período', prep2.preview.replaced.sales === 9 && prep2.preview.replaced.stock === 4, JSON.stringify(prep2.preview.replaced));
  Ld.applyPrepared(belize.slug, prep2, { id: 'L2', fileName: 'belize-2026-11.xlsx', buf: xlsx, by: hb }, { propose: () => [] });
  const after2 = St.getData(belize.slug);
  t('B2 cargar dos veces noviembre no duplica', after2.sales.length === before.sales.length && after2.stock.length === before.stock.length && after2.orders.length === before.orders.length && after2.customers.length === before.customers.length, `${after2.sales.length} ${after2.stock.length} ${after2.orders.length} ${after2.customers.length}`);
  const r2 = M.distributorLines(after2, St.listSkus(), St.getParams(belize.slug)).lines.find(l => l.label === 'Turbo')!.months.find(m => m.month === '2026-12')!;
  t('B3 y los números quedan iguales', r2.days === 85 && r2.suggested === 2646);
  t('B4 el registro tiene las dos cargas', St.listLoads(belize.slug).length === 2);
  // Envío corregido de noviembre por día: reemplaza solo noviembre.
  const nov = X.writeXlsx([{ name: 'sales', rows: [['date', 'customer_code', 'sku_code', 'cases', 'doc_type', 'invoice_no'], ['2026-11-03', 'C001', 'TUR-250', 100, 'sale', 'F1'], ['2026-11-04', 'C002', 'TUR-250', 50, 'sale', 'F2'], ['2026-11-04', 'C002', 'TUR-250', -5, 'return', 'F3']] }]);
  const pn = Ld.prepare({ slug: belize.slug, fileName: 'sales.xlsx', buf: nov, period: { from: '2026-11-01', to: '2026-11-30' }, loadId: 'L3' }, belize);
  t('B5 una sola hoja (solo sales) se acepta como envío parcial', pn.preview.ok, JSON.stringify(pn.preview.errors.slice(0, 2)));
  Ld.applyPrepared(belize.slug, pn, { id: 'L3', fileName: 'sales.xlsx', buf: nov, by: hb }, { propose: () => [] });
  const d3 = St.getData(belize.slug);
  t('B6 noviembre se reemplazó (el total mensual de nov salió, entró el detalle) y sep-oct siguen', !d3.sales.some(s => s.date === '2026-11-25') && d3.sales.filter(s => s.date.startsWith('2026-11')).length === 3 && d3.sales.filter(s => s.date === '2026-09-30').length === 3);

  // ================= C. Errores y equivalencias =================
  const badBook = X.writeXlsx([
    { name: 'sales', rows: [['date', 'customer_code', 'sku_code', 'cases', 'doc_type'], ['31/12/2026', 'C001', 'TUR-250', 10, 'sale'], ['2026-12-02', 'C999', 'TUR-250', 5, 'sale'], ['2026-12-03', 'C001', 'ZX-9', 4, 'sale'], ['2026-12-04', 'C001', 'TUR-250', -3, 'sale'], ['not a date', 'C001', 'TUR-250', 1, 'sale']] },
    { name: 'stock', rows: [['snapshot_date', 'warehouse_code', 'sku_code', 'best_before', 'cases_on_hand', 'status'], ['2026-12-31', 'BZE', 'TUR-250', '2027-05-01', 100, 'available']] },
    { name: 'customers', rows: [['customer_code', 'customer_name', 'channel', 'city', 'status'], ['C001', 'Brodies', 'grocery', 'Belize City', 'active']] },
  ]);
  const pc = Ld.prepare({ slug: belize.slug, fileName: 'bad.xlsx', buf: badBook, loadId: 'L4' }, belize).preview;
  const has = (re: RegExp) => pc.errors.some(e => re.test(e.text));
  t('C1 con errores no se puede cargar', !pc.ok && pc.errorCount >= 5);
  t('C2 falta la hoja orders', has(/orders sheet is missing/));
  t('C3 fecha inválida', has(/"not a date" is not a date/));
  t('C4 «31/12/2026» sí se entiende (día primero)', !has(/31\/12\/2026/));
  t('C5 cliente de la venta que no está en customers', has(/Customer "C999"/));
  t('C6 cajas negativas sin return', has(/negative cases \(-3\) need doc_type = return/));
  t('C7 canal fuera de la lista SMJ', has(/channel "grocery" must be one of/));
  t('C8 producto que no está en el maestro: se lista para mapear', pc.unknownSkus.some(u => u.code === 'ZX-9' && u.rows === 1));
  const sk2 = X.writeXlsx([{ name: 'sales', rows: [['Fecha', 'Cliente', 'Item', 'Cajas', 'Tipo'], ['2026-12-03', 'C001', 'SC-TURBO', 4, 'sale']] }]);
  const pe = Ld.prepare({ slug: belize.slug, fileName: 'sales.xlsx', buf: sk2, equiv: { 'SC-TURBO': 'TUR-250' }, loadId: 'L5' }, belize).preview;
  t('C9 encabezados en español se reconocen y el código del distribuidor se mapea', pe.ok && pe.counts.sales === 1, JSON.stringify(pe.errors.slice(0, 2)));
  const pf = Ld.prepare({ slug: belize.slug, fileName: 'sales.xlsx', buf: sk2, period: { from: '2026-11-01', to: '2026-11-30' }, equiv: { 'SC-TURBO': 'TUR-250' }, loadId: 'L6' }, belize).preview;
  t('C10 fecha fuera del período que dice el envío', !pf.ok && pf.errors.some(e => /outside the period/.test(e.text)));
  const odd = X.writeXlsx([{ name: 'sales', rows: [['When', 'Who', 'What', 'How many', 'Kind'], ['2026-12-03', 'C001', 'TUR-250', 4, 'sale']] }]);
  const po = Ld.prepare({ slug: belize.slug, fileName: 'sales.xlsx', buf: odd, loadId: 'L7' }, belize);
  t('C11 columnas con otro nombre: falta el campo y se ofrecen para asignar', !po.preview.ok && po.preview.sheets[0].unmapped.includes('When') && po.preview.errors.some(e => /no column for date/.test(e.text)));
  const pm = Ld.prepare({ slug: belize.slug, fileName: 'sales.xlsx', buf: odd, mapping: { sales: { When: 'date', Who: 'customer_code', What: 'sku_code', 'How many': 'cases', Kind: 'doc_type' } }, loadId: 'L8' }, belize);
  t('C12 asignadas a mano, se lee', pm.preview.ok && pm.preview.counts.sales === 1);
  Ld.applyPrepared(belize.slug, pm, { id: 'L8', fileName: 'sales.xlsx', buf: odd, by: hb }, { propose: () => [] });
  const pm2 = Ld.prepare({ slug: belize.slug, fileName: 'sales.xlsx', buf: odd, loadId: 'L9' }, belize);
  t('C13 y la asignación se recuerda por firma', pm2.preview.ok, JSON.stringify(pm2.preview.errors.slice(0, 2)));

  // ================= D. Alertas =================
  const al = X.writeXlsx([
    { name: 'sales', rows: [['date', 'customer_code', 'sku_code', 'cases', 'doc_type', 'invoice_no'], ['2026-12-01', 'C001', 'TUR-250', 10, 'sale', 'F9'], ['2026-12-01', 'C001', 'TUR-250', 10, 'sale', 'F9'], ['2026-12-15', 'C002', 'TUR-250', 10, 'sale', 'F10']] },
    { name: 'stock', rows: [['snapshot_date', 'warehouse_code', 'sku_code', 'best_before', 'cases_on_hand', 'status'], ['2026-12-15', 'BZE', 'TUR-250', '2026-12-30', 200, 'available'], ['2026-12-15', 'BZE', 'BUS-2L', '2027-05-01', 4000, 'available'], ['2026-12-15', 'BZE', 'CHU-250', '2027-05-01', 2300, 'available']] },
    { name: 'orders', rows: [['po_number', 'sku_code', 'cases', 'status', 'order_date', 'eta'], ['30858', 'BUS-2L', 1692, 'placed', '2026-11-10', '2027-01-12']] },
  ]);
  const pa = Ld.prepare({ slug: belize.slug, fileName: 'dec.xlsx', buf: al, loadId: 'L10' }, belize).preview;
  const ah = (re: RegExp) => pa.alerts.some(a => re.test(a.text));
  t('D1 con alertas sí se puede cargar', pa.ok, JSON.stringify(pa.errors.slice(0, 2)));
  t('D2 fila repetida (misma factura, producto y cliente)', ah(/Repeated row: invoice F9/));
  t('D3 best before a menos de 30 días', ah(/TUR-250: 200 cases 15 days from best-before/));
  t('D4 el inventario no cuadra con el anterior (más de 2 %)', ah(/TUR-250: stock does not add up/));
  t('D5 días sin venta (nivel por día)', ah(/No sales from 2026-12-02/));

  // ================= E. Indicadores del Scorecard =================
  const kp = M.kpisFor(St.getData(belize.slug), St.listSkus(), St.getParams(belize.slug), '2026-11', St.listLoads(belize.slug, 50));
  const kv = (k: string) => kp.find(x => x.kpi === k);
  t('E1 días de inventario de noviembre salen de la foto y la venta diaria (no de un número fijo)', !!kv('invdays') && kv('invdays')!.v > 0 && /available on 2026-11-30/.test(kv('invdays')!.note), JSON.stringify(kv('invdays')));
  t('E2 a tiempo: POs colocados en nov con 6 semanas de anticipación', kv('ontime')?.v === 100 && /1 of 1 POs/.test(kv('ontime')!.note), JSON.stringify(kv('ontime')));
  t('E3 distribución numérica sin contar a HISTORICAL', kv('nd')?.v === Math.round(2 / 3 * 1000) / 10, JSON.stringify(kv('nd')));
  t('E4 sin año anterior no se inventa el sell-out', !kv('sellout'));
  const book = D.getBook(belize.slug);
  t('E5 la primera carga dejó propuestas en el Score (no cuentan hasta aceptarlas)', !!book.months['2026-11']?.pending && Object.values(book.months['2026-11'].pending!).every(c => c.src === 'distributor-data') && !book.months['2026-11'].values.invdays, JSON.stringify(book.months['2026-11']).slice(0, 200));
  t('E6 y la nota del mes no cambió por eso', S.scoreMonth(book, '2026-11', S.SMJ, belize).score === null);
  // Pronóstico: 1 − |real − forecast| / forecast, con el forecast hecho 2 meses antes.
  const fcDs = { ...St.getData(belize.slug), forecast: [{ made: '2026-09-25', month: '2026-11', sku: 'BUS-2L', cases: 2000 }, { made: '2026-09-25', month: '2026-11', sku: 'CHU-250', cases: 600 }] };
  const fcv = M.kpisFor(fcDs, St.listSkus(), St.getParams(belize.slug), '2026-11').find(x => x.kpi === 'fc');
  t('E7 acierto del pronóstico: pidió 2,592 vs 2,600', fcv?.v === Math.round((1 - 8 / 2600) * 1000) / 10, JSON.stringify(fcv));
  // Back orders con cases_ordered.
  const bo = { ...M.emptyDataset(), sales: [{ date: '2026-11-03', customer: 'C001', sku: 'TUR-250', cases: 90, doc: 'sale' as const, ordered: 100 }] };
  t('E8 back orders: 10 de 100 cajas sin servir', M.kpisFor(bo, [], M.DEFAULT_PARAMS, '2026-11').find(x => x.kpi === 'backorders')?.v === 10);
  // Riesgo de vencimiento: lo que no se vende antes del best before.
  const rk = { ...M.emptyDataset(), stock: [{ date: '2026-11-30', wh: 'X', sku: 'A', bb: '2026-12-28', cases: 500, status: 'available' as const }, { date: '2026-11-30', wh: 'X', sku: 'A', bb: '2027-06-30', cases: 500, status: 'available' as const }] };
  const risk = M.expiryRisk(rk, '2026-11-30', 10, 'A');
  t('E9 riesgo de vencimiento: a 10 por día se venden 280 antes del 28 dic, 220 quedan en riesgo', risk.atRisk === 220 && risk.soon === 500, JSON.stringify(risk));
  t('E10 tope de vida útil: con 90 días de vida la cobertura baja a 32', M.coverageFor(M.DEFAULT_PARAMS, 90) === 32 && M.coverageFor(M.DEFAULT_PARAMS, 365) === 45);

  // ================= F. Aislamiento por la puerta de verdad =================
  A.setAccess('local-ana', { role: 'territory', countries: ['Canada'] }, hb);
  St.saveData(canada.slug, { ...M.emptyDataset(), stock: [{ date: '2026-11-30', wh: 'TO', sku: 'TUR-250', bb: '2027-09-01', cases: 999, status: 'available' }] });
  St.addLoad(canada.slug, { id: 'X1', at: '2026-12-01T00:00:00Z', by: hb, file: 'x', original: null, periods: [], counts: {}, replaced: {}, alerts: [], summary: '', proposed: [] });
  const { encryptSession } = await import('../src/lib/session');
  const { NextRequest } = await import('next/server');
  const route = await import('../src/app/api/scorecard/distdata/route');
  const as = (id: string, role: string) => `hermes_session=${encryptSession({ userId: id, personId: id, email: `${id}@example.com`, role, createdAt: new Date().toISOString(), brain: id === 'local-hb' ? 'hb' : id })}`;
  const get = async (q: string, cookie: string) => { const res = await route.GET(new NextRequest(`http://localhost/api/scorecard/distdata${q}`, { headers: { cookie } })); return { status: res.status, j: await res.json().catch(() => null) }; };
  const postAs = async (body: unknown, cookie: string) => { const res = await route.POST(new NextRequest('http://localhost/api/scorecard/distdata', { method: 'POST', headers: { cookie, origin: 'http://localhost', host: 'localhost', 'content-type': 'application/json' }, body: JSON.stringify(body) })); return { status: res.status, j: await res.json().catch(() => null) }; };
  const ana = as('local-ana', 'Miembro'), boss = as('local-hb', 'Owner'), leo = as('local-leo', 'Miembro');
  const g1 = await get('', ana);
  t('F1 la de Canadá solo ve los de Canadá en la pestaña (no Belice)', g1.status === 200 && g1.j.rows.length >= 1 && g1.j.rows.every((x: any) => x.country === 'Canada') && !g1.j.rows.some((x: any) => x.slug === belize.slug) && g1.j.rows.find((x: any) => x.slug === canada.slug)?.hasData === true, JSON.stringify(g1.j?.rows?.map((x: any) => x.slug)));
  t('F2 y no puede abrir Belice', (await get(`?d=${belize.slug}`, ana)).status === 403);
  t('F3 ni cargarle datos', (await postAs({ action: 'preview', d: belize.slug, file: xlsx.toString('base64'), fileName: 'x.xlsx' }, ana)).status === 403);
  t('F4 alguien sin distribuidores no ve ninguno', (await get('', leo)).j?.rows?.length === 0);
  const g2 = await get('', boss);
  const expDec = M.distributorLines(St.getData(belize.slug), St.listSkus(), St.getParams(belize.slug)).lines.find(l => l.label === 'Turbo')!.months.find(m => m.month === '2026-12')!.days;
  t('F5 gerencia ve todos, con los días de Belice calculados desde la data al momento', g2.j.rows.length === D.listDistributors().filter(x => x.active).length && g2.j.rows.find((x: any) => x.slug === belize.slug)?.lines?.some((l: any) => l.label === 'Turbo' && l.months.some((m: any) => m.month === '2026-12' && m.days === expDec && m.days > 0)));
  t('F6 el maestro de productos solo lo cambia un administrador', (await postAs({ action: 'skus', skus: [{ code: 'NEW', brand: 'X' }] }, ana)).status === 403 && (await postAs({ action: 'skus', skus: [{ code: 'NEW', brand: 'X' }] }, boss)).status === 200);
  // Por la puerta: vista previa y aplicar.
  const pv = await postAs({ action: 'preview', d: canada.slug, file: X.writeXlsx([{ name: 'stock', rows: [['snapshot_date', 'warehouse_code', 'sku_code', 'best_before', 'cases_on_hand', 'status'], ['2026-12-31', 'TO', 'TUR-250', '2027-09-01', 800, 'available']] }]).toString('base64'), fileName: 'stock.xlsx' }, ana);
  t('F7 la de Canadá sí carga lo suyo: vista previa', pv.status === 200 && pv.j.preview.ok && !!pv.j.previewId, JSON.stringify(pv.j).slice(0, 200));
  t('F8 otra persona no puede aplicar esa vista previa', (await postAs({ action: 'apply', previewId: pv.j.previewId }, boss)).status === 410);
  const apy = await postAs({ action: 'apply', previewId: pv.j.previewId }, ana);
  t('F9 aplicar guarda (sin ficha enlazada, la ficha no se toca)', apy.status === 200 && St.getData(canada.slug).stock.length === 2 && apy.j.fiche?.ok === false, JSON.stringify(apy.j).slice(0, 200));
  t('F10 la vista previa se usa una sola vez', (await postAs({ action: 'apply', previewId: pv.j.previewId }, ana)).status === 410);

  // ================= G. Plantilla y lector =================
  const tpl = X.writeXlsx(Ld.dataTemplate(belize));
  const sheets = X.readXlsxSheets(tpl);
  t('G1 la plantilla trae Guide y las 6 hojas con los nombres exactos', JSON.stringify(sheets.map(s => s.name)) === JSON.stringify(['Guide', 'sales', 'stock', 'orders', 'customers', 'forecast', 'prices']));
  t('G2 cada hoja con sus campos exactos en la fila 1', JSON.stringify(sheets[1].rows[0]) === JSON.stringify(M.FIELDS.sales.map(f => f.name)) && JSON.stringify(sheets[4].rows[0]) === JSON.stringify(M.FIELDS.customers.map(f => f.name)));
  const tp = Ld.prepare({ slug: belize.slug, fileName: 'empty.xlsx', buf: tpl, loadId: 'L11' }, belize).preview;
  t('G3 la plantilla vacía no carga nada (y no rompe)', tp.ok && !Object.keys(tp.counts).length, JSON.stringify(tp.errors.slice(0, 2)));
  t('G4 readXlsx sigue leyendo solo la primera hoja', JSON.stringify(X.readXlsx(tpl)[0]).includes('Distributor data for SMJ'));
  const csv = Buffer.from('date,customer_code,sku_code,cases,doc_type\n2026-12-05,C001,TUR-250,"1,200",sale\n');
  const pcsv = Ld.prepare({ slug: belize.slug, fileName: 'sales.csv', buf: csv, loadId: 'L12' }, belize);
  t('G5 un CSV por tabla, con «1,200» como mil doscientos', pcsv.preview.ok && pcsv.incoming.sales[0].cases === 1200, JSON.stringify(pcsv.preview.errors.slice(0, 2)));
  const skx = X.writeXlsx(Ld.skuTemplate(St.listSkus()));
  const back = Ld.readSkuFile(skx, 'skus.xlsx');
  t('G6 el maestro de productos va y vuelve por Excel', back.skus.length === St.listSkus().length && back.skus.some(s => s.code === 'TUR-250' && String(s.shelfLifeDays) === '365'));
  t('G7 toDay entiende fechas de Excel y rechaza imposibles', M.toDay('46356') === '2026-11-30' && M.toDay('2026-02-30') === null && M.toDay('11/30/2026') === '2026-11-30');

  try { process.chdir(os.tmpdir()); fs.rmSync(root, { recursive: true, force: true }); } catch {}
  console.log(`${ok} bien, ${bad} mal`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
