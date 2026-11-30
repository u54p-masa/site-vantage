// 重なりの整理の IPC と読み取りプロセスの通信の型(詳細設計 §74.1.2)。main・preload・レンダラ・読み取りプロセスが共有する。純粋。
// 形の確かめ(parseOverlapTableView)と知らせの名前(OVERLAP_EVENT)は IPC の段で足す。
import type { OverlapGrid } from './overlap-grid.ts';
import type { WinnerTableWire } from './overlap-table.ts';

/**
 * 数えの状態。preparing は解凍を待つ間(0 %)、counting は数えている間、done は数え終えた、
 * stopped は worker が起こせない・落ちた(最後の表のまま)、tooMany はデータセットが 254 を超えて数えない。
 */
export type OverlapState = 'preparing' | 'counting' | 'done' | 'stopped' | 'tooMany';

/** 勝者の表を格子と世代と組にしたもの。table の配列はどれも普通の ArrayBuffer の上にある(plainWinnerWire を通す)。 */
export interface OverlapTableView {
  readonly generation: number;
  readonly grid: OverlapGrid;
  readonly table: WinnerTableWire;
}

/** main → レンダラの知らせ(表を添えない。レンダラは世代が進んだら表を引く)。 */
export interface OverlapEvent {
  readonly handle: number;
  readonly generation: number;
  readonly state: OverlapState;
  /** 数え終えた点の割合(0〜100 の整数)。 */
  readonly percent: number;
  readonly levelsDone: number;
  readonly levelsTotal: number;
}

/** 読み取りプロセス → main の知らせ(id を持たない頼まれない知らせ)。table は表が変わったときだけ添える(変わらなければ null)。 */
export type ReaderOverlapMessage = {
  readonly t: 'overlap';
  readonly generation: number;
  readonly state: OverlapState;
  readonly percent: number;
  readonly levelsDone: number;
  readonly levelsTotal: number;
  readonly table: OverlapTableView | null;
};

/** 勝者の表の 1 つの配列の枠の数の上限。越える表は main が捨てて前の表のままにする。 */
export const OVERLAP_TABLE_MAX_SLOTS = 2 ** 26;
