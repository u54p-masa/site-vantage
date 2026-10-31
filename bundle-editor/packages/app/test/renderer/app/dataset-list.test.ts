// renderer/app/dataset-list.ts の見出しの行(詳細設計 §4.37・§4.22。test-unit/app-dataset-style.yml の UT-847)と、
// 点群の目のボタン(詳細設計 §4.45。test-unit/app-cloud-dataset-visibility.yml の UT-1005)。
// DatasetList を root の範囲の環境の Injector で作り(テンプレートは描かない)、見出しの行の配線は原文で照らす。
// DatasetStyleService は numbered と colors を試験が書き換えられ、呼び出しを記録する偽物。
import '@angular/compiler';
import { ElementRef, signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { DatasetList } from '../../../src/renderer/app/dataset-list.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import { DatasetStyleService } from '../../../src/renderer/services/dataset-style.service.ts';
import { FloorService } from '../../../src/renderer/services/floor.service.ts';
import { HitCountService } from '../../../src/renderer/services/hit-count.service.ts';
import { NavigationService } from '../../../src/renderer/services/navigation.service.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import { v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

const K = ['#56b4e9', '#d55e00', '#009e73'];

function summaryS(): BundleSummary {
  const ds = (position: number, folder: string) => ({ position, folder, displayName: folder, panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] as const, points: null, hasMap: false, mapFloor: null });
  return {
    bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: 'SN1', siteName: '' },
    datasets: [ds(0, 'ds_a'), ds(1, 'ds_b'), ds(2, 'ds_c')],
    panoramas: [],
    floors: [],
    warnings: [],
  };
}

interface Exposed {
  toggle(position: number): void;
  isOpen(position: number): boolean;
  colorOf(position: number): string;
  numbersOn(position: number): boolean;
  toggleNumbers(position: number): void;
  cloudShown(position: number): boolean;
  toggleCloud(position: number, event: Pick<MouseEvent, 'altKey'>): void;
  togglePicker(position: number, anchor: HTMLElement): void;
  picker(): { position: number } | null;
}

function make() {
  const summary = signal<BundleSummary | null>(summaryS());
  const calls: (readonly [string, number])[] = [];
  const colors = signal<ReadonlyMap<number, string>>(new Map(K.map((c, i) => [i, c])));
  const numbered = signal<ReadonlySet<number>>(new Set());
  const hiddenClouds = signal<ReadonlySet<number>>(new Set());
  const clouds: (readonly [number, boolean])[] = [];
  const style: Pick<DatasetStyleService, 'colors' | 'numbered' | 'toggleNumbers' | 'hiddenClouds' | 'toggleCloud'> = {
    colors,
    numbered,
    toggleNumbers: (position) => void calls.push(['toggleNumbers', position]),
    hiddenClouds,
    toggleCloud: (position, solo) => void clouds.push([position, solo]),
  };
  const session: Pick<BundleSession, 'summary'> = { summary };
  const hits: Pick<HitCountService, 'results' | 'availability'> = { results: signal(new Map()), availability: signal('unavailable') };
  const floors: Pick<FloorService, 'selected'> = { selected: signal(null) };
  const w = world(v0());
  const list = w.create(() => new DatasetList(), [
    { provide: BundleSession, useValue: session },
    { provide: NavigationService, useValue: new NavigationService() },
    { provide: HitCountService, useValue: hits },
    { provide: FloorService, useValue: floors },
    { provide: DatasetStyleService, useValue: style },
    { provide: ElementRef, useValue: new ElementRef({}) },
  ]) as unknown as Exposed;
  for (const p of [0, 1, 2]) list.toggle(p);
  const opened = () => new Set([0, 1, 2].filter((p) => list.isOpen(p)));
  return { list, calls, colors, numbered, summary, opened, hiddenClouds, clouds };
}

describe('UT-847 見出しの行の色の見本と「#」は畳む・広げるを切り替えず、「#」は aria-pressed を ON / OFF に合わせ、色を選ぶ枠は 1 つだけ開いて要約が替わると閉じる', () => {
  const src = source('dataset-list.ts');

  it('UT-847 見出しの行の配線(原文): 畳む・広げるのボタンと並べ、色の見本と「#」は押しても toggle を呼ばない', () => {
    const row = src.slice(src.indexOf('<div class="head-row"'), src.indexOf('</div>', src.indexOf('<div class="head-row"')));
    expect(row).toContain('[class.dim]="offFloor().has(g.position)"');
    // 畳む・広げるのボタンは色の見本と「#」を中に持たない(ボタンの中にボタンを置かない)。
    const head = row.slice(row.indexOf('<button class="head"'), row.indexOf('</button>') + '</button>'.length);
    expect(head).toContain('(click)="toggle(g.position)"');
    expect(head).not.toContain('dataset-color-');
    const color = tagWith(src, `[attr.data-testid]="'dataset-color-' + g.position"`);
    expect(color).toContain('(click)="togglePicker(g.position, swatch)"');
    expect(color).toContain('[attr.data-color]="colorOf(g.position)"');
    const numbers = tagWith(src, `[attr.data-testid]="'dataset-numbers-' + g.position"`);
    expect(numbers).toContain('(click)="toggleNumbers(g.position)"');
    expect(numbers).toContain(`[attr.aria-pressed]="numbersOn(g.position) ? 'true' : 'false'"`);
    expect(`${color}${numbers}`).not.toContain('toggle(g.position)');
  });

  it('UT-847 1. a 「#」を押す', () => {
    const m = make();
    m.list.toggleNumbers(0);
    expect(m.calls).toEqual([['toggleNumbers', 0]]);
    expect(m.opened()).toEqual(new Set([0, 1, 2]));
  });

  it('UT-847 2. b aria-pressed', () => {
    const m = make();
    m.numbered.set(new Set([0]));
    expect([0, 1, 2].map((p) => (m.list.numbersOn(p) ? 'true' : 'false'))).toEqual(['true', 'false', 'false']);
  });

  it('UT-847 3・4. c 別の見本で開き直す・d 要約が替わると閉じる', () => {
    const m = make();
    const a1 = {} as HTMLElement;
    const a2 = {} as HTMLElement;
    m.list.togglePicker(1, a1);
    m.list.togglePicker(2, a2);
    expect(m.list.picker()?.position).toBe(2);
    expect(m.opened()).toEqual(new Set([0, 1, 2]));
    // 枠は 1 つだけ置く(@for の外)。
    expect(src.match(/<be-dataset-color-picker/g)).toHaveLength(1);
    expect(src.indexOf('<be-dataset-color-picker')).toBeGreaterThan(src.lastIndexOf('@for'));
    m.summary.set(summaryS());
    expect(m.list.picker()).toBeNull();
  });

  it('UT-847 5. e data-color', () => {
    const m = make();
    m.colors.set(new Map([[0, '#123456'], [1, K[1]!], [2, K[2]!]]));
    expect([0, 1, 2].map((p) => m.list.colorOf(p))).toEqual(['#123456', K[1], K[2]]);
  });
});

describe('UT-1005 見出しの行の目は色の見本の左に置き、押すと Alt の有無を添えて toggleCloud を呼んで畳む・広げるを切り替えず、消しているときは斜線の印・aria-pressed false・名前を薄くする', () => {
  const src = source('dataset-list.ts');

  it('UT-1005 1 原文: 並びは畳む・広げる → 目 → 色の見本 → 「#」で、目の配線', () => {
    const row = src.slice(src.indexOf('<div class="head-row"'), src.indexOf('</div>', src.indexOf('<div class="head-row"')));
    const at = (s: string) => {
      const i = row.indexOf(s);
      expect(i, s).toBeGreaterThan(-1);
      return i;
    };
    const order = [at('<button class="head"'), at(`'dataset-cloud-' + g.position`), at(`'dataset-color-' + g.position`), at(`'dataset-numbers-' + g.position`)];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const eye = tagWith(src, `[attr.data-testid]="'dataset-cloud-' + g.position"`);
    for (const attr of [
      '(click)="toggleCloud(g.position, $event)"',
      `[attr.aria-pressed]="cloudShown(g.position) ? 'true' : 'false'"`,
      `[title]="i18n.t('list.cloudTitle')"`,
      `[attr.aria-label]="i18n.t('list.cloudTitle')"`,
      '[class.off]="!cloudShown(g.position)"',
    ])
      expect(eye).toContain(attr);
    // 斜線は消しているときだけ描き、名前に薄くする印を当てる(行全体の .dim とは別)。
    const svg = row.slice(row.indexOf('<svg'), row.indexOf('</svg>'));
    expect(svg).toMatch(/@if \(!cloudShown\(g\.position\)\) \{\s*<line /);
    expect(row).toContain(`<span class="name" [class.cloud-off]="!cloudShown(g.position)">`);
    expect(src).toMatch(/\.head \.name\.cloud-off \{ opacity: 0\.45; \}/);
  });

  it('UT-1005 2 目を押す(Alt なし・Alt あり)と toggleCloud へ渡し、開閉は変えない', () => {
    const m = make();
    const before = m.opened();
    m.list.toggleCloud(1, { altKey: false });
    m.list.toggleCloud(2, { altKey: true });
    expect(m.clouds).toEqual([[1, false], [2, true]]);
    expect([m.opened(), m.calls]).toEqual([before, []]);
  });

  it('UT-1005 3 cloudShown は消している集合に無い位置だけ真', () => {
    const m = make();
    m.hiddenClouds.set(new Set([0, 2]));
    expect([0, 1, 2].map((p) => m.list.cloudShown(p))).toEqual([false, true, false]);
  });
});
