// 重ね表示の three のオブジェクト(詳細設計 §11.8)。ポリゴンと上面の格子を 1 つの Group に持ち、Group を O に置いて中身を相対の単精度で持つ。
// 配列と色は volume-overlay.ts の純関数が作る。ポリゴンは深度の判定をせず点群の後に描き、上面の格子は半透明で深度の判定をする。
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  Line,
  LineBasicMaterial,
  LineLoop,
  Mesh,
  MeshBasicMaterial,
  Points,
  ShaderMaterial,
  ShapeUtils,
  Vector2,
} from 'three';
import type { PolygonArrays, QuadArrays } from './volume-overlay.ts';

/** ポリゴンを点群・格子の後に描く順。 */
const POLYGON_ORDER = 10;
const POLYGON_COLOR = 0x1a73e8;
const INVALID_COLOR = 0xd93025;

const MARKER_VERTEX = /* glsl */ `
attribute vec3 fill;
attribute vec3 border;
uniform float uSize;
varying vec3 vFill;
varying vec3 vBorder;
void main() {
  vFill = fill;
  vBorder = border;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uSize;
}`;

const MARKER_FRAGMENT = /* glsl */ `
uniform float uSquare;
uniform float uSize;
varying vec3 vFill;
varying vec3 vBorder;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = uSquare > 0.5 ? max(abs(p.x), abs(p.y)) : length(p);
  if (d > 1.0) discard;
  float edge = 1.0 - 4.0 / uSize;
  gl_FragColor = vec4(d > edge ? vBorder : vFill, 1.0);
}`;

/** 頂点の印の状態。 */
export type MarkerState = 'normal' | 'selected' | 'undetermined' | 'error';

const MARKER_COLORS: Record<MarkerState, { fill: [number, number, number]; border: [number, number, number] }> = {
  normal: { fill: [1, 1, 1], border: [0.1, 0.45, 0.91] },
  selected: { fill: [0.1, 0.45, 0.91], border: [0.1, 0.45, 0.91] },
  undetermined: { fill: [1, 1, 1], border: [0.55, 0.55, 0.55] },
  error: { fill: [0.85, 0.19, 0.15], border: [0.85, 0.19, 0.15] },
};

function markerMaterial(size: number, square: boolean): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: MARKER_VERTEX,
    fragmentShader: MARKER_FRAGMENT,
    uniforms: { uSize: { value: size }, uSquare: { value: square ? 1 : 0 } },
    depthTest: false,
    depthWrite: false,
  });
}

export class VolumeLayer {
  readonly group = new Group();
  #grid: Mesh | null = null;
  #polygon: Group | null = null;
  #pixelRatio = 1;

  constructor() {
    this.group.name = 'volume';
  }

  /** O(サイト座標)に置く。 */
  setOrigin(origin: readonly [number, number, number]): void {
    this.group.position.set(origin[0], origin[1], origin[2]);
    this.group.updateMatrixWorld(true);
  }

  setPixelRatio(ratio: number): void {
    this.#pixelRatio = ratio;
  }

  /** ポリゴン(頂点と線、閉じていれば薄い塗りと辺の中点の印)。states は頂点ごとの印。 */
  setPolygon(arrays: PolygonArrays | null, closed: boolean, states: readonly MarkerState[], invalid: boolean, mids: Float32Array | null): void {
    this.#disposePolygon();
    if (arrays === null || arrays.positions.length === 0) return;
    const g = new Group();
    g.renderOrder = POLYGON_ORDER;
    const color = invalid ? INVALID_COLOR : POLYGON_COLOR;
    const lineGeometry = new BufferGeometry();
    lineGeometry.setAttribute('position', new BufferAttribute(arrays.positions, 3));
    const lineMaterial = new LineBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true });
    const line = closed ? new LineLoop(lineGeometry, lineMaterial) : new Line(lineGeometry, lineMaterial);
    line.renderOrder = POLYGON_ORDER;
    g.add(line);
    const n = arrays.positions.length / 3;
    if (closed && n >= 3) {
      const contour = Array.from({ length: n }, (_, i) => new Vector2(arrays.positions[i * 3]!, arrays.positions[i * 3 + 1]!));
      const faces = ShapeUtils.triangulateShape(contour, []);
      const fillGeometry = new BufferGeometry();
      fillGeometry.setAttribute('position', new BufferAttribute(arrays.positions, 3));
      fillGeometry.setIndex(faces.flat());
      const fill = new Mesh(fillGeometry, new MeshBasicMaterial({ color: new Color(color), transparent: true, opacity: 0.12, depthTest: false, depthWrite: false, side: DoubleSide }));
      fill.renderOrder = POLYGON_ORDER;
      g.add(fill);
    }
    if (mids !== null && mids.length > 0) g.add(this.#markers(mids, mids.length / 3, () => 'normal', 9, true));
    g.add(this.#markers(arrays.positions, n, (i) => states[i] ?? 'normal', 13, false));
    this.#polygon = g;
    this.group.add(g);
  }

  #markers(positions: Float32Array, n: number, state: (i: number) => MarkerState, size: number, square: boolean): Points {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    const fill = new Float32Array(n * 3);
    const border = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const c = MARKER_COLORS[state(i)];
      fill.set(c.fill, i * 3);
      border.set(c.border, i * 3);
    }
    geometry.setAttribute('fill', new BufferAttribute(fill, 3));
    geometry.setAttribute('border', new BufferAttribute(border, 3));
    const points = new Points(geometry, markerMaterial(size * this.#pixelRatio, square));
    points.renderOrder = POLYGON_ORDER + 1;
    points.frustumCulled = false;
    return points;
  }

  /** 上面の格子(null で消す)。 */
  setGrid(quads: QuadArrays | null): void {
    this.#disposeGrid();
    if (quads === null || quads.quads === 0) return;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(quads.positions, 3));
    geometry.setAttribute('color', new BufferAttribute(quads.colors, 4));
    geometry.setIndex(new BufferAttribute(quads.indices, 1));
    const mesh = new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide }));
    mesh.frustumCulled = false;
    this.#grid = mesh;
    this.group.add(mesh);
  }

  get hasGrid(): boolean {
    return this.#grid !== null;
  }

  #disposeGrid(): void {
    if (this.#grid === null) return;
    this.#grid.removeFromParent();
    this.#grid.geometry.dispose();
    (this.#grid.material as MeshBasicMaterial).dispose();
    this.#grid = null;
  }

  #disposePolygon(): void {
    if (this.#polygon === null) return;
    this.#polygon.removeFromParent();
    this.#polygon.traverse((o) => {
      const m = o as Partial<Mesh>;
      m.geometry?.dispose();
      const mat = m.material as { dispose(): void } | undefined;
      mat?.dispose();
    });
    this.#polygon = null;
  }

  /** GPU の資源を返して外す。 */
  dispose(): void {
    this.#disposeGrid();
    this.#disposePolygon();
    this.group.removeFromParent();
  }
}
