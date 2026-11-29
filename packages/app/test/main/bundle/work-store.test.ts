// bundle の作業フォルダ(詳細設計 §72.4)。一時フォルダの下で、使い回し・書きかけの掃除・上限での削除・在るかの判定を確かめる。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUNDLE_WORK_LIMIT_BYTES, WORK_FREE_MARGIN_BYTES, WorkStore, workFileName, workKey } from '../../../src/main/bundle/reader/work-store.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
const id = { path: '/data/a.bundle', size: 1000, mtimeMs: 1_700_000_000_000 };

describe('UT-9263 同じパス・大きさ・更新時刻なら同じフォルダを使い回し、どれかが違えば別のフォルダになる', () => {
  it('鍵とフォルダ', async () => {
    expect(BUNDLE_WORK_LIMIT_BYTES).toBe(20 * 1024 ** 3);
    expect(WORK_FREE_MARGIN_BYTES).toBe(512 * 1024 ** 2);
    expect(workKey(id)).toMatch(/^[0-9a-f]{32}$/);
    expect(workKey({ ...id })).toBe(workKey(id));
    const others = [{ ...id, path: '/data/b.bundle' }, { ...id, size: 1001 }, { ...id, mtimeMs: id.mtimeMs + 1 }];
    for (const other of others) expect(workKey(other)).not.toBe(workKey(id));
    expect(workFileName(2, 'octree')).toBe('d2-octree.bin');

    const root = join(tmp(), 'work');
    let now = 100;
    const store = new WorkStore(root, { now: () => now });
    const dir = await store.prepare(id);
    expect(dir).toBe(join(root, workKey(id)));
    writeFileSync(join(dir, workFileName(0, 'hierarchy')), 'x');
    expect(JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))).toMatchObject({ lastUsed: 100 });
    now = 200;
    // 2 度目は同じフォルダを中身ごと使い回し、lastUsed だけを今にする。
    expect(await store.prepare({ ...id })).toBe(dir);
    expect(existsSync(join(dir, workFileName(0, 'hierarchy')))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))).toMatchObject({ lastUsed: 200 });
    for (const other of others) expect(await store.prepare(other)).not.toBe(dir);
  });
});

describe('UT-9264 sweepParts は *.part だけを消し、済んだファイルを残す', () => {
  it('全部のフォルダの書きかけを消す', async () => {
    const root = join(tmp(), 'work');
    const store = new WorkStore(root);
    // root が無くても投げない。
    await store.sweepParts();
    const a = await store.prepare(id);
    const b = await store.prepare({ ...id, size: 2 });
    writeFileSync(join(a, 'd0-octree.bin.part'), 'p');
    writeFileSync(join(a, 'd0-hierarchy.bin'), 'h');
    writeFileSync(join(b, 'd1-octree.bin.part'), 'p');
    writeFileSync(join(b, 'd1-octree.bin'), 'o');
    await store.sweepParts();
    expect(existsSync(join(a, 'd0-octree.bin.part'))).toBe(false);
    expect(existsSync(join(b, 'd1-octree.bin.part'))).toBe(false);
    expect(existsSync(join(a, 'd0-hierarchy.bin'))).toBe(true);
    expect(existsSync(join(b, 'd1-octree.bin'))).toBe(true);
    expect(existsSync(join(a, 'meta.json'))).toBe(true);
  });
});

describe('UT-9265 evict は合計が上限を越えたら lastUsed の古いフォルダから消し、keepDir は上限を越えていても消さない', () => {
  const fill = (dir: string, bytes: number): void => writeFileSync(join(dir, 'd0-octree.bin'), Buffer.alloc(bytes));

  it('古い順に、上限に収まるまで消す', async () => {
    const root = join(tmp(), 'work');
    let now = 0;
    const store = new WorkStore(root, { now: () => now });
    const dirs: string[] = [];
    for (let i = 0; i < 4; i++) {
      now = [30, 10, 20, 40][i]!;
      const dir = await store.prepare({ ...id, size: i });
      fill(dir, 1000);
      dirs.push(dir);
    }
    // meta.json を含めて約 4,000 バイト。上限 2,500 なら lastUsed が 10 と 20 の 2 つを消す。
    await store.evict(2500, dirs[3]!);
    expect(dirs.map((d) => existsSync(d))).toEqual([true, false, false, true]);
    // 上限に収まっていれば消さない。
    await store.evict(10_000, dirs[3]!);
    expect(dirs.map((d) => existsSync(d))).toEqual([true, false, false, true]);
  });

  it('keepDir は上限を越えていても残す。meta.json の無いフォルダは一番古いものとして扱う', async () => {
    const root = join(tmp(), 'work');
    let now = 50;
    const store = new WorkStore(root, { now: () => now });
    const keep = await store.prepare(id);
    fill(keep, 5000);
    const stray = join(root, 'stray');
    mkdirSync(stray);
    fill(stray, 10);
    now = 60;
    const newer = await store.prepare({ ...id, size: 9 });
    fill(newer, 10);
    await store.evict(100, keep);
    expect(existsSync(keep)).toBe(true);
    expect(existsSync(stray)).toBe(false);
    expect(existsSync(newer)).toBe(false);
  });
});

describe('UT-9266 has は名前と大きさが一致するときだけ真', () => {
  it('在る・大きさ違い・無い・フォルダ', async () => {
    const store = new WorkStore(join(tmp(), 'work'), { freeBytes: async () => 123 });
    const dir = await store.prepare(id);
    writeFileSync(join(dir, 'd0-octree.bin'), Buffer.alloc(10));
    mkdirSync(join(dir, 'd0-hierarchy.bin'));
    expect(await store.has(dir, 'd0-octree.bin', 10)).toBe(true);
    expect(await store.has(dir, 'd0-octree.bin', 11)).toBe(false);
    expect(await store.has(dir, 'd1-octree.bin', 10)).toBe(false);
    expect(await store.has(dir, 'd0-hierarchy.bin', 0)).toBe(false);
    // 空きは差し込んだ関数の値。既定は statfs の値(正の数)。
    expect(await store.freeBytes()).toBe(123);
    expect(await new WorkStore(join(tmp(), 'w2')).freeBytes()).toBeGreaterThan(0);
  });
});
