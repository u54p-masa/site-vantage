// スペースクリアの立体の枠線を 3D 表示に描く層(詳細設計 §62.14、機能設計 §62.14)。移植元は mmview2 の pc-hide-volume-scene.ts(PcHideOutlineScene)。
// three に触るのはこのファイルだけ。状態は HideVolumeLayerState で受け、HideVolumeService も CloudView も知らない。
// 線は LineSegments2(画面 px の太さ)で、手前の段(LessEqualDepth・不透明度 1)と奥の段(GreaterDepth・不透明度 0.35)の 2 回で描き分ける。
// 群を描く項目の原点に置き、線分は原点からの相対の単精度で作る(CropLayer と同じ桁落ちの避け方)。
import { Color, GreaterDepth, Group, LessEqualDepth, Plane, Vector3, type DepthModes, type Scene } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { Vec3 } from '../../shared/node-box.ts';
import { HIDE_MAX_VERTICES, HIDE_OUTLINE_DASH_M, HIDE_PREVIEW_PX, HIDE_OUTLINE_HALO_COLOR, HIDE_OUTLINE_OCCLUDED_OPACITY, HIDE_OUTLINE_PX, hideOrigin, hideOutlineHasTop, hideOutlineItems, hideOutlineSegments, hideOutlineStyle, type HideClipPlane, type HideOutlineItem, type HideVolumeLayerState } from './hide-volume.ts';
import { FRAME_RENDER_ORDER } from './model3d/model3d-layer.ts';

export const HIDE_OUTLINE_GROUP_NAME = 'sv-hide-volume-outline';

/** 試験の口の項目 1 つ(詳細設計 §62.14.8)。 */
export interface HideOutlineProbeItem {
  readonly id: string | null;
  readonly segments: number;
  /** 底面の多角形の頂点、続いて上面の多角形の頂点のサイト座標(上面を描かないときは底面だけ)。 */
  readonly points: readonly (readonly [number, number, number])[];
  readonly color: number;
  readonly widthPx: number;
  readonly dashed: boolean;
  readonly halo: boolean;
}

/** 試験の口のプレビュー(詳細設計 §62.14.8)。 */
export interface HidePreviewProbe {
  readonly id: string | null;
  readonly segments: number;
  readonly points: readonly (readonly [number, number, number])[];
  readonly color: number;
  readonly widthPx: { readonly bottom: number; readonly rest: number };
}

interface ViewState {
  readonly planes: readonly HideClipPlane[];
  readonly width: number;
  readonly height: number;
}

const noRaycast = (): void => {};

/** 線分の数と、底面の多角形の頂点・続いて上面の多角形の頂点のサイト座標(上面を描かないときは底面だけ)。 */
function probeShape(item: HideOutlineItem): { segments: number; points: [number, number, number][] } {
  const verts = item.vertices.slice(0, HIDE_MAX_VERTICES);
  const top = hideOutlineHasTop(item);
  const points: [number, number, number][] = verts.map(([x, y]) => [x, y, item.bottom]);
  if (top) for (const [x, y] of verts) points.push([x, y, item.top]);
  return { segments: verts.length * (top ? 3 : 1), points };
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
  readonly #stack: ViewState[] = [];

  constructor(scene?: Scene) {
    this.group.name = HIDE_OUTLINE_GROUP_NAME;
    this.group.visible = false;
    scene?.add(this.group);
  }

  /** 描き直す(null は空と同じ)。描く項目と原点が前と同じなら何もしない。 */
  update(state: HideVolumeLayerState | null): void {
    const items = state === null ? [] : hideOutlineItems(state);
    const origin = hideOrigin(items);
    const key = JSON.stringify([items, origin]);
    if (key === this.#key) return;
    this.#key = key;
    this.#clear();
    this.#items = items;
    this.#origin = origin;
    this.group.visible = items.length > 0;
    this.group.position.set(origin[0], origin[1], origin[2]);
    this.group.updateMatrixWorld();
    for (const item of items) {
      const style = hideOutlineStyle(item);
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
        for (const [depthFunc, opacity] of [
          [LessEqualDepth, 1],
          [GreaterDepth, HIDE_OUTLINE_OCCLUDED_OPACITY],
        ] as const) {
          if (style.halo) this.#addLine(geometry, this.#material(HIDE_OUTLINE_HALO_COLOR, HIDE_OUTLINE_PX.halo, false, depthFunc, opacity));
          this.#addLine(geometry, this.#material(style.color, widthPx, style.dashed, depthFunc, opacity));
        }
      }
    }
  }

  /** プライマリの切り取りと線の解像度(CSS px)。値が前と同じなら材質に触らない。 */
  setView(planes: readonly HideClipPlane[], width: number, height: number): void {
    this.#apply({ planes, width, height });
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
        const style = hideOutlineStyle(item);
        return { id: item.id, ...probeShape(item), color: style.color, widthPx: style.widthPx, dashed: style.dashed, halo: style.halo };
      });
  }

  /** 試験の口の preview(プレビューが無ければ null)。 */
  probePreview(): HidePreviewProbe | null {
    const item = this.#items.find((x) => x.preview);
    if (item === undefined) return null;
    return { id: item.id, ...probeShape(item), color: hideOutlineStyle(item).color, widthPx: { ...HIDE_PREVIEW_PX } };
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
    this.group.removeFromParent();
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

  #material(color: number, widthPx: number, dashed: boolean, depthFunc: DepthModes, opacity: number): LineMaterial {
    const m = new LineMaterial({ color: new Color(color).getHex(), linewidth: widthPx, transparent: true, opacity, depthTest: true, depthWrite: false, dashed, dashSize: HIDE_OUTLINE_DASH_M.dash, gapSize: HIDE_OUTLINE_DASH_M.gap });
    m.depthFunc = depthFunc;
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
    for (const o of [...this.group.children]) o.removeFromParent();
    for (const g of this.#geometries) g.dispose();
    for (const m of this.#materials) m.dispose();
    this.#geometries.length = 0;
    this.#materials.length = 0;
  }
}
