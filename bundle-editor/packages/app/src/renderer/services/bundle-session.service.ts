// 開いている bundle(詳細設計 §4.22・§5.11・§5.17)。要約・開く途中の段階・警告の一覧。開く・閉じる・切り替えと、読み取りプロセスの異常終了。
import { signal } from '@angular/core';
import type { BundleEditorBridge, ConfirmKind } from '../../shared/bridge-api.ts';
import type { BundleSummary, ProtocolError } from '../../shared/summary.ts';
import type { ProjectStore } from './project-store.service.ts';
import { ReaderClient, asProtocolError, type ClientPort } from './reader-client.service.ts';

export type SessionBridge = Pick<
  BundleEditorBridge,
  'openBundleDialog' | 'confirmUnsaved' | 'startReader' | 'commitReader' | 'discardReader' | 'onReaderExited'
>;

export interface SessionDeps {
  readonly bridge: SessionBridge;
  waitForPort(generation: number): Promise<ClientPort>;
  createClient?(port: ClientPort): ReaderClient;
  readonly project: ProjectStore;
}

export type ViewNotice = { readonly kind: 'openFailed'; readonly error: ProtocolError } | { readonly kind: 'readerExited' };

export class BundleSession {
  readonly #deps: SessionDeps;
  readonly summary = signal<BundleSummary | null>(null);
  readonly client = signal<ReaderClient | null>(null);
  readonly generation = signal<number | null>(null);
  readonly opening = signal(false);
  readonly openProgress = signal<{ phase: string; done: number; total: number } | null>(null);
  readonly warnings = signal<readonly ProtocolError[]>([]);
  readonly notice = signal<ViewNotice | null>(null);
  /** 保存のために一時に使う読み取りプロセス(異常終了の後)。 */
  #saveClient: ReaderClient | null = null;
  #unwatchWarnings: (() => void) | null = null;
  /** 状態の欄に出している読み替えの警告(別のプロジェクトを開いた・新規のときに外す。詳細設計 §5.37)。 */
  #migrationWarning: ProtocolError | null = null;

  constructor(deps: SessionDeps) {
    this.#deps = deps;
    deps.bridge.onReaderExited((generation) => void this.#onReaderExited(generation));
    deps.project.onMigration((warning) => this.#setMigrationWarning(warning));
    // 重なりの整理のキャッシュも書く(§5.56)。異常終了の後の一時の読み取りプロセスは bundle を数えていないので送らない。
    deps.project.onSaved(async (path) => {
      await this.client()?.request('overlapSave', { projectPath: path }, 'current');
    });
  }

  /** 前のプロジェクトの読み替えの警告を外し、新しいものがあれば足す(古い知らせを残さない)。 */
  #setMigrationWarning(warning: ProtocolError | null): void {
    const old = this.#migrationWarning;
    this.#migrationWarning = warning;
    if (old === null && warning === null) return;
    this.warnings.update((list) => [...list.filter((w) => w !== old), ...(warning === null ? [] : [warning])]);
  }

  /** 保存に使う client(異常終了の後の一時のものを優先)。 */
  get activeClient(): ReaderClient | null {
    return this.#saveClient ?? this.client();
  }

  #createClient(port: ClientPort): ReaderClient {
    return this.#deps.createClient?.(port) ?? new ReaderClient(port);
  }

  /** 未保存なら確かめる。続けてよければ真(保存の失敗・キャンセルは偽)。 */
  async confirmLeave(kind: ConfirmKind): Promise<boolean> {
    if (!this.#deps.project.dirty()) return true;
    const answer = await this.#deps.bridge.confirmUnsaved(kind);
    if (answer === 'cancel') return false;
    if (answer === 'discard') return true;
    return this.#deps.project.save();
  }

  /** 開く ▾ → bundle を開く。 */
  async openBundle(): Promise<boolean> {
    if (!(await this.confirmLeave('openBundle'))) return false;
    const path = await this.#deps.bridge.openBundleDialog();
    if (path === null) return false;
    return this.openPath(path);
  }

  /** パスの bundle を開く。開けなければ今の bundle を残す。 */
  async openPath(path: string): Promise<boolean> {
    this.opening.set(true);
    this.openProgress.set(null);
    let generation: number | null = null;
    let client: ReaderClient | null = null;
    try {
      generation = await this.#deps.bridge.startReader();
      client = this.#createClient(await this.#deps.waitForPort(generation));
      const pendingWarnings: ProtocolError[] = [];
      const unwatch = client.onWarning((w) => pendingWarnings.push(w));
      let summary: BundleSummary;
      try {
        summary = await client.request('open', { path }, 'current', { onProgress: (p) => this.openProgress.set(p) });
      } catch (error) {
        unwatch();
        client.close();
        await this.#deps.bridge.discardReader(generation);
        this.notice.set({ kind: 'openFailed', error: asProtocolError(error) });
        return false;
      }
      unwatch();
      // 今の bundle を片付けてから新しい世代を確定する。
      this.#closeCurrent();
      await this.#deps.bridge.commitReader(generation);
      this.generation.set(generation);
      this.client.set(client);
      this.#unwatchWarnings = client.onWarning((w) => this.addWarning(w));
      this.warnings.set([...summary.warnings, ...pendingWarnings]);
      this.notice.set(null);
      this.summary.set(summary);
      void this.#probeProject(client, summary);
      return true;
    } finally {
      this.opening.set(false);
      this.openProgress.set(null);
    }
  }

  addWarning(warning: ProtocolError): void {
    this.warnings.update((list) => [...list, warning]);
  }

  async #probeProject(client: ReaderClient, summary: BundleSummary): Promise<void> {
    try {
      const state = await client.request('projectProbe', {}, 'current');
      if (this.client() !== client) return;
      this.#deps.project.applyProbe(state, summary.bundle.path, {
        fileName: summary.bundle.fileName,
        size: summary.bundle.size,
        serial: summary.bundle.serial,
      });
    } catch {
      // 取り消し(別の bundle へ移った)など。
    }
  }

  /** 今の bundle の要求を取り消し、プロジェクトを無しにする。 */
  #closeCurrent(): void {
    const old = this.client();
    this.#unwatchWarnings?.();
    this.#unwatchWarnings = null;
    old?.cancelAll();
    old?.close();
    this.client.set(null);
    this.summary.set(null);
    this.generation.set(null);
    this.warnings.set([]);
    this.#deps.project.clear();
  }

  async #onReaderExited(generation: number): Promise<void> {
    if (generation !== this.generation()) return;
    const old = this.client();
    this.#unwatchWarnings?.();
    this.#unwatchWarnings = null;
    old?.close();
    this.client.set(null);
    this.summary.set(null);
    this.generation.set(null);
    this.warnings.set([]);
    this.notice.set({ kind: 'readerExited' });
    if (this.#deps.project.dirty()) {
      const answer = await this.#deps.bridge.confirmUnsaved('closeBundle');
      if (answer === 'save') {
        const g = await this.#deps.bridge.startReader();
        try {
          this.#saveClient = this.#createClient(await this.#deps.waitForPort(g));
          await this.#deps.project.save();
        } finally {
          this.#saveClient?.close();
          this.#saveClient = null;
          await this.#deps.bridge.discardReader(g);
        }
      }
    }
    this.#deps.project.clear();
  }
}
