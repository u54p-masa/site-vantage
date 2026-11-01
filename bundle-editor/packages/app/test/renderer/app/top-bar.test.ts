// renderer/app/top-bar.ts のフロアセレクタ(詳細設計 §4.60。test-unit/app-floor-names.yml の UT-1314)。
// TopBar を root の範囲の環境の Injector で作り(テンプレートは描かない)、FloorService は選択肢と選択だけの偽物にする。
import '@angular/compiler';
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { TopBar } from '../../../src/renderer/app/top-bar.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import { ExportSession } from '../../../src/renderer/services/export-session.service.ts';
import { FloorService } from '../../../src/renderer/services/floor.service.ts';
import { NavigationService } from '../../../src/renderer/services/navigation.service.ts';
import type { FloorOption } from '../../../src/shared/floors.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import { t, v0 } from '../edit/fixtures.ts';
import { source, world } from './component-world.ts';

interface Exposed {
  floorOptions(): readonly { readonly value: string; readonly label: string }[];
  selectFloor(event: Event): void;
}

const OPTIONS: readonly FloorOption[] = [null, 'all', '1F', ''].map((name) => ({ name, disabled: false }));

function make() {
  const selects: (string | null)[] = [];
  const selected = signal<string | null>('1F');
  const floors: Pick<FloorService, 'options' | 'selected' | 'select'> = { options: signal(OPTIONS), selected, select: (name) => void selects.push(name) };
  const session: Pick<BundleSession, 'summary'> = { summary: signal<BundleSummary | null>(null) };
  const exporter: Pick<ExportSession, 'canExport'> = { canExport: signal(false) };
  const bar = world(v0()).create(() => new TopBar(), [
    { provide: FloorService, useValue: floors },
    { provide: BundleSession, useValue: session },
    { provide: NavigationService, useValue: new NavigationService() },
    { provide: ExportSession, useValue: exporter },
  ]) as unknown as Exposed;
  /** select の要素の値を value にして change を送り、送った後の要素の値を返す。 */
  const change = (value: string): string => {
    const target = { value };
    bar.selectFloor({ target } as unknown as Event);
    return target.value;
  };
  return { bar, selects, change };
}

describe('UT-1314 TopBar の value は全階が all、階名は階名の中の位置で、表示は階名そのもの、選べなかったときは今の selected の value へ戻す', () => {
  it('UT-1314 a value と表示の列', () => {
    const { bar } = make();
    expect(bar.floorOptions().map((o) => [o.value, o.label])).toEqual([['all', t('topBar.allFloors')], ['0', 'all'], ['1', '1F'], ['2', '']]);
  });
  it('UT-1314 b〜d change', () => {
    const { selects, change } = make();
    change('2');
    expect(selects).toEqual(['']);
    expect(change('0')).toBe('1');
    expect(selects).toEqual(['', 'all']);
    change('all');
    expect(selects).toEqual(['', 'all', null]);
  });
  it('UT-1314 e 原文の data-testid', () => {
    expect(source('top-bar.ts')).toContain(`[attr.data-testid]="'floor-option-' + o.value"`);
  });
});
