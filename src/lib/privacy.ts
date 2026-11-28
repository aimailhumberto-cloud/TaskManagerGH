/**
 * Quién ve cada ficha. Una sola regla para todo: la vista 3D de otros cerebros, las consultas de los agentes y la tarjeta.
 *
 * Niveles (campo `visibility` de la ficha):
 *   public        Abierta: toda la compañía la ve completa.
 *   shared        Compartida: la ven completa los equipos o personas de `shared_with` (ids de cuenta o «equipo:<nombre>»);
 *                 los demás la ven con candado.
 *   private       Privada: los demás ven que existe (la esfera y sus conexiones) con candado, sin título ni contenido.
 *   confidential  Confidencial: no aparece para nadie más (ni la esfera ni sus conexiones).
 * Una ficha sin nivel toma el del cerebro (Ajustes → visibilidadPorDefecto; si no se eligió: el principal y el de la
 * compañía son abiertos, el de cada persona es privado). Un valor que no se entiende cuenta como privada: nunca sale de más.
 * El dueño del cerebro ve todo lo suyo. Owner y Admin ven todo (queda registrado); un agente nunca hereda ese permiso.
 */
// Sin importar cuentas (fs): este archivo también lo usa la pantalla.
const TOP_ROLES = ['Owner', 'Admin'];

export type Level = 'public' | 'shared' | 'private' | 'confidential';
export const LEVELS: Level[] = ['public', 'shared', 'private', 'confidential'];
export type Access = 'full' | 'locked' | 'hidden';
export interface Viewer {
  /** Cerebro propio de quien mira. */
  brainId: string;
  /** Cuenta de quien mira (para «compartida con personas»). */
  accountId?: string;
  /** Rol de la persona. Vacío para un agente: un agente nunca ve más que lo compartido. */
  role?: string;
  /** Equipos de la persona. */
  teams?: string[];
}

const ALIASES: Record<string, Level> = {
  public: 'public', abierta: 'public', abierto: 'public', open: 'public',
  shared: 'shared', compartida: 'shared', compartido: 'shared',
  private: 'private', privada: 'private', privado: 'private',
  confidential: 'confidential', confidencial: 'confidential',
};
export const normLevel = (v: unknown): Level | null => (typeof v === 'string' ? ALIASES[v.trim().toLowerCase()] || null : null);

/** El nivel de una ficha: el suyo si lo tiene; si no tiene, el del cerebro; si tiene uno raro, privada. */
export function levelOf(fm: Record<string, any> | undefined, brainDefault: Level): Level {
  const raw = fm?.visibility;
  if (raw === undefined || raw === null || raw === '') return brainDefault;
  return normLevel(raw) || 'private';
}

/** Nombre de equipo en forma estable: minúsculas, sin acentos, con guiones. */
export const teamSlug = (t: unknown): string => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
export const TEAM_PREFIX = 'equipo:';

/** ¿Esta ficha compartida incluye a quien mira (por su cerebro, su cuenta o uno de sus equipos)? */
export function sharedWithViewer(sharedWith: unknown, v: Viewer): boolean {
  const list = (Array.isArray(sharedWith) ? sharedWith : typeof sharedWith === 'string' ? [sharedWith] : []).map(x => String(x).trim().toLowerCase());
  if (list.includes(v.brainId.toLowerCase())) return true;
  if (v.accountId && list.includes(v.accountId.toLowerCase())) return true;
  const mine = new Set((v.teams || []).map(teamSlug));
  return list.some(x => x.startsWith(TEAM_PREFIX) && mine.has(teamSlug(x.slice(TEAM_PREFIX.length))));
}

/** Qué ve `viewer` de una ficha del cerebro `ownerBrainId`. */
export function accessTo(fm: Record<string, any> | undefined, ownerBrainId: string, brainDefault: Level, viewer: Viewer): Access {
  if (viewer.brainId === ownerBrainId) return 'full';
  if (viewer.role && TOP_ROLES.includes(viewer.role)) return 'full';
  const lv = levelOf(fm, brainDefault);
  if (lv === 'public') return 'full';
  if (lv === 'shared') return sharedWithViewer(fm?.shared_with, viewer) ? 'full' : 'locked';
  if (lv === 'private') return 'locked';
  return 'hidden';
}

/** Nivel por defecto de un cerebro: el elegido en Ajustes o, si no, abierto para el principal y la compañía, privado para el resto. */
export function defaultLevelFor(brainId: string, chosen?: unknown): Level {
  const c = normLevel(chosen);
  if (c && c !== 'shared') return c;
  return brainId === 'hb' || brainId === 'compania' ? 'public' : 'private';
}

export const LEVEL_NAMES: Record<Level, [string, string]> = {
  public: ['Abierta', 'Open'], shared: ['Compartida', 'Shared'], private: ['Privada', 'Private'], confidential: ['Confidencial', 'Confidential'],
};
