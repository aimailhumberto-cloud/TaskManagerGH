'use client';
// Vista 3D del Cerebro: las mismas fichas que se ven en el mapa, como esferas de vidrio con su cara adentro
// (foto, bandera, logo o iniciales: el mismo dibujo de la burbuja, siempre mirando a la cámara), conexiones curvas
// en el espacio, impulsos de sinapsis con estela y resplandor. Se gira con el dedo o el mouse y tiene zoom.
// La librería 3D se descarga solo al abrir esta vista. Tocar una esfera abre la misma tarjeta del mapa.
import React, { useEffect, useRef, useState } from 'react';
import type { NodeData, LinkData } from './types';
import { drawBubble, familyOf } from './bubbleArt';
import { drawPanamaFlag, drawCanadaFlag, drawUSAFlag, drawBelizeFlag, drawTrinidadFlag } from './nodeArt';
import { cerebroTray } from './useCanvasRenderLoop';
import { renderFormattedBody } from './bodyFormat';
import { buildSpace, type Space } from './space3d';
import { tideState, tideAt } from './tide';

// 3D Plus (escondido): el cerebro en el espacio profundo. Se prende y se apaga con cinco toques seguidos en el fondo;
// el navegador lo recuerda. El 3D normal (azul, de marca) sigue siendo el de siempre.
const PLUS_KEY = 'cerebro3d.plus';
const readPlus = () => { try { return window.localStorage.getItem(PLUS_KEY) === '1'; } catch { return false; } };
/** Modo presentación (para compartir pantalla en una videollamada): 30 cuadros, resolución normal y menos esferas. El navegador lo recuerda. */
const PRESENT_KEY = 'cerebro3d.present';
const readPresent = () => { try { return window.localStorage.getItem(PRESENT_KEY) === '1'; } catch { return false; } };

interface Props {
  getNodes: () => NodeData[];
  getLinks: () => LinkData[];
  /** El cerebro completo (todas las fichas y conexiones), para abrir capas más allá de lo que se ve en el mapa. */
  getAll?: () => { nodes: any[]; links: LinkData[] };
  onSelect: (n: NodeData) => void;
  onClose: () => void;
  selectedId?: string | null;
  L: (es: string, en: string) => string;
}

const FACE = 192; // tamaño del dibujo de cada cara (px)
const FACE_SMALL = 128; // las fichas de capas extra llevan una cara más liviana (menos memoria)
const MAX_NODES = 220;

const initialsOf = (t: string) => t.replace(/^[A-Za-z ]+:s*/, '').split(/s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
/** Cara de respaldo: el círculo de su color con las iniciales (cuando la foto no se puede usar en 3D). */
function plainFace(n: NodeData, S = FACE): HTMLCanvasElement {
  const cv = document.createElement('canvas'); cv.width = cv.height = S; const ctx = cv.getContext('2d')!; const fam = familyOf(n.type), r = S / 2 - 6;
  ctx.beginPath(); ctx.arc(S / 2, S / 2, r, 0, Math.PI * 2); ctx.fillStyle = fam.fill; ctx.fill(); ctx.lineWidth = S / 24; ctx.strokeStyle = fam.ring; ctx.stroke();
  ctx.fillStyle = '#ffffff'; ctx.font = `700 ${Math.round(r * 0.75)}px Poppins, system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(initialsOf(String(n.title || n.id)), S / 2, S / 2 + S / 48);
  return cv;
}
/** Vidrio sobre la cara: sombra hacia el borde (para que no se vea plana) y un reflejo curvo arriba, como una canica. */
function glaze(cv: HTMLCanvasElement) {
  const ctx = cv.getContext('2d'); if (!ctx) return; const S = cv.width, c = S / 2, r = S / 2 - 6;
  ctx.save(); ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.clip();
  const sh = ctx.createRadialGradient(c - r * 0.15, c - r * 0.2, r * 0.45, c, c, r);
  sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(0.75, 'rgba(2,8,24,0.12)'); sh.addColorStop(1, 'rgba(2,8,24,0.5)');
  ctx.fillStyle = sh; ctx.fillRect(0, 0, S, S);
  ctx.translate(c - r * 0.32, c - r * 0.46); ctx.rotate(-0.5); ctx.scale(1, 0.55);
  const hl = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.5);
  hl.addColorStop(0, 'rgba(255,255,255,0.55)'); hl.addColorStop(0.5, 'rgba(255,255,255,0.16)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hl; ctx.beginPath(); ctx.arc(0, 0, r * 0.5, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // Luz de rebote abajo a la derecha, muy suave.
  ctx.save(); ctx.beginPath(); ctx.arc(c, c, r - 2, 0.15, 1.45); ctx.strokeStyle = 'rgba(170,225,255,0.35)'; ctx.lineWidth = 4; ctx.stroke(); ctx.restore();
}
const tainted = (cv: HTMLCanvasElement) => { try { cv.getContext('2d')!.getImageData(0, 0, 1, 1); return false; } catch { return true; } };
/** La cara de la ficha: el mismo dibujo de la burbuja del mapa, en un lienzo cuadrado. Devuelve el lienzo que se puede usar. */
/** Cara de una ficha con candado (privada de otra persona): vidrio gris con un candado, sin nombre. */
function lockFace(S: number): HTMLCanvasElement {
  const cv = document.createElement('canvas'); cv.width = cv.height = S; const ctx = cv.getContext('2d')!; const c = S / 2, r = S / 2 - 6;
  ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.fillStyle = '#334155'; ctx.fill(); ctx.lineWidth = S / 24; ctx.strokeStyle = '#64748b'; ctx.stroke();
  // Candado dibujado (no un emoji, para que se vea igual en todos los equipos).
  const w = r * 0.62, h = r * 0.48, x = c - w / 2, y = c - h * 0.15;
  ctx.fillStyle = '#cbd5e1'; ctx.beginPath(); ctx.roundRect(x, y, w, h, r * 0.08); ctx.fill();
  ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = r * 0.11; ctx.beginPath(); ctx.arc(c, y, w * 0.32, Math.PI, 0); ctx.stroke();
  ctx.fillStyle = '#334155'; ctx.beginPath(); ctx.arc(c, y + h * 0.45, r * 0.07, 0, Math.PI * 2); ctx.fill();
  return cv;
}
function faceCanvas(n: NodeData, S = FACE): HTMLCanvasElement {
  if (n.type === 'locked') { const lc = lockFace(S); glaze(lc); return lc; }
  const cv = document.createElement('canvas'); cv.width = cv.height = S; paintFace(n, cv);
  const out = tainted(cv) ? plainFace(n, S) : cv; glaze(out); return out;
}
function paintFace(n: NodeData, cv: HTMLCanvasElement) {
  const ctx = cv.getContext('2d'); if (!ctx) return;
  const S = cv.width; ctx.clearRect(0, 0, S, S);
  const c = { ...n, x: S / 2, y: S / 2 } as NodeData; const nid = n.id.toLowerCase(), r = S / 2 - 6;
  try {
    drawBubble(ctx, c, {
      r, scale: 1, selected: false, hovered: false, open: false, working: n.memory_tier === 'working',
      inner: n.type !== 'market' ? undefined : () => {
        if (nid.includes('trinidad') || (n.frontmatter && n.frontmatter.iso_code === 'TT')) drawTrinidadFlag(ctx, c.x, c.y, r);
        else if (nid.includes('panama')) drawPanamaFlag(ctx, c.x, c.y, r);
        else if (nid.includes('canada')) drawCanadaFlag(ctx, c.x, c.y, r);
        else if (nid.includes('united-states') || nid.includes('usa')) drawUSAFlag(ctx, c.x, c.y, r);
        else if (nid.includes('belize')) drawBelizeFlag(ctx, c.x, c.y, r);
        else return false;
        return true;
      },
    });
  } catch { /* un dibujo que falla deja la esfera sin cara, no rompe la vista */ }
}

function glowTexture(THREE: any) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.22, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export default function Cerebro3D({ getNodes, getLinks, getAll, onSelect, onClose, selectedId, L }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<'cargando' | 'listo' | 'error'>('cargando');
  const fireRef = useRef<(id: string) => void>(() => {});
  // Entrar a una esfera: la cámara vuela adentro y desde ahí se mira el cerebro alrededor, 360°.
  const [tapped, setTapped] = useState<{ id: string; name: string } | null>(null);
  const [inside, setInside] = useState<{ id: string; name: string; back?: string; near: number; far: number } | null>(null);
  const [wide, setWide] = useState(false);
  const enterRef = useRef<(id: string) => void>(() => {});
  const exitRef = useRef<() => void>(() => {});
  const backRef = useRef<() => void>(() => {});
  const wideRef = useRef<() => void>(() => {});
  const fitRef = useRef<() => void>(() => {});
  const addLayerRef = useRef<() => void>(() => {});
  const removeLayerRef = useRef<() => void>(() => {});
  const [otherCard, setOtherCard] = useState<{ title: string; type?: string; owner?: string; body?: string; loading?: boolean } | null>(null);
  const openOtherRef = useRef<(brain: string, id: string, title: string) => void>(() => {});
  openOtherRef.current = async (brain: string, id: string, title: string) => {
    setOtherCard({ title, loading: true });
    try {
      const r = await fetch(`/api/admin/brains-graph?brain=${encodeURIComponent(brain)}&node=${encodeURIComponent(id)}`, { cache: 'no-store' });
      const j = await r.json();
      setOtherCard(j?.ok ? { title: j.note.title, type: j.note.type, owner: j.note.owner, body: j.note.body } : { title, body: j?.error || L('No se pudo abrir.', 'Could not open it.') });
    } catch { setOtherCard({ title, body: L('No se pudo abrir.', 'Could not open it.') }); }
  };
  const [layerInfo, setLayerInfo] = useState<{ shown: number; total: number; count: number; full: boolean; loose?: boolean } | null>(null);
  const insideRef = useRef<string | null>(null);
  const [plus, setPlus] = useState<boolean>(readPlus);
  const [toast, setToast] = useState<string | null>(null);
  const togglePlusRef = useRef<() => void>(() => {});
  const [presenting, setPresenting] = useState<boolean>(readPresent);
  const togglePresentRef = useRef<() => void>(() => {});
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), 2600); return () => window.clearTimeout(t); }, [toast]);
  const nameOf = (n: NodeData) => (n.type === 'locked' ? L('Ficha privada', 'Private note') : String(n.title || n.id).replace(/^[A-Za-z ]+:\s*/, ''));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key !== 'Escape') return; e.preventDefault(); if (insideRef.current) exitRef.current(); else onClose(); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => { if (selectedId) fireRef.current(selectedId); }, [selectedId]);

  useEffect(() => {
    let disposed = false; let cleanup = () => {};
    (async () => {
      try {
        const THREE: any = await import('three');
        const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
        const { EffectComposer } = await import('three/examples/jsm/postprocessing/EffectComposer.js');
        const { RenderPass } = await import('three/examples/jsm/postprocessing/RenderPass.js');
        const { UnrealBloomPass } = await import('three/examples/jsm/postprocessing/UnrealBloomPass.js');
        const { OutputPass } = await import('three/examples/jsm/postprocessing/OutputPass.js');
        const { ShaderPass } = await import('three/examples/jsm/postprocessing/ShaderPass.js');
        const { CSS2DRenderer, CSS2DObject } = await import('three/examples/jsm/renderers/CSS2DRenderer.js');
        if (disposed || !hostRef.current) return;
        const host = hostRef.current;
        const reduce = (() => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();
        const W = () => host.clientWidth || 800, H = () => host.clientHeight || 600;
        // ---- Cuánto aguanta este equipo: tope TOTAL de esferas (las tuyas y las de otros cerebros), según su memoria y procesador ----
        const nav: any = navigator; const memGB = Number(nav.deviceMemory) || 8, cores = Number(nav.hardwareConcurrency) || 8;
        const deviceBudget = W() < 768 ? 250 : memGB >= 8 && cores >= 8 ? 700 : memGB >= 8 ? 520 : memGB >= 4 ? 380 : 260;
        let present = readPresent();
        const budget = () => Math.min(deviceBudget, present ? 400 : Infinity);

        // ---- Escena ----
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(W(), H());
        renderer.setClearColor(0x040a1c, 1); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
        renderer.domElement.setAttribute('role', 'img'); renderer.domElement.setAttribute('aria-label', L('Cerebro en 3D', 'Brain in 3D'));
        host.appendChild(renderer.domElement);
        const labels = new CSS2DRenderer(); labels.setSize(W(), H());
        Object.assign(labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
        host.appendChild(labels.domElement);
        const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0x040a1c, 0.028); // atmósfera: lo lejano se apaga hacia el azul oscuro
        const camera = new THREE.PerspectiveCamera(50, W() / H(), 0.1, 1600); // En pantallas angostas (celular de pie) la cámara se aleja para que quepa todo el cerebro.
        const amb = new THREE.AmbientLight(0x9fbfff, 0.7); scene.add(amb);
        const key = new THREE.PointLight(0xffffff, 90, 0, 2); key.position.set(12, 16, 24); scene.add(key);
        const rim = new THREE.PointLight(0x4cc9ff, 55, 0, 2); rim.position.set(-18, -10, -16); scene.add(rim);
        // Sol (solo en 3D Plus): una luz fuerte de arriba a la izquierda que va con la mirada, así cada esfera queda con un
        // lado iluminado y el otro en sombra, como una luna, desde donde se la mire.
        const sun = new THREE.DirectionalLight(0xfff2e0, 0); sun.position.set(-7, 5, 5);
        const sunAim = new THREE.Object3D(); camera.add(sun); camera.add(sunAim); sun.target = sunAim; scene.add(camera);
        const faceU = { uSun: { value: new THREE.Vector3(-0.7, 0.5, 0.5).normalize() }, uPlus: { value: 0 } };
        // La cara de cada esfera recibe esa misma luz: se calcula como si fuera una bola (la orilla del lado contrario se oscurece).
        const shadeFace = (sh: any) => {
          sh.uniforms.uSun = faceU.uSun; sh.uniforms.uPlus = faceU.uPlus;
          sh.fragmentShader = 'uniform vec3 uSun; uniform float uPlus;\n' + sh.fragmentShader.replace('#include <opaque_fragment>',
            'if (uPlus > 0.001) { vec2 sp = (vMapUv - 0.5) * 2.12; float rr = min(1.0, dot(sp, sp)); vec3 nn = vec3(sp, sqrt(max(0.0, 1.0 - rr)));\n' +
            '  float lit = smoothstep(-0.3, 0.62, dot(nn, uSun)); outgoingLight *= mix(1.0, 0.24 + 0.9 * lit, uPlus); }\n#include <opaque_fragment>');
        };

        // ---- Fichas: posiciones a partir del mapa, con profundidad por familia ----
        const all = getNodes().filter(n => !n.hiddenByFilter && n.type !== 'region');
        const nodes = all.slice().sort((a, b) => (b.radius || 0) - (a.radius || 0)).slice(0, MAX_NODES);
        const ids = new Set(nodes.map(n => n.id));
        // Forma de cerebro: un óvalo acostado (más ancho que alto, como un cerebro visto de lado), con una hendidura entre
        // los dos hemisferios. En un celular de pie queda casi redondo para que quepa. La memoria temporal no estira el
        // cerebro: va aparte, como un tronco debajo.
        const inTray = (n: NodeData) => cerebroTray.ids.has(n.id);
        const body = nodes.filter(n => !inTray(n)), stem = nodes.filter(inTray);
        const core = body.find(n => n.type === 'core');
        const cx = core ? core.x : body.reduce((s, n) => s + n.x, 0) / Math.max(1, body.length), cy = core ? core.y : body.reduce((s, n) => s + n.y, 0) / Math.max(1, body.length);
        // Medida de cada lado (izquierda, derecha, arriba, abajo) sin dejar que unas pocas fichas lejanas la estiren:
        // así el cerebro se llena parejo y el centro queda en el medio.
        const reach = (vals: number[]) => { const s = vals.filter(v => v > 0).sort((a, b) => a - b); return Math.max(1, s.length ? s[Math.floor((s.length - 1) * 0.9)] : 1); };
        const extL = reach(body.map(n => cx - n.x)), extR = reach(body.map(n => n.x - cx)), extU = reach(body.map(n => cy - n.y)), extD = reach(body.map(n => n.y - cy));
        const clampU = (v: number) => Math.max(-1.08, Math.min(1.08, v));
        const R = 12, ASPECT = Math.max(1.05, Math.min(1.5, (W() / H()) * 0.85)), RX = R * ASPECT, RY = R * 0.92;
        const DEPTH: Record<string, number> = { '#6f9bff': 0, '#4cc9ff': 0.55, '#4fe0d0': -0.55, '#b3a2ff': -0.3, '#ffb066': 0.35, '#ff8cc0': -0.75, '#ffd75e': -0.85, '#9db0d8': 0.8 };
        let seed = 7; const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
        const glow = glowTexture(THREE);
        // layer: 0 = lo que se ve en el mapa; 1, 2… = capas abiertas en el 3D. born: cuándo nació (para que aparezca creciendo).
        type N3 = { n: NodeData; pos: any; rad: number; mesh: any; face: any; halo: any; canvas: HTMLCanvasElement; tex: any; flash: number; fS: number; glow: number; gT: number; glowUntil: number; tide: number; ring: string; label?: any; labelDy?: number; layer: number; born: number; brain?: string };
        const n3 = new Map<string, N3>();
        const meshes: any[] = [];
        const sphereGeo = new THREE.SphereGeometry(1, 40, 28);
        const lowGeo = new THREE.SphereGeometry(1, 22, 16); // las de capas extra y otros cerebros: se ven más chicas, no necesitan tanto detalle
        const addNode = (n: NodeData, pos: any, rad: number, layer = 0, brain?: string, key = n.id): N3 => {
          const fam = familyOf(n.type);
          const canvas = faceCanvas(n, layer || brain ? FACE_SMALL : FACE);
          const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
          const faceMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }); faceMat.onBeforeCompile = shadeFace;
          const face = new THREE.Sprite(faceMat);
          // La cara va encima de su vidrio (si no, el vidrio la vela de cerca); el reflejo ya va pintado en la cara.
          face.scale.setScalar(rad * 1.9); face.position.copy(pos); face.renderOrder = 2; scene.add(face);
          // Las del mapa llevan el vidrio con barniz; las de capas extra y otros cerebros, el mismo vidrio sin barniz (cuesta la mitad dibujarlo).
          const light = !!layer || !!brain;
          const glass = { color: new THREE.Color(fam.ring), roughness: 0.08, metalness: 0.0, transparent: true, opacity: 0.16, emissive: new THREE.Color(fam.fill), emissiveIntensity: 0.1, depthWrite: false };
          const mat = light ? new THREE.MeshStandardMaterial(glass) : new THREE.MeshPhysicalMaterial({ ...glass, clearcoat: 1, clearcoatRoughness: 0.06 });
          // Borde de vidrio: la orilla de la esfera brilla y se ve más sólida que el centro (efecto Fresnel).
          mat.onBeforeCompile = (sh: any) => {
            sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>',
              'float vl = length(vViewPosition); float fr = vl > 1e-5 ? pow(clamp(1.0 - abs(dot(vViewPosition / vl, normal)), 0.0, 1.0), 2.6) : 0.0;\n' +
              'outgoingLight += mix(diffuse, vec3(1.0), 0.2) * fr * 0.8;\n' +
              'diffuseColor.a = max(diffuseColor.a, fr * 0.65);\n#include <opaque_fragment>');
          };
          const mesh = new THREE.Mesh(light ? lowGeo : sphereGeo, mat); mesh.scale.setScalar(rad); mesh.position.copy(pos); mesh.userData.id = key; scene.add(mesh); meshes.push(mesh);
          const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: new THREE.Color(fam.ring), transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false }));
          halo.scale.setScalar(rad * 3.2); halo.position.copy(pos); halo.renderOrder = -1; scene.add(halo);
          const v: N3 = { n, pos, rad, mesh, face, halo, canvas, tex, flash: 0, fS: 0, glow: 0, gT: 0, glowUntil: 0, tide: 0, ring: fam.ring, layer, born: layer || brain ? performance.now() : 0, brain };
          n3.set(key, v); return v;
        };
        const placeAt = (v: N3) => { v.mesh.position.copy(v.pos); v.face.position.copy(v.pos); v.halo.position.copy(v.pos); if (v.label) v.label.position.copy(v.pos).add(new THREE.Vector3(0, v.labelDy ?? -v.rad * 1.15, 0)); };
        let stemI = 0;
        for (const n of nodes) {
          const fam = familyOf(n.type);
          const rad = Math.max(0.6, Math.min(1.9, ((n.radius || 22) / 24) * 0.95)) * (n.type === 'core' ? 1.45 : 1);
          let px: number, py: number, pz: number;
          if (inTray(n)) {
            // Tronco: de dos en dos, bajando y yendo un poco hacia atrás.
            const row = Math.floor(stemI / 2), side = stemI % 2 ? 1 : -1; stemI++;
            px = side * 0.95; py = -RY * 1.23 - 1.4 - row * 1.7; pz = -R * 0.12 - row * 0.45;
          } else {
            const dx = clampU((n.x - cx) / (n.x < cx ? extL : extR)), dy = clampU((n.y - cy) / (n.y < cy ? extU : extD));
            px = dx * RX; py = -dy * RY;
            // Hendidura: lo que no es el centro se aparta un poco de la línea del medio, hacia su hemisferio.
            if (n !== core && Math.abs(px) < RX * 0.12) px = (px >= 0 ? 1 : -1) * (RX * 0.06 + Math.abs(px) * 0.5 + RX * 0.06);
            // Las fichas se acomodan sobre una «cáscara» suave: más profundidad al centro, como un cerebro.
            const bulge = Math.sqrt(Math.max(0, 1 - (dx * dx + dy * dy) / 1.4));
            pz = (DEPTH[fam.ring] ?? 0) * R * 0.45 + (rnd() - 0.5) * R * 0.5 * (0.4 + bulge);
          }
          addNode(n, new THREE.Vector3(px, py, pz), rad);
        }
        // ---- Profundidad: polvo suspendido (lo cercano pasa rápido, lo lejano despacio) y la membrana del cerebro ----
        const box = new THREE.Vector3(1, 1, 1);
        for (const v of n3.values()) if (!inTray(v.n) && !v.brain) box.set(Math.max(box.x, Math.abs(v.pos.x) + v.rad), Math.max(box.y, Math.abs(v.pos.y) + v.rad), Math.max(box.z, Math.abs(v.pos.z) + v.rad));
        const DUST = W() < 768 ? 800 : 2000;
        const dustPos = new Float32Array(DUST * 3);
        for (let i = 0; i < DUST; i++) {
          // Repartido dentro de la membrana y un poco afuera.
          const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, rr = Math.cbrt(Math.random()) * 1.35, s = Math.sqrt(1 - u * u);
          dustPos[i * 3] = s * Math.cos(th) * rr * box.x; dustPos[i * 3 + 1] = u * rr * box.y; dustPos[i * 3 + 2] = s * Math.sin(th) * rr * Math.max(box.z, box.x * 0.7);
        }
        const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
        const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ map: glow, color: 0x8fd8ff, size: 0.16, sizeAttenuation: true, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
        scene.add(dust); const box0 = box.clone();
        const membraneMat = new THREE.ShaderMaterial({
          uniforms: { color: { value: new THREE.Color(0x3fa9ff) }, strength: { value: 0.26 } },
          vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }',
          fragmentShader: 'uniform vec3 color; uniform float strength; varying vec3 vN; varying vec3 vV; void main(){ float ln = length(vN), lv = length(vV); float f = ln > 1e-6 && lv > 1e-6 ? pow(clamp(1.0 - abs(dot(vN / ln, vV / lv)), 0.0, 1.0), 2.4) : 0.0; gl_FragColor = vec4(color * f * strength, f * strength); }',
          side: THREE.DoubleSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
        });
        // Una sola membrana acostada y, encima, la cisura entre los dos hemisferios: un arco tenue que va por el medio.
        const memGeo = new THREE.SphereGeometry(1, 64, 48), bz = Math.max(box.z, box.y * 0.75) * 1.15;
        const shell = new THREE.Mesh(memGeo, membraneMat); shell.scale.set(box.x * 1.14, box.y * 1.14, bz); scene.add(shell);
        const fissurePts = (bzz: number) => { const p: any[] = []; for (let i = 0; i <= 48; i++) { const t = -0.15 * Math.PI + (i / 48) * 1.3 * Math.PI; p.push(new THREE.Vector3(0, Math.sin(t) * box.y * 1.12, Math.cos(t) * bzz * 0.98)); } return p; };
        const fissure = new THREE.Line(new THREE.BufferGeometry().setFromPoints(fissurePts(bz)), new THREE.LineBasicMaterial({ color: 0x5fb8ff, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false }));
        scene.add(fissure);
        // Al abrir o cerrar capas el cerebro crece o se encoge: se vuelve a medir y la membrana, la cisura y el polvo lo siguen.
        const updateShape = () => {
          box.set(1, 1, 1);
          for (const v of n3.values()) if (!inTray(v.n) && !v.brain) box.set(Math.max(box.x, Math.abs(v.pos.x) + v.rad), Math.max(box.y, Math.abs(v.pos.y) + v.rad), Math.max(box.z, Math.abs(v.pos.z) + v.rad));
          const bzz = Math.max(box.z, box.y * 0.75) * 1.15;
          shell.scale.set(box.x * 1.14, box.y * 1.14, bzz);
          fissure.geometry.dispose(); fissure.geometry = new THREE.BufferGeometry().setFromPoints(fissurePts(bzz));
          dust.scale.set(box.x / box0.x, box.y / box0.y, Math.max(box.z, box.x * 0.7) / Math.max(box0.z, box0.x * 0.7));
          space?.setBrain(shell.scale, coreV?.pos); // en 3D Plus la nebulosa crece con la membrana
          if (typeof relocateRef === 'function') relocateRef();
        };
        let relocateRef: ((dur?: number) => void) | null = null;
        // El tronco: una envoltura angosta alrededor de la memoria temporal.
        if (stem.length) {
          const rows = Math.ceil(stem.length / 2);
          const st = new THREE.Mesh(memGeo, membraneMat); st.scale.set(2.3, 1.2 + rows * 0.95, 1.8);
          st.position.set(0, -RY * 1.23 - 1.4 - (rows - 1) * 0.85, -R * 0.12 - (rows - 1) * 0.22); scene.add(st);
        }

        // ---- Encuadre: la cámara mide el cerebro y la pantalla y se para justo para que quepa entero, aun girando ----
        // (extraReach: el espacio que ocupan los otros cerebros alrededor; se declara más abajo)
        const fitView = () => {
          let hw = box.x * 1.16, top = box.y * 1.14, bot = -box.y * 1.14;
          for (const v of n3.values()) { if (v.brain) continue; hw = Math.max(hw, Math.hypot(v.pos.x, v.pos.z) + v.rad); top = Math.max(top, v.pos.y + v.rad); bot = Math.min(bot, v.pos.y - v.rad - 0.9); }
          hw += extraReach; top += extraReach * 0.4; bot -= extraReach * 0.4;
          const midY = (top + bot) / 2, hh = (top - bot) / 2;
          const vf = (camera.fov * Math.PI) / 360, hf = Math.atan(Math.tan(vf) * camera.aspect);
          const d = Math.max(hh / Math.tan(vf), hw / Math.tan(hf)) * 1.02 + hw * 0.22;
          return { pos: new THREE.Vector3(0, midY + d * 0.05, d), target: new THREE.Vector3(0, midY, 0), d };
        };
        let extraReach = 0; // lo que agregan los otros cerebros alrededor
        const fit0 = fitView(); camera.position.copy(fit0.pos);

        // Las imágenes de las fichas cargan aparte: se vuelven a pintar las caras unas veces al principio.
        const repaintOne = (v: N3) => { const cv = faceCanvas(v.n, v.canvas.width); v.canvas = cv; v.tex.image = cv; v.tex.needsUpdate = true; };
        const repaint = () => { for (const v of n3.values()) repaintOne(v); };
        const repaints = [500, 1500, 3500, 7000].map(ms => window.setTimeout(repaint, ms));

        // Nombres: los de las fichas más grandes y la elegida.
        const named = new Set(nodes.slice(0, 16).map(n => n.id));
        for (const v of n3.values()) {
          if (!named.has(v.n.id) && v.n.id !== selectedId) continue;
          const div = document.createElement('div');
          div.textContent = String(v.n.title || '').replace(/^[A-Za-z ]+:\s*/, ''); div.dataset.fs = '11';
          Object.assign(div.style, { color: '#dbeafe', font: '600 11px Poppins, system-ui, sans-serif', padding: '2px 7px', borderRadius: '999px', background: 'rgba(4,10,28,0.72)', whiteSpace: 'nowrap', transform: 'translateY(14px)' });
          const lab = new CSS2DObject(div); lab.position.copy(v.pos).add(new THREE.Vector3(0, -v.rad * 1.15, 0)); scene.add(lab); v.label = lab;
        }

        // ---- Conexiones: curvas en el espacio ----
        type E3 = { a: string; b: string; curve: any; line: any; k: string; bridge?: boolean; va: N3; vb: N3 };
        const edges: E3[] = []; const adj = new Map<string, E3[]>();
        // Cada conexión va del borde de una esfera al borde de la otra (no de centro a centro, así no queda colgando),
        // con un degradado del color de una al de la otra. La niebla la apaga igual que a sus esferas.
        const linkMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false });
        const seen = new Set<string>();
        const colA = new THREE.Color(), colB = new THREE.Color(), colT = new THREE.Color();
        const addEdge = (a: string, b: string, bridge = false): E3 | null => {
          if (a === b) return null; const va = n3.get(a), vb = n3.get(b); if (!va || !vb) return null;
          const k = a < b ? a + '|' + b : b + '|' + a; if (seen.has(k)) return null; seen.add(k);
          const l = { source: a, target: b }; const A0 = va.pos, B0 = vb.pos;
          const mid = A0.clone().add(B0).multiplyScalar(0.5); const out = mid.clone().normalize().multiplyScalar(A0.distanceTo(B0) * 0.18); mid.add(out);
          const A = A0.clone().add(mid.clone().sub(A0).setLength(va.rad * 0.98)), B = B0.clone().add(mid.clone().sub(B0).setLength(vb.rad * 0.98));
          const curve = new THREE.QuadraticBezierCurve3(A, mid, B);
          const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(24));
          colA.set(va.ring).lerp(new THREE.Color(0xffffff), 0.15); colB.set(vb.ring).lerp(new THREE.Color(0xffffff), 0.15);
          const cols = new Float32Array(25 * 3); for (let i = 0; i <= 24; i++) { colT.copy(colA).lerp(colB, i / 24); cols[i * 3] = colT.r; cols[i * 3 + 1] = colT.g; cols[i * 3 + 2] = colT.b; }
          geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
          const line = new THREE.Line(geo, linkMat.clone()); scene.add(line);
          const e: E3 = { a: l.source, b: l.target, curve, line, k, bridge, va, vb }; edges.push(e);
          (adj.get(l.source) || adj.set(l.source, []).get(l.source)!).push(e); (adj.get(l.target) || adj.set(l.target, []).get(l.target)!).push(e);
          return e;
        };
        for (const l of getLinks()) if (ids.has(l.source) && ids.has(l.target)) addEdge(l.source, l.target);
        // Volver a trazar una conexión cuando sus esferas se movieron (sin crearla de nuevo).
        const refreshEdge = (e: E3) => {
          const A0 = e.va.pos, B0 = e.vb.pos;
          const mid = A0.clone().add(B0).multiplyScalar(0.5); mid.add(mid.clone().normalize().multiplyScalar(A0.distanceTo(B0) * 0.18));
          e.curve.v0.copy(A0).add(mid.clone().sub(A0).setLength(e.va.rad * 0.98)); e.curve.v1.copy(mid); e.curve.v2.copy(B0).add(mid.clone().sub(B0).setLength(e.vb.rad * 0.98));
          const p = e.line.geometry.getAttribute('position'), q = new THREE.Vector3();
          for (let i = 0; i <= 24; i++) { e.curve.getPoint(i / 24, q); p.setXYZ(i, q.x, q.y, q.z); }
          p.needsUpdate = true; e.line.geometry.computeBoundingSphere();
        };
        const removeEdge = (e: E3) => {
          scene.remove(e.line); e.line.geometry.dispose(); e.line.material.dispose(); seen.delete(e.k);
          const i = edges.indexOf(e); if (i >= 0) edges.splice(i, 1);
          for (const id of [e.a, e.b]) { const l = adj.get(id); if (l) adj.set(id, l.filter(x => x !== e)); }
          for (let j = pulses.length - 1; j >= 0; j--) if (pulses[j].e === e) { for (const sp of pulses[j].sprites) { scene.remove(sp); sp.material.dispose(); } pulses.splice(j, 1); }
        };
        const removeNode = (key: string) => {
          const v = n3.get(key); if (!v) return;
          for (const o of [v.mesh, v.face, v.halo]) scene.remove(o);
          v.mesh.material.dispose(); v.face.material.dispose(); v.halo.material.dispose(); v.tex.dispose();
          if (v.label) { scene.remove(v.label); v.label.element?.remove?.(); }
          const i = meshes.indexOf(v.mesh); if (i >= 0) meshes.splice(i, 1);
          for (const e of [...(adj.get(key) || [])]) removeEdge(e);
          adj.delete(key); n3.delete(key);
        };

        // Las conexiones de la esfera elegida (o en la que se está) se ven gruesas, como tubos de luz; el resto sigue fino.
        const tubes: any[] = [];
        const clearTubes = () => { for (const t of tubes.splice(0)) { scene.remove(t); t.geometry.dispose(); t.material.dispose(); } };
        const tube = (e: E3, radius: number, opacity: number, list: any[] = tubes) => {
          const g = new THREE.TubeGeometry(e.curve, 24, radius, 6, false); const lc = e.line.geometry.getAttribute('color');
          const n = g.getAttribute('position').count, cols = new Float32Array(n * 3);
          for (let i = 0; i < n; i++) { const s = Math.min(24, Math.floor(i / 7)); cols[i * 3] = lc.getX(s); cols[i * 3 + 1] = lc.getY(s); cols[i * 3 + 2] = lc.getZ(s); }
          g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
          const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
          scene.add(m); list.push(m);
        };
        const tubesFor = (id: string, around?: Set<string>) => {
          clearTubes();
          for (const e of adj.get(id) || []) tube(e, 0.03, 0.55);
          if (around) { let k = 0; for (const r of around) for (const e of adj.get(r) || []) { if (e.a === id || e.b === id || k++ > 140) continue; tube(e, 0.014, 0.3); } }
        };

        // ---- Impulsos de sinapsis, con estela ----
        type P3 = { e: E3; from: string; t: number; sp: number; gen: number; s: number; sprites: any[]; done?: () => void };
        const pulses: P3[] = [];
        const pulseMat = (o: number) => new THREE.SpriteMaterial({ map: glow, color: 0xbff0ff, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false });
        const fire = (id: string, gen: number, from: string | null, s: number) => {
          const v = n3.get(id); if (!v) return; v.flash = Math.max(v.flash, s);
          if (gen >= 2 || pulses.length > 70) return;
          const outs = (adj.get(id) || []).filter(e => (e.a === id ? e.b : e.a) !== from);
          const pick = gen === 0 ? outs.slice(0, 26) : outs.filter(() => Math.random() < 0.35).slice(0, 3);
          for (const e of pick) shoot(e, id, gen + 1, s * 0.72, 0.9 + Math.random() * 0.5);
        };
        function shoot(e: E3, from: string, gen: number, s: number, sp: number, done?: () => void) {
          const sprites = [0, 1, 2, 3].map(i => { const m = new THREE.Sprite(pulseMat(i === 0 ? 1 : 0.55 - i * 0.12)); m.scale.setScalar(i === 0 ? 0.7 : 0.5 - i * 0.08); scene.add(m); return m; });
          pulses.push({ e, from, t: 0, sp, gen, s, sprites, done });
        }
        fireRef.current = (id: string) => { fire(id, 0, null, 1); think(id, 1, CLICK, { chain: 'tap' }); };

        // ---- Pensamientos: una zona que se enciende como un pensamiento. Al tocar una esfera, fuerte: la luz sale en
        // ondas (sus vecinas, después las vecinas de esas, más suave) y la zona queda encendida un par de segundos.
        // Solos, cada 3 a 6 segundos y más suaves, en zonas con movimiento reciente. Reacción en cadena: a veces una esfera
        // de la zona toma el relevo (un destello viaja por la conexión), se enciende con casi la misma fuerza y prende su
        // propia zona mientras la anterior se apaga; puede pasarlo a otra, y de vez en cuando se parte en dos. ----
        type Th = { key: string; pos: any; r: number; s: number; start: number; end: number; aura: any; brain?: string; strong: boolean };
        const thoughts: Th[] = [];
        const ignite: { at: number; key: string; s: number; hold: number }[] = [];
        const lights: { x: number; y: number; z: number; r: number; k: number; brain?: string }[] = [];
        const CLICK = { hop: 380, hold: 1100 }, DREAM = { hop: 450, hold: 650 };
        const zoneNear = (k: string) => (adj.get(k) || []).filter(e => !e.bridge).map(e => (e.a === k ? e.b : e.a));
        const dropThought = (t: Th) => { scene.remove(t.aura); t.aura.material.dispose(); const i = thoughts.indexOf(t); if (i >= 0) thoughts.splice(i, 1); };
        // La cadena: por dónde pasó (no vuelve atrás), cuántos saltos lleva y si empezó con un toque (más corta).
        type Chain = { visited: Set<string>; hops: number; tap: boolean; last: number };
        const chains = new Set<Chain>();
        const pickNext = (list: string[]) => {
          let total = 0; const w = list.map(x => { const v = n3.get(x)!; const ww = Math.pow(Math.min(zoneNear(x).length, 10), 0.7) * (1 + 3 * recency(v.n)) + 0.2; total += ww; return ww; });
          let r = Math.random() * total; for (let i = 0; i < list.length; i++) { r -= w[i]; if (r <= 0) return list[i]; }
          return list[list.length - 1];
        };
        // Pasar el pensamiento a otra esfera: sale un destello por la conexión y, cuando llega, esa esfera se enciende con
        // casi la misma fuerza y prende su zona. La zona de antes se empieza a apagar.
        const relay = (ch: Chain, from: string, to: string, s: number) => {
          if (!chains.has(ch)) return; // la cadena ya terminó
          const e =(adj.get(from) || []).find(x => (x.a === from ? x.b : x.a) === to); if (!e) { chains.delete(ch); return; }
          ch.visited.add(to); ch.last = performance.now();
          for (const t of thoughts) if (t.key === from) t.end = Math.min(t.end, performance.now() + 500);
          shoot(e, from, 2, 1, e.bridge ? 0.8 : 1.2, () => {
            ch.hops++; ch.last = performance.now();
            if (busy || fly) { chains.delete(ch); return; } // si se está arrastrando, la cadena termina aquí
            think(to, s, DREAM, { pulses: true, wide: false, chain: ch, strong: false });
          });
        };
        // wide: también las vecinas de las vecinas (al tocar); los pensamientos sueltos son zonas chicas.
        const think = (key: string, s: number, o: { hop: number; hold: number }, opt: { pulses?: boolean; wide?: boolean; chain?: Chain | 'tap' | 'dream'; strong?: boolean } = {}) => {
          const v = n3.get(key); if (!v) return; const now = performance.now();
          const withPulses = !!opt.pulses, wide = opt.wide !== false;
          // Tocar una esfera también la elige en el mapa y llega dos veces: la segunda no repite el pensamiento.
          if (thoughts.some(t => t.key === key && now - t.start < 700)) { if (opt.chain && typeof opt.chain !== 'string') chains.delete(opt.chain); return; }
          const r1 = [...new Set(zoneNear(key))].filter(x => x !== key && n3.has(x)).slice(0, 120);
          const seen1 = new Set([key, ...r1]), r2 = new Set<string>();
          if (wide) for (const x of r1) for (const y of zoneNear(x)) if (!seen1.has(y) && n3.has(y) && r2.size < 90) r2.add(y);
          // La luz se abre como una ola: llega antes a lo cercano y después a lo lejano, no en saltos sueltos.
          let far = 1; for (const x of [...r1, ...r2]) far = Math.max(far, n3.get(x)!.pos.distanceTo(v.pos));
          const dn = (x: string) => n3.get(x)!.pos.distanceTo(v.pos) / far;
          ignite.push({ at: now, key, s, hold: o.hold });
          for (const x of r1) ignite.push({ at: now + o.hop * (0.3 + 1.3 * dn(x)) + Math.random() * 60, key: x, s: s * 0.78, hold: o.hold });
          for (const x of r2) ignite.push({ at: now + o.hop * (0.9 + 1.7 * dn(x)) + Math.random() * 60, key: x, s: s * 0.42, hold: o.hold * 0.7 });
          if (withPulses) { let k = 0; for (const e of adj.get(key) || []) if (!e.bridge && k++ < 12) shoot(e, key, 2, s, 0.75); }
          // Un resplandor sobre la zona entera, del color de la esfera.
          const c = v.pos.clone(); for (const x of r1) c.add(n3.get(x)!.pos); c.divideScalar(r1.length + 1);
          let r = v.rad * 2; for (const x of [key, ...r1]) r = Math.max(r, n3.get(x)!.pos.distanceTo(c) + 1);
          r = Math.max(3, Math.min(13, r));
          const aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: new THREE.Color(v.ring).lerp(new THREE.Color(0xffffff), 0.35), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
          aura.position.copy(c); aura.scale.setScalar(r * 2.6); aura.renderOrder = -2; scene.add(aura);
          thoughts.push({ key, pos: c, r, s, start: now, end: now + o.hop * 2.8 + o.hold, aura, brain: v.brain, strong: opt.strong ?? s >= 0.8 });
          while (thoughts.length > 6) dropThought(thoughts.find(t => !t.strong) || thoughts[0]);
          // ---- La cadena ----
          let ch: Chain | undefined;
          if (typeof opt.chain === 'string') {
            // Empieza una cadena: la mitad de los pensamientos sueltos y algo menos de los toques; como mucho dos a la vez.
            if (chains.size < 2 && Math.random() < (opt.chain === 'tap' ? 0.45 : 0.5)) { ch = { visited: new Set([key]), hops: 0, tap: opt.chain === 'tap', last: now }; chains.add(ch); }
          } else ch = opt.chain;
          if (!ch) return;
          ch.visited.add(key);
          // El primer salto es seguro; después cada vez es un poco menos probable seguir (tope de 8 saltos).
          const keep = ch.hops === 0 ? 1 : (ch.tap ? 0.6 * Math.pow(0.85, ch.hops - 1) : 0.78 * Math.pow(0.9, ch.hops - 1));
          if (ch.hops >= 8 || Math.random() >= keep) { chains.delete(ch); return; }
          const cand = r1.filter(x => !ch!.visited.has(x) && !['core', 'locked'].includes(n3.get(x)!.n.type));
          // Muy de vez en cuando salta por un puente (la misma persona o empresa en otro cerebro).
          const bridges = (adj.get(key) || []).filter(e => e.bridge && !trunks.includes(e)).map(e => (e.a === key ? e.b : e.a)).filter(x => !ch!.visited.has(x) && n3.has(x));
          const next = bridges.length && Math.random() < 0.1 ? bridges[Math.floor(Math.random() * bridges.length)] : cand.length ? pickNext(cand) : null;
          if (!next) { chains.delete(ch); return; }
          const ns = Math.max(0.45, (ch.hops === 0 && ch.tap ? 0.85 : s * 0.95));
          const wait = o.hop * (ch.tap && ch.hops === 0 ? 2.6 : 1.5) + 250; // cuando su zona ya se encendió
          const c1 = ch;
          later.push({ at: now + wait, key: next, relay: () => relay(c1, key, next, ns) });
          // De vez en cuando se parte en dos y sigue por dos caminos.
          const alt = cand.filter(x => x !== next);
          if (alt.length && chains.size < 2 && Math.random() < 0.12) {
            const c2: Chain = { visited: new Set(ch.visited), hops: ch.hops, tap: ch.tap, last: now }; c2.visited.add(next); chains.add(c2);
            const k2 = pickNext(alt); later.push({ at: now + wait + 200, key: k2, relay: () => relay(c2, key, k2, ns) });
          }
        };
        // Qué zona piensa sola: una con algunas conexiones, mejor si cambió hace poco (lo que el agente acaba de escribir,
        // la memoria temporal) y no una que acaba de pensar. Una de cada seis veces, en otro cerebro.
        const recency = (n: NodeData) => {
          if (n.memory_tier === 'working') return 0.6;
          const fm = n.frontmatter || {}, t = Date.parse(String(fm.updated_at || fm.updatedAt || ''));
          return Number.isFinite(t) ? Math.exp(-Math.max(0, Date.now() - t) / (3 * 86400000)) : 0;
        };
        const pickZone = (others: boolean): string | null => {
          const cand: [string, number][] = []; let total = 0;
          for (const [k, v] of n3) {
            if (!!v.brain !== others || v.n.type === 'core' || v.n.type === 'locked') continue;
            const d = zoneNear(k).length; if (d < 2) continue;
            const w = Math.pow(Math.min(d, 10), 0.7) * (1 + 3 * recency(v.n)) * (recentZones.includes(k) ? 0.15 : 1); cand.push([k, w]); total += w;
          }
          let x = Math.random() * total; for (const [k, w] of cand) { x -= w; if (x <= 0) return k; }
          return cand.length ? cand[cand.length - 1][0] : null;
        };
        // dimK: cuando se toca una esfera, lo que no es de su zona se atenúa un momento para que la zona resalte.
        // Pensamientos sueltos: uno cada 3 a 6 segundos, a veces dos a la vez en lugares distintos (como un mar en calma).
        let nextDream = performance.now() + 2500 + Math.random() * 1500, busy = false, dimK = 0;
        const later: { at: number; key: string; relay?: () => void }[] = [], recentZones: string[] = [];
        const dream = (now: number) => {
          const k = pickZone(Math.random() < 0.17) || pickZone(false); if (!k) return;
          recentZones.push(k); if (recentZones.length > 8) recentZones.shift();
          think(k, 0.55, DREAM, { pulses: true, wide: false, chain: 'dream' });
          // A veces piensa en otro lugar al mismo tiempo.
          if (Math.random() < 0.3) { const k2 = pickZone(false); if (k2 && k2 !== k) later.push({ at: now + 400 + Math.random() * 500, key: k2 }); }
        };
        const stepThoughts = (now: number) => {
          for (let i = ignite.length - 1; i >= 0; i--) {
            const q = ignite[i]; if (q.at > now) continue; ignite.splice(i, 1);
            const v = n3.get(q.key); if (!v) continue;
            v.gT = Math.max(v.gT, q.s); v.glowUntil = Math.max(v.glowUntil, now + q.hold);
          }
          // Mientras se arrastra o la cámara viaja, espera (y nunca con «reducir movimiento»); al soltar sigue enseguida.
          const calm = busy || !!fly || reduce;
          if (now >= nextDream) { nextDream = now + 3000 + Math.random() * 3000; if (!calm && thoughts.filter(t => !t.strong).length < 3) dream(now); }
          for (let i = later.length - 1; i >= 0; i--) if (now >= later[i].at) {
            const c = later.splice(i, 1)[0];
            if (c.relay) { if (calm) later.push({ ...c, at: now + 500 }); else c.relay(); continue; } // el relevo espera a que se suelte
            if (!calm) { recentZones.push(c.key); think(c.key, 0.48, DREAM, { pulses: true, wide: false }); }
          }
          // Una cadena cuyo destello se perdió (por ejemplo, al cerrar una capa) no ocupa lugar para siempre.
          for (const ch of chains) if (now - ch.last > 8000) chains.delete(ch);
          lights.length = 0; dimK = 0;
          for (const t of [...thoughts]) {
            const a = now - t.start, up = Math.min(1, a / 600), e = now < t.end ? up * up * (3 - 2 * up) : Math.exp(-(now - t.end) / 1000);
            if (now >= t.end && e < 0.01) { dropThought(t); continue; }
            t.aura.material.opacity = e * t.s * (0.16 - 0.07 * themeM);
            if (t.strong) dimK = Math.max(dimK, e * 0.75);
            // En 3D Plus el gas de la zona se enciende por dentro; al principio titila, como un relámpago en una nube.
            const flick = a < 900 ? 1 - (1 - a / 900) * 0.4 * (1 - Math.sin((a / 900) * Math.PI * 3 - Math.PI / 2)) : 1; // dos o tres latidos suaves
            lights.push({ x: t.pos.x, y: t.pos.y, z: t.pos.z, r: t.r * 0.9, k: e * t.s * flick, brain: t.brain });
          }
          lights.sort((p, q) => q.k - p.k); // la nebulosa toma las cuatro más fuertes
        };

        // ---- Capas: cada «+ Capa» trae lo que está conectado a lo que ya se ve, un salto más afuera, hasta el cerebro completo ----
        const MAX_TOTAL = W() < 768 ? 250 : 600; // tope para que no se ponga lento (celular más bajo)
        const full = getAll ? getAll() : { nodes: [], links: [] };
        const fullById = new Map<string, any>((full.nodes || []).map((n: any) => [n.id, n]));
        const fadj = new Map<string, string[]>();
        for (const l of full.links || []) {
          if (!fullById.has(l.source) || !fullById.has(l.target) || l.source === l.target) continue;
          (fadj.get(l.source) || fadj.set(l.source, []).get(l.source)!).push(l.target); (fadj.get(l.target) || fadj.set(l.target, []).get(l.target)!).push(l.source);
        }
        const parentOf = new Map<string, string>(); const layers: string[][] = []; let looseLayer = 0;
        {
          const seenL = new Set<string>(n3.keys()); let frontier = [...n3.keys()];
          while (frontier.length) {
            const next: string[] = [];
            for (const id of frontier) for (const nb of fadj.get(id) || []) if (!seenL.has(nb)) { seenL.add(nb); parentOf.set(nb, id); next.push(nb); }
            if (next.length) layers.push(next); frontier = next;
          }
          // Última capa: las fichas sueltas (no se conectan con nada de lo que se ve). Así se llega al cerebro completo.
          const loose = [...fullById.keys()].filter(id => !seenL.has(id) && !['region', 'community'].includes(fullById.get(id)?.type));
          if (loose.length) { layers.push(loose); looseLayer = layers.length; }
        }
        const deg = (id: string) => (fadj.get(id) || []).length;
        const ownCount = () => { let c = 0; for (const v of n3.values()) if (!v.brain) c++; return c; };
        const added: string[][] = [];
        const reportLayers = () => setLayerInfo({ shown: added.length, total: layers.length, count: ownCount(), full: ownCount() >= MAX_TOTAL || n3.size >= budget(), loose: !!looseLayer && added.length === looseLayer });
        const addLayer = () => {
          if (insideId || added.length >= layers.length) return;
          if (tooSlow || qLevel >= 2) { setToast(L('El equipo va justo: no abro más capas', 'This computer is struggling: no more layers')); return; }
          const room = Math.min(MAX_TOTAL - ownCount(), budget() - n3.size); if (room <= 0) { reportLayers(); return; }
          const k = added.length + 1, grow = 1 + 0.22 * k;
          const isLoose = k === looseLayer;
          const ids2 = layers[added.length].filter(id => !n3.has(id) && (isLoose || n3.has(parentOf.get(id) || ''))).sort((a, b) => deg(b) - deg(a)).slice(0, room);
          const placed: N3[] = [];
          for (const id of ids2) {
            const raw = fullById.get(id), p = n3.get(parentOf.get(id) || ''); if (!raw) continue;
            if (!p) {
              // Suelta: en la capa de afuera del cerebro, repartida.
              const rad = 0.5, u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, rr = 0.82 + 0.18 * rnd(), sq = Math.sqrt(1 - u * u);
              placed.push(addNode({ ...raw, x: 0, y: 0, radius: rad * 24 } as NodeData, new THREE.Vector3(sq * Math.cos(th) * RX * grow * rr, u * RY * grow * rr, sq * Math.sin(th) * R * 0.8 * grow * rr), rad, k));
              continue;
            }
            // Nace junto a la ficha que la trae, hacia afuera y con algo de profundidad.
            const out = p.pos.clone(); if (out.length() < 0.5) out.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5); out.normalize();
            const dir = out.multiplyScalar(0.75).add(new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1).multiplyScalar(0.85)).normalize();
            const rad = Math.max(0.5, Math.min(1.25, 0.45 + Math.sqrt(deg(id)) * 0.13));
            const pos = p.pos.clone().add(dir.multiplyScalar(p.rad + rad + 1.1 + rnd() * 1.8));
            const e2 = (pos.x / (RX * grow)) ** 2 + (pos.y / (RY * grow)) ** 2 + (pos.z / (R * 0.8 * grow)) ** 2; if (e2 > 1) pos.multiplyScalar(1 / Math.sqrt(e2));
            placed.push(addNode({ ...raw, x: 0, y: 0, radius: rad * 24 } as NodeData, pos, rad, k));
          }
          // Lo que nació encimado se separa un poco.
          const everyone = [...n3.values()].filter(v => !v.brain);
          for (let it = 0; it < 6; it++) for (const a of placed) for (const b of everyone) {
            if (a === b) continue; const d = a.pos.distanceTo(b.pos), min = a.rad + b.rad + 0.35;
            if (d < min && d > 1e-4) a.pos.add(a.pos.clone().sub(b.pos).setLength((min - d) * (b.layer === k ? 0.5 : 1)));
          }
          for (const a of placed) { placeAt(a); a.halo.visible = haloOn(a); }
          for (const a of placed) for (const nb of fadj.get(a.n.id) || []) if (n3.has(nb)) addEdge(a.n.id, nb);
          added.push(placed.map(v => v.n.id));
          updateShape(); refit(1100);
          // Un impulso de cada ficha hacia las que acaba de traer.
          let shots = 0;
          for (const a of placed) { const pid = parentOf.get(a.n.id)!; const e = (adj.get(pid) || []).find(x => x.a === a.n.id || x.b === a.n.id); if (e && shots++ < 40) shoot(e, pid, 2, 0.9, 1); }
          window.setTimeout(() => placed.forEach(v => n3.has(v.n.id) && repaintOne(v)), 1200);
          linkBridges(); reportLayers();
        };
        const removeLayer = () => {
          if (insideId) return; const ids3 = added.pop(); if (!ids3) return;
          clearTubes(); setTapped(null); for (const id of ids3) removeNode(id);
          updateShape(); refit(900); reportLayers();
        };
        addLayerRef.current = addLayer; removeLayerRef.current = removeLayer;
        reportLayers();

        // ---- Resplandor, controles y selección ----
        const composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));
        const clean = new ShaderPass({
          uniforms: { tDiffuse: { value: null } },
          vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
          fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; if (!(abs(c.r) + abs(c.g) + abs(c.b) < 1.0e4)) c = vec3(0.0); gl_FragColor = vec4(max(c, vec3(0.0)), 1.0); }',
        });
        composer.addPass(clean);
        const bloom = new UnrealBloomPass(new THREE.Vector2(W(), H()), 0.45, 0.4, 0.78); composer.addPass(bloom); composer.addPass(new OutputPass());

        // ---- Calidad que se ajusta sola: si el equipo va lento, baja antes de trabarse; si va sobrado, sube de a poco ----
        // 0 completa · 1 resolución normal y resplandor a media resolución · 2 sin polvo ni halos en lo extra · 3 sin resplandor.
        // El modo presentación arranca en 1 y va a 30 cuadros por segundo.
        let qLevel = 0, slowWins = 0, fastWins = 0, winStart = performance.now() + 3000, winFrames = 0, winSum = 0, tooSlow = false, lastFrame = 0;
        const fullPR = Math.min(2, window.devicePixelRatio || 1);
        const haloOn = (v: N3) => !(qLevel >= 2 && (!!v.layer || !!v.brain));
        const applyQuality = () => {
          const lvl = Math.max(qLevel, present ? 1 : 0), pr = lvl >= 1 ? 1 : fullPR;
          if (renderer.getPixelRatio() !== pr) { renderer.setPixelRatio(pr); composer.setPixelRatio(pr); renderer.setSize(W(), H()); composer.setSize(W(), H()); }
          bloom.setSize(lvl >= 1 ? Math.round(W() / 2) : W(), lvl >= 1 ? Math.round(H() / 2) : H());
          bloom.enabled = lvl < 3; dust.visible = lvl < 2;
          for (const v of n3.values()) if (v.layer || v.brain) v.halo.visible = haloOn(v) && v.mesh.visible;
        };
        applyQuality();
        togglePresentRef.current = () => {
          present = !present; try { window.localStorage.setItem(PRESENT_KEY, present ? '1' : '0'); } catch { /* dura hasta cerrar */ }
          slowWins = fastWins = 0; applyQuality(); reportLayers(); setPresenting(present);
          setToast(present ? L('Modo presentación: más liviano para compartir pantalla', 'Presentation mode: lighter for screen sharing') : L('Calidad completa', 'Full quality'));
        };

        // ---- 3D Plus: el espacio profundo. Cruza suave entre los dos (fondo, luces, membrana, polvo y caras) ----
        const C = (h: number) => new THREE.Color(h);
        const TH = { bg: [C(0x040a1c), C(0x000000)], amb: [C(0x9fbfff), C(0x8796b8)], mem: [C(0x3fa9ff), C(0x6d7fd6)], dust: [C(0x8fd8ff), C(0xdfe8ff)], fis: [C(0x5fb8ff), C(0x7f8fe0)] };
        const tmpC = new THREE.Color();
        // Los otros cerebros (se llenan más abajo, al cargar): en 3D Plus cada uno es una galaxia y su membrana se apaga.
        type OB = { id: string; i: number; c: any; rB: number; shell: any; color: number };
        const obs: OB[] = [];
        const coreV = core ? n3.get(core.id) : undefined;
        let space: Space | null = null, plusMix = 0, plusTarget = 0, haloK = 1, themeM = 0;
        const galaxyR = (o: OB) => o.rB * 1.75;
        // En 3D Plus los otros cerebros quedan más lejos (galaxias al fondo) y el encuadre es tu cerebro.
        let farK = 1, farReach = 0;
        const ensureSpace = () => {
          if (space) return;
          space = buildSpace(THREE, { renderer, mobile: W() < 768, pixelRatio: renderer.getPixelRatio() }); space.add(scene);
          space.setBrain(shell.scale, coreV?.pos);
          for (const o of obs) space.addGalaxy(o.id, o.c, galaxyR(o), o.color, o.i);
          space.setMix(plusMix);
        };
        const applyTheme = (m: number) => {
          tmpC.copy(TH.bg[0]).lerp(TH.bg[1], m); renderer.setClearColor(tmpC, 1); scene.fog.color.copy(tmpC); // lo lejano se apaga hacia el negro
          amb.color.copy(TH.amb[0]).lerp(TH.amb[1], m); amb.intensity = 0.7 - 0.48 * m;
          key.intensity = 90 - 60 * m; rim.intensity = 55 - 40 * m; sun.intensity = 2.6 * m;
          // La membrana casi desaparece: el contorno lo dibuja la nebulosa.
          membraneMat.uniforms.color.value.copy(TH.mem[0]).lerp(TH.mem[1], m); membraneMat.uniforms.strength.value = 0.26 - 0.19 * m;
          for (const o of obs) o.shell.material.uniforms.strength.value = 0.3 * (1 - 0.85 * m);
          dust.material.color.copy(TH.dust[0]).lerp(TH.dust[1], m); dust.material.opacity = 0.55 - 0.3 * m;
          fissure.material.color.copy(TH.fis[0]).lerp(TH.fis[1], m); fissure.material.opacity = 0.22 - 0.15 * m;
          faceU.uPlus.value = m; haloK = 1 - 0.45 * m; themeM = m;
          bloom.threshold = 0.78 + 0.08 * m; bloom.strength = 0.45 + 0.12 * m;
          space?.setMix(m);
        };
        const setPlusMode = (on: boolean, instant = false) => {
          plusTarget = on ? 1 : 0; if (on) ensureSpace(); farK = on ? 2.2 : 1;
          if (instant || reduce) { plusMix = plusTarget; applyTheme(plusMix); }
          if (!instant) { relocateRef?.(1700); refit(1700); }
        };
        if (readPlus()) setPlusMode(true, true);
        togglePlusRef.current = () => {
          const on = plusTarget < 0.5; setPlusMode(on);
          try { window.localStorage.setItem(PLUS_KEY, on ? '1' : '0'); } catch { /* sin memoria del navegador: dura hasta cerrar */ }
          setPlus(on); setToast(on ? '3D Plus' : L('3D normal', 'Standard 3D'));
        };
        const controls = new OrbitControls(camera, renderer.domElement);
        const MAXD = Math.max(70, fit0.d * 1.6);
        controls.target.copy(fit0.target);
        controls.enableDamping = true; controls.dampingFactor = 0.08; controls.minDistance = 8; controls.maxDistance = MAXD;
        controls.autoRotate = !reduce; controls.autoRotateSpeed = 0.55;
        let idle: number | undefined;
        controls.addEventListener('start', () => { controls.autoRotate = false; if (idle) clearTimeout(idle); });
        controls.addEventListener('end', () => { if (idle) clearTimeout(idle); idle = window.setTimeout(() => { controls.autoRotate = !reduce; }, 6000); });
        controls.addEventListener('start', () => { busy = true; });
        controls.addEventListener('end', () => { busy = false; });
        const ray = new THREE.Raycaster(); let down: { x: number; y: number } | null = null;
        const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
        const onUp = (e: PointerEvent) => {
          if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { down = null; return; } down = null;
          const r = renderer.domElement.getBoundingClientRect();
          ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
          const hit = ray.intersectObjects(meshes.filter(m => m.visible), false)[0];
          if (!hit) {
            // Cinco toques seguidos en el fondo prenden o apagan el 3D Plus; dos, encuadran.
            const t = performance.now(); eggTaps = t - lastEmpty < 450 ? eggTaps + 1 : 1;
            if (eggTaps >= 5) { eggTaps = 0; togglePlusRef.current(); } else if (t - lastEmpty < 380 && !insideId) refit();
            lastEmpty = t; return;
          }
          const v = n3.get(hit.object.userData.id);
          // Desde adentro, tocar otra esfera es saltar a ella (viajando por la conexión).
          const vk = hit.object.userData.id as string;
          if (v && insideId) { if (vk !== insideId) { select(v); hop(vk); } return; }
          if (v) {
            fire(vk, 0, null, 1); think(vk, 1, CLICK, { chain: 'tap' }); select(v); setTapped({ id: vk, name: nameOf(v.n) }); tubesFor(vk);
            // Doble toque (dos toques seguidos en la misma esfera): entrar.
            const nowT = performance.now(); if (lastTap.id === vk && nowT - lastTap.t < 380) enter(vk); lastTap = { id: vk, t: nowT };
          }
        };
        let lastTap = { id: '', t: 0 }, lastEmpty = 0, eggTaps = 0;
        const select = (v: N3) => {
          if (v.brain && v.n.type === 'locked') { setOtherCard({ title: L('Ficha privada', 'Private note'), body: L('Su dueño no la comparte contigo. Ves que existe y con qué se conecta, pero no su contenido.', 'Its owner does not share it with you. You see that it exists and what it connects to, but not its content.') }); return; }
          if (v.brain) openOtherRef.current(v.brain, v.n.id, nameOf(v.n)); else { setOtherCard(null); onSelect(v.n); }
        };
        renderer.domElement.addEventListener('pointerdown', onDown); renderer.domElement.addEventListener('pointerup', onUp);

        // ---- Entrar y salir de una esfera ----
        // Un vuelo de cámara: en línea recta (entrar, salir) o siguiendo una curva (saltar por una conexión).
        type Fly = { p0: any; p1: any; t0: any; t1: any; start: number; dur: number; path?: any; endDir?: any; done?: () => void };
        let fly: Fly | null = null;
        let overview: { pos: any; target: any } | null = null;
        let insideId: string | null = null;
        const PULL_MAX = 16; // hasta dónde se puede alejar uno de la esfera en la que está
        let overPull = 0, anyHidden = false;
        // Recorrido: las esferas por las que se ha pasado (para «Atrás») y las vecinas de la de ahora.
        const trail: string[] = [];
        let ring1 = new Set<string>(), ring2 = new Set<string>(), wide = false;
        const ringLabels: { lab: any; o: N3 }[] = [];
        const flyTo = (pos: any, target: any, dur = 1300, done?: () => void) => { fly = { p0: camera.position.clone(), p1: pos.clone(), t0: controls.target.clone(), t1: target.clone(), start: performance.now(), dur, done }; };
        const neighborsOf = (id: string) => (adj.get(id) || []).map(e => (e.a === id ? e.b : e.a));
        const addLabel = (o: N3, dim: boolean) => {
          if (o.label) return;
          const div = document.createElement('div'); div.textContent = nameOf(o.n); div.dataset.fs = dim ? '10' : '11';
          Object.assign(div.style, { color: dim ? '#93c5fd' : '#dbeafe', font: `600 ${dim ? 10 : 11}px Poppins, system-ui, sans-serif`, padding: '2px 7px', borderRadius: '999px', background: 'rgba(4,10,28,0.72)', whiteSpace: 'nowrap', transform: 'translateY(14px)', opacity: dim ? '0.8' : '1' });
          const lab = new CSS2DObject(div); lab.position.copy(o.pos).add(new THREE.Vector3(0, -o.rad * 1.15, 0)); scene.add(lab); o.label = lab; ringLabels.push({ lab, o });
        };
        const clearRingLabels = () => { for (const { lab, o } of ringLabels.splice(0)) { scene.remove(lab); lab.element?.remove?.(); o.label = undefined; } };
        // Las vecinas de la esfera (con nombre) y, si se pidió «Abrir vecinas», las vecinas de las vecinas, más tenues.
        const buildRings = (id: string) => {
          clearRingLabels();
          ring1 = new Set(neighborsOf(id)); ring2 = new Set();
          if (wide) for (const r of ring1) for (const x of neighborsOf(r)) if (x !== id && !ring1.has(x)) ring2.add(x);
          for (const x of ring1) { const o = n3.get(x); if (o) addLabel(o, false); }
          [...ring2].map(x => n3.get(x)!).filter(Boolean).sort((a, b) => b.rad - a.rad).slice(0, 30).forEach(o => addLabel(o, true));
          tubesFor(id, wide ? ring1 : undefined);
        };
        const announce = (id: string) => {
          const v = n3.get(id)!; const prev = trail.length ? n3.get(trail[trail.length - 1]) : undefined;
          insideId = id; insideRef.current = id; setInside({ id, name: nameOf(v.n), back: prev ? nameOf(prev.n) : undefined, near: ring1.size, far: ring2.size });
        };
        const settleInside = (id: string) => { controls.autoRotate = !reduce; controls.autoRotateSpeed = 0.25; fire(id, 0, null, 1); think(id, 0.85, CLICK, { chain: 'tap' }); };
        const enter = (id: string) => {
          const v = n3.get(id); if (!v) return;
          if (insideId) { hop(id); return; }
          overview = { pos: camera.position.clone(), target: controls.target.clone() };
          trail.length = 0; buildRings(id); announce(id);
          controls.autoRotate = false; controls.enableZoom = false; controls.enablePan = false; controls.minDistance = 0.01; controls.maxDistance = 1000;
          // Desde adentro se mira hacia el centro del cerebro (donde está casi todo); si la esfera ES el centro, hacia donde se venía mirando.
          let toward = new THREE.Vector3().sub(v.pos); if (toward.length() < 1) toward = v.pos.clone().sub(camera.position); toward.normalize();
          const eye = v.pos.clone().sub(toward.clone().multiplyScalar(0.02)), look = v.pos.clone().add(toward.clone().multiplyScalar(0.06));
          camera.fov = 78; camera.updateProjectionMatrix();
          flyTo(eye, look, 1400, () => settleInside(id));
        };
        // Saltar a otra esfera: la cámara viaja por la conexión (siguiendo la curva de la sinapsis) y entra en ella.
        const hop = (id: string, remember = true) => {
          const v = n3.get(id); if (!v || !insideId || id === insideId) return;
          const from = insideId, e = (adj.get(from) || []).find(x => x.a === id || x.b === id);
          if (remember) trail.push(from);
          const ctrl = e ? e.curve.v1.clone() : camera.position.clone().add(v.pos).multiplyScalar(0.5);
          const tan = v.pos.clone().sub(ctrl); if (tan.length() < 0.01) tan.copy(v.pos).sub(camera.position); tan.normalize();
          buildRings(id); announce(id); overPull = 0;
          // Al llegar, la mirada gira hacia sus vecinas (no hacia el vacío del otro lado).
          const mid = new THREE.Vector3(); let cnt = 0;
          for (const x of ring1) { const o = n3.get(x); if (o && x !== from) { mid.add(o.pos); cnt++; } }
          let dir = cnt ? mid.divideScalar(cnt).sub(v.pos) : new THREE.Vector3().sub(v.pos);
          if (dir.length() < 0.5) dir = tan.clone(); dir.normalize();
          const eye = v.pos.clone().sub(dir.clone().multiplyScalar(0.02)), look = v.pos.clone().add(dir.clone().multiplyScalar(0.06));
          controls.autoRotate = false;
          // Un impulso sale primero por esa misma conexión, como si la cámara lo siguiera.
          if (e && !reduce) shoot(e, from, 2, 1, 1.1);
          fly = { p0: camera.position.clone(), p1: eye, t0: controls.target.clone(), t1: look, start: performance.now(), dur: reduce ? 400 : 1900, path: new THREE.QuadraticBezierCurve3(camera.position.clone(), ctrl, eye), endDir: dir, done: () => settleInside(id) };
        };
        const goBack = () => { const prev = trail.pop(); if (prev) hop(prev, false); };
        const toggleWide = () => { wide = !wide; setWide(wide); if (insideId) { buildRings(insideId); announce(insideId); } };
        // Alejarse o acercarse desde adentro: la cámara retrocede sin dejar de mirar; pasado el tope, se sale al cerebro completo.
        const pullBy = (amt: number) => {
          if (!insideId || fly) return;
          const off = camera.position.clone().sub(controls.target); const d = off.length() || 0.08;
          if (d >= PULL_MAX - 0.01 && amt > 0) { overPull += amt; if (overPull > 2.5) { overPull = 0; exit(); } return; }
          overPull = 0; off.setLength(Math.max(0.08, Math.min(PULL_MAX, d + amt * (0.4 + d * 0.12))));
          camera.position.copy(controls.target).add(off);
        };
        const exit = () => {
          if (!insideId) return;
          insideId = null; insideRef.current = null; setInside(null); trail.length = 0; ring1 = new Set(); ring2 = new Set();
          controls.rotateSpeed = 1; camera.fov = 50; camera.updateProjectionMatrix(); controls.enableZoom = true; controls.enablePan = true; controls.autoRotateSpeed = 0.55;
          clearRingLabels(); clearTubes();
          const back = overview || fitView();
          flyTo(back.pos, back.target, 1200, () => { controls.minDistance = 8; controls.maxDistance = Math.max(MAXD, farReach * 1.5); controls.autoRotate = !reduce; });
        };
        enterRef.current = enter; exitRef.current = exit; backRef.current = goBack; wideRef.current = toggleWide;
        const onWheel = (e: WheelEvent) => { if (!insideId) return; e.preventDefault(); if (!fly) pullBy(Math.max(-3, Math.min(3, (e.deltaY * (e.deltaMode === 1 ? 33 : 1)) / 100))); };
        let pinch = 0;
        const touchGap = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        const onTouchStart = (e: TouchEvent) => { pinch = e.touches.length === 2 ? touchGap(e) : 0; };
        const onTouchMove = (e: TouchEvent) => { if (!insideId || e.touches.length !== 2 || !pinch) return; const g = touchGap(e); pullBy((pinch - g) / 30); pinch = g; };
        const onTouchEnd = () => { pinch = 0; };
        renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
        renderer.domElement.addEventListener('touchstart', onTouchStart, { passive: true });
        renderer.domElement.addEventListener('touchmove', onTouchMove, { passive: true });
        renderer.domElement.addEventListener('touchend', onTouchEnd);
        // Volver a ver el cerebro entero (botón «Encuadrar», doble toque en el fondo, o al cambiar el tamaño de la pantalla).
        const refit = (dur = 900) => { if (insideId) return; const f = fitView(); controls.maxDistance = Math.max(MAXD, f.d * 1.6, farReach * 1.5); flyTo(f.pos, f.target, dur); };
        fitRef.current = () => refit();
        let lastSize = `${W()}x${H()}`;
        const onResize = () => {
          renderer.setSize(W(), H()); labels.setSize(W(), H()); composer.setSize(W(), H()); applyQuality(); camera.aspect = W() / H(); camera.updateProjectionMatrix();
          try { composer.render(); } catch { /* si aún no está lista, el siguiente cuadro pinta */ }
          const s = `${W()}x${H()}`; if (s !== lastSize) { lastSize = s; refit(500); }
        };
        const ro = new ResizeObserver(onResize); ro.observe(host);

        // ---- Otros cerebros (solo Owner/Admin, solo lectura): flotan alrededor del propio, cada uno con su membrana,
        // unidos por un tronco de luz; si la misma persona, empresa o marca está en los dos, se dibuja una sinapsis entre ellas ----
        const BRAIN_COLORS = [0xb38cff, 0x4fe0d0, 0xffb066, 0xff8cc0, 0x9db0d8];
        const trunks: E3[] = [], trunkTubes: any[] = [];
        const normName = (t: string) => String(t || '').replace(/^[A-Za-z ]+:\s*/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
          .replace(/\b(dr|dra|miss|ms|mrs|mr|sr|sra|srta|lic|ing)\.?\s+/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
        const NO_BRIDGE = new Set(['core', 'working_memory', 'consolidation_session', 'task', 'routine', 'region', 'community']);
        const otherBrainNodes: { key: string; name: string }[] = [];
        const linkBridges = () => {
          if (!otherBrainNodes.length) return;
          const mine = new Map<string, string>();
          for (const [k, v] of n3) {
            if (v.brain || NO_BRIDGE.has(v.n.type)) continue;
            mine.set(normName(v.n.title), k);
            const al = v.n.frontmatter?.aliases; for (const a of Array.isArray(al) ? al : al ? [al] : []) mine.set(normName(String(a)), k);
          }
          let made = 0;
          for (const o of otherBrainNodes) { const m = o.name.length > 2 ? mine.get(o.name) : undefined; if (m && made < 150 && addEdge(m, o.key, true)) made++; }
        };
        const brainLabel = (v: N3, text: string, color: string) => {
          const div = document.createElement('div'); div.textContent = text; div.dataset.fs = '12';
          Object.assign(div.style, { color: '#f5f3ff', font: '700 12px Poppins, system-ui, sans-serif', padding: '3px 10px', borderRadius: '999px', background: 'rgba(4,10,28,0.8)', border: `1px solid ${color}`, whiteSpace: 'nowrap' });
          v.labelDy = v.rad * 1.6 + 0.6; const lab = new CSS2DObject(div); lab.position.copy(v.pos).add(new THREE.Vector3(0, v.labelDy, 0)); scene.add(lab); v.label = lab;
        };
        const ownFitD = () => { const e = extraReach; extraReach = 0; const d = fitView().d; extraReach = e; return d; };
        const centerFor = (i: number, nB: number, rB: number) => {
          // En 3D Plus quedan bien afuera de donde gira la cámara (si no, al girar pasaría por encima de una galaxia).
          const near0 = box.x * 1.14 + rB * 1.25 + 4, ang = (i / nB) * Math.PI * 2;
          const dist = farK > 1 ? Math.max(near0 * farK, ownFitD() * 1.5 + rB * 1.75 + 4) : near0;
          return new THREE.Vector3(Math.cos(ang) * dist, (i % 2 ? -1 : 1) * box.y * 0.22 * farK, Math.sin(ang) * dist * 0.8);
        };
        // Lo que ocupan los otros cerebros donde VAN a quedar (para el encuadre y hasta dónde se puede alejar la cámara).
        // En 3D Plus el encuadre es tu cerebro: las otras galaxias quedan al fondo y aparecen al girar.
        const measureReach = () => {
          let reach = 0; farReach = 0;
          for (const o of obs) { const c = centerFor(o.i, obs.length, o.rB); reach = Math.max(reach, Math.hypot(c.x, c.z) + o.rB * 1.25 - box.x * 1.16); farReach = Math.max(farReach, c.length() + galaxyR(o)); }
          extraReach = obs.length && farK === 1 ? reach + 1 : 0;
        };
        // Mover un cerebro entero (fichas, membrana, galaxia y conexiones) sin rehacer nada: solo se corren de lugar.
        const shiftBrain = (o: OB, c: any) => {
          const d = c.clone().sub(o.c); if (d.lengthSq() < 1e-8) return;
          o.c.copy(c); o.shell.position.copy(c); space?.moveGalaxy(o.id, c);
          for (const v of n3.values()) if (v.brain === o.id) { v.pos.add(d); placeAt(v); }
          if (insideId && n3.get(insideId)?.brain === o.id) { camera.position.add(d); controls.target.add(d); }
          for (const e of edges) if (e.va.brain === o.id || e.vb.brain === o.id) refreshEdge(e);
        };
        type Mv = { o: OB; from: any; to: any; start: number; dur: number };
        let moves: Mv[] = [];
        // Cuando el cerebro propio crece (capas) o se cambia a 3D Plus, los otros se van a su nuevo lugar de a poco.
        const relocateBrains = (dur = 900) => {
          let any = false;
          for (const o of obs) {
            const to = centerFor(o.i, obs.length, o.rB); if (to.distanceTo(o.c) < 0.3) continue;
            moves = moves.filter(mv => mv.o !== o); moves.push({ o, from: o.c.clone(), to, start: performance.now(), dur: reduce ? 1 : dur }); any = true;
          }
          if (any) { clearTubes(); for (const t of trunkTubes.splice(0)) { scene.remove(t); t.geometry.dispose(); t.material.dispose(); } }
          measureReach();
        };
        const stepMoves = (now: number) => {
          if (!moves.length) return;
          for (const mv of [...moves]) {
            const u = Math.min(1, (now - mv.start) / mv.dur), e = u * u * (3 - 2 * u);
            shiftBrain(mv.o, mv.from.clone().lerp(mv.to, e));
            if (u >= 1) moves.splice(moves.indexOf(mv), 1);
          }
          if (!moves.length) for (const e of trunks) tube(e, 0.1, 0.4, trunkTubes); // el tronco de luz, ya en su lugar
        };
        relocateRef = relocateBrains;
        const loadOtherBrains = async () => {
          let data: any;
          try { const r = await fetch('/api/admin/brains-graph', { cache: 'no-store' }); if (!r.ok) return; data = await r.json(); } catch { return; }
          const raw = (data?.brains || []).filter((b: any) => b?.nodes?.length);
          // Los otros cerebros se llevan a lo más un 30 % del tope del equipo, repartido entre ellos: su centro y lo más conectado.
          const share = Math.max(25, Math.floor((budget() * 0.3) / Math.max(1, raw.length)));
          const brains = raw.map((b: any) => {
            if (b.nodes.length <= share) return b;
            const dg = new Map<string, number>(); for (const l of b.links || []) { dg.set(l.source, (dg.get(l.source) || 0) + 1); dg.set(l.target, (dg.get(l.target) || 0) + 1); }
            const keep = b.nodes.slice().sort((x: any, y: any) => Number(y.type === 'core') - Number(x.type === 'core') || (dg.get(y.id) || 0) - (dg.get(x.id) || 0)).slice(0, share);
            const kept = new Set(keep.map((n: any) => n.id));
            return { ...b, nodes: keep, links: (b.links || []).filter((l: any) => kept.has(l.source) && kept.has(l.target)) };
          });
          if (disposed || !brains.length) return;
          const mainCore = [...n3.values()].find(v => !v.brain && v.n.type === 'core');
          brains.forEach((b: any, i: number) => {
            const count = b.nodes.length, rB = 3.6 + Math.sqrt(count) * 0.62, color = BRAIN_COLORS[i % BRAIN_COLORS.length];
            // Uno solo va a la derecha; varios se reparten alrededor (el giro los va mostrando).
            const c = centerFor(i, brains.length, rB);
            const mm = membraneMat.clone(); mm.uniforms.color.value = new THREE.Color(color); mm.uniforms.strength.value = 0.3 * (1 - 0.85 * themeM);
            const sh = new THREE.Mesh(memGeo, mm); sh.scale.set(rB * 1.2, rB, rB * 1.05); sh.position.copy(c); scene.add(sh);
            const ob: OB = { id: b.brainId, i, c: c.clone(), rB, shell: sh, color }; obs.push(ob);
            space?.addGalaxy(ob.id, ob.c, galaxyR(ob), color, i);
            const key = (id: string) => `${b.brainId}::${id}`;
            const deg2 = new Map<string, number>();
            for (const l of b.links) { deg2.set(l.source, (deg2.get(l.source) || 0) + 1); deg2.set(l.target, (deg2.get(l.target) || 0) + 1); }
            const core = b.nodes.find((n: any) => n.type === 'core'), rest = b.nodes.filter((n: any) => n !== core);
            const colorCss = '#' + new THREE.Color(color).getHexString();
            if (core) { const v = addNode({ ...core, x: 0, y: 0, radius: 30 } as NodeData, c.clone(), 1.5, 0, b.brainId, key(core.id)); brainLabel(v, `${L('Cerebro de', 'Brain of')} ${b.owner} · ${L('solo lectura', 'read only')}`, colorCss); }
            // El resto en una cáscara pareja alrededor de su centro (espiral de Fibonacci).
            rest.forEach((n: any, j: number) => {
              const t = (j + 0.5) / rest.length, inc = Math.acos(1 - 2 * t), az = Math.PI * (1 + Math.sqrt(5)) * j, rr = rB * (0.5 + 0.4 * rnd());
              const p = new THREE.Vector3(Math.sin(inc) * Math.cos(az) * rr * 1.15, Math.cos(inc) * rr * 0.9, Math.sin(inc) * Math.sin(az) * rr).add(c);
              const rad = Math.max(0.55, Math.min(1.2, 0.5 + Math.sqrt(deg2.get(n.id) || 0) * 0.16));
              addNode({ ...n, x: 0, y: 0, radius: rad * 24 } as NodeData, p, rad, 0, b.brainId, key(n.id));
              if (!NO_BRIDGE.has(n.type)) otherBrainNodes.push({ key: key(n.id), name: normName(n.title) });
            });
            for (const l of b.links) addEdge(key(l.source), key(l.target));
            // Tronco: del centro propio al centro de ese cerebro, grueso y siempre a la vista.
            if (mainCore && core) { const e = addEdge(mainCore.n.id, key(core.id), true); if (e) { trunks.push(e); tube(e, 0.1, 0.4, trunkTubes); } }
          });
          linkBridges();
          measureReach();
          if (!insideId) refit(1400);
          window.setTimeout(() => { for (const v of n3.values()) if (v.brain) repaintOne(v); }, 1500);
        };

        // ---- Cuadro a cuadro ----
        let raf = 0, last = performance.now(), lastAmbient = 0, lastTrunk = 0;
        const tick = (now: number) => {
          if (present && now - lastFrame < 1000 / 30 - 2) { raf = requestAnimationFrame(tick); return; } // presentación: 30 cuadros bastan (la llamada no manda más)
          lastFrame = now;
          const rawDt = Math.max(0, now - last), dt = Math.min(64, rawDt); last = now;
          // Cómo va el equipo: cada 2 s mira cuánto tarda cada cuadro (sin contar pausas largas, p. ej. con la pestaña escondida).
          if (now > winStart && rawDt < 250) { winFrames++; winSum += rawDt; }
          if (now - winStart > 2000) {
            const avg = winSum / Math.max(1, winFrames), exp = present ? 1000 / 30 : 1000 / 60; winStart = now; winFrames = 0; winSum = 0;
            tooSlow = avg > exp * 1.9;
            if (tooSlow) { slowWins++; fastWins = 0; } else if (avg < exp * 1.2) { fastWins++; slowWins = 0; } else { slowWins = 0; fastWins = 0; }
            if (slowWins >= 2 && qLevel < 3) { qLevel++; slowWins = 0; applyQuality(); }
            else if (fastWins >= 5 && qLevel > 0) { qLevel--; fastWins = 0; applyQuality(); }
          }
          stepThoughts(now); stepMoves(now);
          for (let i = pulses.length - 1; i >= 0; i--) {
            const p = pulses[i]; p.t += (p.sp * dt) / 900;
            const fwd = p.e.a === p.from;
            p.sprites.forEach((sp, k) => { const u = Math.max(0, Math.min(1, p.t - k * 0.06)); sp.position.copy(p.e.curve.getPoint(fwd ? u : 1 - u)); sp.material.opacity = (k === 0 ? 1 : 0.5 - k * 0.11) * (0.45 + 0.55 * p.s); });
            p.e.line.material.opacity = Math.max(p.e.line.material.opacity, 0.2 + 0.6 * p.s);
            if (p.t >= 1) { for (const sp of p.sprites) { scene.remove(sp); sp.material.dispose(); } pulses.splice(i, 1); fire(fwd ? p.e.b : p.e.a, p.gen, p.from, p.s); p.done?.(); }
          }
          const focus = !!insideId && wide; // con «Abrir vecinas», lo que no es del vecindario se apaga un poco
          for (const e of edges) {
            const mine = !!insideId && (e.a === insideId || e.b === insideId);
            const near = focus && (ring1.has(e.a) || ring1.has(e.b));
            const floor = mine ? 0.6 : e.bridge ? 0.4 : near ? 0.32 : focus ? 0.06 : 0.2; // desde adentro, sus conexiones se ven como rayos
            // Tras un pulso, la raya queda encendida un momento y luego baja a su nivel.
            // Dentro de una zona que está pensando, sus conexiones se encienden.
            const zg = Math.min(e.va.glow, e.vb.glow), tw = Math.min(e.va.tide, e.vb.tide);
            const lit = Math.max(floor * (1 - 0.8 * dimK * Math.max(0, 1 - zg * 3)) + 0.2 * tw, 0.15 + 0.7 * zg);
            if (e.line.material.opacity > lit) e.line.material.opacity = Math.max(lit, e.line.material.opacity - dt * 0.0007);
            else e.line.material.opacity = lit;
          }
          if (fly) {
            const f = fly, u = Math.min(1, (now - f.start) / f.dur), ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
            if (f.path) {
              // Por la conexión: la cámara va sobre la curva mirando hacia adelante.
              camera.position.copy(f.path.getPoint(ease));
              // Mira hacia adelante por la curva y, en el último tramo, va girando hacia donde quedará mirando.
              const fw = f.path.getTangent(Math.min(0.999, Math.max(0.001, ease))).normalize();
              const s = f.endDir ? Math.max(0, Math.min(1, (u - 0.55) / 0.45)) : 0, sm = s * s * (3 - 2 * s);
              const look = fw.clone().lerp(f.endDir || fw, sm); if (look.length() < 0.05) look.copy(fw).add(new THREE.Vector3(0, 0.3, 0));
              controls.target.copy(camera.position).add(look.normalize().multiplyScalar(0.5));
            } else { camera.position.lerpVectors(f.p0, f.p1, ease); controls.target.lerpVectors(f.t0, f.t1, ease); }
            if (u >= 1) { fly = null; camera.position.copy(f.p1); controls.target.copy(f.t1); f.done?.(); }
          }
          // La esfera en la que se está (o por la que se pasa) se vuelve invisible desde adentro, para no tapar la vista.
          if (insideId || fly) {
            for (const v of n3.values()) {
              const vis = camera.position.distanceTo(v.pos) > v.rad * 1.15;
              if (v.mesh.visible !== vis) { v.mesh.visible = v.face.visible = vis; v.halo.visible = vis && haloOn(v); if (v.label) v.label.visible = vis; }
              if (!vis) anyHidden = true;
            }
            // Muy cerca, arrastrar gira la mirada; ya alejado, gira alrededor de la esfera.
            if (insideId) controls.rotateSpeed = camera.position.distanceTo(controls.target) < 1.2 ? -0.35 : 0.7;
          } else if (anyHidden) {
            anyHidden = false; for (const v of n3.values()) { v.mesh.visible = v.face.visible = true; v.halo.visible = haloOn(v); if (v.label) v.label.visible = true; }
          }
          // Nombres según la distancia: los cercanos grandes y claros, los lejanos chicos y tenues.
          for (const v of n3.values()) {
            const el = v.label?.element as HTMLElement | undefined; if (!el || !v.label.visible) continue;
            const d = camera.position.distanceTo(v.pos), sc = Math.max(0.72, Math.min(1.3, 16 / Math.max(1, d)));
            const fs = (Number(el.dataset.fs) || 11) * sc, op = Math.max(0.22, Math.min(1, 1.5 - d / 30));
            if (Math.abs(fs - (Number(el.dataset.cur) || 0)) > 0.3) { el.style.fontSize = fs.toFixed(1) + 'px'; el.dataset.cur = String(fs); }
            if (Math.abs(op - (Number(el.dataset.op) || 0)) > 0.04) { el.style.opacity = op.toFixed(2); el.dataset.op = String(op); }
          }
          if (!reduce) dust.rotation.y += dt * 0.000015;
          // La niebla se ajusta a qué tan lejos está la cámara: de lejos (celular de pie, o alejándose) el cerebro no se apaga.
          scene.fog.density = 0.028 * Math.min(1, 34 / Math.max(1, camera.position.distanceTo(controls.target))) * (1 - 0.65 * themeM); // en Plus menos, para ver las galaxias lejanas
          const k = Math.pow(0.93, dt / 16), time = now / 1000;
          // La marea: olas de luz suaves que cruzan el cerebro sin parar (calmo pero en movimiento).
          const ts = reduce ? null : tideState(time), tc = coreV ? coreV.pos : new THREE.Vector3();
          for (const v of n3.values()) {
            v.tide = ts ? tideAt(ts, v.pos.x, v.pos.y, v.pos.z, tc.x, tc.y, tc.z) : 0;
            v.flash *= k; if (now > v.glowUntil) v.gT *= Math.exp(-dt / 950);
            // Se enciende y se apaga suave, aunque se prendan cientos a la vez (antes saltaba de golpe y se veía tosco).
            v.glow += (v.gT - v.glow) * (1 - Math.exp(-dt / 280)); v.fS += (v.flash - v.fS) * (1 - Math.exp(-dt / 120));
            const breathe = reduce ? 0 : Math.sin(time * 1.4 + v.pos.x * 0.7) * 0.03;
            const pop = v.born ? Math.min(1, (now - v.born) / 700) : 1;
            const sc = v.rad * (1 + breathe + v.fS * 0.2 + v.glow * 0.06) * Math.max(0.001, 1 - Math.pow(1 - pop, 3));
            v.mesh.scale.setScalar(sc); v.face.scale.setScalar(sc * 1.9);
            const id = v.n.id, inRing = ring1.has(id) || id === insideId, inFar = ring2.has(id);
            const base = focus ? (inRing ? 0.3 : inFar ? 0.24 : 0.05) : 0.18;
            // Muy cerca de la cámara el halo se apaga: si no, vela la cara de la esfera.
            const near = Math.max(0.12, Math.min(1, (camera.position.distanceTo(v.pos) - v.rad * 1.2) / (v.rad * 6)));
            const dimV = dimK * Math.max(0, 1 - v.glow * 3); // fuera de la zona que piensa
            v.halo.scale.setScalar(sc * (3.2 + v.fS * 1.6 + v.glow * 1.6 + v.tide * 0.5)); v.halo.material.opacity = ((base + 0.7 * v.fS + 0.3 * v.tide) * haloK * (1 - 0.85 * dimV) + 0.65 * v.glow) * near;
            v.face.material.opacity = (focus && !inRing && !inFar ? Math.min(1, 0.3 + 0.7 * Math.max(v.fS, v.glow)) : 1) * (1 - 0.6 * dimV);
            v.mesh.material.emissiveIntensity = 0.1 + 0.9 * v.fS + 0.7 * v.glow + 0.35 * v.tide;
          }
          if (!reduce && trunks.length && now - lastTrunk > 2300) { lastTrunk = now; const e = trunks[Math.floor(Math.random() * trunks.length)]; shoot(e, Math.random() < 0.6 ? e.a : e.b, 2, 0.95, 0.55); }
          if (!reduce && now - lastAmbient > 1600 && pulses.length < 10 && nodes.length) {
            // Desde adentro, la esfera en la que se está dispara más seguido: se ven los impulsos salir hacia sus vecinas.
            lastAmbient = now; const n = insideId && Math.random() < 0.6 ? n3.get(insideId)!.n : nodes[Math.floor(Math.random() * Math.min(nodes.length, 60))];
            const outs = adj.get(n.id) || []; const e = outs[Math.floor(Math.random() * outs.length)];
            if (e) fire(n.id, 2 - 1, null, 0.5);
          }
          if (plusMix !== plusTarget) {
            // Por reloj (no por cuadro): el cruce dura lo mismo en un equipo lento.
            const st = Math.min(250, rawDt) / 1700;
            plusMix = plusTarget > plusMix ? Math.min(plusTarget, plusMix + st) : Math.max(plusTarget, plusMix - st);
            applyTheme(plusMix * plusMix * (3 - 2 * plusMix));
          }
          controls.update();
          if (space && plusMix > 0) { space.follow(camera.position); space.update(reduce ? 0 : now / 1000, reduce ? 0 : 1); space.setLights(lights); }
          renderer.info.reset(); composer.render(); labels.render(scene, camera);
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        renderer.info.autoReset = false; // se cuenta el cuadro entero (todas las pasadas), no solo la última
        // Para medir en desarrollo: window.__c3d() dice cuánto se dibuja por cuadro.
        if (process.env.NODE_ENV !== 'production') (window as any).__c3d = () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, spheres: n3.size, edges: edges.length, quality: qLevel, pixelRatio: renderer.getPixelRatio(), budget: budget(), present });
        setState('listo');
        void loadOtherBrains();
        if (selectedId) window.setTimeout(() => fire(selectedId, 0, null, 1), 400);

        cleanup = () => {
          cancelAnimationFrame(raf); ro.disconnect(); repaints.forEach(clearTimeout); if (idle) clearTimeout(idle);
          renderer.domElement.removeEventListener('pointerdown', onDown); renderer.domElement.removeEventListener('pointerup', onUp);
          renderer.domElement.removeEventListener('wheel', onWheel); renderer.domElement.removeEventListener('touchstart', onTouchStart);
          renderer.domElement.removeEventListener('touchmove', onTouchMove); renderer.domElement.removeEventListener('touchend', onTouchEnd);
          controls.dispose(); composer.dispose?.(); space?.dispose(); try { delete (window as any).__c3d; } catch { /* nada */ }
          scene.traverse((o: any) => { o.geometry?.dispose?.(); if (o.material) { (Array.isArray(o.material) ? o.material : [o.material]).forEach((m: any) => { m.map?.dispose?.(); m.dispose?.(); }); } });
          renderer.dispose(); host.innerHTML = '';
        };
      } catch {
        if (!disposed) setState('error');
      }
    })();
    return () => { disposed = true; cleanup(); };
    // Se arma una vez al abrir la vista; la selección viaja por fireRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="absolute inset-0 z-30" style={{ background: plus ? '#000000' : '#040a1c' }}>
      <div ref={hostRef} className="absolute inset-0" />
      {/* 3D Plus: solo se ve quien lo prendió; tocar la etiqueta vuelve al 3D normal. */}
      {plus && state === 'listo' && (
        <button type="button" onClick={() => togglePlusRef.current()} title={L('Volver al 3D normal', 'Back to standard 3D')} className="absolute top-3 right-3 px-3 py-1.5 rounded-full bg-black/70 hover:bg-black border border-white/15 text-[11px] text-slate-300 font-semibold tracking-wide flex items-center gap-1.5">
          <span aria-hidden="true">✦</span>3D Plus<span aria-hidden="true" className="text-slate-500 ml-0.5">×</span>
        </button>
      )}
      {toast && <div role="status" className="absolute top-24 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-black/80 border border-white/15 text-sm text-slate-100 font-semibold tracking-wider pointer-events-none">✦ {toast}</div>}
      {state === 'cargando' && <div className="absolute inset-0 flex items-center justify-center text-sky-200 text-sm">{L('Cargando el cerebro en 3D…', 'Loading the brain in 3D…')}</div>}
      {state === 'error' && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sky-200 text-sm">{L('Este navegador no pudo abrir la vista 3D. Vuelve al mapa.', 'This browser could not open the 3D view. Go back to the map.')}</div>}
      <div className="absolute top-14 left-1/2 -translate-x-1/2 w-max max-w-[90%] px-3 py-1 rounded-full bg-gray-900/80 border border-sky-800 text-[11px] text-sky-200 pointer-events-none text-center">
        {inside
          ? L(`Estás dentro de ${inside.name} · arrastra para mirar · rueda o pellizco para alejarte · toca otra esfera para saltar`, `You are inside ${inside.name} · drag to look · wheel or pinch to back away · tap another sphere to jump`)
          : L('Arrastra para girar · rueda o pellizco para acercar · toca una esfera · doble toque para entrar', 'Drag to rotate · wheel or pinch to zoom · tap a sphere · double-tap to go inside')}
      </div>
      {otherCard && (
        <div className="absolute top-14 right-3 w-[min(360px,calc(100vw-24px))] max-h-[60vh] overflow-auto rounded-2xl border border-violet-400/60 bg-gray-950/95 p-4 shadow-2xl z-10">
          <div className="flex items-start justify-between gap-2">
            <div className="text-[10px] uppercase tracking-wider text-violet-300 font-semibold">{otherCard.owner ? `${L('Cerebro de', 'Brain of')} ${otherCard.owner}` : L('Otro cerebro', 'Another brain')} · {L('solo lectura', 'read only')}</div>
            <button type="button" onClick={() => setOtherCard(null)} aria-label={L('Cerrar', 'Close')} className="text-gray-400 hover:text-white text-lg leading-none">×</button>
          </div>
          <div className="mt-1 text-sm font-bold text-white">{otherCard.title}</div>
          {otherCard.type && <div className="text-[11px] text-gray-400">{otherCard.type}</div>}
          <div className="mt-2">{otherCard.loading ? <div className="text-xs text-gray-400">{L('Abriendo…', 'Opening…')}</div> : renderFormattedBody(otherCard.body || '', () => {})}</div>
        </div>
      )}
      {/* Volver al mapa 2D: siempre arriba a la izquierda (también con la tecla Esc). */}
      <button type="button" onClick={() => (inside ? exitRef.current() : onClose())} className="absolute top-3 left-3 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shadow-2xl flex items-center gap-1.5">
        <span aria-hidden="true">←</span>{inside ? L(`Salir de ${inside.name}`, `Leave ${inside.name}`) : L('Volver al mapa 2D', 'Back to the 2D map')}
      </button>
      {!inside && state === 'listo' && (
        <button type="button" onClick={() => fitRef.current()} title={L('Ver el cerebro entero (o doble toque en el fondo)', 'See the whole brain (or double-tap the background)')} className="absolute bottom-4 right-3 px-3 py-2 rounded-xl bg-gray-900/85 hover:bg-gray-800 border border-sky-700 text-sky-100 text-xs font-semibold shadow-2xl flex items-center gap-1.5">
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
          {L('Encuadrar', 'Fit')}
        </button>
      )}
      {!inside && state === 'listo' && (
        <button type="button" onClick={() => togglePresentRef.current()} aria-pressed={presenting} title={L('Más liviano para compartir pantalla en una videollamada: 30 cuadros, resolución normal y menos esferas', 'Lighter for screen sharing on a video call: 30 frames, normal resolution and fewer spheres')} className={`absolute bottom-16 right-3 px-3 py-2 rounded-xl border text-xs font-semibold shadow-2xl flex items-center gap-1.5 ${presenting ? 'bg-sky-600 hover:bg-sky-500 text-white border-sky-400' : 'bg-gray-900/85 hover:bg-gray-800 border-sky-700 text-sky-100'}`}>
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>
          {presenting ? L('Presentación: sí', 'Presenting: on') : L('Modo presentación', 'Presentation mode')}
        </button>
      )}
      {!inside && state === 'listo' && layerInfo && layerInfo.total > 0 && (
        <div className="absolute bottom-4 left-3 flex items-center gap-1.5 rounded-xl bg-gray-900/85 border border-sky-700 p-1 shadow-2xl">
          <button type="button" onClick={() => removeLayerRef.current()} disabled={!layerInfo.shown} title={L('Cerrar la última capa', 'Close the last layer')} className="w-8 h-8 rounded-lg text-sky-100 text-base font-bold hover:bg-gray-800 disabled:opacity-30 disabled:hover:bg-transparent">−</button>
          <div className="px-1 text-center leading-tight min-w-[84px]">
            <div className="text-[11px] font-semibold text-sky-100">{L(`Capa ${layerInfo.shown} de ${layerInfo.total}`, `Layer ${layerInfo.shown} of ${layerInfo.total}`)}</div>
            <div className="text-[10px] text-sky-300/80">{layerInfo.full ? L(`${layerInfo.count} fichas · tope`, `${layerInfo.count} notes · max`) : layerInfo.loose ? L(`${layerInfo.count} fichas · con sueltas`, `${layerInfo.count} notes · with loose`) : L(`${layerInfo.count} fichas`, `${layerInfo.count} notes`)}</div>
          </div>
          <button type="button" onClick={() => addLayerRef.current()} disabled={layerInfo.shown >= layerInfo.total || layerInfo.full} title={L('Abrir una capa más', 'Open one more layer')} className="w-8 h-8 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-base font-bold disabled:opacity-30 disabled:hover:bg-sky-600">+</button>
        </div>
      )}
      {!inside && tapped && state === 'listo' && (
        <button type="button" onClick={() => enterRef.current(tapped.id)} className="absolute bottom-[68px] sm:bottom-4 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-gradient-to-r from-sky-500 to-indigo-500 hover:from-sky-400 hover:to-indigo-400 text-white text-sm font-semibold shadow-2xl">
          {L(`Entrar en ${tapped.name}`, `Go inside ${tapped.name}`)}
        </button>
      )}
      {/* Desde adentro: volver a la esfera anterior del recorrido y ver un paso más lejos. */}
      {inside && state === 'listo' && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-wrap justify-center gap-2 w-max max-w-[94%]">
          {inside.back && (
            <button type="button" onClick={() => backRef.current()} className="px-3.5 py-2 rounded-full bg-gray-900/85 hover:bg-gray-800 border border-sky-700 text-sky-100 text-xs font-semibold shadow-2xl max-w-[46vw] truncate">
              ← {L(`Atrás: ${inside.back}`, `Back: ${inside.back}`)}
            </button>
          )}
          <button type="button" onClick={() => wideRef.current()} className={`px-3.5 py-2 rounded-full text-xs font-semibold shadow-2xl border ${wide ? 'bg-sky-600 hover:bg-sky-500 text-white border-sky-400' : 'bg-gradient-to-r from-sky-500 to-indigo-500 hover:from-sky-400 hover:to-indigo-400 text-white border-transparent'}`}>
            {wide ? L(`Cerrar vecinas (${inside.far} más)`, `Close neighbours (${inside.far} more)`) : L(`Abrir vecinas · ${inside.near} conexiones`, `Open neighbours · ${inside.near} links`)}
          </button>
        </div>
      )}
    </div>
  );
}
