// 右パネル「マスク」の区画(詳細設計 §73.5・§73.9・§73.13・§73.14。単体試験仕様 test-unit/mask.yml の UT-9424〜UT-9430・UT-9476〜UT-9478・UT-9497、mask-4.yml の UT-9546・UT-9550、
// mask-5.yml の UT-9566・UT-9568、mask-6.yml の UT-9636、mask-7.yml の UT-9671、mask-8.yml の UT-9699〜UT-9701・UT-9703・UT-9704・UT-9996、nvd.yml の UT-9808)。
// MaskService と HideVolumeService は作り物(signal と記録する関数)。部品は TestBed なしで注入の文脈で作り、押下の口と computed を試験から呼ぶ。
// テンプレートは起こさないので、出す条件・押せない条件・押下の結び付けは原文で見る(スペースクリアの区画の試験 hide-volume-sources.test.ts と同じ流儀)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DestroyRef, ElementRef, Injector, computed, runInInjectionContext, signal, type WritableSignal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { MaskPanel } from '../../../src/renderer/app/mask-panel.ts';
import { MASK_OVERWRITE_BODY_KEYS } from '../../../src/renderer/app/mask-ui.ts';
import { HideVolumeService, type HideForeignSession, type HideGuest } from '../../../src/renderer/services/hide-volume.service.ts';
import { I18nService } from '../../../src/renderer/services/i18n.service.ts';
import { MaskService, type MaskExportBlock, type MaskExportState, type MaskNotice, type MaskRow, type MaskStatus } from '../../../src/renderer/services/mask.service.ts';
import { MaskPreviewService, type MaskCount, type MaskPreviewBlock } from '../../../src/renderer/services/mask-preview.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { PanoViewService, type ViewKind } from '../../../src/renderer/services/pano-view.service.ts';
import { SiteService } from '../../../src/renderer/services/site.service.ts';
import type { MaskPanoRow } from '../../../src/renderer/app/mask-pano-rows.ts';
import type { MaskPanoView } from '../../../src/shared/mask-pano.ts';
import type { MaskPanoSession } from '../../../src/renderer/services/mask-pano-session.ts';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import type { MaskShape } from '../../../src/shared/mask-volume.ts';
import { startCreateSession, startEditSession, type HideSession } from '../../../src/renderer/view/hide-volume-session.ts';
import { maskEditTarget } from '../../../src/shared/mask-volume.ts';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
/** 部品の原文のテンプレートの部分。 */
const template = (src: string): string => /template: `([\s\S]*?)`,\n  styles:/.exec(src)![1]!;
const TPL = template(read('app/mask-panel.ts'));
const lookup = (d: unknown, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined), d);
const dict = (l: string): unknown => JSON.parse(read(`i18n/${l}.json`)) as unknown;

const SHAPE: MaskShape = { kind: 'rect', origin: [1, 2, 3], orientationDeg: [0, 0, 0], vertices: [[-1, -1], [1, -1], [1, 1], [-1, 1]], bottom: 0, top: 2 };
const row = (id: string, name: string, over: Partial<MaskRow> = {}): MaskRow => ({ id, name, shape: SHAPE, panorama: 'gaussian', pointCloud: 'cut', ...over });

/** 部品の押下の口と画面の間の状態(protected を試験から読む)。 */
interface PanelView {
  rows(): readonly MaskRow[];
  summary(r: MaskRow): string;
  editDisabled(r: MaskRow, editing: boolean): boolean;
  add(): void;
  edit(r: MaskRow, editing: boolean): void;
  selectAll(): void;
  bulkOutline(on: boolean): void;
  bulkDelete(): void;
  noneChecked(): boolean;
  listed(): boolean;
  mismatchText(): string;
  noticeKey(): { kind: string; key: string; params?: Record<string, number> } | null;
  embedShown(): boolean;
  embedTitle(): string;
  editingId(): string | null;
  countText(r: MaskRow): string;
  countBlockText(): string | null;
  previewTip(key: 'panoPreview' | 'overlay' | 'cloudPreview'): string;
  togglePreview(key: 'panoPreview' | 'overlay' | 'cloudPreview'): void;
  exportBlockText(): string | null;
  resultText(): string;
  warningLines(): readonly string[];
  phaseText(r: Extract<MaskExportState, { kind: 'running' }>): string;
  runExport(): void;
  openExport(): void;
  resetProject(): void;
  openFailed(): boolean;
  exportNvd(): boolean;
  checked: { (): ReadonlySet<string>; set(v: ReadonlySet<string>): void };
  addMenu(): boolean;
  toggleAddMenu(): void;
  addPano(kind: 'rect' | 'polygon'): void;
  panoAddDisabled(): boolean;
  panoAddTip(): string | null;
  panoRows(): readonly MaskPanoRow[];
  visiblePanoRows(): readonly MaskPanoRow[];
  panoPlace(r: MaskPanoRow): string;
  panoEditDisabled(r: MaskPanoRow): boolean;
  panoEditingId(): string | null;
  editPano(r: MaskPanoRow): void;
  onPanoRowDblclick(r: MaskPanoRow, e: Event): void;
  onRowDblclick(r: MaskRow, e: Event): void;
  hasAny(): boolean;
  deleteDisabled(): boolean;
  checkedIds(): readonly string[];
  onDocumentPointer(e: Event): void;
  sort: { (): string; set(v: 'default' | 'asc' | 'desc'): void };
  query: { (): string; set(v: string): void };
}

interface Fakes {
  status: WritableSignal<MaskStatus>;
  rows: WritableSignal<readonly MaskRow[]>;
  canEdit: WritableSignal<boolean>;
  notice: WritableSignal<MaskNotice | null>;
  masks2dCount: WritableSignal<number>;
  mismatch: WritableSignal<readonly string[]>;
  editing: WritableSignal<boolean>;
  session: WritableSignal<HideSession | null>;
  guest: WritableSignal<HideGuest | null>;
  foreign: WritableSignal<HideForeignSession | null>;
  settings: WritableSignal<AppSettings>;
  exportState: WritableSignal<MaskExportState>;
  exportBlock: WritableSignal<MaskExportBlock | null>;
  calls: ReturnType<typeof vi.fn>;
  /** mask.exportOpen と mask.reset の作り物(試験が応えを替える)。 */
  exportOpen: ReturnType<typeof vi.fn<() => Promise<unknown>>>;
  reset: ReturnType<typeof vi.fn<() => Promise<void>>>;
  patches: SettingsPatch[];
  counts: WritableSignal<ReadonlyMap<string, MaskCount>>;
  previewBlock: WritableSignal<MaskPreviewBlock | null>;
  countFailed: WritableSignal<boolean>;
  countRunning: WritableSignal<boolean>;
  panoPreview: WritableSignal<boolean>;
  overlay: WritableSignal<boolean>;
  panoBusy: WritableSignal<boolean>;
  panoFailed: WritableSignal<boolean>;
  cloudPreview: WritableSignal<boolean>;
  cloudBusy: WritableSignal<boolean>;
  overlayFailed: WritableSignal<boolean>;
  cloudFailed: WritableSignal<boolean>;
  masks2d: WritableSignal<readonly MaskPanoView[]>;
  panoSession: WritableSignal<MaskPanoSession | null>;
  panoKind: WritableSignal<ViewKind>;
  /** 開けるパノラマの imageId(PanoViewService.panos())。 */
  shown: WritableSignal<readonly number[]>;
  /** startPanoCreate・startPanoEdit の応え。 */
  panoStarts: WritableSignal<boolean>;
}

/** 「追加 ▾」の包み(外の押下でメニューを閉じるかの判定に使う。contains は中の印を持つ物だけ真)。 */
const menuWrap = { contains: (n: unknown) => (n as { inside?: boolean } | null)?.inside === true };

function makePanel(opts: { rows?: readonly MaskRow[]; status?: MaskStatus; dock?: 'embed' | 'float' } = {}): { panel: PanelView; f: Fakes } {
  const calls = vi.fn();
  const patches: SettingsPatch[] = [];
  const f: Fakes = {
    status: signal(opts.status ?? 'ready'),
    rows: signal(opts.rows ?? []),
    canEdit: signal(true),
    notice: signal(null),
    masks2dCount: signal(0),
    mismatch: signal([]),
    editing: signal(false),
    session: signal(null),
    guest: signal(null),
    foreign: signal(null),
    settings: signal(mergeSettings(DEFAULT_SETTINGS, { panels: { hideVolume: { dock: opts.dock ?? 'embed' } } })),
    exportState: signal<MaskExportState>({ kind: 'idle' }),
    exportBlock: signal<MaskExportBlock | null>(null),
    calls,
    exportOpen: vi.fn(async () => (calls('exportOpen'), null)),
    reset: vi.fn(async () => void calls('reset')),
    patches,
    counts: signal(new Map()),
    previewBlock: signal(null),
    countFailed: signal(false),
    countRunning: signal(true),
    panoPreview: signal(true),
    overlay: signal(false),
    panoBusy: signal(false),
    panoFailed: signal(false),
    cloudPreview: signal(false),
    cloudBusy: signal(false),
    overlayFailed: signal(false),
    cloudFailed: signal(false),
    masks2d: signal([]),
    panoSession: signal(null),
    panoKind: signal('cloud'),
    shown: signal([]),
    panoStarts: signal(true),
  };
  const preview = {
    counts: f.counts,
    block: f.previewBlock,
    countFailed: f.countFailed,
    countRunning: f.countRunning,
    retry: () => void calls('retry'),
    panoPreview: f.panoPreview,
    panoPreviewBusy: f.panoBusy,
    panoPreviewFailed: f.panoFailed,
    setPanoPreview: (on: boolean) => void calls('setPanoPreview', on),
    overlay: f.overlay,
    setOverlay: (on: boolean) => void calls('setOverlay', on),
    cloudPreview: f.cloudPreview,
    cloudPreviewBusy: f.cloudBusy,
    overlayFailed: f.overlayFailed,
    cloudPreviewFailed: f.cloudFailed,
    setCloudPreview: (on: boolean) => void calls('setCloudPreview', on),
  };
  const mask = {
    status: f.status,
    rows: f.rows,
    canEdit: computed(() => f.canEdit()),
    notice: f.notice,
    masks2dCount: f.masks2dCount,
    mismatch: f.mismatch,
    editing: computed(() => f.editing()),
    locked: signal(false),
    outlined: signal<ReadonlySet<string>>(new Set()),
    hoverId: signal(null),
    path: signal('/data/site.mask.json'),
    invalidCode: signal(null),
    startCreate: (...a: unknown[]) => void calls('startCreate', ...a),
    startEdit: (...a: unknown[]) => void calls('startEdit', ...a),
    removeMany: async (...a: unknown[]) => (calls('removeMany', ...a), true),
    setOutlined: (...a: unknown[]) => void calls('setOutlined', ...a),
    setOutlinedMany: (...a: unknown[]) => void calls('setOutlinedMany', ...a),
    setHover: (...a: unknown[]) => void calls('setHover', ...a),
    viewVolume: (...a: unknown[]) => void calls('viewVolume', ...a),
    reset: f.reset,
    reload: () => void calls('reload'),
    exportState: f.exportState,
    exportBlock: f.exportBlock,
    exportRun: async () => void calls('exportRun'),
    exportAbort: () => void calls('exportAbort'),
    exportReveal: () => void calls('exportReveal'),
    exportOpen: f.exportOpen,
    exportDismiss: () => void calls('exportDismiss'),
    masks2d: f.masks2d,
    panoSession: f.panoSession,
    startPanoCreate: (...a: unknown[]) => (calls('startPanoCreate', ...a), f.panoStarts()),
    startPanoEdit: async (...a: unknown[]) => (calls('startPanoEdit', ...a), f.panoStarts()),
    viewPano: async (...a: unknown[]) => (calls('viewPano', ...a), true),
  };
  const panoView = { kind: f.panoKind, panos: computed(() => f.shown().map((imageId) => ({ imageId }))) };
  const site = { datasets: signal([{ id: 1, label: '1F 東' }]) };
  const hide = {
    session: f.session,
    guest: f.guest,
    foreign: f.foreign,
    textKey: (name: string) => (f.guest()?.key === 'mask' ? `mask.editor.${name}` : `hideVolume.editor.${name}`),
    cancel: () => void calls('cancel'),
    viewSession: () => void calls('viewSession'),
  };
  const settings = { settings: f.settings, patch: async (p: SettingsPatch) => (patches.push(p), true) };
  const injector = Injector.create({
    providers: [
      { provide: SettingsService, useValue: settings },
      { provide: MaskService, useValue: mask },
      { provide: MaskPreviewService, useValue: preview },
      { provide: HideVolumeService, useValue: hide },
      { provide: PanoViewService, useValue: panoView },
      { provide: SiteService, useValue: site },
      { provide: I18nService, useValue: { t: (k: string, p?: Record<string, unknown>) => (p === undefined ? k : `${k}${JSON.stringify(p)}`) } satisfies Pick<I18nService, 't'> },
      { provide: ElementRef, useValue: new ElementRef({ getBoundingClientRect: () => ({ height: 600 }), querySelector: () => menuWrap }) },
      { provide: DestroyRef, useValue: { onDestroy: () => () => {} } satisfies Pick<DestroyRef, 'onDestroy'> },
    ],
  });
  const panel = runInInjectionContext(injector, () => new MaskPanel()) as unknown as PanelView;
  return { panel, f };
}

const guest = (key: string): HideGuest => ({ key, section: 'mask', textKeys: {}, attributes: null, save: async () => true });
const block = (testId: string): string => new RegExp(`<[a-z]+ [^>]*data-testid="${testId}"[^>]*>`).exec(TPL)?.[0] ?? '';

describe('UT-9424 ready: 行が rows の順に出て、名前・要約・目・編集がある。絞り込みと並べ替えが効く', () => {
  it('行の順・要約・絞り込み・並べ替え', () => {
    const rows = [row('c', 'Beta', { panorama: 'fill', pointCloud: 'blur' }), row('a', 'alpha'), row('b', 'beta 2')];
    const { panel } = makePanel({ rows });
    expect(panel.listed()).toBe(true);
    expect(panel.rows()).toBe(rows);
    expect(panel.summary(rows[0]!)).toBe('mask.method.fill / mask.cloud.blur');
    panel.query.set(' BETA ');
    expect(panel.rows().map((r) => r.id)).toEqual(['c', 'b']);
    panel.query.set('');
    panel.sort.set('asc');
    expect(panel.rows().map((r) => r.id)).toEqual(['c', 'a', 'b']);
    panel.sort.set('desc');
    expect(panel.rows().map((r) => r.id)).toEqual(['b', 'a', 'c']);
    // 行の中身: チェック・名前・要約・目・編集の順。ダブルクリックで viewVolume、載せると setHover。
    const li = /<li class="volume-row" data-testid="mask-row"[\s\S]*?<\/li>/.exec(TPL)![0];
    const at = ['data-testid="mask-row-check"', 'data-testid="mask-name"', 'data-testid="mask-summary"', 'data-testid="mask-outline-toggle"', 'data-testid="mask-edit"'].map((t) => li.indexOf(t));
    expect(at.every((v, i) => v >= 0 && (i === 0 || v > at[i - 1]!))).toBe(true);
    expect(li).toContain('(dblclick)="onRowDblclick(v, $event)" (mouseenter)="mask.setHover(v.id)" (mouseleave)="mask.setHover(null)"');
    expect(li).toContain('{{ summary(v) }}');
    // スペースクリアの「除去」の入切に当たる列は無い。
    expect(li).not.toContain('hide-toggle');
    expect(TPL).toContain('@for (v of rows(); track v.id)');
  });
});

describe('UT-9425 「追加」は canEdit 偽で押せず、押すと startCreate(null)。編集のボタンは startEdit(id)。shape が null の行の編集は押せない', () => {
  it('追加と編集', () => {
    const rows = [row('a', 'A'), row('u', 'U', { shape: null })];
    const { panel, f } = makePanel({ rows });
    expect(block('mask-add')).toContain('[attr.aria-disabled]="!mask.canEdit() || null"');
    // 「追加」はメニューを開き、今の追加はメニューの「区画(3D)」(§73.24.2。統合の手順 4c で書き直した)。
    expect(block('mask-add')).toContain('(click)="toggleAddMenu()"');
    expect(block('mask-add-volume')).toContain('(click)="add()"');
    expect(block('mask-edit')).toContain('[attr.aria-disabled]="editDisabled(v, editing) || null"');
    expect(block('mask-edit')).toContain('(click)="edit(v, editing)"');
    panel.add();
    panel.edit(rows[0]!, false);
    panel.edit(rows[1]!, false);
    expect(panel.editDisabled(rows[1]!, false)).toBe(true);
    expect(panel.editDisabled(rows[0]!, false)).toBe(false);
    expect(panel.editDisabled(rows[0]!, true)).toBe(true);
    expect(f.calls.mock.calls).toEqual([
      ['startCreate', null],
      ['startEdit', 'a'],
    ]);
    f.canEdit.set(false);
    f.calls.mockClear();
    panel.add();
    panel.edit(rows[0]!, false);
    expect(panel.editDisabled(rows[0]!, false)).toBe(true);
    expect(f.calls.mock.calls).toEqual([]);
  });

  it('bundle を開いている途中(status が off・loading)は「追加」が押せず、一覧を出さない', () => {
    for (const status of ['off', 'loading'] as const) {
      const { panel, f } = makePanel({ status });
      // canEdit は status が none・ready でなければ偽(MaskService の決まり。ここでは作り物で同じ値にする)。
      f.canEdit.set(false);
      panel.add();
      expect(f.calls.mock.calls).toEqual([]);
      expect(panel.listed()).toBe(false);
    }
    expect(TPL).toMatch(/@case \('loading'\) \{\s*<p class="state" role="status" data-testid="mask-loading">/);
  });

  it('編集中の行は editingId で、客が mask の編集のセッションのときだけ', () => {
    const rows = [row('a', 'A')];
    const { panel, f } = makePanel({ rows });
    f.session.set(startEditSession(maskEditTarget('a', 'A', SHAPE)));
    expect(panel.editingId()).toBeNull();
    f.editing.set(true);
    expect(panel.editingId()).toBe('a');
  });
});

describe('UT-9426 チェックを付けて「削除」→ removeMany(ids)。「表示」「隠す」→ setOutlinedMany', () => {
  it('まとめての操作', async () => {
    const rows = [row('a', 'A'), row('b', 'B'), row('c', 'C')];
    const { panel, f } = makePanel({ rows });
    // 選んでいなければ捨てる。
    panel.bulkDelete();
    panel.bulkOutline(true);
    expect(f.calls.mock.calls).toEqual([]);
    panel.checked.set(new Set(['a', 'c', 'gone']));
    panel.bulkOutline(true);
    panel.bulkOutline(false);
    panel.bulkDelete();
    await Promise.resolve();
    await Promise.resolve();
    expect(f.calls.mock.calls).toEqual([
      ['setOutlinedMany', ['a', 'c'], true],
      ['setOutlinedMany', ['a', 'c'], false],
      ['removeMany', ['a', 'c']],
    ]);
    // 消せた ID のチェックは外す。
    expect([...panel.checked()]).toEqual(['gone']);
    panel.selectAll();
    expect([...panel.checked()].sort()).toEqual(['a', 'b', 'c', 'gone']);
    expect(block('mask-show-outline-selected')).toContain('(click)="bulkOutline(true)"');
    expect(block('mask-hide-outline-selected')).toContain('(click)="bulkOutline(false)"');
    expect(block('mask-delete-selected')).toContain('(click)="bulkDelete()"');
  });

  it('直している行はまとめての削除から外す', async () => {
    const rows = [row('a', 'A'), row('b', 'B')];
    const { panel, f } = makePanel({ rows });
    f.session.set(startEditSession(maskEditTarget('a', 'A', SHAPE)));
    f.editing.set(true);
    panel.checked.set(new Set(['a', 'b']));
    panel.bulkDelete();
    await Promise.resolve();
    expect(f.calls.mock.calls).toEqual([['removeMany', ['b']]]);
  });
});

describe('UT-9427 mismatch・invalid: 知らせと「新しく始める」が出て、押すと reset()。error は「読み直す」だけ。「追加」は押せない', () => {
  it('mismatch・invalid・error の姿', () => {
    const { panel, f } = makePanel({ status: 'mismatch' });
    f.mismatch.set(['fileName', 'serial']);
    f.canEdit.set(false);
    expect(panel.listed()).toBe(false);
    expect(panel.mismatchText()).toBe('mask.field.fileNamemask.field.separatormask.field.serial');
    const mismatch = /@case \('mismatch'\) \{([\s\S]*?)\n {8}\}\n/.exec(TPL)![1]!;
    expect(mismatch).toContain("i18n.t('mask.panel.mismatch', { fields: mismatchText() })");
    expect(mismatch).toContain('data-testid="mask-reset" (click)="resetProject()"');
    const invalid = /@case \('invalid'\) \{([\s\S]*?)\n {8}\}\n/.exec(TPL)![1]!;
    expect(invalid).toContain('data-testid="mask-reset" (click)="resetProject()"');
    expect(invalid).not.toContain('mask-reload');
    const error = /@case \('error'\) \{([\s\S]*?)\n {8}\}\n/.exec(TPL)![1]!;
    expect(error).toContain('data-testid="mask-reload" (click)="mask.reload()"');
    // 読み込みの失敗は一時のことがあるので、正しいファイルを置き換える「新しく始める」は出さない。
    expect(error).not.toContain('mask-reset');
    panel.add();
    expect(f.calls.mock.calls).toEqual([]);
    for (const l of ['ja', 'en']) for (const k of ['mask.panel.mismatch', 'mask.panel.invalid', 'mask.panel.error', 'mask.panel.reset', 'mask.panel.reload', 'mask.panel.loading', 'mask.field.fileName', 'mask.field.size', 'mask.field.serial']) expect(typeof lookup(dict(l), k), `${l} ${k}`).toBe('string');
    expect(lookup(dict('ja'), 'mask.panel.mismatch')).toContain('別の bundle のプロジェクトです');
    expect(lookup(dict('ja'), 'mask.panel.reset')).toBe('新しく始める');
  });
});

describe('UT-9428 2D のマスクの件数の行は出さない(4c でパノラマのマスクの一覧に置き換えた。§73.24.1)', () => {
  it('件数の行が無い', () => {
    expect(TPL).not.toContain('mask-masks2d');
    expect(TPL).not.toContain('masks2dCount');
    expect(lookup(dict('ja'), 'mask.panel.masks2d')).toBeUndefined();
    expect(lookup(dict('en'), 'mask.panel.masks2d')).toBeUndefined();
  });
});

describe('UT-9429 客が mask で dock が embed なら区画の中に操作パネルを出す。客がいない・客が別・dock が float なら出さない', () => {
  it('embedShown', () => {
    const { panel, f } = makePanel();
    expect(panel.embedShown()).toBe(false);
    f.session.set(startCreateSession('マスク 1', null, null));
    expect(panel.embedShown()).toBe(false);
    f.guest.set(guest('other'));
    expect(panel.embedShown()).toBe(false);
    f.guest.set(guest('mask'));
    expect(panel.embedShown()).toBe(true);
    expect(panel.embedTitle()).toBe('mask.editor.titleCreate');
    f.settings.set(mergeSettings(DEFAULT_SETTINGS, { panels: { hideVolume: { dock: 'float' } } }));
    expect(panel.embedShown()).toBe(false);
    // 枠はスペースクリアと共有の部品(高さ・置き場の設定もその部品が読み書きする)。
    expect(TPL).toMatch(/@if \(embedShown\(\)\) \{\s*<sv-hide-volume-embed \[heading\]="embedTitle\(\)" \[bodyHeight\]="bodyHeight\(\)" \/>/);
  });
});

describe('UT-9430 notice が saveFailed/denied なら「bundle のあるフォルダに書けません」の行を出す', () => {
  it('知らせの鍵', () => {
    const { panel, f } = makePanel();
    expect(panel.noticeKey()).toBeNull();
    f.notice.set({ kind: 'saveFailed', reason: 'denied' });
    expect(panel.noticeKey()).toEqual({ kind: 'saveFailed', key: 'mask.notice.saveDenied' });
    f.notice.set({ kind: 'saveFailed', reason: 'other' });
    expect(panel.noticeKey()?.key).toBe('mask.notice.saveFailed');
    f.notice.set({ kind: 'migrated' });
    expect(panel.noticeKey()?.key).toBe('mask.notice.migrated');
    f.notice.set({ kind: 'unreadable', count: 2 });
    expect(panel.noticeKey()).toEqual({ kind: 'unreadable', key: 'mask.notice.unreadable', params: { count: 2 } });
    expect(lookup(dict('ja'), 'mask.notice.saveDenied')).toContain('bundle のあるフォルダに書けません');
    for (const l of ['ja', 'en']) for (const k of ['saveDenied', 'saveFailed', 'migrated', 'unreadable']) expect(typeof lookup(dict(l), `mask.notice.${k}`)).toBe('string');
    expect(TPL).toMatch(/@if \(noticeKey\(\); as n\) \{\s*<p class="notice" role="status" data-testid="mask-notice" \[attr\.data-kind\]="n\.kind">\{\{ i18n\.t\(n\.key, n\.params\) \}\}<\/p>/);
  });
});

/** テンプレートの書き出しの @switch の case の中身。 */
const exportCase = (name: string): string => new RegExp(`@switch \\(exportState\\(\\)\\.kind\\) \\{[\\s\\S]*?@${name === 'default' ? 'default' : `case \\('${name}'\\)`} \\{([\\s\\S]*?)\\n {8}\\}\\n`).exec(TPL)?.[1] ?? '';

describe('UT-9476 「書き出し…」は exportBlock が null のときだけ押せ、押せないときツールチップに理由。押すと exportRun()', () => {
  it('ボタン', () => {
    const { panel, f } = makePanel({ rows: [row('a', 'A')] });
    const button = block('mask-export');
    expect(button).toContain('[attr.aria-disabled]="mask.exportBlock() !== null || null"');
    expect(button).toContain('[svTooltip]="exportBlockText()"');
    expect(button).toContain('(click)="runExport()"');
    expect(TPL).toContain(`(click)="runExport()">{{ i18n.t('mask.export.button') }}</button>`);
    // 追加の後ろ(コマンドバーの右端)。
    expect(TPL.indexOf('data-testid="mask-export"')).toBeGreaterThan(TPL.indexOf('data-testid="mask-add"'));
    expect(panel.exportBlockText()).toBeNull();
    panel.runExport();
    expect(f.calls.mock.calls).toEqual([['exportRun']]);
    for (const reason of ['notReady', 'empty', 'editing', 'running', 'nodeNotFound', 'nodeTooOld', 'cliNotFound'] as const) {
      f.exportBlock.set(reason);
      expect(panel.exportBlockText()).toBe(`mask.export.block.${reason}`);
    }
    f.calls.mockClear();
    panel.runExport();
    expect(f.calls.mock.calls).toEqual([]);
  });
});

describe('UT-9477 running → 段の名前・棒・[取り消し]。done → ファイル名・時間・2 つのボタン・注意の件数。aborted・failed → その文。× で消す', () => {
  it('進み具合の行', () => {
    const { panel } = makePanel();
    const running = exportCase('running');
    expect(running).toContain('data-testid="mask-export-progress"');
    expect(running).toContain('{{ phaseText(r) }}');
    expect(running).toContain('<div class="bar" [class.indeterminate]="r.total === 0"><div class="fill" [style.width.%]="r.total === 0 ? null : (r.done / r.total) * 100"></div></div>');
    expect(running).toMatch(/@if \(r\.total > 0\) \{\s*<span class="export-count" data-testid="mask-export-count">\{\{ i18n\.t\('mask\.export\.count', \{ done: r\.done, total: r\.total \}\) \}\}<\/span>/);
    expect(running).toContain(`data-testid="mask-export-abort" [disabled]="r.aborting" (click)="mask.exportAbort()">{{ i18n.t('mask.export.abort') }}`);
    const r = { kind: 'running', phase: 'transform', done: 412, total: 980, aborting: false, format: 'bundle' } as const;
    expect(panel.phaseText(r)).toBe('mask.export.runningPhase{"phase":"mask.export.phase.transform"}');
    expect(panel.phaseText({ ...r, phase: null })).toBe('mask.export.running');
    // idle は何も出さない。
    expect(TPL).toContain("@case ('idle') {}");
  });

  it('結果の行', () => {
    const { panel, f } = makePanel();
    expect(panel.resultText()).toBe('');
    f.exportState.set({ kind: 'done', outputName: 'site_masked.bundle', elapsedMs: 192000, warnings: ['VOLUME_NOT_VISIBLE', 'NEW_CODE'], format: 'bundle' });
    expect(panel.resultText()).toBe('mask.export.done{"name":"site_masked.bundle","elapsed":"mask.export.elapsed{\\"minutes\\":3,\\"seconds\\":12}"}');
    expect(panel.warningLines()).toEqual(['mask.export.warning.VOLUME_NOT_VISIBLE{"code":"VOLUME_NOT_VISIBLE"}', 'mask.export.warning.other{"code":"NEW_CODE"}']);
    f.exportState.set({ kind: 'aborted' });
    expect(panel.resultText()).toBe('mask.export.aborted');
    expect(panel.warningLines()).toEqual([]);
    f.exportState.set({ kind: 'failed', code: 'OUTPUT_SAME_AS_INPUT', warnings: [] });
    expect(panel.resultText()).toBe('mask.export.error.OUTPUT_SAME_AS_INPUT{"code":"OUTPUT_SAME_AS_INPUT"}');
    f.exportState.set({ kind: 'failed', code: 'WHAT', warnings: ['PROJECT_LEGACY_MIGRATED'] });
    expect(panel.resultText()).toBe('mask.export.error.other{"code":"WHAT"}');
    expect(panel.warningLines()).toHaveLength(1);
    const result = exportCase('default');
    expect(result).toContain('data-testid="mask-export-result" [attr.data-kind]="exportState().kind"');
    expect(result).toContain('{{ resultText() }}');
    expect(result).toContain('data-testid="mask-export-dismiss"');
    expect(result).toContain('(click)="mask.exportDismiss()"');
    expect(result).toMatch(/@if \(exportState\(\)\.kind === 'done'\) \{[\s\S]*data-testid="mask-export-reveal" \(click\)="mask\.exportReveal\(\)"[\s\S]*data-testid="mask-export-open" \(click\)="openExport\(\)"/);
    expect(result).toMatch(/@if \(warningLines\(\)\.length > 0\) \{\s*<details class="export-warnings" data-testid="mask-export-warnings">\s*<summary>\{\{ i18n\.t\('mask\.export\.warnings', \{ count: warningLines\(\)\.length \}\) \}\}<\/summary>/);
    // 文の形(設計 §5.5 の見本)。
    expect(lookup(dict('ja'), 'mask.export.done')).toBe('書き出しました: {name}{elapsed}');
    expect(lookup(dict('ja'), 'mask.export.elapsed')).toBe('({minutes} 分 {seconds} 秒)');
    expect(lookup(dict('ja'), 'mask.export.aborted')).toBe('書き出しを取りやめました');
    expect(lookup(dict('ja'), 'mask.export.runningPhase')).toBe('書き出し中 — {phase}');
  });
});

describe('UT-9478 app.config.ts は onMaskExport を exportEvent へつなぎ、上書きの確認と「この bundle を開く」を渡す', () => {
  it('配線', () => {
    const cfg = read('app.config.ts');
    expect(cfg).toContain('bridge.onMaskExport((event) => mask.exportEvent(event));');
    expect(cfg).toContain('openInstance: (row) => instances.openBundleRow(row),');
    expect(cfg).toMatch(/confirmOverwrite: \(what, paths\) =>\s*confirm\.ask\(\{\s*title: i18n\.t\('mask\.export\.overwrite\.title'\),\s*body: i18n\.t\(MASK_OVERWRITE_BODY_KEYS\[what\]\),\s*lines: \[\.\.\.paths\],/);
    // 本文の鍵は上書きするもの(レポートだけは前からの鍵)。ja・en の両方に在る。
    expect(MASK_OVERWRITE_BODY_KEYS).toEqual({ report: 'mask.export.overwrite.body', bundle: 'mask.export.overwrite.bodyBundle', both: 'mask.export.overwrite.bodyBoth' });
    for (const l of ['ja', 'en']) for (const k of Object.values(MASK_OVERWRITE_BODY_KEYS)) expect(typeof lookup(dict(l), k), `${l} ${k}`).toBe('string');
    expect(lookup(dict('ja'), 'mask.export.overwrite.bodyBundle')).toBe('書き出し先に同じ名前の bundle があります。上書きしますか?');
    expect(lookup(dict('ja'), 'mask.export.overwrite.bodyBoth')).toBe('書き出し先に同じ名前の bundle とレポートがあります。上書きしますか?');
    // 「bundle を開く」と同じ道(一覧に足して select)。
    expect(read('services/instance.service.ts')).toMatch(/async addBundle\(\)[\s\S]*?await this\.openBundleRow\(row\);/);
  });
});

describe('UT-9497 「この bundle を開く」が開けない(null・reject)と結果の行に知らせを出し、状態が替われば消える。「新しく始める」の reject を捨てる', () => {
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const DONE: MaskExportState = { kind: 'done', outputName: 'site_masked.bundle', elapsedMs: 5, warnings: [], format: 'bundle' };
  it('null・reject は知らせ、行が返れば出さない', async () => {
    for (const answer of ['null', 'reject'] as const) {
      const { panel, f } = makePanel();
      f.exportState.set(DONE);
      if (answer === 'reject') f.exportOpen.mockRejectedValueOnce(new Error('ipc'));
      panel.openExport();
      await flush();
      expect(f.exportOpen, answer).toHaveBeenCalledTimes(1);
      expect(panel.openFailed(), answer).toBe(true);
      // 同じ状態のまま、もう一度押して開ければ消える。
      f.exportOpen.mockResolvedValueOnce({ id: 'bundle:x' });
      panel.openExport();
      expect(panel.openFailed()).toBe(false);
      await flush();
      expect(panel.openFailed()).toBe(false);
    }
  });
  it('状態が替われば(× で閉じる・次の書き出し)知らせは消える', async () => {
    const { panel, f } = makePanel();
    f.exportState.set(DONE);
    panel.openExport();
    await flush();
    expect(panel.openFailed()).toBe(true);
    f.exportState.set({ kind: 'idle' });
    expect(panel.openFailed()).toBe(false);
    f.exportState.set({ ...DONE });
    expect(panel.openFailed()).toBe(false);
  });
  it('原文と文言', () => {
    const result = exportCase('default');
    // 文言の鍵は書き出した入力の種類で替わる(NVD は openFailedNvd。詳細設計 §75.2、UT-9808)。
    expect(result).toMatch(/@if \(openFailed\(\)\) \{\s*<p class="export-open-failed" data-testid="mask-export-open-failed">\{\{ i18n\.t\(exportNvd\(\) \? 'mask\.export\.openFailedNvd' : 'mask\.export\.openFailed'\) \}\}<\/p>/);
    expect(lookup(dict('ja'), 'mask.export.openFailed')).toBe('書き出した bundle を開けませんでした');
    expect(typeof lookup(dict('en'), 'mask.export.openFailed')).toBe('string');
  });
  it('resetProject は reset() を呼び、reject を捨てる', async () => {
    const { panel, f } = makePanel({ status: 'mismatch' });
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      f.reset.mockRejectedValueOnce(new Error('ipc'));
      panel.resetProject();
      await flush();
      await new Promise((r) => setTimeout(r, 0));
      expect(f.reset).toHaveBeenCalledTimes(1);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

describe('UT-9546 行の 2 行目の下に写るパノラマの数(mask-count)。使えないときは「—」と理由のツールチップ。stopped なら知らせと「もう一度試す」', () => {
  it('数の文言と添え書き', () => {
    const rows = [row('a', 'A'), row('b', 'B', { panorama: 'none' }), row('u', 'U', { shape: null })];
    const { panel, f } = makePanel({ rows });
    expect(panel.countText(rows[0]!)).toBe('mask.count.waiting');
    f.counts.set(
      new Map<string, MaskCount>([
        ['a', { kind: 'done', total: 4, found: [1000001, 1000002], unreadable: 1 }],
        ['b', { kind: 'counting', done: 1, total: 4, found: [], unreadable: 0 }],
      ]),
    );
    expect(panel.countText(rows[0]!)).toBe('mask.count.found{"count":2} mask.count.unreadableOne{"count":1}');
    expect(panel.countText(rows[1]!)).toBe('mask.count.counting{"done":1,"total":4} mask.count.panoramaNone');
    expect(panel.countBlockText()).toBeNull();
    f.countFailed.set(true);
    expect(panel.countText(rows[0]!)).toBe('mask.count.failed');
    f.previewBlock.set('nodeTooOld');
    expect(panel.countText(rows[0]!)).toBe('mask.count.blocked');
    expect(panel.countBlockText()).toBe('mask.count.block.nodeTooOld');
  });
  it('原文: 要約の下に置き、形の読めない行には出さない。知らせと「もう一度試す」', () => {
    const li = /<li class="volume-row" data-testid="mask-row"[\s\S]*?<\/li>/.exec(TPL)![0];
    expect(li.indexOf('data-testid="mask-count"')).toBeGreaterThan(li.indexOf('data-testid="mask-summary"'));
    expect(li).toMatch(/@if \(v\.shape !== null\) \{\s*<span class="volume-meta volume-count" data-testid="mask-count" \[svTooltip\]="countBlockText\(\)" svTooltipPosition="left">\{\{ countText\(v\) \}\}<\/span>/);
    expect(TPL).toMatch(/@if \(preview\.block\(\) === 'stopped' \|\| preview\.block\(\) === 'unavailable'\) \{\s*<div class="state problem" role="alert" data-testid="mask-service-notice">/);
    expect(block('mask-service-retry')).toContain('(click)="preview.retry()"');
    expect(lookup(dict('ja'), 'mask.service.stopped')).toBe('マスクのヘルパーが続けて止まったため、数え上げとプレビューを使えません。');
    expect(lookup(dict('ja'), 'mask.service.retry')).toBe('もう一度試す');
    for (const l of ['ja', 'en']) for (const k of ['mask.service.stopped', 'mask.service.retry']) expect(typeof lookup(dict(l), k), `${l} ${k}`).toBe('string');
  });
});

describe('UT-9550 app.config.ts は MaskPreviewService を組み立て、ヘルパーの知らせ・sync・区画の開閉をつなぎ、先に作る', () => {
  it('配線', () => {
    const src = read('app.config.ts');
    expect(src).toContain("const preview = new MaskPreviewService({ bridge, mask: inject(MaskService), site: { handle: () => site.openHandle(), mask: () => site.capabilities().mask }, settings, pano });");
    expect(src).toContain('bridge.onMaskService((event) => preview.serviceEvent(event));');
    expect(src).toContain('effect(() => preview.sync());');
    expect(src).toMatch(/const right = settings\.settings\(\)\.panels\.right;\s*const open = right\.open && right\.section === 'mask';\s*untracked\(\(\) => preview\.setSectionOpen\(open\)\);/);
    expect(src).toMatch(/inject\(MaskService\);\s*inject\(MaskPreviewService\);/);
  });
});

describe('UT-9566 コマンドバーの下に入切の行(mask-toggle-pano-preview)と待ちの印(mask-preview-busy)。使えないときは押せない姿で理由のツールチップ、押下を捨てる', () => {
  it('UT-9566 a. 押下・ツールチップ', () => {
    const { panel, f } = makePanel();
    expect(panel.previewTip('panoPreview')).toBe('mask.preview.tip.panoPreview');
    panel.togglePreview('panoPreview');
    expect(f.calls).toHaveBeenLastCalledWith('setPanoPreview', false);
    f.panoPreview.set(false);
    panel.togglePreview('panoPreview');
    expect(f.calls).toHaveBeenLastCalledWith('setPanoPreview', true);
    f.calls.mockClear();
    for (const b of ['notReady', 'stopped', 'unavailable', 'nodeNotFound', 'nodeTooOld', 'cliNotFound'] as const) {
      f.previewBlock.set(b);
      expect(panel.previewTip('panoPreview'), b).toBe(`mask.preview.block.${b}`);
      panel.togglePreview('panoPreview');
    }
    expect(f.calls).not.toHaveBeenCalled();
  });
  it('UT-9566 b. 原文: 行はコマンドバーの下、ボタン 1 つが 1 行。待ちの印と失敗の印。辞書', () => {
    expect(TPL.indexOf('data-testid="mask-preview-row"')).toBeGreaterThan(TPL.indexOf('class="command-bar"'));
    expect(TPL.indexOf('data-testid="mask-preview-row"')).toBeLessThan(TPL.indexOf('data-testid="mask-list-area"'));
    const line = TPL.split('\n').find((l) => l.includes('data-testid="mask-toggle-pano-preview"'))!;
    expect(line.trim()).toMatch(/^<button type="button" class="toggle-btn" data-testid="mask-toggle-pano-preview" .*<\/button>$/);
    expect(line).toContain('[attr.aria-pressed]="previewToggles.panoPreview.on()"');
    expect(line).toContain('[attr.aria-disabled]="preview.block() !== null || null"');
    expect(line).toContain(`[svTooltip]="previewTip('panoPreview')"`);
    expect(line).toContain(`(click)="togglePreview('panoPreview')"`);
    expect(TPL).toMatch(/@if \(preview\.panoPreviewBusy\(\) \|\| preview\.cloudPreviewBusy\(\)\) \{\s*<span class="preview-busy" role="status" data-testid="mask-preview-busy">\{\{ i18n\.t\('mask\.preview\.busy'\) \}\}<\/span>\s*\} @else if \(preview\.panoPreviewFailed\(\)\) \{\s*<span class="preview-failed" role="status" data-testid="mask-preview-failed">/);
    expect(lookup(dict('ja'), 'mask.preview.toggle.panoPreview')).toBe('パノラマのプレビュー');
    expect(lookup(dict('ja'), 'mask.preview.busy')).toBe('プレビューを作っています…');
    expect(lookup(dict('ja'), 'mask.preview.block.unavailable')).toBe('マスクのヘルパーを使えないため、プレビューを出せません');
    expect(lookup(dict('ja'), 'mask.count.block.unavailable')).toBe('マスクのヘルパーを使えないため、数えられません');
    const keys = ['mask.preview.toggle.panoPreview', 'mask.preview.tip.panoPreview', 'mask.preview.busy', 'mask.preview.failed', 'mask.count.block.unavailable'];
    for (const b of ['notReady', 'stopped', 'unavailable', 'nodeNotFound', 'nodeTooOld', 'cliNotFound']) keys.push(`mask.preview.block.${b}`, `mask.count.block.${b}`);
    for (const l of ['ja', 'en']) for (const k of keys) expect(typeof lookup(dict(l), k), `${l} ${k}`).toBe('string');
  });
});

describe('UT-9595 入切の行の重ね表示(mask-toggle-overlay)はパノラマのプレビューの隣。押すと setOverlay、使えないときは押せない姿で理由のツールチップ、押下を捨てる', () => {
  it('UT-9595 a. 押下・ツールチップ', () => {
    const { panel, f } = makePanel();
    expect(panel.previewTip('overlay')).toBe('mask.preview.tip.overlay');
    panel.togglePreview('overlay');
    expect(f.calls).toHaveBeenLastCalledWith('setOverlay', true);
    f.overlay.set(true);
    panel.togglePreview('overlay');
    expect(f.calls).toHaveBeenLastCalledWith('setOverlay', false);
    f.calls.mockClear();
    for (const b of ['notReady', 'stopped', 'unavailable', 'nodeNotFound', 'nodeTooOld', 'cliNotFound'] as const) {
      f.previewBlock.set(b);
      expect(panel.previewTip('overlay'), b).toBe(`mask.preview.block.${b}`);
      panel.togglePreview('overlay');
    }
    expect(f.calls).not.toHaveBeenCalled();
  });
  it('UT-9595 b. 原文: パノラマのプレビューの次の行のボタン 1 つ。辞書', () => {
    const lines = TPL.split('\n');
    const at = lines.findIndex((l) => l.includes('data-testid="mask-toggle-overlay"'));
    expect(lines[at - 1]).toContain('data-testid="mask-toggle-pano-preview"');
    const line = lines[at]!;
    expect(line.trim()).toMatch(/^<button type="button" class="toggle-btn" data-testid="mask-toggle-overlay" .*<\/button>$/);
    expect(line).toContain('[class.on]="previewToggles.overlay.on()"');
    expect(line).toContain('[attr.aria-pressed]="previewToggles.overlay.on()"');
    expect(line).toContain('[attr.aria-disabled]="preview.block() !== null || null"');
    expect(line).toContain(`[svTooltip]="previewTip('overlay')"`);
    expect(line).toContain(`(click)="togglePreview('overlay')"`);
    expect(lookup(dict('ja'), 'mask.preview.toggle.overlay')).toBe('当たる範囲');
    for (const l of ['ja', 'en']) for (const k of ['mask.preview.toggle.overlay', 'mask.preview.tip.overlay']) expect(typeof lookup(dict(l), k), `${l} ${k}`).toBe('string');
  });
});

describe('UT-9618 入切の行の点群のプレビュー(mask-toggle-cloud-preview)は重ね表示の隣。押すと setCloudPreview、使えないときは押せない姿で理由のツールチップ、押下を捨てる。作っている間は札を出す', () => {
  it('UT-9618 a. 押下・ツールチップ', () => {
    const { panel, f } = makePanel();
    expect(panel.previewTip('cloudPreview')).toBe('mask.preview.tip.cloudPreview');
    panel.togglePreview('cloudPreview');
    expect(f.calls).toHaveBeenLastCalledWith('setCloudPreview', true);
    f.cloudPreview.set(true);
    panel.togglePreview('cloudPreview');
    expect(f.calls).toHaveBeenLastCalledWith('setCloudPreview', false);
    f.calls.mockClear();
    f.previewBlock.set('stopped');
    expect(panel.previewTip('cloudPreview')).toBe('mask.preview.block.stopped');
    panel.togglePreview('cloudPreview');
    expect(f.calls).not.toHaveBeenCalled();
  });
  it('UT-9618 b. 原文: 重ね表示の次の行のボタン 1 つ。作っている札はパノラマか点群のどちらかを待つ間。辞書', () => {
    const lines = TPL.split('\n');
    const at = lines.findIndex((l) => l.includes('data-testid="mask-toggle-cloud-preview"'));
    expect(lines[at - 1]).toContain('data-testid="mask-toggle-overlay"');
    const line = lines[at]!;
    expect(line.trim()).toMatch(/^<button type="button" class="toggle-btn" data-testid="mask-toggle-cloud-preview" .*<\/button>$/);
    expect(line).toContain('[class.on]="previewToggles.cloudPreview.on()"');
    expect(line).toContain('[attr.aria-pressed]="previewToggles.cloudPreview.on()"');
    expect(line).toContain('[attr.aria-disabled]="preview.block() !== null || null"');
    expect(line).toContain(`[svTooltip]="previewTip('cloudPreview')"`);
    expect(line).toContain(`(click)="togglePreview('cloudPreview')"`);
    expect(TPL).toContain('@if (preview.panoPreviewBusy() || preview.cloudPreviewBusy()) {');
    expect(lookup(dict('ja'), 'mask.preview.toggle.cloudPreview')).toBe('点群のプレビュー');
    for (const l of ['ja', 'en']) for (const k of ['mask.preview.toggle.cloudPreview', 'mask.preview.tip.cloudPreview']) expect(typeof lookup(dict(l), k), `${l} ${k}`).toBe('string');
  });
});

describe('UT-9568 app.config.ts はパノラマの表示の地点と refreshImage を MaskPreviewService へ渡し、decodePanoImage は土台の後に drawPanoPatches を呼ぶ', () => {
  it('UT-9568 配線', () => {
    const src = read('app.config.ts');
    expect(src).toContain("const pano = { imageId: () => (panoView.kind() === 'pano' ? (panoView.current()?.imageId ?? null) : null), refreshImage: () => panoView.refreshImage() };");
    expect(src).toContain('const panoView = inject(PanoViewService);');
    const decode = /async function decodePanoImage[\s\S]*?\n\}/.exec(src)![0];
    expect(decode.indexOf('await drawPanoPatches(ctx, image, decodeBitmap);')).toBeGreaterThan(decode.indexOf('ctx.drawImage(b!'));
    expect(decode.indexOf('await drawPanoPatches(ctx, image, decodeBitmap);')).toBeLessThan(decode.indexOf('canvas.transferToImageBitmap()'));
    expect(decode).toContain('decodeBitmap(t, panoTileMime(t))');
  });
});

describe('UT-9636 入切の行に重ね表示・点群のプレビューの失敗の印(mask-overlay-failed・mask-cloud-preview-failed)をパノラマのプレビューの失敗の印と同じ姿で出す。辞書', () => {
  it('UT-9636', () => {
    const row = /<div class="preview-row" data-testid="mask-preview-row">[\s\S]*?\n {6}<\/div>/.exec(TPL)![0];
    expect(row).toMatch(/@if \(preview\.overlayFailed\(\)\) \{\s*<span class="preview-failed" role="status" data-testid="mask-overlay-failed">\{\{ i18n\.t\('mask\.preview\.overlayFailed'\) \}\}<\/span>\s*\}/);
    expect(row).toMatch(/@if \(preview\.cloudPreviewFailed\(\)\) \{\s*<span class="preview-failed" role="status" data-testid="mask-cloud-preview-failed">\{\{ i18n\.t\('mask\.preview\.cloudFailed'\) \}\}<\/span>\s*\}/);
    // パノラマのプレビューの印の後(待ちの印の @if の外。待ちの間も別の機能の失敗は出す)。
    expect(row.indexOf('mask-overlay-failed')).toBeGreaterThan(row.indexOf('mask-preview-failed'));
    expect(row.indexOf('mask-cloud-preview-failed')).toBeGreaterThan(row.indexOf('mask-overlay-failed'));
    expect(lookup(dict('ja'), 'mask.preview.overlayFailed')).toBe('当たる範囲を出せません');
    expect(lookup(dict('ja'), 'mask.preview.cloudFailed')).toBe('点群のプレビューを作れません');
    expect(lookup(dict('en'), 'mask.preview.overlayFailed')).toBe('Could not show the hit range');
    expect(lookup(dict('en'), 'mask.preview.cloudFailed')).toBe('Could not build the point cloud preview');
    expect(lookup(dict('en'), 'mask.service.stopped')).toBe('The mask helper stopped repeatedly, so counting and the previews cannot be used.');
    expect(lookup(dict('en'), 'mask.service.retry')).toBe('Try again');
  });
});

describe('UT-9671 よそのセッション(section が mask)があり dock が embed なら区画の中に操作パネルを出し、題はよそのセッションの title', () => {
  it('embedShown・embedTitle', () => {
    const { panel, f } = makePanel();
    const other: HideForeignSession = { key: 'x', section: 'hideVolume', title: signal('別'), body: null, cancel: () => {}, view: () => {} };
    f.foreign.set(other);
    expect(panel.embedShown()).toBe(false);
    f.foreign.set({ ...other, key: 'maskPano', section: 'mask', title: signal('パノラマのマスクを追加') });
    expect(panel.embedShown()).toBe(true);
    expect(panel.embedTitle()).toBe('パノラマのマスクを追加');
    f.settings.set(mergeSettings(DEFAULT_SETTINGS, { panels: { hideVolume: { dock: 'float' } } }));
    expect(panel.embedShown()).toBe(false);
  });
});

// ---- 統合の手順 4c: パノラマのマスク(詳細設計 §73.24。単体試験仕様 test-unit/mask-8.yml の UT-9699〜UT-9704) ----

const RECT = { type: 'rect', latMin: -10, latMax: 10, lonMin: 0, lonMax: 20 } as const;
const pv = (id: string, imageId: number | null, name?: string): MaskPanoView => ({ id, mask: { id, ...(name === undefined ? {} : { name }), shape: RECT, panorama: { method: 'gaussian' } }, imageId });
/** 原文の部分(印 from から to の手前まで)。 */
const between = (from: string, to: string): string => TPL.slice(TPL.indexOf(from), TPL.indexOf(to, TPL.indexOf(from)));
const fakeSession = (id: string | null): MaskPanoSession => ({ start: { id } }) as unknown as MaskPanoSession;

describe('UT-9699 「追加 ▾」は押すとメニューを開き、区画(3D)・パノラマに描く(矩形)・(多角形)を出す。パノラマの 2 つは点群の表示では押せず「パノラマの表示で使えます」', () => {
  it('メニューの開閉と項目の押下', () => {
    const { panel, f } = makePanel();
    expect(panel.addMenu()).toBe(false);
    panel.toggleAddMenu();
    expect(panel.addMenu()).toBe(true);
    // 点群の表示: パノラマの 2 つは押せず、押しても始めない(メニューは開いたまま)。
    expect(panel.panoAddDisabled()).toBe(true);
    expect(panel.panoAddTip()).toBe('mask.add.panoOnly');
    panel.addPano('rect');
    expect(f.calls.mock.calls).toEqual([]);
    expect(panel.addMenu()).toBe(true);
    // 区画(3D)は今の「追加」と同じで、メニューを閉じる。
    panel.add();
    expect(panel.addMenu()).toBe(false);
    expect(f.calls.mock.calls).toEqual([['startCreate', null]]);
    // パノラマの表示: 押せて、startPanoCreate(kind) を呼んでメニューを閉じる。
    f.panoKind.set('pano');
    expect(panel.panoAddDisabled()).toBe(false);
    expect(panel.panoAddTip()).toBeNull();
    f.calls.mockClear();
    panel.toggleAddMenu();
    panel.addPano('rect');
    panel.toggleAddMenu();
    panel.addPano('polygon');
    expect(f.calls.mock.calls).toEqual([
      ['startPanoCreate', 'rect'],
      ['startPanoCreate', 'polygon'],
    ]);
    expect(panel.addMenu()).toBe(false);
    // canEdit が偽ならメニューを開かず、パノラマの 2 つも押せない。
    f.canEdit.set(false);
    panel.toggleAddMenu();
    expect(panel.addMenu()).toBe(false);
    expect(panel.panoAddDisabled()).toBe(true);
  });

  it('UT-9996 開いている間に始められなくなる(canEdit が偽になる。セッションを始めた・書き出しを始めたなど)とメニューを閉じる', () => {
    const { panel, f } = makePanel();
    panel.toggleAddMenu();
    expect(panel.addMenu()).toBe(true);
    f.canEdit.set(false);
    expect(panel.addMenu()).toBe(false);
    // 押せるように戻っても開かない(押せば開く)。
    f.canEdit.set(true);
    expect(panel.addMenu()).toBe(false);
    panel.toggleAddMenu();
    expect(panel.addMenu()).toBe(true);
  });

  it('外の押下でメニューを閉じ、中の押下では閉じない', () => {
    const { panel } = makePanel();
    panel.toggleAddMenu();
    panel.onDocumentPointer({ target: { inside: true } } as unknown as Event);
    expect(panel.addMenu()).toBe(true);
    panel.onDocumentPointer({ target: { inside: false } } as unknown as Event);
    expect(panel.addMenu()).toBe(false);
  });

  it('原文と辞書: メニューの 3 項目の順、押せない姿、計測の区画のドロップダウンと同じ作り', () => {
    expect(block('mask-add')).toContain('aria-haspopup="menu"');
    expect(block('mask-add')).toContain('[attr.aria-expanded]="addMenu()"');
    const menu = between('<div class="add-menu"', '</div>');
    expect(menu).toContain('data-testid="mask-add-menu"');
    expect(menu).toContain('role="menu"');
    const at = ['mask-add-volume', 'mask-add-pano-rect', 'mask-add-pano-polygon'].map((id) => menu.indexOf(`data-testid="${id}"`));
    expect(at.every((v, i) => v >= 0 && (i === 0 || v > at[i - 1]!))).toBe(true);
    expect(block('mask-add-volume')).toContain('[attr.aria-disabled]="!mask.canEdit() || null"');
    for (const [id, kind] of [['mask-add-pano-rect', 'rect'], ['mask-add-pano-polygon', 'polygon']] as const) {
      expect(block(id)).toContain('role="menuitem"');
      expect(block(id)).toContain('[attr.aria-disabled]="panoAddDisabled() || null"');
      expect(block(id)).toContain('[svTooltip]="panoAddTip()"');
      expect(block(id)).toContain(`(click)="addPano('${kind}')"`);
    }
    const ja = dict('ja');
    expect(lookup(ja, 'mask.add.volume')).toBe('区画(3D)');
    expect(lookup(ja, 'mask.add.panoRect')).toBe('パノラマに描く(矩形)');
    expect(lookup(ja, 'mask.add.panoPolygon')).toBe('パノラマに描く(多角形)');
    expect(lookup(ja, 'mask.add.panoOnly')).toBe('パノラマの表示で使えます');
    for (const k of ['volume', 'panoRect', 'panoPolygon', 'panoOnly']) expect(typeof lookup(dict('en'), `mask.add.${k}`)).toBe('string');
  });
});

describe('UT-9700 一覧: 3D の区画の後に見出し「パノラマのマスク」(1 件以上のときだけ)と行。見つからない・表示していない行は欄にその文を出し、ダブルクリックと編集を押せない(チェックと削除はできる)', () => {
  it('行の中身と開けない行', async () => {
    const { panel, f } = makePanel({ rows: [row('a', 'A')] });
    expect(panel.panoRows()).toEqual([]);
    f.shown.set([1_000_012]);
    f.masks2d.set([pv('p1', 1_000_012), pv('lost', null, '窓の外'), pv('hid', 1_000_015, '社員の顔')]);
    expect(panel.panoRows().map((r) => r.name)).toEqual(['mask.pano.defaultName{"n":1}', '窓の外', '社員の顔']);
    expect(panel.panoRows().map((r) => panel.panoPlace(r))).toEqual(['1F 東 #12', 'mask.panoRow.missing', 'mask.panoRow.hidden']);
    const [ok, lost, hid] = panel.panoRows();
    expect([ok, lost, hid].map((r) => panel.panoEditDisabled(r!))).toEqual([false, true, true]);
    panel.onPanoRowDblclick(lost!, { target: null } as unknown as Event);
    panel.onPanoRowDblclick(hid!, { target: null } as unknown as Event);
    panel.editPano(lost!);
    panel.editPano(hid!);
    expect(f.calls.mock.calls).toEqual([]);
    // チェックと削除はできる。
    panel.checked.set(new Set(['lost', 'hid']));
    expect(panel.deleteDisabled()).toBe(false);
    panel.bulkDelete();
    await Promise.resolve();
    expect(f.calls.mock.calls).toEqual([['removeMany', ['lost', 'hid']]]);
  });

  it('開ける行: ダブルクリックで viewPano、編集で startPanoEdit。ボタン・チェックの上のダブルクリックは捨てる。直している行の編集は押せない', async () => {
    const { panel, f } = makePanel();
    f.shown.set([1_000_012]);
    f.masks2d.set([pv('p1', 1_000_012)]);
    const r = panel.panoRows()[0]!;
    panel.onPanoRowDblclick(r, { target: { closest: () => ({}) } } as unknown as Event);
    expect(f.calls.mock.calls).toEqual([]);
    panel.onPanoRowDblclick(r, { target: null } as unknown as Event);
    panel.editPano(r);
    await Promise.resolve();
    expect(f.calls.mock.calls).toEqual([
      ['viewPano', 'p1'],
      ['startPanoEdit', 'p1'],
    ]);
    f.panoSession.set(fakeSession('p1'));
    expect(panel.panoEditingId()).toBe('p1');
    expect(panel.panoEditDisabled(r)).toBe(true);
    f.panoSession.set(null);
    f.canEdit.set(false);
    expect(panel.panoEditDisabled(r)).toBe(true);
  });

  it('原文: 見出しは表示する行が 1 件以上のときだけ、3D の区画の行の後。行はチェック・名前・要約・パノラマの欄・目・編集の順', () => {
    const list = between('data-testid="mask-list"', '<!-- 埋め込みの操作パネル');
    expect(list.indexOf('data-testid="mask-pano-heading"')).toBeGreaterThan(list.indexOf('data-testid="mask-row"'));
    expect(list).toMatch(/@if \(visiblePanoRows\(\)\.length > 0\) \{\s*<li class="pano-heading" data-testid="mask-pano-heading"[^>]*>\{\{ i18n\.t\('mask\.panoRow\.heading'\) \}\}<\/li>/);
    const li = /<li class="volume-row" data-testid="mask-pano-row"[\s\S]*?<\/li>/.exec(TPL)![0];
    const at = ['mask-pano-row-check', 'mask-pano-name', 'mask-pano-summary', 'mask-pano-place', 'mask-pano-outline-toggle', 'mask-pano-edit'].map((t) => li.indexOf(`data-testid="${t}"`));
    expect(at.every((v, i) => v >= 0 && (i === 0 || v > at[i - 1]!))).toBe(true);
    expect(list).toMatch(/@for \(p of visiblePanoRows\(\); track p\.id\) \{\s*@let editing = panoEditingId\(\) === p\.id;/);
    expect(li).toContain('(dblclick)="onPanoRowDblclick(p, $event)" (mouseenter)="mask.setHover(p.id)" (mouseleave)="mask.setHover(null)"');
    expect(li).toContain('[attr.data-can-open]="p.canOpen"');
    expect(li).toContain('{{ panoPlace(p) }}');
    expect(li).toContain('[attr.aria-disabled]="panoEditDisabled(p) || null"');
    expect(li).toContain('(click)="editPano(p)"');
    expect(li).toContain('mask.setOutlined(p.id, !outlined)');
    expect(TPL).toContain('@for (v of rows(); track v.id)');
    // 0 件・合わないの文は両方を合わせて見る。
    expect(TPL).toContain('@if (!hasAny()) {');
    expect(TPL).toContain('} @else if (rows().length === 0 && visiblePanoRows().length === 0) {');
    expect(TPL).toContain('@if (hasAny()) {');
  });
});

describe('UT-9701 名前の絞り込み・並び・すべて・表示・隠す・削除は 3D の区画とパノラマのマスクを合わせた全体に効く', () => {
  it('絞り込み・並び・チェック・まとめての操作', async () => {
    const { panel, f } = makePanel({ rows: [row('a', 'Beta'), row('b', 'alpha')] });
    f.shown.set([1_000_012]);
    f.masks2d.set([pv('p1', 1_000_012, 'beta face'), pv('p2', 1_000_012, 'Alpha window'), pv('p3', null)]);
    expect(panel.hasAny()).toBe(true);
    panel.query.set('BETA');
    expect(panel.rows().map((r) => r.id)).toEqual(['a']);
    expect(panel.visiblePanoRows().map((r) => r.id)).toEqual(['p1']);
    panel.query.set('');
    panel.sort.set('asc');
    // 並びは 3D の区画と同じ比べ方(UT-9424 と同じく大文字が先)。
    expect(panel.rows().map((r) => r.id)).toEqual(['a', 'b']);
    expect(panel.visiblePanoRows().map((r) => r.id)).toEqual(['p2', 'p1', 'p3']);
    panel.sort.set('default');
    // すべて選ぶは見せている行の両方。輪郭・削除も両方。
    panel.query.set('a');
    panel.selectAll();
    expect([...panel.checked()].sort()).toEqual(['a', 'b', 'p1', 'p2', 'p3']);
    panel.query.set('');
    expect(panel.checkedIds()).toEqual(['a', 'b', 'p1', 'p2', 'p3']);
    panel.bulkOutline(true);
    // 直しているパノラマのマスクは削除から外す。
    f.panoSession.set(fakeSession('p2'));
    panel.bulkDelete();
    await Promise.resolve();
    await Promise.resolve();
    expect(f.calls.mock.calls).toEqual([
      ['setOutlinedMany', ['a', 'b', 'p1', 'p2', 'p3'], true],
      ['removeMany', ['a', 'b', 'p1', 'p3']],
    ]);
    expect([...panel.checked()]).toEqual(['p2']);
  });

  it('3D の区画が 0 件でもパノラマのマスクがあれば一覧と削除のボタンを出す。合う行が無ければ「条件に合う」の文', () => {
    const { panel, f } = makePanel();
    expect(panel.hasAny()).toBe(false);
    f.masks2d.set([pv('p1', null, 'x')]);
    expect(panel.hasAny()).toBe(true);
    panel.query.set('zzz');
    expect(panel.visiblePanoRows()).toEqual([]);
  });
});

describe('UT-9703 パノラマが見つからないマスクがあると「書き出し…」を押せず、ツールチップに「パノラマが見つからないマスクがあります」', () => {
  it('exportBlock が mask2dTarget', () => {
    const { panel, f } = makePanel({ rows: [row('a', 'A')] });
    f.masks2d.set([pv('lost', null)]);
    f.exportBlock.set('mask2dTarget');
    expect(panel.exportBlockText()).toBe('mask.export.block.mask2dTarget');
    panel.runExport();
    expect(f.calls.mock.calls).toEqual([]);
    expect(lookup(dict('ja'), 'mask.export.block.mask2dTarget')).toBe('パノラマが見つからないマスクがあります');
    expect(typeof lookup(dict('en'), 'mask.export.block.mask2dTarget')).toBe('string');
  });
});

describe('UT-9704 メニュー・行の編集からパノラマのマスクのセッションを始めたら、埋め込みの姿なら右パネルの区画「マスク」を開いたままにする', () => {
  it('embed: 区画が閉じている・別の区画なら開く。開いていれば書かない。float・始められなければ書かない', async () => {
    const { panel, f } = makePanel();
    f.panoKind.set('pano');
    f.shown.set([1_000_012]);
    f.masks2d.set([pv('p1', 1_000_012)]);
    f.settings.set(mergeSettings(f.settings(), { panels: { right: { open: false, section: 'poi' } } }));
    panel.addPano('rect');
    expect(f.patches).toEqual([{ panels: { right: { open: true, section: 'mask' } } }]);
    f.settings.set(mergeSettings(f.settings(), { panels: { right: { open: true, section: 'mask' } } }));
    panel.addPano('polygon');
    panel.editPano(panel.panoRows()[0]!);
    await Promise.resolve();
    await Promise.resolve();
    expect(f.patches).toHaveLength(1);
    // 行の編集: 開いた後に別の区画へ替わっていれば開き直す。
    f.settings.set(mergeSettings(f.settings(), { panels: { right: { open: true, section: 'hideVolume' } } }));
    panel.editPano(panel.panoRows()[0]!);
    await Promise.resolve();
    await Promise.resolve();
    expect(f.patches).toHaveLength(2);
    expect(f.patches[1]).toEqual({ panels: { right: { open: true, section: 'mask' } } });
    // 始められなかった・float なら書かない。
    f.settings.set(mergeSettings(f.settings(), { panels: { right: { open: false } } }));
    f.panoStarts.set(false);
    panel.addPano('rect');
    f.panoStarts.set(true);
    f.settings.set(mergeSettings(f.settings(), { panels: { hideVolume: { dock: 'float' } } }));
    panel.addPano('rect');
    await Promise.resolve();
    expect(f.patches).toHaveLength(2);
  });
});

describe('UT-9808 結果の行は NVD の書き出しなら「この NVD を開く」・開けなかった文・注記を出し、bundle なら今の文言で注記を出さない(詳細設計 §75.2)', () => {
  it('exportNvd・原文・文言', () => {
    const { panel, f } = makePanel();
    expect(panel.exportNvd()).toBe(false);
    f.exportState.set({ kind: 'done', outputName: 'site_masked.nvd', elapsedMs: 5, warnings: [], format: 'nvd' });
    expect(panel.exportNvd()).toBe(true);
    f.exportState.set({ kind: 'done', outputName: 'site_masked.bundle', elapsedMs: 5, warnings: [], format: 'bundle' });
    expect(panel.exportNvd()).toBe(false);
    f.exportState.set({ kind: 'failed', code: 'WHAT', warnings: [] });
    expect(panel.exportNvd()).toBe(false);
    const result = exportCase('default');
    // 注記は結果の文の行の下・ボタンの前(done のときだけ)。
    expect(result).toMatch(
      /class="export-result-line"[\s\S]*@if \(exportState\(\)\.kind === 'done'\) \{[\s\S]*?@if \(exportNvd\(\)\) \{\s*<p class="export-nvd-note" data-testid="mask-export-nvd-note">\{\{ i18n\.t\('mask\.export\.nvdNote'\) \}\}<\/p>\s*\}\s*<div class="state-actions">/,
    );
    expect(result).toContain(`data-testid="mask-export-open" (click)="openExport()">{{ i18n.t(exportNvd() ? 'mask.export.openNvd' : 'mask.export.open') }}`);
    expect(result).toContain(`{{ i18n.t(exportNvd() ? 'mask.export.openFailedNvd' : 'mask.export.openFailed') }}`);
    // 注記の色は注意の見出しと同じ(新しい色・大きさを足さない)。
    expect(read('app/mask-panel.ts')).toContain('.export-nvd-note { margin: 0; color: var(--muted); }');
    expect(lookup(dict('ja'), 'mask.export.open')).toBe('この bundle を開く');
    expect(lookup(dict('ja'), 'mask.export.openNvd')).toBe('この NVD を開く');
    expect(lookup(dict('ja'), 'mask.export.openFailedNvd')).toBe('書き出した NVD を開けませんでした');
    expect(lookup(dict('ja'), 'mask.export.nvdNote')).toBe('qualitymap.png などの上面の図は元のまま写しました。切り取った物の形が残っていることがあります');
    expect(lookup(dict('en'), 'mask.export.openNvd')).toBe('Open this NVD');
    expect(lookup(dict('en'), 'mask.export.openFailedNvd')).toBe('Could not open the exported NVD');
    expect(lookup(dict('en'), 'mask.export.nvdNote')).toBe('Top-view images such as qualitymap.png were copied unchanged. Shapes of removed objects may remain in them.');
  });
});

describe('UT-10004 c・UT-10003 d. 区画の部品: 数え上げが動いていなければ数の無い行は「—」。知らせと「もう一度試す」は stopped のほか unavailable でも出し、文言を分ける', () => {
  it('UT-10004 c. countText', () => {
    const rows = [row('a', 'A')];
    const { panel, f } = makePanel({ rows });
    f.countRunning.set(false);
    expect(panel.countText(rows[0]!)).toBe('mask.count.blocked');
    f.countRunning.set(true);
    expect(panel.countText(rows[0]!)).toBe('mask.count.waiting');
  });
  it('UT-10003 d. 原文と辞書', () => {
    expect(TPL).toContain("<p>{{ i18n.t(preview.block() === 'stopped' ? 'mask.service.stopped' : 'mask.service.unavailable') }}</p>");
    expect(lookup(dict('ja'), 'mask.service.unavailable')).toBe('マスクのヘルパーを使えないため、数え上げとプレビューを使えません。');
    expect(lookup(dict('en'), 'mask.service.unavailable')).toBe('The mask helper is not available, so counting and the previews cannot be used.');
  });
});
