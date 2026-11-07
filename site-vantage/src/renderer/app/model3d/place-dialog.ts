// 配置ダイアログと属性編集(機能設計 §13.12.1・§13.12.2。移植元 MM `cad/load-cad-model-dialog.ts` からカテゴリ・グループ・cad-draw を除いた)。
// 見た目は MM の見出しの行(題・キャンセル・確定)・4 節(基本情報・読込情報・変換・アイコン)・2 列の CSS を写す(機能設計 §13.27.2 #25)。左に入力、右にプレビュー。ローカルのファイルはヘッダ検査を開いた時点で行い、試し読みはプレビューの読み込みで兼ねる。
// 自動プレビューが OFF のまま読込を押したら、画面に出さない試し読みをしてから置く(REQ-100)。試し読みのモデルは捨てずに置いた後の表示に使う(詳細設計 §67.6)。
// 読込で記録の中身を組み、置く処理(PlacementCatalogService.place)へ渡して閉じる。進みは 3D 表示の処理中の札が出す。
// 型 draw は 3D 表示で描いた描画モデル(詳細設計 §69.8): 題「描画モデル作成」・確定「作成」、位置・補正の節とファイルの検証を出さず、描いた位置と向きで置く。
import { ModelPhysicsService } from '../../services/model-physics.service.ts';
import type { DropHint } from '../../physics/surface-normal.ts';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import type { Object3D } from 'three';
import { type FileRefDto, MODEL3D_LIMITS, type PlacementAttribute, type PlacementInput, type Point3, type Quaternion4 } from '../../../shared/model3d-api.ts';
import type { OcctReadResult } from '../../../shared/occt-result.ts';
import { I18nService } from '../../services/i18n.service.ts';
import type { LibraryItemView } from '../../services/library-catalog.service.ts';
import { type AdoptedConvert, FILE_NAME_ATTRIBUTE, ModelLoadService, SOURCE_LIBRARY_ATTRIBUTE, convertedName, isConvertible, sibling } from '../../services/model-load.service.ts';
import type { CadConvertRecord } from '../../../shared/cad-api.ts';
import { Model3dBusyService } from '../../services/model3d-busy.service.ts';
import { type SceneRow, attributeOf } from '../../services/model3d-scene.service.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import { storageErrorKey } from '../../services/notice.service.ts';
import { type PlaceRequest, PlacementCatalogService } from '../../services/placement-catalog.service.ts';
import { SettingsService } from '../../services/settings.service.ts';
import { type CadHeaderState, type CadTrialLoadState, type CadValidationMessage, cadTrialLoadFailureOf, checkCadFileHeader, judgeCadFileValidation } from '../../view/model3d/file-validation.ts';
import { fileNameExtension, modelExtensionOf } from '../../view/model3d/file-types.ts';
import { LEGACY_Y_UP_EXTENSIONS, type ResolvedLoadCorrections, libraryItemYUpToZUp, resolveLoadCorrections } from '../../view/model3d/load-corrections.ts';
import { ModelLoader, type ModelLoadResult, discardModelObject } from '../../view/model3d/model-loader.ts';
import { usableOcctResult } from '../../view/model3d/occt-result-json.ts';
import { ORIGIN_CORRECTIONS, type OriginCorrectionChoice, normalizeOriginCorrectionChoice, toOriginCorrectionAttribute } from '../../view/model3d/origin-correction.ts';
import { extractUrdfAttributes } from '../../view/model3d/urdf-extract.ts';
import { ModelPreview, type PreviewSource } from './model-preview.ts';

/** 配置ダイアログを開く要求(メニュー・ドロップ・属性編集)。 */
export type PlaceDialogRequest =
  | { readonly type: 'local'; readonly file: File; readonly position: Point3; readonly hint?: DropHint }
  | { readonly type: 'library'; readonly item: LibraryItemView; readonly position: Point3; readonly hint?: DropHint }
  | { readonly type: 'edit'; readonly row: SceneRow; readonly handle: number }
  /** 描画モデル(詳細設計 §69.8)。submitted は作成を押した時に呼ぶ(描画を終える)。 */
  | { readonly type: 'draw'; readonly file: File; readonly position: Point3; readonly quaternion: Quaternion4; readonly title: string; readonly memo: string; readonly submitted?: () => void };

/** 配置の記録の印(MM `CAD_POI_ATTRIBUTE` と同じ名前と値)。 */
const CAD_POI_ATTRIBUTE = 'RvcPoiModel';
const CAD_POI_ATTRIBUTE_VALUE = 'mmview';

/** ファイルの選択の拒み(機能設計 §13.11.1): 対象外の拡張子か 1 GiB を超える。受けるなら null。 */
export function rejectPickedModelFile(file: Pick<File, 'name' | 'size'>): 'unsupportedFile' | 'fileTooLarge' | null {
  if (modelExtensionOf(fileNameExtension(file.name)) === null) return 'unsupportedFile';
  if (file.size > MODEL3D_LIMITS.fileBytes) return 'fileTooLarge';
  return null;
}

/** 拡張子を除いたファイル名(タイトルの補い)。 */
export function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '');
}

/** 大きさの表示(MB は 1,048,576 バイト・小数 1 桁)。 */
export function formatSize(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 試し読みで組み立てたモデルと、その変換の結果と記録(詳細設計 §67.6)。 */
export interface TrialModel<T = Object3D> {
  readonly root: T;
  readonly occtResult: unknown;
  readonly convert: CadConvertRecord | null;
}

/**
 * 試し読みのモデルの持ち主(詳細設計 §67.6)。「置くときに渡す」(take)か「捨てる」(drop)のどちらかを一度だけ行う。
 * 持ち直すときは前のモデルを捨てる。
 */
export class TrialModelHolder<T = Object3D> {
  readonly #discard: (root: T) => void;
  #held: TrialModel<T> | null = null;

  constructor(discard: (root: T) => void) {
    this.#discard = discard;
  }

  get held(): boolean {
    return this.#held !== null;
  }

  hold(model: TrialModel<T>): void {
    this.drop();
    this.#held = model;
  }

  /** 置くときに渡す(持ち主から外す)。持っていなければ null。 */
  take(): TrialModel<T> | null {
    const m = this.#held;
    this.#held = null;
    return m;
  }

  /** 捨てる。持っていなければ何もしない。 */
  drop(): void {
    const m = this.take();
    if (m !== null) this.#discard(m.root);
  }
}

/**
 * 画面に出さない試し読み(詳細設計 §67.6)。ModelLoader で読み、judge(試し読みの状態を写して判定する)が真ならモデルを holder に持たせて
 * 置くときに渡し、偽なら捨てる。読めなければ ModelLoader の例外をそのまま投げる(呼び手が試し読みの失敗に写す)。
 */
export async function trialLoadModel(loader: Pick<ModelLoader, 'load'>, fileName: string, bytes: Uint8Array, signal: AbortSignal, holder: TrialModelHolder<Object3D>, judge: (loaded: ModelLoadResult) => boolean): Promise<boolean> {
  const loaded = await loader.load(fileNameExtension(fileName), bytes.slice().buffer, signal, { transfer: true, label: fileName });
  holder.hold({ root: loaded.root, occtResult: loaded.occtResult, convert: loaded.convert });
  const passed = judge(loaded);
  if (!passed) holder.drop();
  return passed;
}

/**
 * 置くときに渡すモデルを決める(詳細設計 §67.6)。プレビューの中身があればプレビューを優先して試し読みのモデルを捨て、
 * 無ければ試し読みのモデルを渡す。どちらも無ければ null(置いた後の表示の読み込みに任せる)。
 */
export function chooseLoadedModel<T>(preview: { readonly object: T | null; readonly occtResult: unknown; readonly convert: CadConvertRecord | null } | null, trial: TrialModelHolder<T>): { readonly object: T; readonly converted: AdoptedConvert } | null {
  if (preview !== null && preview.object !== null) {
    trial.drop();
    return { object: preview.object, converted: { occtResult: preview.occtResult, convert: preview.convert } };
  }
  const held = trial.take();
  return held === null ? null : { object: held.root, converted: { occtResult: held.occtResult, convert: held.convert } };
}

/**
 * 属性編集のプレビューの元(詳細設計 §67.8.2)。refs の順に最初に読めた置き場のファイルを返し、STEP・IGES・BREP なら同じ置き場の
 * 兄弟 <名前>.json を読んで、元のファイルの版と合えば変換結果を添える。無い・読めない・形が違う・版が違うなら null。どこも読めなければ null。
 */
export async function readEditSource(storage: Pick<Model3dStorageService, 'readFile'>, refs: readonly FileRefDto[], fileName: string): Promise<{ readonly bytes: Uint8Array; readonly converted: OcctReadResult | null } | null> {
  for (const ref of refs) {
    const read = await storage.readFile(ref);
    if (!read.ok) continue;
    let converted: OcctReadResult | null = null;
    if (isConvertible(fileName)) {
      const json = await storage.readFile(sibling(ref, convertedName(fileName)));
      if (json.ok) converted = usableOcctResult(json.value.bytes, read.value.version);
    }
    return { bytes: read.value.bytes, converted };
  }
  return null;
}

const SWITCHES = { headerCheck: true, trialLoadBlock: { glb: true, fbx: true, dae: true, other: true } } as const;
type IconChoice = 'default' | 'thumbnail' | 'capture';

@Component({
  selector: 'sv-place-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ModelPreview],
  host: { '(document:keydown.escape)': 'closed.emit()' },
  template: `
    @let req = request();
    <div class="modal-backdrop" (pointerdown)="closed.emit()"></div>
    <div class="modal modal-wide" role="dialog" aria-modal="true" data-testid="place-dialog">
      <!-- 見出しの行(MM load-cad-model-dialog.ts の .dialog-header: 題・キャンセル・確定) -->
      <header class="dialog-header">
        <h3 class="dialog-title" data-testid="place-dialog-title">{{ dialogTitle() }}</h3>
        <div class="spacer"></div>
        <button type="button" class="btn" data-testid="place-cancel" (click)="closed.emit()">{{ i18n.t('dialog.cancel') }}</button>
        <button type="button" class="btn btn-primary" data-testid="place-submit" [attr.aria-disabled]="!canSubmit() || null" (click)="submit()">{{ submitLabel() }}</button>
      </header>
      <div class="dialog-columns">
        <div class="dialog-body form-column">
          <section class="section">
            <h4 class="section-title">{{ i18n.t('model3d.place.sectionBasic') }}</h4>
            <p class="section-desc">{{ i18n.t('model3d.place.sectionBasicDesc') }}</p>
            <div class="section-fields">
              <label class="field">
                {{ i18n.t('model3d.place.titleLabel') }}
                <input type="text" data-testid="place-title" [value]="title()" (input)="title.set($any($event.target).value)" />
              </label>
              <div class="field">
                {{ i18n.t('model3d.place.file') }}
                <span class="current-file" data-testid="place-file">{{ fileLabel() }}</span>
              </div>
              <label class="field">
                {{ i18n.t('model3d.place.memo') }}
                <textarea rows="3" data-testid="place-memo" [value]="memo()" (input)="memo.set($any($event.target).value)"></textarea>
              </label>
            </div>
          </section>
          @if (req.type !== 'edit' && req.type !== 'draw') {
            <section class="section">
              <h4 class="section-title">{{ i18n.t('model3d.place.sectionLoad') }}</h4>
              <p class="section-desc">{{ i18n.t('model3d.place.sectionLoadDesc') }}</p>
              <div class="section-fields">
                <div class="field">
                  {{ i18n.t('model3d.place.position') }}
                  <div class="coords">
                    @for (a of axes; track a) {
                      <label class="coord">{{ a.toUpperCase() }}:<input type="number" step="0.01" [attr.data-testid]="'place-pos-' + a" [value]="position()[a]" (change)="setPosition(a, $event)" /></label>
                    }
                  </div>
                </div>
              </div>
            </section>
          }
          @if (req.type !== 'draw') {
          <section class="section">
            <h4 class="section-title">{{ i18n.t('model3d.place.sectionTransform') }}</h4>
            <p class="section-desc">{{ i18n.t('model3d.place.sectionTransformDesc') }}</p>
            <div class="section-fields">
              <label class="check-field"><input type="checkbox" data-testid="place-yup" [checked]="yUp()" (change)="yUp.set($any($event.target).checked)" />{{ i18n.t('model3d.place.yUp') }}</label>
              <label class="field">
                {{ i18n.t('model3d.place.origin') }}
                <select data-testid="place-origin" (change)="origin.set($any($event.target).value)">
                  @for (o of origins; track o.choice) {
                    <option [value]="o.choice" [selected]="origin() === o.choice">{{ i18n.t(o.labelKey) }}</option>
                  }
                </select>
              </label>
              @if (cadConvert(); as c) {
                <div class="field" data-testid="attr-cad-convert">{{ i18n.t('cadConvert.attr', { method: i18n.t('cadConvert.method.' + c.method), time: (c.ms / 1000).toFixed(1) }) }}</div>
              }
            </div>
          </section>
          }
          <section class="section">
            <h4 class="section-title">{{ i18n.t('model3d.place.sectionIcon') }}</h4>
            <p class="section-desc">{{ i18n.t('model3d.place.sectionIconDesc') }}</p>
            <div class="section-fields">
              <label class="check-field icon-choice"><input type="radio" name="sv-place-icon" data-testid="place-icon-default" [checked]="icon() === 'default'" (change)="selectIcon('default')" />{{ i18n.t(req.type === 'edit' ? 'model3d.place.iconKeep' : 'model3d.place.iconDefault') }}</label>
              @if (thumbnailName() !== null) {
                <label class="check-field icon-choice"><input type="radio" name="sv-place-icon" data-testid="place-icon-thumbnail" [checked]="icon() === 'thumbnail'" (change)="selectIcon('thumbnail')" />{{ i18n.t('model3d.place.iconThumbnail') }}</label>
              }
              <label class="check-field icon-choice"><input type="radio" name="sv-place-icon" data-testid="place-icon-capture" [checked]="icon() === 'capture'" [disabled]="!previewLoaded()" (change)="selectIcon('capture')" />{{ i18n.t('model3d.place.iconCapture') }}</label>
              @if (!previewLoaded()) {
                <div class="icon-hint">{{ i18n.t('model3d.place.iconNotReady') }}</div>
              }
              @if (icon() === 'capture') {
                <div class="icon-capture">
                  @if (capturedUrl(); as url) {
                    <img class="icon-sample icon-sample-captured" data-testid="place-icon-sample" [src]="url" alt="" />
                  }
                  <button type="button" class="btn btn-sm" data-testid="place-icon-recapture" [attr.aria-disabled]="!previewLoaded() || running() || null" (click)="recapture()">{{ i18n.t('model3d.place.iconRecapture') }}</button>
                </div>
              }
            </div>
          </section>
          @if (req.type === 'edit' && req.row.dirty) {
            <div class="error-text">{{ i18n.t('model3d.place.saveFirst') }}</div>
          }
          @if (validation(); as v) {
            <div class="validation-message" data-testid="place-validation">
              <div [class]="v.error ? 'error-text' : 'validation-text'">{{ text(v.message) }}</div>
              @if (v.message.description) {
                <div class="error-text validation-desc">{{ describe(v.message) }}</div>
              }
            </div>
          } @else if (validated()) {
            <div class="validation-text" data-testid="place-validation">{{ i18n.t('model3d.place.validated') }}</div>
          }
          @if (sourceError(); as e) {
            <div class="error-text">{{ i18n.t(e) }}</div>
          }
          @if (submitError(); as e) {
            <div class="error-text" data-testid="place-error">{{ i18n.t(e) }}</div>
          }
        </div>
        <div class="preview-column">
          <sv-model-preview class="big-preview" [source]="previewSource()" [corrections]="corrections()" [autoLoad]="autoPreview()" (trial)="trial.set($event)" />
        </div>
      </div>
    </div>
  `,
  styles: `
    /* MM load-cad-model-dialog.ts の styles を写す */
    .modal-wide { width: 900px; max-width: calc(100vw - 32px); max-height: 90vh; }
    .dialog-header { display: flex; align-items: center; gap: 8px; padding-bottom: 8px; margin-bottom: 10px; border-bottom: 1px solid var(--border); }
    .dialog-title { margin: 0; font-size: 15px; font-weight: 600; }
    .spacer { flex: 1; }
    .dialog-columns { display: flex; gap: 20px; align-items: stretch; overflow: hidden; max-height: calc(90vh - 70px); }
    .form-column { flex: 0 0 420px; min-width: 0; overflow-y: auto; padding-right: 4px; }
    .preview-column { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; height: 480px; }
    .big-preview { flex: 1; min-height: 0; }
    .dialog-body { display: flex; flex-direction: column; gap: 8px; }
    .section { display: flex; flex-direction: column; }
    .section-title { margin: 0 0 6px; font-size: 13px; }
    .section-desc { margin: 0 0 8px; font-size: 11px; color: var(--muted); }
    .section-fields { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
    .field input[type='text'], .field input[type='number'], .field select, .field textarea { padding: 6px 8px; font-size: 13px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--border); border-radius: 4px; font-family: inherit; }
    .field textarea { resize: vertical; }
    .current-file { font-size: 12px; color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .coords { display: flex; gap: 12px; }
    .coord { display: flex; align-items: center; gap: 4px; font-size: 12px; }
    .coord input { width: 100px; padding: 5px 7px; font-size: 12px; text-align: right; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--border); border-radius: 4px; }
    .check-field { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); cursor: pointer; }
    .check-field input[type='checkbox'] { width: 16px; height: 16px; accent-color: #f0883e; }
    .validation-text { margin-top: 8px; font-size: 12px; color: var(--muted); }
    .error-text { margin-top: 8px; font-size: 12px; color: #d1242f; }
    .error-text.validation-desc { margin-top: 2px; }
    .icon-sample { width: 24px; height: 24px; object-fit: contain; flex: none; }
    .icon-sample-captured { width: 48px; height: 48px; background: var(--hover-bg); border-radius: 4px; }
    .icon-hint { margin: -4px 0 0 22px; font-size: 11px; color: var(--muted); }
    .icon-capture { display: flex; align-items: center; gap: 8px; margin-left: 22px; }
    .btn[aria-disabled='true'] { opacity: 0.5; cursor: default; }
    .btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
    .btn-primary:focus-visible { box-shadow: inset 0 0 0 2px var(--surface); }
  `,
})
export class PlaceDialog {
  protected readonly i18n = inject(I18nService);
  readonly #storage = inject(Model3dStorageService);
  readonly #catalog = inject(PlacementCatalogService);
  readonly #busy = inject(Model3dBusyService);
  readonly #loader = inject(ModelLoader);
  readonly #settings = inject(SettingsService);
  /** 属性編集の変換の記録の元(詳細設計 §67.8.2)。無ければ行を出さない。 */
  readonly #loads = inject(ModelLoadService, { optional: true });
  /** 簡易物理(詳細設計 §65.15.1)。無ければ落とさない。 */
  readonly #physics = inject(ModelPhysicsService, { optional: true });
  private readonly preview = viewChild(ModelPreview);
  readonly request = input.required<PlaceDialogRequest>();
  readonly closed = output();

  protected readonly axes = ['x', 'y', 'z'] as const;
  protected readonly origins = ORIGIN_CORRECTIONS;
  protected readonly title = signal('');
  protected readonly memo = signal('');
  protected readonly position = signal<Point3>({ x: 0, y: 0, z: 0 });
  protected readonly yUp = signal(false);
  protected readonly origin = signal<OriginCorrectionChoice>('none');
  protected readonly icon = signal<IconChoice>('default');
  protected readonly bytes = signal<Uint8Array | null>(null);
  protected readonly header = signal<CadHeaderState>({ status: 'passed' });
  protected readonly trial = signal<CadTrialLoadState>({ status: 'pending' });
  protected readonly sourceError = signal<string | null>(null);
  protected readonly submitError = signal<string | null>(null);
  protected readonly running = signal(false);
  protected readonly autoPreview = computed(() => this.#settings.settings().model3d.autoPreview);
  /** プレビューを読み終えた(「プレビューをアイコンにする」を選べる。MM `previewLoaded`)。 */
  protected readonly previewLoaded = computed(() => this.preview()?.loaded() ?? false);
  /** 「プレビューをアイコンにする」で撮った絵(MM `capturedIcon`)。 */
  protected readonly captured = signal<Uint8Array | null>(null);
  protected readonly capturedUrl = signal<string | null>(null);
  /** 画面に出さない試し読みで受けた変換の記録。 */
  readonly #trialConvert = signal<CadConvertRecord | null>(null);
  /** 試し読みで組み立てたモデル(置くときに渡すか捨てる。詳細設計 §67.6)。 */
  readonly #trialModel = new TrialModelHolder<Object3D>(discardModelObject);
  /** 属性編集で読めた変換結果(プレビューを変換せずに組み立てる。詳細設計 §67.8.2)。 */
  readonly #editConverted = signal<OcctReadResult | null>(null);
  /**
   * 「CADモデル変換」の節の変換の行(詳細設計 §67.8.2)。属性編集はこのセッションで表示したときの記録(convertOf)、
   * 配置はこのダイアログの読み込み(プレビューか試し読み)で受けた記録。null なら行を出さない。
   */
  protected readonly cadConvert = computed<CadConvertRecord | null>(() => {
    const r = this.request();
    if (r.type === 'edit') return this.#loads?.convertOf(r.row.id) ?? null;
    return this.preview()?.convert() ?? this.#trialConvert();
  });
  protected readonly dialogTitle = computed(() => {
    const r = this.request();
    if (r.type === 'edit') return this.i18n.t('model3d.place.editTitle');
    if (r.type === 'draw') return this.i18n.t('model3dDraw.save.dialogTitle');
    if (r.type === 'library') return this.i18n.t('model3d.place.titleFromLibrary', { name: r.item.content.title || r.item.content.fileName });
    return this.i18n.t('model3d.place.title');
  });
  protected readonly submitLabel = computed(() => {
    const r = this.request();
    if (this.running()) return this.i18n.t(r.type === 'edit' ? 'model3d.place.saving' : 'model3d.place.loading');
    if (r.type === 'edit') return this.i18n.t('model3d.place.ok');
    if (r.type === 'draw') return this.i18n.t('model3dDraw.save.submit');
    return this.i18n.t(r.type === 'library' ? 'model3d.place.add' : 'model3d.place.submit');
  });

  protected readonly fileName = computed(() => {
    const r = this.request();
    if (r.type === 'local' || r.type === 'draw') return r.file.name;
    if (r.type === 'library') return r.item.content.fileName;
    return attributeOf(r.row.working, FILE_NAME_ATTRIBUTE) ?? '';
  });
  protected readonly fileLabel = computed(() => {
    const r = this.request();
    if (r.type === 'local' || r.type === 'draw') return `${r.file.name}(${formatSize(r.file.size)})`;
    if (r.type === 'library') return r.item.content.title;
    return this.fileName();
  });
  protected readonly thumbnailName = computed(() => {
    const r = this.request();
    return r.type === 'library' ? r.item.content.thumbnailFileName : null;
  });
  protected readonly previewSource = computed<PreviewSource | null>(() => {
    const b = this.bytes();
    if (b === null) return null;
    const converted = this.#editConverted();
    return converted === null ? { fileName: this.fileName(), bytes: b } : { fileName: this.fileName(), bytes: b, converted };
  });
  protected readonly corrections = computed<ResolvedLoadCorrections>(() => {
    const r = this.request();
    const leftToRight = r.type === 'edit' && attributeOf(r.row.working, 'mmviewLeftToRight') === 'True';
    return { leftToRight, upCorrection: this.yUp() ? 'y-up' : 'none', originCorrection: toOriginCorrectionAttribute(this.origin()) };
  });
  /** 検証(ローカルのファイルだけ。規則と文言は model3d-library の登録前の検証と同じ)。 */
  readonly #judgement = computed(() => (this.request().type === 'local' ? judgeCadFileValidation({ fileName: this.fileName(), header: this.header(), trialLoad: this.trial(), switches: SWITCHES }) : null));
  protected readonly validation = computed(() => {
    const j = this.#judgement();
    if (j === null || j.message === null) return null;
    return { message: j.message, error: j.stage === 'headerInvalid' || j.stage === 'trialLoadFailed' };
  });
  protected readonly validated = computed(() => this.#judgement()?.stage === 'passed');
  protected readonly canSubmit = computed(() => {
    const r = this.request();
    if (this.running() || this.title().trim() === '' || ((r.type === 'local' || r.type === 'draw') && this.bytes() === null)) return false;
    if (r.type === 'edit') return !r.row.dirty && this.#busy.canWrite();
    const j = this.#judgement();
    if (j === null) return true;
    // 試し読みを待っているだけなら押せる(押した時点で画面に出さない試し読みをする)。
    return j.stage === 'passed' || (j.stage === 'validating' && this.header().status === 'passed' && this.trial().status === 'pending');
  });

  constructor() {
    effect(() => {
      const r = this.request();
      untracked(() => void this.#open(r));
    });
    // 撮ったあとにプレビューが外れたら(ファイルの読み直し)、撮った絵を捨てる。
    effect(() => {
      if (!this.previewLoaded()) untracked(() => this.#setCaptured(null));
    });
    inject(DestroyRef).onDestroy(() => {
      this.#setCaptured(null);
      // 置かずに閉じた: 試し読みのモデルを捨てる(置いたときは渡し済みで何もしない)。
      this.#trialModel.drop();
    });
  }

  #setCaptured(png: Uint8Array | null): void {
    const old = this.capturedUrl();
    if (old !== null) URL.revokeObjectURL(old);
    this.captured.set(png);
    this.capturedUrl.set(png === null ? null : URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' })));
  }

  /** アイコンの選択。「プレビューをアイコンにする」は選んだ時点で今の表示を撮る(MM `selectIconChoice`)。 */
  protected selectIcon(choice: IconChoice): void {
    this.icon.set(choice);
    if (choice === 'capture' && this.captured() === null) void this.recapture();
  }

  /** 今の表示で撮り直す。 */
  protected async recapture(): Promise<void> {
    if (!this.previewLoaded() || this.running()) return;
    this.#setCaptured((await this.preview()?.capture()) ?? null);
  }

  /** 確定で使うアイコンの絵(撮っていなければ今撮る)。 */
  async #capturedIcon(): Promise<Uint8Array | null> {
    return this.captured() ?? (await this.preview()?.capture()) ?? null;
  }

  async #open(r: PlaceDialogRequest): Promise<void> {
    this.submitError.set(null);
    this.sourceError.set(null);
    this.#setCaptured(null);
    // ファイルを替えて読み直す: 前の試し読みのモデルを捨てる。
    this.#trialModel.drop();
    this.#editConverted.set(null);
    this.trial.set({ status: 'pending' });
    if (r.type === 'local') {
      const ext = fileNameExtension(r.file.name);
      this.title.set(baseName(r.file.name));
      this.memo.set('');
      this.position.set(r.position);
      this.yUp.set(LEGACY_Y_UP_EXTENSIONS.includes(ext));
      this.origin.set('none');
      this.icon.set('default');
      this.header.set({ status: 'checking' });
      const checked = await checkCadFileHeader(r.file);
      this.header.set(checked.ok ? { status: 'passed' } : { status: 'failed', format: checked.format });
      if (!checked.ok) return;
      this.bytes.set(new Uint8Array(await r.file.arrayBuffer()));
      return;
    }
    if (r.type === 'draw') {
      // 描画モデル: ヘッダの検査も補正もかけず、描いた位置と向きのまま置く(詳細設計 §69.8)。
      this.title.set(r.title);
      this.memo.set(r.memo);
      this.position.set(r.position);
      this.yUp.set(false);
      this.origin.set('none');
      this.icon.set('default');
      this.header.set({ status: 'passed' });
      this.bytes.set(new Uint8Array(await r.file.arrayBuffer()));
      return;
    }
    if (r.type === 'library') {
      const item = r.item.content;
      this.title.set(item.title);
      this.memo.set(item.title);
      this.position.set(r.position);
      this.yUp.set(libraryItemYUpToZUp(item));
      this.origin.set(normalizeOriginCorrectionChoice(item.boundingBoxOriginCorrectionType));
      this.icon.set(item.thumbnailFileName !== null ? 'thumbnail' : 'default');
      const read = await this.#storage.readFile({ area: 'library', itemId: r.item.id, name: item.fileName });
      if (read.ok) this.bytes.set(read.value.bytes);
      else this.sourceError.set(storageErrorKey(read.error) ?? 'model3d.errors.failed');
      return;
    }
    // 属性編集: 保存先のファイルを読んでプレビューする(読めなくても編集できる)。
    const w = r.row.working;
    const attrs = Object.fromEntries(w.attributes.map((a) => [a.name, a.value]));
    const c = resolveLoadCorrections(attrs, this.fileName());
    this.title.set(w.title);
    this.memo.set(w.description);
    this.yUp.set(c.upCorrection === 'y-up');
    this.origin.set(c.originCorrection === 'smallest-xyz' ? 'min' : c.originCorrection);
    this.icon.set('default');
    const refs = [{ area: 'placementModel' as const, handle: r.handle, id: r.row.id, name: this.fileName() }];
    const itemId = attributeOf(w, SOURCE_LIBRARY_ATTRIBUTE);
    const source = await readEditSource(this.#storage, itemId === undefined ? refs : [...refs, { area: 'library' as const, itemId, name: this.fileName() }], this.fileName());
    if (source === null) {
      this.sourceError.set('model3d.place.previewUnavailable');
      return;
    }
    // 版の合う変換結果があればプレビューは変換せずに組み立てる(詳細設計 §67.8.2)。
    this.#editConverted.set(source.converted);
    this.bytes.set(source.bytes);
  }

  protected setPosition(axis: 'x' | 'y' | 'z', e: Event): void {
    const el = e.target as HTMLInputElement;
    const v = Number(el.value);
    if (el.value.trim() === '' || !Number.isFinite(v) || Math.abs(v) > MODEL3D_LIMITS.positionAbs) {
      el.value = `${this.position()[axis]}`;
      return;
    }
    this.position.update((p) => ({ ...p, [axis]: v }));
  }

  protected text(m: CadValidationMessage): string {
    return this.i18n.t(m.key, m.params ?? {});
  }

  protected describe(m: CadValidationMessage): string {
    const d = m.description;
    if (d === undefined) return '';
    const detail = typeof d.detail === 'string' ? d.detail : this.i18n.t(d.detail.key, d.detail.params ?? {});
    return this.i18n.t(d.key, d.fileName === undefined ? { detail } : { fileName: d.fileName, detail });
  }

  /** 画面に出さない試し読み(自動プレビューが OFF のまま読込を押したとき)。通れば真。 */
  async #trialLoad(bytes: Uint8Array): Promise<boolean> {
    const abort = new AbortController();
    try {
      // 通ったモデルは置くときに渡す(置いた後の表示に使い、変換し直さない。詳細設計 §67.6)。通らなければ捨てる。
      return await trialLoadModel(this.#loader, this.fileName(), bytes, abort.signal, this.#trialModel, ({ root, convert }) => {
        this.#trialConvert.set(convert);
        this.trial.set({ status: 'loaded', model: root });
        return this.#judgement()?.stage === 'passed';
      });
    } catch (error) {
      this.trial.set(cadTrialLoadFailureOf(error, 'loader'));
      return false;
    }
  }

  protected async submit(): Promise<void> {
    if (!this.canSubmit()) return;
    const r = this.request();
    this.running.set(true);
    try {
      if (r.type === 'edit') await this.#submitEdit(r.row);
      else await this.#submitPlace(r);
    } finally {
      this.running.set(false);
    }
  }

  async #submitPlace(r: Extract<PlaceDialogRequest, { type: 'local' | 'library' | 'draw' }>): Promise<void> {
    const bytes = this.bytes();
    if ((r.type === 'local' || r.type === 'draw') && bytes === null) return;
    if (r.type === 'local' && bytes !== null && this.trial().status === 'pending' && !(await this.#trialLoad(bytes))) return;
    const c = this.corrections();
    const attributes: Record<string, string> = {};
    // 可動モデルの補助属性は配置の属性より先に置く(配置の属性が後勝ち。MM と同じ)。
    if (bytes !== null && fileNameExtension(this.fileName()) === 'zip') {
      const urdf = extractUrdfAttributes(bytes);
      if (urdf.kind === 'attributes') Object.assign(attributes, urdf.attributes);
    }
    Object.assign(attributes, {
      [CAD_POI_ATTRIBUTE]: CAD_POI_ATTRIBUTE_VALUE,
      mmviewScaleX: '1.0',
      mmviewScaleY: '1.0',
      mmviewScaleZ: '1.0',
      mmviewSourceType: r.type === 'local' ? 'upload' : r.type === 'draw' ? 'draw' : 'library',
      ...(r.type === 'library' ? { [SOURCE_LIBRARY_ATTRIBUTE]: r.item.id } : {}),
      mmviewLeftToRight: c.leftToRight ? 'True' : 'False',
      mmviewUpCorrection: c.upCorrection,
      mmviewOriginCorrection: c.originCorrection,
    });
    const content: PlacementInput = {
      title: this.title().trim(),
      description: this.memo(),
      position: this.position(),
      quaternion: r.type === 'draw' ? r.quaternion : { x: 0, y: 0, z: 0, w: 1 },
      attributes: Object.entries(attributes).map(([name, value]): PlacementAttribute => ({ name, value })),
      held: {},
    };
    let icon: PlaceRequest['icon'] = null;
    const choice = this.icon();
    if (choice === 'capture') {
      const png = await this.#capturedIcon();
      icon = png === null ? null : { type: 'bytes', bytes: png };
    } else if (choice === 'thumbnail' && r.type === 'library' && r.item.content.thumbnailFileName !== null) {
      icon = { type: 'copy', from: { area: 'library', itemId: r.item.id, name: r.item.content.thumbnailFileName } };
    }
    // 置いた直後の表示はダイアログが組み立てたオブジェクト(プレビューの中身、無ければ試し読みのモデル)を使う(保存先から読み直さない。
    // 機能設計 §13.20.1)。そのオブジェクトを作った変換の結果と記録も渡す(属性編集の変換の行と変換結果の書き。詳細設計 §67.6・§67.8.2)。
    const preview = this.preview();
    const shown = this.trial().status === 'loaded' && preview !== undefined ? { object: preview.takeContent(), occtResult: preview.occtResult, convert: preview.convert() } : null;
    const chosen = chooseLoadedModel(shown, this.#trialModel);
    const object = chosen?.object;
    const converted = chosen?.converted;
    const source: PlaceRequest['source'] = r.type === 'local' || r.type === 'draw' ? { type: 'local', name: r.file.name, bytes: bytes ?? new Uint8Array() } : { type: 'library', itemId: r.item.id, fileName: r.item.content.fileName, ...(r.item.content.files === undefined ? {} : { files: r.item.content.files }) };
    const placed = this.#catalog.place({ content, source, icon, ...(object === undefined ? {} : { object }), ...(converted === undefined ? {} : { converted }) });
    // 描画モデルは作成を押した時点で描画を終える(詳細設計 §69.8)。簡易物理の落としはしない。
    if (r.type === 'draw') {
      r.submitted?.();
      this.closed.emit();
      return;
    }
    // 簡易物理: 置いた行の ID が返ったら手がかりを待ちに積む。位置の欄を変えていれば法線を外して上向きとして扱う(詳細設計 §65.15.1)。
    const hint = r.hint;
    const physics = this.#physics;
    if (hint !== undefined && physics !== null) {
      const p = this.position();
      const moved = p.x !== r.position.x || p.y !== r.position.y || p.z !== r.position.z;
      void placed.then((res) => {
        if (res.ok) physics.queueDrop(res.value, moved ? { ...hint, point: [p.x, p.y, p.z], normal: null } : hint);
      });
    }
    this.closed.emit();
  }

  async #submitEdit(row: SceneRow): Promise<void> {
    const c = this.corrections();
    let icon: Uint8Array | undefined;
    if (this.icon() === 'capture') icon = (await this.#capturedIcon()) ?? undefined;
    const result = await this.#catalog.editAttributes(row.id, {
      title: this.title().trim(),
      description: this.memo(),
      attributes: { mmviewUpCorrection: c.upCorrection, mmviewOriginCorrection: c.originCorrection, mmviewYUpToZUp: null, mmviewBoundingBoxOriginCorrectionType: null },
      ...(icon === undefined ? {} : { icon }),
    });
    if (result.ok) this.closed.emit();
    else this.submitError.set(storageErrorKey(result.error) ?? 'model3d.errors.failed');
  }
}
