// 2D フロアマップのスペースクリアの断面(詳細設計 §62.9、機能設計 §62.7)。立体の水平の断面を画面へ写す・押した位置の立体・平行移動の純関数と、描く関数。
import type { HideVolume } from '../../shared/hide-volume.ts';
import { pointInPolygon } from '../volume/polygon.ts';

export const MAP_HIDE_COLOR = 'rgb(229, 83, 75)';
export const MAP_HIDE_FILL_OPACITY = 0.15;
export const MAP_HIDE_LINE_PX = 2;
export const MAP_HIDE_OFF_LINE_PX = 1.5;
export const MAP_HIDE_SELECTED_LINE_PX = 3;
export const MAP_HIDE_DASH: readonly number[] = [6, 4];

/** 画面へ写した立体 1 つ。 */
export interface MapHideShape {
  readonly id: string;
  readonly points: readonly (readonly [number, number])[];
  readonly enabled: boolean;
}

/** 立体ごとの画面の多角形(skipId の立体は除く)。 */
export function layoutMapHide(volumes: readonly HideVolume[], toScreen: (x: number, y: number) => readonly [number, number], skipId: string | null): MapHideShape[] {
  return volumes.filter((v) => v.id !== skipId).map((v) => ({ id: v.id, points: v.vertices.map(([x, y]) => toScreen(x, y)), enabled: v.enabled }));
}

/** 内側に (x, y) がある立体のうち後ろのものの ID(無ければ null)。 */
export function pickMapHide(layout: readonly MapHideShape[], x: number, y: number): string | null {
  for (let i = layout.length - 1; i >= 0; i--) {
    if (pointInPolygon(x, y, layout[i]!.points)) return layout[i]!.id;
  }
  return null;
}

/** 頂点を (dx, dy) 動かした立体(他の項目は同じ)。 */
export function translateVolume(v: HideVolume, dx: number, dy: number): HideVolume {
  return { ...v, vertices: v.vertices.map(([x, y]) => [x + dx, y + dy] as const) };
}

/** 描く: 入っている立体は実線と薄い塗り、切っている立体は点線、選んだ立体は太い線と白の縁。 */
export function drawMapHide(ctx: CanvasRenderingContext2D, layout: readonly MapHideShape[], selectedId: string | null): void {
  for (const s of layout) {
    if (s.points.length < 3) continue;
    ctx.beginPath();
    s.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    if (s.enabled) {
      ctx.globalAlpha = MAP_HIDE_FILL_OPACITY;
      ctx.fillStyle = MAP_HIDE_COLOR;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const selected = s.id === selectedId;
    if (selected) {
      ctx.setLineDash([]);
      ctx.lineWidth = MAP_HIDE_SELECTED_LINE_PX + 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
    ctx.setLineDash(s.enabled ? [] : [...MAP_HIDE_DASH]);
    ctx.lineWidth = selected ? MAP_HIDE_SELECTED_LINE_PX : s.enabled ? MAP_HIDE_LINE_PX : MAP_HIDE_OFF_LINE_PX;
    ctx.strokeStyle = MAP_HIDE_COLOR;
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

/** 地図の入力が使う口(HideVolumeService の部分)。 */
export interface MapHidePort {
  volumes(): readonly HideVolume[];
  selectedId(): string | null;
  editing(): boolean;
  selectVolume(id: string | null): void;
  mapMove(base: HideVolume, dx: number, dy: number, done: boolean): void;
  mapCancel(base: HideVolume): void;
}

interface HideDrag {
  readonly base: HideVolume;
  readonly from: readonly [number, number];
  readonly px: readonly [number, number];
  moved: boolean;
  last: readonly [number, number];
}

/**
 * 2D フロアマップの立体の選択と移動(詳細設計 §62.9)。floor-map.ts は描いた置き方を渡し、押す・動かす・離す・取り消す・クリックを呼ぶだけにする。
 * 選んだ立体の内側の押下はドラッグとして受け、clickPx を超えて動いた時点から立体を動かす。動かずに離したら今までどおりのクリックへ回す。
 */
export class MapHideInput {
  readonly #port: MapHidePort;
  readonly #clickPx: number;
  #layout: readonly MapHideShape[] = [];
  #drag: HideDrag | null = null;

  constructor(port: MapHidePort, clickPx: number) {
    this.#port = port;
    this.#clickPx = clickPx;
  }

  /** 最後に描いた置き方(当たりに使う)。 */
  setLayout(layout: readonly MapHideShape[]): void {
    this.#layout = layout;
  }

  get dragging(): boolean {
    return this.#drag !== null;
  }

  /** 押した: 選んだ立体の内側ならドラッグを始めて真。from は押した位置のサイト座標。 */
  down(x: number, y: number, from: readonly [number, number] | null): boolean {
    const id = this.#port.selectedId();
    if (id === null || from === null || this.#port.editing()) return false;
    const shape = this.#layout.find((s) => s.id === id);
    const base = this.#port.volumes().find((v) => v.id === id);
    if (shape === undefined || base === undefined || !pointInPolygon(x, y, shape.points)) return false;
    this.#drag = { base, from, px: [x, y], moved: false, last: [0, 0] };
    return true;
  }

  /** 動かした(ドラッグの間だけ受ける)。to は今の位置のサイト座標。 */
  move(x: number, y: number, to: readonly [number, number] | null): void {
    const d = this.#drag;
    if (d === null || to === null) return;
    if (!d.moved && !(Math.hypot(x - d.px[0], y - d.px[1]) > this.#clickPx)) return;
    d.moved = true;
    d.last = [to[0] - d.from[0], to[1] - d.from[1]];
    this.#port.mapMove(d.base, d.last[0], d.last[1], false);
  }

  /** 離した: 動かしていれば保存して 'moved'、動かしていなければ 'click'(今までどおりのクリックへ回す)、ドラッグでなければ 'none'。 */
  up(): 'moved' | 'click' | 'none' {
    const d = this.#drag;
    this.#drag = null;
    if (d === null) return 'none';
    if (!d.moved) return 'click';
    this.#port.mapMove(d.base, d.last[0], d.last[1], true);
    return 'moved';
  }

  /** 取り消す(Escape・pointercancel): 押した時の立体へ戻す。ドラッグでなければ偽。 */
  cancel(): boolean {
    const d = this.#drag;
    this.#drag = null;
    if (d === null) return false;
    if (d.moved) this.#port.mapCancel(d.base);
    return true;
  }

  /** クリック: 選んでいない立体の内側なら選んで真(印の操作に回さない)。選んだ立体の内側は偽、外は選択を外して偽。 */
  click(x: number, y: number): boolean {
    if (this.#port.editing()) return false;
    const id = pickMapHide(this.#layout, x, y);
    if (id !== null && id === this.#port.selectedId()) return false;
    this.#port.selectVolume(id);
    return id !== null;
  }
}
