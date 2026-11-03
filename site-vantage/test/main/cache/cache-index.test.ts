// cache-index.ts(詳細設計 §8.2.2)。索引の形の検証・PIN の所属・起動時の突き合わせの計画。
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cloudKey } from '../../../src/main/cache/cache-key.ts';
import { type IndexEntry, TEMP_SUFFIX, addPinMember, parseIndex, planReconcile, removePinMember, serializeIndex } from '../../../src/main/cache/cache-index.ts';
import { DiskCache } from '../../../src/main/cache/disk-cache.ts';
import { markFileMissing, newPin } from '../../../src/main/cache/pin-ledger.ts';
import { fakeFs, settleIo } from './fake-fs.ts';

const SHA = createHash('sha256').update('x').digest('hex');
const entry = (over: Partial<IndexEntry> = {}): IndexEntry => ({ length: 1, sha256: SHA, lastUsed: 1, pins: [], ...over });
const key = (offset: number) => cloudKey({ instanceId: 'i1', siteId: 1, datasetId: 2, version: 'V', layer: 'cloud', file: 'octree', offset, size: 1 });
const rel = (hash: string) => `${hash.slice(0, 2)}/${hash}`;

describe('cache-index', () => {
  it('UT-410 索引の形の検証は version 1 の正しい形だけを受ける', () => {
    const good = parseIndex(JSON.stringify({ version: 1, entries: { k: entry() } }));
    expect(good?.entries.get('k')).toEqual(entry());
    expect(parseIndex(serializeIndex(good!))?.entries.get('k')).toEqual(entry());
    for (const bad of ['{nope', JSON.stringify({ version: 2, entries: {} }), JSON.stringify({ entries: {} }), JSON.stringify({ version: 1, entries: [] }), JSON.stringify({ version: 1 })]) expect(parseIndex(bad), bad).toBeNull();
  });

  it('UT-411 PIN の所属の付け外しで pins が空になった記録は PIN していない記録になる', () => {
    const e = entry();
    addPinMember(e, 'P1');
    addPinMember(e, 'P2');
    expect(e.pins).toEqual(['P1', 'P2']);
    expect(removePinMember(e, 'P1')).toBe(false);
    expect(e.pins).toEqual(['P2']);
    expect(removePinMember(e, 'P2')).toBe(true);
    expect(e.pins).toEqual([]);
    addPinMember(e, 'P1');
    addPinMember(e, 'P1');
    expect(e.pins).toEqual(['P1']);
  });

  it('UT-412 起動時の突き合わせの計画', async () => {
    const [k1, k2, k3] = [key(1), key(2), key(3)];
    const temp = `${k1.hash.slice(0, 2)}/${k1.hash}.abc${TEMP_SUFFIX}`;
    const orphan = rel('f'.repeat(64));
    const entries = new Map([
      [k1.text, entry({ pins: ['Q'] })],
      [k2.text, entry({ pins: ['P'] })],
      [k3.text, entry({ pins: ['Z'] })],
    ]);
    const keys = new Map<string, string | null>([
      [k1.text, k1.hash],
      [k2.text, k2.hash],
      [k3.text, k3.hash],
    ]);
    const plan = planReconcile([temp, rel(k1.hash), rel(k3.hash), orphan], keys, entries);
    expect(plan.deleteFiles.sort()).toEqual([temp, orphan].sort());
    expect(plan.dropKeys).toEqual([k2.text]);
    expect(plan.missingPins).toEqual(['P']);
    // 台帳: P は fileMissing の中断、Q は差分ありのまま。
    const p = newPin('P', 'i1', 1, 'S', false);
    p.state = 'done';
    const q = newPin('Q', 'i1', 1, 'S', false);
    q.state = 'diff';
    for (const pin of [p, q]) if (plan.missingPins.includes(pin.id)) markFileMissing(pin);
    expect([p.state, p.reason, q.state, q.reason]).toEqual(['stopped', 'fileMissing', 'diff', null]);
    // 台帳に無い Z の所属は外れ、k3 は PIN していない記録として残る。k1 は [Q] のまま。
    const f = fakeFs();
    const dir = '/c/cloud';
    f.put(`${dir}/index.json`, serializeIndex({ entries }));
    for (const k of [k1, k3]) f.put(`${dir}/objects/${rel(k.hash)}`, 'x');
    const missing: string[] = [];
    const cache = await DiskCache.open({ dir, kind: 'cloud', fs: f.fs, hasPin: (id) => id === 'P' || id === 'Q', onMissing: (ids) => void missing.push(...ids) });
    cache.dropUnknownPins(new Set(['P', 'Q']));
    await cache.reconciled;
    await settleIo();
    expect(cache.entry(k3.text)?.pins).toEqual([]);
    expect(cache.entry(k1.text)?.pins).toEqual(['Q']);
    expect(cache.has(k2.text)).toBe(false);
    expect(missing).toEqual(['P']);
  });

  it('UT-W200 索引の行の型の違う値の分岐', () => {
    const rows: Record<string, unknown> = {
      negative: entry({ length: -1 }),
      fraction: entry({ length: 1.5 }),
      text: { ...entry(), length: '1' },
      short: entry({ sha256: SHA.slice(1) }),
      nonHex: entry({ sha256: `${SHA.slice(1)}g` }),
      nan: entry({ lastUsed: Number.NaN }),
      pinsText: { ...entry(), pins: 'P' },
      pinsNumber: { ...entry(), pins: ['P', 1] },
      ok: entry(),
    };
    // NaN は JSON で null になるので、行の値を直接の形で渡す。
    const text = JSON.stringify({ version: 1, entries: rows }).replace('"lastUsed":null', '"lastUsed":"NaN"');
    let parsed: ReturnType<typeof parseIndex> = null;
    expect(() => (parsed = parseIndex(text))).not.toThrow();
    expect([...parsed!.entries.keys()]).toEqual(['ok']);
  });
});
