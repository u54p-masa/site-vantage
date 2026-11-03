// 未保存の確認と下書き(詳細設計 §14.8.3・§14.8.4、機能設計 §13.15.2)。
// サイトの選択・インスタンスの選択と削除・ログアウト・アプリの終了が confirm を先に待ち、確定なら未保存を捨ててから進む。
// 下書きへ移す時機は「サイトを閉じる時点で未保存が残っていること」だけで決める(確認を通る閉じ方は先に捨てているので、残っていれば強制の閉じ方)。
import { computed, signal } from '@angular/core';
import type { Model3dBridge } from '../../shared/model3d-api.ts';
import { countDrafts, draftKey, EMPTY_DRAFTS, putDrafts, takeDrafts, type DraftEntry, type DraftSet, type DraftTable } from '../view/model3d/drafts.ts';
import type { BimService } from './bim.service.ts';
import type { InstanceConfirmReason, InstanceService } from './instance.service.ts';
import type { MeshService } from './mesh.service.ts';
import type { Model3dBusyService } from './model3d-busy.service.ts';
import type { Model3dSceneService } from './model3d-scene.service.ts';
import type { PlacementCatalogService } from './placement-catalog.service.ts';
import type { OpenSiteContext, SiteService } from './site.service.ts';

export type ConfirmReason = 'site' | InstanceConfirmReason | 'quit';

/** 確認のダイアログに出すもの。 */
export interface UnsavedConfirm {
  readonly reason: ConfirmReason;
  /** 開いているサイトの未保存と競合の下書きと、全範囲の下書きの合計。 */
  readonly count: number;
  /** 書き込みの操作の途中(確定で取りやめる)。 */
  readonly busy: boolean;
}

export interface UnsavedGuardDeps {
  readonly scene: Pick<Model3dSceneService, 'rows' | 'unsavedCount' | 'discardAll'>;
  readonly busy: Pick<Model3dBusyService, 'card' | 'abortCurrent' | 'whenIdle'>;
  readonly catalog: Pick<PlacementCatalogService, 'siteOpened' | 'siteClosing' | 'setDraftSource'>;
  readonly bridge: Pick<Model3dBridge, 'appClose' | 'onAppCloseRequested'>;
  /** 保存していないメッシュ化の結果(機能設計 §16.10.1)。ログアウトでは数えずに捨てる。省けば数えない。 */
  readonly mesh?: Pick<MeshService, 'unsavedCount' | 'discardUnsaved'>;
  /** 部材の当てはめの保存に失敗した変更(詳細設計 §18.5.1)。省けば数えない。 */
  readonly bim?: Pick<BimService, 'unsavedCount' | 'discardUnsaved'>;
}

export class UnsavedGuardService {
  readonly #deps: UnsavedGuardDeps;
  #table: DraftTable = EMPTY_DRAFTS;
  #answer: ((ok: boolean) => void) | null = null;
  readonly #draftCount = signal(0);
  /** 全範囲の下書きの件数。 */
  readonly draftCount = this.#draftCount.asReadonly();
  /** 確認の件数。 */
  readonly totalCount = computed(() => this.#deps.scene.unsavedCount() + this.#draftCount());
  /** 出している確認(画面のダイアログが answer で答える)。 */
  readonly request = signal<UnsavedConfirm | null>(null);

  constructor(deps: UnsavedGuardDeps) {
    this.#deps = deps;
    deps.catalog.setDraftSource({ takeDrafts: (url, siteId) => this.takeDrafts(url, siteId) });
    deps.bridge.onAppCloseRequested(() => void this.quit());
  }

  /** サイトとインスタンスの確認・閉じる時機をつなぐ。 */
  attach(site: Pick<SiteService, 'setHooks'>, instances: Pick<InstanceService, 'setConfirm'>): void {
    site.setHooks({
      confirm: (reason) => this.confirm(reason),
      opened: (ctx) => this.#deps.catalog.siteOpened(ctx),
      closing: (ctx) => this.siteClosing(ctx),
    });
    instances.setConfirm((reason) => this.confirm(reason));
  }

  /** 未保存の確認。無ければダイアログを出さずに真。キャンセルは偽で何も変えない。確定は操作を取りやめ、未保存を捨ててから真。 */
  async confirm(reason: ConfirmReason): Promise<boolean> {
    // ログアウトではメッシュ化の結果を確かめずに捨てる(機能設計 §16.10.1)。
    const mesh = reason === 'logout' ? 0 : (this.#deps.mesh?.unsavedCount() ?? 0);
    const bim = this.#deps.bim?.unsavedCount() ?? 0;
    const count = this.totalCount() + mesh + bim;
    const busy = this.#deps.busy.card() !== null;
    if (count === 0 && !busy) {
      if (reason === 'logout') await this.#deps.mesh?.discardUnsaved();
      return true;
    }
    // 前の確認が残っていればキャンセルとして閉じる。
    this.#answer?.(false);
    const accepted = await new Promise<boolean>((resolve) => {
      this.#answer = resolve;
      this.request.set({ reason, count, busy });
    });
    this.#answer = null;
    this.request.set(null);
    if (!accepted) return false;
    if (busy) {
      this.#deps.busy.abortCurrent();
      await this.#deps.busy.whenIdle();
    }
    this.#deps.scene.discardAll();
    await this.#deps.mesh?.discardUnsaved();
    await this.#deps.bim?.discardUnsaved();
    return true;
  }

  /** 画面のダイアログの答え。 */
  answer(accepted: boolean): void {
    this.#answer?.(accepted);
  }

  /** サイトを閉じる直前: 残った未保存(競合の下書きを含む)を確認なしで下書きへ移してから、目録を閉じる。 */
  siteClosing(ctx: OpenSiteContext): void {
    const entries: [string, DraftEntry][] = [];
    for (const row of this.#deps.scene.rows()) {
      if (row.dirty || row.conflict !== null) entries.push([row.id, { version: row.version, content: row.working }]);
    }
    if (entries.length > 0) this.#setTable(putDrafts(this.#table, draftKey(ctx.instanceUrl, ctx.siteId), entries));
    this.#deps.catalog.siteClosing();
  }

  /** 下書きを取り出して表から消す(目録がそのサイトの一覧を初めて読めたとき)。 */
  takeDrafts(instanceUrl: string, siteId: number): DraftSet | null {
    const { table, drafts } = takeDrafts(this.#table, draftKey(instanceUrl, siteId));
    this.#setTable(table);
    return drafts;
  }

  #setTable(table: DraftTable): void {
    this.#table = table;
    this.#draftCount.set(countDrafts(table));
  }

  /** アプリの終了の要求: 確認の結果で app:close を返す(詳細設計 §14.8.4)。 */
  async quit(): Promise<void> {
    if (!(await this.confirm('quit'))) return;
    this.#setTable(EMPTY_DRAFTS);
    try {
      await this.#deps.bridge.appClose();
    } catch {
      // メインが落ちていれば閉じる側の扱い。
    }
  }
}
