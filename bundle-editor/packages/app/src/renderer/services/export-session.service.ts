// 書き出しの状態(詳細設計 §5.25・§5.26・§4.29 のレンダラの図)。ダイアログの開閉・検査・開始・進捗・終わりと状態の欄の書き出しの行、
// Node とヘルパーの状態から書き出しを押せるかを持つ。行は ExportSession が持ち、BundleSession の片付けの対象にしない(§5.26)。
import { computed, signal } from '@angular/core';
import type { ProtocolError } from '../../shared/summary.ts';
import { formChanged, writeExportForm, type ExportForm } from '../edit/export-form.ts';
import type { ProjectValue } from '../edit/mask-ops.ts';
import type { BundleSession } from './bundle-session.service.ts';
import type { EditStore } from './edit-store.service.ts';
import { errorCode, toProtocolError, type ExportBridge, type ExportEvent, type MaskRequests, type MaskServiceState, type NodeStatus } from './edit-ports.ts';
import type { HitCountService } from './hit-count.service.ts';
import type { ProjectStore } from './project-store.service.ts';

/** 状態の欄の書き出しの行。 */
export type ExportRow =
  | { readonly state: 'running' | 'aborting'; readonly progress: Extract<ExportEvent, { kind: 'progress' }> | null }
  | { readonly state: 'done'; readonly output: string; readonly report: string; readonly elapsedMs: number }
  | { readonly state: 'aborted' }
  | { readonly state: 'failed'; readonly error: ProtocolError };

/** ダイアログに出す理由。 */
export type ExportDialogError =
  | { readonly kind: 'saveFailed' }
  | { readonly kind: 'busy' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'error'; readonly error: ProtocolError };

/** 文言を引く口(I18nService.t)。 */
type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

/** Node の失敗の添え(版が古いときの版か、起こせなかったパス)。 */
function nodeExtra(node: Extract<NodeStatus, { ok: false }>, t: Translate): string {
  if (node.reason === 'tooOld') return t('edit.nodeTooOld', { version: node.version ?? '' });
  return node.path !== undefined ? t('edit.nodePath', { path: node.path }) : '';
}

/**
 * 状態の欄の Node の知らせ(機能設計 §2.27・詳細設計 §3.19)。配布物から起こしたとき(packaged)は配布物向けの文言を選び、添えはどちらにも続ける。
 * 使えるか、まだ確かめていなければ null。
 */
export function nodeNoticeText(node: NodeStatus | null, t: Translate): string | null {
  if (node === null || node.ok) return null;
  const lead = t(node.packaged === true ? 'edit.nodeBundledUnusable' : 'edit.nodeNotFound');
  const extra = nodeExtra(node, t);
  return extra === '' ? lead : `${lead} ${extra}`;
}

/** 上のバーの「書き出し」と道具の列のプレビューに出す短い理由。使えるか、まだ確かめていなければ null。 */
export function nodeShortText(node: NodeStatus | null, t: Translate): string | null {
  if (node === null || node.ok) return null;
  return t(node.packaged === true ? 'edit.nodeBundledShort' : 'edit.nodeShort');
}

export interface ExportSessionDeps {
  readonly exporter: ExportBridge;
  readonly requests: Pick<MaskRequests, 'checkOutput'>;
  readonly project: ProjectStore;
  readonly edit: Pick<EditStore, 'readOnly'>;
  readonly hitCount: Pick<HitCountService, 'exportStarted' | 'exportFinished'>;
  readonly session: Pick<BundleSession, 'confirmLeave' | 'openPath' | 'summary'>;
}

export class ExportSession {
  readonly #deps: ExportSessionDeps;
  readonly dialogOpen = signal(false);
  /** 検査中(ダイアログのボタンを押せない)。 */
  readonly checking = signal(false);
  readonly dialogError = signal<ExportDialogError | null>(null);
  readonly row = signal<ExportRow | null>(null);
  readonly node = signal<NodeStatus | null>(null);
  readonly serviceState = signal<MaskServiceState>('unavailable');
  readonly running = computed(() => {
    const r = this.row();
    return r !== null && (r.state === 'running' || r.state === 'aborting');
  });
  /** 書き出しを押せるか: bundle を開いていて、書き出し中でなく、Node が使えて、ヘルパーが ready。 */
  readonly canExport = computed(
    () => this.#deps.session.summary() !== null && !this.running() && this.node()?.ok === true && this.serviceState() === 'ready',
  );

  constructor(deps: ExportSessionDeps) {
    this.#deps = deps;
    deps.exporter.onExportEvent((event) => this.#onEvent(event));
  }

  /** 起動時の Node の確かめを読む。 */
  async loadNodeStatus(): Promise<void> {
    this.node.set(await this.#deps.exporter.nodeStatus());
  }

  openDialog(): void {
    if (!this.canExport()) return;
    this.dialogError.set(null);
    this.dialogOpen.set(true);
  }

  closeDialog(): void {
    if (this.checking()) return;
    this.dialogOpen.set(false);
    this.dialogError.set(null);
  }

  /**
   * 「書き出す(保存して書き出す)」(§5.25)。設定を値の export に書き込み(履歴の外)、未保存か新規なら保存し、出力先を検査して、
   * 既にあるものがあれば上書きを訊いてから始める。
   */
  async submit(form: ExportForm, output: string): Promise<void> {
    const { project, exporter } = this.#deps;
    const value = project.value() as ProjectValue | null;
    const summary = this.#deps.session.summary();
    if (value === null || summary === null || this.running()) return;
    this.dialogError.set(null);
    this.checking.set(true);
    try {
      // 設定を変えたときだけ書き込む(既定値と同じ値を書き足して未保存にしない)。
      if (formChanged(value.export, form)) project.setValue({ ...value, export: writeExportForm(value.export, form) });
      if (project.dirty() || project.kind() === 'new') {
        if (!(await project.save())) {
          this.dialogError.set({ kind: 'saveFailed' });
          return;
        }
      }
      const projectPath = project.path();
      if (projectPath === null) return;
      let checked;
      try {
        checked = await this.#deps.requests.checkOutput({ bundle: summary.bundle.path, project: projectPath, output });
      } catch (error) {
        const code = errorCode(error);
        if (code === 'MASK_SERVICE_EXITED' || code === 'MASK_SERVICE_UNAVAILABLE') {
          this.dialogOpen.set(false);
          this.row.set({ state: 'failed', error: toProtocolError(error) });
        } else {
          this.dialogError.set({ kind: 'error', error: toProtocolError(error) });
        }
        return;
      }
      const force = checked.existing.length > 0;
      if (force) {
        const paths = {
          ...(checked.existing.includes('bundle') ? { bundle: checked.output } : {}),
          ...(checked.existing.includes('report') ? { report: checked.report } : {}),
        };
        if (!(await exporter.exportConfirmOverwrite(paths))) return;
      }
      const started = await exporter.exportStart({ input: summary.bundle.path, project: projectPath, output, force });
      if (started !== 'started') {
        this.dialogError.set({ kind: started });
        return;
      }
      this.dialogOpen.set(false);
      this.row.set({ state: 'running', progress: null });
      this.#deps.edit.readOnly.set(true);
      this.#deps.hitCount.exportStarted();
    } finally {
      this.checking.set(false);
    }
  }

  /** 中止(確認を挟まない)。 */
  abort(): void {
    const r = this.row();
    if (r?.state !== 'running') return;
    this.row.set({ state: 'aborting', progress: r.progress });
    void this.#deps.exporter.exportAbort();
  }

  /** 「書き出した bundle を開く」: 未保存の確かめの後、出力のパスで開く。 */
  async openExported(): Promise<boolean> {
    const r = this.row();
    if (r?.state !== 'done') return false;
    if (!(await this.#deps.session.confirmLeave('openBundle'))) return false;
    return this.#deps.session.openPath(r.output);
  }

  #onEvent(event: ExportEvent): void {
    const r = this.row();
    if (event.kind === 'progress') {
      if (r !== null && (r.state === 'running' || r.state === 'aborting')) this.row.set({ state: r.state, progress: event });
      return;
    }
    if (event.kind === 'warning') return;
    if (event.kind === 'done') this.row.set({ state: 'done', output: event.output, report: event.report, elapsedMs: event.elapsedMs });
    else if (event.kind === 'aborted') this.row.set({ state: 'aborted' });
    else this.row.set({ state: 'failed', error: { code: event.code, params: event.params } });
    this.#deps.edit.readOnly.set(false);
    this.#deps.hitCount.exportFinished();
  }
}
