// local-files.ts(詳細設計 §14.3.1・§14.3.2、機能設計 §13.5.3)。
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalFiles, realFs } from '../../../src/main/model3d/local-files.ts';
import { LocalPaths, instanceKey } from '../../../src/main/model3d/local-paths.ts';
import type { Version } from '../../../src/main/model3d/storage-provider.ts';
import { LIBRARY, PLACEMENTS, SCOPE, errno, itemInput, makeStorage, placementInput, prepareBytes, useTmp, uuid, watchedFs, type FsEvent } from './local-helpers.ts';

const tmp = useTmp();
const sha = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');
const UUID_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('local-files', () => {
  it('UT-1240 記録・目録・変換結果は .tmp/ の UUID の名前に書いて fsync してから rename する', async () => {
    const root = join(tmp(), 'model3d');
    const w = watchedFs();
    const s = await makeStorage(root, { fs: w.fs });
    const tmpDir = join(root, '.tmp');
    const check = (target: string, from: number): void => {
      const events = w.events.slice(from);
      const rename = events.find((e) => e.op === 'rename' && e.to === target);
      expect(rename, target).toBeDefined();
      const tmpPath = rename!.path;
      expect(dirname(tmpPath)).toBe(tmpDir);
      expect(basename(tmpPath)).toMatch(UUID_NAME);
      const of = events.filter((e) => e.path === tmpPath);
      const order = of.map((e) => e.op);
      expect(order.indexOf('sync')).toBeGreaterThan(order.lastIndexOf('write'));
      expect(order.indexOf('close')).toBeGreaterThan(order.indexOf('sync'));
      expect(order.indexOf('rename')).toBeGreaterThan(order.indexOf('close'));
      // 目的のパスの隣に一時ファイルを作らない。
      expect(events.filter((e) => e.op === 'open' && dirname(e.path) === dirname(target))).toEqual([]);
    };
    const key = instanceKey(SCOPE.instanceUrl);
    let from = w.events.length;
    const op = uuid();
    await prepareBytes(s, op, PLACEMENTS, 'model', 'a.step', 'step');
    const r = await s.putPlacement(SCOPE, null, placementInput({ attributes: [{ name: 'f', value: 'a.step' }] }), null, op);
    check(join(root, 'placements', key, 'records', '7', `${r.id}.json`), from);
    from = w.events.length;
    await s.putItem(null, itemInput(), null, 'C', null);
    check(join(root, 'library', 'catalog.json'), from);
    from = w.events.length;
    const conv = await s.writeConverted({ area: 'placementModel', scope: SCOPE, id: r.id, name: 'a.json' }, 2, { kind: 'absent' });
    await conv.write(0, new TextEncoder().encode('{}'));
    await conv.finish();
    check(join(root, 'placements', key, 'models', '7', r.id, 'a.json'), from);
    expect(readdirSync(tmpDir)).toEqual([]);
  });

  it('UT-1241 置き換えの途中で失敗・終了しても、前の内容か新しい内容のどちらかが残る', async () => {
    for (const failOp of ['write', 'sync', 'rename'] as const) {
      const root = join(tmp(), 'model3d');
      let armed = false;
      const w = watchedFs({
        before: (e: FsEvent) => {
          if (armed && e.op === failOp && e.path.includes('/.tmp/')) throw errno('EIO');
        },
      });
      const s = await makeStorage(root, { fs: w.fs });
      const r = await s.putPlacement(SCOPE, null, placementInput({ title: 'before' }), null, null);
      armed = true;
      await expect(s.putPlacement(SCOPE, r.id, placementInput({ title: 'after' }), r.version, null)).rejects.toThrow();
      armed = false;
      const got = await s.getPlacement(SCOPE, r.id);
      expect(got.content.title, failOp).toBe('before');
      const dir = join(root, 'placements', instanceKey(SCOPE.instanceUrl), 'records', '7');
      expect(readdirSync(dir)).toEqual([`${r.id}.json`]);
      expect(readdirSync(join(root, '.tmp'))).toEqual([]);
    }
  });

  it('UT-1243 置き場の消去は .tmp/trash へ rename してから消し、失敗で「ファイルが残った」を返す', async () => {
    const make = async (fail: 'none' | 'rename' | 'rm') => {
      const root = join(tmp(), 'model3d');
      const w = watchedFs({
        before: (e) => {
          if (fail === 'rename' && e.op === 'rename') throw errno('EPERM');
          if (fail === 'rm' && e.op === 'rm' && e.path.includes('trash-')) throw errno('EBUSY');
        },
      });
      const paths = await LocalPaths.create(root, w.fs);
      mkdirSync(join(root, '.tmp'), { recursive: true });
      const files = new LocalFiles(paths, w.fs);
      const id = uuid();
      const dir = paths.modelDir(SCOPE, id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'a.glb'), 'x');
      return { root, w, files, dir };
    };
    {
      const { root, w, files, dir } = await make('none');
      expect(await files.removeTree(dir)).toBe(false);
      const rename = w.events.find((e) => e.op === 'rename')!;
      expect(rename.path).toBe(dir);
      expect(dirname(rename.to!)).toBe(join(root, '.tmp'));
      expect(basename(rename.to!)).toMatch(/^trash-[0-9a-f-]{36}$/);
      expect(readdirSync(join(root, '.tmp'))).toEqual([]);
      expect(() => statSync(dir)).toThrow();
    }
    {
      const { w, files, dir } = await make('rename');
      expect(await files.removeTree(dir)).toBe(false);
      expect(w.events.find((e) => e.op === 'rm')!.path).toBe(dir);
      expect(() => statSync(dir)).toThrow();
    }
    {
      const { files, dir } = await make('rm');
      expect(await files.removeTree(dir)).toBe(true);
    }
  });

  it('UT-1244 同じパスへの操作は 1 本ずつ並び、違うパスは並ばず、終わった鍵を表から消す', async () => {
    const root = join(tmp(), 'model3d');
    const paths = await LocalPaths.create(root, realFs);
    const files = new LocalFiles(paths, realFs);
    const log: string[] = [];
    const gate1 = deferred();
    const gateOther = deferred();
    const first = files.serial('records/1/a.json', async () => {
      log.push('1:check');
      await gate1.promise;
      log.push('1:rename');
      throw new Error('boom');
    });
    const second = files.serial('records/1/a.json', async () => {
      log.push('2:check');
      log.push('2:rename');
      return 2;
    });
    const other = files.serial('records/1/b.json', async () => {
      log.push('other:check');
      await gateOther.promise;
      return 3;
    });
    await new Promise((r) => setImmediate(r));
    expect(log).toEqual(['1:check', 'other:check']);
    expect(files.queueSize).toBe(2);
    gate1.resolve();
    await expect(first).rejects.toThrow('boom');
    expect(await second).toBe(2);
    expect(log.indexOf('2:check')).toBeGreaterThan(log.indexOf('1:rename'));
    gateOther.resolve();
    expect(await other).toBe(3);
    await new Promise((r) => setImmediate(r));
    expect(files.queueSize).toBe(0);
  });

  it('UT-1245 版の求め方は対象ごとに決めた式どおり', async () => {
    const root = join(tmp(), 'model3d');
    const s = await makeStorage(root);
    // a. 記録のバイト列
    const r = await s.putPlacement(SCOPE, null, placementInput(), null, null);
    const recordBytes = readFileSync(join(root, 'placements', instanceKey(SCOPE.instanceUrl), 'records', '7', `${r.id}.json`));
    expect(r.version).toBe(sha(recordBytes));
    expect(r.version).toMatch(/^[0-9a-f]{64}$/);
    // b. 目録のバイト列
    const p = await s.putItem(null, itemInput({ title: 'P' }), null, 'C', null);
    const q = await s.putItem(null, itemInput({ title: 'Q' }), null, null, null);
    expect(q.catalogVersion).toBe(sha(readFileSync(join(root, 'library', 'catalog.json'))));
    expect(q.catalogVersion).toMatch(/^[0-9a-f]{64}$/);
    // c. アイテム P の原文のオブジェクトの JSON.stringify の UTF-8 の SHA-256
    const catalog = JSON.parse(readFileSync(join(root, 'library', 'catalog.json'), 'utf8')) as { items: { itemId: string }[] };
    const rawP = catalog.items.find((i) => i.itemId === p.id)!;
    expect(p.version).toBe(sha(Buffer.from(JSON.stringify(rawP), 'utf8')));
    // d. 別のアイテム Q を変えても P の版は変わらない
    await s.putItem(q.id, itemInput({ title: 'Q2' }), q.version, null, null);
    const listing = await s.listLibrary();
    expect(listing.items.find((i) => i.id === p.id)!.version).toBe(p.version);
    // e. ファイルの utimes だけを替えると版が変わる
    const op = uuid();
    await prepareBytes(s, op, LIBRARY, 'model', 'm.glb', 'abcd');
    const item = await s.putItem(null, itemInput({ title: 'F' }), null, null, op);
    const ref = { area: 'library' as const, itemId: item.id, name: 'm.glb' };
    const v1 = await s.statFile(ref);
    const path = join(root, 'library', 'cadlib', item.id, 'm.glb');
    const st = statSync(path);
    utimesSync(path, st.atime, new Date(st.mtimeMs + 5000));
    const v2 = await s.statFile(ref);
    expect(v2.version).not.toBe(v1.version);
    expect(v2.version).toBe(`${4}:${statSync(path, { bigint: true }).mtimeNs}` as Version);
    // f. 同じ大きさで中身を替えて mtime を戻すと版は変わらない
    const before = statSync(path);
    writeFileSync(path, 'wxyz');
    utimesSync(path, before.atime, before.mtime);
    const v3 = await s.statFile(ref);
    expect(v3.version).toBe(v2.version);
  });
});
