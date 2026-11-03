// 配置ダイアログと属性編集(機能設計 §13.12.1・§13.12.2。移植元 MM `cad/load-cad-model-dialog.ts` からカテゴリ・グループ・cad-draw を除いた)。
// 左に入力、右にプレビュー。ローカルのファイルはヘッダ検査を開いた時点で行い、試し読みはプレビューの読み込みで兼ねる。
// 自動プレビューが OFF のまま読込を押したら、画面に出さない試し読みをしてから置く(REQ-100)。
// 読込で記録の中身を組み、置く処理(PlacementCatalogService.place)へ渡して閉じる。進みは 3D 表示の処理中の札が出す。
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { MODEL3D_LIMITS, type PlacementAttribute, type PlacementInput, type Point3 } from '../../../shared/model3d-api.ts';
import { I18nService } from '../../services/i18n.service.ts';
import type { LibraryItemView } from '../../services/library-catalog.service.ts';
import { FILE_NAME_ATTRIBUTE, SOURCE_LIBRARY_ATTRIBUTE } from '../../services/model-load.service.ts';
import { Model3dBusyService } from '../../services/model3d-busy.service.ts';
import { type SceneRow, attributeOf } from '../../services/model3d-scene.service.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import { storageErrorKey } from '../../services/notice.service.ts';
import { type PlaceRequest, PlacementCatalogService } from '../../services/placement-catalog.service.ts';
import { SettingsService } from '../../services/settings.service.ts';
import { type CadHeaderState, type CadTrialLoadState, type CadValidationMessage, cadTrialLoadFailureOf, checkCadFileHeader, judgeCadFileValidation } from '../../view/model3d/file-validation.ts';
import { fileNameExtension, modelExtensionOf } from '../../view/model3d/file-types.ts';
import { LEGACY_Y_UP_EXTENSIONS, type ResolvedLoadCorrections, libraryItemYUpToZUp, resolveLoadCorrections } from '../../view/model3d/load-corrections.ts';
import { ModelLoader, discardModelObject } from '../../view/model3d/model-loader.ts';
import { ORIGIN_CORRECTIONS, type OriginCorrectionChoice, normalizeOriginCorrectionChoice, toOriginCorrectionAttribute } from '../../view/model3d/origin-correction.ts';
import { extractUrdfAttributes } from '../../view/model3d/urdf-extract.ts';
import { ModelPreview, type PreviewSource } from './model-preview.ts';

/** 配置ダイアログを開く要求(メニュー・ドロップ・属性編集)。 */
export type PlaceDialogRequest =
  | { readonly type: 'local'; readonly file: File; readonly position: Point3 }
  | { readonly type: 'library'; readonly item: LibraryItemView; readonly position: Point3 }
  | { readonly type: 'edit'; readonly row: SceneRow; readonly handle: number };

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
    <div class="modal wide" role="dialog" aria-modal="true" data-testid="place-dialog">
      <h2 class="modal-title">{{ i18n.t(req.type === 'edit' ? 'model3d.place.editTitle' : 'model3d.place.title') }}</h2>
      <div class="cols">
        <div class="form">
          <div class="field"><span class="name">{{ i18n.t('model3d.place.file') }}</span><span data-testid="place-file">{{ fileLabel() }}</span></div>
          <label class="field">
            <span class="name">{{ i18n.t('model3d.place.titleLabel') }}</span>
            <input type="text" data-testid="place-title" [value]="title()" (input)="title.set($any($event.target).value)" />
          </label>
          <label class="field">
            <span class="name">{{ i18n.t('model3d.place.memo') }}</span>
            <input type="text" data-testid="place-memo" [value]="memo()" (input)="memo.set($any($event.target).value)" />
          </label>
          @if (req.type !== 'edit') {
            <div class="field">
              <span class="name">{{ i18n.t('model3d.place.position') }}</span>
              @for (a of axes; track a) {
                <span class="axis">{{ a.toUpperCase() }}</span>
                <input type="number" class="num" step="0.001" [attr.data-testid]="'place-pos-' + a" [value]="position()[a]" (change)="setPosition(a, $event)" />
              }
              <span>m</span>
            </div>
          }
          <label class="field">
            <span class="name">{{ i18n.t('model3d.place.yUp') }}</span>
            <input type="checkbox" data-testid="place-yup" [checked]="yUp()" (change)="yUp.set($any($event.target).checked)" />
          </label>
          <label class="field">
            <span class="name">{{ i18n.t('model3d.place.origin') }}</span>
            <select data-testid="place-origin" (change)="origin.set($any($event.target).value)">
              @for (o of origins; track o.choice) {
                <option [value]="o.choice" [selected]="origin() === o.choice">{{ i18n.t(o.labelKey) }}</option>
              }
            </select>
          </label>
          <div class="field">
            <span class="name">{{ i18n.t('model3d.place.icon') }}</span>
            <label><input type="radio" name="sv-place-icon" [checked]="icon() === 'default'" (change)="icon.set('default')" />{{ i18n.t(req.type === 'edit' ? 'model3d.place.iconKeep' : 'model3d.place.iconDefault') }}</label>
            @if (thumbnailName() !== null) {
              <label><input type="radio" name="sv-place-icon" [checked]="icon() === 'thumbnail'" (change)="icon.set('thumbnail')" />{{ i18n.t('model3d.place.iconThumbnail') }}</label>
            }
            <label><input type="radio" name="sv-place-icon" data-testid="place-icon-capture" [checked]="icon() === 'capture'" (change)="icon.set('capture')" />{{ i18n.t('model3d.place.iconCapture') }}</label>
          </div>
          @if (validation(); as v) {
            <div class="validation" [class.error]="v.error" data-testid="place-validation">
              <div>{{ text(v.message) }}</div>
              @if (v.message.description; as d) {
                <div class="desc">{{ describe(v.message) }}</div>
              }
            </div>
          } @else if (validated()) {
            <div class="validation ok" data-testid="place-validation">{{ i18n.t('model3d.place.validated') }}</div>
          }
          @if (sourceError(); as e) {
            <div class="validation error">{{ i18n.t(e) }}</div>
          }
          @if (req.type === 'edit' && req.row.dirty) {
            <div class="validation error">{{ i18n.t('model3d.place.saveFirst') }}</div>
          }
          @if (submitError(); as e) {
            <div class="validation error" data-testid="place-error">{{ i18n.t(e) }}</div>
          }
        </div>
        <sv-model-preview class="preview" [source]="previewSource()" [corrections]="corrections()" [autoLoad]="autoPreview()" (trial)="trial.set($event)" />
      </div>
      <div class="btn-row">
        <button type="button" class="btn" data-testid="place-cancel" (click)="closed.emit()">{{ i18n.t('dialog.cancel') }}</button>
        <button type="button" class="btn btn-primary" data-testid="place-submit" [disabled]="!canSubmit()" (click)="submit()">{{ i18n.t(req.type === 'edit' ? 'model3d.place.ok' : 'model3d.place.submit') }}</button>
      </div>
    </div>
  `,
  styles: `
    .wide { width: min(880px, calc(100vw - 32px)); max-width: none; }
    .cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
    .form { display: flex; flex-direction: column; gap: 8px; font-size: 12px; }
    .field { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .name { flex: none; width: 90px; color: var(--muted); }
    .field input[type='text'], select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .num { width: 80px; padding: 3px 4px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .axis { font-weight: 600; }
    .validation { padding: 6px 8px; border: 1px solid var(--border); border-radius: 4px; }
    .validation.ok { color: var(--state-success-text, var(--app-fg)); border-color: var(--state-success, var(--border)); }
    .validation.error { color: var(--state-danger-text); border-color: var(--state-danger); }
    .desc { margin-top: 4px; font-size: 11px; color: var(--muted); }
    .preview { min-height: 300px; }
  `,
})
export class PlaceDialog {
  protected readonly i18n = inject(I18nService);
  readonly #storage = inject(Model3dStorageService);
  readonly #catalog = inject(PlacementCatalogService);
  readonly #busy = inject(Model3dBusyService);
  readonly #loader = inject(ModelLoader);
  readonly #settings = inject(SettingsService);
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

  protected readonly fileName = computed(() => {
    const r = this.request();
    if (r.type === 'local') return r.file.name;
    if (r.type === 'library') return r.item.content.fileName;
    return attributeOf(r.row.working, FILE_NAME_ATTRIBUTE) ?? '';
  });
  protected readonly fileLabel = computed(() => {
    const r = this.request();
    if (r.type === 'local') return `${r.file.name}(${formatSize(r.file.size)})`;
    if (r.type === 'library') return r.item.content.title;
    return this.fileName();
  });
  protected readonly thumbnailName = computed(() => {
    const r = this.request();
    return r.type === 'library' ? r.item.content.thumbnailFileName : null;
  });
  protected readonly previewSource = computed<PreviewSource | null>(() => {
    const b = this.bytes();
    return b === null ? null : { fileName: this.fileName(), bytes: b };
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
    if (this.running() || this.title().trim() === '' || (r.type === 'local' && this.bytes() === null)) return false;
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
  }

  async #open(r: PlaceDialogRequest): Promise<void> {
    this.submitError.set(null);
    this.sourceError.set(null);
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
    for (const ref of itemId === undefined ? refs : [...refs, { area: 'library' as const, itemId, name: this.fileName() }]) {
      const read = await this.#storage.readFile(ref);
      if (read.ok) {
        this.bytes.set(read.value.bytes);
        return;
      }
    }
    this.sourceError.set('model3d.place.previewUnavailable');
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
      const { root } = await this.#loader.load(fileNameExtension(this.fileName()), bytes.slice().buffer, abort.signal, { transfer: true });
      this.trial.set({ status: 'loaded', model: root });
      const passed = this.#judgement()?.stage === 'passed';
      discardModelObject(root);
      return passed;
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

  async #submitPlace(r: Extract<PlaceDialogRequest, { type: 'local' | 'library' }>): Promise<void> {
    const bytes = this.bytes();
    if (r.type === 'local' && bytes === null) return;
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
      mmviewSourceType: r.type === 'local' ? 'upload' : 'library',
      ...(r.type === 'library' ? { [SOURCE_LIBRARY_ATTRIBUTE]: r.item.id } : {}),
      mmviewLeftToRight: c.leftToRight ? 'True' : 'False',
      mmviewUpCorrection: c.upCorrection,
      mmviewOriginCorrection: c.originCorrection,
    });
    const content: PlacementInput = {
      title: this.title().trim(),
      description: this.memo(),
      position: this.position(),
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
      attributes: Object.entries(attributes).map(([name, value]): PlacementAttribute => ({ name, value })),
      held: {},
    };
    let icon: PlaceRequest['icon'] = null;
    const choice = this.icon();
    if (choice === 'capture') {
      const png = (await this.preview()?.capture()) ?? null;
      icon = png === null ? null : { type: 'bytes', bytes: png };
    } else if (choice === 'thumbnail' && r.type === 'library' && r.item.content.thumbnailFileName !== null) {
      icon = { type: 'copy', from: { area: 'library', itemId: r.item.id, name: r.item.content.thumbnailFileName } };
    }
    // 置いた直後の表示はプレビューで組み立てたオブジェクトを使う(保存先から読み直さない。機能設計 §13.20.1)。
    const object = this.trial().status === 'loaded' ? (this.preview()?.takeContent() ?? undefined) : undefined;
    const source: PlaceRequest['source'] = r.type === 'local' ? { type: 'local', name: r.file.name, bytes: bytes ?? new Uint8Array() } : { type: 'library', itemId: r.item.id, fileName: r.item.content.fileName, ...(r.item.content.files === undefined ? {} : { files: r.item.content.files }) };
    void this.#catalog.place({ content, source, icon, ...(object === undefined ? {} : { object }) });
    this.closed.emit();
  }

  async #submitEdit(row: SceneRow): Promise<void> {
    const c = this.corrections();
    let icon: Uint8Array | undefined;
    if (this.icon() === 'capture') icon = (await this.preview()?.capture()) ?? undefined;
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
