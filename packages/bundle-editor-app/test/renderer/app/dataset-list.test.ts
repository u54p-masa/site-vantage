// renderer/app/dataset-list.ts の上の枠(詳細設計 §4.46。test-unit/app-dataset-list.yml の UT-1011・UT-1012)と、行の色の見本と「#」
// (詳細設計 §4.37。test-unit/app-dataset-style.yml の UT-847)、点群の目のボタン(詳細設計 §4.45。test-unit/app-cloud-dataset-visibility.yml の UT-1005)。
// DatasetList を root の範囲の環境の Injector で作り(テンプレートは描かない。effect は次のタイマーで流れる)、行の配線は原文で照らす。
// requestAnimationFrame は頼まれた数だけを数える偽物(行を送る先の DOM が無いので中身は流さない)。
// DatasetStyleService は numbered と colors を試験が書き換えられ、呼び出しを記録する偽物。今の地点は NavigationService の実物の current を書き換える。
import '@angular/compiler';
import { ElementRef, signal } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatasetList } from '../../../src/renderer/app/dataset-list.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import { DatasetStyleService } from '../../../src/renderer/services/dataset-style.service.ts';
import { FloorService } from '../../../src/renderer/services/floor.service.ts';
import { NavigationService } from '../../../src/renderer/services/navigation.service.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import { v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

const K = ['#56b4e9', '#d55e00', '#009e73'];

/** 地点(鍵・データセット・階だけを意味のある値にする)。 */
const pano = (dataset: number, name: string, floor: number) =>
  ({ key: `${dataset}/${name}`, dataset, index: 0, name, position: [0, 0, 0], quaternion: [0, 0, 0, 1], footprint: [0, 0, 0], hidden: false, hasNvr: true, floor }) as unknown as BundleSummary['panoramas'][number];

function summaryS(): BundleSummary {
  const ds = (position: number, folder: string) => ({ position, folder, displayName: folder, panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] as const, points: null, hasMap: false, mapFloor: null });
  return {
    bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: 'SN1', siteName: '', kind: 'bundle' },
    datasets: [ds(0, 'ds_a'), ds(1, 'ds_b'), ds(2, 'ds_c')],
    panoramas: [pano(0, '00000', 0), pano(1, '00000', 0), pano(1, '00001', 1), pano(2, '00000', 1)],
    floors: [],
    warnings: [],
  };
}

interface Exposed {
  choose(position: number): void;
  chosen(): number | null;
  currentDataset(): number | null;
  offFloor(): ReadonlySet<number>;
  colorOf(position: number): string;
  numbersOn(position: number): boolean;
  toggleNumbers(position: number): void;
  cloudShown(position: number): boolean;
  toggleCloud(position: number, event: Pick<MouseEvent, 'altKey'>): void;
  togglePicker(position: number, anchor: HTMLElement): void;
  picker(): { position: number } | null;
}

/** effect が流れるのを待つ(zoneless の予定はタイマーで流れる)。 */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// 試験の後に流れる effect が偽物の requestAnimationFrame を使い終えてから戻す。
afterEach(async () => {
  await settle();
  vi.unstubAllGlobals();
});

function make() {
  const frames: unknown[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: unknown) => frames.push(cb));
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
  const selected = signal<readonly number[] | null>(null);
  const floors: Pick<FloorService, 'selectedFloors'> = { selectedFloors: selected };
  const nav = new NavigationService();
  nav.current.set('1/00000');
  const w = world(v0());
  const list = w.create(() => new DatasetList(), [
    { provide: BundleSession, useValue: session },
    { provide: NavigationService, useValue: nav },
    { provide: FloorService, useValue: floors },
    { provide: DatasetStyleService, useValue: style },
    { provide: ElementRef, useValue: new ElementRef({}) },
  ]) as unknown as Exposed;
  return { list, calls, colors, numbered, summary, hiddenClouds, clouds, nav, selected, frames };
}

describe('UT-847 上の枠の行の色の見本と「#」は選ぶデータセットを変えず、「#」は aria-pressed を ON / OFF に合わせ、色を選ぶ枠は 1 つだけ開いて要約が替わると閉じる', () => {
  const src = source('dataset-list.ts');

  it('UT-847 行の配線(原文): 選ぶボタンと兄弟に並べ、色の見本と「#」は押しても choose を呼ばない', () => {
    const row = src.slice(src.indexOf('<div\n        class="ds-row"'), src.lastIndexOf('</div>', src.indexOf('@if (picker()')));
    expect(row).toContain('[class.dim]="offFloor().has(g.position)"');
    // 選ぶボタンは色の見本と「#」を中に持たない(ボタンの中にボタンを置かない)。
    const pick = row.slice(row.indexOf('<button class="pick"'), row.indexOf('</button>') + '</button>'.length);
    expect(pick).toContain('(click)="choose(g.position)"');
    expect(pick).not.toContain('dataset-color-');
    const color = tagWith(src, `[attr.data-testid]="'dataset-color-' + g.position"`);
    expect(color).toContain('(click)="togglePicker(g.position, swatch)"');
    expect(color).toContain('[attr.data-color]="colorOf(g.position)"');
    const numbers = tagWith(src, `[attr.data-testid]="'dataset-numbers-' + g.position"`);
    expect(numbers).toContain('(click)="toggleNumbers(g.position)"');
    expect(numbers).toContain(`[attr.aria-pressed]="numbersOn(g.position) ? 'true' : 'false'"`);
    expect(`${color}${numbers}`).not.toContain('choose(');
  });

  it('UT-847 1. a 「#」を押す', () => {
    const m = make();
    m.list.choose(2);
    m.list.toggleNumbers(0);
    expect([m.calls, m.list.chosen()]).toEqual([[['toggleNumbers', 0]], 2]);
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
    expect(m.list.chosen()).toBe(1);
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

describe('UT-1005 上の枠の行の目は色の見本の左に置き、押すと Alt の有無を添えて toggleCloud を呼んで選ぶデータセットを変えず、消しているときは斜線の印・aria-pressed false・名前を薄くする', () => {
  const src = source('dataset-list.ts');

  it('UT-1005 1 原文: 並びは選ぶボタン → 目 → 色の見本 → 「#」で、目の配線', () => {
    const row = src.slice(src.indexOf('<div\n        class="ds-row"'), src.lastIndexOf('</div>', src.indexOf('@if (picker()')));
    const at = (s: string) => {
      const i = row.indexOf(s);
      expect(i, s).toBeGreaterThan(-1);
      return i;
    };
    const order = [at('<button class="pick"'), at(`'dataset-cloud-' + g.position`), at(`'dataset-color-' + g.position`), at(`'dataset-numbers-' + g.position`)];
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
    expect(src).toMatch(/\.pick \.name\.cloud-off \{ opacity: 0\.45; \}/);
  });

  it('UT-1005 2 目を押す(Alt なし・Alt あり)と toggleCloud へ渡し、選ぶデータセットは変えない', () => {
    const m = make();
    m.list.choose(0);
    m.list.toggleCloud(1, { altKey: false });
    m.list.toggleCloud(2, { altKey: true });
    expect(m.clouds).toEqual([[1, false], [2, true]]);
    expect([m.list.chosen(), m.calls]).toEqual([0, []]);
  });

  it('UT-1005 3 cloudShown は消している集合に無い位置だけ真', () => {
    const m = make();
    m.hiddenClouds.set(new Set([0, 2]));
    expect([0, 1, 2].map((p) => m.list.cloudShown(p))).toEqual([false, true, false]);
  });
});

describe('UT-1011 上の枠の行を押すとそのデータセットを選んで今の地点が替わるまで保ち、地点や要約が替われば今の地点のデータセットへ戻り、● は今の地点のデータセット、薄い行は選んだ階の地点を持たないもの', () => {
  it('UT-1011 a〜f', () => {
    const m = make();
    const seen: unknown[] = [];
    const look = () => seen.push([m.list.chosen(), m.list.currentDataset()]);
    look(); // a. 開いた直後(今の地点 1/00000)
    m.list.choose(2);
    look(); // b. 2 を選ぶ
    m.nav.current.set('1/00001');
    look(); // c. 同じデータセットの別の地点へ移る
    m.list.choose(0);
    m.summary.set(summaryS());
    look(); // d. 0 を選んでから要約が替わる(開き直し)
    m.nav.current.set(null);
    look(); // e. 今の地点が無い
    m.selected.set([1]);
    seen.push([...m.list.offFloor()].sort()); // f. 階 F2 を選ぶ
    m.selected.set(null);
    seen.push([...m.list.offFloor()]);
    expect(seen).toEqual([[1, 1], [2, 1], [1, 1], [1, 1], [0, null], [0], []]);
  });

  it('UT-1011 g 地点を移ると effect が選択を外し、元の地点へ戻っても前の選択は戻らない', async () => {
    const m = make();
    await settle();
    m.list.choose(2);
    m.nav.current.set('1/00001');
    await settle();
    m.nav.current.set('1/00000');
    await settle();
    expect([m.list.chosen(), m.frames.length > 0]).toEqual([1, true]);
  });
});

describe('UT-1012 上の枠の行の配線(原文): 行・選ぶボタン・今いる印の口と、今の地点が替わったら選択を外して行を送る effect', () => {
  const src = source('dataset-list.ts');

  it('UT-1012 1 行と選ぶボタン', () => {
    const row = tagWith(src, `[attr.data-testid]="'dataset-' + g.position"`);
    for (const attr of [
      'class="ds-row"',
      '[class.chosen]="g.position === chosen()"',
      `[attr.aria-current]="g.position === chosen() ? 'true' : null"`,
      '[class.dim]="offFloor().has(g.position)"',
    ])
      expect(row).toContain(attr);
    const pick = tagWith(src, `[attr.data-testid]="'dataset-pick-' + g.position"`);
    expect(pick).toContain('(click)="choose(g.position)"');
    const here = tagWith(src, `'dataset-here-' + g.position`);
    expect(here).toContain(`i18n.t('list.currentTitle')`);
    expect(src).toContain(`{{ g.position === currentDataset() ? '●' : '' }}`);
    expect(src).toContain(`{{ i18n.t('list.count', { count: g.count }) }}`);
  });

  it('UT-1012 2 effect と公開の chosen', () => {
    expect(src).toMatch(/const key = this\.nav\.current\(\);\s*if \(key === null\) return;\s*untracked\(\(\) => this\.#choice\.set\(null\)\);/);
    expect(src).toMatch(/querySelector\(`\[data-testid="dataset-\$\{this\.chosen\(\)\}"\]`\)/);
    expect(src).toMatch(/\n  readonly chosen = computed\(/);
    expect(src).toContain('this.#choice.set({ source: this.#session.summary(), key: this.nav.current(), position });');
  });
});

describe('UT-1501 上の枠の先頭の「すべて」の目はデータセットが 2 つ以上のときだけ出し、1 つでも消していれば全部出し、全部出していれば全部消す', () => {
  const src = source('dataset-list.ts');

  it('UT-1501 1 原文: 行の並びより前に 2 つ以上の条件で置き、toggleAllClouds を呼ぶ', () => {
    const all = src.indexOf('data-testid="dataset-cloud-all"');
    expect(src.indexOf('@if (groups().length >= 2)')).toBeLessThan(all);
    expect(all).toBeLessThan(src.indexOf('@for (g of groups()'));
    expect(src).toContain('(click)="toggleAllClouds()"');
  });

  it('UT-1501 2 原文: 押すと anyCloudHidden の値を setAllClouds へ渡す(消していれば true = 全部出す)', () => {
    expect(src).toContain('this.#style.setAllClouds(this.anyCloudHidden())');
    expect(src).toContain('this.#style.hiddenClouds().size > 0');
  });
});
