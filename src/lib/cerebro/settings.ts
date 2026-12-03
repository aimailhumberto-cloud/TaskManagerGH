/** Ajustes del Cerebro (IA interna) de cada cerebro. Se guardan junto a su registro, fuera de la bóveda. */
import * as fs from 'fs';
import * as path from 'path';
export const AUTO_KINDS = ['agenda', 'novedades', 'contactos', 'cifras'] as const;
export type AutoKind = (typeof AUTO_KINDS)[number];
/**
 * Categorías de aviso fuerte que se PUEDEN aflojar: en vez de mandar el pedido a aprobación, se guarda y queda un aviso en «Por revisar».
 * No están aquí, y por eso nunca se aflojan: delicado (borrar, verificar, compartir), identidad (no se adivina cuál persona), dato verificado y fecha que no cuadra.
 */
export const POLICY_CATEGORIES = ['duplicado', 'pisa_texto', 'campo', 'cobertura', 'jev_duda'] as const;
export type PolicyCategory = (typeof POLICY_CATEGORIES)[number];
export type PolicyAction = 'esperar' | 'avisar';
export interface CerebroSettings {
  /** Modelo por tarea: rápido para archivar y consultar; grande para pedidos largos. */
  models: { rapido: string; grande: string };
  /** Qué se aplica solo, por tipo de cosa. Lo que esté en false espera aprobación. */
  auto: Record<AutoKind, boolean>;
  /** Resumen: 'auto' si todo se aplica solo, 'proponer' si nada, 'mixto' si depende del tipo. */
  mode: 'proponer' | 'auto' | 'mixto';
  /** Un pedido es grande (va a propuesta) si toca más de N fichas o crea más de M. */
  bigTouch: number; bigCreate: number;
  /** ¿Puede un agente con llave aprobar propuestas? Por defecto no: aprueba la persona en la app. */
  agentCanApprove: boolean;
  /** Confianza mínima de Jev para aplicar solo. */
  threshold: number;
  /** ¿Es obligatoria la revisión de Jev? Si está en true y Jev no responde, los planes que no son simples esperan aprobación (en vez de seguir solo con las reglas de la app). */
  jevRequired: boolean;
  /** Seguridad mínima (0–0.95) que debe tener Jev en su puntaje para dar por bueno un plan. 0 = no se exige (por defecto, hasta calibrar con datos reales). */
  jevMinConfidence: number;
  /** Qué hace cada categoría aflojable (ver POLICY_CATEGORIES). Lo que no esté aquí vale «esperar», como siempre. Se afloja con datos: mira cuántas esperas de cada categoría aprobaste tal cual (scripts/esperas.ts). */
  politica: Partial<Record<PolicyCategory, PolicyAction>>;
  /** Idioma de trabajo de este cerebro: el de los textos fijos que la app escribe dentro de las fichas. */
  workLang: 'es' | 'en';
  /** ¿Ya se eligió (o se tomó del idioma de quien lo usa por primera vez)? */
  workLangSet: boolean;
  /** Nivel con que se ve una ficha que no tiene el suyo (ver src/lib/privacy.ts). null = el de siempre según el cerebro. */
  visibilidadPorDefecto: 'public' | 'private' | 'confidential' | null;
  /** Motor de eventos (Jev decide, el modelo escribe, se reparte a todas las fichas que tocó). Apagado por defecto hasta pasar el banco de casos. */
  motorEventos: boolean;
}
const dir = (vaultPath: string) => path.join(path.dirname(path.resolve(vaultPath)), 'dots-sleep', 'cerebro');
const file = (vaultPath: string) => path.join(dir(vaultPath), 'settings.json');
export const cerebroDir = dir;
export function defaults(): CerebroSettings {
  const m = process.env.OLLAMA_MODEL?.trim() || 'gemma4';
  return { models: { rapido: m, grande: process.env.OLLAMA_MODEL_LARGE?.trim() || m }, auto: { agenda: true, novedades: true, contactos: false, cifras: false }, mode: 'mixto', bigTouch: 10, bigCreate: 5, agentCanApprove: false, threshold: 0.6, jevRequired: false, jevMinConfidence: 0, politica: {}, workLang: 'es', workLangSet: false, visibilidadPorDefecto: null, motorEventos: false };
}
// ---------------- Ajustes base (los pone un Owner o Admin en Usuarios) ----------------
// Los cerebros nuevos, y los que nunca cambiaron sus ajustes, usan la base. Si la persona cambia algo, pasan a ser suyos.
// El idioma no va en la base: es de cada persona.
const BASE_KEYS = ['models', 'auto', 'bigTouch', 'bigCreate', 'agentCanApprove', 'threshold', 'thresholdSet', 'jevRequired', 'jevMinConfidence', 'politica', 'visibilidadPorDefecto', 'motorEventos'] as const;
export interface BaseSettings { settings: Record<string, unknown>; savedAt: string; savedBy: string }
export function baseFile(): string {
  if (process.env.BRAIN_BASE_SETTINGS_FILE) return process.env.BRAIN_BASE_SETTINGS_FILE;
  const { getPrimaryVaultPath } = require('../smjBrainService');
  return path.join(path.dirname(path.resolve(getPrimaryVaultPath())), 'accounts', 'brain-base-settings.json');
}
const readJson = (f: string): Record<string, any> | null => { try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } };
export function loadBase(): BaseSettings | null { const j = readJson(baseFile()); return j && j.settings && typeof j.settings === 'object' ? (j as BaseSettings) : null; }
const pickBase = (s: Record<string, any>) => Object.fromEntries(BASE_KEYS.filter(k => s[k] !== undefined).map(k => [k, s[k]]));
/** Guarda como base los ajustes de un cerebro (sin su idioma). */
export function saveBase(fromVault: string, by: string): BaseSettings {
  const s = loadSettings(fromVault) as unknown as Record<string, any>; const raw = readJson(file(fromVault)) || {};
  const b: BaseSettings = { settings: { ...pickBase(s), ...(raw.thresholdSet ? { thresholdSet: true } : {}) }, savedAt: new Date().toISOString(), savedBy: by };
  delete (b.settings as any).mode;
  fs.mkdirSync(path.dirname(baseFile()), { recursive: true }); fs.writeFileSync(baseFile(), JSON.stringify(b, null, 2));
  return b;
}
export function clearBase(): void { try { fs.unlinkSync(baseFile()); } catch { /* no había */ } }
/** ¿Lo guardado en este cerebro es solo de fábrica (o solo su idioma)? Entonces sigue la base. */
function onlyFactory(own: Record<string, any>): boolean {
  const keys = Object.keys(own).filter(k => k !== 'workLang');
  if (!keys.length) return true;
  const mine = parse(own, defaults()) as unknown as Record<string, any>, fab = defaults() as unknown as Record<string, any>;
  return BASE_KEYS.filter(k => k !== 'thresholdSet').every(k => JSON.stringify(mine[k]) === JSON.stringify(fab[k])) && !own.thresholdSet;
}
/** De dónde salen los ajustes de este cerebro: «propios» (alguien los cambió), «base» (los del administrador) o «fabrica». */
export function settingsSource(vaultPath: string): 'propios' | 'base' | 'fabrica' {
  const own = readJson(file(vaultPath));
  if (own && !onlyFactory(own)) return 'propios';
  return loadBase() ? 'base' : 'fabrica';
}
/** Deja que este cerebro siga la base: borra sus ajustes propios y conserva su idioma. */
export function resetToBase(vaultPath: string): void {
  const own = readJson(file(vaultPath)) || {};
  fs.mkdirSync(dir(vaultPath), { recursive: true });
  fs.writeFileSync(file(vaultPath), JSON.stringify(own.workLang === 'en' || own.workLang === 'es' ? { workLang: own.workLang } : {}, null, 2));
}
/** Fija solo el idioma, sin volver «propios» los demás ajustes. */
export function setWorkLang(vaultPath: string, lang: 'es' | 'en'): void {
  const own = readJson(file(vaultPath)) || {};
  fs.mkdirSync(dir(vaultPath), { recursive: true });
  fs.writeFileSync(file(vaultPath), JSON.stringify({ ...own, workLang: lang }, null, 2));
}

export function loadSettings(vaultPath: string): CerebroSettings {
  const d = defaults();
  const own = readJson(file(vaultPath)); const base = loadBase()?.settings;
  if (!own && !base) return d;
  // La base va debajo; lo propio (si alguien lo cambió) va encima. Un archivo con solo lo de fábrica (o solo el idioma) sigue la base.
  const s = base && (!own || onlyFactory(own)) ? { ...base, ...(own?.workLang ? { workLang: own.workLang } : {}) } : (own || {});
  return parse(s, d);
}
function parse(s: Record<string, any>, d: CerebroSettings): CerebroSettings {
  try {
    const str = (v: unknown, f: string) => (typeof v === 'string' && /^[\w.:\-/]{1,80}$/.test(v) ? v : f);
    const num = (v: unknown, f: number, lo: number, hi: number) => (typeof v === 'number' && v >= lo && v <= hi ? v : f);
    // Compatibilidad: un «mode» guardado sin «auto» significa todo o nada.
    const all = s?.auto && typeof s.auto === 'object' ? null : s?.mode === 'auto' ? true : s?.mode === 'proponer' && s?.modeExplicit ? false : null;
    const auto = Object.fromEntries(AUTO_KINDS.map(k => [k, all !== null ? all : typeof s?.auto?.[k] === 'boolean' ? s.auto[k] : d.auto[k]])) as Record<AutoKind, boolean>;
    const on = AUTO_KINDS.filter(k => auto[k]).length;
    return { models: { rapido: str(s?.models?.rapido, d.models.rapido), grande: str(s?.models?.grande, d.models.grande) }, auto, mode: on === AUTO_KINDS.length ? 'auto' : on === 0 ? 'proponer' : 'mixto',
      bigTouch: num(s?.bigTouch, d.bigTouch, 1, 500), bigCreate: num(s?.bigCreate, d.bigCreate, 1, 500), agentCanApprove: s?.agentCanApprove === true, threshold: s?.thresholdSet ? num(s?.threshold, d.threshold, 0.3, 1) : d.threshold, jevRequired: s?.jevRequired === true, jevMinConfidence: num(s?.jevMinConfidence, d.jevMinConfidence, 0, 0.95), politica: Object.fromEntries(POLICY_CATEGORIES.filter(k => s?.politica?.[k] === 'avisar' || s?.politica?.[k] === 'esperar').map(k => [k, s.politica[k]])) as CerebroSettings['politica'], workLang: s?.workLang === 'en' ? 'en' : 'es', workLangSet: s?.workLang === 'en' || s?.workLang === 'es', visibilidadPorDefecto: ['public', 'private', 'confidential'].includes(s?.visibilidadPorDefecto) ? s.visibilidadPorDefecto : null, motorEventos: s?.motorEventos === true };
  } catch { return d; }
}
export function saveSettings(vaultPath: string, patch: Record<string, unknown>): CerebroSettings {
  // Cambiar solo el idioma no vuelve «propios» los demás ajustes (el cerebro sigue la base).
  if (Object.keys(patch).length === 1 && (patch.workLang === 'es' || patch.workLang === 'en')) { setWorkLang(vaultPath, patch.workLang); return loadSettings(vaultPath); }
  const cur = loadSettings(vaultPath);
  // «mode» como atajo: auto = todo solo; proponer = todo espera.
  const fromMode = patch.mode === 'auto' ? Object.fromEntries(AUTO_KINDS.map(k => [k, true])) : patch.mode === 'proponer' ? Object.fromEntries(AUTO_KINDS.map(k => [k, false])) : {};
  const merged = { ...cur, ...patch, models: { ...cur.models, ...((patch.models as object) || {}) }, auto: { ...cur.auto, ...fromMode, ...((patch.auto as object) || {}) }, politica: { ...cur.politica, ...((patch.politica as object) || {}) } };
  delete (merged as any).mode; delete (merged as any).workLangSet;
  if (patch.workLang !== 'en' && patch.workLang !== 'es') { if (cur.workLangSet) (merged as any).workLang = cur.workLang; else delete (merged as any).workLang; } // sin elegir: no se fija por accidente
  if (patch.threshold !== undefined) (merged as any).thresholdSet = true; else if ((cur as any).thresholdSet === undefined) { try { (merged as any).thresholdSet = JSON.parse(fs.readFileSync(file(vaultPath), 'utf8')).thresholdSet === true; } catch {} }
  fs.mkdirSync(dir(vaultPath), { recursive: true });
  fs.writeFileSync(file(vaultPath), JSON.stringify(merged, null, 2));
  return loadSettings(vaultPath); // relee y valida
}
