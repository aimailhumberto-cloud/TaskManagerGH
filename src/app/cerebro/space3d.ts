// 3D Plus: el cerebro en el espacio profundo. Negro de verdad, estrellas reales en tres capas (las cercanas se mueven
// más que las lejanas al girar o viajar; las del fondo están «en el infinito»), la franja de la galaxia y dos nebulosas
// muy tenues al fondo. Todo se dibuja con código: no se descarga ninguna imagen. El cielo es siempre el mismo (semilla
// fija), como un lugar de verdad. Se arma solo la primera vez que se prende el modo; el 3D normal no paga nada.
// Recibe la librería 3D ya cargada (THREE) para no descargarla dos veces.

export interface Space {
  add: (scene: any) => void;
  /** El fondo y las estrellas lejanas van con la cámara (están tan lejos que no se acercan nunca). */
  follow: (camPos: any) => void;
  /** 0 = apagado, 1 = prendido; en medio, el cruce entre el 3D normal y el espacio. */
  setMix: (m: number) => void;
  dispose: () => void;
}

// Color de las estrellas de verdad: muchas blancas y amarillas, pocas azules y pocas rojas. [r, g, b, peso]
const COLORS: [number, number, number, number][] = [
  [0.64, 0.74, 1.0, 0.1], [0.84, 0.89, 1.0, 0.2], [1.0, 1.0, 1.0, 0.26],
  [1.0, 0.95, 0.85, 0.22], [1.0, 0.83, 0.62, 0.15], [1.0, 0.68, 0.48, 0.07],
];
const COLOR_W = COLORS.reduce((s, c) => s + c[3], 0);

const NOISE = /* glsl */`
float hash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.02 + vec3(3.1, 1.7, 5.3); a *= 0.5; } return s; }
`;

function starMaterial(THREE: any, px: number, near: boolean) {
  return new THREE.ShaderMaterial({
    uniforms: { uPx: { value: px }, uMix: { value: 0 } },
    vertexShader: /* glsl */`
      attribute float aSize; attribute vec3 aColor; uniform float uPx; uniform float uMix; varying vec3 vC;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        float a = ${near ? 'clamp(230.0 / max(1.0, -mv.z), 0.7, 1.8)' : '1.0'};
        gl_PointSize = aSize * uPx * a; vC = aColor * uMix * min(1.0, a);
      }`,
    // Un punto nítido con un poco de brillo alrededor (no un círculo plano), para que no titile al girar.
    fragmentShader: /* glsl */`
      varying vec3 vC;
      void main(){ vec2 d = gl_PointCoord - 0.5; float r2 = dot(d, d) * 4.0; float a = exp(-r2 * 5.0) + exp(-r2 * 1.8) * 0.1; if (a < 0.004) discard; gl_FragColor = vec4(vC * a, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}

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

  // ---- Estrellas ----
  const layer = (count: number, rMin: number, rMax: number, bandShare: number, near: boolean) => {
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
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), rMax + 1);
    const pts = new THREE.Points(geo, starMaterial(THREE, o.pixelRatio, near));
    pts.renderOrder = -9; pts.frustumCulled = false;
    return pts;
  };
  const m = o.mobile;
  const far = layer(m ? 3200 : 9000, 900, 900, 0.42, false); // en el infinito: van con la cámara
  const mid = layer(m ? 900 : 2200, 260, 700, 0.3, true);
  const close = layer(m ? 300 : 700, 120, 260, 0.1, true);

  // ---- Fondo: galaxia y nebulosas, pintadas una sola vez en una imagen que envuelve todo ----
  const TW = m ? 1024 : 2048, TH = TW / 2;
  const rt = new THREE.WebGLRenderTarget(TW, TH, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping,
  });
  const bakeMat = new THREE.ShaderMaterial({
    uniforms: { uNG: { value: NG }, uGC: { value: GC }, uN1: { value: N1 }, uN2: { value: N2 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */`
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
      }`,
    depthTest: false, depthWrite: false,
  });
  {
    const bakeScene = new THREE.Scene(); const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bakeMat); quad.frustumCulled = false; bakeScene.add(quad);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const prev = o.renderer.getRenderTarget(); o.renderer.setRenderTarget(rt); o.renderer.render(bakeScene, cam); o.renderer.setRenderTarget(prev);
    quad.geometry.dispose(); bakeMat.dispose();
  }
  const skyMat = new THREE.ShaderMaterial({
    uniforms: { uSky: { value: rt.texture }, uMix: { value: 0 }, uBright: { value: 0.024 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D uSky; uniform float uMix; uniform float uBright; varying vec3 vDir;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        vec3 d = normalize(vDir);
        vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.1415927 + 0.5);
        vec3 c = texture2D(uSky, uv).rgb * uBright + (h(gl_FragCoord.xy) - 0.5) * 0.0011; // un grano finísimo para que el degradado no se vea en escalones
        gl_FragColor = vec4(max(c, 0.0) * uMix, 1.0);
      }`,
    side: THREE.BackSide, depthWrite: false, depthTest: false, transparent: true, blending: THREE.AdditiveBlending,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(950, 48, 24), skyMat);
  sky.renderOrder = -10; sky.frustumCulled = false;

  const all = [sky, far, mid, close];
  return {
    add: (scene: any) => { for (const x of all) scene.add(x); },
    follow: (camPos: any) => { sky.position.copy(camPos); far.position.copy(camPos); },
    setMix: (v: number) => {
      skyMat.uniforms.uMix.value = v;
      for (const p of [far, mid, close]) p.material.uniforms.uMix.value = v;
      const on = v > 0.001; for (const x of all) x.visible = on;
    },
    dispose: () => {
      for (const x of all) { x.parent?.remove(x); x.geometry.dispose(); x.material.dispose(); }
      rt.dispose();
    },
  };
}
