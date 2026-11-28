// shared/crop.ts(詳細設計 §10.2・§10.3)。箱の検証と、行の列へ操作を当てる純関数。
import { describe, expect, it } from 'vitest';
import { MAX_CROP_ROWS, applyCropPatch, applyPaneCropPatch, findCrop, findPaneCrop, parseCropBox, parseCropPatch, parsePaneCropPatch, readCropRows, readPaneCropRows, type CropBox, type CropRow, type PaneCropRow } from '../../src/shared/crop.ts';

const box = (n = 1): CropBox => ({ center: [n, n, n], size: [1, 2, 3], yaw: 0 });
const row = (instanceId: string, siteId: number, b: CropBox = box()): CropRow => ({ instanceId, siteId, box: b });
const keys = (rows: readonly CropRow[]): string[] => rows.map((r) => `${r.instanceId}/${r.siteId}`);

describe('UT-800 箱の検証は辺 0.1〜100,000 m・角 −π より大きく π 以下・有限の中心だけを通す', () => {
  const base = { center: [0, 0, 0], size: [1, 1, 1], yaw: 0 };
  it.each([
    [0.1, true],
    [100_000, true],
    [0.0999, false],
    [100_000.1, false],
    [0, false],
    [NaN, false],
  ])('size の 1 辺 %s', (s, ok) => {
    expect(parseCropBox({ ...base, size: [1, s, 1] }) !== null).toBe(ok);
  });
  it.each([
    [Math.PI, true],
    [-Math.PI, false],
    [-Math.PI + 1e-9, true],
    [3.2, false],
    [Infinity, false],
  ])('yaw %s', (yaw, ok) => {
    expect(parseCropBox({ ...base, yaw }) !== null).toBe(ok);
  });
  it('center は有限の 3 つの数だけ', () => {
    for (const center of [[Infinity, 0, 0], ['0', 0, 0], [0, 0]]) expect(parseCropBox({ ...base, center }), JSON.stringify(center)).toBeNull();
    expect(parseCropBox(base)).toEqual(base);
  });
});

describe('UT-801 書く操作は同じ組の行を除いて末尾へ足し、元の列を変えない', () => {
  it('a. 同じ組を書き直す b. 新しい組を書く', () => {
    const rows = [row('A', 1), row('B', 1), row('A', 2)];
    const copy = structuredClone(rows);
    const a = applyCropPatch(rows, { instanceId: 'A', siteId: 1, box: box(9) });
    expect(keys(a)).toEqual(['B/1', 'A/2', 'A/1']);
    expect(a[2]!.box).toEqual(box(9));
    const b = applyCropPatch(rows, { instanceId: 'C', siteId: 1, box: box(5) });
    expect(keys(b)).toEqual(['A/1', 'B/1', 'A/2', 'C/1']);
    expect(rows).toEqual(copy);
  });
});

describe('UT-802 消す操作は同じ組の行だけを除き、無ければ同じ内容の列', () => {
  it('a. 在る組 b. 無い組', () => {
    const rows = [row('A', 1), row('A', 2), row('B', 1)];
    expect(keys(applyCropPatch(rows, { instanceId: 'A', siteId: 1, box: null }))).toEqual(['A/2', 'B/1']);
    expect(applyCropPatch(rows, { instanceId: 'C', siteId: 9, box: null })).toEqual(rows);
  });
});

describe('UT-803 行が 500 を超えたら先頭から捨てる', () => {
  const many = (n: number): CropRow[] => Array.from({ length: n }, (_, i) => row('A', i));
  it('a. 499 行に足す b. 500 行に足す c. 500 行の先頭を書き直す', () => {
    expect(applyCropPatch(many(499), { instanceId: 'B', siteId: 1, box: box() })).toHaveLength(500);
    const b = applyCropPatch(many(500), { instanceId: 'B', siteId: 1, box: box() });
    expect(b).toHaveLength(500);
    expect(keys(b)).not.toContain('A/0');
    expect(keys(b)[0]).toBe('A/1');
    const c = applyCropPatch(many(500), { instanceId: 'A', siteId: 0, box: box(7) });
    expect(c).toHaveLength(500);
    expect(keys(c).at(-1)).toBe('A/0');
    expect(keys(c)[0]).toBe('A/1');
  });
});

describe('UT-W400 箱と操作の検証の分岐', () => {
  const good = { center: [0, 0, 0], size: [1, 1, 1], yaw: 0 };
  it('a〜e はどれも拒み、例外にならない', () => {
    for (const b of [null, [], 1, { ...good, center: [0, 0, 0, 0] }, { ...good, size: [1, 1, 1, 1] }, { ...good, size: [-1, 1, 1] }, { ...good, size: ['1', 1, 1] }, { ...good, extra: 1 }]) {
      expect(parseCropBox(b), JSON.stringify(b)).toBeNull();
    }
    for (const p of [
      { instanceId: '', siteId: 1, box: good },
      { instanceId: 'A', siteId: -1, box: good },
      { instanceId: 'A', siteId: 2 ** 53, box: good },
      { instanceId: 'A', siteId: 1 },
      { instanceId: 'A', siteId: 1, box: good, extra: 1 },
      { instanceId: 'A', siteId: 1, box: { ...good, yaw: 9 } },
      null,
      [],
    ]) {
      expect(parseCropPatch(p), JSON.stringify(p)).toBeNull();
    }
    expect(parseCropPatch({ instanceId: 'A', siteId: 1, box: null })).toEqual({ instanceId: 'A', siteId: 1, box: null });
  });

  it('読み込みは行の形と一覧の ID を見て、findCrop は組で引く', () => {
    const ids = new Set(['A']);
    expect(readCropRows('x', ids)).toEqual([]);
    expect(readCropRows([null, 1, { instanceId: '', siteId: 1, box: good }, { instanceId: 'A', siteId: 1, box: good }], ids)).toEqual([{ instanceId: 'A', siteId: 1, box: good }]);
    const rows = [row('A', 1, box(3))];
    expect(findCrop(rows, 'A', 1)).toEqual(box(3));
    expect(findCrop(rows, 'A', 2)).toBeNull();
  });
});

describe('UT-6521 readPaneCropRows・parsePaneCropPatch・applyPaneCropPatch・findPaneCrop(§58.15)', () => {
  const ids = new Set(['A', 'B']);
  it('UT-6521 a 読みは知らない位置・インスタンス・壊れた箱の行を捨て、同じ組は後ろを残す', () => {
    const rows = readPaneCropRows([
      { instanceId: 'A', siteId: 1, pane: 'bottom-right', box: box(1) },
      { instanceId: 'A', siteId: 1, pane: 'middle', box: box(2) },
      { instanceId: 'X', siteId: 1, pane: 'bottom-right', box: box(3) },
      { instanceId: 'A', siteId: 1, pane: 'top-right', box: { ...box(4), size: [0, 1, 1] } },
      { instanceId: 'A', siteId: 1, pane: 'top-right', box: box(5) },
      { instanceId: 'A', siteId: 1, pane: 'bottom-right', box: box(6) },
      null,
      { instanceId: 'B', siteId: -1, pane: 'top-right', box: box(7) },
    ], ids);
    expect(rows).toEqual([
      { instanceId: 'A', siteId: 1, pane: 'top-right', box: box(5) },
      { instanceId: 'A', siteId: 1, pane: 'bottom-right', box: box(6) },
    ]);
    expect(readPaneCropRows('x', ids)).toEqual([]);
    const many = Array.from({ length: MAX_CROP_ROWS + 2 }, (_, i) => ({ instanceId: 'A', siteId: i, pane: 'top-right', box: box() }));
    const kept = readPaneCropRows(many, ids);
    expect(kept.length).toBe(MAX_CROP_ROWS);
    expect(kept[0]!.siteId).toBe(2);
  });
  it('UT-6521 b 変更の検証は位置の無い・知らない位置・知らないキー・壊れた箱を null', () => {
    expect(parsePaneCropPatch({ instanceId: 'A', siteId: 1, pane: 'bottom-right', box: box() })).toEqual({ instanceId: 'A', siteId: 1, pane: 'bottom-right', box: box() });
    expect(parsePaneCropPatch({ instanceId: 'A', siteId: 1, pane: 'top-right', box: null })).toEqual({ instanceId: 'A', siteId: 1, pane: 'top-right', box: null });
    for (const bad of [
      { instanceId: 'A', siteId: 1, box: box() },
      { instanceId: 'A', siteId: 1, pane: 'middle', box: box() },
      { instanceId: 'A', siteId: 1, pane: 'top-right', box: box(), extra: 1 },
      { instanceId: 'A', siteId: 1, pane: 'top-right', box: { ...box(), yaw: 4 } },
      { instanceId: '', siteId: 1, pane: 'top-right', box: box() },
      { instanceId: 'A', siteId: 1, pane: 'top-right' },
      null,
    ]) expect(parsePaneCropPatch(bad), JSON.stringify(bad)).toBeNull();
  });
  it('UT-6521 c 2 つの位置へ書いて別々に引け、片方を消すとその位置は null、別のサイトとは混ざらない', () => {
    let rows: PaneCropRow[] = [];
    rows = applyPaneCropPatch(rows, { instanceId: 'A', siteId: 1, pane: 'bottom-right', box: box(1) });
    rows = applyPaneCropPatch(rows, { instanceId: 'A', siteId: 1, pane: 'top-right', box: box(2) });
    rows = applyPaneCropPatch(rows, { instanceId: 'A', siteId: 2, pane: 'top-right', box: box(3) });
    expect(findPaneCrop(rows, 'A', 1, 'bottom-right')).toEqual(box(1));
    expect(findPaneCrop(rows, 'A', 1, 'top-right')).toEqual(box(2));
    expect(findPaneCrop(rows, 'A', 2, 'top-right')).toEqual(box(3));
    rows = applyPaneCropPatch(rows, { instanceId: 'A', siteId: 1, pane: 'bottom-right', box: box(4) });
    expect(rows.length).toBe(3);
    expect(rows[2]!.box).toEqual(box(4));
    const before = rows;
    rows = applyPaneCropPatch(rows, { instanceId: 'A', siteId: 1, pane: 'top-right', box: null });
    expect(before.length).toBe(3);
    expect(findPaneCrop(rows, 'A', 1, 'top-right')).toBeNull();
    expect(findPaneCrop(rows, 'A', 1, 'bottom-right')).toEqual(box(4));
    expect(findPaneCrop(rows, 'B', 1, 'bottom-right')).toBeNull();
    const full = Array.from({ length: MAX_CROP_ROWS }, (_, i): PaneCropRow => ({ instanceId: 'A', siteId: i, pane: 'top-right', box: box() }));
    const next = applyPaneCropPatch(full, { instanceId: 'B', siteId: 0, pane: 'top-right', box: box() });
    expect(next.length).toBe(MAX_CROP_ROWS);
    expect(next[0]!.siteId).toBe(1);
  });
});
