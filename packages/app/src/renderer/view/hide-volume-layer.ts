// スペースクリアの立体の枠線を 3D 表示に描く層(詳細設計 §62.14、機能設計 §62.14)。移植元は mmview2 の pc-hide-volume-scene.ts(PcHideOutlineScene)。
// three に触るのはこのファイルだけ。状態は HideVolumeLayerState で受け、HideVolumeService も CloudView も知らない。
// 線は LineSegments2(画面 px の太さ)で、手前の段(LessEqualDepth・実線)と奥の段(GreaterDepth・点線)の 2 回で描き分ける(どちらも不透明度 1)。
// 群を描く項目の原点に置き、線分は局所の頂点を倍精度で写してから原点を引いた相対の単精度で作る(CropLayer と同じ桁落ちの避け方。§62.25.6)。
// 縞の塗りと高さのドラッグ中の水色の上面(詳細設計 §62.24)は同じ群の子の群に置き、塗りは項目ごとに使い回す(枠線の作り直しでは触らない)。
// 群の名前と線の色は HideVolumeLayerOptions で替えられ、ほかの機能(客)の立体をもう 1 つの層で描ける(詳細設計 §62.28.5)。
import { BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, GreaterDepth, Group, LessEqualDepth, Mesh, MeshBasicMaterial, Plane, RepeatWrapping, SRGBColorSpace, Vector3, type DepthModes, type Scene } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { HideFillMode } from '../../shared/bridge-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { HideFillFaceProbe } from '../../shared/test-probe.ts';
import { HIDE_FILL_OPACITY, HIDE_FILL_TEXTURE_PX, HIDE_FILL_TILE_M, drawHideStripes, hideFillClipped, hideFillFaces, type HideFillArrays } from './hide-volume-fill.ts';
import { HIDE_OUTLINE_COLOR, HIDE_OUTLINE_DASH_M, HIDE_PREVIEW_PX, hideOrigin, hideOutlineItems, hideOutlinePoints, hideOutlineSegments, hideOutlineStyle, type HideClipPlane, type HideOutlineItem, type HideOutlineStyle, type HideVolumeLayerState } from './hide-volume.ts';
import { FRAME_RENDER_ORDER } from './model3d/model3d-layer.ts';

export const HIDE_OUTLINE_GROUP_NAME = 'sv-hide-volume-outline';
/** 塗りの子の群の名前(詳細設計 §62.24.5)。 */
export const HIDE_FILL_GROUP_NAME = 'sv-hide-volume-fill';
/** 塗りの描く順: 透過のモデル・メッシュの後、枠線とバウンディングボックス・選択の枠の前(詳細設計 §62.24.4)。 */
export const HIDE_FILL_RENDER_ORDER = FRAME_RENDER_ORDER - 1;
/** 高さのドラッグ中の水色の上面の不透明度(mmview2 createTopFace。詳細設計 §62.24.6)。 */
export const HIDE_TOP_FACE_OPACITY = 0.3;
/**
 * 縞の面と水色の上面の深度のずらし(`polygonOffset` の factor・units。詳細設計 §62.24.12。mmview2 PC_HIDE_FILL_POLYGON_OFFSET_*)。
 * 負で手前へずらし、拾った床の点・パノラマの深度と同じ高さの面でも遠く・浅い角度まで描く。
 */
export const HIDE_FILL_POLYGON_OFFSET_FACTOR = -3;
export const HIDE_FILL_POLYGON_OFFSET_UNITS = -3;
/**
 * 枠線の実線・点線の深度の手前寄せ(視点からの距離に対する割合。詳細設計 §62.24.12。mmview2 PC_HIDE_LINE_DEPTH_PULL)。
 * 深度の比較に使う点だけを視点へ向けてこの割合だけ寄せる(10 m 先で 10 cm)。実線と点線で同じ値にして比較の排他を保つ。
 */
export const HIDE_OUTLINE_DEPTH_PULL = 0.01;

/** 縞の面と水色の上面の材質に足す深度のずらし(深度の判定は切らない)。 */
const FILL_DEPTH_OFFSET = { polygonOffset: true, polygonOffsetFactor: HIDE_FILL_POLYGON_OFFSET_FACTOR, polygonOffsetUnits: HIDE_FILL_POLYGON_OFFSET_UNITS } as const;

/** 手前寄せを差し込む先(three の LineMaterial の頂点シェーダで、線の幅を足した gl_Position の後の行)と uniform の宣言の後。 */
export const HIDE_LINE_PULL_ANCHOR = 'vec4 mvPosition = ( position.y < 0.5 ) ? start : end; // this is an approximation';
const HIDE_LINE_PULL_UNIFORM_ANCHOR = 'uniform vec2 resolution;';

/**
 * 枠線の深度の手前寄せ(詳細設計 §62.24.12。mmview2 applyLineDepthPull の写し): 頂点の視点の空間の位置を視点へ向けて
 * HIDE_OUTLINE_DEPTH_PULL の割合だけ寄せた点の深度で gl_Position.z を置き換える。xy と w は変えないので画面上の位置・太さ・破線は変わらない。
 * vertexShader を直に書き換えるので、three のプログラムのキャッシュ(ShaderMaterial は原文で引く)は寄せた版と寄せない版を取り違えない。
 */
export function applyHideLineDepthPull(material: LineMaterial): void {
  material.uniforms['svHideDepthPull'] = { value: HIDE_OUTLINE_DEPTH_PULL };
  material.vertexShader = material.vertexShader
    .replace(HIDE_LINE_PULL_UNIFORM_ANCHOR, `${HIDE_LINE_PULL_UNIFORM_ANCHOR}\nuniform float svHideDepthPull;`)
    .replace(
      HIDE_LINE_PULL_ANCHOR,
      `${HIDE_LINE_PULL_ANCHOR}
{
  vec4 svHidePulled = projectionMatrix * vec4( mvPosition.xyz * ( 1.0 - svHideDepthPull ), 1.0 );
  gl_Position.z = svHidePulled.z / svHidePulled.w * gl_Position.w;
}`,
    );
}

/** 層の名前と色(詳細設計 §62.28.5)。渡さない項目は今の値(HIDE_OUTLINE_GROUP_NAME・HIDE_FILL_GROUP_NAME、色は線が水色とマゼンタ・縞が黄)。 */
export interface HideVolumeLayerOptions {
  readonly groupName?: string;
  readonly fillGroupName?: string;
  /** 立体の線・プレビューの線・塗りの縞の明るい帯・高さのドラッグ中の上面の色(ホバーの線はマゼンタのまま)。 */
  readonly color?: number;
}

/** 試験の口の項目 1 つ(詳細設計 §62.14.8)。 */
export interface HideOutlineProbeItem {
  readonly id: string | null;
  readonly segments: number;
  /** 底面の多角形の頂点、続いて上面の多角形の頂点の、向きを掛けたサイト座標(上面を描かないときは底面だけ)。 */
  readonly points: readonly (readonly [number, number, number])[];
  readonly origin: Vec3;
  readonly orientationDeg: Vec3;
  readonly color: number;
  readonly widthPx: number;
}

/** 試験の口のプレビュー(詳細設計 §62.14.8)。 */
export interface HidePreviewProbe {
  readonly id: string | null;
  readonly segments: number;
  readonly points: readonly (readonly [number, number, number])[];
  readonly origin: Vec3;
  readonly orientationDeg: Vec3;
  readonly color: number;
  readonly widthPx: { readonly bottom: number; readonly rest: number };
}

interface ViewState {
  readonly planes: readonly HideClipPlane[];
  readonly width: number;
  readonly height: number;
}

const noRaycast = (): void => {};

/** 項目 1 つの塗りのメッシュ(null の面は作らない)。 */
interface FillEntry {
  readonly key: string;
  readonly item: HideOutlineItem;
  readonly bottom: Mesh | null;
  readonly top: Mesh | null;
  readonly sides: Mesh | null;
  readonly sideCount: number;
}

/** 線分の数と、写したサイト座標の点と、姿勢(試験の口)。 */
function probeShape(item: HideOutlineItem): { segments: number; points: Vec3[]; origin: Vec3; orientationDeg: Vec3 } {
  return { ...hideOutlinePoints(item), origin: item.origin, orientationDeg: item.orientationDeg };
}

export class HideVolumeLayer {
  readonly group = new Group();
  /** 全材質が共有する切り取りの平面(中身だけを書き換える)。 */
  readonly #planes: Plane[] = [];
  readonly #materials: LineMaterial[] = [];
  readonly #geometries: LineSegmentsGeometry[] = [];
  #items: HideOutlineItem[] = [];
  #origin: Vec3 = [0, 0, 0];
  #key = '';
  #view: ViewState = { planes: [], width: 1, height: 1 };
  /** プライマリの切り取り(setView の値。試験の口の塗りで描かない立体を除く)。 */
  #primaryPlanes: readonly HideClipPlane[] = [];
  readonly #stack: ViewState[] = [];
  /** 塗りの子の群と、項目ごとの塗り(描く順)・共有の材質とテクスチャ(最初に塗りを作る時に作る)。 */
  readonly #fillGroup = new Group();
  #fills: FillEntry[] = [];
  #fillMode: HideFillMode = 'bottom';
  #fillMaterial: MeshBasicMaterial | null = null;
  #fillTexture: CanvasTexture | null = null;
  #topFill = false;
  /** 高さのドラッグ中の水色の上面(プレビューの底面の三角形を上面の高さに置いたもの。プレビューが無ければ null)と、その鍵・材質。 */
  #plainTop: Mesh | null = null;
  #plainTopKey = '';
  #plainTopMaterial: MeshBasicMaterial | null = null;
  /** options の色(無ければ null で今の色)。 */
  readonly #color: number | null;

  constructor(scene?: Scene, options: HideVolumeLayerOptions = {}) {
    this.#color = options.color ?? null;
    this.group.name = options.groupName ?? HIDE_OUTLINE_GROUP_NAME;
    this.group.visible = false;
    this.#fillGroup.name = options.fillGroupName ?? HIDE_FILL_GROUP_NAME;
    this.group.add(this.#fillGroup);
    scene?.add(this.group);
  }

  /** 描き直す(null は空と同じ)。描く項目と原点と塗る範囲が前と同じなら何もしない。 */
  update(state: HideVolumeLayerState | null): void {
    const items = state === null ? [] : hideOutlineItems(state);
    const origin = hideOrigin(items);
    const mode: HideFillMode = state?.fill ?? 'bottom';
    const key = JSON.stringify([items, origin, mode]);
    if (key === this.#key) return;
    this.#key = key;
    this.#clear();
    this.#items = items;
    this.#origin = origin;
    this.#fillMode = mode;
    this.group.visible = items.length > 0;
    this.group.position.set(origin[0], origin[1], origin[2]);
    this.group.updateMatrixWorld();
    this.#updateFills(items, mode, origin);
    for (const item of items) {
      const style = this.#style(item);
      // プレビューは底面(太い)と上面・縦の辺(細い)の 2 つの geometry、ほかは 1 つを手前と奥の 2 段で共有する。
      const parts: readonly (readonly ['all' | 'bottom' | 'rest', number])[] = item.preview
        ? [
            ['bottom', HIDE_PREVIEW_PX.bottom],
            ['rest', HIDE_PREVIEW_PX.rest],
          ]
        : [['all', style.widthPx]];
      for (const [part, widthPx] of parts) {
        const positions = hideOutlineSegments(item, origin, part);
        if (positions.length === 0) continue;
        const geometry = new LineSegmentsGeometry();
        geometry.setPositions(positions);
        this.#geometries.push(geometry);
        // 見える部分は実線、点群・3D モデル・パノラマに隠れた部分は点線(比較が排他なので 1 画素に出るのはどちらか一方)。
        this.#addLine(geometry, this.#material(style.color, widthPx, false, LessEqualDepth));
        this.#addLine(geometry, this.#material(style.color, widthPx, true, GreaterDepth));
      }
    }
  }

  /** プライマリの切り取りと線の解像度(CSS px)。値が前と同じなら材質に触らない。 */
  setView(planes: readonly HideClipPlane[], width: number, height: number): void {
    this.#primaryPlanes = planes;
    this.#apply({ planes, width, height });
  }

  /** 高さのドラッグ中か(詳細設計 §62.24.6)。真の間は水色の上面を出し、プレビューの縞の上面を隠す。geometry は作り直さない。 */
  setTopFill(on: boolean): void {
    this.#topFill = on;
    if (this.#plainTop !== null) this.#plainTop.visible = on;
    for (const f of this.#fills) if (f.item.preview && f.top !== null) f.top.visible = !on;
  }

  /** 水色の上面のメッシュ(試験で材質と見え方を確かめる。プレビューが無ければ null)。 */
  plainTop(): Mesh | null {
    return this.#plainTop;
  }

  /** 試験の口の fill(詳細設計 §62.24.9)。プライマリの切り取りのどれか 1 枚の外に収まる項目は除く。 */
  probeFill(): { mode: HideFillMode; faces: HideFillFaceProbe[] } {
    const faces: HideFillFaceProbe[] = [];
    for (const f of this.#fills) {
      if (hideFillClipped(f.item, this.#primaryPlanes)) continue;
      const top: HideFillFaceProbe['top'] = f.item.preview && this.#topFill ? 'plain' : f.top !== null ? 'stripe' : 'none';
      faces.push({ id: f.item.id, preview: f.item.preview, bottom: f.bottom === null ? 0 : 1, top, sides: f.sideCount });
    }
    return { mode: this.#fillMode, faces };
  }

  /** 塗りの共有の材質(試験で描き方を確かめる。まだ塗りを作っていなければ null)。 */
  fillMaterial(): MeshBasicMaterial | null {
    return this.#fillMaterial;
  }

  /** 塗りの子の群(試験で子を数える)。 */
  get fillGroup(): Group {
    return this.#fillGroup;
  }

  /** 副ペインを描く間だけ切り取りと解像度を差し替える。 */
  pushView(planes: readonly HideClipPlane[], width: number, height: number): void {
    this.#stack.push(this.#view);
    this.#apply({ planes, width, height });
  }

  popView(): void {
    const prev = this.#stack.pop();
    if (prev !== undefined) this.#apply(prev);
  }

  /** 試験の口の outlines(プレビューでない項目。描く順)。 */
  probe(): HideOutlineProbeItem[] {
    return this.#items
      .filter((item) => !item.preview)
      .map((item) => {
        const style = this.#style(item);
        return { id: item.id, ...probeShape(item), color: style.color, widthPx: style.widthPx };
      });
  }

  /** 試験の口の preview(プレビューが無ければ null)。 */
  probePreview(): HidePreviewProbe | null {
    const item = this.#items.find((x) => x.preview);
    if (item === undefined) return null;
    return { id: item.id, ...probeShape(item), color: this.#style(item).color, widthPx: { ...HIDE_PREVIEW_PX } };
  }

  /**
   * 線の見た目(hideOutlineStyle の太さに、options の色があればその色)。ホバーの線(プレビューでない)は options の色があっても
   * hideOutlineStyle のマゼンタのまま(輪郭を出している区画でも行に載せたことが分かるように。詳細設計 §62.28.5)。
   */
  #style(item: HideOutlineItem): HideOutlineStyle {
    const style = hideOutlineStyle(item);
    return this.#color === null || (item.hover && !item.preview) ? style : { ...style, color: this.#color };
  }

  /** 群の下の材質(試験で描き方を確かめる)。 */
  materials(): readonly LineMaterial[] {
    return this.#materials;
  }

  /** 群の原点(サイト座標)。 */
  get origin(): Vec3 {
    return this.#origin;
  }

  dispose(): void {
    this.#clear();
    this.#items = [];
    this.#key = '';
    for (const f of this.#fills) this.#dropFill(f);
    this.#fills = [];
    this.#dropPlainTop();
    this.#plainTopMaterial?.dispose();
    this.#plainTopMaterial = null;
    this.#fillMaterial?.dispose();
    this.#fillTexture?.dispose();
    this.#fillMaterial = null;
    this.#fillTexture = null;
    this.group.removeFromParent();
  }

  /** 項目ごとの塗りを作り直す。鍵が前と同じ項目はメッシュを使い回し、無くなった項目の geometry を解放する(材質とテクスチャは残す)。 */
  #updateFills(items: readonly HideOutlineItem[], mode: HideFillMode, origin: Vec3): void {
    const old = new Map<string, FillEntry[]>();
    for (const f of this.#fills) {
      const list = old.get(f.key);
      if (list === undefined) old.set(f.key, [f]);
      else list.push(f);
    }
    const next: FillEntry[] = [];
    for (const item of items) {
      const key = JSON.stringify([item.origin, item.orientationDeg, item.vertices, item.bottom, item.top, mode, origin, item.preview]);
      const reused = old.get(key)?.shift();
      next.push(reused === undefined ? this.#makeFill(key, item, mode, origin) : { ...reused, item });
    }
    for (const list of old.values()) for (const f of list) this.#dropFill(f);
    this.#fills = next;
    // 描く順を項目の順にそろえる(群の子の並び)。
    for (const o of [...this.#fillGroup.children]) o.removeFromParent();
    for (const f of next) for (const m of [f.bottom, f.top, f.sides]) if (m !== null) this.#fillGroup.add(m);
    this.#updatePlainTop(items.find((x) => x.preview) ?? null, origin);
    this.setTopFill(this.#topFill);
  }

  /** 水色の上面: プレビューの鍵が変わったときだけ作り直す(詳細設計 §62.24.6)。 */
  #updatePlainTop(item: HideOutlineItem | null, origin: Vec3): void {
    const key = item === null ? '' : JSON.stringify([item.origin, item.orientationDeg, item.vertices, item.bottom, item.top, origin]);
    if (key === this.#plainTopKey) {
      if (this.#plainTop !== null) this.#fillGroup.add(this.#plainTop);
      return;
    }
    this.#plainTopKey = key;
    this.#dropPlainTop();
    if (item === null) return;
    // 底面の三角形を局所の上面の高さに置いて写したもの(hideFillFaces の上面と同じ位置。§62.24.6)。
    const top = hideFillFaces({ ...item, bottom: item.top }, 'bottom', origin).bottom;
    if (top === null) return;
    const positions = Float32Array.from(top.positions);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    const mesh = new Mesh(geometry, this.#sharedPlainTopMaterial());
    mesh.renderOrder = HIDE_FILL_RENDER_ORDER;
    mesh.frustumCulled = false;
    mesh.raycast = noRaycast;
    mesh.visible = this.#topFill;
    this.#plainTop = mesh;
    this.#fillGroup.add(mesh);
  }

  #dropPlainTop(): void {
    if (this.#plainTop === null) return;
    this.#plainTop.removeFromParent();
    this.#plainTop.geometry.dispose();
    this.#plainTop = null;
  }

  /** 水色の上面の材質(mmview2 createTopFace と同じ。深度を比べて点群・3D モデル・パノラマに隠れる。縞なし。深度のずらしは縞と同じ)。 */
  #sharedPlainTopMaterial(): MeshBasicMaterial {
    if (this.#plainTopMaterial !== null) return this.#plainTopMaterial;
    const m = new MeshBasicMaterial({ color: this.#color ?? HIDE_OUTLINE_COLOR, opacity: HIDE_TOP_FACE_OPACITY, transparent: true, side: DoubleSide, depthTest: true, depthWrite: false, ...FILL_DEPTH_OFFSET });
    m.depthFunc = LessEqualDepth;
    m.clippingPlanes = this.#planes;
    this.#plainTopMaterial = m;
    return m;
  }

  #makeFill(key: string, item: HideOutlineItem, mode: HideFillMode, origin: Vec3): FillEntry {
    const faces = hideFillFaces(item, mode, origin);
    return { key, item, bottom: this.#fillMesh(faces.bottom), top: this.#fillMesh(faces.top), sides: this.#fillMesh(faces.sides), sideCount: faces.sideCount };
  }

  #fillMesh(arrays: HideFillArrays | null): Mesh | null {
    if (arrays === null) return null;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(arrays.positions, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(arrays.uvs, 2));
    const mesh = new Mesh(geometry, this.#sharedFillMaterial());
    mesh.renderOrder = HIDE_FILL_RENDER_ORDER;
    mesh.frustumCulled = false;
    mesh.raycast = noRaycast;
    return mesh;
  }

  #dropFill(f: FillEntry): void {
    for (const m of [f.bottom, f.top, f.sides]) {
      if (m === null) continue;
      m.removeFromParent();
      m.geometry.dispose();
    }
  }

  /** 全ての面で共有する材質(詳細設計 §62.24.4)。深度を比べて(§62.24.12 のずらしで手前へ寄せて)書かず、切り取りの平面は枠線の材質と同じ配列。 */
  #sharedFillMaterial(): MeshBasicMaterial {
    if (this.#fillMaterial !== null) return this.#fillMaterial;
    const m = new MeshBasicMaterial({ color: 0xffffff, map: this.#stripeTexture(), opacity: HIDE_FILL_OPACITY, transparent: true, side: DoubleSide, depthTest: true, depthWrite: false, ...FILL_DEPTH_OFFSET });
    m.depthFunc = LessEqualDepth;
    m.clippingPlanes = this.#planes;
    this.#fillMaterial = m;
    return m;
  }

  /** 縞のテクスチャ(詳細設計 §62.24.2)。2D の文脈が取れない環境では何も描かない canvas のテクスチャになる。 */
  #stripeTexture(): CanvasTexture {
    const canvas = typeof document === 'undefined' ? undefined : document.createElement('canvas');
    if (canvas !== undefined) {
      canvas.width = canvas.height = HIDE_FILL_TEXTURE_PX;
      const ctx = canvas.getContext('2d');
      if (ctx !== null) drawHideStripes(ctx, HIDE_FILL_TEXTURE_PX, this.#color ?? undefined);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    texture.repeat.set(1 / HIDE_FILL_TILE_M, 1 / HIDE_FILL_TILE_M);
    this.#fillTexture = texture;
    return texture;
  }

  #apply(next: ViewState): void {
    const cur = this.#view;
    this.#view = next;
    const samePlanes = cur.planes.length === next.planes.length && cur.planes.every((p, i) => p.every((v, j) => v === next.planes[i]![j]));
    if (!samePlanes) this.#writePlanes(next.planes);
    if (cur.width !== next.width || cur.height !== next.height) for (const m of this.#materials) m.resolution.set(next.width, next.height);
  }

  #writePlanes(planes: readonly HideClipPlane[]): void {
    this.#planes.length = planes.length;
    planes.forEach(([x, y, z, c], i) => {
      const p = (this.#planes[i] ??= new Plane());
      p.normal.copy(new Vector3(x, y, z));
      p.constant = c;
    });
  }

  #material(color: number, widthPx: number, dashed: boolean, depthFunc: DepthModes): LineMaterial {
    const m = new LineMaterial({ color: new Color(color).getHex(), linewidth: widthPx, transparent: true, opacity: 1, depthTest: true, depthWrite: false, dashed, dashSize: HIDE_OUTLINE_DASH_M.dash, gapSize: HIDE_OUTLINE_DASH_M.gap });
    m.depthFunc = depthFunc;
    applyHideLineDepthPull(m);
    m.resolution.set(this.#view.width, this.#view.height);
    m.clippingPlanes = this.#planes;
    this.#materials.push(m);
    return m;
  }

  #addLine(geometry: LineSegmentsGeometry, material: LineMaterial): void {
    const line = new LineSegments2(geometry, material);
    if (material.dashed) line.computeLineDistances();
    line.renderOrder = FRAME_RENDER_ORDER;
    line.frustumCulled = false;
    line.raycast = noRaycast;
    this.group.add(line);
  }

  #clear(): void {
    // 塗りの子の群は残す(塗りは項目ごとに使い回す。詳細設計 §62.24.5)。
    for (const o of [...this.group.children]) if (o !== this.#fillGroup) o.removeFromParent();
    for (const g of this.#geometries) g.dispose();
    for (const m of this.#materials) m.dispose();
    this.#geometries.length = 0;
    this.#materials.length = 0;
  }
}
