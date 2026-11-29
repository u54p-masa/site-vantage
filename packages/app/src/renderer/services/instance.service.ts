// インスタンスの一覧・選択・ログインの状態の写し(詳細設計 §1.4・§4.2)。正はメインで、ログインの状態は auth:changed で追従し、自分で推測しない。
import { computed, signal } from '@angular/core';
import type { AuthChanged, AuthReason, AuthView, ConnectivityChanged, InstanceView, OfflineReason, SiteVantageBridge } from '../../shared/bridge-api.ts';
import type { ErrorKind, Result } from '../../shared/result.ts';

type InstanceBridge = Pick<SiteVantageBridge, 'instancesList' | 'instancesAdd' | 'instancesRemove' | 'bundlesAdd' | 'instancesSelect' | 'authStart' | 'authReopen' | 'authCancel' | 'authRetry' | 'authLogout' | 'onAuthChanged' | 'onConnectivityChanged'>;

/** 未保存の確認の理由(詳細設計 §14.8.3)。 */
export type InstanceConfirmReason = 'instance' | 'instanceRemove' | 'logout';

export type InstanceDialog = { readonly type: 'add' } | { readonly type: 'remove'; readonly instance: InstanceView } | null;

export class InstanceService {
  readonly #bridge: InstanceBridge;
  /** サイトの一覧を読むか閉じるかの判断の口。選択が変わるときは先に null で呼ぶ。 */
  #selectionListener: (selected: InstanceView | null) => void = () => undefined;
  /** 選択中のインスタンスの connectivity:changed を受ける口(サイトの閉じ・開き直し・一覧の読み直し)。 */
  #connectivityListener: (event: ConnectivityChanged) => void = () => undefined;
  /** 未保存の確認(UnsavedGuardService.attach が置く)。無ければ確かめない。 */
  #confirm: ((reason: InstanceConfirmReason) => Promise<boolean>) | null = null;
  readonly instances = signal<readonly InstanceView[]>([]);
  /** 接続しているインスタンス(名前は 2026-11-06 まで「選択」と「接続」が同じだった名残。メインの選択と同じ。詳細設計 §57.3)。 */
  readonly selectedId = signal<string | null>(null);
  readonly selected = computed(() => this.instances().find((i) => i.id === this.selectedId()) ?? null);
  /** 一覧で選んだインスタンス(行のクリック)。選んでも接続しない。保存しない(機能設計 §57.2)。 */
  readonly pickedId = signal<string | null>(null);
  readonly picked = computed(() => this.instances().find((i) => i.id === this.pickedId()) ?? null);
  readonly #auths = signal<ReadonlyMap<string, AuthView>>(new Map());
  /** 選んだインスタンスのログインの状態(サブパネル。機能設計 §57.4)。 */
  readonly pickedAuth = computed<AuthView | null>(() => {
    const p = this.picked();
    return p === null ? null : (this.#auths().get(p.id) ?? { state: p.auth });
  });
  /** 選択中のインスタンスのログインの状態。 */
  readonly auth = computed<AuthView | null>(() => {
    const s = this.selected();
    return s === null ? null : (this.#auths().get(s.id) ?? { state: s.auth });
  });
  readonly username = computed(() => this.auth()?.username ?? null);
  /** 選択中のインスタンスがオフラインなら理由(機能設計 §7.15.1)。オンラインなら null。 */
  readonly offlineReason = computed<OfflineReason | null>(() => {
    const s = this.selected();
    return s === null || s.connectivity !== 'offline' ? null : (s.reason ?? 'unreachable');
  });
  /** 未ログインへ戻った理由(次のログインの開始か別の選択で消す)。 */
  readonly reason = signal<AuthReason | null>(null);
  /** ログインの操作の失敗。 */
  readonly actionError = signal<ErrorKind | null>(null);
  readonly dialog = signal<InstanceDialog>(null);
  /** 「bundle を開く」の失敗(次の addBundle で消す。詳細設計 §72.7.1)。 */
  readonly bundleError = signal<ErrorKind | null>(null);

  constructor(bridge: InstanceBridge) {
    this.#bridge = bridge;
    bridge.onAuthChanged((event) => this.#authChanged(event));
    bridge.onConnectivityChanged((event) => this.#connectivityChanged(event));
  }

  setSelectionListener(listener: (selected: InstanceView | null) => void): void {
    this.#selectionListener = listener;
  }

  setConnectivityListener(listener: (event: ConnectivityChanged) => void): void {
    this.#connectivityListener = listener;
  }

  setConfirm(confirm: ((reason: InstanceConfirmReason) => Promise<boolean>) | null): void {
    this.#confirm = confirm;
  }

  async load(): Promise<void> {
    const result = await this.#bridge.instancesList();
    if (!result.ok) return;
    this.instances.set(result.value.instances);
    this.selectedId.set(result.value.selectedId);
    this.pickedId.set(result.value.selectedId);
    if (result.value.selectedId !== null) this.#selectionListener(this.selected());
  }

  /** 一覧の行を選ぶ(接続しない。メインの選択・ログイン・サイトの一覧の読み込みを始めない。機能設計 §57.2)。 */
  pick(id: string | null): void {
    this.pickedId.set(id);
  }

  /** 接続する(開くボタン・行のダブルクリック)。同じ行なら何もしない。サイトを先に閉じ、メインの選択が済んでから次を読む(sites:list はメインの選択を対象にするため)。 */
  async select(id: string | null): Promise<void> {
    if (id === this.selectedId()) return;
    // 未保存の確認を先に待つ。キャンセルなら何も変えない。
    if (this.#confirm !== null && !(await this.#confirm('instance'))) return;
    if (id === this.selectedId()) return;
    this.selectedId.set(id);
    this.pickedId.set(id);
    this.reason.set(null);
    this.actionError.set(null);
    this.#selectionListener(null);
    const result = await this.#bridge.instancesSelect(id);
    if (this.selectedId() !== id) return;
    if (!result.ok) {
      this.actionError.set(result.error.kind);
      return;
    }
    if (id !== null) this.#setAuth(id, result.value);
    this.#selectionListener(this.selected());
  }

  /** 追加。拒否の理由はダイアログが結果から出す。 */
  async add(url: string, name: string): Promise<Result<InstanceView>> {
    const result = await this.#bridge.instancesAdd(url, name === '' ? undefined : name);
    if (result.ok) this.instances.update((list) => [...list, result.value]);
    return result;
  }

  /**
   * 「bundle を開く」(詳細設計 §72.7.1)。ファイルはメインがダイアログで選ぶ(パスをレンダラから渡さない)。
   * 返った行を一覧に足して(同じ行なら置き換えて)接続する。取り消し(null)は何もしない。失敗は種別を bundleError に置く。
   */
  async addBundle(): Promise<void> {
    this.bundleError.set(null);
    const result = await this.#bridge.bundlesAdd();
    if (!result.ok) {
      if (result.error.kind !== 'aborted') this.bundleError.set(result.error.kind);
      return;
    }
    const row = result.value;
    if (row === null) return;
    await this.openBundleRow(row);
  }

  /** main が足した bundle の行を一覧に足して(同じ行なら置き換えて)接続する(「bundle を開く」と、マスクの「この bundle を開く」。詳細設計 §72.7.1・§73.9.2)。 */
  async openBundleRow(row: InstanceView): Promise<void> {
    this.instances.update((list) => (list.some((i) => i.id === row.id) ? list.map((i) => (i.id === row.id ? row : i)) : [...list, row]));
    await this.select(row.id);
  }

  /** 削除の確認を開く。選択中のインスタンスなら、削除の確認より前に未保存の確認を待つ。 */
  async requestRemove(instance: InstanceView): Promise<void> {
    if (instance.id === this.selectedId() && this.#confirm !== null && !(await this.#confirm('instanceRemove'))) return;
    this.dialog.set({ type: 'remove', instance });
  }

  async remove(id: string): Promise<Result<void>> {
    const result = await this.#bridge.instancesRemove(id);
    if (result.ok) {
      if (this.selectedId() === id) {
        // メインが未選択へ戻している。
        this.selectedId.set(null);
        this.reason.set(null);
        this.actionError.set(null);
        this.#selectionListener(null);
      }
      if (this.pickedId() === id) this.pickedId.set(this.selectedId());
      this.instances.update((list) => list.filter((i) => i.id !== id));
      this.#auths.update((m) => {
        const next = new Map(m);
        next.delete(id);
        return next;
      });
    }
    return result;
  }

  async login(): Promise<void> {
    this.reason.set(null);
    this.actionError.set(null);
    this.#noteAction(await this.#bridge.authStart());
  }

  async reopen(): Promise<void> {
    this.#noteAction(await this.#bridge.authReopen());
  }

  async cancelLogin(): Promise<void> {
    this.#noteAction(await this.#bridge.authCancel());
  }

  async retryRefresh(): Promise<void> {
    this.#noteAction(await this.#bridge.authRetry());
  }

  async logout(): Promise<void> {
    if (this.#confirm !== null && !(await this.#confirm('logout'))) return;
    this.#noteAction(await this.#bridge.authLogout());
  }

  #noteAction(result: Result<void>): void {
    if (!result.ok) this.actionError.set(result.error.kind);
  }

  #setAuth(id: string, view: AuthView): void {
    this.#auths.update((m) => new Map(m).set(id, view));
    this.instances.update((list) => list.map((i) => (i.id === id ? { ...i, auth: view.state } : i)));
  }

  /** ログインの状態だけを写す。サイトを閉じる・一覧を読み直すのは connectivity:changed が決める(PIN したサイトはログアウトの後も開いたまま。詳細設計 §8.10.2)。 */
  #authChanged(event: AuthChanged): void {
    const before = this.instances().find((i) => i.id === event.instanceId);
    if (before === undefined) return;
    this.#setAuth(event.instanceId, event);
    // 選択中でなければ画面の選択を動かさない(機能設計 §2.4.2)。
    if (event.instanceId !== this.selectedId()) return;
    if (event.state === 'loggedOut' && event.reason !== undefined) this.reason.set(event.reason);
  }

  #connectivityChanged(event: ConnectivityChanged): void {
    if (!this.instances().some((i) => i.id === event.instanceId)) return;
    this.instances.update((list) => list.map((i) => (i.id === event.instanceId ? { ...i, connectivity: event.connectivity, reason: event.reason, lastOnlineAt: event.lastOnlineAt } : i)));
    if (event.instanceId === this.selectedId()) this.#connectivityListener(event);
  }
}
