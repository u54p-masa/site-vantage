// 属性編集のモードに足すマスクの処理の欄(詳細設計 §73.5.4。単体試験仕様 test-unit/mask.yml の UT-9431〜UT-9433)。
// MaskService は作り物(draft の signal と、setPanorama・setPointCloud を記録する関数)。部品は TestBed なしで注入の文脈で作り、出す条件と押下の口を試験から呼ぶ。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { MaskAttributes } from '../../../src/renderer/app/mask-attributes.ts';
import { MASK_FILL_SECRET } from '../../../src/renderer/app/mask-ui.ts';
import { I18nService } from '../../../src/renderer/services/i18n.service.ts';
import { MaskService, type MaskDraft } from '../../../src/renderer/services/mask.service.ts';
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
}

const draft = (panorama: VolumePanoramaMethod, pointCloud: CloudProcess): MaskDraft => ({ panorama: { method: panorama, strengthDeg: 1, fillColor: '#808080' }, pointCloud: { method: pointCloud, strengthCm: 5, fillColor: '#808080' } });

function make(initial: MaskDraft | null) {
  const d = signal<MaskDraft | null>(initial);
  const setPanorama = vi.fn();
  const setPointCloud = vi.fn();
  const injector = Injector.create({
    providers: [
      { provide: MaskService, useValue: { draft: d, setPanorama, setPointCloud } },
      { provide: I18nService, useValue: { t: (k: string) => k } satisfies Pick<I18nService, 't'> },
    ],
  });
  const view = runInInjectionContext(injector, () => new MaskAttributes()) as unknown as AttrView;
  return { view, d, setPanorama, setPointCloud };
}

describe('UT-9431 パノラマ: gaussian は強さ(0.1〜5.0)だけ、fill は色だけ、none はどちらも出さない', () => {
  it('方式ごとの欄', () => {
    const { view, d } = make(draft('gaussian', 'cut'));
    expect([view.panoramaStrengthShown(), view.panoramaColorShown()]).toEqual([true, false]);
    expect([view.degMin, view.degMax]).toEqual([0.1, 5]);
    d.set(draft('mosaic', 'cut'));
    expect([view.panoramaStrengthShown(), view.panoramaColorShown()]).toEqual([true, false]);
    d.set(draft('fill', 'cut'));
    expect([view.panoramaStrengthShown(), view.panoramaColorShown()]).toEqual([false, true]);
    d.set(draft('none', 'cut'));
    expect([view.panoramaStrengthShown(), view.panoramaColorShown()]).toEqual([false, false]);
    // セッションが無ければ何も出さない。
    d.set(null);
    expect([view.panoramaStrengthShown(), view.panoramaColorShown(), view.cloudStrengthShown(), view.cloudColorShown()]).toEqual([false, false, false, false]);
    expect(TPL).toMatch(/@if \(mask\.draft\(\); as d\) \{/);
    expect(TPL).toMatch(/@if \(panoramaStrengthShown\(\)\) \{\s*<label class="strength">[\s\S]*?type="range" data-testid="mask-attr-panorama-strength" \[min\]="degMin" \[max\]="degMax" \[step\]="degStep"/);
    expect(TPL).toMatch(/@if \(panoramaColorShown\(\)\) \{\s*<div class="swatches"[^>]*data-testid="mask-attr-panorama-colors"/);
    // 数値の欄は持たない(値はスライダーの横に文字で出す)。
    expect(TPL).not.toContain('type="number"');
  });
});

describe('UT-9432 パノラマの方式・強さ・色の押下は setPanorama へ渡す。強さ 1.26 は 1.3、㊙ の模様はパノラマだけ', () => {
  it('押下', () => {
    const { view, setPanorama } = make(draft('fill', 'cut'));
    view.setPanoramaMethod('mosaic');
    view.setPanoramaStrength(1.26);
    view.setPanoramaColor('#000000');
    view.setPanoramaColor(MASK_FILL_SECRET);
    expect(setPanorama.mock.calls).toEqual([[{ method: 'mosaic' }], [{ strengthDeg: 1.3 }], [{ fillColor: '#000000' }], [{ fillColor: 'secret' }]]);
    expect(view.panoramaSwatches).toContain('secret');
    expect(view.panoramaSwatches).toContain('average');
    expect(TPL).toContain(`(click)="setPanoramaMethod(m)"`);
    expect(TPL).toContain(`(input)="setPanoramaStrength(numberOf($event))"`);
    expect(TPL).toContain(`(click)="setPanoramaColor(c)"`);
    expect(TPL).toContain(`(change)="setPanoramaColor(textOf($event))"`);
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
