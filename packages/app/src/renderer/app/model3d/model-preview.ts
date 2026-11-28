// ダイアログの中のプレビュー(機能設計 §13.14.2。移植元 MM `cad/cad-model-preview.ts`、描画は view/model3d/preview-engine.ts)。
// 配置ダイアログと追加・編集ダイアログで共用する。見た目は MM のダイアログの .preview-toolbar と cad-model-preview.ts の .preview-root を写す(機能設計 §13.27.2 #33)。
// 読み込みは 3D 表示と同じ ModelLoader を通し(属性編集で変換結果を受けたときは変換せずに組み立てる)、補正の変更は読み直さずに当て直す。
// 読み込みの結果は試し読みの状態として呼び手へ渡す(検証の判定は呼び手が file-validation.ts で行う)。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, input, output, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import type { Object3D } from 'three';
import { I18nService } from '../../services/i18n.service.ts';
import { type CadTrialLoadState, cadTrialLoadFailureOf, startCadTrialLoadTimer } from '../../view/model3d/file-validation.ts';
import { fileNameExtension, occtFormatOfExtension } from '../../view/model3d/file-types.ts';
import type { ResolvedLoadCorrections } from '../../view/model3d/load-corrections.ts';
import { ModelLoader, discardModelObject, isModelLoadAborted } from '../../view/model3d/model-loader.ts';
import type { CadConvertRecord } from '../../../shared/cad-api.ts';
import type { OcctReadResult } from '../../../shared/occt-result.ts';
import { buildOcctGroup } from '../../view/model3d/occt-result-json.ts';
import { PREVIEW_BACKGROUNDS, PreviewEngine } from '../../view/model3d/preview-engine.ts';

/** プレビューに読ませるファイル。 */
export interface PreviewSource {
  readonly fileName: string;
  readonly bytes: Uint8Array;
  /** 置いてある変換結果(属性編集で版の合う <名前>.json を読めたとき。詳細設計 §67.8.2)。あれば変換せずに組み立てる。 */
  readonly converted?: OcctReadResult;
}

/** プレビューの読み込みの結果(組み立てたモデルと、変換したときだけの記録と変換結果)。 */
export interface PreviewLoaded {
  readonly root: Object3D;
  readonly convert: CadConvertRecord | null;
  readonly occtResult: unknown;
}

/**
 * プレビューの中身を読む(詳細設計 §67.8.2)。変換結果があり STEP・IGES・BREP なら ModelLoader を通さず buildOcctGroup で組み立て
 * (切り替えを通らないので札は出ず、記録と変換結果は null)、無ければ ModelLoader.load で読む。
 */
export async function loadPreviewContent(loader: Pick<ModelLoader, 'load'>, src: PreviewSource, signal: AbortSignal): Promise<PreviewLoaded> {
  const ext = fileNameExtension(src.fileName);
  const format = occtFormatOfExtension(ext);
  if (src.converted !== undefined && format !== null) return { root: buildOcctGroup(src.converted, format), convert: null, occtResult: null };
  // 呼び手は同じバイト列を準備にも送るので、写しを渡す(詳細設計 §14.5.1)。
  const loaded = await loader.load(ext, src.bytes.slice().buffer, signal, { transfer: true, label: src.fileName });
  return { root: loaded.root, convert: loaded.convert, occtResult: loaded.occtResult };
}

@Component({
  selector: 'sv-model-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- プレビューのツールバー(MM のダイアログの .preview-toolbar: エッジ表示・座標軸表示・背景色) -->
    <div class="preview-toolbar">
      <label class="check-field-inline"><input type="checkbox" data-testid="model-preview-edges" [checked]="edges()" (change)="setEdges($any($event.target).checked)" />{{ i18n.t('model3d.preview.edges') }}</label>
      <label class="check-field-inline"><input type="checkbox" data-testid="model-preview-axes" [checked]="axes()" (change)="setAxes($any($event.target).checked)" />{{ i18n.t('model3d.preview.axes') }}</label>
      <label class="color-field">{{ i18n.t('model3d.preview.background') }}<input type="color" data-testid="model-preview-background" [value]="background()" (input)="setBackground($any($event.target).value)" /></label>
    </div>
    <!-- MM cad-model-preview.ts の .preview-root -->
    <div class="preview-root">
      <canvas #canvas class="preview-canvas" data-testid="model-preview-canvas"></canvas>
      @if (source() === null) {
        <div class="preview-placeholder">{{ i18n.t('model3d.preview.placeholder') }}</div>
      } @else {
        @switch (state().status) {
          @case ('loading') {
            <div class="preview-overlay" data-testid="model-preview-loading">
              <svg class="spinner" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 11a8 8 0 1 0-2.3 6.3" /></svg>
            </div>
          }
          @case ('failed') {
            <div class="preview-overlay preview-error" data-testid="model-preview-error"><span>{{ i18n.t('model3d.preview.failed') }}</span></div>
          }
          @case ('timeout') {
            <div class="preview-overlay preview-error"><span>{{ i18n.t('model3d.preview.failed') }}</span></div>
          }
          @case ('pending') {
            @if (!autoLoad()) {
              <div class="preview-placeholder"><button type="button" class="btn btn-sm" data-testid="model-preview-load" (click)="load()">{{ i18n.t('model3d.preview.load') }}</button></div>
            }
          }
        }
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .preview-toolbar { flex: none; display: flex; align-items: center; gap: 16px; }
    .check-field-inline { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); cursor: pointer; }
    .color-field { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
    .color-field input[type='color'] { width: 28px; height: 22px; padding: 0; border: 1px solid var(--border); border-radius: 4px; background: none; cursor: pointer; }
    .preview-root { position: relative; flex: 1; min-height: 0; border-radius: 6px; overflow: hidden; background: var(--hover-bg); }
    .preview-canvas { display: block; width: 100%; height: 100%; }
    .preview-overlay { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--muted); background: color-mix(in srgb, var(--hover-bg) 70%, transparent); }
    .preview-error { padding: 0 12px; font-size: 12px; color: #d1242f; text-align: center; }
    .preview-placeholder { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--faint); font-size: 12px; background: var(--hover-bg); }
    .spinner { width: 24px; height: 24px; animation: preview-spin 0.8s linear infinite; }
    @keyframes preview-spin { to { transform: rotate(360deg); } }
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
  /** 座標軸の既定は ON、背景色の既定は #4d4d4d(MM `previewShowAxes`・`previewBackgroundColor`)。 */
  protected readonly axes = signal(true);
  protected readonly background = signal<string>(PREVIEW_BACKGROUNDS[0]);
  /** 直前の読み込みの変換の記録(STEP・IGES・BREP だけ。配置ダイアログの変換の行に出す。詳細設計 §67.8.2)。 */
  readonly convert = signal<CadConvertRecord | null>(null);
  /** 直前の読み込みの変換結果(STEP・IGES・BREP だけ。置いたときに変換結果として置く。機能設計 §13.23)。 */
  occtResult: unknown = null;
  /** 読み込み済み(呼び手のアイコンの選択の可否に使う)。 */
  readonly loaded = computed(() => this.state().status === 'loaded');
  #engine: PreviewEngine | null = null;
  #abort: AbortController | null = null;
  #stopTimer: () => void = () => undefined;

  constructor() {
    afterNextRender(() => {
      try {
        this.#engine = new PreviewEngine(this.canvas().nativeElement);
        this.#engine.setAxes(this.axes());
        this.#engine.setBackground(this.background());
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
    this.convert.set(null);
    this.occtResult = null;
    this.#stopTimer = startCadTrialLoadTimer(src.fileName, () => {
      abort.abort();
      this.#setState({ status: 'timeout' });
    });
    let root: Object3D;
    try {
      const loaded = await loadPreviewContent(this.#loader, src, abort.signal);
      root = loaded.root;
      this.convert.set(loaded.convert);
      this.occtResult = loaded.occtResult;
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

  protected setEdges(show: boolean): void {
    this.edges.set(show);
    this.#engine?.setEdges(show);
  }

  protected setAxes(show: boolean): void {
    this.axes.set(show);
    this.#engine?.setAxes(show);
  }

  protected setBackground(color: string): void {
    this.background.set(color);
    this.#engine?.setBackground(color);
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
