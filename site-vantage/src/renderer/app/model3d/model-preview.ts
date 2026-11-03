// ダイアログの中のプレビュー(機能設計 §13.14.2。移植元 MM `cad/cad-model-preview.ts`、描画は view/model3d/preview-engine.ts)。
// 配置ダイアログと追加・編集ダイアログで共用する。読み込みは 3D 表示と同じ ModelLoader を通し、補正の変更は読み直さずに当て直す。
// 読み込みの結果は試し読みの状態として呼び手へ渡す(検証の判定は呼び手が file-validation.ts で行う)。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, effect, inject, input, output, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import type { Object3D } from 'three';
import { I18nService } from '../../services/i18n.service.ts';
import { type CadTrialLoadState, cadTrialLoadFailureOf, startCadTrialLoadTimer } from '../../view/model3d/file-validation.ts';
import { fileNameExtension } from '../../view/model3d/file-types.ts';
import type { ResolvedLoadCorrections } from '../../view/model3d/load-corrections.ts';
import { ModelLoader, discardModelObject, isModelLoadAborted } from '../../view/model3d/model-loader.ts';
import { PREVIEW_BACKGROUNDS, PreviewEngine } from '../../view/model3d/preview-engine.ts';

/** プレビューに読ませるファイル。 */
export interface PreviewSource {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

@Component({
  selector: 'sv-model-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tools">
      <button type="button" class="btn btn-sm" [class.on]="edges()" (click)="toggleEdges()">{{ i18n.t('model3d.preview.edges') }}</button>
      <button type="button" class="btn btn-sm" [class.on]="axes()" (click)="toggleAxes()">{{ i18n.t('model3d.preview.axes') }}</button>
      <button type="button" class="btn btn-sm" (click)="toggleBackground()">{{ i18n.t('model3d.preview.background') }}</button>
    </div>
    <div class="stage">
      <canvas #canvas data-testid="model-preview-canvas"></canvas>
      @switch (state().status) {
        @case ('loading') {
          <div class="overlay" data-testid="model-preview-loading">{{ i18n.t('model3d.preview.loading') }}</div>
        }
        @case ('failed') {
          <div class="overlay error" data-testid="model-preview-error">{{ i18n.t('model3d.preview.failed') }}</div>
        }
        @case ('timeout') {
          <div class="overlay error">{{ i18n.t('model3d.preview.failed') }}</div>
        }
        @case ('pending') {
          @if (source() !== null && !autoLoad()) {
            <div class="overlay"><button type="button" class="btn" data-testid="model-preview-load" (click)="load()">{{ i18n.t('model3d.preview.load') }}</button></div>
          }
        }
      }
      <span class="label">{{ i18n.t('model3d.preview.label') }}</span>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .tools { display: flex; gap: 4px; }
    .on { color: var(--accent); border-color: var(--accent); }
    .stage { position: relative; flex: 1; min-height: 240px; border: 1px solid var(--border); border-radius: 4px; overflow: hidden; }
    canvas { display: block; width: 100%; height: 100%; }
    .overlay { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 12px; font-size: 12px; color: #fff; text-align: center; background: rgba(0, 0, 0, 0.25); }
    .overlay.error { color: #fff; background: rgba(160, 0, 0, 0.45); }
    .label { position: absolute; left: 6px; bottom: 4px; font-size: 11px; color: #ccc; pointer-events: none; }
  `,
})
export class ModelPreview implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  readonly #loader = inject(ModelLoader);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  readonly source = input<PreviewSource | null>(null);
  readonly corrections = input.required<ResolvedLoadCorrections>();
  /** 開いた時点で読む(自動プレビューの設定)。偽なら「プレビュー」のボタンで読む。 */
  readonly autoLoad = input(true);
  /** 試し読みの状態(読み込みが試し読みを兼ねる)。 */
  readonly trial = output<CadTrialLoadState>();
  protected readonly state = signal<CadTrialLoadState>({ status: 'pending' });
  protected readonly edges = signal(false);
  protected readonly axes = signal(false);
  #background = 0;
  #engine: PreviewEngine | null = null;
  #abort: AbortController | null = null;
  #stopTimer: () => void = () => undefined;

  constructor() {
    afterNextRender(() => {
      try {
        this.#engine = new PreviewEngine(this.canvas().nativeElement);
      } catch {
        this.#engine = null;
      }
      if (this.autoLoad() && this.source() !== null) void this.load();
    });
    // ファイルが替わったら読み直す(差し替え)。
    effect(() => {
      const src = this.source();
      untracked(() => {
        this.#cancel();
        this.#engine?.clear();
        this.#setState({ status: 'pending' });
        if (src !== null && this.autoLoad() && this.#engine !== null) void this.load();
      });
    });
    effect(() => {
      const c = this.corrections();
      untracked(() => this.#engine?.setCorrections(c));
    });
  }

  /** 読み込む(試し読みを兼ねる)。 */
  async load(): Promise<void> {
    const src = this.source();
    const engine = this.#engine;
    if (src === null) return;
    this.#cancel();
    const abort = new AbortController();
    this.#abort = abort;
    this.#setState({ status: 'loading' });
    this.#stopTimer = startCadTrialLoadTimer(src.fileName, () => {
      abort.abort();
      this.#setState({ status: 'timeout' });
    });
    let root: Object3D;
    try {
      // 呼び手は同じバイト列を準備にも送るので、写しを渡す(詳細設計 §14.5.1)。
      root = (await this.#loader.load(fileNameExtension(src.fileName), src.bytes.slice().buffer, abort.signal, { transfer: true })).root;
    } catch (error) {
      this.#stopTimer();
      if (abort.signal.aborted || isModelLoadAborted(error)) return;
      this.#setState(cadTrialLoadFailureOf(error, 'loader'));
      return;
    }
    this.#stopTimer();
    if (abort.signal.aborted || this.#abort !== abort) {
      discardModelObject(root);
      return;
    }
    if (engine !== null) engine.setContent(root, this.corrections());
    this.#setState({ status: 'loaded', model: root });
    if (engine === null) discardModelObject(root);
  }

  /** 今の表示を 256 px 四方の PNG にする。 */
  capture(): Promise<Uint8Array | null> {
    return this.#engine?.capture() ?? Promise.resolve(null);
  }

  /** 読み込んだ中身を外して渡す(配置の直後の表示に使う)。 */
  takeContent(): Object3D | null {
    return this.#engine?.takeContent() ?? null;
  }

  protected toggleEdges(): void {
    this.edges.update((v) => !v);
    this.#engine?.setEdges(this.edges());
  }

  protected toggleAxes(): void {
    this.axes.update((v) => !v);
    this.#engine?.setAxes(this.axes());
  }

  protected toggleBackground(): void {
    this.#background = (this.#background + 1) % PREVIEW_BACKGROUNDS.length;
    this.#engine?.setBackground(PREVIEW_BACKGROUNDS[this.#background]!);
  }

  #setState(state: CadTrialLoadState): void {
    this.state.set(state);
    this.trial.emit(state);
  }

  #cancel(): void {
    this.#stopTimer();
    this.#abort?.abort();
    this.#abort = null;
  }

  ngOnDestroy(): void {
    this.#cancel();
    this.#engine?.dispose();
    this.#engine = null;
  }
}
