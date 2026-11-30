// main の重なりの整理の中継(詳細設計 §74.3)。読み取りプロセスの知らせを受けて handle ごとに最後の勝ちの表だけを持ち、レンダラへは知らせ(表を添えない)を送る。
// レンダラは知らせの世代が進んだら overlap:table で最後の表を引く(途中の表は飛ぶ)。始める・隠すは開いている bundle の読み取りプロセスへ渡す。
// 開いている bundle は Backend.overlapBundle が渡す(MaskBundle を広げない)。パスは扱わない(.overlap.bin のパスは読み取りプロセスの中だけで求める)。
import type { IpcMain, WebContents } from 'electron';
import { CHANNELS, isIntId } from '../../shared/bridge-api.ts';
import { type OverlapEvent, type OverlapTableView, type ReaderOverlapMessage, isReaderOverlapProgress, parseOverlapTableView } from '../../shared/overlap-api.ts';
import { IvionError } from '../ivion-client.ts';
import { type IpcRecord, createRegistrar } from '../ipc.ts';
import { safeLog } from '../safe-log.ts';
import type { BundleReaderClient } from './reader-client.ts';

/** 開いている bundle(Backend.overlapBundle が渡す。§74.3.1)。datasetCount は要約のデータセットの数(id は 1〜datasetCount)。 */
export interface OverlapBundle {
  readonly handle: number;
  readonly reader: Pick<BundleReaderClient, 'overlapStart' | 'overlapHidden'>;
  readonly datasetCount: number;
}

export interface OverlapBackendDeps {
  /** 開いている bundle(IVION のサイト・閉じている間は null)。 */
  current(): OverlapBundle | null;
  /** レンダラへ知らせを送る(OVERLAP_EVENT)。 */
  send(event: OverlapEvent): void;
}

const badArgument = (): IvionError => new IvionError('invalidArgument');

export class OverlapBackend {
  readonly #deps: OverlapBackendDeps;
  /** overlapStart を送った handle(handle ごとに 1 度だけ。§74.3.1)。 */
  #started: number | null = null;
  /** handle ごとの最後の表(今の bundle の 1 つだけを持つ)。 */
  #last: { readonly handle: number; readonly view: OverlapTableView } | null = null;

  constructor(deps: OverlapBackendDeps) {
    this.#deps = deps;
  }

  /** handle が開いている bundle の handle なら、その bundle。違えば aborted(§74.3.1)。 */
  #bundle(handle: number): OverlapBundle {
    const bundle = this.#deps.current();
    if (bundle === null || bundle.handle !== handle) throw new IvionError('aborted');
    return bundle;
  }

  /** 今の handle の持っている表(無ければ null)。 */
  #viewOf(handle: number): OverlapTableView | null {
    return this.#last !== null && this.#last.handle === handle ? this.#last.view : null;
  }

  /**
   * 読み取りプロセスの知らせ(§74.3.1・§74.3.2)。開いている bundle の handle でなければ捨てる。表があれば形を確かめて最後の表を替え、
   * 合わなければ捨てて前の表のまま(記録 overlapTableRejected)。知らせはどれもレンダラへ送り、世代は main が持っている表の世代にする(無ければ 0)。
   */
  received(handle: number, message: ReaderOverlapMessage): void {
    if (this.#deps.current()?.handle !== handle) return;
    if (!isReaderOverlapProgress(message)) return;
    if (message.table !== null) {
      const view = parseOverlapTableView(message.table);
      if (view === null) safeLog('overlapTableRejected');
      else this.#last = { handle, view };
    }
    const { state, percent, levelsDone, levelsTotal } = message;
    this.#deps.send({ handle, generation: this.#viewOf(handle)?.generation ?? 0, state, percent, levelsDone, levelsTotal });
  }

  /** 数えを始める(§74.3.1)。handle ごとに 1 度だけ読み取りプロセスへ送る。切にしても止めない。 */
  start(handle: number): null {
    const bundle = this.#bundle(handle);
    if (this.#started !== handle) {
      this.#started = handle;
      bundle.reader.overlapStart();
    }
    return null;
  }

  /** 隠したデータセットの id の列を、要約の位置(id − 1)にして送る(§74.3.1)。範囲の外・整数でない id は invalidArgument。同じ id は 1 つにする。 */
  hidden(handle: number, datasetIds: readonly number[]): null {
    const bundle = this.#bundle(handle);
    const ids = new Set<number>();
    for (const id of datasetIds as readonly unknown[]) {
      if (!isIntId(id) || id < 1 || id > bundle.datasetCount) throw badArgument();
      ids.add(id);
    }
    bundle.reader.overlapHidden([...ids].map((id) => id - 1));
    return null;
  }

  /** 最後の表(§74.3.1)。まだ無ければ null。 */
  table(handle: number): OverlapTableView | null {
    this.#bundle(handle);
    return this.#viewOf(handle);
  }

  /** サイトを閉じるたびに呼ぶ(Backend の bundleClosed)。表と始めた handle を忘れる(数えは読み取りプロセスの close で止まる。§74.2.5)。 */
  bundleClosed(): void {
    this.#last = null;
    this.#started = null;
  }
}

/** overlap: の 3 本の受け口(§74.3.1)。handle は取り回し番号、datasetIds は整数の配列でなければ invalidArgument。 */
export function registerOverlapIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  getApp: () => WebContents | null,
  handlers: Pick<OverlapBackend, 'start' | 'hidden' | 'table'>,
  record?: (entry: IpcRecord) => void,
): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const h = (v: unknown): number => {
    if (!isIntId(v)) throw badArgument();
    return v;
  };
  handle(CHANNELS.overlapStart, (v) => handlers.start(h(v)));
  handle(CHANNELS.overlapHidden, (v, ids) => {
    if (!Array.isArray(ids) || !ids.every(isIntId)) throw badArgument();
    return handlers.hidden(h(v), ids);
  });
  handle(CHANNELS.overlapTable, (v) => handlers.table(h(v)));
}
