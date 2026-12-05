// bundle の行の一覧と記録の鍵(詳細設計 §72.6.2)。
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUNDLE_KEY_PREFIX, BUNDLE_OPEN_FILTERS, BundleStore, MAX_BUNDLE_ROWS, bundleRecordKey, bundleScopeUrl, isBundleRecordKey } from '../../../src/main/bundle/bundle-store.ts';
import { normalizeInstanceUrl } from '../../../src/main/instance-store.ts';
import { type BundleRecord, SettingsStore } from '../../../src/main/settings-store.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();

/** 保存の偽物(setBundles の回数を数える)。 */
function memorySettings() {
  const state = { rows: [] as readonly BundleRecord[], writes: 0 };
  return {
    state,
    settings: {
      get bundles() {
        return state.rows;
      },
      setBundles(rows: readonly BundleRecord[]) {
        state.rows = [...rows];
        state.writes++;
      },
    },
  };
}

describe('UT-9298 BundleStore.add は行を足して保存し、同じパスは同じ行を返す', () => {
  it('name は拡張子を除いたファイル名。51 本目で一番古い行が落ちる', () => {
    let n = 0;
    const { state, settings } = memorySettings();
    const store = new BundleStore(settings, { newId: () => `id-${++n}` });
    const dir = tmp();
    const a = store.add(join(dir, '現場 A.bundle'));
    expect(a).toEqual({ id: 'id-1', path: join(dir, '現場 A.bundle'), name: '現場 A' });
    expect(state.rows).toEqual([a]);
    expect(state.writes).toBe(1);
    // 同じパスは同じ行(書き込まない)。
    expect(store.add(join(dir, '現場 A.bundle'))).toEqual(a);
    expect(state.writes).toBe(1);
    expect(store.add(join(dir, 'b.zip')).name).toBe('b');
    expect(store.add(join(dir, 'noext')).name).toBe('noext');
    expect(store.get('id-1')).toEqual(a);
    expect(store.get('none')).toBeUndefined();
    // 上限まで足すと、越えた分だけ一番古い行が落ちる。
    for (let i = store.list().length; i < MAX_BUNDLE_ROWS; i++) store.add(join(dir, `r${i}.bundle`));
    expect(store.list()).toHaveLength(MAX_BUNDLE_ROWS);
    expect(store.list()[0]).toEqual(a);
    const over = store.add(join(dir, 'over.bundle'));
    expect(store.list()).toHaveLength(MAX_BUNDLE_ROWS);
    expect(store.get('id-1')).toBeUndefined();
    expect(store.list().at(-1)).toEqual(over);
    // remove は行を消して保存し、無い ID は偽。
    expect(store.remove(over.id)).toBe(true);
    expect(store.get(over.id)).toBeUndefined();
    expect(store.remove(over.id)).toBe(false);
  });

  it('実物の SettingsStore に保存され、読み直せる', () => {
    const dir = tmp();
    const store = new BundleStore(new SettingsStore(dir));
    const row = store.add(join(dir, 'x.bundle'));
    expect(new BundleStore(new SettingsStore(dir)).list()).toEqual([row]);
  });
});

describe('UT-9299 bundleRecordKey', () => {
  it('同じ serial で同じ値、違う serial で違う値で、計測の保存の ID の形を満たす', () => {
    const safe = /^[0-9A-Za-z-]{1,64}$/;
    for (const serial of ['sv-sample-0001', 'a/b\\c:..', '現場の serial 1', '', 'x'.repeat(500)]) {
      const key = bundleRecordKey(serial);
      expect(key, serial).toMatch(safe);
      expect(key.startsWith(BUNDLE_KEY_PREFIX)).toBe(true);
      expect(isBundleRecordKey(key)).toBe(true);
      expect(bundleRecordKey(serial)).toBe(key);
    }
    expect(bundleRecordKey('a')).not.toBe(bundleRecordKey('b'));
    expect(isBundleRecordKey('bundle-')).toBe(false);
    expect(isBundleRecordKey('3f2b9c1e-0000-4000-8000-000000000000')).toBe(false);
    expect(isBundleRecordKey(`${bundleRecordKey('a')}0`)).toBe(false);
  });
});

describe('UT-9803 開くダイアログの絞り込みは 1 つで、bundle・zip・nvd を選べる(詳細設計 §75.1)', () => {
  it('BUNDLE_OPEN_FILTERS', () => {
    expect(BUNDLE_OPEN_FILTERS).toHaveLength(1);
    expect(BUNDLE_OPEN_FILTERS[0]!.extensions).toEqual(['bundle', 'zip', 'nvd']);
    expect(BUNDLE_OPEN_FILTERS[0]!.name).toBe('bundle / NVD');
  });
});

describe('UT-9859 bundle の置き場所の範囲の URL は https://bundle.invalid/<記録の鍵> で、インスタンスの URL の正規化を同じ値で通る(詳細設計 §72.10)', () => {
  it('bundleScopeUrl', () => {
    const key = bundleRecordKey('sv-sample-0001');
    const url = bundleScopeUrl(key);
    expect(url).toBe(`https://bundle.invalid/${key}`);
    expect(normalizeInstanceUrl(url, true)).toEqual({ ok: true, url });
    expect(normalizeInstanceUrl(url)).toEqual({ ok: true, url });
  });
});
