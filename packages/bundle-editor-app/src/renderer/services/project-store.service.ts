// プロジェクトの状態(詳細設計 §4.22・§5.17)。無し / 新規 / 開いている と、保存した時点の中身の文字列・未保存の印。
// 未保存の印は「今の値を 2 字下げの JSON にした文字列 ≠ 保存した時点の文字列」。新規で中身が空なら偽。
import { computed, signal } from '@angular/core';
import { APP_WARNING_CODES, type ProjectMigrationState, type ProjectState } from '../../shared/protocol.ts';
import type { ProtocolError } from '../../shared/summary.ts';
import { asProtocolError } from './reader-client.service.ts';

export type ProjectKind = 'none' | 'new' | 'opened';

export interface ProjectSource {
  readonly fileName: string;
  readonly size: number;
  readonly serial: string;
}

export interface ProjectDeps {
  /** 今の読み取りプロセスへ projectSave を送る。 */
  projectSave(args: { path: string; bundlePath: string; value: unknown; mode: 'create' | 'overwrite' }): Promise<'saved' | 'exists'>;
  projectOpen(path: string): Promise<ProjectState>;
  saveProjectDialog(defaultPath: string): Promise<string | null>;
  openProjectDialog(): Promise<string | null>;
  setDirty(dirty: boolean): void;
}

/** 理由の知らせ(文言にするのは部品)。 */
export type ProjectNotice =
  | { readonly kind: 'mismatch'; readonly path: string; readonly fields: readonly string[]; readonly onOpen: boolean }
  | { readonly kind: 'invalid'; readonly error: ProtocolError; readonly onOpen: boolean }
  | { readonly kind: 'saveFailed'; readonly error: ProtocolError }
  | { readonly kind: 'saved'; readonly path: string }
  /** 重なりの整理のキャッシュを書けなかった(プロジェクトは保存できている。§5.56)。 */
  | { readonly kind: 'overlapSaveFailed'; readonly error: ProtocolError };

const toText = (value: unknown): string => JSON.stringify(value, null, 2) + '\n';

/** 読み替えの結果 → アプリの警告 PROJECT_MIGRATED(読み替えていなければ null)。 */
export function migrationWarning(migration: ProjectMigrationState | null): ProtocolError | null {
  if (migration === null) return null;
  return { code: APP_WARNING_CODES.PROJECT_MIGRATED, params: { volumes: migration.volumes, masks2d: migration.masks2d } };
}

/** core の createEmpty と同じ中身。 */
export function emptyProject(source: ProjectSource): unknown {
  return { version: 3, source: { fileName: source.fileName, size: source.size, serial: source.serial }, volumes: [], masks2d: [], export: {} };
}

/**
 * 書くときの値: 向きを持たないボリュームに `orientation: 'horizontal'` を足す(詳細設計 §2.22。アプリは向きを省かずに書く)。キーは name の次
 * (name が無ければ id の次、どちらも無ければ先頭)に入れる。開いたときは足さない(値を変えないまま未保存の印を付けないため)ので、保存の時点で足す。
 * 足すものが無ければ同じ参照を返し、入力は変えない。ボリュームの列を持たない値はそのまま返す。
 */
export function withVolumeOrientation(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const volumes = (value as { volumes?: unknown }).volumes;
  if (!Array.isArray(volumes)) return value;
  const lacks = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && !('orientation' in v);
  if (!volumes.some(lacks)) return value;
  const filled = volumes.map((v: unknown) => {
    if (!lacks(v)) return v;
    const anchor = 'name' in v ? 'name' : 'id' in v ? 'id' : null;
    const out: Record<string, unknown> = anchor === null ? { orientation: 'horizontal' } : {};
    for (const [k, x] of Object.entries(v)) {
      out[k] = x;
      if (k === anchor) out['orientation'] = 'horizontal';
    }
    return out;
  });
  return { ...(value as Record<string, unknown>), volumes: filled };
}

export class ProjectStore {
  readonly #deps: ProjectDeps;
  readonly kind = signal<ProjectKind>('none');
  readonly path = signal<string | null>(null);
  readonly value = signal<unknown>(null);
  readonly notice = signal<ProjectNotice | null>(null);
  readonly #savedText = signal<string | null>(null);
  #defaultPath = '';
  #bundlePath = '';
  #source: ProjectSource | null = null;
  /** 次の「保存」を別名で保存に回す。 */
  #forceSaveAs = false;
  #lastDirty = false;
  /** 保存の列(前の保存の応答を待ってから次を始める。書き終わる順を押した順にそろえる。詳細設計 §5.17)。 */
  #saving: Promise<unknown> = Promise.resolve();
  /** 開く・新規・閉じるで値を入れ替えたときに呼ぶ(編集の履歴を空にするため。保存では呼ばない。詳細設計 §5.20)。 */
  readonly #resetListeners = new Set<() => void>();
  /** 保存できたときの受け手(重なりの整理のキャッシュを書く。失敗しても保存は成功のまま。§5.56)。 */
  readonly #savedListeners = new Set<(path: string) => Promise<void>>();
  /** 読み替えの警告の受け手(開いたときは警告か null、新規・閉じるでは null。詳細設計 §5.37)。 */
  readonly #migrationListeners = new Set<(warning: ProtocolError | null) => void>();

  readonly dirty = computed(() => this.kind() !== 'none' && this.#savedText() !== null && toText(this.value()) !== this.#savedText());

  constructor(deps: ProjectDeps) {
    this.#deps = deps;
  }

  /** 開く・新規・閉じるで値を入れ替えたときの知らせを受ける。解除の関数を返す。 */
  onReset(listener: () => void): () => void {
    this.#resetListeners.add(listener);
    return () => this.#resetListeners.delete(listener);
  }

  /** 保存できたときの知らせを受ける。解除の関数を返す。 */
  onSaved(listener: (path: string) => Promise<void>): () => void {
    this.#savedListeners.add(listener);
    return () => this.#savedListeners.delete(listener);
  }

  async #notifySaved(path: string): Promise<void> {
    for (const l of this.#savedListeners) {
      try {
        await l(path);
      } catch (error) {
        this.notice.set({ kind: 'overlapSaveFailed', error: asProtocolError(error) });
      }
    }
  }

  #notifyReset(): void {
    for (const l of this.#resetListeners) l();
  }

  /** 版 1 の読み替えの警告を受ける(BundleSession が状態の欄の警告へ出す)。解除の関数を返す。 */
  onMigration(listener: (warning: ProtocolError | null) => void): () => void {
    this.#migrationListeners.add(listener);
    return () => this.#migrationListeners.delete(listener);
  }

  #notifyMigration(migration: ProjectMigrationState | null): void {
    const warning = migrationWarning(migration);
    for (const l of this.#migrationListeners) l(warning);
  }

  get defaultPath(): string {
    return this.#defaultPath;
  }

  /** bundle を開いた直後の projectProbe の結果を当てる。 */
  applyProbe(state: ProjectState, bundlePath: string, source: ProjectSource): void {
    this.#bundlePath = bundlePath;
    this.#source = source;
    this.#defaultPath = state.defaultPath;
    this.notice.set(null);
    if (state.kind === 'opened') {
      this.#setOpened(state.path, state.value, state.migration);
      return;
    }
    this.#setNew();
    if (state.kind === 'mismatch') {
      this.#forceSaveAs = true;
      this.notice.set({ kind: 'mismatch', path: state.path, fields: state.fields, onOpen: false });
    } else if (state.kind === 'invalid') {
      this.#forceSaveAs = true;
      this.notice.set({ kind: 'invalid', error: state.error, onOpen: false });
    }
  }

  /** 新規作成(ファイルはまだ書かない)。 */
  newProject(): void {
    if (this.#source === null) return;
    this.#setNew();
  }

  /** ファイルダイアログで選んで開く。開けなければ今のプロジェクトを残す。 */
  async openFromDialog(): Promise<boolean> {
    const path = await this.#deps.openProjectDialog();
    if (path === null) return false;
    let state: ProjectState;
    try {
      state = await this.#deps.projectOpen(path);
    } catch (error) {
      this.notice.set({ kind: 'invalid', error: asProtocolError(error), onOpen: true });
      return false;
    }
    if (state.kind === 'opened') {
      this.notice.set(null);
      this.#setOpened(state.path, state.value, state.migration);
      return true;
    }
    if (state.kind === 'mismatch') this.notice.set({ kind: 'mismatch', path: state.path, fields: state.fields, onOpen: true });
    else if (state.kind === 'invalid') this.notice.set({ kind: 'invalid', error: state.error, onOpen: true });
    return false;
  }

  /** 値を変える(UI での編集の操作から)。 */
  setValue(value: unknown): void {
    this.value.set(value);
    this.#syncDirty();
  }

  /** 保存。成功なら真。書くのは呼んだ時点の値で、前の保存が終わってから始める(詳細設計 §5.17)。 */
  save(): Promise<boolean> {
    const value = this.value();
    return this.#serial(() => this.#save(value));
  }

  /** 別名で保存。取り消し・失敗なら偽。書くのは呼んだ時点の値で、前の保存が終わってから始める。 */
  saveAs(): Promise<boolean> {
    const value = this.value();
    return this.#serial(() => this.#saveAs(value));
  }

  #serial(run: () => Promise<boolean>): Promise<boolean> {
    const next = this.#saving.then(run, run);
    this.#saving = next.catch(() => undefined);
    return next;
  }

  async #save(value: unknown): Promise<boolean> {
    if (this.kind() === 'none') return false;
    if (this.kind() === 'opened' && this.path() !== null) return this.#write(this.path() as string, 'overwrite', value);
    if (this.#forceSaveAs) return this.#saveAs(value);
    try {
      const result = await this.#deps.projectSave({ path: this.#defaultPath, bundlePath: this.#bundlePath, value: withVolumeOrientation(value), mode: 'create' });
      if (result === 'exists') return this.#saveAs(value);
      this.#afterSave(this.#defaultPath, value);
      await this.#notifySaved(this.#defaultPath);
      return true;
    } catch (error) {
      this.notice.set({ kind: 'saveFailed', error: asProtocolError(error) });
      return false;
    }
  }

  async #saveAs(value: unknown): Promise<boolean> {
    if (this.kind() === 'none') return false;
    const path = await this.#deps.saveProjectDialog(this.path() ?? this.#defaultPath);
    if (path === null) return false;
    return this.#write(path, 'overwrite', value);
  }

  /** bundle を閉じた。 */
  clear(): void {
    this.kind.set('none');
    this.path.set(null);
    this.value.set(null);
    this.#savedText.set(null);
    this.notice.set(null);
    this.#source = null;
    this.#forceSaveAs = false;
    this.#syncDirty();
    this.#notifyReset();
    this.#notifyMigration(null);
  }

  /** 保存の要求の材料(異常終了の後の保存に使う)。 */
  snapshot(): { readonly bundlePath: string; readonly value: unknown; readonly path: string | null; readonly kind: ProjectKind } {
    return { bundlePath: this.#bundlePath, value: this.value(), path: this.path(), kind: this.kind() };
  }

  async #write(path: string, mode: 'create' | 'overwrite', value: unknown): Promise<boolean> {
    try {
      await this.#deps.projectSave({ path, bundlePath: this.#bundlePath, value: withVolumeOrientation(value), mode });
      this.#afterSave(path, value);
      await this.#notifySaved(path);
      return true;
    } catch (error) {
      this.notice.set({ kind: 'saveFailed', error: asProtocolError(error) });
      return false;
    }
  }

  /** 保存した時点の中身は書いた値(応答を待つ間に値が変わっていれば未保存の印は立ったまま)。 */
  #afterSave(path: string, value: unknown): void {
    this.kind.set('opened');
    this.path.set(path);
    this.#forceSaveAs = false;
    this.#savedText.set(toText(value));
    this.notice.set({ kind: 'saved', path });
    this.#syncDirty();
  }

  /**
   * 開いた。読み替えていなければ開いた値を保存した時点の中身にする。読み替えた値はファイルの中身と違うので、保存した時点の中身を
   * どの値とも一致しない空の文字列にし、保存するまで未保存の印を立てる(機能設計 §3.8.1。取り消しの履歴は読み替えた値から始まる)。
   */
  #setOpened(path: string, value: unknown, migration: ProjectMigrationState | null): void {
    this.kind.set('opened');
    this.path.set(path);
    this.value.set(value);
    this.#forceSaveAs = false;
    this.#savedText.set(migration === null ? toText(value) : '');
    this.#syncDirty();
    this.#notifyReset();
    this.#notifyMigration(migration);
  }

  #setNew(): void {
    const value = emptyProject(this.#source as ProjectSource);
    this.kind.set('new');
    this.path.set(null);
    this.value.set(value);
    this.#forceSaveAs = false;
    this.#savedText.set(toText(value));
    this.#syncDirty();
    this.#notifyReset();
    this.#notifyMigration(null);
  }

  /** 印が変わったときだけ setDirty を送る。 */
  #syncDirty(): void {
    const dirty = this.dirty();
    if (dirty === this.#lastDirty) return;
    this.#lastDirty = dirty;
    this.#deps.setDirty(dirty);
  }
}
