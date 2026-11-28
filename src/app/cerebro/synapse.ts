// Sinapsis animadas sobre el mapa de siempre: al abrir una ficha, una onda de impulsos viaja por sus conexiones
// y enciende a sus vecinas (que siguen un salto más, más tenue). De vez en cuando una ficha viva se dispara sola.
// No cambia las burbujas ni la tarjeta: solo agrega luz. Con «reducir movimiento» del sistema, no hay disparos sueltos.
import type { NodeData, LinkData } from './types';

interface Pulse { a: string; b: string; bend: number; t: number; sp: number; gen: number; s: number }
interface Edge { id: string; bend: number }
const pulses: Pulse[] = [];
const flash = new Map<string, number>();
let lastWave = 0, lastAmbient = 0, lastNow = 0;
const MAX = 90; // tope de impulsos en vuelo

/** La misma curva que dibuja linkArt (mismo lado y misma comba), para que el impulso viaje encima de la línea. */
function bendOf(s: string, t: string): number {
  const k = s < t ? s + '|' + t : t + '|' + s;
  let h = 0; for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) | 0;
  return (h & 1 ? 1 : -1) * (0.08 + (Math.abs(h >> 3) % 7) / 100);
}
const adjCache = new WeakMap<object, Map<string, Edge[]>>();
function adjacency(links: LinkData[]): Map<string, Edge[]> {
  let m = adjCache.get(links);
  if (!m) {
    m = new Map();
    for (const l of links) {
      const b = bendOf(l.source, l.target);
      (m.get(l.source) || m.set(l.source, []).get(l.source)!).push({ id: l.target, bend: b });
      (m.get(l.target) || m.set(l.target, []).get(l.target)!).push({ id: l.source, bend: -b });
    }
    adjCache.set(links, m);
  }
  return m;
}
const reduceMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

/** Cuánto brilla ahora una ficha por un impulso que le llegó (0 a 1). */
export const flashOf = (id: string): number => flash.get(id) || 0;

function fire(id: string, gen: number, from: string | null, s: number, adj: Map<string, Edge[]>, ok: (id: string) => boolean) {
  flash.set(id, Math.max(flashOf(id), s));
  if (gen >= 2) return;
  const outs = (adj.get(id) || []).filter(e => e.id !== from && ok(e.id));
  const pick = gen === 0 ? outs.slice(0, 28) : outs.filter(() => Math.random() < 0.35).slice(0, 3);
  for (const e of pick) {
    if (pulses.length >= MAX) break;
    pulses.push({ a: id, b: e.id, bend: e.bend, t: 0, sp: 0.9 + Math.random() * 0.6, gen: gen + 1, s: s * 0.72 });
  }
}

export interface SynapseFrame {
  links: LinkData[]; nodeMap: Map<string, NodeData>; now: number;
  waveId: string; waveT: number; recent: Set<string>; visible: (n: NodeData | undefined) => boolean;
}
/** Avanza los impulsos un cuadro. Una ficha recién abierta (la «ola» del mapa) lanza la onda. */
export function stepSynapses(f: SynapseFrame): void {
  const adj = adjacency(f.links); const ok = (id: string) => f.visible(f.nodeMap.get(id));
  const dt = lastNow ? Math.min(64, f.now - lastNow) : 16; lastNow = f.now;
  if (f.waveId && f.waveT && f.waveT !== lastWave) { lastWave = f.waveT; if (ok(f.waveId)) fire(f.waveId, 0, null, 1, adj, ok); }
  for (let i = pulses.length - 1; i >= 0; i--) {
    const p = pulses[i]; p.t += (p.sp * dt) / 900;
    if (p.t >= 1) { pulses.splice(i, 1); fire(p.b, p.gen, p.a, p.s, adj, ok); }
  }
  const k = Math.pow(0.93, dt / 16);
  for (const [id, v] of flash) { const nv = v * k; if (nv < 0.02) flash.delete(id); else flash.set(id, nv); }
  // Vida de fondo: una ficha con actividad reciente se dispara sola, hacia una de sus vecinas.
  if (!reduceMotion() && f.now - lastAmbient > 1500 && pulses.length < 12) {
    lastAmbient = f.now;
    const live = [...f.recent].filter(id => ok(id) && (adj.get(id) || []).some(e => ok(e.id)));
    const id = live[Math.floor(Math.random() * live.length)];
    if (id) { const outs = (adj.get(id) || []).filter(e => ok(e.id)); const e = outs[Math.floor(Math.random() * outs.length)]; if (e) { flash.set(id, Math.max(flashOf(id), 0.5)); pulses.push({ a: id, b: e.id, bend: e.bend, t: 0, sp: 0.8, gen: 2, s: 0.5 }); } }
  }
}

/** Dibuja los impulsos en vuelo: un punto de luz con halo que viaja sobre la curva de la conexión. */
export function drawSynapses(ctx: CanvasRenderingContext2D, nodeMap: Map<string, NodeData>, scale: number): void {
  if (!pulses.length) return;
  const curved = scale >= 0.3, r = Math.max(3, Math.min(7, 4.5 / Math.max(scale, 0.35)));
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  const lw = Math.max(1.2, Math.min(3.2, 2 / Math.max(scale, 0.35)));
  for (const p of pulses) {
    const s = nodeMap.get(p.a), t = nodeMap.get(p.b); if (!s || !t) continue;
    const cx = curved ? (s.x + t.x) / 2 - (t.y - s.y) * p.bend : (s.x + t.x) / 2, cy = curved ? (s.y + t.y) / 2 + (t.x - s.x) * p.bend : (s.y + t.y) / 2;
    const at = (u: number): [number, number] => { const v = 1 - u; return [v * v * s.x + 2 * v * u * cx + u * u * t.x, v * v * s.y + 2 * v * u * cy + u * u * t.y]; };
    // La conexión se enciende detrás del impulso: una estela de luz que se apaga hacia atrás.
    const tail = 0.28, steps = 8;
    for (let k = steps; k >= 1; k--) {
      const u0 = Math.max(0, p.t - (tail * k) / steps), u1 = Math.max(0, p.t - (tail * (k - 1)) / steps); if (u1 <= u0) continue;
      const [x0, y0] = at(u0), [x1, y1] = at(u1), fade = 1 - (k - 1) / steps;
      ctx.strokeStyle = `rgba(110, 215, 255, ${0.55 * p.s * fade})`; ctx.lineWidth = lw * (0.6 + 0.6 * fade);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
    const [x, y] = at(p.t);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
    g.addColorStop(0, `rgba(255, 255, 255, ${0.35 + 0.6 * p.s})`); g.addColorStop(0.35, `rgba(120, 220, 255, ${0.45 * p.s})`); g.addColorStop(1, 'rgba(120, 220, 255, 0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

/** Halo suave de la burbuja, en el color de su tipo: siempre leve, más fuerte al pasar el cursor, al elegirla o cuando le llega un impulso. */
export function drawAura(ctx: CanvasRenderingContext2D, n: NodeData, r: number, glow: string, strong: boolean): void {
  const fl = flashOf(n.id), m = /(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(glow || ''); if (!m) return;
  const a = Math.min(0.85, (strong ? 0.38 : 0.16) + 0.6 * fl), ar = r + 9 + 18 * fl + (strong ? 6 : 0);
  const g = ctx.createRadialGradient(n.x, n.y, r * 0.8, n.x, n.y, ar);
  g.addColorStop(0, `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${a})`); g.addColorStop(1, `rgba(${m[1]}, ${m[2]}, ${m[3]}, 0)`);
  // Las luces se suman (no se tapan): donde hay varias juntas, el brillo crece, como en el tejido vivo.
  const prev = ctx.globalCompositeOperation; ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(n.x, n.y, ar, 0, Math.PI * 2); ctx.fill();
  ctx.globalCompositeOperation = prev;
}
