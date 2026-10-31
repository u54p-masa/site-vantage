// 表示と地点(詳細設計 §4.22・§5.12)。表示・今の地点・最後のパノラマの地点・移動中・今の段・向きと画角。
// 地点の移動の入口(床のマーカー・点群のマーカー・一覧・2D 地図・パノラマ表示でのフロアセレクタ)はここを呼び、ビューの制御へ渡す。
import { signal } from '@angular/core';
import type { ProtocolError } from '../../shared/summary.ts';

export type ViewMode = 'pano' | 'cloud';

export interface ViewControl {
  moveTo(key: string): void;
  setMode(mode: ViewMode): void;
}

export interface LevelInfo {
  /** 0 始まりの段。 */
  readonly level: number;
  readonly count: number;
  /** タイルの一辺(px)。 */
  readonly size: number;
}

export class NavigationService {
  readonly mode = signal<ViewMode>('pano');
  readonly current = signal<string | null>(null);
  readonly lastPano = signal<string | null>(null);
  readonly moving = signal(false);
  readonly level = signal<LevelInfo | null>(null);
  readonly panoError = signal<ProtocolError | null>(null);
  /** 水平の向き(度。+x から反時計回り)・縦の画角・縦横比。 */
  readonly yaw = signal(0);
  readonly fovY = signal(75);
  readonly aspect = signal(1);
  /** カメラの位置(サイト座標。点群表示の扇と、扇を出すかの階の判定に z も使う。§4.24)。 */
  readonly cameraPosition = signal<readonly [number, number, number] | null>(null);
  /** マーカーの吹き出し。 */
  readonly hover = signal<{ readonly key: string; readonly x: number; readonly y: number } | null>(null);
  #control: ViewControl | null = null;

  attach(control: ViewControl | null): void {
    this.#control = control;
  }

  moveTo(key: string): void {
    this.#control?.moveTo(key);
  }

  setMode(mode: ViewMode): void {
    this.#control?.setMode(mode);
  }

  reset(): void {
    this.mode.set('pano');
    this.current.set(null);
    this.lastPano.set(null);
    this.moving.set(false);
    this.level.set(null);
    this.panoError.set(null);
    this.hover.set(null);
    this.cameraPosition.set(null);
  }
}
