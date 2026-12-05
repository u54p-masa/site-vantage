// 簡易物理の索引のキャッシュのファイル(詳細設計 §65.5.2・§65.5.3。単体試験仕様 test-unit/model-physics.yml・model-physics-4.yml)。実際の一時フォルダで試す。
// 書くは beginPut → putChunk(1 塊)→ endPut、読むは open → read(本体の全部)を put・get の助けで流す。
import { closeSync, existsSync, mkdirSync, openSync, rmSync, symlinkSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PHYSICS_CACHE_LIMIT_BYTES, PHYSICS_STORE_INVALID, PhysicsIndexStore } from '../../src/main/physics-index-store.ts';
import { siteKey } from '../../src/main/volume-store.ts';
import { PHYSICS_INDEX_FORMAT, PHYSICS_INDEX_MAX_BYTES, type PhysicsIndexKey } from '../../src/shared/model-physics.ts';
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
  overlap: null,
};
const BODY = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
/** 1 塊で書き切る(beginPut → putChunk → endPut)。書けたか。 */
function put(s: PhysicsIndexStore, instanceId: string, siteId: number, key: PhysicsIndexKey, versions: readonly (string | null)[], body: Uint8Array): boolean {
  if (!s.beginPut(instanceId, siteId, key, versions, body.byteLength)) return false;
  if (s.putChunk(instanceId, siteId, 0, body.slice().buffer) !== true) return false;
  return s.endPut(instanceId, siteId) === true;
}
/** 開いて本体の全部を読む(無ければ null)。 */
function get(s: PhysicsIndexStore, instanceId: string, siteId: number, key: PhysicsIndexKey, versions: readonly (string | null)[]): ArrayBuffer | null {
  const n = s.open(instanceId, siteId, key, versions);
  if (n === null) return null;
  const r = s.read(instanceId, siteId, 0, n);
  return r === PHYSICS_STORE_INVALID ? null : r;
}
const fileOf = (d: string, instanceId: string, siteId: number): string => join(d, 'model-physics', instanceId, `${siteKey(instanceId, siteId)}.bin`);

describe('UT-7011 置き場は model-physics/<インスタンス ID>/<サイトの鍵>.bin で、鍵と版がすべて一致するときだけ開き、書き終えると前のファイルを置き換える', () => {
  it('a. 書いて同じ鍵と版で読むと同じバイト列で、識別 SVPI・4 バイト境界', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    expect(put(s, 'i1', 7, KEY, ['v1'], BODY)).toBe(true);
    expect(new Uint8Array(get(s, 'i1', 7, KEY, ['v1'])!)).toEqual(BODY);
    const raw = readFileSync(fileOf(d, 'i1', 7));
    expect(raw.toString('ascii', 0, 4)).toBe('SVPI');
    const keyLen = raw.readUInt32LE(8);
    const bodyAt = raw.byteLength - BODY.byteLength;
    expect(bodyAt % 4).toBe(0);
    expect(bodyAt).toBeGreaterThanOrEqual(12 + keyLen);
  });
  it('b・c. 版か鍵の v が違えば null', () => {
    const s = new PhysicsIndexStore(tmp());
    put(s, 'i1', 7, KEY, ['v1'], BODY);
    expect(get(s, 'i1', 7, KEY, ['v2'])).toBeNull();
    expect(get(s, 'i1', 7, { ...KEY, voxel: 0.06 }, ['v1'])).toBeNull();
  });
  it('d. 版が null のデータセットがあれば読まず、書かない', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    expect(put(s, 'i1', 7, KEY, [null], BODY)).toBe(false);
    expect(existsSync(fileOf(d, 'i1', 7))).toBe(false);
    put(s, 'i1', 7, KEY, ['v1'], BODY);
    expect(get(s, 'i1', 7, KEY, [null])).toBeNull();
  });
  it('e. 別の鍵で書くと前のファイルを置き換える', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    const k2 = { ...KEY, occupancyMin: 2 };
    put(s, 'i1', 7, KEY, ['v1'], BODY);
    put(s, 'i1', 7, k2, ['v1'], new Uint8Array([9, 9, 9, 9]));
    expect(readdirSync(join(d, 'model-physics', 'i1'))).toHaveLength(1);
    expect(get(s, 'i1', 7, KEY, ['v1'])).toBeNull();
    expect(new Uint8Array(get(s, 'i1', 7, k2, ['v1'])!)).toEqual(new Uint8Array([9, 9, 9, 9]));
  });
});

describe('UT-7012 壊れたファイルは消して null、失敗は事象名だけを残し、全体の上限を超えたら古いものから消す', () => {
  it('a. 先頭 4 バイトを替えたファイルは null で消える', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    put(s, 'i1', 7, KEY, ['v1'], BODY);
    const raw = readFileSync(fileOf(d, 'i1', 7));
    raw.write('XXXX', 0, 'ascii');
    writeFileSync(fileOf(d, 'i1', 7), raw);
    expect(get(s, 'i1', 7, KEY, ['v1'])).toBeNull();
    expect(existsSync(fileOf(d, 'i1', 7))).toBe(false);
  });
  it('b. 鍵の途中で切れたファイルは null で消える', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    put(s, 'i1', 7, KEY, ['v1'], BODY);
    writeFileSync(fileOf(d, 'i1', 7), readFileSync(fileOf(d, 'i1', 7)).subarray(0, 20));
    expect(get(s, 'i1', 7, KEY, ['v1'])).toBeNull();
    expect(existsSync(fileOf(d, 'i1', 7))).toBe(false);
  });
  it('c. 書き込めない置き場では例外を出さず偽・null で、事象名だけを残す', () => {
    const d = tmp();
    writeFileSync(join(d, 'model-physics'), 'file');
    const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const s = new PhysicsIndexStore(d);
      expect(put(s, 'i1', 7, KEY, ['v1'], BODY)).toBe(false);
      expect(get(s, 'i1', 7, KEY, ['v1'])).toBeNull();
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
      put(s, 'i1', site, KEY, ['v1'], body);
      utimesSync(fileOf(d, 'i1', site), 1000 + i, 1000 + i);
    }
    put(s, 'i1', 3, KEY, ['v1'], body);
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
    put(s, 'i1', 1, KEY, ['v1'], BODY);
    put(s, 'i1', 2, KEY, ['v1'], BODY);
    put(s, 'i2', 1, KEY, ['v1'], BODY);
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
    expect(put(s, '../x', 7, KEY, ['v1'], BODY)).toBe(false);
    expect(get(s, '../x', 7, KEY, ['v1'])).toBeNull();
    expect(() => s.removeSite('../x', 7)).not.toThrow();
    expect(() => s.removeInstance('../x')).not.toThrow();
    expect(existsSync(join(d, 'model-physics'))).toBe(false);
  });
  it('上限を数えるとき、フォルダでないもの・.bin でないものは数えず、書いたばかりのファイルは残す', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d, 1500);
    put(s, 'i1', 1, KEY, ['v1'], new Uint8Array(1000));
    writeFileSync(join(d, 'model-physics', 'stray'), 'x');
    writeFileSync(join(d, 'model-physics', 'i1', 'note.txt'), 'x');
    // 前のファイルの時刻を未来にして、書いたばかりのファイルが最も古い順になるようにする
    utimesSync(fileOf(d, 'i1', 1), 4_000_000_000, 4_000_000_000);
    put(s, 'i1', 2, KEY, ['v1'], new Uint8Array(1000));
    expect(existsSync(fileOf(d, 'i1', 2))).toBe(true);
    expect(existsSync(fileOf(d, 'i1', 1))).toBe(false);
  });
});

// ---- 塊の読み書き(単体試験仕様 test-unit/model-physics-4.yml の UT-7091・UT-7092) ----

const B = Uint8Array.from({ length: 100 }, (_, i) => i + 1);
/** 塊を順に送って書き切る。 */
function putChunks(s: PhysicsIndexStore, key: PhysicsIndexKey, body: Uint8Array, sizes: readonly number[], instanceId = 'i1', siteId = 7): boolean {
  if (!s.beginPut(instanceId, siteId, key, ['v1'], body.byteLength)) return false;
  let at = 0;
  for (const n of sizes) {
    if (s.putChunk(instanceId, siteId, at, body.slice(at, at + n).buffer) !== true) return false;
    at += n;
  }
  return s.endPut(instanceId, siteId) === true;
}
const bytesOf = (r: ArrayBuffer | null | string): number[] | null => (r === null || typeof r === 'string' ? null : Array.from(new Uint8Array(r)));

describe('UT-7091 置き場の open は先頭と鍵だけを照合して本体のバイト数を返し、read は呼ぶたびに範囲を読み、open の後に替わったファイルで null、1 GiB を超える本体は消して null', () => {
  it('a. 3 塊(40・40・20)で書いた本体を open が 100、read が範囲どおり', () => {
    const s = new PhysicsIndexStore(tmp());
    expect(putChunks(s, KEY, B, [40, 40, 20])).toBe(true);
    expect(s.open('i1', 7, KEY, ['v1'])).toBe(100);
    expect(s.openedBytes('i1', 7)).toBe(100);
    expect(bytesOf(s.read('i1', 7, 0, 100))).toEqual(Array.from(B));
    expect(bytesOf(s.read('i1', 7, 40, 20))).toEqual(Array.from(B.subarray(40, 60)));
    expect(bytesOf(s.read('i1', 7, 90, 10))).toEqual(Array.from(B.subarray(90, 100)));
  });
  it('b. open の後に 120 バイトで書き直すと read は null', () => {
    const s = new PhysicsIndexStore(tmp());
    putChunks(s, KEY, B, [100]);
    s.open('i1', 7, KEY, ['v1']);
    putChunks(s, KEY, new Uint8Array(120), [120]);
    expect(s.read('i1', 7, 0, 10)).toBeNull();
  });
  it('c. open の後に書いた時刻だけを替えると read は null', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    putChunks(s, KEY, B, [100]);
    s.open('i1', 7, KEY, ['v1']);
    utimesSync(fileOf(d, 'i1', 7), 1000, 1000);
    expect(s.read('i1', 7, 0, 10)).toBeNull();
  });
  it('d. open していない・別のサイトの組の read は控えが無いのと同じ', () => {
    const s = new PhysicsIndexStore(tmp());
    putChunks(s, KEY, B, [100]);
    expect(s.read('i1', 7, 0, 10)).toBe(PHYSICS_STORE_INVALID);
    s.open('i1', 7, KEY, ['v1']);
    expect(s.read('i1', 8, 0, 10)).toBe(PHYSICS_STORE_INVALID);
    expect(s.openedBytes('i1', 8)).toBeNull();
    expect(s.read('i1', 7, 95, 10)).toBe(PHYSICS_STORE_INVALID);
    expect(s.read('i1', 7, -1, 10)).toBe(PHYSICS_STORE_INVALID);
    expect(s.read('i1', 7, 0, 0)).toBe(PHYSICS_STORE_INVALID);
  });
  it('e. 本体が 1 GiB + 1 バイトの疎なファイルは null で消える', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    putChunks(s, KEY, B, [100]);
    const path = fileOf(d, 'i1', 7);
    const bodyAt = statSync(path).size - 100;
    const fd = openSync(path, 'r+');
    try {
      writeSync(fd, new Uint8Array([0]), 0, 1, bodyAt + PHYSICS_INDEX_MAX_BYTES);
    } finally {
      closeSync(fd);
    }
    expect(statSync(path).size - bodyAt).toBe(PHYSICS_INDEX_MAX_BYTES + 1);
    expect(s.open('i1', 7, KEY, ['v1'])).toBeNull();
    expect(existsSync(path)).toBe(false);
  });
  it('f. インスタンス ID ../x は open が null・beginPut が偽で何も作らない', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    expect(s.open('../x', 7, KEY, ['v1'])).toBeNull();
    expect(s.beginPut('../x', 7, KEY, ['v1'], 10)).toBe(false);
    expect(existsSync(join(d, 'model-physics'))).toBe(false);
  });
  it('補. 鍵の長さが同じで中身の違う鍵は null(ファイルは残す)、読めないファイルは事象名を残して null', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    putChunks(s, KEY, B, [100]);
    expect(s.open('i1', 7, { ...KEY, voxel: 0.07 }, ['v1'])).toBeNull();
    expect(existsSync(fileOf(d, 'i1', 7))).toBe(true);
    const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      s.open('i1', 7, KEY, ['v1']);
      // 開いた後にファイルを自分を指すリンクに替えると開けない。
      const path = fileOf(d, 'i1', 7);
      rmSync(path);
      symlinkSync(path, path);
      expect(s.read('i1', 7, 0, 10)).toBeNull();
      expect(logs.mock.calls.flat().join('\n')).toContain('physicsIndexReadFailed');
      // 開くときに読めないファイルも null。
      expect(s.open('i1', 7, KEY, ['v1'])).toBeNull();
    } finally {
      logs.mockRestore();
    }
  });
});

describe('UT-7092 書きかけは .tmp に置いて endPut で置き換え、長さの足りない endPut・abortPut・次の beginPut・removeSite で消し、途中で止まっても前の索引を残し、異常終了の残りの .tmp を消す', () => {
  const K2 = { ...KEY, occupancyMin: 2 };
  const K3 = { ...KEY, occupancyMin: 3 };
  const setup = () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    putChunks(s, KEY, B, [100]);
    expect(s.beginPut('i1', 7, K2, ['v1'], 100)).toBe(true);
    expect(s.putChunk('i1', 7, 0, new Uint8Array(40).fill(9).buffer)).toBe(true);
    return { d, s, tmpPath: `${fileOf(d, 'i1', 7)}.tmp` };
  };
  it('a. 書きかけの間は .tmp があり、前の索引を開いて読める', () => {
    const { s, tmpPath } = setup();
    expect(existsSync(tmpPath)).toBe(true);
    expect(s.putProgress('i1', 7)).toEqual({ bytes: 100, written: 40 });
    expect(s.open('i1', 7, KEY, ['v1'])).toBe(100);
    expect(bytesOf(s.read('i1', 7, 0, 100))).toEqual(Array.from(B));
  });
  it('b. 残り 60 を足して endPut は真で .tmp が無く、K2 で開ける', () => {
    const { s, tmpPath } = setup();
    expect(s.putChunk('i1', 7, 40, new Uint8Array(60).buffer)).toBe(true);
    expect(s.endPut('i1', 7)).toBe(true);
    expect(existsSync(tmpPath)).toBe(false);
    expect(s.open('i1', 7, K2, ['v1'])).toBe(100);
    expect(s.open('i1', 7, KEY, ['v1'])).toBeNull();
    expect(s.putProgress('i1', 7)).toBeNull();
  });
  it('c. 長さの足りない endPut は偽で .tmp が無く、前の索引のまま', () => {
    const { s, tmpPath } = setup();
    expect(s.endPut('i1', 7)).toBe(false);
    expect(existsSync(tmpPath)).toBe(false);
    expect(s.open('i1', 7, KEY, ['v1'])).toBe(100);
  });
  it('d. abortPut で .tmp が無く、前の索引のまま', () => {
    const { s, tmpPath } = setup();
    s.abortPut();
    expect(existsSync(tmpPath)).toBe(false);
    expect(s.open('i1', 7, KEY, ['v1'])).toBe(100);
    expect(() => s.abortPut()).not.toThrow();
  });
  it('e. 次の beginPut(K3・10 バイト)で前の書きかけを捨て、K3 の本体は K2 の 40 バイトを含まない', () => {
    const { s } = setup();
    expect(putChunks(s, K3, new Uint8Array(10).fill(3), [10])).toBe(true);
    expect(s.open('i1', 7, K3, ['v1'])).toBe(10);
    expect(bytesOf(s.read('i1', 7, 0, 10))).toEqual(Array(10).fill(3));
  });
  it('f. removeSite で .bin も .tmp も無い', () => {
    const { d, s, tmpPath } = setup();
    s.removeSite('i1', 7);
    expect(existsSync(tmpPath)).toBe(false);
    expect(existsSync(fileOf(d, 'i1', 7))).toBe(false);
  });
  it('g. 書きかけの無い putChunk・endPut、位置の外れ・長さの超え・別の組は控えが無いのと同じ', () => {
    const s = new PhysicsIndexStore(tmp());
    expect(s.putChunk('i1', 7, 0, new ArrayBuffer(1))).toBe(PHYSICS_STORE_INVALID);
    expect(s.endPut('i1', 7)).toBe(PHYSICS_STORE_INVALID);
    s.beginPut('i1', 7, KEY, ['v1'], 10);
    expect(s.putChunk('i1', 7, 3, new ArrayBuffer(1))).toBe(PHYSICS_STORE_INVALID);
    expect(s.putChunk('i1', 7, 0, new ArrayBuffer(11))).toBe(PHYSICS_STORE_INVALID);
    expect(s.putChunk('i1', 8, 0, new ArrayBuffer(1))).toBe(PHYSICS_STORE_INVALID);
    expect(s.endPut('i2', 7)).toBe(PHYSICS_STORE_INVALID);
    expect(s.putProgress('i1', 8)).toBeNull();
  });
  it('h. 別のインスタンスのフォルダの古い .tmp は、書き終えた後の見直しで消える', () => {
    const d = tmp();
    const s = new PhysicsIndexStore(d);
    putChunks(s, KEY, B, [100], 'i2', 1);
    const stray = `${fileOf(d, 'i2', 1)}.tmp`;
    writeFileSync(stray, 'x');
    expect(putChunks(s, K2, B, [40, 60])).toBe(true);
    expect(existsSync(stray)).toBe(false);
    expect(existsSync(fileOf(d, 'i2', 1))).toBe(true);
  });
  it('補. removeInstance はそのインスタンスの書きかけも捨てる', () => {
    const { s, tmpPath } = setup();
    s.removeInstance('i1');
    expect(existsSync(tmpPath)).toBe(false);
    expect(s.putProgress('i1', 7)).toBeNull();
  });
  it('補. 書けない置き場の beginPut、書けない putChunk、名前を替えられない endPut は偽で事象名だけ', () => {
    const d = tmp();
    const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const s = new PhysicsIndexStore(d);
      // 置き場の .tmp の名をフォルダにしておくと開けない。
      putChunks(s, KEY, B, [100]);
      const tmpPath = `${fileOf(d, 'i1', 7)}.tmp`;
      mkdirSync(tmpPath);
      expect(s.beginPut('i1', 7, KEY, ['v1'], 10)).toBe(false);
      rmSync(tmpPath, { recursive: true });
      // 置き換え先をフォルダにすると名前を替えられない。
      const s2 = new PhysicsIndexStore(d);
      expect(s2.beginPut('i1', 9, KEY, ['v1'], 1)).toBe(true);
      expect(s2.putChunk('i1', 9, 0, new ArrayBuffer(1))).toBe(true);
      mkdirSync(fileOf(d, 'i1', 9));
      writeFileSync(join(fileOf(d, 'i1', 9), 'x'), 'x');
      expect(s2.endPut('i1', 9)).toBe(false);
      expect(existsSync(`${fileOf(d, 'i1', 9)}.tmp`)).toBe(false);
      expect(logs.mock.calls.flat().join('\n')).toContain('physicsIndexWriteFailed');
    } finally {
      logs.mockRestore();
    }
  });
});

describe('UT-9921 置き場は鍵の overlap(重なりの整理の要約)まで照合し、要約が違えば開かず、同じ要約なら開く(詳細設計 §65.5.1・§65.5.3)', () => {
  const A = { ...KEY, overlap: 'ab'.repeat(32) };
  it('a. 要約 A で書いた索引は、要約 A で開け、null・別の要約では開かない', () => {
    const s = new PhysicsIndexStore(tmp());
    expect(put(s, 'i1', 1, A, ['v1'], BODY)).toBe(true);
    expect(new Uint8Array(get(s, 'i1', 1, A, ['v1'])!)).toEqual(BODY);
    expect(get(s, 'i1', 1, KEY, ['v1'])).toBeNull();
    expect(get(s, 'i1', 1, { ...KEY, overlap: 'cd'.repeat(32) }, ['v1'])).toBeNull();
  });
  it('b. 要約 null で書いた索引は null で開け、要約 A では開かない', () => {
    const s = new PhysicsIndexStore(tmp());
    expect(put(s, 'i1', 1, KEY, ['v1'], BODY)).toBe(true);
    expect(get(s, 'i1', 1, A, ['v1'])).toBeNull();
    expect(new Uint8Array(get(s, 'i1', 1, KEY, ['v1'])!)).toEqual(BODY);
  });
});
