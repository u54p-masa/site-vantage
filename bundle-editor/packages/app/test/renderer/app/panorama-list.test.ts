// renderer/app/panorama-list.ts の下の枠(機能設計 §2.8・詳細設計 §4.46。test-unit/app-dataset-list.yml の UT-1013・UT-1014)。
// PanoramaList を root の範囲の環境の Injector で作り(テンプレートは描かない)、入力 dataset はテンプレートが入れるのと同じ口で入れる。行の配線は原文で照らす。
// HitCountService は結果が空の偽物、FloorService は選択だけの偽物。requestAnimationFrame は頼まれた数だけを数える偽物。
import '@angular/compiler';
import { ElementRef, signal, ɵSIGNAL as SIGNAL, type InputSignal } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PanoramaList } from '../../../src/renderer/app/panorama-list.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import { FloorService } from '../../../src/renderer/services/floor.service.ts';
import { HitCountService } from '../../../src/renderer/services/hit-count.service.ts';
import { NavigationService } from '../../../src/renderer/services/navigation.service.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import { v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

/** signal の入力に値を入れる(テンプレートが入れるのと同じ口)。 */
function setInput<T>(input: InputSignal<T>, value: T): void {
  const node = (input as unknown as Record<symbol, { applyValueToInputSignal(node: unknown, value: T): void }>)[SIGNAL]!;
  node.applyValueToInputSignal(node, value);
}

const pano = (dataset: number, name: string) =>
  ({ key: `${dataset}/${name}`, dataset, index: 0, name, position: [0, 0, 0], quaternion: [0, 0, 0, 1], footprint: [0, 0, 0], hidden: false, hasNvr: true, floor: 0 }) as unknown as BundleSummary['panoramas'][number];

function summaryS(): BundleSummary {
  const ds = (position: number, displayName: string) => ({ position, folder: `f${position}`, displayName, panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] as const, points: null, hasMap: false, mapFloor: null });
  return {
    bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: 'SN1', siteName: '', kind: 'bundle' },
    datasets: [ds(0, 'A'), ds(1, 'B'), ds(2, 'C')],
    // 要約の順(番号の順)。データセットをまたいで混ぜる。
    panoramas: [pano(0, '00000'), pano(1, '00000'), pano(0, '00001'), pano(1, '00001'), pano(1, '00002')],
    floors: [],
    warnings: [],
  } as unknown as BundleSummary;
}

interface Exposed {
  readonly dataset: InputSignal<number | null>;
  title(): string | null;
  panoramas(): readonly { key: string }[];
}

/** effect が流れるのを待つ(zoneless の予定はタイマーで流れる)。 */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// 試験の後に流れる effect が偽物の requestAnimationFrame を使い終えてから戻す。
afterEach(async () => {
  await settle();
  vi.unstubAllGlobals();
});

function make() {
  vi.stubGlobal('requestAnimationFrame', () => 0);
  const summary = signal<BundleSummary | null>(summaryS());
  const session: Pick<BundleSession, 'summary'> = { summary };
  const hits: Pick<HitCountService, 'results' | 'availability'> = { results: signal(new Map()), availability: signal('unavailable') };
  const floors: Pick<FloorService, 'selectedFloors'> = { selectedFloors: signal(null) };
  const w = world(v0());
  const list = w.create(() => new PanoramaList(), [
    { provide: BundleSession, useValue: session },
    { provide: NavigationService, useValue: new NavigationService() },
    { provide: HitCountService, useValue: hits },
    { provide: FloorService, useValue: floors },
    { provide: ElementRef, useValue: new ElementRef({}) },
  ]) as unknown as Exposed;
  return { list, summary };
}

describe('UT-1013 下の枠は選んでいるデータセットの地点を要約の順に並べ、見出しはその表示名で、データセットが無い・null なら見出しも行も無い', () => {
  it('UT-1013 a〜e', () => {
    const m = make();
    const seen: unknown[] = [];
    const look = () => seen.push([m.list.title(), m.list.panoramas().map((p) => p.key)]);
    look(); // a. 既定(null)
    setInput(m.list.dataset, 1);
    look(); // b. B
    setInput(m.list.dataset, 0);
    look(); // c. A
    setInput(m.list.dataset, 2);
    look(); // d. 地点の無い C
    m.summary.set(null);
    look(); // e. 要約が無い
    expect(seen).toEqual([
      [null, []],
      ['B', ['1/00000', '1/00001', '1/00002']],
      ['A', ['0/00000', '0/00001']],
      ['C', []],
      [null, []],
    ]);
  });
});

describe('UT-1014 下の枠の行の配線(原文): 行・「● N」・見出しの口と、押すと移る・今の地点・灰色・薄め・画像なしの選べなさ、今の地点と選んでいるデータセットの変化で送る effect', () => {
  const src = source('panorama-list.ts');

  it('UT-1014 1 行と見出し', () => {
    const row = tagWith(src, `[attr.data-testid]="'pano-' + p.key"`);
    for (const attr of [
      '[attr.data-key]="p.key"',
      '[class.selected]="p.key === nav.current()"',
      '[class.gray]="p.hidden || !p.hasNvr"',
      '[class.dim]="isRowDimmed(floor(), p.floor)"',
      '[disabled]="!p.hasNvr"',
      '(click)="nav.moveTo(p.key)"',
    ])
      expect(row).toContain(attr);
    expect(tagWith(src, `[attr.data-testid]="'mark-' + p.key"`)).toContain('class="mark"');
    expect(src).toContain(`{{ i18n.t('maskList.mark', { count: n }) }}`);
    expect(src).toContain(`{{ i18n.t('list.hidden') }}`);
    expect(src).toContain(`{{ i18n.t('list.noImage') }}`);
    expect(tagWith(src, 'data-testid="pano-list-title"')).toContain('class="title"');
    expect(src).toContain(`{{ i18n.t('list.panoramasOf', { name: t }) }}`);
  });

  it('UT-1014 2 effect', () => {
    expect(src).toMatch(/const key = this\.nav\.current\(\);\s*this\.dataset\(\);\s*untracked\(/);
    expect(src).toMatch(/if \(el\) el\.scrollIntoView\(\{ block: 'nearest' \}\);\s*else host\.scrollTop = 0;/);
  });
});
