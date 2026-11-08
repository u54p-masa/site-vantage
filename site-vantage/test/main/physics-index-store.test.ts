// 簡易物理の索引のキャッシュのファイル(詳細設計 §65.5.2・§65.5.3。単体試験仕様 test-unit/model-physics.yml)。実際の一時フォルダで試す。
import { existsSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PHYSICS_CACHE_LIMIT_BYTES, PhysicsIndexStore } from '../../src/main/physics-index-store.ts';
import { siteKey } from '../../src/main/volume-store.ts';
import { PHYSICS_INDEX_FORMAT, type PhysicsIndexKey } from '../../src/shared/model-physics.ts';
import { useTmp } from './helpers.ts';

const tmp = useTmp();
const KEY: PhysicsIndexKey = {
  format: PHYSICS_INDEX_FORMAT,
  mode: 'points',
  box: { center: [0, 0, 1], size: [10, 10, 4], yaw: 0 },
  voxel: 0.05,
  occupancyMin: 1,
  margin: 0.2,
  cell: 0.25,
  datasets: [1],
  hide: [],
  clouds: [{ datasetId: 1, points: 10, boundingBox: { min: [0, 0, 0], max: [1, 1, 1] }, firstChunkSize: 22, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], visibilityFirstChunkSize: null }],
};
const BODY = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
const fileOf = (d: string, instanceId: string, siteId: number): string => join(d, 'model-physics', instanceId, `${siteKey(instanceId, siteId)}.bin`);

describe('UT-7011 置き場は model-physics/<インスタンス ID>/<サイトの鍵>.bin で、鍵と版がすべて一致するときだけ返す', () => {
  it('a. 書いて同じ鍵と版で読むと同じバイト列で、識別 SVPI・4 バイト境界', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    expect(s.put('i1', 7, KEY, ['v1'], BODY)).toBe(true);
    expect(new Uint8Array(s.get('i1', 7, KEY, ['v1'])!)).toEqual(BODY);
    const raw = readFileSync(fileOf(d, 'i1', 7));
    expect(raw.toString('ascii', 0, 4)).toBe('SVPI');
    const keyLen = raw.readUInt32LE(8);
    const bodyAt = raw.byteLength - BODY.byteLength;
    expect(bodyAt % 4).toBe(0);
    expect(bodyAt).toBeGreaterThanOrEqual(12 + keyLen);
  });
  it('b・c. 版か鍵の v が違えば null', () => {
    const s = new PhysicsIndexStore(tmp());
    s.put('i1', 7, KEY, ['v1'], BODY);
    expect(s.get('i1', 7, KEY, ['v2'])).toBeNull();
    expect(s.get('i1', 7, { ...KEY, voxel: 0.06 }, ['v1'])).toBeNull();
  });
  it('d. 版が null のデータセットがあれば読まず、書かない', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    expect(s.put('i1', 7, KEY, [null], BODY)).toBe(false);
    expect(existsSync(fileOf(d, 'i1', 7))).toBe(false);
    s.put('i1', 7, KEY, ['v1'], BODY);
    expect(s.get('i1', 7, KEY, [null])).toBeNull();
  });
  it('e. 別の鍵で書くと前のファイルを置き換える', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    const k2 = { ...KEY, occupancyMin: 2 };
    s.put('i1', 7, KEY, ['v1'], BODY);
    s.put('i1', 7, k2, ['v1'], new Uint8Array([9, 9, 9, 9]));
    expect(readdirSync(join(d, 'model-physics', 'i1'))).toHaveLength(1);
    expect(s.get('i1', 7, KEY, ['v1'])).toBeNull();
    expect(new Uint8Array(s.get('i1', 7, k2, ['v1'])!)).toEqual(new Uint8Array([9, 9, 9, 9]));
  });
});

describe('UT-7012 壊れたファイルは消して null、失敗は事象名だけを残し、全体の上限を超えたら古いものから消す', () => {
  it('a. 先頭 4 バイトを替えたファイルは null で消える', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    s.put('i1', 7, KEY, ['v1'], BODY);
    const raw = readFileSync(fileOf(d, 'i1', 7));
    raw.write('XXXX', 0, 'ascii');
    writeFileSync(fileOf(d, 'i1', 7), raw);
    expect(s.get('i1', 7, KEY, ['v1'])).toBeNull();
    expect(existsSync(fileOf(d, 'i1', 7))).toBe(false);
  });
  it('b. 鍵の途中で切れたファイルは null で消える', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    s.put('i1', 7, KEY, ['v1'], BODY);
    writeFileSync(fileOf(d, 'i1', 7), readFileSync(fileOf(d, 'i1', 7)).subarray(0, 20));
    expect(s.get('i1', 7, KEY, ['v1'])).toBeNull();
    expect(existsSync(fileOf(d, 'i1', 7))).toBe(false);
  });
  it('c. 書き込めない置き場では例外を出さず偽・null で、事象名だけを残す', () => {
    const d = tmp();
    writeFileSync(join(d, 'model-physics'), 'file');
    const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const s = new PhysicsIndexStore(d);
      expect(s.put('i1', 7, KEY, ['v1'], BODY)).toBe(false);
      expect(s.get('i1', 7, KEY, ['v1'])).toBeNull();
      const text = logs.mock.calls.flat().join('\n');
      expect(text).toContain('physicsIndexWriteFailed');
      expect(text).not.toContain(d);
      expect(text).not.toContain('i1');
    } finally {
      logs.mockRestore();
    }
  });
  it('d. 上限を超えたら最も古く書いたファイルから消え、全体が上限以下', () => {
    const d = tmp();
    const one = 1000;
    const s = new PhysicsIndexStore(d, 2 * (one + 600));
    const body = new Uint8Array(one);
    for (const [i, site] of [1, 2].entries()) {
      s.put('i1', site, KEY, ['v1'], body);
      utimesSync(fileOf(d, 'i1', site), 1000 + i, 1000 + i);
    }
    s.put('i1', 3, KEY, ['v1'], body);
    expect(existsSync(fileOf(d, 'i1', 1))).toBe(false);
    expect(existsSync(fileOf(d, 'i1', 2))).toBe(true);
    expect(existsSync(fileOf(d, 'i1', 3))).toBe(true);
    const total = [2, 3].reduce((n, site) => n + statSync(fileOf(d, 'i1', site)).size, 0);
    expect(total).toBeLessThanOrEqual(2 * (one + 600));
  });
  it('e. 既定の上限は 2 GiB', () => {
    expect(PHYSICS_CACHE_LIMIT_BYTES).toBe(2 * 1024 ** 3);
  });
});

describe('UT-7013 removeInstance はそのインスタンスの索引をすべて、removeSite はそのサイトだけを消す', () => {
  const setup = (): { d: string; s: PhysicsIndexStore } => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    s.put('i1', 1, KEY, ['v1'], BODY);
    s.put('i1', 2, KEY, ['v1'], BODY);
    s.put('i2', 1, KEY, ['v1'], BODY);
    return { d, s };
  };
  it('a. removeSite(i1, 1)', () => {
    const { d, s } = setup();
    s.removeSite('i1', 1);
    expect([existsSync(fileOf(d, 'i1', 1)), existsSync(fileOf(d, 'i1', 2)), existsSync(fileOf(d, 'i2', 1))]).toEqual([false, true, true]);
  });
  it('b. removeInstance(i1)', () => {
    const { d, s } = setup();
    s.removeInstance('i1');
    expect([existsSync(fileOf(d, 'i1', 1)), existsSync(fileOf(d, 'i1', 2)), existsSync(fileOf(d, 'i2', 1))]).toEqual([false, false, true]);
  });
  it('c. 書いていない i9 の removeInstance は例外を出さない', () => {
    const { s } = setup();
    expect(() => s.removeInstance('i9')).not.toThrow();
  });
});

describe('UT-7012 の分岐: パスに入れられない ID・置き場の余計なもの・書いたばかりのファイル', () => {
  it('形の違うインスタンスの ID は読まず書かず消さない', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    expect(s.put('../x', 7, KEY, ['v1'], BODY)).toBe(false);
    expect(s.get('../x', 7, KEY, ['v1'])).toBeNull();
    expect(() => s.removeSite('../x', 7)).not.toThrow();
    expect(() => s.removeInstance('../x')).not.toThrow();
    expect(existsSync(join(d, 'model-physics'))).toBe(false);
  });
  it('上限を数えるとき、フォルダでないもの・.bin でないものは数えず、書いたばかりのファイルは残す', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d, 1500);
    s.put('i1', 1, KEY, ['v1'], new Uint8Array(1000));
    writeFileSync(join(d, 'model-physics', 'stray'), 'x');
    writeFileSync(join(d, 'model-physics', 'i1', 'note.txt'), 'x');
    // 前のファイルの時刻を未来にして、書いたばかりのファイルが最も古い順になるようにする
    utimesSync(fileOf(d, 'i1', 1), 4_000_000_000, 4_000_000_000);
    s.put('i1', 2, KEY, ['v1'], new Uint8Array(1000));
    expect(existsSync(fileOf(d, 'i1', 2))).toBe(true);
    expect(existsSync(fileOf(d, 'i1', 1))).toBe(false);
  });
});
