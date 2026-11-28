'use client';
// Vista 3D del Cerebro: las mismas fichas que se ven en el mapa, como esferas de vidrio con su cara adentro
// (foto, bandera, logo o iniciales: el mismo dibujo de la burbuja, siempre mirando a la cámara), conexiones curvas
// en el espacio, impulsos de sinapsis con estela y resplandor. Se gira con el dedo o el mouse y tiene zoom.
// La librería 3D se descarga solo al abrir esta vista. Tocar una esfera abre la misma tarjeta del mapa.
import React, { useEffect, useRef, useState } from 'react';
import type { NodeData, LinkData } from './types';
import { drawBubble, familyOf } from './bubbleArt';
import { drawPanamaFlag, drawCanadaFlag, drawUSAFlag, drawBelizeFlag, drawTrinidadFlag } from './nodeArt';

interface Props {
  getNodes: () => NodeData[];
  getLinks: () => LinkData[];
  onSelect: (n: NodeData) => void;
  onClose: () => void;
  selectedId?: string | null;
  L: (es: string, en: string) => string;
}

const FACE = 192; // tamaño del dibujo de cada cara (px)
const MAX_NODES = 220;

const initialsOf = (t: string) => t.replace(/^[A-Za-z ]+:s*/, '').split(/s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
/** Cara de respaldo: el círculo de su color con las iniciales (cuando la foto no se puede usar en 3D). */
function plainFace(n: NodeData): HTMLCanvasElement {
  const cv = document.createElement('canvas'); cv.width = cv.height = FACE; const ctx = cv.getContext('2d')!; const fam = familyOf(n.type), r = FACE / 2 - 6;
  ctx.beginPath(); ctx.arc(FACE / 2, FACE / 2, r, 0, Math.PI * 2); ctx.fillStyle = fam.fill; ctx.fill(); ctx.lineWidth = 8; ctx.strokeStyle = fam.ring; ctx.stroke();
  ctx.fillStyle = '#ffffff'; ctx.font = `700 ${Math.round(r * 0.75)}px Poppins, system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(initialsOf(String(n.title || n.id)), FACE / 2, FACE / 2 + 4);
  return cv;
}
const tainted = (cv: HTMLCanvasElement) => { try { cv.getContext('2d')!.getImageData(0, 0, 1, 1); return false; } catch { return true; } };
/** La cara de la ficha: el mismo dibujo de la burbuja del mapa, en un lienzo cuadrado. Devuelve el lienzo que se puede usar. */
function faceCanvas(n: NodeData): HTMLCanvasElement {
  const cv = document.createElement('canvas'); cv.width = cv.height = FACE; paintFace(n, cv);
  return tainted(cv) ? plainFace(n) : cv;
}
function paintFace(n: NodeData, cv: HTMLCanvasElement) {
  const ctx = cv.getContext('2d'); if (!ctx) return;
  ctx.clearRect(0, 0, FACE, FACE);
  const c = { ...n, x: FACE / 2, y: FACE / 2 } as NodeData; const nid = n.id.toLowerCase(), r = FACE / 2 - 6;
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

export default function Cerebro3D({ getNodes, getLinks, onSelect, onClose, selectedId, L }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<'cargando' | 'listo' | 'error'>('cargando');
  const fireRef = useRef<(id: string) => void>(() => {});
  // Entrar a una esfera: la cámara vuela adentro y desde ahí se mira el cerebro alrededor, 360°.
  const [tapped, setTapped] = useState<{ id: string; name: string } | null>(null);
  const [inside, setInside] = useState<{ id: string; name: string } | null>(null);
  const enterRef = useRef<(id: string) => void>(() => {});
  const exitRef = useRef<() => void>(() => {});
  const insideRef = useRef<string | null>(null);
  const nameOf = (n: NodeData) => String(n.title || n.id).replace(/^[A-Za-z ]+:\s*/, '');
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
        const { CSS2DRenderer, CSS2DObject } = await import('three/examples/jsm/renderers/CSS2DRenderer.js');
        if (disposed || !hostRef.current) return;
        const host = hostRef.current;
        const reduce = (() => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();
        const W = () => host.clientWidth || 800, H = () => host.clientHeight || 600;

        // ---- Escena ----
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(W(), H());
        renderer.setClearColor(0x040a1c, 1); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
        renderer.domElement.setAttribute('role', 'img'); renderer.domElement.setAttribute('aria-label', L('Cerebro en 3D', 'Brain in 3D'));
        host.appendChild(renderer.domElement);
        const labels = new CSS2DRenderer(); labels.setSize(W(), H());
        Object.assign(labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
        host.appendChild(labels.domElement);
        const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0x040a1c, 0.018);
        const camera = new THREE.PerspectiveCamera(50, W() / H(), 0.1, 400); // En pantallas angostas (celular de pie) la cámara se aleja para que quepa todo el cerebro.
        const fitDist = () => Math.min(70, 23 * Math.pow(Math.max(1, 1.4 / (W() / H())), 0.95));
        camera.position.set(0, 1.5, fitDist());
        scene.add(new THREE.AmbientLight(0x9fbfff, 0.7));
        const key = new THREE.PointLight(0xffffff, 90, 0, 2); key.position.set(12, 16, 24); scene.add(key);
        const rim = new THREE.PointLight(0x4cc9ff, 55, 0, 2); rim.position.set(-18, -10, -16); scene.add(rim);

        // ---- Fichas: posiciones a partir del mapa, con profundidad por familia ----
        const all = getNodes().filter(n => !n.hiddenByFilter && n.type !== 'region');
        const nodes = all.slice().sort((a, b) => (b.radius || 0) - (a.radius || 0)).slice(0, MAX_NODES);
        const ids = new Set(nodes.map(n => n.id));
        const cx = nodes.reduce((s, n) => s + n.x, 0) / Math.max(1, nodes.length), cy = nodes.reduce((s, n) => s + n.y, 0) / Math.max(1, nodes.length);
        const ext = Math.max(1, ...nodes.map(n => Math.hypot(n.x - cx, n.y - cy)));
        const R = 12;
        const DEPTH: Record<string, number> = { '#6f9bff': 0, '#4cc9ff': 0.55, '#4fe0d0': -0.55, '#b3a2ff': -0.3, '#ffb066': 0.35, '#ff8cc0': -0.75, '#ffd75e': -0.85, '#9db0d8': 0.8 };
        let seed = 7; const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
        const glow = glowTexture(THREE);
        type N3 = { n: NodeData; pos: any; rad: number; mesh: any; face: any; halo: any; canvas: HTMLCanvasElement; tex: any; flash: number; ring: string; label?: any };
        const n3 = new Map<string, N3>();
        const meshes: any[] = [];
        const sphereGeo = new THREE.SphereGeometry(1, 40, 28);
        for (const n of nodes) {
          const fam = familyOf(n.type);
          const px = ((n.x - cx) / ext) * R, py = -((n.y - cy) / ext) * R;
          // Las fichas se acomodan sobre una «cáscara» suave: más profundidad al centro, como un cerebro.
          const bulge = Math.sqrt(Math.max(0, 1 - (px * px + py * py) / (R * R * 1.4)));
          const pz = (DEPTH[fam.ring] ?? 0) * R * 0.45 + (rnd() - 0.5) * R * 0.5 * (0.4 + bulge);
          const rad = Math.max(0.55, Math.min(1.7, ((n.radius || 22) / 24) * 0.8)) * (n.type === 'core' ? 1.45 : 1);
          const pos = new THREE.Vector3(px, py, pz);
          const canvas = faceCanvas(n);
          const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
          const face = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
          face.scale.setScalar(rad * 1.9); face.position.copy(pos); scene.add(face);
          const mat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(fam.ring), roughness: 0.08, metalness: 0.0, clearcoat: 1, clearcoatRoughness: 0.06, transparent: true, opacity: 0.16, emissive: new THREE.Color(fam.fill), emissiveIntensity: 0.1, depthWrite: false });
          const mesh = new THREE.Mesh(sphereGeo, mat); mesh.scale.setScalar(rad); mesh.position.copy(pos); mesh.userData.id = n.id; scene.add(mesh); meshes.push(mesh);
          const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: new THREE.Color(fam.ring), transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false }));
          halo.scale.setScalar(rad * 3.2); halo.position.copy(pos); scene.add(halo);
          n3.set(n.id, { n, pos, rad, mesh, face, halo, canvas, tex, flash: 0, ring: fam.ring });
        }
        // Las imágenes de las fichas cargan aparte: se vuelven a pintar las caras unas veces al principio.
        const repaint = () => { for (const v of n3.values()) { const cv = faceCanvas(v.n); v.canvas = cv; v.tex.image = cv; v.tex.needsUpdate = true; } };
        const repaints = [500, 1500, 3500, 7000].map(ms => window.setTimeout(repaint, ms));

        // Nombres: los de las fichas más grandes y la elegida.
        const named = new Set(nodes.slice(0, 16).map(n => n.id));
        for (const v of n3.values()) {
          if (!named.has(v.n.id) && v.n.id !== selectedId) continue;
          const div = document.createElement('div');
          div.textContent = String(v.n.title || '').replace(/^[A-Za-z ]+:\s*/, '');
          Object.assign(div.style, { color: '#dbeafe', font: '600 11px Poppins, system-ui, sans-serif', padding: '2px 7px', borderRadius: '999px', background: 'rgba(4,10,28,0.72)', whiteSpace: 'nowrap', transform: 'translateY(14px)' });
          const lab = new CSS2DObject(div); lab.position.copy(v.pos).add(new THREE.Vector3(0, -v.rad * 1.15, 0)); scene.add(lab); v.label = lab;
        }

        // ---- Conexiones: curvas en el espacio ----
        type E3 = { a: string; b: string; curve: any; line: any };
        const edges: E3[] = []; const adj = new Map<string, E3[]>();
        const linkMat = new THREE.LineBasicMaterial({ color: 0x5fc8ff, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false });
        const seen = new Set<string>();
        for (const l of getLinks()) {
          if (!ids.has(l.source) || !ids.has(l.target) || l.source === l.target) continue;
          const k = l.source < l.target ? l.source + '|' + l.target : l.target + '|' + l.source; if (seen.has(k)) continue; seen.add(k);
          const A = n3.get(l.source)!.pos, B = n3.get(l.target)!.pos;
          const mid = A.clone().add(B).multiplyScalar(0.5); const out = mid.clone().normalize().multiplyScalar(A.distanceTo(B) * 0.18); mid.add(out);
          const curve = new THREE.QuadraticBezierCurve3(A, mid, B);
          const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(24)), linkMat.clone()); scene.add(line);
          const e = { a: l.source, b: l.target, curve, line }; edges.push(e);
          (adj.get(l.source) || adj.set(l.source, []).get(l.source)!).push(e); (adj.get(l.target) || adj.set(l.target, []).get(l.target)!).push(e);
        }

        // ---- Impulsos de sinapsis, con estela ----
        type P3 = { e: E3; from: string; t: number; sp: number; gen: number; s: number; sprites: any[] };
        const pulses: P3[] = [];
        const pulseMat = (o: number) => new THREE.SpriteMaterial({ map: glow, color: 0xbff0ff, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false });
        const fire = (id: string, gen: number, from: string | null, s: number) => {
          const v = n3.get(id); if (!v) return; v.flash = Math.max(v.flash, s);
          if (gen >= 2 || pulses.length > 70) return;
          const outs = (adj.get(id) || []).filter(e => (e.a === id ? e.b : e.a) !== from);
          const pick = gen === 0 ? outs.slice(0, 26) : outs.filter(() => Math.random() < 0.35).slice(0, 3);
          for (const e of pick) {
            const sprites = [0, 1, 2, 3].map(i => { const sp = new THREE.Sprite(pulseMat(i === 0 ? 1 : 0.55 - i * 0.12)); sp.scale.setScalar(i === 0 ? 0.7 : 0.5 - i * 0.08); scene.add(sp); return sp; });
            pulses.push({ e, from: id, t: 0, sp: 0.9 + Math.random() * 0.5, gen: gen + 1, s: s * 0.72, sprites });
          }
        };
        fireRef.current = (id: string) => fire(id, 0, null, 1);

        // ---- Resplandor, controles y selección ----
        const composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));
        const bloom = new UnrealBloomPass(new THREE.Vector2(W(), H()), 0.45, 0.4, 0.78); composer.addPass(bloom); composer.addPass(new OutputPass());
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true; controls.dampingFactor = 0.08; controls.minDistance = 8; controls.maxDistance = 70;
        controls.autoRotate = !reduce; controls.autoRotateSpeed = 0.55;
        let idle: number | undefined;
        controls.addEventListener('start', () => { controls.autoRotate = false; if (idle) clearTimeout(idle); });
        controls.addEventListener('end', () => { if (idle) clearTimeout(idle); idle = window.setTimeout(() => { controls.autoRotate = !reduce; }, 6000); });
        const ray = new THREE.Raycaster(); let down: { x: number; y: number } | null = null;
        const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
        const onUp = (e: PointerEvent) => {
          if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { down = null; return; } down = null;
          const r = renderer.domElement.getBoundingClientRect();
          ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
          const hit = ray.intersectObjects(meshes.filter(m => m.visible), false)[0]; if (!hit) return;
          const v = n3.get(hit.object.userData.id);
          if (v) {
            fire(v.n.id, 0, null, 1); onSelect(v.n); setTapped({ id: v.n.id, name: nameOf(v.n) });
            // Doble toque (dos toques seguidos en la misma esfera): entrar.
            const nowT = performance.now(); if (lastTap.id === v.n.id && nowT - lastTap.t < 380) enter(v.n.id); lastTap = { id: v.n.id, t: nowT };
          }
        };
        let lastTap = { id: '', t: 0 };
        renderer.domElement.addEventListener('pointerdown', onDown); renderer.domElement.addEventListener('pointerup', onUp);

        // ---- Entrar y salir de una esfera ----
        type Fly = { p0: any; p1: any; t0: any; t1: any; start: number; dur: number; done?: () => void };
        let fly: Fly | null = null;
        let overview: { pos: any; target: any } | null = null;
        let insideId: string | null = null;
        const tempLabels: any[] = [];
        const flyTo = (pos: any, target: any, dur = 1300, done?: () => void) => { fly = { p0: camera.position.clone(), p1: pos.clone(), t0: controls.target.clone(), t1: target.clone(), start: performance.now(), dur, done }; };
        const setHidden = (id: string, hidden: boolean) => { const v = n3.get(id); if (!v) return; v.mesh.visible = v.face.visible = v.halo.visible = !hidden; if (v.label) v.label.visible = !hidden; };
        const enter = (id: string) => {
          const v = n3.get(id); if (!v) return;
          if (insideId && insideId !== id) setHidden(insideId, false);
          if (!insideId) overview = { pos: camera.position.clone(), target: controls.target.clone() };
          insideId = id; insideRef.current = id; setInside({ id, name: nameOf(v.n) });
          controls.autoRotate = false; controls.enableZoom = false; controls.enablePan = false; controls.minDistance = 0.01; controls.maxDistance = 1000;
          // Se entra por el lado que se está mirando y se queda en el centro, mirando hacia el resto del cerebro.
          // Desde adentro se mira hacia el centro del cerebro (donde está casi todo); si la esfera ES el centro, hacia donde se venía mirando.
          let toward = new THREE.Vector3().sub(v.pos); if (toward.length() < 1) toward = v.pos.clone().sub(camera.position); toward.normalize();
          const eye = v.pos.clone().sub(toward.clone().multiplyScalar(0.02)), look = v.pos.clone().add(toward.clone().multiplyScalar(0.06));
          camera.fov = 78; camera.updateProjectionMatrix();
          flyTo(eye, look, 1400, () => {
            setHidden(id, true); controls.rotateSpeed = -0.35; // dentro, arrastrar gira la mirada (no la esfera)
            controls.autoRotate = !reduce; controls.autoRotateSpeed = 0.25;
            fire(id, 0, null, 1);
          });
          // Nombres de sus vecinas, para saber hacia dónde se mira.
          for (const e of adj.get(id) || []) {
            const o = n3.get(e.a === id ? e.b : e.a); if (!o || o.label) continue;
            const div = document.createElement('div'); div.textContent = nameOf(o.n);
            Object.assign(div.style, { color: '#dbeafe', font: '600 11px Poppins, system-ui, sans-serif', padding: '2px 7px', borderRadius: '999px', background: 'rgba(4,10,28,0.72)', whiteSpace: 'nowrap', transform: 'translateY(14px)' });
            const lab = new CSS2DObject(div); lab.position.copy(o.pos).add(new THREE.Vector3(0, -o.rad * 1.15, 0)); scene.add(lab); o.label = lab; tempLabels.push({ lab, o });
          }
        };
        const exit = () => {
          if (!insideId) return;
          const was = insideId; insideId = null; insideRef.current = null; setInside(null);
          setHidden(was, false); controls.rotateSpeed = 1; camera.fov = 50; camera.updateProjectionMatrix(); controls.enableZoom = true; controls.enablePan = true; controls.autoRotateSpeed = 0.55;
          for (const { lab, o } of tempLabels.splice(0)) { scene.remove(lab); lab.element?.remove?.(); o.label = undefined; }
          const back = overview || { pos: new THREE.Vector3(0, 1.5, fitDist()), target: new THREE.Vector3() };
          flyTo(back.pos, back.target, 1200, () => { controls.minDistance = 8; controls.maxDistance = 70; controls.autoRotate = !reduce; });
        };
        enterRef.current = enter; exitRef.current = exit;
        const onResize = () => { renderer.setSize(W(), H()); labels.setSize(W(), H()); composer.setSize(W(), H()); bloom.setSize(W(), H()); camera.aspect = W() / H(); camera.updateProjectionMatrix(); };
        const ro = new ResizeObserver(onResize); ro.observe(host);

        // ---- Cuadro a cuadro ----
        let raf = 0, last = performance.now(), lastAmbient = 0;
        const tick = (now: number) => {
          const dt = Math.min(64, now - last); last = now;
          for (let i = pulses.length - 1; i >= 0; i--) {
            const p = pulses[i]; p.t += (p.sp * dt) / 900;
            const fwd = p.e.a === p.from;
            p.sprites.forEach((sp, k) => { const u = Math.max(0, Math.min(1, p.t - k * 0.06)); sp.position.copy(p.e.curve.getPoint(fwd ? u : 1 - u)); sp.material.opacity = (k === 0 ? 1 : 0.5 - k * 0.11) * (0.45 + 0.55 * p.s); });
            p.e.line.material.opacity = Math.max(p.e.line.material.opacity, 0.2 + 0.6 * p.s);
            if (p.t >= 1) { for (const sp of p.sprites) { scene.remove(sp); sp.material.dispose(); } pulses.splice(i, 1); fire(fwd ? p.e.b : p.e.a, p.gen, p.from, p.s); }
          }
          for (const e of edges) {
            const floor = insideId && (e.a === insideId || e.b === insideId) ? 0.6 : 0.2; // desde adentro, sus conexiones se ven como rayos
            if (e.line.material.opacity > floor) e.line.material.opacity = Math.max(floor, e.line.material.opacity - dt * 0.0012); else e.line.material.opacity = floor;
          }
          if (fly) {
            const f = fly, u = Math.min(1, (now - f.start) / f.dur), ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
            camera.position.lerpVectors(f.p0, f.p1, ease); controls.target.lerpVectors(f.t0, f.t1, ease);
            if (u >= 1) { fly = null; f.done?.(); }
          }
          const k = Math.pow(0.93, dt / 16), time = now / 1000;
          for (const v of n3.values()) {
            v.flash *= k;
            const breathe = reduce ? 0 : Math.sin(time * 1.4 + v.pos.x * 0.7) * 0.03;
            const sc = v.rad * (1 + breathe + v.flash * 0.25);
            v.mesh.scale.setScalar(sc); v.face.scale.setScalar(sc * 1.9);
            v.halo.scale.setScalar(sc * (3.2 + v.flash * 2)); v.halo.material.opacity = 0.18 + 0.7 * v.flash;
            v.mesh.material.emissiveIntensity = 0.1 + 0.9 * v.flash;
          }
          if (!reduce && now - lastAmbient > 1600 && pulses.length < 10 && nodes.length) {
            lastAmbient = now; const n = nodes[Math.floor(Math.random() * Math.min(nodes.length, 60))];
            const outs = adj.get(n.id) || []; const e = outs[Math.floor(Math.random() * outs.length)];
            if (e) fire(n.id, 2 - 1, null, 0.5);
          }
          controls.update(); composer.render(); labels.render(scene, camera);
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        setState('listo');
        if (selectedId) window.setTimeout(() => fire(selectedId, 0, null, 1), 400);

        cleanup = () => {
          cancelAnimationFrame(raf); ro.disconnect(); repaints.forEach(clearTimeout); if (idle) clearTimeout(idle);
          renderer.domElement.removeEventListener('pointerdown', onDown); renderer.domElement.removeEventListener('pointerup', onUp);
          controls.dispose(); composer.dispose?.();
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
    <div className="absolute inset-0 z-30" style={{ background: '#040a1c' }}>
      <div ref={hostRef} className="absolute inset-0" />
      {state === 'cargando' && <div className="absolute inset-0 flex items-center justify-center text-sky-200 text-sm">{L('Cargando el cerebro en 3D…', 'Loading the brain in 3D…')}</div>}
      {state === 'error' && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sky-200 text-sm">{L('Este navegador no pudo abrir la vista 3D. Vuelve al mapa.', 'This browser could not open the 3D view. Go back to the map.')}</div>}
      <div className="absolute top-14 left-1/2 -translate-x-1/2 w-max max-w-[90%] px-3 py-1 rounded-full bg-gray-900/80 border border-sky-800 text-[11px] text-sky-200 pointer-events-none text-center">
        {inside
          ? L(`Estás dentro de ${inside.name} · arrastra para mirar alrededor`, `You are inside ${inside.name} · drag to look around`)
          : L('Arrastra para girar · rueda o pellizco para acercar · toca una esfera · doble toque para entrar', 'Drag to rotate · wheel or pinch to zoom · tap a sphere · double-tap to go inside')}
      </div>
      {/* Volver al mapa 2D: siempre arriba a la izquierda (también con la tecla Esc). */}
      <button type="button" onClick={() => (inside ? exitRef.current() : onClose())} className="absolute top-3 left-3 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shadow-2xl flex items-center gap-1.5">
        <span aria-hidden="true">←</span>{inside ? L(`Salir de ${inside.name}`, `Leave ${inside.name}`) : L('Volver al mapa 2D', 'Back to the 2D map')}
      </button>
      {!inside && tapped && state === 'listo' && (
        <button type="button" onClick={() => enterRef.current(tapped.id)} className="absolute bottom-4 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-gradient-to-r from-sky-500 to-indigo-500 hover:from-sky-400 hover:to-indigo-400 text-white text-sm font-semibold shadow-2xl">
          {L(`Entrar en ${tapped.name}`, `Go inside ${tapped.name}`)}
        </button>
      )}
    </div>
  );
}
