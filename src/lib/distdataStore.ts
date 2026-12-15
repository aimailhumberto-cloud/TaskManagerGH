/**
 * Almacén de los datos del distribuidor: carpeta propia en el disco (en Render, el disco persistente), FUERA del vault y del repositorio.
 *   <dir>/_master/skus.json          maestro de productos SMJ
 *   <dir>/_master/mappings.json      columnas reconocidas por firma (tabla + encabezados)
 *   <dir>/<slug>/data.json           las 6 tablas y los períodos cargados
 *   <dir>/<slug>/params.json         parámetros del distribuidor (cobertura, tránsito…)
 *   <dir>/<slug>/equiv.json          equivalencias: código del distribuidor → sku SMJ
 *   <dir>/<slug>/loads.jsonl         registro de cargas (quién, cuándo, qué período, alertas)
 *   <dir>/<slug>/originals/          el archivo original de cada carga
 * DISTDATA_DIR (ruta absoluta) la cambia. Nada de esto va a un modelo de IA.
 */
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_PARAMS, Dataset, Params, Period, SkuMaster, TableName, emptyDataset } from './distdata';
import { isSlug } from './scorecard';

export class DistDataError extends Error { constructor(message: string, public status = 400) { super(message); } }

export function distdataDir(): string {
  const configured = process.env.DISTDATA_DIR;
  if (configured) {
    if (!path.isAbsolute(configured)) throw new DistDataError('DISTDATA_DIR must be an absolute path.', 500);
    return path.resolve(configured);
  }
  const { getPrimaryVaultPath } = require('./smjBrainService');
  return path.join(path.dirname(path.resolve(getPrimaryVaultPath())), 'distdata');
}
const file = (...p: string[]) => path.join(distdataDir(), ...p);
const slugDir = (slug: string) => { if (!isSlug(slug)) throw new DistDataError('Unknown distributor.', 404); return file(slug); };

function writeJson(f: string, data: unknown) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data)); fs.renameSync(tmp, f);
}
function readJson<T>(f: string): T | null { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }

// ---------------- maestro de productos ----------------

export const listSkus = (): SkuMaster[] => readJson<{ skus: SkuMaster[] }>(file('_master', 'skus.json'))?.skus || [];
const cleanSku = (x: any): SkuMaster | null => {
  const code = String(x?.code ?? '').trim().slice(0, 40); const brand = String(x?.brand ?? '').trim().slice(0, 40);
  if (!code || !brand) return null;
  const n = (v: unknown) => { const k = Number(v); return Number.isFinite(k) && k > 0 ? Math.round(k) : undefined; };
  const s = (v: unknown, m = 40) => { const k = String(v ?? '').trim().slice(0, m); return k || undefined; };
  return { code, brand, flavour: s(x.flavour), size: s(x.size, 20), unitsPerCase: n(x.unitsPerCase), shelfLifeDays: n(x.shelfLifeDays), priority: x.priority === true || /^(yes|si|sí|true|1|y)$/i.test(String(x.priority ?? '')), active: x.active !== false && !/^(no|false|0|n)$/i.test(String(x.active ?? '')) };
};
/** Guarda productos: los que vienen se agregan o reemplazan por código; `replace` deja solo los que vienen. */
export function saveSkus(input: unknown[], replace = false): SkuMaster[] {
  const incoming = input.map(cleanSku).filter((x): x is SkuMaster => !!x);
  const byCode = new Map((replace ? [] : listSkus()).map(s => [s.code, s]));
  for (const s of incoming) byCode.set(s.code, s);
  const skus = [...byCode.values()].sort((a, b) => a.brand.localeCompare(b.brand) || a.code.localeCompare(b.code)).slice(0, 2000);
  writeJson(file('_master', 'skus.json'), { skus, updatedAt: new Date().toISOString() });
  return skus;
}
export function deleteSku(code: string): void { writeJson(file('_master', 'skus.json'), { skus: listSkus().filter(s => s.code !== code), updatedAt: new Date().toISOString() }); }

// ---------------- columnas recordadas ----------------

export function rememberedFields(table: TableName, signature: string): Record<string, string> | null {
  return readJson<Record<string, Record<string, string>>>(file('_master', 'mappings.json'))?.[`${table}|${signature}`] || null;
}
export function rememberFields(table: TableName, signature: string, mapping: Record<string, string>) {
  const all = readJson<Record<string, Record<string, string>>>(file('_master', 'mappings.json')) || {};
  all[`${table}|${signature}`] = mapping;
  const keys = Object.keys(all); for (const k of keys.slice(0, Math.max(0, keys.length - 300))) delete all[k];
  writeJson(file('_master', 'mappings.json'), all);
}

// ---------------- por distribuidor ----------------

export function getParams(slug: string): Params { return { ...DEFAULT_PARAMS, ...(readJson<Partial<Params>>(path.join(slugDir(slug), 'params.json')) || {}) }; }
export function saveParams(slug: string, input: Record<string, unknown>): Params {
  const cur = getParams(slug); const next: Params = { ...cur };
  const int = (k: keyof Params, min: number, max: number) => {
    if (input[k] === undefined) return;
    if (input[k] === null || input[k] === '') { if (k === 'universe' || k === 'paymentTerms') (next as any)[k] = null; return; }
    const n = Number(input[k]); if (!Number.isFinite(n) || n < min || n > max) throw new DistDataError(`${k} must be a number from ${min} to ${max}.`);
    (next as any)[k] = Math.round(n);
  };
  int('coverageDays', 1, 365); int('leadTimeDays', 1, 365); int('orderDay', 1, 28); int('orderAheadDays', 0, 365); int('closeDay', 1, 28); int('universe', 1, 1_000_000); int('paymentTerms', 0, 365);
  if (input.level !== undefined) { if (input.level !== 'basic' && input.level !== 'standard') throw new DistDataError('level must be basic or standard.'); next.level = input.level; }
  writeJson(path.join(slugDir(slug), 'params.json'), next);
  return next;
}
export const getEquiv = (slug: string): Record<string, string> => readJson<Record<string, string>>(path.join(slugDir(slug), 'equiv.json')) || {};
export function saveEquiv(slug: string, add: Record<string, string>): Record<string, string> {
  const cur = getEquiv(slug);
  for (const [k, v] of Object.entries(add)) { const kk = String(k).trim().slice(0, 60), vv = String(v ?? '').trim().slice(0, 40); if (!kk) continue; if (vv) cur[kk] = vv; else delete cur[kk]; }
  writeJson(path.join(slugDir(slug), 'equiv.json'), cur);
  return cur;
}

export function getData(slug: string): Dataset { return { ...emptyDataset(), ...(readJson<Dataset>(path.join(slugDir(slug), 'data.json')) || {}) }; }
export function saveData(slug: string, ds: Dataset) { writeJson(path.join(slugDir(slug), 'data.json'), ds); }

export interface LoadRecord {
  id: string; at: string; by: { id: string; name: string }; file: string; original: string | null;
  periods: Pick<Period, 'table' | 'from' | 'to' | 'grain'>[];
  counts: Partial<Record<TableName, number>>; replaced: Partial<Record<TableName, number>>;
  alerts: string[]; summary: string; proposed: { ym: string; kpis: string[] }[];
}
export function listLoads(slug: string, limit = 100): LoadRecord[] {
  let raw = ''; try { raw = fs.readFileSync(path.join(slugDir(slug), 'loads.jsonl'), 'utf8'); } catch { return []; }
  return raw.trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) as LoadRecord; } catch { return null; } }).filter((x): x is LoadRecord => !!x).slice(-limit).reverse();
}
export function addLoad(slug: string, rec: LoadRecord) {
  const f = path.join(slugDir(slug), 'loads.jsonl'); fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify(rec) + '\n');
}
/** Guarda el archivo original tal cual llegó (nombre limpio, con el id de la carga delante). */
export function saveOriginal(slug: string, loadId: string, name: string, buf: Buffer): string {
  const clean = (name || 'file').replace(/[^A-Za-z0-9._ -]+/g, '_').replace(/^\.+/, '').slice(-80) || 'file';
  const rel = path.join('originals', `${loadId}-${clean}`);
  const f = path.join(slugDir(slug), rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf);
  return rel;
}
export function readOriginal(slug: string, rel: string): Buffer | null {
  const base = path.join(slugDir(slug), 'originals'); const f = path.resolve(slugDir(slug), rel);
  if (!f.startsWith(base + path.sep)) return null;
  try { return fs.readFileSync(f); } catch { return null; }
}
/** Distribuidores que ya tienen datos cargados. */
export function slugsWithData(): string[] {
  try { return fs.readdirSync(distdataDir()).filter(n => isSlug(n) && fs.existsSync(path.join(distdataDir(), n, 'data.json'))); } catch { return []; }
}
