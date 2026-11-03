// local-paths.ts(詳細設計 §14.3.4、機能設計 §13.5.1・§13.5.4)。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { realFs, type LocalFs } from '../../../src/main/model3d/local-files.ts';
import { LocalPaths, assertFileName, assertOperationId, assertRecordId, assertSiteId, instanceKey, isLocalRecordId } from '../../../src/main/model3d/local-paths.ts';
import { InvalidArgumentError, StorageError, type RecordId } from '../../../src/main/model3d/storage-provider.ts';
import { LIBRARY, PLACEMENTS, SCOPE, itemInput, makeStorage, placeWithFiles, placementInput, prepareBytes, tree, useTmp, uuid } from './local-helpers.ts';

const tmp = useTmp();

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    if (e instanceof InvalidArgumentError) return 'invalidArgument';
    if (e instanceof StorageError) return e.kind;
    throw e;
  }
}
const syncKind = (fn: () => unknown): string => {
  try {
    fn();
    return 'ok';
  } catch (e) {
    if (e instanceof InvalidArgumentError) return 'invalidArgument';
    throw e;
  }
};

describe('local-paths', () => {
  it('UT-1246 インスタンスの鍵は正規化した URL の SHA-256 の先頭 32 桁で、同じ URL は同じ鍵', async () => {
    const root = join(tmp(), 'model3d');
    const s = await makeStorage(root);
    const a = await s.putPlacement({ instanceUrl: 'https://ivion.example', siteId: 1 }, null, placementInput(), null, null);
    const b = await s.putPlacement({ instanceUrl: 'https://IVION.example/', siteId: 1 }, null, placementInput(), null, null);
    const key = createHash('sha256').update('https://ivion.example').digest('hex').slice(0, 32);
    expect(instanceKey('https://IVION.example/')).toBe(key);
    expect(readdirSync(join(root, 'placements'))).toEqual([key]);
    expect(readdirSync(join(root, 'placements', key, 'records', '1')).sort()).toEqual([`${a.id}.json`, `${b.id}.json`].sort());
    expect(JSON.parse(readFileSync(join(root, 'placements', key, 'instance.json'), 'utf8'))).toEqual({ url: 'https://ivion.example' });
    await s.dispose();
    // インスタンスを消して足し直しても(同じ根の新しい保存先で)同じ鍵の記録が出る。
    const again = await makeStorage(root);
    const list = await again.listPlacements({ instanceUrl: 'https://ivion.example/', siteId: 1 });
    expect(list.records.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
  });

  it('UT-1247 ID・サイト ID・操作 ID の形の境界', async () => {
    const id = uuid();
    expect(isLocalRecordId(id)).toBe(true);
    for (const bad of [id.toUpperCase(), id.replaceAll('-', ''), `${id}0`, `../${id}`, '']) {
      expect(isLocalRecordId(bad)).toBe(false);
      expect(syncKind(() => assertRecordId(bad))).toBe('invalidArgument');
    }
    for (const ok of [0, 2 ** 53 - 1]) expect(assertSiteId(ok)).toBe(ok);
    for (const bad of [-1, 1.5, 2 ** 53, Number.NaN, '1']) expect(syncKind(() => assertSiteId(bad))).toBe('invalidArgument');
    expect(assertOperationId(id)).toBe(id);
    expect(syncKind(() => assertOperationId('not-a-uuid'))).toBe('invalidArgument');
    // 保存先の口を通しても invalidArgument で、ファイルに触れない。
    const root = join(tmp(), 'model3d');
    const s = await makeStorage(root);
    const before = tree(root);
    expect(await kindOf(s.getPlacement(SCOPE, id.toUpperCase() as RecordId))).toBe('invalidArgument');
    expect(await kindOf(s.getPlacement(SCOPE, `../${id}` as RecordId))).toBe('invalidArgument');
    for (const siteId of [-1, 1.5, 2 ** 53, Number.NaN]) expect(await kindOf(s.listPlacements({ ...SCOPE, siteId }))).toBe('invalidArgument');
    expect(await kindOf(s.listPlacements({ ...SCOPE, siteId: '1' as unknown as number }))).toBe('invalidArgument');
    expect(await kindOf(s.listPlacements({ ...SCOPE, siteId: 0 }))).toBe('ok');
    expect(await kindOf(s.listPlacements({ ...SCOPE, siteId: 2 ** 53 - 1 }))).toBe('ok');
    expect(await kindOf(s.queryOperation('not-a-uuid'))).toBe('invalidArgument');
    expect(await kindOf(s.queryOperation(uuid()))).toBe('ok');
    expect(tree(root)).toEqual(before);
  });

  it('UT-1248 ファイル名の禁止の規則', async () => {
    const rejected = ['a/b', 'a\\b', 'a\u0000b', 'a\u001fb', 'c:x', '.', '..', 'a.', 'a ', 'CON', 'con', 'CON.txt', 'Con.TXT', 'NUL', 'AUX', 'PRN', 'COM1', 'LPT9', ''];
    for (const name of rejected) expect(syncKind(() => assertFileName(name)), name).toBe('invalidArgument');
    for (const name of ['model.glb', '日本語.step', 'a.b.c', 'CONSOLE.txt']) expect(assertFileName(name)).toBe(name);
    const s = await makeStorage(join(tmp(), 'model3d'));
    for (const name of rejected) expect(await kindOf(s.prepare(uuid(), LIBRARY, 'model', name, 1)), name).toBe('invalidArgument');
  });

  it('UT-1249 ファイル名は NFC にそろえてから 200 バイトで比べ、そろえた名前で保存する', async () => {
    const exact = `${'あ'.repeat(66)}xy`; // 198 + 2 = 200 バイト
    expect(new TextEncoder().encode(exact).length).toBe(200);
    expect(assertFileName(exact)).toBe(exact);
    expect(syncKind(() => assertFileName(`${exact}z`))).toBe('invalidArgument');
    const nfc = 'が'.repeat(66); // NFC で 198 バイト、NFD で 396 バイト
    const nfd = nfc.normalize('NFD');
    expect(new TextEncoder().encode(nfd).length).toBeGreaterThan(200);
    expect(assertFileName(nfd)).toBe(nfc);
    // 同じ名前を NFD と NFC で 2 回準備して公開する。
    const root = join(tmp(), 'model3d');
    const s = await makeStorage(root);
    const op = uuid();
    const name = 'が.glb';
    await prepareBytes(s, op, PLACEMENTS, 'model', name.normalize('NFD'), 'first');
    await prepareBytes(s, op, PLACEMENTS, 'model', name, 'second!');
    const r = await s.putPlacement(SCOPE, null, placementInput({ attributes: [{ name: 'mmviewFileName', value: name }] }), null, op);
    const dir = join(root, 'placements', instanceKey(SCOPE.instanceUrl), 'models', '7', r.id);
    expect(readdirSync(dir)).toEqual([name.normalize('NFC')]);
    expect(readFileSync(join(dir, name), 'utf8')).toBe('second!');
  });

  it('UT-1250 組み立てたパスが根の外なら拒み、パスを返さない', async () => {
    const base = tmp();
    const root = join(base, 'model3d');
    mkdirSync(join(base, 'model3d-sibling'));
    const paths = await LocalPaths.create(root, realFs);
    for (const segs of [['..'], ['../../x'], ['/etc/passwd'], [base], ['../model3d-sibling'], ['a', '..', '..', 'model3d-sibling', 'f']]) {
      let error: unknown;
      try {
        paths.resolve(...segs);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(InvalidArgumentError);
      const text = `${String(error)} ${JSON.stringify(error)} ${(error as Error).message} ${(error as Error).stack ?? ''}`;
      expect(text).not.toContain(base);
      expect(text).not.toContain('model3d-sibling');
    }
    expect(readdirSync(join(base, 'model3d-sibling'))).toEqual([]);
    expect(paths.resolve('library', 'catalog.json')).toBe(join(paths.root, 'library', 'catalog.json'));
  });

  it('UT-1251 置き場の中のシンボリックリンクとジャンクションを辿らず readOnly', async () => {
    const base = tmp();
    const outside = join(base, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'secret.json'), '{}');
    const key = instanceKey(SCOPE.instanceUrl);

    // a. models/<サイト>/ を根の外へのリンクにする。
    {
      const root = join(base, 'a');
      const s = await makeStorage(root);
      const placed = await placeWithFiles(s);
      const modelsSite = join(root, 'placements', key, 'models', '7');
      renameSync(modelsSite, join(base, 'a-models-moved'));
      symlinkSync(outside, modelsSite, 'dir');
      const op = uuid();
      await prepareBytes(s, op, PLACEMENTS, 'model', 'x.glb', 'x');
      expect(await kindOf(s.putPlacement(SCOPE, null, placementInput(), null, op))).toBe('readOnly');
      expect(await kindOf(s.statFile({ area: 'placementModel', scope: SCOPE, id: placed.id, name: 'a.glb' }))).toBe('readOnly');
      expect(await kindOf(s.readFile({ area: 'placementModel', scope: SCOPE, id: placed.id, name: 'a.glb' }, 0, 1, '1:1' as never))).toBe('readOnly');
      expect(await kindOf(s.removePlacement(SCOPE, placed.id, placed.version as never))).toBe('readOnly');
      expect(readdirSync(outside)).toEqual(['secret.json']);
    }
    // b. records/<サイト>/ をリンクにする。
    {
      const root = join(base, 'b');
      const s = await makeStorage(root);
      await s.putPlacement(SCOPE, null, placementInput(), null, null);
      const recordsSite = join(root, 'placements', key, 'records', '7');
      renameSync(recordsSite, join(base, 'b-records-moved'));
      symlinkSync(outside, recordsSite, 'dir');
      expect(await kindOf(s.listPlacements(SCOPE))).toBe('readOnly');
      expect(await kindOf(s.putPlacement(SCOPE, null, placementInput(), null, null))).toBe('readOnly');
      expect(readdirSync(outside)).toEqual(['secret.json']);
    }
    // c. lstat の偽で cadlib/ をジャンクションに見せる。
    {
      const root = join(base, 'c');
      let junction = false;
      const fs: LocalFs = {
        ...realFs,
        lstat: (async (p: string, o?: unknown) => {
          const st = await fsp.lstat(p, o as never);
          if (junction && String(p).endsWith('library/cadlib')) return Object.assign(Object.create(Object.getPrototypeOf(st) as object) as object, st, { isSymbolicLink: () => true });
          return st;
        }) as LocalFs['lstat'],
      };
      const s = await makeStorage(root, { fs });
      const op0 = uuid();
      await prepareBytes(s, op0, LIBRARY, 'model', 'm.glb', 'm');
      const item = await s.putItem(null, itemInput(), null, 'C', op0);
      junction = true;
      const op = uuid();
      await prepareBytes(s, op, LIBRARY, 'model', 'n.glb', 'n');
      expect(await kindOf(s.putItem(null, itemInput({ fileName: 'n.glb' }), null, null, op))).toBe('readOnly');
      expect(await kindOf(s.readFile({ area: 'library', itemId: item.id, name: 'm.glb' }, 0, 1, '1:1' as never))).toBe('readOnly');
      expect(await kindOf(s.removeItem(item.id, item.version))).toBe('readOnly');
      expect(await kindOf(s.prepareCopy(uuid(), { area: 'library', itemId: item.id, name: 'm.glb' }, 'model', 'm.glb', () => undefined, new AbortController().signal))).toBe('readOnly');
    }
    // 失敗にパスが無い。
    expect(JSON.stringify(new StorageError('readOnly'))).not.toContain(base);
    expect(String(new StorageError('readOnly'))).not.toContain(base);
  });

  it('UT-1252 根そのものの実体は起動時の realpath で決め、以後は変えない', async () => {
    const base = tmp();
    const first = join(base, 'first');
    const second = join(base, 'second');
    mkdirSync(first);
    mkdirSync(second);
    const link = join(base, 'model3d');
    symlinkSync(first, link, 'dir');
    const s = await makeStorage(link);
    const r = await s.putPlacement(SCOPE, null, placementInput(), null, null);
    expect(existsSync(join(first, 'placements'))).toBe(true);
    // 起動の後にリンクの先を替える。
    await fsp.unlink(link);
    symlinkSync(second, link, 'dir');
    expect((await s.getPlacement(SCOPE, r.id)).id).toBe(r.id);
    await s.putPlacement(SCOPE, null, placementInput(), null, null);
    expect(existsSync(join(second, 'placements'))).toBe(false);
  });

  it('UT-W810 local-paths の検証の分岐', async () => {
    // 名前の規則の各条件だけに当たる名前
    const each: Record<string, string> = {
      slash: 'a/b',
      backslash: 'a\\b',
      control: 'a\u0007b',
      colon: 'a:b',
      dot: '.',
      dotdot: '..',
      trailingDot: 'ab.',
      trailingSpace: 'ab ',
      reserved: 'lpt1.glb',
      bytes: 'x'.repeat(201),
      empty: '',
    };
    for (const [why, name] of Object.entries(each)) expect(syncKind(() => assertFileName(name)), why).toBe('invalidArgument');
    expect(syncKind(() => assertFileName(42))).toBe('invalidArgument');
    // 相対が .. で始まる・絶対・中
    const base = tmp();
    const root = join(base, 'model3d');
    const paths = await LocalPaths.create(root, realFs);
    expect(syncKind(() => paths.resolve('..', 'x'))).toBe('invalidArgument');
    expect(syncKind(() => paths.resolve('/abs'))).toBe('invalidArgument');
    expect(syncKind(() => paths.resolve(''))).toBe('invalidArgument');
    expect(syncKind(() => paths.resolve('a', '..'))).toBe('invalidArgument');
    expect(paths.resolve('..x')).toBe(join(paths.root, '..x'));
    // lstat がファイル・フォルダ・リンク・ENOENT の段
    mkdirSync(join(root, 'dir'));
    writeFileSync(join(root, 'dir', 'file'), '');
    symlinkSync(join(root, 'dir'), join(root, 'link'), 'dir');
    await expect(paths.guard(join(root, 'dir', 'file'))).resolves.toBeUndefined();
    await expect(paths.guard(join(root, 'dir', 'missing', 'deeper'))).resolves.toBeUndefined();
    await expect(paths.guard(join(root, 'link', 'file'))).rejects.toMatchObject({ kind: 'readOnly' });
    await expect(paths.guard(join(base, 'elsewhere'))).rejects.toBeInstanceOf(InvalidArgumentError);
    // ファイルの段の下(ENOTDIR)もまだ無いものとして通す。
    await expect(paths.guard(join(root, 'dir', 'file', 'below'))).resolves.toBeUndefined();
    // 根の外を指す範囲の URL は形の誤り
    expect(syncKind(() => instanceKey('not a url'))).toBe('invalidArgument');
    expect(syncKind(() => instanceKey('ftp://x.example'))).toBe('invalidArgument');
    expect(paths.fromRelative('library/catalog.json')).toBe(join(paths.root, 'library', 'catalog.json'));
    expect(syncKind(() => paths.fromRelative('../x'))).toBe('invalidArgument');
  });
});
