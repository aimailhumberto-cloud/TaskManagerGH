// 3D Plus: el cerebro en el espacio profundo. Negro de verdad, estrellas reales en tres capas (las cercanas se mueven
// más que las lejanas al girar o viajar; las del fondo están «en el infinito»), la franja de la galaxia y dos nebulosas
// muy tenues al fondo. El cerebro propio es una nebulosa (nubes de gas de colores con la forma de su membrana y un
// corazón cálido en el centro) y cada uno de los otros cerebros es una galaxia lejana en espiral que gira despacio.
// Todo se dibuja con código: no se descarga ninguna imagen. El cielo es siempre el mismo (semilla fija), como un lugar
// de verdad. Se arma solo la primera vez que se prende el modo; el 3D normal no paga nada.
// Recibe la librería 3D ya cargada (THREE) para no descargarla dos veces.
import { tideState, TIDE_GLSL } from './tide';

export interface Vec3Like { x: number; y: number; z: number }
export interface Space {
  add: (scene: any) => void;
  /** El fondo y las estrellas lejanas van con la cámara (están tan lejos que no se acercan nunca). */
  follow: (camPos: any) => void;
  /** 0 = apagado, 1 = prendido; en medio, el cruce entre el 3D normal y el espacio. */
  setMix: (m: number) => void;
  /** El cerebro propio como nebulosa: toma la medida de su membrana; el corazón brilla donde está el centro. */
  setBrain: (scale: Vec3Like, core?: Vec3Like) => void;
  /** Otro cerebro como galaxia en espiral alrededor de su centro (i: su lugar, para que cada una se vea distinta). */
  addGalaxy: (id: string, center: Vec3Like, radius: number, color: number, i: number) => void;
  moveGalaxy: (id: string, center: Vec3Like) => void;
  /** Zonas que están pensando (hasta 4): el gas de la nebulosa se enciende por dentro y, si es otro cerebro, su galaxia brilla. */
  setLights: (lights: { x: number; y: number; z: number; r: number; k: number; brain?: string }[]) => void;
  /** Lo que se mueve solo: las nubes giran muy despacio, las galaxias dan vueltas y la marea cruza el gas. En segundos;
   *  tideK 0 apaga la marea (reducir movimiento). */
  update: (t: number, tideK?: number) => void;
  dispose: () => void;
}

// Color de las estrellas de verdad: muchas blancas y amarillas, pocas azules y pocas rojas. [r, g, b, peso]
const COLORS: [number, number, number, number][] = [
  [0.64, 0.74, 1.0, 0.1], [0.84, 0.89, 1.0, 0.2], [1.0, 1.0, 1.0, 0.26],
  [1.0, 0.95, 0.85, 0.22], [1.0, 0.83, 0.62, 0.15], [1.0, 0.68, 0.48, 0.07],
];
const COLOR_W = COLORS.reduce((s, c) => s + c[3], 0);

// Colores de una nebulosa de verdad (hidrógeno rosado, oxígeno verde azulado, polvo que refleja azul), repartidos por
// regiones para que las nubes vecinas se parezcan. [posición 0..1, [r, g, b]]
const NEB: [number, [number, number, number]][] = [
  [0, [0.22, 0.38, 1.0]], [0.36, [0.5, 0.3, 1.0]], [0.62, [0.12, 0.7, 0.82]], [0.86, [1.0, 0.32, 0.56]], [1, [1.0, 0.4, 0.5]],
];
const nebColor = (f: number): [number, number, number] => {
  const x = Math.max(0, Math.min(1, f));
  for (let i = 1; i < NEB.length; i++) {
    const [p1, c1] = NEB[i], [p0, c0] = NEB[i - 1];
    if (x <= p1) { const t = (x - p0) / Math.max(1e-6, p1 - p0); return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t]; }
  }
  return NEB[NEB.length - 1][1];
};
/** Un campo suave en el espacio: decide de qué color es cada región de la nebulosa. */
const field = (x: number, y: number, z: number) =>
  0.5 + 0.28 * Math.sin(2.3 * x + 1.4 * Math.sin(1.9 * y + 0.3) + 0.6) + 0.22 * Math.sin(2.9 * z - 1.2 * x + 1.7 * y + 1.9);

const NOISE = /* glsl */`
float hash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.02 + vec3(3.1, 1.7, 5.3); a *= 0.5; } return s; }
`;

/** nearK: 0 = estrellas en el infinito (siempre del mismo tamaño); si no, crecen un poco al acercarse. */
function starMaterial(THREE: any, px: number, nearK: number) {
  return new THREE.ShaderMaterial({
    uniforms: { uPx: { value: px }, uMix: { value: 0 } },
    vertexShader: /* glsl */`
      attribute float aSize; attribute vec3 aColor; uniform float uPx; uniform float uMix; varying vec3 vC;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        float a = ${nearK ? `clamp(${nearK.toFixed(1)} / max(1.0, -mv.z), 0.7, 1.8)` : '1.0'};
        gl_PointSize = aSize * uPx * a; vC = aColor * uMix * min(1.0, a);
      }`,
    // Un punto nítido con un poco de brillo alrededor (no un círculo plano), para que no titile al girar.
    fragmentShader: /* glsl */`
      varying vec3 vC;
      void main(){ vec2 d = gl_PointCoord - 0.5; float r2 = dot(d, d) * 4.0; float a = exp(-r2 * 5.0) + exp(-r2 * 1.8) * 0.1; if (a < 0.004) discard; gl_FragColor = vec4(vC * a, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}

/** Nubes: cuadros que siempre miran a la cámara, cada uno con una de las cuatro nubes pintadas. Se apagan cuando la
 *  cámara está dentro de ellas (si no, una nube taparía toda la pantalla al entrar a una esfera). */
function puffMaterial(THREE: any, tex: any, bright: number, sharedU: Record<string, any>) {
  return new THREE.ShaderMaterial({
    uniforms: { ...sharedU, uTex: { value: tex }, uMix: { value: 0 }, uTime: { value: 0 }, uSizeK: { value: 1 }, uBright: { value: bright } },
    vertexShader: /* glsl */`
      attribute vec3 iPos; attribute vec4 iCol; attribute vec3 iMisc;
      uniform float uTime; uniform float uMix; uniform float uSizeK; uniform float uBright; uniform vec4 uL[4]; uniform float uLk[4];
      varying vec2 vUv; varying vec3 vC;
      ${TIDE_GLSL}
      void main(){
        vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
        float sz = iMisc.x * uSizeK, a = iMisc.y + uTime * iMisc.z, c = cos(a), s = sin(a);
        vec2 q = position.xy; mv.xy += vec2(q.x * c - q.y * s, q.x * s + q.y * c) * sz;
        gl_Position = projectionMatrix * mv;
        vUv = (uv + vec2(mod(iCol.w, 2.0), floor(iCol.w / 2.0))) * 0.5;
        // Una zona que piensa enciende el gas cercano por dentro (más brillo y un tono blanco azulado).
        vec3 wp = (modelMatrix * vec4(iPos, 1.0)).xyz; float lit = 0.0;
        for (int i = 0; i < 4; i++) { vec3 dd = wp - uL[i].xyz; lit += uLk[i] * exp(-dot(dd, dd) / max(0.01, uL[i].w * uL[i].w)); }
        // La marea: cuando pasa una ola, el gas brilla un poco más.
        float td = uTideK * tideAt(wp);
        vC = (iCol.rgb * (1.0 + 1.2 * lit + 0.75 * td) + vec3(0.6, 0.78, 1.0) * lit * 0.55) * uBright * uMix * smoothstep(sz * 0.12, sz * 0.85, -mv.z);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uTex; varying vec2 vUv; varying vec3 vC;
      void main(){ float t = texture2D(uTex, vUv).r; if (t < 0.003) discard; gl_FragColor = vec4(vC * t, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}
type Puff = { p: [number, number, number]; s: number; c: [number, number, number]; cell: number; spin: number; rot: number };

export function buildSpace(THREE: any, o: { renderer: any; mobile: boolean; pixelRatio: number }): Space {
  let seed = 20261129; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-9, rnd()))) * Math.cos(2 * Math.PI * rnd());
  // La galaxia: una franja que cruza la vista inicial en diagonal, con su centro (más brillante y cálido) un poco a la izquierda.
  const NG = new THREE.Vector3(0.48, 0.87, 0.12).normalize();
  const gc0 = new THREE.Vector3(-0.32, 0.1, -1);
  const GC = gc0.sub(NG.clone().multiplyScalar(gc0.dot(NG))).normalize();
  const GW = NG.clone().cross(GC).normalize();
  const N1 = new THREE.Vector3(0.62, -0.3, -0.72).normalize(); // nebulosa fría, abajo a la derecha de la vista inicial
  const N2 = new THREE.Vector3(-0.75, 0.3, 0.6).normalize(); // nebulosa rosada, del otro lado
  const m = o.mobile;

  // Pinta una imagen una sola vez en la tarjeta de video (cielo, nubes, espiral) y la deja lista para usar.
  const BAKE_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const bake = (w: number, h: number, frag: string, uniforms: Record<string, any> = {}, opt: { half?: boolean; mip?: boolean; wrap?: boolean } = {}) => {
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: opt.half ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: !!opt.mip,
      minFilter: opt.mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: opt.wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
    });
    const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: BAKE_VS, fragmentShader: frag, depthTest: false, depthWrite: false });
    const sc = new THREE.Scene(); const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false; sc.add(quad);
    const prev = o.renderer.getRenderTarget(); o.renderer.setRenderTarget(rt); o.renderer.render(sc, bakeCam); o.renderer.setRenderTarget(prev);
    quad.geometry.dispose(); mat.dispose();
    return rt;
  };

  // ---- Estrellas ----
  const layer = (count: number, rMin: number, rMax: number, bandShare: number, nearK: number) => {
    const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), size = new Float32Array(count);
    const d = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      if (rnd() < bandShare) {
        // En la franja: más apretadas hacia el centro de la galaxia.
        const toCore = rnd() < 0.45, lon = toCore ? gauss() * 0.9 : rnd() * Math.PI * 2, lat = gauss() * (toCore ? 0.13 : 0.085);
        d.copy(GC).multiplyScalar(Math.cos(lon)).addScaledVector(GW, Math.sin(lon)).multiplyScalar(Math.cos(lat)).addScaledVector(NG, Math.sin(lat));
      } else {
        const z = rnd() * 2 - 1, th = rnd() * Math.PI * 2, q = Math.sqrt(1 - z * z); d.set(q * Math.cos(th), z, q * Math.sin(th));
      }
      const r = Math.cbrt(rMin ** 3 + (rMax ** 3 - rMin ** 3) * rnd()); // parejo en el volumen
      pos[i * 3] = d.x * r; pos[i * 3 + 1] = d.y * r; pos[i * 3 + 2] = d.z * r;
      // Brillo como en el cielo: muchísimas tenues y muy pocas brillantes.
      const f = Math.min(30, Math.pow(Math.max(1e-6, rnd()), -0.5));
      const inten = Math.min(2.0, 0.1 * f);
      size[i] = Math.min(7, 2.6 + 1.1 * Math.log2(f));
      let pick = rnd() * COLOR_W, c = COLORS[2];
      for (const k of COLORS) { pick -= k[3]; if (pick <= 0) { c = k; break; } }
      const sat = f < 2 ? 0.5 : 1; // en las tenues el ojo casi no distingue el color
      col[i * 3] = (1 + (c[0] - 1) * sat) * inten; col[i * 3 + 1] = (1 + (c[1] - 1) * sat) * inten; col[i * 3 + 2] = (1 + (c[2] - 1) * sat) * inten;
    }
    return points(pos, col, size, rMax + 1, nearK);
  };
  const points = (pos: Float32Array, col: Float32Array, size: Float32Array, rad: number, nearK: number) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), rad);
    const pts = new THREE.Points(geo, starMaterial(THREE, o.pixelRatio, nearK));
    pts.renderOrder = -9; pts.frustumCulled = false;
    return pts;
  };
  const far = layer(m ? 3200 : 9000, 900, 900, 0.42, 0); // en el infinito: van con la cámara
  const mid = layer(m ? 900 : 2200, 260, 700, 0.3, 230);
  const close = layer(m ? 300 : 700, 120, 260, 0.1, 230);

  // ---- Fondo: galaxia y nebulosas, pintadas una sola vez en una imagen que envuelve todo ----
  const TW = m ? 1024 : 2048;
  const rt = bake(TW, TW / 2, /* glsl */`
      precision highp float; varying vec2 vUv; uniform vec3 uNG; uniform vec3 uGC; uniform vec3 uN1; uniform vec3 uN2;
      ${NOISE}
      void main(){
        float lon = (vUv.x - 0.5) * 6.2831853, lat = (vUv.y - 0.5) * 3.1415927;
        vec3 d = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
        float b = dot(d, uNG), c = max(0.0, dot(d, uGC));
        float cl = fbm(d * 2.6), fi = fbm(d * 7.0 + 4.0);
        float w = 0.085 + 0.05 * cl + 0.1 * pow(c, 4.0);
        float band = exp(-b * b / (w * w)) * (0.3 + 0.75 * cl + 1.3 * pow(c, 3.0));
        // Polvo oscuro que parte la franja por el medio, como en la Vía Láctea.
        float lane = smoothstep(0.42, 0.72, fbm(d * 4.2 + 9.0)) * exp(-b * b / (0.0016 + 0.004 * c));
        vec3 col = mix(vec3(0.62, 0.72, 1.0), vec3(1.0, 0.84, 0.66), clamp(pow(c, 1.5) + 0.25 * fi - 0.1, 0.0, 1.0));
        col *= band * (0.55 + 0.9 * fi) * (1.0 - 0.75 * lane);
        float n1 = smoothstep(0.62, 0.98, dot(d, uN1)) * smoothstep(0.42, 0.8, fbm(d * 3.4 + 2.0));
        float n2 = smoothstep(0.7, 0.99, dot(d, uN2)) * smoothstep(0.42, 0.8, fbm(d * 3.8 + 7.0));
        col += vec3(0.18, 0.48, 0.62) * n1 * 0.55 + vec3(0.62, 0.2, 0.38) * n2 * 0.4;
        gl_FragColor = vec4(col, 1.0);
      }`, { uNG: { value: NG }, uGC: { value: GC }, uN1: { value: N1 }, uN2: { value: N2 } }, { half: true, wrap: true });
  const skyMat = new THREE.ShaderMaterial({
    uniforms: { uSky: { value: rt.texture }, uMix: { value: 0 }, uBright: { value: 0.024 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D uSky; uniform float uMix; uniform float uBright; varying vec3 vDir;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        vec3 d = normalize(vDir);
        vec2 uv = vec2(atan(d.z, d.x + 1e-7) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.1415927 + 0.5);
        vec3 c = texture2D(uSky, uv).rgb * uBright + (h(gl_FragCoord.xy) - 0.5) * 0.0011; // un grano finísimo para que el degradado no se vea en escalones
        gl_FragColor = vec4(max(c, 0.0) * uMix, 1.0);
      }`,
    side: THREE.BackSide, depthWrite: false, depthTest: false, transparent: true, blending: THREE.AdditiveBlending,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(950, 48, 24), skyMat);
  sky.renderOrder = -10; sky.frustumCulled = false;

  // ---- Cuatro nubes distintas (una por esquina de la imagen), con hilos y huecos como el gas de verdad ----
  const clouds = bake(512, 512, /* glsl */`
      precision highp float; varying vec2 vUv;
      ${NOISE}
      void main(){
        vec2 cell = floor(vUv * 2.0), p = fract(vUv * 2.0) * 2.0 - 1.0;
        float r = length(p); vec3 q = vec3(p * 1.5, (cell.x + cell.y * 2.0) * 7.31);
        vec3 w = vec3(fbm(q + vec3(1.7, 9.2, 0.0)), fbm(q + vec3(8.3, 2.8, 0.0)), fbm(q + vec3(4.1, 6.6, 2.0)));
        float n = fbm(q + 1.6 * w);
        float rid = 1.0 - abs(2.0 * fbm(q * 1.9 + w * 1.3 + 3.0) - 1.0); rid = rid * rid * rid;
        float edge = 1.0 - smoothstep(0.25 + 0.4 * n, 0.98, r);
        float d = edge * edge * (0.06 + 1.25 * n * n + 1.0 * rid * n);
        d *= 0.55 + 0.9 * smoothstep(0.3, 0.7, fbm(q * 3.1 + 11.0)); // huecos oscuros entre los hilos
        gl_FragColor = vec4(vec3(clamp(d, 0.0, 1.0)), 1.0);
      }`, {}, { mip: true });
  // ---- La espiral de una galaxia vista de frente: brazos, polvo en los brazos, disco y bulbo. R = brillo, G = cuánto es brazo ----
  const spiral = bake(512, 512, /* glsl */`
      precision highp float; varying vec2 vUv;
      ${NOISE}
      void main(){
        vec2 p = vUv * 2.0 - 1.0; float r = length(p), th = atan(p.y, p.x);
        float ph = th - log(max(r, 0.015) / 0.1) / 0.32;
        float n = fbm(vec3(p * 4.0, 1.3)), n2 = fbm(vec3(p * 11.0, 6.1));
        float arm = pow(0.5 + 0.5 * cos(2.0 * ph + 1.2 * (n - 0.5)), 2.5) * smoothstep(0.05, 0.22, r);
        float lane = smoothstep(0.5, 0.72, n2) * arm;
        float armL = arm * (0.45 + 0.9 * n) * exp(-r / 0.5);
        float v = (0.26 * exp(-r / 0.3) + armL) * (1.0 - 0.55 * lane) + 0.9 * exp(-r * r / 0.01);
        v *= 1.0 - smoothstep(0.75, 1.0, r);
        gl_FragColor = vec4(clamp(v * 0.8, 0.0, 1.0), clamp(armL / max(0.001, v), 0.0, 1.0), 0.0, 1.0);
      }`, {}, { mip: true });
  // Un resplandor redondo y parejo (para el bulbo de cada galaxia).
  const glowTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d')!;
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.4)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.08)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(cv); return t;
  })();

  const plane = new THREE.PlaneGeometry(1, 1);
  const puffMesh = (list: Puff[], bright: number) => {
    const g = new THREE.InstancedBufferGeometry();
    g.index = plane.index; g.setAttribute('position', plane.getAttribute('position')); g.setAttribute('uv', plane.getAttribute('uv'));
    const n = list.length, P = new Float32Array(n * 3), Cc = new Float32Array(n * 4), M = new Float32Array(n * 3);
    list.forEach((q, i) => {
      P.set(q.p, i * 3); Cc.set([q.c[0], q.c[1], q.c[2], q.cell], i * 4); M.set([q.s, q.rot, q.spin], i * 3);
    });
    g.setAttribute('iPos', new THREE.InstancedBufferAttribute(P, 3));
    g.setAttribute('iCol', new THREE.InstancedBufferAttribute(Cc, 4));
    g.setAttribute('iMisc', new THREE.InstancedBufferAttribute(M, 3));
    g.instanceCount = n;
    const mesh = new THREE.Mesh(g, puffMaterial(THREE, clouds.texture, bright, sharedU));
    mesh.frustumCulled = false; mesh.renderOrder = -8;
    return mesh;
  };
  const puff = (p: [number, number, number], s: number, c: [number, number, number]): Puff =>
    ({ p, s, c, cell: Math.floor(rnd() * 4), rot: rnd() * Math.PI * 2, spin: (rnd() - 0.5) * 0.03 });

  // Las luces de las zonas que piensan: las mismas para todas las nubes.
  const LV = [0, 1, 2, 3].map(() => new THREE.Vector4()), LK = [0, 0, 0, 0];
  // La marea (mismas olas que las esferas, ver tide.ts).
  const TW0 = new THREE.Vector4(), TW1 = new THREE.Vector4(), TC = new THREE.Vector4(), TP = new THREE.Vector3();
  const sharedU = { uL: { value: LV }, uLk: { value: LK }, uTw0: { value: TW0 }, uTw1: { value: TW1 }, uTc: { value: TC }, uTp: { value: TP }, uTideK: { value: 0 } };
  let scene: any = null, mix = 0;
  const extras: any[] = []; // lo que se agrega después (nebulosa y galaxias): se prende y se apaga con todo lo demás
  const track = (obj: any) => { extras.push(obj); obj.visible = mix > 0.001; scene?.add(obj); return obj; };

  // ---- El cerebro propio como nebulosa ----
  let body: any = null, heart: any = null;
  const setBrain = (scale: Vec3Like, core?: Vec3Like) => {
    if (!body) {
      // Las nubes van en medidas de la membrana (de -1 a 1) y se estiran con ella cuando el cerebro crece.
      const list: Puff[] = [], N = m ? 140 : 280, d = new THREE.Vector3();
      for (let i = 0; i < N; i++) {
        const shell = rnd() < 0.62; // más gas en la orilla: el contorno del cerebro se lee solo
        const z = rnd() * 2 - 1, th = rnd() * Math.PI * 2, q = Math.sqrt(1 - z * z); d.set(q * Math.cos(th), z, q * Math.sin(th));
        const r = shell ? 0.8 + 0.24 * rnd() : Math.cbrt(rnd()) * 0.78;
        let x = d.x * r; const y = d.y * r, zz = d.z * r;
        // Cisura: arriba las nubes se apartan de la línea del medio (dos hemisferios); abajo se juntan.
        if (Math.abs(x) < 0.12 && y > -0.25) x = (x >= 0 ? 1 : -1) * (0.12 + Math.abs(x) * 0.6);
        const c = nebColor(field(x, y, zz) + (rnd() - 0.5) * 0.16), k = (shell ? 1 : 0.7) * (0.7 + 0.6 * rnd());
        list.push(puff([x, y, zz], shell ? 0.3 + 0.3 * rnd() : 0.45 + 0.35 * rnd(), [c[0] * k, c[1] * k, c[2] * k]));
      }
      body = track(puffMesh(list, 0.05));
      // El corazón: gas cálido y claro alrededor del centro, como el cúmulo de estrellas que enciende una nebulosa.
      const hl: Puff[] = [];
      for (let i = 0; i < (m ? 10 : 18); i++) {
        const warm = rnd() < 0.7;
        hl.push(puff([gauss() * 1.1, gauss() * 0.9, gauss() * 1.1], 2.2 + 2.2 * rnd(), warm ? [1.0, 0.82, 0.6] : [0.8, 0.88, 1.0]));
      }
      heart = track(puffMesh(hl, 0.11));
    }
    body.scale.set(scale.x, scale.y, scale.z);
    body.material.uniforms.uSizeK.value = (scale.x + scale.y + scale.z) / 3;
    if (core) heart.position.set(core.x, core.y, core.z);
    // Tu galaxia: un disco en espiral grande y tenue alrededor del cerebro; crece con él.
    if (!home) { home = makeGalaxy(7, 0x8a7dff, true); applyMix(); }
    sizeGalaxy(home, Math.max(scale.x, scale.z) * 2.3);
  };

  // ---- Galaxias en espiral: la de cada otro cerebro y la propia (más grande y tenue; su centro es tu nebulosa) ----
  type G = { tilt: any; spin: any; dir: number; speed: number; mats: any[]; bulge: any; flash: number; base: number };
  const galaxies = new Map<string, G>();
  let home: G | null = null;
  const diskMat = (arm: any, bright: number, hole: number) => new THREE.ShaderMaterial({
    uniforms: { uTex: { value: spiral.texture }, uArm: { value: arm }, uCore: { value: new THREE.Color(1.0, 0.84, 0.62) }, uMix: { value: 0 }, uBright: { value: bright }, uHole: { value: hole } },
    vertexShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = uv; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }',
    // Vista de canto se vuelve una línea: ahí se apaga (las estrellas del disco ya dan el grosor). uHole deja el centro
    // libre (en la galaxia propia, ahí va la nebulosa con forma de cerebro).
    fragmentShader: /* glsl */`
      uniform sampler2D uTex; uniform vec3 uArm; uniform vec3 uCore; uniform float uMix; uniform float uBright; uniform float uHole; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main(){ vec2 t = texture2D(uTex, vUv).rg; float lv = max(length(vV), 1e-6), face = abs(dot(normalize(vN), vV / lv));
        float hole = smoothstep(uHole, uHole * 1.7 + 0.001, length(vUv * 2.0 - 1.0));
        gl_FragColor = vec4(mix(uCore, uArm, t.g) * t.r * uBright * uMix * smoothstep(0.05, 0.4, face) * hole, 1.0); }`,
    side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  /** Una galaxia de radio 1 (crece con la escala de su grupo). isHome: la propia, sin bulbo y con el centro libre. */
  const makeGalaxy = (i: number, color: number, isHome: boolean): G => {
    // Cada galaxia con su propia semilla: la misma persona se ve siempre con la misma galaxia.
    let s2 = 7919 * (i + 3); const r2 = () => { s2 = (s2 * 48271) % 2147483647; return s2 / 2147483647; };
    const g2 = () => Math.sqrt(-2 * Math.log(Math.max(1e-9, r2()))) * Math.cos(2 * Math.PI * r2());
    const tint = new THREE.Color(color), armC = tint.clone().lerp(new THREE.Color(0.7, 0.82, 1.0), 0.45);
    const tilt = new THREE.Group();
    if (isHome) tilt.rotation.set(1.05, 0, 0.18); else tilt.rotation.set(0.95 + 0.3 * (i % 3), 0.6 * i, 0.35 - 0.2 * (i % 2));
    const spin = new THREE.Group(); tilt.add(spin);
    const hole = isHome ? 0.3 : 0, base = isHome ? 0.55 : 0.5;
    const disk = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), diskMat(armC, base, hole));
    disk.renderOrder = -7; disk.frustumCulled = false; spin.add(disk);
    // Estrellas sobre los mismos brazos que la espiral pintada (y un bulbo cálido y un disco tenue).
    const N = Math.round((m ? 1300 : 3400) * (isHome ? 1.5 : 1)), pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N);
    const young = tint.clone().lerp(new THREE.Color(0.75, 0.85, 1.0), 0.55), dimK = isHome ? 1.1 : 1;
    for (let k = 0; k < N; k++) {
      const u = r2(); let x: number, y: number, z: number, c: [number, number, number], it: number, sz: number;
      if (u < (isHome ? 0 : 0.2)) {
        const rr = Math.abs(g2()) * 0.1, zz = r2() * 2 - 1, th = r2() * Math.PI * 2, q = Math.sqrt(1 - zz * zz);
        x = q * Math.cos(th) * rr; y = zz * rr * 0.65; z = q * Math.sin(th) * rr; c = [1.0, 0.86, 0.66]; it = 0.25 + 0.35 * r2(); sz = 1.3 + 0.8 * r2();
      } else if (u < 0.85) {
        const rn = Math.min(0.97, 0.05 + -Math.log(1 - r2() * 0.96) * 0.24), th = (r2() < 0.5 ? 0 : Math.PI) + Math.log(rn / 0.1) / 0.32 + g2() * 0.2;
        x = rn * Math.cos(th); z = -rn * Math.sin(th); y = g2() * 0.015;
        const yg = r2() < 0.18; c = yg ? [young.r, young.g, young.b] : [0.9, 0.92, 1.0]; it = yg ? 0.4 + 0.5 * r2() : 0.12 + 0.3 * r2(); sz = yg ? 1.8 + 1.2 * r2() : 1.0 + 0.9 * r2();
      } else {
        const rn = Math.sqrt(r2()) * 0.95, th = r2() * Math.PI * 2;
        x = rn * Math.cos(th); z = rn * Math.sin(th); y = g2() * 0.02; c = [1.0, 0.92, 0.8]; it = 0.08 + 0.15 * r2(); sz = 1.0 + 0.6 * r2();
      }
      // En la propia, el centro queda libre: ahí está el cerebro.
      if (isHome) { const rr = Math.hypot(x, z); if (rr < hole) { const sc = (hole + r2() * 0.08) / Math.max(1e-3, rr); x *= sc; z *= sc; } }
      it *= dimK;
      pos.set([x, y, z], k * 3); col.set([c[0] * it, c[1] * it, c[2] * it], k * 3); size[k] = sz;
    }
    const stars = points(pos, col, size, 1.1, 40); stars.renderOrder = -7; spin.add(stars);
    // Nudos de gas rosado (donde nacen estrellas) y cúmulos azules a lo largo de los brazos.
    const kl: Puff[] = [];
    for (let k = 0; k < (m ? 14 : 28); k++) {
      const rn = (isHome ? 0.38 : 0.2) + (isHome ? 0.55 : 0.7) * r2(), th = (r2() < 0.5 ? 0 : Math.PI) + Math.log(rn / 0.1) / 0.32 + g2() * 0.12;
      kl.push(puff([rn * Math.cos(th), g2() * 0.01, -rn * Math.sin(th)], 0.06 + 0.06 * r2(), r2() < 0.6 ? [1.0, 0.35, 0.6] : [0.55, 0.7, 1.0]));
    }
    const knots = puffMesh(kl, isHome ? 0.22 : 0.32); knots.renderOrder = -7; spin.add(knots);
    let bulge: any = null;
    if (!isHome) {
      bulge = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color(1.0, 0.86, 0.66), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      bulge.scale.setScalar(0.6); bulge.renderOrder = -7; tilt.add(bulge);
    }
    track(tilt);
    return { tilt, spin, dir: i % 2 ? -1 : 1, speed: isHome ? 0.008 : 0.022, mats: [disk.material, stars.material, knots.material], bulge, flash: 0, base };
  };
  const sizeGalaxy = (g: G, radius: number) => { g.tilt.scale.setScalar(radius); g.mats[2].uniforms.uSizeK.value = radius; };
  const addGalaxy = (id: string, center: Vec3Like, radius: number, color: number, i: number) => {
    if (galaxies.has(id)) return;
    const g = makeGalaxy(i, color, false); g.tilt.position.set(center.x, center.y, center.z); sizeGalaxy(g, radius);
    galaxies.set(id, g); applyMix();
  };

  const all = [sky, far, mid, close];
  const applyMix = () => {
    skyMat.uniforms.uMix.value = mix;
    for (const p of [far, mid, close]) p.material.uniforms.uMix.value = mix;
    for (const b of [body, heart]) if (b) b.material.uniforms.uMix.value = mix;
    for (const g of [...galaxies.values(), ...(home ? [home] : [])]) { for (const mt of g.mats) mt.uniforms.uMix.value = mix; if (g.bulge) g.bulge.material.opacity = 0.55 * mix * (1 + 1.5 * g.flash); }
    const on = mix > 0.001; for (const x of all) x.visible = on; for (const x of extras) x.visible = on;
  };
  return {
    add: (s: any) => { scene = s; for (const x of all) s.add(x); for (const x of extras) s.add(x); },
    follow: (camPos: any) => { sky.position.copy(camPos); far.position.copy(camPos); },
    setMix: (v: number) => { mix = v; applyMix(); },
    setBrain,
    addGalaxy,
    moveGalaxy: (id: string, c: Vec3Like) => { galaxies.get(id)?.tilt.position.set(c.x, c.y, c.z); },
    setLights: (ls) => {
      for (let i = 0; i < 4; i++) { const l = ls[i]; if (l) { LV[i].set(l.x, l.y, l.z, l.r); LK[i] = l.k; } else LK[i] = 0; }
      // Cuando piensa otro cerebro, su galaxia se aviva: el centro y el disco brillan más un momento.
      for (const [id, g] of galaxies) {
        let f = 0; for (const l of ls) if (l.brain === id) f += l.k; g.flash = Math.min(1.5, f);
        g.mats[0].uniforms.uBright.value = g.base * (1 + 1.2 * g.flash); if (g.bulge) g.bulge.material.opacity = 0.55 * mix * (1 + 1.5 * g.flash);
      }
    },
    update: (t: number, tideK = 1) => {
      for (const b of [body, heart]) if (b) b.material.uniforms.uTime.value = t;
      for (const g of [...galaxies.values(), ...(home ? [home] : [])]) { g.spin.rotation.y = t * g.speed * g.dir; g.mats[2].uniforms.uTime.value = t; }
      const s = tideState(t), hp = heart ? heart.position : { x: 0, y: 0, z: 0 };
      TW0.set(s.w[0][0], s.w[0][1], s.w[0][2], s.w[0][3]); TW1.set(s.w[1][0], s.w[1][1], s.w[1][2], s.w[1][3]);
      TC.set(hp.x, hp.y, hp.z, s.r[0]); TP.set(s.w[0][4], s.w[1][4], s.r[1]); sharedU.uTideK.value = tideK;
    },
    dispose: () => {
      for (const x of [...all, ...extras]) {
        x.parent?.remove(x);
        x.traverse((c: any) => { if (c.geometry && c.geometry !== plane) c.geometry.dispose(); c.material?.dispose?.(); });
      }
      plane.dispose(); rt.dispose(); clouds.dispose(); spiral.dispose(); glowTex.dispose();
    },
  };
}
