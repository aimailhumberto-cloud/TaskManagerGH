/**
 * El Excel que escribimos (plantillas con franja, logo y estilos) es un .xlsx válido: XML bien formado, relaciones y tipos
 * completos, estilos con sus cuentas, el orden de la hoja que pide Excel y los topes de la ayuda por celda. También la hoja
 * simple de siempre y que la tabla se siga encontrando debajo de la franja. Sin disco ni vault.
 * Uso: npx tsx scripts/test-xlsx-style.ts
 */
import * as path from 'path';
import * as X from '../src/lib/xlsx';
import * as Ld from '../src/lib/scorecardLoad';
import { Book, Distributor, SMJ } from '../src/lib/scorecard';

let ok = 0, bad = 0;
const t = (n: string, c: boolean, extra = '') => { c ? ok++ : (bad++, console.log('✗', n, extra)); };

const ENT = /&(?!(?:lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;
/** XML bien formado (sin librerías): etiquetas que cierran en orden, una raíz, & escapado, atributos sin repetir, prefijos declarados. */
function xmlError(xml: string): string | null {
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(xml)) return 'control character';
  let s = xml; const decl = s.match(/^<\?xml[^?]*\?>/); if (decl) s = s.slice(decl[0].length);
  const tag = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y;
  const stack: string[] = []; let roots = 0, i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i); const text = s.slice(i, lt < 0 ? s.length : lt);
    if (ENT.test(text)) return `bad & near «${text.slice(0, 40)}»`;
    if (!stack.length && text.trim()) return `text outside the root: «${text.slice(0, 40)}»`;
    if (lt < 0) break;
    tag.lastIndex = lt; const m = tag.exec(s); if (!m) return `bad tag at «${s.slice(lt, lt + 60)}»`;
    const [all, close, name, attrs, self] = m;
    const names = [...attrs.matchAll(/([A-Za-z_][\w.:-]*)\s*=/g)].map(a => a[1]);
    if (new Set(names).size !== names.length) return `repeated attribute in <${name}>`;
    if ([...attrs.matchAll(/=\s*"([^"]*)"/g)].some(a => ENT.test(a[1]))) return `bad & in an attribute of <${name}>`;
    if (close) { if (self || attrs.trim()) return `bad </${name}>`; if (stack.pop() !== name) return `</${name}> closes the wrong tag`; }
    else { if (!stack.length) roots++; if (!self) stack.push(name); }
    i = lt + all.length;
  }
  if (stack.length) return `<${stack[stack.length - 1]}> is not closed`;
  if (roots !== 1) return `${roots} roots`;
  const used = new Set([...s.matchAll(/<\/?([A-Za-z_][\w.-]*):/g), ...s.matchAll(/\s([A-Za-z_][\w.-]*):[\w.-]+\s*=/g)].map(m => m[1]).filter(p => p !== 'xml' && p !== 'xmlns'));
  for (const p of used) if (!new RegExp(`xmlns:${p}="`).test(s)) return `prefix ${p}: is not declared`;
  return null;
}
const unent = (s: string) => s.replace(/&#10;/g, '\n').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const cellRC = (ref: string) => { const m = ref.match(/^([A-Z]+)(\d+)$/)!; let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { c: c - 1, r: Number(m[2]) - 1 }; };
const rect = (ref: string) => { const [a, b = a] = ref.split(':'); const p = cellRC(a), q = cellRC(b); return { r0: p.r, c0: p.c, r1: q.r, c1: q.c }; };
const ORDER = ['sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'mergeCells', 'dataValidations', 'pageMargins', 'pageSetup', 'drawing'];

/** Todo lo que Excel revisa al abrir y que puede pedir «reparar». */
function checkPackage(label: string, buf: Buffer) {
  const parts = X.xlsxParts(buf); const txt = (n: string) => parts.get(n)?.toString('utf8') || '';
  const xmlParts = [...parts.keys()].filter(n => /\.(xml|rels)$/.test(n));
  const errs = xmlParts.map(n => [n, xmlError(txt(n))]).filter(([, e]) => e);
  t(`${label}: XML bien formado`, !errs.length, JSON.stringify(errs));
  // Tipos de contenido
  const ct = txt('[Content_Types].xml');
  const defaults = new Map([...ct.matchAll(/<Default Extension="([^"]+)" ContentType="([^"]+)"/g)].map(m => [m[1], m[2]]));
  const overrides = new Map([...ct.matchAll(/<Override PartName="([^"]+)" ContentType="([^"]+)"/g)].map(m => [m[1], m[2]]));
  const noType = [...parts.keys()].filter(n => n !== '[Content_Types].xml' && !overrides.has('/' + n) && !defaults.has(n.split('.').pop()!));
  const ghost = [...overrides.keys()].filter(p => !parts.has(p.slice(1)));
  const sheetsOk = [...parts.keys()].filter(n => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).every(n => /worksheet\+xml$/.test(overrides.get('/' + n) || ''));
  const drawOk = [...parts.keys()].filter(n => /^xl\/drawings\/[^/]+\.xml$/.test(n)).every(n => overrides.get('/' + n) === 'application/vnd.openxmlformats-officedocument.drawing+xml');
  const pngOk = ![...parts.keys()].some(n => n.endsWith('.png')) || defaults.get('png') === 'image/png';
  t(`${label}: cada parte tiene su tipo`, !noType.length && !ghost.length && sheetsOk && drawOk && pngOk, JSON.stringify({ noType, ghost, sheetsOk, drawOk, pngOk }));
  // Relaciones: cada destino existe y cada r:id usado está en las relaciones de su parte
  const relErrs: string[] = [];
  for (const n of [...parts.keys()].filter(x => x.endsWith('.rels'))) {
    const dir = n.replace(/_rels\/[^/]*\.rels$/, ''); const src = n === '_rels/.rels' ? null : dir + path.posix.basename(n, '.rels');
    const rels = [...txt(n).matchAll(/<Relationship\b[^>]*>/g)].map(m => ({ id: (m[0].match(/\bId="([^"]+)"/) || [])[1], target: (m[0].match(/\bTarget="([^"]+)"/) || [])[1] }));
    if (new Set(rels.map(r => r.id)).size !== rels.length) relErrs.push(`${n}: repeated Id`);
    for (const r of rels) { const full = path.posix.normalize(dir + r.target); if (!parts.has(full)) relErrs.push(`${n}: ${r.target} is missing`); }
    if (src) { if (!parts.has(src)) relErrs.push(`${n}: no part ${src}`); for (const m of txt(src).matchAll(/\br:(?:id|embed)="([^"]+)"/g)) if (!rels.some(r => r.id === m[1])) relErrs.push(`${src}: ${m[1]} not in its rels`); }
  }
  for (const n of xmlParts.filter(x => !x.endsWith('.rels'))) if (/\br:(?:id|embed)="/.test(txt(n)) && !parts.has(n.replace(/([^/]+)$/, '_rels/$1.rels'))) relErrs.push(`${n}: uses r:id without rels`);
  t(`${label}: relaciones completas`, !relErrs.length, JSON.stringify(relErrs));
  // Estilos: cuentas y referencias
  const st = txt('xl/styles.xml'); const block = (tg: string) => (st.match(new RegExp(`<${tg} count="(\\d+)">([\\s\\S]*?)</${tg}>`)) || []);
  const count = (tg: string, child: string) => { const b = block(tg); return { said: Number(b[1]), real: (String(b[2] || '').match(new RegExp(`<${child}\\b`, 'g')) || []).length }; };
  const fonts = count('fonts', 'font'), fills = count('fills', 'fill'), borders = count('borders', 'border'), xfs = count('cellXfs', 'xf');
  const xfRefs = [...String(block('cellXfs')[2] || '').matchAll(/<xf\b[^>]*>/g)].map(m => ({ f: Number(m[0].match(/fontId="(\d+)"/)![1]), l: Number(m[0].match(/fillId="(\d+)"/)![1]), b: Number(m[0].match(/borderId="(\d+)"/)![1]) }));
  const stylesOk = [fonts, fills, borders, xfs].every(c => c.said === c.real && c.real > 0) && fills.real >= 2 && xfRefs.every(x => x.f < fonts.real && x.l < fills.real && x.b < borders.real);
  t(`${label}: estilos con sus cuentas`, stylesOk, JSON.stringify({ fonts, fills, borders, xfs }));
  // Hojas: orden de elementos, filas y celdas en orden, combinadas sin pisarse, topes de la ayuda
  for (const n of [...parts.keys()].filter(x => /^xl\/worksheets\/[^/]+\.xml$/.test(x)).sort()) {
    const sx = txt(n); const at = ORDER.map(e => sx.search(new RegExp(`<${e}[\\s>/]`))).filter(i => i >= 0);
    t(`${label} ${n}: elementos en el orden de Excel`, at.every((v, i) => !i || v > at[i - 1]));
    const rowNums = [...sx.matchAll(/<row r="(\d+)"/g)].map(m => Number(m[1]));
    const cellsOk = [...sx.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)].every(m => { const cs = [...m[2].matchAll(/<c r="([A-Z]+)(\d+)"/g)]; return cs.every((c, i) => c[2] === m[1] && (!i || cellRC(c[1] + '1').c > cellRC(cs[i - 1][1] + '1').c)); });
    const maxS = Math.max(0, ...[...sx.matchAll(/<c [^>]*\bs="(\d+)"/g)].map(m => Number(m[1])));
    t(`${label} ${n}: filas y celdas en orden, sin <row/>, estilos que existen`, rowNums.every((v, i) => !i || v > rowNums[i - 1]) && cellsOk && !/<row\b[^>]*\/>/.test(sx) && maxS < xfs.real);
    const merges = [...sx.matchAll(/<mergeCell ref="([^"]+)"/g)].map(m => rect(m[1]));
    const overlap = merges.some((a, i) => merges.some((b, j) => j > i && a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1));
    t(`${label} ${n}: celdas combinadas sin pisarse`, !overlap && merges.every(m => m.r1 >= m.r0 && m.c1 >= m.c0) && (sx.match(/<mergeCells count="(\d+)"/)?.[1] ?? '0') === String(merges.length));
    const dv = [...sx.matchAll(/<dataValidation\b([^>]*)>/g)].map(m => ({ title: unent((m[1].match(/promptTitle="([^"]*)"/) || [])[1] || ''), text: unent((m[1].match(/\bprompt="([^"]*)"/) || [])[1] || ''), err: unent((m[1].match(/\berror="([^"]*)"/) || [])[1] || '') }));
    t(`${label} ${n}: ayuda dentro de los topes de Excel (32 y 255 letras)`, dv.every(d => d.title.length <= 32 && d.text.length <= 255 && d.err.length <= 225) && (sx.match(/<dataValidations count="(\d+)"/)?.[1] ?? '0') === String(dv.length));
  }
}

const dist = (slug: string, name: string, extra: Partial<Distributor> = {}): Distributor => ({ slug, name, short: name, country: 'St. Lucia', city: '', region: 'OECS', regionConfirmed: true, owner: { id: 'u-hb', name: 'HB' }, responsible: null, formula: 'smj', brainId: null, volume: {}, paymentTerms: 30, source: 'created', createdAt: '2026-12-01', createdBy: null, active: true, ...extra });
const list = [dist('lumnat-distributors-ltd', 'Lumnat Distributors Ltd'), dist('acme-trading', 'Acme Trading & Co. <Ltd>', { responsible: { id: 'u-j', name: 'Jenna' }, city: 'Castries' })];
const books: Record<string, Book> = {
  'lumnat-distributors-ltd': { slug: 'lumnat-distributors-ltd', months: { '2026-11': { values: { vol: { v: 96.5, src: 'manual', by: 'HB', at: '' }, pay: { v: 38, src: 'manual', by: 'HB', at: '' } } }, '2026-03': { values: { sellout: { v: -3, src: 'manual', by: 'HB', at: '' }, invdays: { v: 45, src: 'manual', by: 'HB', at: '' } } } } },
  'acme-trading': { slug: 'acme-trading', months: {} },
};
const book = (s: string) => books[s] || { slug: s, months: {} };
const now = new Date('2026-12-01T03:00:00Z'); // 30 nov en Panamá

// 0. El revisor de XML sí ve los errores
t('0 el revisor de XML ve lo mal formado', ['<a><b></a>', '<a>&</a>', '<a x="1" x="2"/>', '<a/><b/>', '<a x="<"/>', '<p:a/>', '<a>\u0001</a>'].every(x => xmlError(x) !== null) && xmlError('<?xml version="1.0"?><a xmlns:p="u"><p:b c="&amp;"/>t &lt; &#10;</a>') === null);

// A. Las dos plantillas, con logo, son paquetes válidos
const company = X.writeXlsx(Ld.templateSheets(list, '2026-11', book, { now, for: 'HB' }));
const forDist = X.writeXlsx(Ld.distributorTemplate(list[1], 2026, book('acme-trading'), { now }));
checkPackage('A general', company);
checkPackage('A distribuidor', forDist);
const cp = X.xlsxParts(company); const draw = cp.get('xl/drawings/drawing1.xml')?.toString('utf8') || '';
const logo = cp.get('xl/media/image1.png'); const sz = X.pngSize(logo);
t('A el logo de public/brands va adentro, del tamaño pedido', !!sz && sz.width === 243 && sz.height === 90 && /<xdr:ext cx="(\d+)" cy="571500"\/>/.test(draw) && Number(draw.match(/<xdr:ext cx="(\d+)"/)![1]) === Math.round(243 * 60 / 90) * 9525, draw.slice(0, 200));
t('A la fecha de hoy es la de Panamá', /Generated 30 Nov 2026/.test(X.readXlsx(company)[2].join(' ')));

// B. Sin logo, con un logo que no es PNG y con un logo en una hoja simple
const noLogo = X.writeXlsx(Ld.templateSheets(list, '2026-11', book, { logo: null }));
const junk = X.writeXlsx([{ name: 'S', rows: [['a']], logo: { png: Buffer.from('no soy un png'), width: 10, height: 10 } }]);
checkPackage('B sin logo', noLogo);
t('B sin logo: sin dibujo ni imagen, y el título empieza en A', ![...X.xlsxParts(noLogo).keys()].some(n => /drawing|media/.test(n)) && X.readXlsx(noLogo)[0][0] === 'S.M. Jaleel · Distributor Scorecard');
t('B un logo que no es PNG se omite', ![...X.xlsxParts(junk).keys()].some(n => /drawing|media/.test(n)));
t('B pngSize', X.pngSize(logo) !== null && X.pngSize(Buffer.from('xx')) === null && X.pngSize(null) === null);

// C. La hoja simple de siempre: primera fila en negrita, se lee igual
const plainRows = [['Distributor', 'Month', 'KPI'], ['A & B <c>', '2026-11', 96.5], ['x\u0001y "q"', '', null]];
const plain = X.writeXlsx([{ name: 'Sheet: one/two?', rows: plainRows }]);
checkPackage('C simple', plain);
const ps = X.xlsxParts(plain).get('xl/worksheets/sheet1.xml')!.toString('utf8');
t('C negrita solo en la primera fila', (ps.match(/<c r="[A-Z]+1"[^>]*s="1"/g) || []).length === 3 && !/<c r="[A-Z]+[2-9]"[^>]*\bs="/.test(ps));
t('C se lee igual (escapes y caracteres de control)', JSON.stringify(X.readXlsx(plain)) === JSON.stringify([['Distributor', 'Month', 'KPI'], ['A & B <c>', '2026-11', '96.5'], ['xy "q"']]), JSON.stringify(X.readXlsx(plain)));
t('C nombre de hoja limpio', /<sheet name="Sheet  one two "/.test(X.xlsxParts(plain).get('xl/workbook.xml')!.toString('utf8')));

// D. La tabla se encuentra debajo de la franja aunque el título y los nombres digan «Distributor»
const rowsC = X.readXlsx(company); const LC = Ld.detectLayout(rowsC);
t('D general: encabezados en la fila 5, todos los indicadores', LC.headerRow === 4 && LC.mode === 'wide' && LC.columns.filter(c => c.target.startsWith('kpi:')).length === SMJ.kpis.length + 1 && /Distributor/.test(rowsC[0].join(' ')));
const TC = Ld.tableItems(rowsC, LC, { year: 2026 }, list);
t('D general: lo cargado vuelve (Lumnat 96.5 y 38, con el nombre raro de Acme bien escrito)', TC.items.length === 2 && TC.items.some(i => i.kpi === 'vol' && i.v === 96.5 && i.ym === '2026-11') && TC.items.some(i => i.kpi === 'pay' && i.v === 38) && rowsC.some(r => r[0] === 'Acme Trading & Co. <Ltd>') && !TC.problems.length, JSON.stringify(TC));
const rowsD = X.readXlsx(X.writeXlsx(Ld.distributorTemplate({ ...list[0], owner: null }, 2026, book('lumnat-distributors-ltd'), { now })));
const LD = Ld.detectLayout(rowsD); const TD = Ld.tableItems(rowsD, LD, { year: 2026 }, list);
t('D distribuidor: encabezados en la fila 8 aunque se llame «Distributors Ltd»', LD.headerRow === 7 && LD.columns.filter(c => c.target.startsWith('kpi:')).length === SMJ.kpis.filter(k => k.source === 'distributor').length);
t('D distribuidor: lo cargado vuelve a su mes', TD.items.length === 2 && TD.items.every(i => i.ym === '2026-03' && i.slug === 'lumnat-distributors-ltd') && TD.items.some(i => i.kpi === 'sellout' && i.v === -3) && !TD.problems.length, JSON.stringify(TD));
const flatD = rowsD.flat().join('\n');
t('D distribuidor: sin contacto, igual dice cómo devolverla', /Email it back to your SMJ contact/.test(flatD) && !/Your SMJ contact:/.test(flatD));
t('D distribuidor con contacto y ciudad', /Castries, St\. Lucia/.test(X.readXlsx(forDist)[1].join(' ')) && /Jenna/.test(X.readXlsx(forDist)[2].join(' ')));

console.log(`\n${ok} bien, ${bad} mal`);
if (bad) process.exit(1);
