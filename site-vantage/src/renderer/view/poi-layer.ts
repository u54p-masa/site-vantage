// POI の印(詳細設計 §9.4.5)。全 POI を 1 つの Points と 1 つの ShaderMaterial で 1 回の描画にする。Angular と IPC を知らず、
// 受けるのは重なりの順に並べた印の列(ID・位置・アトラスの区画・状態)だけ。深度の判定を切っているので、描く順は頂点の順で決まる。
import { BufferAttribute, BufferGeometry, CanvasTexture, Color, Points, ShaderMaterial, type Scene } from 'three';
import type { Vec3 } from '../../shared/node-box.ts';
import { POI_ATLAS_CELL_PX, POI_ATLAS_GRID, POI_ICON_PX, POI_MARKER_PX, POI_SELECTED_PX } from './constants.ts';

/** 印の状態(頂点の属性の値)。 */
export const POI_STATE = { normal: 0, hover: 1, selected: 2 } as const;
export type PoiMarkerState = (typeof POI_STATE)[keyof typeof POI_STATE];

export interface PoiMarkerDraw {
  readonly id: number;
  /** サイト座標。 */
  readonly location: Vec3;
  /** アトラスの区画。無しは −1(既定の印)。 */
  readonly slot: number;
  readonly state: PoiMarkerState;
}

/** 点群の後に描く。 */
export const POI_RENDER_ORDER = 10;

const f = (n: number): string => n.toFixed(1);

const VERTEX_SHADER = `
attribute float aSlot;
attribute float aState;
uniform float uPixelRatio;
varying float vSlot;
varying float vState;
varying float vSize;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  vSize = aState > 1.5 ? ${f(POI_SELECTED_PX)} : ${f(POI_MARKER_PX)};
  gl_PointSize = vSize * uPixelRatio;
  vSlot = aSlot;
  vState = aState;
}
`;

// 円の外を捨て、縁(ホバーは強調色の細い線、選択は強調色の太い線)、白い台、台の中の 20 px の四角にアトラスの区画を描く。区画が無ければ強調色の丸。
const FRAGMENT_SHADER = `
uniform sampler2D uAtlas;
uniform vec3 uAccent;
varying float vSlot;
varying float vState;
varying float vSize;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * vSize;
  float r = length(p);
  float outer = vSize * 0.5;
  if (r > outer) discard;
  float alpha = 1.0 - smoothstep(outer - 1.0, outer, r);
  float border = vState > 1.5 ? 3.0 : (vState > 0.5 ? 2.0 : 1.0);
  vec3 ring = vState > 0.5 ? uAccent : vec3(0.55, 0.58, 0.62);
  if (r > outer - border) {
    gl_FragColor = vec4(ring, alpha);
    return;
  }
  vec3 color = vec3(1.0);
  float hs = ${f(POI_ICON_PX / 2)};
  if (vSlot < -0.5) {
    color = mix(color, uAccent, 1.0 - smoothstep(6.0, 7.0, r));
  } else if (abs(p.x) <= hs && abs(p.y) <= hs) {
    float grid = ${f(POI_ATLAS_GRID)};
    float col = mod(vSlot, grid);
    float row = floor(vSlot / grid + 0.001);
    vec2 local = (p + hs) / (2.0 * hs);
    vec2 uv = vec2((col + local.x) / grid, 1.0 - (row + local.y) / grid);
    vec4 t = texture2D(uAtlas, uv);
    color = mix(color, t.rgb, t.a);
  }
  gl_FragColor = vec4(color, alpha);
}
`;

interface Atlas {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly texture: CanvasTexture;
}

export class PoiLayer {
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  readonly #material: ShaderMaterial;
  #geometry = new BufferGeometry();
  #capacity = 0;
  #count = 0;
  #atlas: Atlas | null = null;
  readonly #slots = new Map<number, number>();

  constructor(scene: Scene) {
    this.#material = new ShaderMaterial({
      uniforms: { uAtlas: { value: null }, uAccent: { value: new Color('#1a73e8') }, uPixelRatio: { value: 1 } },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.points = new Points(this.#geometry, this.#material);
    this.points.renderOrder = POI_RENDER_ORDER;
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);
  }

  /** 描いている印の数。 */
  get count(): number {
    return this.#count;
  }

  /** iconId の区画(無ければ −1)。 */
  slotOf(iconId: number): number {
    return this.#slots.get(iconId) ?? -1;
  }

  /** 絵をアトラスへ載せて区画を返す。区画が埋まっていれば −1(以後その絵は既定の印)。 */
  addIcon(iconId: number, image: CanvasImageSource): number {
    const known = this.#slots.get(iconId);
    if (known !== undefined) return known;
    if (this.#slots.size >= POI_ATLAS_GRID * POI_ATLAS_GRID) return -1;
    const atlas = this.#ensureAtlas();
    const slot = this.#slots.size;
    this.#slots.set(iconId, slot);
    const x = (slot % POI_ATLAS_GRID) * POI_ATLAS_CELL_PX;
    const y = Math.floor(slot / POI_ATLAS_GRID) * POI_ATLAS_CELL_PX;
    atlas.context.clearRect(x, y, POI_ATLAS_CELL_PX, POI_ATLAS_CELL_PX);
    atlas.context.drawImage(image, x, y, POI_ATLAS_CELL_PX, POI_ATLAS_CELL_PX);
    atlas.texture.needsUpdate = true;
    return slot;
  }

  #ensureAtlas(): Atlas {
    if (this.#atlas !== null) return this.#atlas;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = POI_ATLAS_CELL_PX * POI_ATLAS_GRID;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('2d の canvas を作れません');
    // コンテキストを失っても three が canvas を元に載せ直す。
    const texture = new CanvasTexture(canvas);
    this.#material.uniforms['uAtlas']!.value = texture;
    this.#atlas = { canvas, context, texture };
    return this.#atlas;
  }

  /** 印の列(手前ほど後)。空の列でバッファを捨てる。 */
  setMarkers(markers: readonly PoiMarkerDraw[]): void {
    if (markers.length === 0) {
      this.#release();
      return;
    }
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    for (const m of markers) for (let i = 0; i < 3; i++) min[i] = Math.min(min[i]!, m.location[i]!);
    if (markers.length > this.#capacity) {
      this.#geometry.dispose();
      this.#geometry = new BufferGeometry();
      this.#capacity = markers.length;
      this.#geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.#capacity * 3), 3));
      this.#geometry.setAttribute('aSlot', new BufferAttribute(new Float32Array(this.#capacity), 1));
      this.#geometry.setAttribute('aState', new BufferAttribute(new Float32Array(this.#capacity), 1));
      this.points.geometry = this.#geometry;
    }
    const position = this.#geometry.getAttribute('position') as BufferAttribute;
    const slot = this.#geometry.getAttribute('aSlot') as BufferAttribute;
    const state = this.#geometry.getAttribute('aState') as BufferAttribute;
    // 頂点は箱の最小の角を原点にした相対の座標で持ち、最小の角(倍精度)は Points.position に置く。
    markers.forEach((m, i) => {
      position.setXYZ(i, m.location[0] - min[0], m.location[1] - min[1], m.location[2] - min[2]);
      slot.setX(i, m.slot);
      state.setX(i, m.state);
    });
    position.needsUpdate = slot.needsUpdate = state.needsUpdate = true;
    this.#geometry.setDrawRange(0, markers.length);
    this.#count = markers.length;
    this.points.position.set(min[0], min[1], min[2]);
    this.points.updateMatrixWorld();
  }

  #release(): void {
    this.#geometry.dispose();
    this.#geometry = new BufferGeometry();
    this.points.geometry = this.#geometry;
    this.#capacity = 0;
    this.#count = 0;
    this.points.visible = false;
  }

  /** 出すか(showPois が真で、視点が決まった後)。 */
  setVisible(visible: boolean): void {
    this.points.visible = visible && this.#count > 0;
  }

  setPixelRatio(ratio: number): void {
    this.#material.uniforms['uPixelRatio']!.value = ratio;
  }

  /** 強調色(CSS の色)。 */
  setAccent(color: string): void {
    (this.#material.uniforms['uAccent']!.value as Color).set(color);
  }

  /** アトラスを空にする(世代が変わったとき)。 */
  clearIcons(): void {
    this.#slots.clear();
    if (this.#atlas === null) return;
    this.#atlas.context.clearRect(0, 0, this.#atlas.canvas.width, this.#atlas.canvas.height);
    this.#atlas.texture.needsUpdate = true;
  }

  dispose(): void {
    this.#release();
    this.#atlas?.texture.dispose();
    this.#atlas = null;
    this.#material.dispose();
    this.points.removeFromParent();
  }
}
