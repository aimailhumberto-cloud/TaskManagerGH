/**
 * Excel mínimo, sin librerías: leer la primera hoja de un .xlsx (texto, números, porcentajes y fechas) y escribir un .xlsx
 * (plantillas con estilos, celdas combinadas, ayuda por celda y el logo). Un .xlsx es un ZIP con XML adentro; aquí se lee y escribe ese ZIP con zlib de Node.
 * Límites para no abrir bombas: 15 MB el archivo, 40 MB lo descomprimido, 5000 filas, 200 columnas.
 */
import * as zlib from 'zlib';

export class XlsxError extends Error {}
const MAX_FILE = 15 * 1024 * 1024, MAX_OUT = 40 * 1024 * 1024, MAX_ROWS = 5000, MAX_COLS = 200;

// ---------------- ZIP ----------------

function unzip(buf: Buffer, want: (name: string) => boolean): Map<string, Buffer> {
  if (buf.length > MAX_FILE) throw new XlsxError('The file is larger than 15 MB.');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new XlsxError('This is not an Excel file (.xlsx).');
  const count = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>(); let total = 0;
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new XlsxError('The Excel file is damaged.');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    if (!want(name)) continue;
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new XlsxError('The Excel file is damaged.');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    total += usize; if (total > MAX_OUT) throw new XlsxError('The Excel file is too big once opened.');
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_OUT }) : null;
    if (!data) throw new XlsxError('The Excel file uses a compression this app cannot read.');
    out.set(name, data);
  }
  return out;
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Buffer): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function zip(files: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [], centrals: Buffer[] = []; let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), data = zlib.deflateRawSync(f.data), crc = crc32(f.data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(f.data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(f.data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, name, data); centrals.push(ch, name); off += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(centrals); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

// ---------------- leer ----------------

const ent = (s: string) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e: string) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()] ?? (e[1] === 'x' || e[1] === 'X' ? String.fromCodePoint(parseInt(e.slice(2), 16)) : String.fromCodePoint(Number(e.slice(1)))));
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => ent(m[1])).join('');
const colIndex = (ref: string) => { const L = (ref.match(/^[A-Z]+/) || [''])[0]; let n = 0; for (const ch of L) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
/** Fecha de Excel (días desde 1899-12-30) a AAAA-MM-DD. */
export const excelDate = (n: number) => new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);

/** Primera hoja del libro como filas de texto. Porcentajes salen ×100 («96» y no «0.96»); fechas, AAAA-MM-DD. */
export function readXlsx(buf: Buffer): string[][] {
  const sheets = readXlsxSheets(buf, { first: true });
  if (!sheets.length) throw new XlsxError('The Excel file has no sheets.');
  return sheets[0].rows;
}

/**
 * Todas las hojas del libro, con su nombre y en su orden, como filas de texto (mismas reglas que readXlsx).
 * `maxRows` sube el tope de filas por hoja (para los datos del distribuidor: venta por día y cliente).
 */
export function readXlsxSheets(buf: Buffer, opts: { maxRows?: number; first?: boolean } = {}): { name: string; rows: string[][] }[] {
  const maxRows = Math.min(opts.maxRows ?? MAX_ROWS, 300_000);
  const files = unzip(buf, n => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(n));
  const wb = files.get('xl/workbook.xml')?.toString('utf8') || '';
  const rels = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') || '';
  const targetOf = (rid: string) => {
    let target = (rels.match(new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`)) || rels.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`)) || [])[1] || '';
    target = target ? 'xl/' + target.replace(/^\/?xl\//, '').replace(/^\//, '') : '';
    return files.has(target) ? target : '';
  };
  const listed = [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)].map(m => ({ name: ent((m[1].match(/\bname="([^"]*)"/) || [])[1] || ''), file: targetOf((m[1].match(/\br:id="([^"]+)"/) || [])[1] || '') })).filter(x => x.file);
  const sheets = listed.length ? listed : [...files.keys()].filter(n => n.startsWith('xl/worksheets/')).sort().map((f, i) => ({ name: `Sheet${i + 1}`, file: f }));
  if (!sheets.length) throw new XlsxError('The Excel file has no sheets.');
  const shared = [...(files.get('xl/sharedStrings.xml')?.toString('utf8') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => texts(m[1]));
  const styles = files.get('xl/styles.xml')?.toString('utf8') || '';
  const fmts = new Map([...styles.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)].map(m => [Number(m[1]), ent(m[2])]));
  const xfs = [...((styles.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/) || [''])[0]).matchAll(/<xf\b([^>]*)/g)].map(m => Number((m[1].match(/numFmtId="(\d+)"/) || [])[1] || 0));
  const kind = (s: number): 'pct' | 'date' | '' => {
    const id = xfs[s] ?? 0; const code = fmts.get(id) || '';
    if (id === 9 || id === 10 || code.includes('%')) return 'pct';
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (code && /[dmy]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]/g, '')) && !/[0#]/.test(code))) return 'date';
    return '';
  };
  const parse = (xml: string): string[][] => {
    const rows: string[][] = [];
    // Excel guarda una fila vacía con alto propio como <row .../>: sin el «/>» se tragaría la fila siguiente.
    for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const r = Number((rm[1].match(/\br="(\d+)"/) || [])[1] || rows.length + 1) - 1;
      if (r >= maxRows) { if (opts.first) break; throw new XlsxError(`A sheet has more than ${maxRows.toLocaleString('en-US')} rows. Split the file by period.`); }
      const row: string[] = [];
      for (const cm of (rm[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const at = cm[1]; const ref = (at.match(/\br="([A-Z]+\d+)"/) || [])[1]; const c = ref ? colIndex(ref) : row.length;
        if (c >= MAX_COLS) continue;
        const t = (at.match(/\bt="(\w+)"/) || [])[1] || ''; const s = Number((at.match(/\bs="(\d+)"/) || [])[1] || 0);
        const inner = cm[2] || ''; const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        let val = '';
        if (t === 's') val = shared[Number(v)] ?? '';
        else if (t === 'inlineStr') val = texts(inner);
        else if (t === 'str' || t === 'e') val = v !== undefined ? ent(v) : '';
        else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
        else if (v !== undefined) { const n = Number(v); const k = kind(s); val = !Number.isFinite(n) ? ent(v) : k === 'pct' ? String(Math.round(n * 1e6) / 1e4) : k === 'date' ? excelDate(n) : String(n); }
        row[c] = val;
      }
      rows[r] = Array.from({ length: row.length }, (_, i) => row[i] ?? '');
    }
    return Array.from({ length: rows.length }, (_, i) => rows[i] || []);
  };
  const out: { name: string; rows: string[][] }[] = [];
  for (const sh of opts.first ? sheets.slice(0, 1) : sheets) {
    // La primera hoja con el tope de siempre (5000 filas); las demás, con el que se pida.
    out.push({ name: sh.name, rows: parse(files.get(sh.file)!.toString('utf8')) });
  }
  return out;
}

// ---------------- escribir ----------------

/** Estilos con nombre de las plantillas (colores de SMJ: azul #0A3FBF, azul marino #0B1F4D). */
export type Style = 'bold' | 'title' | 'subtitle' | 'meta' | 'header' | 'headerLeft' | 'group' | 'input' | 'info' | 'infoCenter'
  | 'label' | 'help' | 'lead' | 'cell' | 'cellBold' | 'code' | 'step' | 'stepNum';
export type Value = string | number | null;
export interface StyledCell { v: Value; s?: Style }
/** Imagen PNG (el logo) en píxeles de pantalla, anclada a una celda (por defecto A1, con un margen chico). */
export interface Logo { png: Buffer; width: number; height: number; col?: number; row?: number; dx?: number; dy?: number }
/** Ayuda al pararse en la celda (Excel la muestra en un globo). number: avisa, sin impedir, si lo escrito no es un número. */
export interface Tip { range: string; title: string; text: string; number?: boolean }
export interface Sheet {
  name: string;
  rows: (Value | StyledCell)[][];
  widths?: number[];
  /** Fila 1 fija. */
  freezeHeader?: boolean;
  /** Filas (y columnas) de arriba fijas; gana sobre freezeHeader. */
  freeze?: { rows: number; cols?: number };
  /** false: sin líneas de cuadrícula. */
  grid?: boolean;
  /** Alto en puntos por fila (0 = fila 1). */
  heights?: Record<number, number>;
  /** Celdas combinadas, «B1:H1». */
  merges?: string[];
  tips?: Tip[];
  logo?: Logo | null;
  /** Color de la pestaña, RRGGBB. */
  tab?: string;
  landscape?: boolean;
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const attr = (s: string) => esc(s).replace(/\r?\n/g, '&#10;').replace(/\t/g, ' ');
export const colName = (i: number) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

/** Ancho y alto de un PNG (o null si no es un PNG). */
export function pngSize(b: Buffer | null | undefined): { width: number; height: number } | null {
  if (!b || b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.readUInt32BE(4) !== 0x0d0a1a0a || b.toString('latin1', 12, 16) !== 'IHDR') return null;
  const width = b.readUInt32BE(16), height = b.readUInt32BE(20);
  return width > 0 && height > 0 && width <= 10000 && height <= 10000 ? { width, height } : null;
}

// Paleta y estilos. 0 y 1 de los rellenos son obligatorios en Excel (none y gray125).
const BLUE = '0A3FBF', NAVY = '0B1F4D', GREY = '4A5A75', MUTED = '7A8AA3', LINE = 'C9D8F2', LIGHT = 'E8EEF9', SOFT = 'F4F6FB', WHITE = 'FFFFFF';
const FONTS: { sz: number; b?: boolean; c?: string }[] = [
  { sz: 11 }, { sz: 11, b: true }, { sz: 18, b: true, c: BLUE }, { sz: 12, c: GREY }, { sz: 10, c: MUTED }, { sz: 10, b: true, c: WHITE },
  { sz: 10, b: true, c: NAVY }, { sz: 11, c: NAVY }, { sz: 9, b: true, c: BLUE }, { sz: 9, c: GREY }, { sz: 10, c: NAVY }, { sz: 10, b: true, c: BLUE },
  { sz: 12, b: true, c: WHITE },
];
const FILLS = [BLUE, LIGHT, SOFT]; // fillId 2, 3, 4
const BORDERS: { c: string; sides: ('left' | 'right' | 'top' | 'bottom')[]; style?: string }[] = [
  { c: LINE, sides: ['left', 'right', 'top', 'bottom'] }, // 1: fino claro (donde se llena)
  { c: WHITE, sides: ['left', 'right', 'top', 'bottom'] }, // 2: fino blanco (separa celdas con color)
  { c: BLUE, sides: ['bottom'], style: 'medium' }, // 3: raya azul bajo la franja de arriba
];
interface Xf { font: number; fill?: number; border?: number; h?: 'left' | 'center' | 'right'; v?: 'top' | 'center'; wrap?: boolean; indent?: number }
const XF: Record<Style, Xf> = {
  bold: { font: 1 },
  title: { font: 2, v: 'center' },
  subtitle: { font: 3, v: 'center' },
  meta: { font: 4, border: 3, v: 'center' },
  header: { font: 5, fill: 2, border: 2, h: 'center', v: 'center', wrap: true },
  headerLeft: { font: 5, fill: 2, border: 2, h: 'left', v: 'center', wrap: true, indent: 1 },
  group: { font: 6, fill: 3, border: 2, h: 'center', v: 'center' },
  input: { font: 7, border: 1, h: 'right', v: 'center', indent: 1 },
  info: { font: 7, fill: 4, border: 1, h: 'left', v: 'center', indent: 1 },
  infoCenter: { font: 7, fill: 4, border: 1, h: 'center', v: 'center' },
  label: { font: 8, fill: 3, border: 2, h: 'left', v: 'top', wrap: true, indent: 1 },
  help: { font: 9, fill: 4, border: 2, h: 'left', v: 'top', wrap: true },
  lead: { font: 10, fill: 4, border: 2, h: 'left', v: 'center', wrap: true, indent: 1 },
  cell: { font: 10, border: 1, h: 'left', v: 'top', wrap: true },
  cellBold: { font: 6, border: 1, h: 'left', v: 'top', wrap: true },
  code: { font: 11, border: 1, h: 'left', v: 'top' },
  step: { font: 7, h: 'left', v: 'center', wrap: true, indent: 1 },
  stepNum: { font: 12, fill: 2, border: 2, h: 'center', v: 'center' },
};
const STYLES = Object.keys(XF) as Style[];
const xfId = (s: Style) => STYLES.indexOf(s) + 1; // 0 es el normal

const color = (c: string) => `<color rgb="FF${c}"/>`;
const STYLES_XML = (() => {
  const fonts = FONTS.map(f => `<font>${f.b ? '<b/>' : ''}<sz val="${f.sz}"/>${f.c ? color(f.c) : ''}<name val="Calibri"/><family val="2"/></font>`).join('');
  const fills = '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' + FILLS.map(c => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`).join('');
  const side = (b: (typeof BORDERS)[number], s: 'left' | 'right' | 'top' | 'bottom') => (b.sides.includes(s) ? `<${s} style="${b.style || 'thin'}">${color(b.c)}</${s}>` : `<${s}/>`);
  const borders = '<border><left/><right/><top/><bottom/><diagonal/></border>' + BORDERS.map(b => `<border>${(['left', 'right', 'top', 'bottom'] as const).map(s => side(b, s)).join('')}<diagonal/></border>`).join('');
  const xf = (x: Xf) => {
    const al = x.h || x.v || x.wrap ? `<alignment${x.h ? ` horizontal="${x.h}"` : ''}${x.v ? ` vertical="${x.v}"` : ''}${x.wrap ? ' wrapText="1"' : ''}${x.indent ? ` indent="${x.indent}"` : ''}/>` : '';
    return `<xf numFmtId="0" fontId="${x.font}" fillId="${x.fill || 0}" borderId="${x.border || 0}" xfId="0" applyFont="1"${x.fill ? ' applyFill="1"' : ''}${x.border ? ' applyBorder="1"' : ''}${al ? ' applyAlignment="1">' + al + '</xf>' : '/>'}`;
  };
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<fonts count="${FONTS.length}">${fonts}</fonts><fills count="${FILLS.length + 2}">${fills}</fills><borders count="${BORDERS.length + 1}">${borders}</borders>`
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${STYLES.length + 1}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${STYLES.map(s => xf(XF[s])).join('')}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
})();

const NS = 'http://schemas.openxmlformats.org';
const REL = `${NS}/officeDocument/2006/relationships`;
const isStyled = (c: unknown): c is StyledCell => c !== null && typeof c === 'object';
const okRange = (r: string) => /^[A-Z]{1,3}[1-9]\d{0,6}(:[A-Z]{1,3}[1-9]\d{0,6})?$/.test(r);

function sheetXml(sh: Sheet, index: number, drawing: boolean): string {
  // Sin estilos (hoja simple): la primera fila va en negrita, como siempre.
  const plain = !sh.rows.some(r => r.some(isStyled));
  let maxC = 0;
  const body = sh.rows.map((r, ri) => {
    const cells = r.map((c, ci) => {
      const { v, s } = isStyled(c) ? c : { v: c, s: plain && ri === 0 ? ('bold' as Style) : undefined };
      const ref = `${colName(ci)}${ri + 1}`; const st = s ? ` s="${xfId(s)}"` : '';
      const empty = v === null || v === undefined || v === '';
      if (empty && !(isStyled(c) && s)) return '';
      maxC = Math.max(maxC, ci + 1);
      if (empty) return `<c r="${ref}"${st}/>`;
      return typeof v === 'number' && Number.isFinite(v) ? `<c r="${ref}"${st}><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
    }).join('');
    const ht = sh.heights?.[ri];
    // Siempre <row>…</row> (nunca <row/>): así lo lee readXlsx de cualquier versión.
    return cells || ht ? `<row r="${ri + 1}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells}</row>` : '';
  }).join('');
  const fz = sh.freeze || (sh.freezeHeader ? { rows: 1, cols: 0 } : null);
  const fr = Math.max(0, fz?.rows || 0), fc = Math.max(0, fz?.cols || 0);
  let pane = '';
  if (fr || fc) {
    const tl = `${colName(fc)}${fr + 1}`; const active = fr && fc ? 'bottomRight' : fr ? 'bottomLeft' : 'topRight';
    pane = `<pane${fc ? ` xSplit="${fc}"` : ''}${fr ? ` ySplit="${fr}"` : ''} topLeftCell="${tl}" activePane="${active}" state="frozen"/><selection pane="${active}" activeCell="${tl}" sqref="${tl}"/>`;
  }
  const view = `<sheetViews><sheetView${sh.grid === false ? ' showGridLines="0"' : ''}${index === 0 ? ' tabSelected="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews>`;
  const pr = sh.tab || sh.landscape ? `<sheetPr>${sh.tab ? `<tabColor rgb="FF${sh.tab}"/>` : ''}${sh.landscape ? '<pageSetUpPr fitToPage="1"/>' : ''}</sheetPr>` : '';
  const dim = `<dimension ref="A1${sh.rows.length > 1 || maxC > 1 ? `:${colName(Math.max(0, maxC - 1))}${Math.max(1, sh.rows.length)}` : ''}"/>`;
  const cols = sh.widths?.length ? `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const merges = (sh.merges || []).filter(m => okRange(m) && m.includes(':'));
  const mergeXml = merges.length ? `<mergeCells count="${merges.length}">${merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
  // Excel exige: título ≤ 32 letras, texto ≤ 255; si no, pide «reparar» el archivo.
  const tips = (sh.tips || []).filter(t => okRange(t.range));
  const tipXml = tips.length ? `<dataValidations count="${tips.length}">${tips.map(t => `<dataValidation${t.number ? ' type="decimal" errorStyle="warning" operator="between"' : ''} allowBlank="1" showInputMessage="1"${t.number ? ' showErrorMessage="1" errorTitle="Numbers only" error="Type just the number, like 96 or 45. Leave it empty if you don’t have it yet."' : ''} promptTitle="${attr(t.title.slice(0, 32))}" prompt="${attr(t.text.slice(0, 255))}" sqref="${t.range}">${t.number ? '<formula1>-1000000</formula1><formula2>10000000</formula2>' : ''}</dataValidation>`).join('')}</dataValidations>` : '';
  const page = `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>${sh.landscape ? '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>' : ''}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${REL}">${pr}${dim}${view}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${body}</sheetData>${mergeXml}${tipXml}${page}${drawing ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
}

/** El dibujo con el logo: una imagen anclada a una celda, de tamaño fijo (1 px = 9525 EMU). */
function drawingXml(l: Logo): string {
  const emu = (px: number) => Math.round(px * 9525);
  const cx = emu(l.width), cy = emu(l.height);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="${NS}/drawingml/2006/spreadsheetDrawing" xmlns:a="${NS}/drawingml/2006/main" xmlns:r="${REL}">`
    + `<xdr:oneCellAnchor><xdr:from><xdr:col>${l.col || 0}</xdr:col><xdr:colOff>${emu(l.dx ?? 8)}</xdr:colOff><xdr:row>${l.row || 0}</xdr:row><xdr:rowOff>${emu(l.dy ?? 6)}</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/>`
    + `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo" descr="S.M. Jaleel"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>`
    + `<xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>`
    + `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`;
}

/**
 * Libro .xlsx con una o más hojas. Hoja simple (sin estilos): la primera fila va en negrita.
 * Con estilos: cada celda puede ser { v, s }; además alto de filas, celdas combinadas, ayuda por celda, sin cuadrícula y logo.
 */
export function writeXlsx(sheets: Sheet[]): Buffer {
  const B = (s: string) => Buffer.from(s, 'utf8');
  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  // Un dibujo (y su imagen) por hoja con logo; un logo que no es PNG se omite.
  const drawings: { sheet: number; n: number; logo: Logo }[] = [];
  sheets.forEach((s, i) => { if (s.logo && pngSize(s.logo.png) && s.logo.width > 0 && s.logo.height > 0) drawings.push({ sheet: i, n: drawings.length + 1, logo: s.logo }); });
  const drawingOf = (i: number) => drawings.find(d => d.sheet === i) || null;
  const types = `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${drawings.length ? '<Default Extension="png" ContentType="image/png"/>' : ''}`
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
    + drawings.map(d => `<Override PartName="/xl/drawings/drawing${d.n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join('');
  const files = [
    { name: '[Content_Types].xml', data: B(`${XML}<Types xmlns="${NS}/package/2006/content-types">${types}</Types>`) },
    { name: '_rels/.rels', data: B(`${XML}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
    { name: 'xl/workbook.xml', data: B(`${XML}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`) },
    { name: 'xl/_rels/workbook.xml.rels', data: B(`${XML}<Relationships xmlns="${NS}/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`) },
    { name: 'xl/styles.xml', data: B(STYLES_XML) },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: B(sheetXml(s, i, !!drawingOf(i))) })),
    ...drawings.flatMap(d => [
      { name: `xl/worksheets/_rels/sheet${d.sheet + 1}.xml.rels`, data: B(`${XML}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing${d.n}.xml"/></Relationships>`) },
      { name: `xl/drawings/drawing${d.n}.xml`, data: B(drawingXml(d.logo)) },
      { name: `xl/drawings/_rels/drawing${d.n}.xml.rels`, data: B(`${XML}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/image" Target="../media/image${d.n}.png"/></Relationships>`) },
      { name: `xl/media/image${d.n}.png`, data: d.logo.png },
    ]),
  ];
  return zip(files);
}

/** Todas las partes del .xlsx y, al revés, un .xlsx con partes cambiadas (para las pruebas: «como lo guarda Excel»). */
export const xlsxParts = (buf: Buffer) => unzip(buf, () => true);
export const xlsxFromParts = (parts: Map<string, Buffer>) => zip([...parts].map(([name, data]) => ({ name, data })));
