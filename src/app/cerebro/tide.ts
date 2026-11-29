// La marea del Cerebro 3D: olas de luz muy suaves que cruzan el cerebro sin parar, como un mar en calma pero en
// movimiento. Dos olas planas que van cambiando de dirección despacio y una que sale del centro hacia afuera, cada
// una a su ritmo (8 a 11 segundos), así nunca se repite igual. Las esferas por donde pasa la ola brillan un poco más
// y, en 3D Plus, también el gas de la nebulosa. Es solo una cuenta por esfera: no dibuja nada nuevo.

export interface TideState {
  /** Dos olas planas: dirección (x, y, z), 1 / largo de la ola, fase. */
  w: [number, number, number, number, number][];
  /** La ola que sale del centro: 1 / largo de la ola, fase. */
  r: [number, number];
}

const norm = (x: number, y: number, z: number): [number, number, number] => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

/** Cómo está el mar en el segundo t. */
export function tideState(t: number): TideState {
  const a0 = 0.6 + t * 0.031, a1 = 2.4 - t * 0.023;
  return {
    w: [[...norm(Math.cos(a0), 0.35, Math.sin(a0)), 1 / 30, t / 8], [...norm(Math.cos(a1), -0.5, Math.sin(a1)), 1 / 38, t / 10.5]],
    r: [1 / 26, t / 9],
  };
}

/** La cresta de una ola: angosta y suave (0 lejos de la cresta, 1 encima). */
const band = (x: number) => { const c = 0.5 + 0.5 * Math.cos(6.2831853 * x); const c2 = c * c; return c2 * c2; };

/** Cuánto brilla la marea en un punto (0 a ~1), con el centro del cerebro en (cx, cy, cz). */
export function tideAt(s: TideState, x: number, y: number, z: number, cx: number, cy: number, cz: number): number {
  const [d0, d1] = s.w;
  return 0.45 * band((x * d0[0] + y * d0[1] + z * d0[2]) * d0[3] - d0[4])
    + 0.35 * band((x * d1[0] + y * d1[1] + z * d1[2]) * d1[3] - d1[4])
    + 0.4 * band(Math.hypot(x - cx, y - cy, z - cz) * s.r[0] - s.r[1]);
}

/** Lo mismo, para la tarjeta de video (las nubes de la nebulosa). */
export const TIDE_GLSL = /* glsl */`
uniform vec4 uTw0; uniform vec4 uTw1; uniform vec4 uTc; uniform vec3 uTp; uniform float uTideK;
float tband(float x){ float c = 0.5 + 0.5 * cos(6.2831853 * x); c *= c; return c * c; }
float tideAt(vec3 p){
  return 0.45 * tband(dot(p, uTw0.xyz) * uTw0.w - uTp.x) + 0.35 * tband(dot(p, uTw1.xyz) * uTw1.w - uTp.y)
       + 0.4 * tband(length(p - uTc.xyz) * uTc.w - uTp.z);
}
`;
