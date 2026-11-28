// ビュープリセットのサービス(詳細設計 §70.5、機能設計 §70)。今のサイトの一覧の写し・行の選択・並べ替え・名前の絞り込み・再現した行の印・
// 保存と編集のパネルの中身(同時に 1 つ)・再現の世代を持つ。ビューの読み取り・キャプチャ・再現は口(ViewPresetViewPort。view-preset-ports.ts)に任せる。
// Angular の DI に依らない(試験で直接作る)。移植元は mmview2 の view-preset の一覧の状態・保存と編集のパネルの状態・再現。
import { computed, signal } from '@angular/core';
import type { SiteVantageBridge } from '../../shared/bridge-api.ts';
import { type ViewPreset, type ViewPresetState, normalizePresetMemo, normalizePresetName } from '../../shared/view-preset-api.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';

/** 上端の帯の対象(読み込みの失敗・再現の失敗)。 */
export const NOTICE_VIEW_PRESET_LOAD = `${APP_TARGET_PREFIX}view-preset-load`;
export const NOTICE_VIEW_PRESET_RESTORE = `${APP_TARGET_PREFIX}view-preset-restore`;

/** 再現の結果(詳細設計 §70.6)。stale は後から始めた再現に打ち切られた。 */
export type RestoreOutcome = 'ok' | 'panoMissing' | 'failed' | 'stale';

/** ビューの口(詳細設計 §70.6)。 */
export interface ViewPresetViewPort {
  /** 今のビューの状態(点群の表示はクロップの今の箱か null を crop に入れて返す)。読めなければ null。 */
  read(): ViewPresetState | null;
  /** 今のビューのキャプチャ(256 × 256 の JPEG の data URL)。取れなければ null。 */
  capture(): string | null;
  /** 状態を当てる。alive が偽になったら残りの段を当てずに stale を返す。 */
  apply(state: ViewPresetState, alive: () => boolean): Promise<RestoreOutcome>;
}

export interface ViewPresetServiceDeps {
  readonly bridge: Pick<SiteVantageBridge, 'viewPresetList' | 'viewPresetPut' | 'viewPresetRemove'>;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
  readonly view: ViewPresetViewPort;
  /** 確認のダイアログ(確定で真)。 */
  confirm(title: string, body: string, confirmLabel: string): Promise<boolean>;
  newId(): string;
  now(): number;
  t(key: string, params?: Readonly<Record<string, string | number>>): string;
}

export type ViewPresetListState = 'closed' | 'loading' | 'ready';
export type PresetSort = 'default' | 'asc' | 'desc';
/** 並べ替えの巡り(機能設計 §70.3.2。元の並び → 名前の昇順 → 名前の降順 → 元の並び)。 */
export const NEXT_PRESET_SORT: Readonly<Record<PresetSort, PresetSort>> = { default: 'asc', asc: 'desc', desc: 'default' };

/** 保存・編集のパネルの中身(機能設計 §70.5)。 */
export interface PresetSession {
  /** 開いた・中身を替えた通し番号(部品が入力の欄を初期値へ戻す契機)。 */
  readonly serial: number;
  readonly kind: 'create' | 'edit';
  /** 編集の対象(保存パネルは null)。 */
  readonly targetId: string | null;
  readonly name: string;
  readonly memo: string;
  /** 内訳に出す状態(保存パネルは読み取った状態、編集パネルは再設定していなければ元の状態)。読めなければ null。 */
  readonly state: ViewPresetState | null;
  /** 読み取ったキャプチャ(取れなければ null。編集パネルは再設定したときだけ)。 */
  readonly capture: string | null;
  /** 編集パネルで[現在のビューで再設定]を選んでいる。保存パネルはいつも真。 */
  readonly reset: boolean;
  /** クロップを保存する。 */
  readonly saveCrop: boolean;
  /** ビューのキャプチャをサムネイルに登録する。 */
  readonly saveThumb: boolean;
  readonly saving: boolean;
  /** パネルの中の知らせの辞書キー(無ければ null)。 */
  readonly error: string | null;
}

/** 名前の部分一致(大文字・小文字を区別しない)と並べ替えを当てた行(詳細設計 §70.5)。 */
export function visiblePresets(list: readonly ViewPreset[], query: string, sort: PresetSort): ViewPreset[] {
  const q = query.trim().toLowerCase();
  const rows = q === '' ? [...list] : list.filter((p) => p.name.toLowerCase().includes(q));
  if (sort === 'default') return rows;
  const sign = sort === 'asc' ? 1 : -1;
  return rows.sort((a, b) => sign * a.name.localeCompare(b.name, 'ja'));
}

/** 既定の名前の日時(現地時刻の yyyy-mm-dd hh:mm)。 */
export function presetDateLabel(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 保存する状態(クロップを保存しないなら crop の項目を持たない)。 */
export function stateToSave(state: ViewPresetState, saveCrop: boolean): ViewPresetState {
  if (state.display !== 'cloud' || saveCrop) return state;
  return { display: 'cloud', view: state.view };
}

export class ViewPresetService {
  readonly #deps: ViewPresetServiceDeps;
  #generation = 0;
  #handle: number | null = null;
  #restoreGen = 0;
  #serial = 0;

  readonly presets = signal<readonly ViewPreset[]>([]);
  readonly state = signal<ViewPresetListState>('closed');
  /** チェックした行の ID。 */
  readonly checked = signal<ReadonlySet<string>>(new Set());
  readonly sort = signal<PresetSort>('default');
  readonly query = signal('');
  /** 再現した行の印(1 件)。 */
  readonly restoredId = signal<string | null>(null);
  readonly session = signal<PresetSession | null>(null);
  /** 新しく保存した 1 件(プロジェクトエクスプローラーの取り込み先へ。機能設計 §63.5)。 */
  readonly created = signal<{ readonly id: string; readonly name: string } | null>(null);
  /** 区画の下端の知らせの行(辞書キーと差し込み。無ければ null)。 */
  readonly message = signal<{ readonly key: string; readonly params?: Readonly<Record<string, string | number>> } | null>(null);

  readonly rows = computed(() => visiblePresets(this.presets(), this.query(), this.sort()));
  /** 見えている行のうちチェックした行の ID。 */
  readonly checkedVisible = computed(() => {
    const c = this.checked();
    return this.rows().filter((p) => c.has(p.id)).map((p) => p.id);
  });

  constructor(deps: ViewPresetServiceDeps) {
    this.#deps = deps;
  }

  /** 開いているサイトが変わった: 一覧・選択・印を捨て、出しているパネルを保存せずに閉じて読み直す(handle が null なら閉じる)。並べ替えと名前の文字列は残す。 */
  async siteChanged(handle: number | null): Promise<void> {
    const generation = ++this.#generation;
    this.#handle = handle;
    this.#restoreGen++;
    this.presets.set([]);
    this.checked.set(new Set());
    this.restoredId.set(null);
    this.session.set(null);
    this.message.set(null);
    if (handle === null) {
      this.state.set('closed');
      return;
    }
    this.state.set('loading');
    const r = await this.#deps.bridge.viewPresetList(handle);
    if (generation !== this.#generation) return;
    this.state.set('ready');
    if (!r.ok) {
      if (r.error.kind !== 'aborted') this.#deps.notices.report(NOTICE_VIEW_PRESET_LOAD, 'viewPresetLoadFailed');
      return;
    }
    this.presets.set(r.value.presets);
    if (r.value.loadFailed) this.#deps.notices.report(NOTICE_VIEW_PRESET_LOAD, 'viewPresetLoadFailed');
  }

  byId(id: string): ViewPreset | null {
    return this.presets().find((p) => p.id === id) ?? null;
  }

  // ---- 選択・並べ替え(機能設計 §70.3.2) ----

  toggleChecked(id: string): void {
    const next = new Set(this.checked());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.checked.set(next);
  }

  /** 全選択: 見えている行を全部選ぶ(隠れた行の選択は外れる)。 */
  selectAll(): void {
    this.checked.set(new Set(this.rows().map((p) => p.id)));
  }

  clearChecked(): void {
    this.checked.set(new Set());
  }

  cycleSort(): void {
    this.sort.set(NEXT_PRESET_SORT[this.sort()]);
  }

  // ---- 保存・編集のパネル(機能設計 §70.5) ----

  /** 既定の名前(「ビュー yyyy-mm-dd hh:mm」)。 */
  defaultName(): string {
    return this.#deps.t('viewPreset.defaultName', { date: presetDateLabel(this.#deps.now()) });
  }

  /** 保存パネルを開く(出していれば中身を替える。保存中は替えない)。押した時点のビューとキャプチャを読む。 */
  openCreate(): boolean {
    if (this.#handle === null || this.session()?.saving === true) return false;
    const state = this.#deps.view.read();
    const capture = state === null ? null : this.#deps.view.capture();
    this.session.set({ serial: ++this.#serial, kind: 'create', targetId: null, name: this.defaultName(), memo: '', state, capture, reset: true, saveCrop: true, saveThumb: capture !== null, saving: false, error: null });
    return true;
  }

  /** 編集パネルを開く(出していれば中身を替える。保存中は替えない)。 */
  openEdit(id: string): boolean {
    const p = this.byId(id);
    if (p === null || this.session()?.saving === true) return false;
    this.session.set({ serial: ++this.#serial, kind: 'edit', targetId: id, name: p.name, memo: p.memo, state: p.state, capture: null, reset: false, saveCrop: p.state.display === 'cloud' && p.state.crop !== undefined, saveThumb: true, saving: false, error: null });
    return true;
  }

  #patch(change: Partial<PresetSession>): void {
    const s = this.session();
    if (s === null || s.saving) return;
    this.session.set({ ...s, ...change });
  }

  setName(name: string): void {
    this.#patch({ name });
  }

  setMemo(memo: string): void {
    this.#patch({ memo });
  }

  setSaveCrop(on: boolean): void {
    this.#patch({ saveCrop: on });
  }

  setSaveThumb(on: boolean): void {
    const s = this.session();
    if (s !== null && s.capture === null && on) return;
    this.#patch({ saveThumb: on });
  }

  /** 保存パネルの[現在のビューで取り直す]: ビューとキャプチャを読み直す(名前・メモ・チェックは変えない)。 */
  recapture(): void {
    const s = this.session();
    if (s === null || s.kind !== 'create' || s.saving) return;
    const state = this.#deps.view.read();
    const capture = state === null ? null : this.#deps.view.capture();
    this.#patch({ state, capture, saveThumb: capture === null ? false : s.saveThumb || s.capture === null });
  }

  /** 編集パネルの[現在のビューで再設定]: 今のビューとキャプチャを読み、再設定を選ぶ(サムネイルの登録は入で始める)。読めなければ何もしない。 */
  resetToCurrent(): void {
    const s = this.session();
    if (s === null || s.kind !== 'edit' || s.saving || s.reset) return;
    const state = this.#deps.view.read();
    if (state === null) return;
    const capture = this.#deps.view.capture();
    this.#patch({ state, capture, reset: true, saveThumb: capture !== null });
  }

  /** 編集パネルの[元に戻す]: 保存した状態へ戻し、チェックを初期値に戻す。 */
  undoReset(): void {
    const s = this.session();
    if (s === null || s.kind !== 'edit' || s.saving || !s.reset || s.targetId === null) return;
    const p = this.byId(s.targetId);
    if (p === null) return;
    this.#patch({ state: p.state, capture: null, reset: false, saveCrop: p.state.display === 'cloud' && p.state.crop !== undefined, saveThumb: true });
  }

  /** 保存を押せるか(名前があり、状態がある・保存中でない)。 */
  canSave(s: PresetSession | null = this.session()): boolean {
    return s !== null && !s.saving && normalizePresetName(s.name) !== null && normalizePresetMemo(s.memo) !== null && s.state !== null;
  }

  /** パネルを閉じる(保存中は受けない)。 */
  cancel(): void {
    if (this.session()?.saving === true) return;
    this.session.set(null);
  }

  /** [保存]。成功したら閉じて真。失敗したらパネルに知らせを出して開いたまま偽。 */
  async save(): Promise<boolean> {
    const s = this.session();
    const handle = this.#handle;
    if (s === null || handle === null || !this.canSave(s)) return false;
    const name = normalizePresetName(s.name)!;
    const memo = normalizePresetMemo(s.memo)!;
    const now = this.#deps.now();
    let preset: ViewPreset;
    if (s.kind === 'create') {
      preset = { id: this.#deps.newId(), name, memo, createdAt: now, updatedAt: now, state: stateToSave(s.state!, s.saveCrop), thumb: s.saveThumb ? s.capture : null };
    } else {
      const base = s.targetId === null ? null : this.byId(s.targetId);
      if (base === null) {
        this.session.set(null);
        this.message.set({ key: 'viewPreset.message.gone' });
        return false;
      }
      // 再設定を選んでいれば状態とサムネイルを今のビューで書き換える(取れないときはサムネイルを変えない)。選んでいなければ名前とメモだけ。
      const thumb = !s.reset ? base.thumb : s.capture === null ? base.thumb : s.saveThumb ? s.capture : null;
      preset = { ...base, name, memo, updatedAt: now, state: s.reset ? stateToSave(s.state!, s.saveCrop) : base.state, thumb };
    }
    this.session.set({ ...s, saving: true, error: null });
    const r = await this.#deps.bridge.viewPresetPut(handle, preset);
    if (handle !== this.#handle || this.session()?.serial !== s.serial) return false;
    if (!r.ok) {
      this.session.set({ ...s, saving: false, error: r.error.kind === 'invalidArgument' ? 'viewPreset.editor.full' : 'viewPreset.editor.saveFailed' });
      return false;
    }
    // ファイルへ書けなくてもメインの写しは新しい(次の書きで全体を書き直す)ので、写しへ当てて閉じ、知らせの行に出す。
    this.#apply(preset);
    this.session.set(null);
    this.message.set(r.value.saved ? null : { key: 'viewPreset.message.writeFailed' });
    if (s.kind === 'create') this.created.set({ id: preset.id, name: preset.name });
    return true;
  }

  #apply(preset: ViewPreset): void {
    const list = this.presets();
    const i = list.findIndex((p) => p.id === preset.id);
    this.presets.set(i >= 0 ? list.map((p, j) => (j === i ? preset : p)) : [...list, preset]);
  }

  /**
   * パネルを出さずに今のビューを保存する(プロジェクトエクスプローラーの「今の視点を足す」。機能設計 §63.3.2)。名前は既定の名前、
   * クロップとキャプチャはどちらも保存する。created は立てない(足す側が自分でノードへ入れるため)。保存できなければ null。
   */
  async saveQuick(): Promise<ViewPreset | null> {
    const handle = this.#handle;
    if (handle === null) return null;
    const state = this.#deps.view.read();
    if (state === null) return null;
    const now = this.#deps.now();
    const preset: ViewPreset = { id: this.#deps.newId(), name: this.defaultName(), memo: '', createdAt: now, updatedAt: now, state, thumb: this.#deps.view.capture() };
    const r = await this.#deps.bridge.viewPresetPut(handle, preset);
    if (handle !== this.#handle || !r.ok) return null;
    this.#apply(preset);
    return preset;
  }

  // ---- 削除(機能設計 §70.3.3) ----

  /** 選んだ行のうち見えている行を、確認のうえ消す。対象が無ければ知らせの行に出す。 */
  async removeChecked(): Promise<void> {
    const handle = this.#handle;
    const ids = this.checkedVisible();
    if (handle === null) return;
    if (ids.length === 0) {
      this.message.set({ key: 'viewPreset.message.noTarget' });
      return;
    }
    const hidden = this.checked().size - ids.length;
    const body = this.#deps.t('viewPreset.remove.body', { count: ids.length }) + (hidden > 0 ? this.#deps.t('viewPreset.remove.excluded', { count: hidden }) : '');
    if (!(await this.#deps.confirm(this.#deps.t('viewPreset.remove.title'), body, this.#deps.t('viewPreset.remove.confirm')))) return;
    if (handle !== this.#handle) return;
    const r = await this.#deps.bridge.viewPresetRemove(handle, ids);
    if (handle !== this.#handle) return;
    if (!r.ok) {
      this.message.set({ key: 'viewPreset.message.removeFailed', params: { count: ids.length } });
      return;
    }
    const drop = new Set(ids);
    this.presets.set(this.presets().filter((p) => !drop.has(p.id)));
    this.checked.set(new Set([...this.checked()].filter((id) => !drop.has(id))));
    if (this.restoredId() !== null && drop.has(this.restoredId()!)) this.restoredId.set(null);
    const s = this.session();
    if (s !== null && s.targetId !== null && drop.has(s.targetId) && !s.saving) this.session.set(null);
    this.message.set(r.value.saved ? null : { key: 'viewPreset.message.removeFailed', params: { count: ids.length } });
  }

  // ---- 再現(機能設計 §70.6) ----

  /** 進んでいる再現の残りを当てない(向きのボタン・固定に入ったとき)。 */
  interrupt(): void {
    this.#restoreGen++;
  }

  /** その行を再現する。後から始めた再現が勝つ。 */
  async restore(id: string): Promise<RestoreOutcome> {
    const p = this.byId(id);
    if (p === null) return 'failed';
    const gen = ++this.#restoreGen;
    const outcome = await this.#deps.view.apply(p.state, () => gen === this.#restoreGen);
    if (gen !== this.#restoreGen || outcome === 'stale') return 'stale';
    if (outcome === 'ok') {
      this.restoredId.set(id);
      this.#deps.notices.clear(NOTICE_VIEW_PRESET_RESTORE);
    } else this.#deps.notices.report(NOTICE_VIEW_PRESET_RESTORE, outcome === 'panoMissing' ? 'viewPresetPanoMissing' : 'viewPresetRestoreFailed', 1);
    return outcome;
  }
}
