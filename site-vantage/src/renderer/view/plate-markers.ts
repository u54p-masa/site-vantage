// プレートの記録の印の three のオブジェクト(詳細設計 §16.11.4、機能設計 §15.11.5)。
// 記録ごとの四角は面に沿った instanced の 1 つで、面の大きさと画面の上の 10 px の下限(頂点のシェーダで距離から伸ばす)を持つ。
// 確度が高・中は塗り、要確認・読めないは枠だけ。向きは 0.5 m の線と矢じり(両向きは両端)。選んだ記録は輪(一回り大きい枠)を重ねる。
// 位置は印の中心の最小の角を原点に置き、頂点はそこからの相対で持つ(§5.6 と同じく単精度の桁落ちを避ける)。点の上に重ねるので深度の判定を切る。
// 押した印の判定は plate-pick.ts の pickPlate(純関数)で、このファイルは単体試験で数えない(vitest.config.ts の除外)。
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  ShaderMaterial,
  type Scene,
} from 'three';
import type { Vec3Tuple } from '../../shared/plate-api.ts';
import { PLATE_MARKER_MIN_PX } from './plate-pick.ts';

/** 印 1 つの描き方。e1・e2 は面の右と上(単位)、w・h は m、color は CSS の色。 */
export interface PlateMarkerDraw {
  readonly id: string;
  readonly center: Vec3Tuple;
  readonly e1: Vec3Tuple;
  readonly e2: Vec3Tuple;
  readonly w: number;
  readonly h: number;
  readonly color: string;
  readonly fill: boolean;
  /** 向き(無ければ null)。both は両端に矢じり。 */
  readonly arrow: { readonly vector: Vec3Tuple; readonly both: boolean } | null;
}

/** 点群・パノラマの印の上、POI の印の下に描く。 */
export const PLATE_RENDER_ORDER = 8;
/** 向きの線の長さ(m)と矢じりの長さ(m)。 */
export const PLATE_ARROW_M = 0.5;
const ARROW_HEAD_M = 0.12;
/** 選んだ記録の輪の倍率。 */
const RING_SCALE = 1.35;

const f = (n: number): string => n.toFixed(1);

const VERTEX_SHADER = `
attribute vec3 aCenter;
attribute vec3 aE1;
attribute vec3 aE2;
attribute vec2 aSize;
attribute vec3 aColor;
uniform float uPxToWorld;
varying vec3 vColor;
void main() {
  // 中心の奥行きから 10 px の大きさ(m)を求め、面の大きさの下限にする。平行投影(P[3][3] が 1)は uPxToWorld が 1 px の長さそのもの(詳細設計 §53.9)。
  vec4 mvCenter = modelViewMatrix * vec4(aCenter, 1.0);
  float depthK = projectionMatrix[3][3] == 1.0 ? 1.0 : max(-mvCenter.z, 0.0);
  float minSize = ${f(PLATE_MARKER_MIN_PX)} * uPxToWorld * depthK;
  vec2 size = max(aSize, vec2(minSize));
  vec3 p = aCenter + aE1 * position.x * size.x + aE2 * position.y * size.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  vColor = aColor;
}
`;

const FRAGMENT_SHADER = `
uniform float uOpacity;
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, uOpacity);
}
`;

/** 単位の四角([-0.5, 0.5]²)の塗り(2 三角)と枠(4 辺)。 */
const QUAD_FILL = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0];
const QUAD_EDGE = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0];

const material = (opacity: number): ShaderMaterial =>
  new ShaderMaterial({
    uniforms: { uPxToWorld: { value: 0.001 }, uOpacity: { value: opacity } },
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });

function instanced(base: readonly number[], items: readonly PlateMarkerDraw[], origin: Vec3Tuple, scale: number, colorOf: (m: PlateMarkerDraw) => Color): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(base, 3));
  const n = items.length;
  const center = new Float32Array(n * 3);
  const e1 = new Float32Array(n * 3);
  const e2 = new Float32Array(n * 3);
  const size = new Float32Array(n * 2);
  const color = new Float32Array(n * 3);
  items.forEach((m, i) => {
    for (let k = 0; k < 3; k++) {
      center[i * 3 + k] = m.center[k]! - origin[k]!;
      e1[i * 3 + k] = m.e1[k]!;
      e2[i * 3 + k] = m.e2[k]!;
    }
    size[i * 2] = m.w * scale;
    size[i * 2 + 1] = m.h * scale;
    const c = colorOf(m);
    color.set([c.r, c.g, c.b], i * 3);
  });
  g.setAttribute('aCenter', new InstancedBufferAttribute(center, 3));
  g.setAttribute('aE1', new InstancedBufferAttribute(e1, 3));
  g.setAttribute('aE2', new InstancedBufferAttribute(e2, 3));
  g.setAttribute('aSize', new InstancedBufferAttribute(size, 2));
  g.setAttribute('aColor', new InstancedBufferAttribute(color, 3));
  g.instanceCount = n;
  return g;
}

export class PlateMarkers {
  readonly group = new Group();
  readonly #fillMaterial = material(0.85);
  readonly #edgeMaterial = material(1);
  readonly #arrowMaterial = new LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false, transparent: true });
  #fill: Mesh | null = null;
  #edge: LineSegments | null = null;
  #ring: LineSegments | null = null;
  #arrows: LineSegments | null = null;
  #accent = new Color('#1a73e8');
  #items: readonly PlateMarkerDraw[] = [];
  #selected: string | null = null;

  constructor(scene: Scene) {
    this.group.renderOrder = PLATE_RENDER_ORDER;
    this.group.visible = false;
    scene.add(this.group);
  }

  get count(): number {
    return this.#items.length;
  }

  /** 印の列と選んだ記録(空の列で捨てて隠す)。 */
  setMarkers(items: readonly PlateMarkerDraw[], selected: string | null): void {
    this.#items = items;
    this.#selected = selected;
    this.#rebuild();
  }

  /** 1 px の長さ(m)/ 奥行き 1 m(2 tan(fov / 2) / 画面の高さ。平行投影は 1 px の長さ)。描くたびに当てる。 */
  setPxToWorld(value: number): void {
    this.#fillMaterial.uniforms['uPxToWorld']!.value = value;
    this.#edgeMaterial.uniforms['uPxToWorld']!.value = value;
  }

  setAccent(color: string): void {
    this.#accent = new Color(color);
    if (this.#selected !== null) this.#rebuild();
  }

  #clear(): void {
    for (const o of [this.#fill, this.#edge, this.#ring, this.#arrows]) {
      if (o === null) continue;
      o.removeFromParent();
      o.geometry.dispose();
    }
    this.#fill = this.#edge = this.#ring = this.#arrows = null;
  }

  #rebuild(): void {
    this.#clear();
    const items = this.#items;
    if (items.length === 0) {
      this.group.visible = false;
      return;
    }
    const origin: [number, number, number] = [Infinity, Infinity, Infinity];
    for (const m of items) for (let i = 0; i < 3; i++) origin[i] = Math.min(origin[i]!, m.center[i]!);
    this.group.position.set(origin[0], origin[1], origin[2]);
    const colorOf = (m: PlateMarkerDraw): Color => new Color(m.color);
    const filled = items.filter((m) => m.fill);
    const framed = items.filter((m) => !m.fill);
    if (filled.length > 0) {
      this.#fill = new Mesh(instanced(QUAD_FILL, filled, origin, 1, colorOf), this.#fillMaterial);
      this.#fill.frustumCulled = false;
      this.#fill.renderOrder = PLATE_RENDER_ORDER;
      this.group.add(this.#fill);
    }
    if (framed.length > 0) {
      this.#edge = new LineSegments(instanced(QUAD_EDGE, framed, origin, 1, colorOf), this.#edgeMaterial);
      this.#edge.frustumCulled = false;
      this.#edge.renderOrder = PLATE_RENDER_ORDER;
      this.group.add(this.#edge);
    }
    const selected = items.find((m) => m.id === this.#selected);
    if (selected !== undefined) {
      this.#ring = new LineSegments(instanced(QUAD_EDGE, [selected], origin, RING_SCALE, () => this.#accent), this.#edgeMaterial);
      this.#ring.frustumCulled = false;
      this.#ring.renderOrder = PLATE_RENDER_ORDER + 0.5;
      this.group.add(this.#ring);
    }
    const lines: number[] = [];
    const colors: number[] = [];
    for (const m of items) {
      if (m.arrow === null) continue;
      const c = colorOf(m);
      const v = m.arrow.vector;
      const o: Vec3Tuple = [m.center[0] - origin[0], m.center[1] - origin[1], m.center[2] - origin[2]];
      const tip: Vec3Tuple = [o[0] + v[0] * PLATE_ARROW_M, o[1] + v[1] * PLATE_ARROW_M, o[2] + v[2] * PLATE_ARROW_M];
      const tail: Vec3Tuple = m.arrow.both ? [o[0] - v[0] * PLATE_ARROW_M, o[1] - v[1] * PLATE_ARROW_M, o[2] - v[2] * PLATE_ARROW_M] : o;
      const push = (a: Vec3Tuple, b: Vec3Tuple): void => {
        lines.push(...a, ...b);
        colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
      };
      push(tail, tip);
      // 矢じりは面の上で、向きに直交する向き(面の法線 × 向き)へ開く。
      const n: Vec3Tuple = [m.e1[1] * m.e2[2] - m.e1[2] * m.e2[1], m.e1[2] * m.e2[0] - m.e1[0] * m.e2[2], m.e1[0] * m.e2[1] - m.e1[1] * m.e2[0]];
      const side: Vec3Tuple = [n[1] * v[2] - n[2] * v[1], n[2] * v[0] - n[0] * v[2], n[0] * v[1] - n[1] * v[0]];
      const head = (p: Vec3Tuple, dir: 1 | -1): void => {
        for (const s of [1, -1]) push(p, [p[0] - dir * v[0] * ARROW_HEAD_M + s * side[0] * ARROW_HEAD_M * 0.6, p[1] - dir * v[1] * ARROW_HEAD_M + s * side[1] * ARROW_HEAD_M * 0.6, p[2] - dir * v[2] * ARROW_HEAD_M + s * side[2] * ARROW_HEAD_M * 0.6]);
      };
      head(tip, 1);
      if (m.arrow.both) head(tail, -1);
    }
    if (lines.length > 0) {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(lines), 3));
      g.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3));
      this.#arrows = new LineSegments(g, this.#arrowMaterial);
      this.#arrows.frustumCulled = false;
      this.#arrows.renderOrder = PLATE_RENDER_ORDER;
      this.group.add(this.#arrows);
    }
    this.group.updateMatrixWorld(true);
    this.group.visible = true;
  }

  dispose(): void {
    this.#clear();
    this.group.removeFromParent();
    this.#fillMaterial.dispose();
    this.#edgeMaterial.dispose();
    this.#arrowMaterial.dispose();
  }
}
