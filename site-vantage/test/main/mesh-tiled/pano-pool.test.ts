// pano-pool.ts(詳細設計 §19.4.3・§19.2.5)。置き場は os.tmpdir() の下の mkdtemp を userData にする。
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PanoPool, type PanoPoolFs } from '../../../src/main/mesh-tiled/pano-pool.ts';

const RUN = '11111111-1111-4111-8111-111111111111';
const RUN2 = '22222222-2222-4222-8222-222222222222';
const TILE_RUN = '33333333-3333-4333-8333-333333333333';
let userData: string;

beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'sv-pano-pool-'));
});
afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

/** MeshService の mesh:pano が書くのと同じ名前で格子と写真を置く。 */
const putPano = async (pool: PanoPool, n: number, files: readonly string[] = ['grid', 'jpg']): Promise<void> => {
  for (const ext of files) await writeFile(join(pool.panosDir, `pano-${n}.${ext}`), new Uint8Array([n]));
};
const panoFiles = async (pool: PanoPool): Promise<string[]> => (await readdir(pool.panosDir)).sort();

describe('UT-2450 パノラマの格子は使うタイルの入力を送り終えるたびに数を減らし、0 になったら消す', () => {
  it('パノラマ 3 を A1・B1、パノラマ 4 を A1 だけ', async () => {
    const pool = new PanoPool({ userData, runId: RUN, uses: new Map([['A1', [3, 4]], ['B1', [3]]]) });
    await pool.open();
    await putPano(pool, 3);
    await putPano(pool, 4);
    expect([pool.count(3), pool.count(4)]).toEqual([2, 1]);
    expect(await pool.release('A1')).toEqual([4]);
    expect(await panoFiles(pool)).toEqual(['pano-3.grid', 'pano-3.jpg']);
    expect(pool.count(3)).toBe(1);
    // B1 を飛ばした
    expect(await pool.release('B1')).toEqual([3]);
    expect(await panoFiles(pool)).toEqual([]);
  });
});

describe('UT-2451 格子は最初に使うタイルで作り、2 つ目のタイルでは作り直さず depthReady を真にする', () => {
  // mesh:pano が取得も生成も呼ばないことは MeshService の試験(mesh-tiled-service)で見る。ここでは置き場と控えを見る。
  it('パノラマ 3 を A1 と B1 が使う', async () => {
    const pool = new PanoPool({ userData, runId: RUN, uses: new Map([['A1', [3]], ['B1', [3]]]) });
    await pool.open();
    expect(pool.gridState(3)).toBe('none');
    // A1 の mesh:pano(奥行きのタイルなし)と mesh:pano-depth
    await putPano(pool, 3);
    pool.markGrid(3, false);
    expect(pool.depthReady(3)).toBe(false);
    pool.markDepth(3);
    await pool.release('A1');
    // B1 では作り直さない
    expect(pool.gridState(3)).toBe('depth');
    expect(pool.depthReady(3)).toBe(true);
    pool.markGrid(3, false);
    expect(pool.depthReady(3)).toBe(true);
    expect(pool.panosDir).toBe(join(userData, 'mesh-work', RUN, 'panos'));
    expect(await panoFiles(pool)).toEqual(['pano-3.grid', 'pano-3.jpg']);
    // 奥行きのタイルを持つ格子は最初から depthReady
    const p2 = new PanoPool({ userData, runId: RUN2, uses: new Map([['A1', [5]]]) });
    p2.markGrid(5, true);
    expect(p2.depthReady(5)).toBe(true);
  });
});

describe('UT-2452 取り消し・実行を止める失敗では mesh-work/<実行 ID>/ ごと消し、再開では作り直す', () => {
  const setup = async (): Promise<PanoPool> => {
    const pool = new PanoPool({ userData, runId: RUN, uses: new Map([['A1', [1, 2]]]) });
    await pool.open();
    await putPano(pool, 1);
    await putPano(pool, 2);
    pool.markGrid(1, true);
    pool.markGrid(2, true);
    const dir = await pool.openTile(TILE_RUN);
    await writeFile(join(dir, 'points.f32'), new Uint8Array(12));
    return pool;
  };
  it('a 取り消し・b 実行を止める失敗(どちらも dispose)', async () => {
    const pool = await setup();
    await pool.dispose();
    expect(existsSync(join(userData, 'mesh-work', RUN))).toBe(false);
    expect(pool.gridState(1)).toBe('none');
  });
  it('c 再開は新しい実行 ID の置き場で格子を作り直す', async () => {
    const pool = await setup();
    await pool.dispose();
    const again = new PanoPool({ userData, runId: RUN2, uses: new Map([['A1', [1, 2]]]) });
    await again.open();
    expect(again.gridState(1)).toBe('none');
    expect(again.panosDir).toBe(join(userData, 'mesh-work', RUN2, 'panos'));
    expect(existsSync(again.panosDir)).toBe(true);
  });
});

describe('UT-W1313 pano-pool.ts の数えと消去の分岐', () => {
  it('使うタイルの無いパノラマ・知らないタイル', async () => {
    const pool = new PanoPool({ userData, runId: RUN, uses: new Map([['A1', [1, 1]]]) });
    expect(pool.count(9)).toBe(0);
    expect(pool.count(1)).toBe(1); // 同じタイルの重複は 1 つに数える
    expect(await pool.release('Z9')).toEqual([]);
    pool.markDepth(9); // 作っていない格子に奥行きは付けない
    expect(pool.gridState(9)).toBe('none');
  });
  it('同じタイルの二重の closeInput は 1 回分だけ数え、数が負にならない', async () => {
    const pool = new PanoPool({ userData, runId: RUN, uses: new Map([['A1', [1]], ['B1', [1]]]) });
    await pool.open();
    expect(await pool.release('A1')).toEqual([]);
    expect(await pool.release('A1')).toEqual([]);
    expect(pool.count(1)).toBe(1);
    expect(await pool.release('B1')).toEqual([1]);
    expect(pool.count(1)).toBe(0);
  });
  it('写真だけがある格子も消す。置き場が無くても投げない', async () => {
    const pool = new PanoPool({ userData, runId: RUN, uses: new Map([['A1', [7]]]) });
    await pool.open();
    await putPano(pool, 7, ['jpg']);
    await writeFile(join(pool.panosDir, 'pano-70.grid'), new Uint8Array(1));
    await pool.release('A1');
    expect(await panoFiles(pool)).toEqual(['pano-70.grid']);
    const none = new PanoPool({ userData, runId: RUN2, uses: new Map([['A1', [1]]]) });
    expect(await none.release('A1')).toEqual([1]);
  });
  it('消去の失敗は投げない', async () => {
    const failing: PanoPoolFs = { mkdir: (p, o) => mkdir(p, o), readdir: async () => ['pano-1.grid'], rm: async () => Promise.reject(Object.assign(new Error('x'), { code: 'EBUSY' })) };
    const pool = new PanoPool({ userData, runId: RUN, uses: new Map([['A1', [1]]]), fs: failing });
    await expect(pool.release('A1')).resolves.toEqual([1]);
    await expect(pool.removeTile(TILE_RUN)).resolves.toBeUndefined();
    await expect(pool.dispose()).resolves.toBeUndefined();
  });
  it('待ちに戻したタイルを数え直し、消した格子を作り直しの対象にする', async () => {
    const pool = new PanoPool({ userData, runId: RUN, uses: new Map([['A1', [1, 2]], ['B1', [2]]]) });
    await pool.open();
    pool.markGrid(1, true);
    pool.markGrid(2, true);
    await pool.release('A1');
    expect(pool.reacquire('A1')).toEqual([1]);
    expect([pool.count(1), pool.count(2)]).toEqual([1, 2]);
    expect(pool.reacquire('A1')).toEqual([]); // 閉じていないタイル
  });
  it('UUID でない実行 ID・タイルの実行 ID は拒む', () => {
    expect(() => new PanoPool({ userData, runId: '../x', uses: new Map() })).toThrow(RangeError);
    const pool = new PanoPool({ userData, runId: RUN, uses: new Map() });
    expect(() => pool.tileDir('..')).toThrow(RangeError);
    expect(pool.tileDir(TILE_RUN)).toBe(join(userData, 'mesh-work', RUN, 'tiles', TILE_RUN));
  });
});
