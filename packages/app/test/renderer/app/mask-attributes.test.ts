// 属性編集のモードに足すマスクの処理の欄(詳細設計 §73.5.4・§73.13.4。単体試験仕様 test-unit/mask.yml の UT-9431〜UT-9433、mask-4.yml の UT-9547)。
// MaskService・MaskPreviewService・HideVolumeService・SiteService・PanoViewService は作り物(draft の signal と、setPanorama・setPointCloud を記録する関数)。部品は TestBed なしで注入の文脈で作り、出す条件と押下の口を試験から呼ぶ。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { MaskAttributes } from '../../../src/renderer/app/mask-attributes.ts';
import { MaskPanoramaProcess } from '../../../src/renderer/app/mask-panorama-process.ts';
import { MASK_FILL_SECRET } from '../../../src/renderer/app/mask-ui.ts';
import { I18nService } from '../../../src/renderer/services/i18n.service.ts';
import { MaskService, type MaskDraft } from '../../../src/renderer/services/mask.service.ts';
import { MaskPreviewService, type MaskCount, type MaskPreviewBlock } from '../../../src/renderer/services/mask-preview.service.ts';
import { HideVolumeService } from '../../../src/renderer/services/hide-volume.service.ts';
import { PanoViewService } from '../../../src/renderer/services/pano-view.service.ts';
import { SiteService } from '../../../src/renderer/services/site.service.ts';
import type { MaskHitRow } from '../../../src/renderer/app/mask-count-ui.ts';
import type { CloudProcess, VolumePanoramaMethod } from '../../../src/shared/be-core.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src', 'renderer', p), 'utf8');
const TPL = /template: `([\s\S]*?)`,\n  styles:/.exec(read('app/mask-attributes.ts'))![1]!;

interface AttrView {
  panoramaStrengthShown(): boolean;
  panoramaColorShown(): boolean;
  cloudStrengthShown(): boolean;
  cloudColorShown(): boolean;
  panoramaSwatches: readonly string[];
  cloudSwatches: readonly string[];
  degMin: number;
  degMax: number;
  cmMin: number;
  cmMax: number;
  setPanoramaMethod(m: VolumePanoramaMethod): void;
  setPanoramaStrength(v: number): void;
  setPanoramaColor(c: string): void;
  setCloudMethod(m: CloudProcess): void;
  setCloudStrength(v: number): void;
  setCloudColor(c: string): void;
  hitTarget(): string | null;
  hitCountText(): string;
  hitRows(): MaskHitRow[];
  openHit(r: MaskHitRow): void;
}

const draft = (panorama: VolumePanoramaMethod, pointCloud: CloudProcess): MaskDraft => ({ panorama: { method: panorama, strengthDeg: 1, fillColor: '#808080' }, pointCloud: { method: pointCloud, strengthCm: 5, fillColor: '#808080' } });

function make(initial: MaskDraft | null) {
  const d = signal<MaskDraft | null>(initial);
  const setPanorama = vi.fn();
  const setPointCloud = vi.fn();
  const session = signal<{ readonly kind: 'create' | 'edit'; readonly targetId: string | null } | null>({ kind: 'edit', targetId: 'a' });
  const counts = signal<ReadonlyMap<string, MaskCount>>(new Map());
  const block = signal<MaskPreviewBlock | null>(null);
  const countFailed = signal(false);
  const datasets = signal([
    { id: 1, label: '1 階', visible: true },
    { id: 2, label: '2 階', visible: false },
  ]);
  const panos = signal<readonly { imageId: number }[]>([{ imageId: 1000003 }]);
  const open = vi.fn(async () => true);
  const injector = Injector.create({
    providers: [
      { provide: MaskService, useValue: { draft: d, setPanorama, setPointCloud } },
      { provide: MaskPreviewService, useValue: { counts, block, countFailed, countRunning: signal(true) } },
      { provide: HideVolumeService, useValue: { session } },
      { provide: SiteService, useValue: { datasets } },
      { provide: PanoViewService, useValue: { panos, open } },
      { provide: I18nService, useValue: { t: (k: string, p?: Record<string, unknown>) => (p === undefined ? k : `${k}${JSON.stringify(p)}`) } satisfies Pick<I18nService, 't'> },
    ],
  });
  const view = runInInjectionContext(injector, () => new MaskAttributes()) as unknown as AttrView;
  return { view, d, setPanorama, setPointCloud, session, counts, block, countFailed, datasets, panos, open };
}

// パノラマの処理の欄は共有の部品(MaskPanoramaProcess)へ切り出した。値の入力は signal の入力なので、試験は value を作り物の signal に替えた派生で読む。
const PTPL = /template: `([\s\S]*?)`,\n  styles:/.exec(read('app/mask-panorama-process.ts'))![1]!;

function makeProcess(method: VolumePanoramaMethod) {
  const value = signal({ method, strengthDeg: 1, fillColor: '#808080' });
  const patches: unknown[] = [];
  const injector = Injector.create({ providers: [{ provide: I18nService, useValue: { t: (k: string) => k } satisfies Pick<I18nService, 't'> }] });
  class Probe extends MaskPanoramaProcess {
    constructor() {
      super();
      (this as unknown as { value: unknown }).value = value;
      this.patch.subscribe((p) => patches.push(p));
    }
  }
  const view = runInInjectionContext(injector, () => new Probe()) as unknown as AttrView & { methods(): unknown };
  return { view, value, patches };
}

describe('UT-9431 パノラマ: gaussian は強さ(0.1〜5.0)だけ、fill は色だけ、none はどちらも出さない', () => {
  it('下書きが null(セッション無し)なら欄を出さず、強さ・色の出す条件も偽。下書きが入れば方式のとおり(統合の残りで、切り出しで失った確かめを戻した)', () => {
    const { view, d } = make(null);
    expect([view.cloudStrengthShown(), view.cloudColorShown()]).toEqual([false, false]);
    d.set(draft('gaussian', 'blur'));
    expect([view.cloudStrengthShown(), view.cloudColorShown()]).toEqual([true, false]);
    d.set(null);
    expect([view.cloudStrengthShown(), view.cloudColorShown()]).toEqual([false, false]);
    // パノラマの処理の欄(共有の部品)は、下書きのあるときだけ置く。
    const guard = TPL.indexOf('@if (mask.draft(); as d) {');
    expect(guard).toBeGreaterThanOrEqual(0);
    expect(TPL.indexOf('<sv-mask-panorama-process ')).toBeGreaterThan(guard);
  });
  it('方式ごとの欄', () => {
    const { view, value } = makeProcess('gaussian');
    expect([view.panoramaStrengthShown(), view.panoramaColorShown()]).toEqual([true, false]);
    expect([view.degMin, view.degMax]).toEqual([0.1, 5]);
    value.set({ ...value(), method: 'mosaic' });
    expect([view.panoramaStrengthShown(), view.panoramaColorShown()]).toEqual([true, false]);
    value.set({ ...value(), method: 'fill' });
    expect([view.panoramaStrengthShown(), view.panoramaColorShown()]).toEqual([false, true]);
    value.set({ ...value(), method: 'none' });
    expect([view.panoramaStrengthShown(), view.panoramaColorShown()]).toEqual([false, false]);
    // セッションが無ければ何も出さない(3D の属性の欄は draft が無ければ全体を出さない)。
    expect(TPL).toMatch(/@if \(mask\.draft\(\); as d\) \{/);
    expect(TPL).toMatch(/<sv-mask-panorama-process \[value\]="d\.panorama" \[methods\]="panoramaMethods" \(patch\)="mask\.setPanorama\(\$event\)" \/>/);
    expect(PTPL).toMatch(/@if \(panoramaStrengthShown\(\)\) \{\s*<label class="strength">[\s\S]*?type="range" data-testid="mask-attr-panorama-strength" \[min\]="degMin" \[max\]="degMax" \[step\]="degStep"/);
    expect(PTPL).toMatch(/@if \(panoramaColorShown\(\)\) \{\s*<div class="swatches"[^>]*data-testid="mask-attr-panorama-colors"/);
    // 数値の欄は持たない(値はスライダーの横に文字で出す)。
    expect(TPL).not.toContain('type="number"');
    expect(PTPL).not.toContain('type="number"');
  });
});

describe('UT-9432 パノラマの方式・強さ・色の押下は patch(setPanorama)へ渡す。強さ 1.26 は 1.3、㊙ の模様はパノラマだけ', () => {
  it('押下', () => {
    const { view, patches } = makeProcess('fill');
    view.setPanoramaMethod('mosaic');
    view.setPanoramaStrength(1.26);
    view.setPanoramaColor('#000000');
    view.setPanoramaColor(MASK_FILL_SECRET);
    expect(patches).toEqual([{ method: 'mosaic' }, { strengthDeg: 1.3 }, { fillColor: '#000000' }, { fillColor: 'secret' }]);
    expect(view.panoramaSwatches).toContain('secret');
    expect(view.panoramaSwatches).toContain('average');
    expect(PTPL).toContain(`(click)="setPanoramaMethod(m)"`);
    expect(PTPL).toContain(`(input)="setPanoramaStrength(numberOf($event))"`);
    expect(PTPL).toContain(`(click)="setPanoramaColor(c)"`);
    expect(PTPL).toContain(`(change)="setPanoramaColor(textOf($event))"`);
    // 3D の属性の欄は patch を MaskService.setPanorama へ渡し、4 つの方式(なし を含む)を出す。
    expect(TPL).toContain('(patch)="mask.setPanorama($event)"');
    expect(read('app/mask-ui.ts')).toContain("MASK_PANORAMA_METHODS: readonly VolumePanoramaMethod[] = ['gaussian', 'mosaic', 'fill', 'none']");
  });
});

describe('UT-9433 点群: cut は強さも色も出さない、blur は強さ(1〜30)、fill は色(㊙ の模様は出さない)', () => {
  it('方式ごとの欄と押下', () => {
    const { view, d, setPointCloud } = make(draft('none', 'cut'));
    expect([view.cloudStrengthShown(), view.cloudColorShown()]).toEqual([false, false]);
    d.set(draft('none', 'blur'));
    expect([view.cloudStrengthShown(), view.cloudColorShown()]).toEqual([true, false]);
    expect([view.cmMin, view.cmMax]).toEqual([1, 30]);
    d.set(draft('none', 'mosaic'));
    expect([view.cloudStrengthShown(), view.cloudColorShown()]).toEqual([true, false]);
    d.set(draft('none', 'fill'));
    expect([view.cloudStrengthShown(), view.cloudColorShown()]).toEqual([false, true]);
    expect(view.cloudSwatches).not.toContain('secret');
    expect(view.cloudSwatches).toHaveLength(10);
    view.setCloudMethod('blur');
    view.setCloudStrength(5.6);
    view.setCloudStrength(99);
    view.setCloudColor('average');
    view.setCloudColor(MASK_FILL_SECRET);
    expect(setPointCloud.mock.calls).toEqual([[{ method: 'blur' }], [{ strengthCm: 6 }], [{ strengthCm: 30 }], [{ fillColor: 'average' }]]);
    expect(TPL).toMatch(/@if \(cloudStrengthShown\(\)\) \{\s*<label class="strength">[\s\S]*?type="range" data-testid="mask-attr-cloud-strength" \[min\]="cmMin" \[max\]="cmMax" step="1"/);
    expect(TPL).toMatch(/@for \(c of cloudSwatches; track c\)/);
  });

  it('客の attributes は app.config から MaskAttributes を渡す', () => {
    const cfg = read('app.config.ts');
    expect(cfg).toContain('attributes: MaskAttributes,');
  });
});

describe('UT-9547 編集中の区画の写るパノラマの一覧: found の順の行、移れない行は押せず理由を出す、押すと open(imageId)。追加のセッションは「保存すると数えます」', () => {
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  it('行・数・押下', async () => {
    const t = make(draft('gaussian', 'cut'));
    expect(t.view.hitTarget()).toBe('a');
    expect(t.view.hitRows()).toEqual([]);
    expect(t.view.hitCountText()).toBe('mask.count.waiting');
    t.counts.set(new Map<string, MaskCount>([['a', { kind: 'counting', done: 3, total: 9, found: [2000007, 1000003, 4000001], unreadable: 0 }]]));
    expect(t.view.hitCountText()).toBe('mask.count.counting{"done":3,"total":9}');
    const rows = t.view.hitRows();
    expect(rows).toEqual([
      { imageId: 2000007, label: '2 階 #7', index: 7, navigable: false },
      { imageId: 1000003, label: '1 階 #3', index: 3, navigable: true },
      { imageId: 4000001, label: 'mask.attr.hits.dataset{"id":4} #1', index: 1, navigable: false },
    ]);
    t.view.openHit(rows[0]!);
    t.view.openHit(rows[2]!);
    expect(t.open).not.toHaveBeenCalled();
    t.view.openHit(rows[1]!);
    await flush();
    expect(t.open).toHaveBeenCalledWith(1000003);
    // 2 階を表示に戻すと(表示しているパノラマに入ると)移れる行になる(Review Focus 5)。
    t.panos.set([{ imageId: 1000003 }, { imageId: 2000007 }]);
    expect(t.view.hitRows()[0]!.navigable).toBe(true);
    // 処理の欄のパノラマが「なし」なら添え書き、使えないときは「—」。
    t.d.set(draft('none', 'cut'));
    expect(t.view.hitCountText()).toBe('mask.count.counting{"done":3,"total":9} mask.count.panoramaNone');
    t.block.set('stopped');
    expect(t.view.hitCountText()).toBe('mask.count.blocked mask.count.panoramaNone');
  });
  it('追加のセッションは保存の後で数える', () => {
    const t = make(draft('gaussian', 'cut'));
    t.session.set({ kind: 'create', targetId: null });
    expect(t.view.hitTarget()).toBeNull();
    expect(t.view.hitRows()).toEqual([]);
  });
  it('原文: 処理の欄の下に一覧、行は aria-disabled と理由のツールチップ、押下は openHit。追加は unsaved', () => {
    const at = TPL.indexOf('data-testid="mask-attr-panos"');
    expect(at).toBeGreaterThan(TPL.indexOf('data-testid="mask-attr-cloud"'));
    expect(TPL).toMatch(/@if \(hitTarget\(\) !== null\) \{[\s\S]*?@for \(h of hitRows\(\); track h\.imageId\)[\s\S]*?data-testid="mask-attr-pano" [^>]*\[attr\.aria-disabled\]="!h\.navigable \|\| null" \[svTooltip\]="i18n\.t\(h\.navigable \? 'mask\.attr\.hits\.open' : 'mask\.attr\.hits\.hidden'\)" \(click\)="openHit\(h\)">\{\{ h\.label \}\}<\/button>[\s\S]*?\} @else \{\s*<span class="hits-count" data-testid="mask-attr-panos-unsaved">\{\{ i18n\.t\('mask\.attr\.hits\.unsaved'\) \}\}<\/span>/);
    const ja = JSON.parse(read('i18n/ja.json')) as { mask: { attr: { hits: Record<string, string> } } };
    expect(ja.mask.attr.hits['unsaved']).toBe('保存すると数えます');
    const en = JSON.parse(read('i18n/en.json')) as { mask: { attr: { hits: Record<string, string> } } };
    for (const k of ['title', 'unsaved', 'hidden', 'open', 'dataset']) {
      expect(typeof ja.mask.attr.hits[k], k).toBe('string');
      expect(typeof en.mask.attr.hits[k], k).toBe('string');
    }
  });
});
