// tiled-store.ts(詳細設計 §19.2.5・§19.2.6)。置き場は os.tmpdir() の下の mkdtemp を userData にし、空きの不足と書き込みの失敗は fs の差し替えで差し込む。
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TiledManifest } from '../../../src/shared/mesh-tiled-api.ts';
import { nodeTiledFs, type TiledFileHandle, TiledStore, TiledStoreError, type TiledStoreFs, tiledSiteKey } from '../../../src/main/mesh-tiled/tiled-store.ts';
import { doneFiles, tiledManifest } from '../../shared/tiled-fixture.ts';

const KEY = tiledSiteKey('https://ivion.example.com');
const SITE = { key: KEY, siteId: 7 };
const MiB = 1024 * 1024;
let userData: string;

beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'sv-tiled-store-'));
});
afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

const siteDir = (siteId = 7): string => join(userData, 'mesh-tiled', KEY, String(siteId));
const readJson = async (siteId = 7): Promise<TiledManifest> => JSON.parse(await readFile(join(siteDir(siteId), 'tiles.json'), 'utf8')) as TiledManifest;
const errno = (code: string): Error => Object.assign(new Error(code), { code });

/** 呼び出しを記録し、名前の操作に失敗を差し込める fs。 */
function recordingFs(fail: Partial<Record<keyof TiledStoreFs | 'write' | 'sync', (path: string) => Error | null>> = {}): { fs: TiledStoreFs; log: string[] } {
  const log: string[] = [];
  const check = (op: keyof TiledStoreFs | 'write' | 'sync', path: string): void => {
    const e = fail[op]?.(path) ?? null;
    if (e !== null) throw e;
  };
  const fs: TiledStoreFs = {
    mkdir: async (p, o) => (check('mkdir', p), nodeTiledFs.mkdir(p, o)),
    open: async (p, f) => {
      check('open', p);
      const h = await nodeTiledFs.open(p, f);
      const wrapped: TiledFileHandle = {
        writeFile: async (d) => (check('write', p), log.push(`write ${p}`), h.writeFile(d)),
        sync: async () => (check('sync', p), log.push(`sync ${p}`), h.sync()),
        close: () => h.close(),
      };
      return wrapped;
    },
    rename: async (a, b) => (check('rename', b), log.push(`rename ${b}`), nodeTiledFs.rename(a, b)),
    rm: async (p, o) => (check('rm', p), log.push(`rm ${p}`), nodeTiledFs.rm(p, o)),
    readdir: async (p) => (check('readdir', p), nodeTiledFs.readdir(p)),
    readFile: async (p) => (check('readFile', p), nodeTiledFs.readFile(p)),
    stat: async (p) => (check('stat', p), nodeTiledFs.stat(p)),
    statfs: async (p) => (check('statfs', p), nodeTiledFs.statfs(p)),
  };
  return { fs, log };
}

describe('UT-2453 置き場はインスタンスの鍵とサイト ID ごとに 1 つで、サイト ID は 0 以上の安全な整数だけを受ける', () => {
  it('a サイト 7 の目録を書く', async () => {
    const store = new TiledStore(userData);
    await store.writeManifest(SITE, tiledManifest());
    expect(existsSync(join(userData, 'mesh-tiled', KEY, '7', 'tiles.json'))).toBe(true);
    expect(await store.exists(SITE)).toBe(true);
  });
  it('b サイト ID −1・1.5・"7"・2^53 は書かずに拒む', async () => {
    const store = new TiledStore(userData);
    for (const siteId of [-1, 1.5, '7', 2 ** 53]) {
      await expect(store.writeManifest({ key: KEY, siteId: siteId as number }, tiledManifest())).rejects.toMatchObject({ reason: 'invalidArgument' });
    }
    expect(() => store.siteDir({ key: '../x', siteId: 1 })).toThrow(TiledStoreError);
    expect(existsSync(join(userData, 'mesh-tiled'))).toBe(false);
  });
  it('c 別の作業 ID で書いても同じ置き場を書き換え、作業 ID はパスに現れない', async () => {
    const store = new TiledStore(userData);
    await store.writeManifest(SITE, tiledManifest({ work: { state: 'running', dirty: true } }));
    await store.writeManifest(SITE, tiledManifest({ work: { state: 'paused', dirty: true } }));
    expect(await readdir(join(userData, 'mesh-tiled', KEY))).toEqual(['7']);
    expect((await readJson()).work?.state).toBe('paused');
    const r = await store.readManifest(SITE);
    expect(r.state).toBe('ok');
  });
});

describe('UT-2454 目録は .tmp/ に書いて fsync し rename し、途中で失敗しても前の目録が残る', () => {
  const v1 = tiledManifest({ work: { state: 'paused', dirty: true } });
  const v2 = tiledManifest({ work: { state: 'done', dirty: true } });
  it('a 成功は fsync の後に rename', async () => {
    const { fs, log } = recordingFs();
    const store = new TiledStore(userData, { fs });
    await store.writeManifest(SITE, v1);
    log.length = 0;
    await store.writeManifest(SITE, v2);
    expect(log.map((l) => l.split(' ')[0])).toEqual(['write', 'sync', 'rename']);
    expect(log[0]).toContain(join(siteDir(), '.tmp'));
    expect(log[2]).toBe(`rename ${join(siteDir(), 'tiles.json')}`);
    expect((await readJson()).work?.state).toBe('done');
  });
  for (const [label, op] of [['b 書き込みの途中で失敗', 'write'], ['c rename の直前で失敗', 'rename']] as const) {
    it(`${label}は v1 のまま`, async () => {
      await new TiledStore(userData).writeManifest(SITE, v1);
      const { fs } = recordingFs({ [op]: () => errno('EIO') });
      await expect(new TiledStore(userData, { fs }).writeManifest(SITE, v2)).rejects.toMatchObject({ reason: 'workWrite' });
      expect((await readJson()).work?.state).toBe('paused');
    });
  }
  it('d b の後に起動のときの片付けで .tmp/ が空', async () => {
    await new TiledStore(userData).writeManifest(SITE, v1);
    // 書きかけが残った形(rm も失敗して一時ファイルが残る)
    const { fs } = recordingFs({ write: () => errno('EIO'), rm: () => errno('EIO') });
    await expect(new TiledStore(userData, { fs }).writeManifest(SITE, v2)).rejects.toBeInstanceOf(TiledStoreError);
    await writeFile(join(siteDir(), '.tmp', 'left'), 'x');
    await new TiledStore(userData).cleanup();
    expect(await readdir(join(siteDir(), '.tmp')).catch(() => [])).toEqual([]);
    expect((await readJson()).work?.state).toBe('paused');
  });
});

describe('UT-2455 起動のときの片付けは .trash-* と mesh-work/ を消し、running を paused にし、変えていない base の置き場を消す(AC-580)', () => {
  it('a〜e', async () => {
    const store = new TiledStore(userData);
    const base = { resultId: 'r-1', version: 'v1' };
    await store.writeManifest({ key: KEY, siteId: 1 }, tiledManifest({ work: { state: 'running', dirty: true } }));
    await store.writeManifest({ key: KEY, siteId: 2 }, tiledManifest({ work: { state: 'paused', base, dirty: false } }));
    await store.writeManifest({ key: KEY, siteId: 3 }, tiledManifest({ work: { state: 'paused', base, dirty: true } }));
    await store.writeManifest({ key: KEY, siteId: 4 }, tiledManifest({ work: { state: 'paused', dirty: true } }));
    const trash = join(userData, 'mesh-tiled', '.trash-0b8f2c9e-0000-4000-8000-000000000000');
    await mkdir(join(trash, 'files'), { recursive: true });
    const work = join(userData, 'mesh-work', '11111111-1111-4111-8111-111111111111');
    await mkdir(work, { recursive: true });
    await store.cleanup();
    expect((await readJson(1)).work?.state).toBe('paused');
    expect(existsSync(siteDir(2))).toBe(false);
    expect((await readJson(3)).work).toEqual({ state: 'paused', base, dirty: true });
    expect((await readJson(4)).work).toEqual({ state: 'paused', dirty: true });
    expect(existsSync(trash)).toBe(false);
    expect(existsSync(work)).toBe(false);
  });
});

describe('UT-2456 書く前に空きが書くファイル + 64 MiB に満たなければ disk', () => {
  const bytes = new Uint8Array(10 * MiB);
  it('a 空き 74 MiB は書ける', async () => {
    const store = new TiledStore(userData, { freeBytes: async () => 74 * MiB });
    await store.writeTileFile(SITE, 'B3-g1-l0.glb', bytes);
    expect((await stat(join(siteDir(), 'files', 'B3-g1-l0.glb'))).size).toBe(10 * MiB);
  });
  it('b 空き 74 MiB − 1 バイトは disk で書かない', async () => {
    const store = new TiledStore(userData, { freeBytes: async () => 74 * MiB - 1 });
    await expect(store.writeTileFile(SITE, 'B3-g1-l0.glb', bytes)).rejects.toMatchObject({ reason: 'disk' });
    expect(existsSync(join(siteDir(), 'files', 'B3-g1-l0.glb'))).toBe(false);
  });
});

describe('UT-2457 目録から読むファイルの名前は <名前>-g<数>-(l0|l1|l2|marks) の形だけを受け、files/ の外を指せない', () => {
  it('a は読み、b・c は読まずに拒む', async () => {
    const store = new TiledStore(userData);
    await store.writeTileFile(SITE, 'B3-g2-l0.glb', new Uint8Array([1]));
    await store.writeTileFile(SITE, 'B3-g2-marks.bin', new Uint8Array([2]));
    await store.writeManifest(SITE, tiledManifest());
    expect([...(await store.readTileFile(SITE, 'B3-g2-l0.glb'))]).toEqual([1]);
    expect([...(await store.readTileFile(SITE, 'B3-g2-marks.bin'))]).toEqual([2]);
    const opened: string[] = [];
    const { fs } = recordingFs({ readFile: (p) => (opened.push(p), null) });
    const guarded = new TiledStore(userData, { fs });
    for (const name of ['B3-g2-l3.glb', 'b3-g1-l0.glb', 'B3-g0x-l0.glb', '../tiles.json', 'sub/B3-g1-l0.glb', 'B3-g1-l0.glb/../x', 'C:\\x', join(siteDir(), 'tiles.json')]) {
      await expect(guarded.readTileFile(SITE, name)).rejects.toMatchObject({ reason: 'invalidArgument' });
    }
    expect(opened).toEqual([]);
    await expect(store.readTileFile(SITE, 'C9-g1-l0.glb')).rejects.toMatchObject({ reason: 'notFound' });
  });
});

describe('UT-2458 削った面の列は昇順の u32 little-endian で書き、空なら置かない', () => {
  it('a [1, 3, 70000] を書いて読む、b [] で消える', async () => {
    const store = new TiledStore(userData);
    await store.writeDeleted(SITE, 'B1', 2, [1, 3, 70000]);
    const path = join(siteDir(), 'deleted', 'B1-g2.u32');
    // 70000 = 0x00011170
    expect([...(await readFile(path))]).toEqual([1, 0, 0, 0, 3, 0, 0, 0, 0x70, 0x11, 0x01, 0x00]);
    expect(await store.readDeleted(SITE, 'B1', 2)).toEqual([1, 3, 70000]);
    await store.writeDeleted(SITE, 'B1', 2, []);
    expect(existsSync(path)).toBe(false);
    expect(await store.readDeleted(SITE, 'B1', 2)).toEqual([]);
  });
});

describe('UT-2459 世代を進めるときは新しいファイル → 目録 → 前の世代の work のファイルの順で、base のファイルは消さない', () => {
  const newFiles = (tile: string, gen: number): { name: string; bytes: Uint8Array }[] =>
    [...doneFiles(tile, gen).levels!.map((l) => l.file), doneFiles(tile, gen).marks!.file].map((name) => ({ name, bytes: new Uint8Array([gen]) }));
  const withTile = (m: TiledManifest, tile: string, gen: number, src: 'work' | 'base'): TiledManifest => ({
    ...m,
    tiles: m.tiles.map((t) => (t.name === tile ? { ...t, state: 'done', reason: undefined, gen, ...doneFiles(tile, gen), src } : t)),
  });
  it('a src が work の B1 を g1 → g2 にする', async () => {
    const { fs, log } = recordingFs();
    const store = new TiledStore(userData, { fs });
    const m1 = withTile(tiledManifest(), 'B1', 1, 'work');
    for (const f of newFiles('B1', 1)) await store.writeTileFile(SITE, f.name, f.bytes);
    await store.writeManifest(SITE, m1);
    log.length = 0;
    const m2 = withTile(m1, 'B1', 2, 'work');
    await store.advanceGeneration(SITE, newFiles('B1', 2), m2, m1.tiles[1]!);
    const ops = log.filter((l) => l.startsWith('rename') || (l.startsWith('rm') && l.includes('files')));
    expect(ops.map((l) => l.replace(`${siteDir()}/`, ''))).toEqual([
      'rename files/B1-g2-l0.glb',
      'rename files/B1-g2-l1.glb',
      'rename files/B1-g2-l2.glb',
      'rename files/B1-g2-marks.bin',
      'rename tiles.json',
      'rm files/B1-g1-l0.glb',
      'rm files/B1-g1-l1.glb',
      'rm files/B1-g1-l2.glb',
      'rm files/B1-g1-marks.bin',
    ]);
    expect((await readdir(join(siteDir(), 'files'))).sort()).toEqual(['B1-g2-l0.glb', 'B1-g2-l1.glb', 'B1-g2-l2.glb', 'B1-g2-marks.bin']);
  });
  it('b 目録の後で前の世代を消す前に失敗しても、目録が g2 を指し g2 のファイルが全部ある', async () => {
    const { fs } = recordingFs({ rm: (p) => (p.includes('-g1-') ? errno('EBUSY') : null) });
    const store = new TiledStore(userData, { fs });
    const m1 = withTile(tiledManifest(), 'B1', 1, 'work');
    for (const f of newFiles('B1', 1)) await store.writeTileFile(SITE, f.name, f.bytes);
    await store.advanceGeneration(SITE, newFiles('B1', 2), withTile(m1, 'B1', 2, 'work'), m1.tiles[1]!);
    expect((await readJson()).tiles[1]!.levels![0]!.file).toBe('B1-g2-l0.glb');
    for (const f of newFiles('B1', 2)) expect(existsSync(join(siteDir(), 'files', f.name))).toBe(true);
  });
  it('c src が base の C1 を g3 → g4 にしても base のファイルに触れない', async () => {
    const m = tiledManifest();
    const prev = { ...doneFiles('C1', 3), src: 'base' as const };
    const { fs, log } = recordingFs();
    const store = new TiledStore(userData, { fs });
    await store.advanceGeneration(SITE, newFiles('C1', 4), m, prev);
    expect(log.some((l) => l.startsWith('rm') && l.includes('-g3-'))).toBe(false);
    expect(await store.readManifest(SITE)).toMatchObject({ state: 'ok' });
  });
});

describe('UT-2460 捨てるときは .trash-<UUID> へ rename してから再帰で消し、大きさの合計を求め直す', () => {
  it('a 置き場のパスが先に無くなり .trash- の下から消える', async () => {
    const { fs, log } = recordingFs();
    const store = new TiledStore(userData, { fs, uuid: () => '0b8f2c9e-0000-4000-8000-000000000001' });
    await store.writeManifest(SITE, tiledManifest());
    log.length = 0;
    await store.discard(SITE);
    const trash = join(userData, 'mesh-tiled', '.trash-0b8f2c9e-0000-4000-8000-000000000001');
    expect(log).toEqual([`rename ${trash}`, `rm ${trash}`]);
    expect(existsSync(siteDir())).toBe(false);
    expect(existsSync(trash)).toBe(false);
    await expect(store.discard(SITE)).resolves.toBeUndefined(); // 無ければ何もしない
  });
  it('b 再帰の削除の途中で失敗しても起動のときの片付けで .trash- が無い', async () => {
    const { fs } = recordingFs({ rm: (p) => (p.includes('.trash-') ? errno('EBUSY') : null) });
    const store = new TiledStore(userData, { fs });
    await store.writeManifest(SITE, tiledManifest());
    await store.discard(SITE);
    expect((await readdir(join(userData, 'mesh-tiled'))).some((n) => n.startsWith('.trash-'))).toBe(true);
    await new TiledStore(userData).cleanup();
    expect((await readdir(join(userData, 'mesh-tiled'))).some((n) => n.startsWith('.trash-'))).toBe(false);
  });
  it('c 開く・書く・捨てるの各時点の大きさ', async () => {
    const store = new TiledStore(userData);
    expect(await store.totalBytes(SITE)).toBe(0);
    await store.writeManifest(SITE, tiledManifest());
    const manifestBytes = (await stat(join(siteDir(), 'tiles.json'))).size;
    expect(await store.totalBytes(SITE)).toBe(manifestBytes);
    await store.writeTileFile(SITE, 'A1-g1-l0.glb', new Uint8Array(1000));
    await store.writeDeleted(SITE, 'A1', 1, [5]);
    expect(await store.totalBytes(SITE)).toBe(manifestBytes + 1000 + 4);
    await store.discard(SITE);
    expect(await store.totalBytes(SITE)).toBe(0);
  });
});

describe('UT-W1312 tiled-store.ts の書き込みと片付けの失敗の分岐', () => {
  const ops = ['mkdir', 'open', 'write', 'sync', 'rename'] as const;
  for (const op of ops) {
    for (const code of ['ENOSPC', 'EACCES', 'ENOENT']) {
      it(`${op} の ${code} は ${code === 'ENOSPC' ? 'disk' : 'workWrite'}`, async () => {
        const { fs } = recordingFs({ [op]: () => errno(code) });
        const store = new TiledStore(userData, { fs, freeBytes: async () => null });
        await expect(store.writeTileFile(SITE, 'A1-g1-l0.glb', new Uint8Array(1))).rejects.toMatchObject({ reason: code === 'ENOSPC' ? 'disk' : 'workWrite' });
      });
    }
  }
  it('statfs が読めなければ確かめずに書き、読めれば空きを見る', async () => {
    const { fs } = recordingFs({ statfs: () => errno('EACCES') });
    await new TiledStore(userData, { fs }).writeTileFile(SITE, 'A1-g1-l0.glb', new Uint8Array(1));
    await new TiledStore(userData).writeTileFile(SITE, 'A1-g1-l1.glb', new Uint8Array(1));
    expect(existsSync(join(siteDir(), 'files', 'A1-g1-l1.glb'))).toBe(true);
  });
  it('rename の失敗の discard は workWrite、削った面の消去の失敗も workWrite', async () => {
    const store0 = new TiledStore(userData);
    await store0.writeManifest(SITE, tiledManifest());
    const { fs } = recordingFs({ rename: () => errno('EACCES'), rm: (p) => (p.includes('deleted') ? errno('EACCES') : null) });
    const store = new TiledStore(userData, { fs });
    await expect(store.discard(SITE)).rejects.toMatchObject({ reason: 'workWrite' });
    await expect(store.writeDeleted(SITE, 'A1', 1, [])).rejects.toMatchObject({ reason: 'workWrite' });
    await expect(store.writeDeleted(SITE, 'a1', 1, [1])).rejects.toMatchObject({ reason: 'invalidArgument' });
    await expect(store.readDeleted(SITE, 'A1', 0)).rejects.toMatchObject({ reason: 'invalidArgument' });
  });
  it('読めない目録の置き場は片付けで残し、片付けの失敗は投げない', async () => {
    await mkdir(siteDir(1), { recursive: true });
    await writeFile(join(siteDir(1), 'tiles.json'), 'not json');
    await mkdir(siteDir(2), { recursive: true });
    await writeFile(join(siteDir(2), 'tiles.json'), JSON.stringify({ format: 'sv-mesh-tiled', version: 1 }));
    await mkdir(join(userData, 'mesh-tiled', KEY, 'x'), { recursive: true });
    await mkdir(join(userData, 'mesh-tiled', 'other'), { recursive: true });
    const store = new TiledStore(userData);
    await store.cleanup();
    expect(existsSync(join(siteDir(1), 'tiles.json'))).toBe(true);
    expect(existsSync(join(siteDir(2), 'tiles.json'))).toBe(true);
    expect(await store.readManifest({ key: KEY, siteId: 1 })).toEqual({ state: 'corrupt' });
    expect(await store.readManifest({ key: KEY, siteId: 9 })).toEqual({ state: 'none' });
    const { fs } = recordingFs({ readdir: () => errno('EACCES'), rm: () => errno('EACCES') });
    await expect(new TiledStore(userData, { fs }).cleanup()).resolves.toBeUndefined();
    const { fs: fs2 } = recordingFs({ readFile: () => errno('EACCES') });
    expect(await new TiledStore(userData, { fs: fs2 }).readManifest({ key: KEY, siteId: 1 })).toEqual({ state: 'corrupt' });
  });
  it('新しい版の目録は newerFormat、ファイルの消去の失敗は投げない、filesOf は段と印の名前', async () => {
    const store = new TiledStore(userData);
    await mkdir(siteDir(), { recursive: true });
    await writeFile(join(siteDir(), 'tiles.json'), JSON.stringify({ format: 'sv-mesh-tiled', version: 2 }));
    expect(await store.readManifest(SITE)).toEqual({ state: 'newerFormat' });
    const { fs } = recordingFs({ rm: () => errno('EBUSY') });
    await expect(new TiledStore(userData, { fs }).removeTileFiles(SITE, ['A1-g1-l0.glb'])).resolves.toBeUndefined();
    expect(TiledStore.filesOf({})).toEqual([]);
    expect(TiledStore.filesOf(doneFiles('A1'))).toEqual(['A1-g1-l0.glb', 'A1-g1-l1.glb', 'A1-g1-l2.glb', 'A1-g1-marks.bin']);
    expect(await new TiledStore(userData, { fs: recordingFs({ stat: () => errno('EACCES') }).fs }).exists(SITE)).toBe(false);
    await expect(store.readManifest({ key: KEY, siteId: -1 })).rejects.toMatchObject({ reason: 'invalidArgument' });
    await expect(store.exists({ key: KEY, siteId: -1 })).rejects.toMatchObject({ reason: 'invalidArgument' });
  });
  it('work の無い目録は片付けで変えず、例外でない失敗も workWrite', async () => {
    const store = new TiledStore(userData);
    const m = tiledManifest();
    const { work: _w, ...noWork } = m;
    await store.writeManifest(SITE, noWork as TiledManifest);
    await store.cleanup();
    expect((await readJson()).work).toBeUndefined();
    const fs: TiledStoreFs = { ...nodeTiledFs, rename: async () => Promise.reject(null) };
    await expect(new TiledStore(userData, { fs }).writeTileFile(SITE, 'A1-g1-l0.glb', new Uint8Array(1))).rejects.toMatchObject({ reason: 'workWrite' });
  });
});
