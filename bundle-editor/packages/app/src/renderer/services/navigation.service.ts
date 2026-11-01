// 表示と地点(詳細設計 §4.22・§5.12)。表示・今の地点・最後のパノラマの地点・移動中・今の段・向きと画角。
// 地点の移動の入口(床のマーカー・点群のマーカー・一覧・2D 地図・パノラマ表示でのフロアセレクタ)はここを呼び、ビューの制御へ渡す。
import { signal } from '@angular/core';
import type { ProtocolError } from '../../shared/summary.ts';

export type ViewMode = 'pano' | 'cloud';

/** パノラマ表示の中の見せ方(通常 / 正距円筒。詳細設計 §2.18)。 */
export type PanoView = 'normal' | 'equirect';

export interface ViewControl {
  moveTo(key: string): void;
  setMode(mode: ViewMode): void;
  setPanoView(view: PanoView): void;
}

/** 正距円筒の表示の平面の読み値(Viewport はこれを描くだけ。詳細設計 §2.18)。 */
export interface PlaneReadout {
  readonly zoom: number;
  /** カーソルの [緯度, 経度](経度は [−180, 180) に畳む。窓の外・ビューの外は null)。 */
  readonly cursor: readonly [number, number] | null;
  /** 目盛(値と画面の位置 px)と、目盛を並べる縁(平面の上端の y・窓の左端の x)。 */
  readonly ticks: {
    readonly lon: readonly { readonly value: number; readonly x: number }[];
    readonly lat: readonly { readonly value: number; readonly y: number }[];
    readonly top: number;
    readonly left: number;
  };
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
  /** パノラマ表示の上下の向き(度。全周の枠の見えている範囲に使う)。 */
  readonly pitch = signal(0);
  readonly fovY = signal(75);
  readonly aspect = signal(1);
  /** カメラの位置(サイト座標。点群表示の扇と、扇を出すかの階の判定に z も使う。§4.24)。 */
  readonly cameraPosition = signal<readonly [number, number, number] | null>(null);
  /** マーカーの吹き出し。 */
  readonly hover = signal<{ readonly key: string; readonly x: number; readonly y: number } | null>(null);
  /** パノラマ表示の中の見せ方(bundle を開いている間だけ持ち、点群表示の間も保つ。プロジェクトファイル・localStorage には書かない)。 */
  readonly panoView = signal<PanoView>('normal');
  /** 正距円筒の表示の平面の読み値(正距円筒の表示でないときは null)。 */
  readonly planeReadout = signal<PlaneReadout | null>(null);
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

  /** 見せ方の切り替え(値をここで持ち、ViewControl を経てビューへ渡す。通常へ戻すと読み値を null にする)。 */
  setPanoView(view: PanoView): void {
    if (view === this.panoView()) return;
    this.panoView.set(view);
    if (view === 'normal') this.planeReadout.set(null);
    this.#control?.setPanoView(view);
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
    this.panoView.set('normal');
    this.planeReadout.set(null);
  }
}
