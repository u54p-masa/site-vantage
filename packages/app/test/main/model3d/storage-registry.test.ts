// storage-registry.ts(詳細設計 §14.1.1、機能設計 §13.4)。
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { realFs, type LocalFs } from '../../../src/main/model3d/local-files.ts';
import { LocalStorageProvider } from '../../../src/main/model3d/local-storage.ts';
import { UnavailableStorage, createStorage } from '../../../src/main/model3d/storage-registry.ts';
import { StorageError, type StorageProvider } from '../../../src/main/model3d/storage-provider.ts';
import { SCOPE, itemInput, placementInput, useTmp, uuid } from './local-helpers.ts';

const tmp = useTmp();

/** status・isRecordId・watch・onStatusChanged・dispose を除く全操作。 */
function allOperations(s: StorageProvider): Record<string, () => Promise<unknown>> {
  const id = uuid() as never;
  const ref = { area: 'library' as const, itemId: id, name: 'a.glb' };
  return {
    startAuth: () => s.startAuth(),
    listPlacements: () => s.listPlacements(SCOPE),
    getPlacement: () => s.getPlacement(SCOPE, id),
    putPlacement: () => s.putPlacement(SCOPE, null, placementInput(), null, null),
    removePlacement: () => s.removePlacement(SCOPE, id, 'v' as never),
    listLibrary: () => s.listLibrary(),
    putItem: () => s.putItem(null, itemInput(), null, 'C', null),
    removeItem: () => s.removeItem(id, 'v' as never),
    addCategory: () => s.addCategory('C'),
    renameCategory: () => s.renameCategory('C', 'D'),
    removeCategory: () => s.removeCategory('C'),
    statFile: () => s.statFile(ref),
    readFile: () => s.readFile(ref, 0, 1, 'v' as never),
    prepare: () => s.prepare(uuid(), { kind: 'library' }, 'model', 'a.glb', 1),
    prepareCopy: () => s.prepareCopy(uuid(), ref, 'model', 'a.glb', () => undefined, new AbortController().signal),
    writeConverted: () => s.writeConverted({ ...ref, name: 'a.json' }, 1, { kind: 'absent' }),
    queryOperation: () => s.queryOperation(uuid()),
    abortOperation: () => s.abortOperation(uuid()),
    recover: () => s.recover(),
  };
}

describe('storage-registry', () => {
  it('UT-1273 知らない種類と作れない保存先は UnavailableStorage で、どの操作も storageUnavailable', async () => {
    // a. local・e. 項目なし
    for (const setting of [{ type: 'local' }, { type: 'local', options: {} }, undefined]) {
      const root = join(tmp(), 'model3d');
      const s = await createStorage(setting, { root });
      expect(s).toBeInstanceOf(LocalStorageProvider);
      expect((await s.status()).state).toBe('ready');
      expect(existsSync(root)).toBe(true);
      await s.dispose();
    }
    // b. s3 c. local で options の形が違う d. local で作る関数が例外
    const failing: LocalFs = {
      ...realFs,
      mkdir: async () => Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' })),
    };
    const cases: { setting: unknown; local?: { fs: Partial<LocalFs> } }[] = [
      { setting: { type: 's3', options: { bucket: 'b' } } },
      { setting: { type: 'local', options: { path: '/x' } } },
      { setting: { type: 'local', options: 'x' } },
      { setting: { type: 'local', extra: 1 } },
      { setting: 'local' },
      { setting: { type: 'local' }, local: { fs: failing } },
      { setting: undefined, local: { fs: failing } },
    ];
    for (const c of cases) {
      const root = join(tmp(), 'model3d');
      const s = await createStorage(c.setting, { root, ...(c.local ? { local: c.local } : {}) });
      expect(s, JSON.stringify(c.setting)).toBeInstanceOf(UnavailableStorage);
      const status = await s.status();
      expect(status).toMatchObject({ state: 'unavailable', placementsWritable: false, libraryWritable: false, freeBytes: null });
      for (const [name, call] of Object.entries(allOperations(s))) {
        await expect(call(), name).rejects.toMatchObject({ kind: 'storageUnavailable' });
        await expect(call()).rejects.toBeInstanceOf(StorageError);
      }
      expect(s.isRecordId(uuid())).toBe(false);
      s.watch('library', () => undefined)();
      s.onStatusChanged(() => undefined)();
      await s.dispose();
      expect(existsSync(root), JSON.stringify(c.setting)).toBe(false);
    }
    expect((await (await createStorage({ type: 's3' }, { root: join(tmp(), 'm') })).status()).type).toBe('s3');
    expect((await (await createStorage({ type: 'Bad Type!' }, { root: join(tmp(), 'm') })).status()).type).toBe('unknown');
  });
});
