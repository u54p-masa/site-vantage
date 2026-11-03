// アイテムの追加・編集ダイアログ(機能設計 §13.14.1。移植元 MM `cad/add-cad-item-dialog.ts`)。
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
    <div class="modal wide" role="dialog" aria-modal="true" data-testid="item-dialog">
      <h2 class="modal-title">{{ i18n.t(req.type === 'add' ? 'model3d.item.addTitle' : 'model3d.item.editTitle') }}</h2>
      <div class="cols">
        <div class="form">
          <div class="field">
            <span class="name">{{ i18n.t('model3d.place.file') }}</span>
            <span data-testid="item-file">{{ fileLabel() }}</span>
            @if (req.type === 'edit') {
              <button type="button" class="btn btn-sm" (click)="replaceInput.click()">{{ i18n.t('model3d.item.replace') }}</button>
              <input #replaceInput type="file" hidden [accept]="accept" (change)="onReplace($event)" />
            }
          </div>
          <label class="field">
            <span class="name">{{ i18n.t('model3d.place.titleLabel') }}</span>
            <input type="text" data-testid="item-title" [value]="title()" (input)="title.set($any($event.target).value)" />
          </label>
          <label class="field">
            <span class="name">{{ i18n.t('model3d.item.category') }}</span>
            <select data-testid="item-category" (change)="category.set($any($event.target).value)">
              @for (c of library.categories(); track c) {
                <option [value]="c" [selected]="category() === c">{{ c }}</option>
              }
              <option [value]="newCategory" [selected]="category() === newCategory">{{ i18n.t('model3d.item.newCategory') }}</option>
            </select>
          </label>
          @if (category() === newCategory) {
            <label class="field">
              <span class="name">{{ i18n.t('model3d.item.newCategoryName') }}</span>
              <input type="text" data-testid="item-new-category" [value]="newName()" (input)="newName.set($any($event.target).value)" />
            </label>
            @if (newNameExists()) {
              <div class="validation error">{{ i18n.t('model3d.library.nameExists') }}</div>
            }
          }
          <label class="field">
            <span class="name">{{ i18n.t('model3d.place.yUp') }}</span>
            <input type="checkbox" [checked]="yUp()" (change)="yUp.set($any($event.target).checked)" />
          </label>
          <label class="field">
            <span class="name">{{ i18n.t('model3d.place.origin') }}</span>
            <select (change)="origin.set($any($event.target).value)">
              @for (o of origins; track o.choice) {
                <option [value]="o.choice" [selected]="origin() === o.choice">{{ i18n.t(o.labelKey) }}</option>
              }
            </select>
          </label>
          <div class="field">
            <span class="name">{{ i18n.t('model3d.item.thumbnail') }}</span>
            <span class="thumb">
              @if (thumbUrl(); as u) {
                <img [src]="u" alt="" />
              }
            </span>
            <button type="button" class="btn btn-sm" (click)="imageInput.click()">{{ i18n.t('model3d.item.thumbnailPick') }}</button>
            <input #imageInput type="file" hidden accept="image/*" (change)="onImage($event)" />
            <button type="button" class="btn btn-sm" data-testid="item-thumbnail-capture" (click)="capture()">{{ i18n.t('model3d.item.thumbnailCapture') }}</button>
            <button type="button" class="btn btn-sm" (click)="clearThumbnail()">{{ i18n.t('model3d.item.thumbnailClear') }}</button>
          </div>
          @if (validation(); as v) {
            <div class="validation" [class.error]="v.error" data-testid="item-validation">
              <div>{{ i18n.t(v.message.key, v.message.params ?? {}) }}</div>
              @if (v.message.description) {
                <div class="desc">{{ describe(v.message) }}</div>
              }
            </div>
          }
          @if (sourceError(); as e) {
            <div class="validation error">{{ i18n.t(e) }}</div>
          }
          @if (busy.card() !== null && running()) {
            <div class="validation" data-testid="item-progress">{{ i18n.t('model3d.busy.' + busy.card()!.stage) }}</div>
          }
          @if (submitError(); as e) {
            <div class="validation error" data-testid="item-error">{{ i18n.t(e) }}</div>
          }
        </div>
        <sv-model-preview class="preview" [source]="previewSource()" [corrections]="corrections()" [autoLoad]="true" (trial)="trial.set($event)" />
      </div>
      <div class="btn-row">
        <button type="button" class="btn" data-testid="item-cancel" (click)="close()">{{ i18n.t('dialog.cancel') }}</button>
        <button type="button" class="btn btn-primary" data-testid="item-submit" [disabled]="!canSubmit()" (click)="submit()">{{ i18n.t(req.type === 'add' ? 'model3d.item.register' : 'model3d.item.save') }}</button>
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
    .thumb { width: 48px; height: 48px; background: var(--surface); border: 1px solid var(--border); border-radius: 3px; }
    .thumb img { width: 100%; height: 100%; object-fit: contain; }
    .validation { padding: 6px 8px; border: 1px solid var(--border); border-radius: 4px; }
    .validation.error { color: var(--state-danger-text); border-color: var(--state-danger); }
    .desc { margin-top: 4px; font-size: 11px; color: var(--muted); }
    .preview { min-height: 300px; }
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
