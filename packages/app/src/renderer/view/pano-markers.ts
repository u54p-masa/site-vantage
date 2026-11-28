// AI のラベル付けのパノラマの印の three のオブジェクト(詳細設計 §15.10.4・§21.4.10、機能設計 §14.5.3・§20.5.6)。全部の印を 1 つの Points にし、画面の直径 14 px の輪で描く。
// 状態の属性で通常(中が強調の色)・選択(中が警告の色)・今のパノラマ(大きく、中が白)・済み(薄く)を分ける。点の上に重ねるので深度の判定を切る。
// 位置は印の箱の最小の角を Points.position に置き、頂点はそこからの相対で持つ(§5.6 と同じく単精度の桁落ちを避ける)。
// 押した印の判定は pano-pick.ts の pickMarker(純関数)で、このファイルは単体試験で数えない(vitest.config.ts の除外)。
import { BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial, type Scene } from 'three';
import { MAP_MARKER_OPACITY, MARKER_INNER_ALPHA, MARKER_INNER_RATIO, MARKER_RIM_ALPHA, MARKER_RIM_RGB } from './map-marker.ts';
import { PANO_MARKER_PX } from './pano-pick.ts';

/** 印の状態(頂点の属性の値)。 */
export const PANO_STATE = { normal: 0, selected: 1, current: 2, done: 3 } as const;
export type PanoMarkerStateValue = (typeof PANO_STATE)[keyof typeof PANO_STATE];

export interface PanoMarkerDraw {
  readonly imageId: number;
  /** サイト座標。 */
  readonly position: readonly [number, number, number];
  readonly state: PanoMarkerStateValue;
}

/** 点群と POI の印の間に描く。 */
export const PANO_RENDER_ORDER = 9;

const f = (n: number): string => n.toFixed(3);

const VERTEX_SHADER = `
attribute float aState;
uniform float uPixelRatio;
varying float vState;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  // 今のパノラマは一回り大きく描く。
  gl_PointSize = (aState > 1.5 && aState < 2.5 ? ${f(PANO_MARKER_PX + 6)} : ${f(PANO_MARKER_PX)}) * uPixelRatio;
  vState = aState;
}
`;

// 輪(mmview2 の高さ別表示の印と同じ。機能設計 §20.5.6): 外周の濃い灰(${MARKER_RIM_ALPHA})と、半径 ${MARKER_INNER_RATIO} 倍の中の色(${MARKER_INNER_ALPHA})。
// 中の色は 通常 = 強調の色・選んだ = 警告の色・今の = 白。全体の不透明度は 通常 ${MAP_MARKER_OPACITY}・済み 0.35・選んだと今の 1.0。
const FRAGMENT_SHADER = `
uniform vec3 uAccent;
varying float vState;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float r = length(p) * 2.0;
  if (r > 1.0) discard;
  bool selected = vState > 0.5 && vState < 1.5;
  bool current = vState > 1.5 && vState < 2.5;
  bool done = vState > 2.5;
  float opacity = done ? 0.35 : (selected || current) ? 1.0 : ${f(MAP_MARKER_OPACITY)};
  if (r > ${f(MARKER_INNER_RATIO)}) {
    gl_FragColor = vec4(${f(MARKER_RIM_RGB[0] / 255)}, ${f(MARKER_RIM_RGB[1] / 255)}, ${f(MARKER_RIM_RGB[2] / 255)}, ${f(MARKER_RIM_ALPHA)} * opacity);
    return;
  }
  vec3 inner = current ? vec3(1.0) : selected ? vec3(0.961, 0.620, 0.043) : uAccent;
  gl_FragColor = vec4(inner, ${f(MARKER_INNER_ALPHA)} * opacity);
}
`;

export class PanoMarkers {
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  readonly #material: ShaderMaterial;
  #geometry = new BufferGeometry();
  #capacity = 0;
  #count = 0;

  constructor(scene: Scene) {
    this.#material = new ShaderMaterial({
      uniforms: { uAccent: { value: new Color('#1a73e8') }, uPixelRatio: { value: 1 } },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.points = new Points(this.#geometry, this.#material);
    this.points.renderOrder = PANO_RENDER_ORDER;
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);
  }

  get count(): number {
    return this.#count;
  }

  /** 印の列。空の列でバッファを捨てて隠す。 */
  setMarkers(markers: readonly PanoMarkerDraw[]): void {
    if (markers.length === 0) {
      this.#geometry.dispose();
      this.#geometry = new BufferGeometry();
      this.points.geometry = this.#geometry;
      this.#capacity = 0;
      this.#count = 0;
      this.points.visible = false;
      return;
    }
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    for (const m of markers) for (let i = 0; i < 3; i++) min[i] = Math.min(min[i]!, m.position[i]!);
    if (markers.length > this.#capacity) {
      this.#geometry.dispose();
      this.#geometry = new BufferGeometry();
      this.#capacity = markers.length;
      this.#geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.#capacity * 3), 3));
      this.#geometry.setAttribute('aState', new BufferAttribute(new Float32Array(this.#capacity), 1));
      this.points.geometry = this.#geometry;
    }
    const position = this.#geometry.getAttribute('position') as BufferAttribute;
    const state = this.#geometry.getAttribute('aState') as BufferAttribute;
    markers.forEach((m, i) => {
      position.setXYZ(i, m.position[0] - min[0], m.position[1] - min[1], m.position[2] - min[2]);
      state.setX(i, m.state);
    });
    position.needsUpdate = state.needsUpdate = true;
    this.#geometry.setDrawRange(0, markers.length);
    this.#count = markers.length;
    this.points.position.set(min[0], min[1], min[2]);
    this.points.updateMatrixWorld();
    this.points.visible = true;
  }

  setPixelRatio(ratio: number): void {
    this.#material.uniforms['uPixelRatio']!.value = ratio;
  }

  setAccent(color: string): void {
    (this.#material.uniforms['uAccent']!.value as Color).set(color);
  }

  dispose(): void {
    this.points.removeFromParent();
    this.#geometry.dispose();
    this.#material.dispose();
  }
}
