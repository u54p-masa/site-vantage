// POI の印(詳細設計 §9.4.5・§33.8)。全 POI を 1 つの Points と 1 つの ShaderMaterial で 1 回の描画にする。Angular と IPC を知らず、
// 受けるのは重なりの順に並べた印の列(ID・位置・アトラスの区画・状態)だけ。深度の判定を切っているので、描く順は頂点の順で決まる。
import { BufferAttribute, BufferGeometry, CanvasTexture, Color, Points, ShaderMaterial, type Scene } from 'three';
import type { Vec3 } from '../../shared/node-box.ts';
import { POI_ATLAS_CELL_PX, POI_ATLAS_GRID, POI_MARKER_PX } from './constants.ts';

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
  /** 点群などに隠れたら描かない(IVION の visibility_check)。偽なら常に手前に描く(詳細設計 §33.8)。 */
  readonly occlude?: boolean;
}

/** 隠れの判定で印を視点の側へ寄せる距離(m)。壁の面に置いた印が面の点に隠れないため。 */
export const POI_OCCLUDE_BIAS_M = 0.3;

/** 点群の後に描く。 */
export const POI_RENDER_ORDER = 10;

const f = (n: number): string => n.toFixed(1);

const VERTEX_SHADER = `
attribute float aSlot;
attribute float aState;
attribute float aOcclude;
uniform float uPixelRatio;
varying float vSlot;
varying float vState;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = length(mv.xyz);
  // 隠れる印は視点の側へ少し寄せて深度の判定に掛け、隠れない印は近平面に置いて必ず手前に描く。
  if (aOcclude > 0.5 && d > ${f(POI_OCCLUDE_BIAS_M)}) mv.xyz *= (d - ${f(POI_OCCLUDE_BIAS_M)}) / d;
  gl_Position = projectionMatrix * mv;
  if (aOcclude < 0.5) gl_Position.z = -gl_Position.w * 0.999999;
  gl_PointSize = ${f(POI_MARKER_PX)} * uPixelRatio;
  vSlot = aSlot;
  vState = aState;
}
`;

// IVION Web と同じく、種類(か POI)のアイコンの絵そのものを四角のまま描く(台・縁は描かない。詳細設計 §33.8)。
// 区画が無ければ IVION の既定の印に似せた強調色の角丸の四角と白い丸。状態は大きさと見た目を変えない(ホバー・選択は画面の名札で示す)。
const FRAGMENT_SHADER = `
uniform sampler2D uAtlas;
uniform vec3 uAccent;
varying float vSlot;
varying float vState;
void main() {
  float size = ${f(POI_MARKER_PX)};
  vec2 p = (gl_PointCoord - 0.5) * size;
  if (vSlot < -0.5) {
    vec2 q = abs(p) - vec2(size * 0.5 - 3.0);
    float d = length(max(q, 0.0)) - 3.0;
    if (d > 0.0) discard;
    float alpha = 1.0 - smoothstep(-1.0, 0.0, d);
    float r = length(p);
    vec3 color = mix(vec3(1.0), uAccent, smoothstep(4.5, 5.5, r));
    gl_FragColor = vec4(color, alpha);
    return;
  }
  float grid = ${f(POI_ATLAS_GRID)};
  float col = mod(vSlot, grid);
  float row = floor(vSlot / grid + 0.001);
  vec2 local = gl_PointCoord;
  vec2 uv = vec2((col + local.x) / grid, 1.0 - (row + local.y) / grid);
  vec4 t = texture2D(uAtlas, uv);
  if (t.a < 0.02) discard;
  gl_FragColor = t;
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
      // 隠れの判定は頂点の深度で行う(隠れない印は近平面に置く)。深度は書かない。
      depthTest: true,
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
      this.#geometry.setAttribute('aOcclude', new BufferAttribute(new Float32Array(this.#capacity), 1));
      this.points.geometry = this.#geometry;
    }
    const position = this.#geometry.getAttribute('position') as BufferAttribute;
    const slot = this.#geometry.getAttribute('aSlot') as BufferAttribute;
    const state = this.#geometry.getAttribute('aState') as BufferAttribute;
    const occlude = this.#geometry.getAttribute('aOcclude') as BufferAttribute;
    // 頂点は箱の最小の角を原点にした相対の座標で持ち、最小の角(倍精度)は Points.position に置く。
    markers.forEach((m, i) => {
      position.setXYZ(i, m.location[0] - min[0], m.location[1] - min[1], m.location[2] - min[2]);
      slot.setX(i, m.slot);
      state.setX(i, m.state);
      occlude.setX(i, m.occlude === true ? 1 : 0);
    });
    position.needsUpdate = slot.needsUpdate = state.needsUpdate = occlude.needsUpdate = true;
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

  /**
   * 深度を比べるか(既定は比べる)。パノラマの表示の間は比べない: 隠れは印ごとに奥行きの画像で丸ごと決め(SiteViewController.#drawPois)、
   * 3D 表示のシーンの奥行きの球(3D モデルを隠す深度)で印の一部が欠けないようにする(IVION 12.1.6 も POI を深度を消した重ねに描く。詳細設計 §21.4.19)。
   */
  setDepthTest(on: boolean): void {
    if (this.#material.depthTest === on) return;
    this.#material.depthTest = on;
    this.#material.needsUpdate = true;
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
