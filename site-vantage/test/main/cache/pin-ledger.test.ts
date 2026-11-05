// pin-ledger.ts(詳細設計 §8.2.2)。台帳 pins.json の形の検証と起動時の状態。
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type PinRecord, newPin, parseLedger, readPin, recoverPinStates, serializeLedger } from '../../../src/main/cache/pin-ledger.ts';
import type { PinState } from '../../../src/shared/cache-api.ts';

const h = (s: string): string => createHash('sha256').update(s).digest('hex');
const SHORT = { neededBytes: 7, availableBytes: 6, recommendedBytes: 21, recommendedGb: 50 };
const PART = { count: 1, bytes: 2 };
const DIFF = { added: PART, changed: { ...PART, oldBytes: 3 }, removed: PART, refetchBytes: 4, removeBytes: 2 };

/** 控えを全部持つ行。 */
function fullPin(): PinRecord {
  return {
    ...newPin('p1', 'i1', 7, 'Site', true),
    state: 'diff',
    estimateBytes: { cloud: 100, pano: 50 },
    itemCount: 9,
    checkedAt: 1234,
    reason: 'network',
    shortage: { cloud: SHORT },
    diff: { cloud: DIFF, pano: DIFF },
    site: { name: 'Site', siteSha: h('s'), datasetsSha: h('d'), siteModelSha: h('m') },
    datasets: [{ datasetId: 1, version: 'v1', hierarchyDigest: 'g1', transformSha: h('t'), metadataSha: h('md'), visibilityMetadataSha: null, gridmap: { path: 'maps/m.png', etag: '"e"', size: 5 }, bytes: 80, complete: true }],
    images: [{ imageId: 3, datasetId: 1, storage_file_path: '7/p/pano/1.nvr', etag: null, size: 50, complete: false }],
    pois: { poisSha: h('p'), typesSha: h('ty'), groupsSha: h('g'), icons: [{ ref: 'img/a.png', etag: '"i"', size: 2, complete: true }] },
  };
}

describe('pin-ledger', () => {
  it('UT-581 台帳の形の検証は version 1 のサイト単位の PIN の行だけを受ける', () => {
    const pin = fullPin();
    const parsed = parseLedger(serializeLedger([pin]));
    expect(parsed).toEqual([pin]);
    expect(Object.keys(parsed![0]!)).not.toContain('kind');
    for (const bad of ['{nope', JSON.stringify({ version: 2, pins: [] }), JSON.stringify({ pins: [] }), JSON.stringify({ version: 1, pins: {} })]) expect(parseLedger(bad), bad).toBeNull();
  });

  it('UT-413 起動時の PIN の状態を戻す', () => {
    const rows: [PinState, 'done' | 'diff' | null, PinState][] = [
      ['queued', null, 'stopped'],
      ['estimating', null, 'stopped'],
      ['fetching', null, 'stopped'],
      ['checking', 'done', 'done'],
      ['checking', 'diff', 'diff'],
      ['done', null, 'done'],
      ['stopped', null, 'stopped'],
      ['shortage', null, 'shortage'],
      ['diff', null, 'diff'],
    ];
    const pins = rows.map(([state, checkFrom], i) => ({ ...newPin(`p${i}`, 'i1', i, 'S', false), state, checkFrom }));
    const read = parseLedger(serializeLedger(pins))!;
    recoverPinStates(read);
    expect(read.map((p) => p.state)).toEqual(rows.map((r) => r[2]));
    expect(read.every((p) => p.checkFrom === null)).toBe(true);
  });

  it('UT-W210 台帳の行の型の違う値の分岐', () => {
    const base = JSON.parse(serializeLedger([fullPin()])).pins[0] as Record<string, unknown>;
    const variants: Record<string, unknown>[] = [
      { ...base, id: 1 },
      { ...base, state: 'unknown' },
      { ...base, includePois: 'true' },
      { ...base, estimateBytes: { cloud: 1 } },
      { ...base, estimateBytes: { cloud: 1, pano: -1 } },
      { ...base, shortage: { cloud: SHORT, other: SHORT } },
      { ...base, reason: 'nope' },
      { ...base, datasets: [{ ...(base['datasets'] as object[])[0], complete: 'yes' }] },
      { ...base, images: [{ ...(base['images'] as object[])[0], complete: 'no' }] },
    ];
    for (const v of variants) {
      expect(() => readPin(v), JSON.stringify(v).slice(0, 80)).not.toThrow();
      expect(readPin(v)).toBeNull();
    }
    const ledger = parseLedger(JSON.stringify({ version: 1, pins: [...variants, base] }));
    expect(ledger?.map((p) => p.id)).toEqual(['p1']);
  });
});

describe('UT-6144 台帳の行の skipped は書いて読み直せ、無い・形の違う古い行は 0', () => {
  it('a. 3 を書いて読み直すと 3', () => {
    const pin = newPin('p1', 'i1', 7, 'S', true);
    pin.skipped = 3;
    expect(parseLedger(serializeLedger([pin]))![0]!.skipped).toBe(3);
  });
  it.each<[string, unknown]>([
    ['b. 無い', undefined],
    ['c. 負', -1],
    ['d. 文字列', '3'],
  ])('%s は 0', (_n, value) => {
    const row = JSON.parse(serializeLedger([newPin('p1', 'i1', 7, 'S', true)])).pins[0] as Record<string, unknown>;
    if (value === undefined) delete row['skipped'];
    else row['skipped'] = value;
    expect(readPin(row)?.skipped).toBe(0);
  });
  it('e. 新しい行は 0', () => {
    expect(newPin('p1', 'i1', 7, 'S', true).skipped).toBe(0);
  });
});
