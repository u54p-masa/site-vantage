// アイテムの追加・編集ダイアログ(機能設計 §13.14.1・§13.27.2 #26。移植元 MM `cad/add-cad-item-dialog.ts` の見出しの行・2 節・CSS)。
// 追加は OS のファイルの選択で受け付けたファイルで開く。編集は選んだアイテムで開き、既存のファイルを保存先から読んでプレビューする(読めなくても編集できる)。
// 登録・保存は処理中でなく、カテゴリが決まり、検証に失敗していないときに押せる(REQ-126)。失敗はダイアログの中に出して閉じない。
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import type { LibraryItemInput } from '../../../shared/model3d-api.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { type ItemFile, LibraryCatalogService, type LibraryItemView } from '../../services/library-catalog.service.ts';
import { Model3dBusyService } from '../../services/model3d-busy.service.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import { storageErrorKey } from '../../services/notice.service.ts';
import { type CadHeaderState, type CadTrialLoadState, type CadValidationMessage, checkCadFileHeader, judgeCadFileValidation } from '../../view/model3d/file-validation.ts';
import { acceptedModelFileTypes, fileNameExtension } from '../../view/model3d/file-types.ts';
import { LEGACY_Y_UP_EXTENSIONS, type ResolvedLoadCorrections, libraryItemYUpToZUp } from '../../view/model3d/load-corrections.ts';
import { ORIGIN_CORRECTIONS, type OriginCorrectionChoice, normalizeOriginCorrectionChoice, toOriginCorrectionAttribute } from '../../view/model3d/origin-correction.ts';
import { PREVIEW_CAPTURE_PX } from '../../view/model3d/preview-engine.ts';
import { ModelPreview, type PreviewSource } from './model-preview.ts';
import { baseName, formatSize, rejectPickedModelFile } from './place-dialog.ts';

export type ItemDialogRequest = { readonly type: 'add'; readonly file: File } | { readonly type: 'edit'; readonly item: LibraryItemView };

/** サムネイルの準備の名前。 */
export const THUMBNAIL_NAME = 'thumbnail.png';
const NEW_CATEGORY = '\u0000new';
const SWITCHES = { headerCheck: true, trialLoadBlock: { glb: true, fbx: true, dae: true, other: true } } as const;

/** 画像を 256 px 四方に収めた PNG にする。 */
async function toThumbnailPng(file: Blob): Promise<Uint8Array | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = PREVIEW_CAPTURE_PX;
    canvas.height = PREVIEW_CAPTURE_PX;
    const ctx = canvas.getContext('2d');
    if (ctx === null) return null;
    const scale = Math.min(PREVIEW_CAPTURE_PX / bitmap.width, PREVIEW_CAPTURE_PX / bitmap.height);
    const w = bitmap.width * scale;
    const h = bitmap.height * scale;
    ctx.drawImage(bitmap, (PREVIEW_CAPTURE_PX - w) / 2, (PREVIEW_CAPTURE_PX - h) / 2, w, h);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return blob === null ? null : new Uint8Array(await blob.arrayBuffer());
  } catch {
    return null;
  }
}

@Component({
  selector: 'sv-item-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ModelPreview],
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    @let req = request();
    <div class="modal-backdrop" (pointerdown)="close()"></div>
    <div class="modal modal-wide" role="dialog" aria-modal="true" data-testid="item-dialog">
      <!-- 見出しの行(MM add-cad-item-dialog.ts の .dialog-header: 題・キャンセル・登録 / 保存) -->
      <header class="dialog-header">
        <h3 class="modal-title" data-testid="item-dialog-title">{{ i18n.t(req.type === 'add' ? 'model3d.item.addTitle' : 'model3d.item.editTitle') }}</h3>
        <div class="spacer"></div>
        <button type="button" class="btn" data-testid="item-cancel" [attr.aria-disabled]="running() || null" (click)="close()">{{ i18n.t('dialog.cancel') }}</button>
        <button type="button" class="btn btn-primary" data-testid="item-submit" [attr.aria-disabled]="!canSubmit() || null" (click)="submit()">{{ i18n.t(req.type === 'add' ? 'model3d.item.register' : 'model3d.item.save') }}</button>
      </header>
      <div class="dialog-columns">
        <div class="form-column">
          <section class="section">
            <h4 class="section-title">{{ i18n.t('model3d.item.sectionBasic') }}</h4>
            <p class="section-desc">{{ i18n.t('model3d.item.sectionBasicDesc') }}</p>
            <label class="form-field">
              {{ i18n.t('model3d.place.titleLabel') }}
              <input type="text" data-testid="item-title" [value]="title()" (input)="title.set($any($event.target).value)" />
            </label>
            <label class="form-field">
              {{ i18n.t('model3d.item.category') }}
              <select data-testid="item-category" (change)="category.set($any($event.target).value)">
                @for (c of library.categories(); track c) {
                  <option [value]="c" [selected]="category() === c">{{ c }}</option>
                }
                <option [value]="newCategory" [selected]="category() === newCategory">{{ i18n.t('model3d.item.newCategory') }}</option>
              </select>
            </label>
            @if (category() === newCategory) {
              <label class="form-field">
                {{ i18n.t('model3d.item.newCategoryName') }}
                <input type="text" data-testid="item-new-category" [value]="newName()" (input)="newName.set($any($event.target).value)" />
              </label>
              @if (newNameExists()) {
                <div class="error-text name-exists">{{ i18n.t('model3d.library.nameExists') }}</div>
              }
            }
            <div class="form-field">
              {{ i18n.t('model3d.place.file') }}
              @if (req.type === 'edit') {
                <span class="current-file">{{ i18n.t('model3d.item.currentFile', { name: req.item.content.fileName }) }}</span>
                <input type="file" data-testid="item-replace" [accept]="accept" [disabled]="running()" (change)="onReplace($event)" />
              }
              <span class="current-file" data-testid="item-file">{{ fileLabel() }}</span>
            </div>
            <div class="form-field">
              {{ i18n.t('model3d.item.thumbnail') }}
              @if (previewLoaded()) {
                <button type="button" class="btn btn-sm thumb-capture" data-testid="item-thumbnail-capture" (click)="capture()">{{ i18n.t('model3d.item.thumbnailCapture') }}</button>
              }
              <input type="file" accept="image/*" data-testid="item-thumbnail-file" (change)="onImage($event)" />
              @if (thumbUrl(); as u) {
                <img class="thumbnail-preview" data-testid="item-thumbnail-preview" [src]="u" alt="" />
                <button type="button" class="btn btn-sm thumb-clear" data-testid="item-thumbnail-clear" (click)="clearThumbnail()">{{ i18n.t('model3d.item.thumbnailClear') }}</button>
              }
            </div>
          </section>
          <section class="section">
            <h4 class="section-title">{{ i18n.t('model3d.place.sectionTransform') }}</h4>
            <p class="section-desc">{{ i18n.t('model3d.item.sectionTransformDesc') }}</p>
            <label class="check-field"><input type="checkbox" [checked]="yUp()" (change)="yUp.set($any($event.target).checked)" />{{ i18n.t('model3d.place.yUp') }}</label>
            <label class="form-field">
              {{ i18n.t('model3d.place.origin') }}
              <select (change)="origin.set($any($event.target).value)">
                @for (o of origins; track o.choice) {
                  <option [value]="o.choice" [selected]="origin() === o.choice">{{ i18n.t(o.labelKey) }}</option>
                }
              </select>
            </label>
          </section>
          @if (validation(); as v) {
            <div data-testid="item-validation">
              <div [class]="v.error ? 'error-text' : 'validation-text'">{{ i18n.t(v.message.key, v.message.params ?? {}) }}</div>
              @if (v.message.description) {
                <div class="error-text validation-desc">{{ describe(v.message) }}</div>
              }
            </div>
          }
          @if (sourceError(); as e) {
            <div class="error-text">{{ i18n.t(e) }}</div>
          }
          @if (busy.card() !== null && running()) {
            <div class="validation-text" data-testid="item-progress">{{ i18n.t('model3d.busy.' + busy.card()!.stage) }}</div>
          }
          @if (submitError(); as e) {
            <div class="error-text" data-testid="item-error">{{ i18n.t(e) }}</div>
          }
        </div>
        <div class="preview-column">
          <sv-model-preview class="big-preview" [source]="previewSource()" [corrections]="corrections()" [autoLoad]="true" (trial)="trial.set($event)" />
        </div>
      </div>
    </div>
  `,
  styles: `
    /* MM add-cad-item-dialog.ts の styles を写す(.form-field・.modal・.btn はアプリ共通の lib の styles) */
    .modal-wide { width: 820px; max-width: calc(100vw - 32px); max-height: 88vh; }
    .dialog-header { display: flex; align-items: center; gap: 8px; padding-bottom: 8px; margin-bottom: 10px; border-bottom: 1px solid var(--border); }
    .dialog-header .modal-title { margin: 0; }
    .spacer { flex: 1; }
    .dialog-columns { display: flex; gap: 20px; align-items: stretch; }
    .form-column { flex: 0 0 300px; min-width: 0; display: flex; flex-direction: column; overflow-y: auto; max-height: calc(88vh - 70px); }
    .preview-column { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; height: 480px; }
    .big-preview { flex: 1; min-height: 0; }
    .current-file { font-size: 12px; color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .check-field { display: flex; align-items: center; gap: 6px; margin-bottom: 10px; font-size: 12px; color: var(--muted); cursor: pointer; }
    .thumbnail-preview { width: 96px; height: 96px; object-fit: contain; background: var(--hover-bg); border-radius: 4px; margin-top: 4px; }
    .thumb-capture, .thumb-clear { align-self: flex-start; }
    .validation-text { margin-top: 8px; font-size: 12px; color: var(--muted); }
    .error-text { margin-top: 8px; font-size: 12px; color: #d1242f; }
    .error-text.validation-desc { margin-top: 2px; }
    .error-text.name-exists { margin: -6px 0 10px; }
    .section { display: flex; flex-direction: column; }
    .section + .section { margin-top: 6px; }
    .section-title { margin: 0 0 6px; font-size: 13px; }
    .section-desc { margin: 0 0 10px; font-size: 11px; color: var(--muted); }
    .btn[aria-disabled='true'] { opacity: 0.5; cursor: default; }
    .btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
    .btn-primary:focus-visible { box-shadow: inset 0 0 0 2px var(--surface); }
  `,
})
export class ItemDialog implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly library = inject(LibraryCatalogService);
  protected readonly busy = inject(Model3dBusyService);
  readonly #storage = inject(Model3dStorageService);
  private readonly preview = viewChild(ModelPreview);
  readonly request = input.required<ItemDialogRequest>();
  readonly closed = output();

  protected readonly accept = acceptedModelFileTypes().accept;
  protected readonly newCategory = NEW_CATEGORY;
  protected readonly origins = ORIGIN_CORRECTIONS;
  protected readonly title = signal('');
  protected readonly category = signal(NEW_CATEGORY);
  protected readonly newName = signal('');
  protected readonly yUp = signal(false);
  protected readonly origin = signal<OriginCorrectionChoice>('none');
  /** 新しく選んだファイル(追加と差し替え)。 */
  protected readonly file = signal<File | null>(null);
  protected readonly bytes = signal<Uint8Array | null>(null);
  /** サムネイル: keep は登録値のまま、null は消す、バイト列は替える。 */
  protected readonly thumbnail = signal<Uint8Array | null | 'keep'>('keep');
  protected readonly thumbUrl = signal<string | null>(null);
  protected readonly header = signal<CadHeaderState>({ status: 'passed' });
  protected readonly trial = signal<CadTrialLoadState>({ status: 'pending' });
  protected readonly sourceError = signal<string | null>(null);
  protected readonly submitError = signal<string | null>(null);
  protected readonly running = signal(false);
  /** プレビューを読み終えた(「現在の表示をサムネイルに」を出す。MM は previewFile がある間)。 */
  protected readonly previewLoaded = computed(() => this.preview()?.loaded() ?? false);

  protected readonly fileName = computed(() => {
    const f = this.file();
    if (f !== null) return f.name;
    const r = this.request();
    return r.type === 'edit' ? r.item.content.fileName : '';
  });
  protected readonly fileLabel = computed(() => {
    const f = this.file();
    return f === null ? this.fileName() : `${f.name}(${formatSize(f.size)})`;
  });
  protected readonly previewSource = computed<PreviewSource | null>(() => {
    const b = this.bytes();
    return b === null ? null : { fileName: this.fileName(), bytes: b };
  });
  protected readonly corrections = computed<ResolvedLoadCorrections>(() => ({ leftToRight: false, upCorrection: this.yUp() ? 'y-up' : 'none', originCorrection: toOriginCorrectionAttribute(this.origin()) }));
  protected readonly newNameExists = computed(() => this.library.categories().includes(this.newName().trim()));
  /** 検証は新しく選んだファイルだけ(既存のファイルの編集は検証しない)。 */
  readonly #judgement = computed(() => (this.file() === null ? null : judgeCadFileValidation({ fileName: this.fileName(), header: this.header(), trialLoad: this.trial(), switches: SWITCHES })));
  protected readonly validation = computed(() => {
    const j = this.#judgement();
    if (j === null || j.message === null) return null;
    return { message: j.message, error: j.stage === 'headerInvalid' || j.stage === 'trialLoadFailed' };
  });
  protected readonly canSubmit = computed(() => {
    if (this.running() || !this.busy.canWrite() || this.title().trim() === '') return false;
    if (this.category() === NEW_CATEGORY && (this.newName().trim() === '' || this.newNameExists())) return false;
    const j = this.#judgement();
    return j === null || j.stage === 'passed';
  });

  constructor() {
    effect(() => {
      const r = this.request();
      untracked(() => void this.#open(r));
    });
  }

  async #open(r: ItemDialogRequest): Promise<void> {
    const categories = this.library.categories();
    if (r.type === 'add') {
      const current = this.library.category();
      this.category.set(current ?? categories[0] ?? NEW_CATEGORY);
      this.origin.set('none');
      this.#setThumbnail(null);
      await this.#useFile(r.file);
      return;
    }
    const item = r.item.content;
    this.title.set(item.title);
    this.category.set(categories.includes(item.categoryName) ? item.categoryName : NEW_CATEGORY);
    if (!categories.includes(item.categoryName)) this.newName.set(item.categoryName);
    this.yUp.set(libraryItemYUpToZUp(item));
    this.origin.set(normalizeOriginCorrectionChoice(item.boundingBoxOriginCorrectionType));
    this.thumbnail.set('keep');
    if (item.thumbnailFileName !== null) {
      const t = await this.#storage.readFile({ area: 'library', itemId: r.item.id, name: item.thumbnailFileName });
      if (t.ok) this.#setUrl(t.value.bytes);
    }
    const read = await this.#storage.readFile({ area: 'library', itemId: r.item.id, name: item.fileName });
    if (read.ok) this.bytes.set(read.value.bytes);
    else this.sourceError.set('model3d.place.previewUnavailable');
  }

  /** 新しいファイルを使う(追加・差し替え)。Y-up→Z-up は新しい拡張子の既定に戻す。 */
  async #useFile(file: File): Promise<void> {
    this.file.set(file);
    this.sourceError.set(null);
    if (this.request().type === 'add' || this.title() === '') this.title.set(baseName(file.name));
    this.yUp.set(LEGACY_Y_UP_EXTENSIONS.includes(fileNameExtension(file.name)));
    this.trial.set({ status: 'pending' });
    this.header.set({ status: 'checking' });
    const checked = await checkCadFileHeader(file);
    this.header.set(checked.ok ? { status: 'passed' } : { status: 'failed', format: checked.format });
    this.bytes.set(checked.ok ? new Uint8Array(await file.arrayBuffer()) : null);
  }

  protected onReplace(e: Event): void {
    const el = e.target as HTMLInputElement;
    const file = el.files?.[0];
    el.value = '';
    if (file === undefined) return;
    const rejected = rejectPickedModelFile(file);
    if (rejected !== null) {
      this.sourceError.set(`model3d.notice.${rejected}`);
      return;
    }
    void this.#useFile(file);
  }

  protected async onImage(e: Event): Promise<void> {
    const el = e.target as HTMLInputElement;
    const file = el.files?.[0];
    el.value = '';
    if (file === undefined) return;
    const png = await toThumbnailPng(file);
    if (png !== null) this.#setThumbnail(png);
  }

  protected async capture(): Promise<void> {
    const png = (await this.preview()?.capture()) ?? null;
    if (png !== null) this.#setThumbnail(png);
  }

  protected clearThumbnail(): void {
    this.#setThumbnail(null);
  }

  #setThumbnail(value: Uint8Array | null): void {
    this.thumbnail.set(value);
    this.#setUrl(value);
  }

  #setUrl(bytes: Uint8Array | null): void {
    const old = this.thumbUrl();
    if (old !== null) URL.revokeObjectURL(old);
    this.thumbUrl.set(bytes === null ? null : URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' })));
  }

  protected describe(m: CadValidationMessage): string {
    const d = m.description;
    if (d === undefined) return '';
    const detail = typeof d.detail === 'string' ? d.detail : this.i18n.t(d.detail.key, d.detail.params ?? {});
    return this.i18n.t(d.key, d.fileName === undefined ? { detail } : { fileName: d.fileName, detail });
  }

  protected close(): void {
    if (!this.running()) this.closed.emit();
  }

  protected async submit(): Promise<void> {
    if (!this.canSubmit()) return;
    const r = this.request();
    const isNew = this.category() === NEW_CATEGORY;
    const categoryName = isNew ? this.newName().trim() : this.category();
    const thumb = this.thumbnail();
    const keep = r.type === 'edit' ? r.item.content.thumbnailFileName : null;
    const content: LibraryItemInput = {
      categoryName,
      title: this.title().trim(),
      fileName: this.fileName(),
      thumbnailFileName: thumb === 'keep' ? keep : thumb === null ? null : THUMBNAIL_NAME,
      yUpToZUp: this.yUp(),
      boundingBoxOriginCorrectionType: this.origin(),
    };
    const file = this.file();
    const bytes = this.bytes();
    const model: ItemFile | undefined = file !== null && bytes !== null ? { name: file.name, bytes } : undefined;
    const thumbnail: ItemFile | undefined = thumb !== 'keep' && thumb !== null ? { name: THUMBNAIL_NAME, bytes: thumb } : undefined;
    const write = { content, createCategory: isNew ? categoryName : null, ...(model === undefined ? {} : { model }), ...(thumbnail === undefined ? {} : { thumbnail }) };
    this.running.set(true);
    this.submitError.set(null);
    const result = r.type === 'add' ? await this.library.register(write) : await this.library.edit(r.item.id, write);
    this.running.set(false);
    if (result.ok) this.closed.emit();
    else this.submitError.set(result.error.kind === 'conflict' ? 'model3d.item.conflict' : (storageErrorKey(result.error) ?? 'model3d.errors.failed'));
  }

  ngOnDestroy(): void {
    const url = this.thumbUrl();
    if (url !== null) URL.revokeObjectURL(url);
  }
}
