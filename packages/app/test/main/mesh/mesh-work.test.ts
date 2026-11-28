// 作業の置き場 mesh-work.ts(詳細設計 §17.2.5)。一時のフォルダを userData にし、使用中(EBUSY)は fs の口の差し込みで作る。
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MESH_WORK_DIR, MeshWork, type MeshWorkFs } from '../../../src/main/mesh/mesh-work.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('UT-2042 作業の置き場は userData/mesh-work/<UUID>/ で IVION の値をパスに入れず、起動のときに下を全部消す', () => {
  it('a 作るパスは userData/mesh-work/<UUID>/ でサイト名・ID を含まない。UUID でない ID は拒む', async () => {
    const userData = tmp();
    const work = new MeshWork(userData);
    const dir = await work.create(ID);
    expect(dir).toBe(join(userData, MESH_WORK_DIR, ID));
    expect(dir).not.toContain('..');
    expect(existsSync(dir)).toBe(true);
    expect(() => work.dirOf('../x')).toThrow(RangeError);
    expect(() => work.dirOf('site-12')).toThrow(RangeError);
  });

  it('b 消す(待つ口と、待たない口)', async () => {
    const userData = tmp();
    const work = new MeshWork(userData);
    const dir = await work.create(ID);
    writeFileSync(join(dir, 'points.f32'), new Uint8Array(12));
    await work.remove(ID);
    expect(existsSync(dir)).toBe(false);
    await work.create(ID);
    work.startRemove(ID);
    await vi.waitFor(() => expect(existsSync(dir)).toBe(false));
  });

  it('c 起動のときの片付けは前回の 3 フォルダとファイル 1 つを消す。mesh-work が無くても投げない', async () => {
    const userData = tmp();
    const root = join(userData, MESH_WORK_DIR);
    for (const n of ['a', 'b', 'c']) {
      mkdirSync(join(root, n), { recursive: true });
      writeFileSync(join(root, n, 'mesh.svf'), 'x');
    }
    writeFileSync(join(root, 'stray.tmp'), 'x');
    await new MeshWork(userData).cleanup();
    expect(readdirSync(root)).toEqual([]);
    await expect(new MeshWork(tmp()).cleanup()).resolves.toBeUndefined();
  });

  it('d 消す途中でファイルが使用中(EBUSY)なら例外を投げず、残りは次の片付けで消える', async () => {
    const userData = tmp();
    const root = join(userData, MESH_WORK_DIR);
    mkdirSync(join(root, ID), { recursive: true });
    mkdirSync(join(root, 'old'), { recursive: true });
    let busy = true;
    const ebusy = Object.assign(new Error('busy'), { code: 'EBUSY' });
    const fs: MeshWorkFs = {
      mkdir: (p, o) => import('node:fs/promises').then((m) => m.mkdir(p, o)),
      readdir: (p) => import('node:fs/promises').then((m) => m.readdir(p)),
      rm: async (p, o) => {
        if (busy && p.endsWith(ID)) throw ebusy;
        await rm(p, o);
      },
    };
    const work = new MeshWork(userData, fs);
    await expect(work.remove(ID)).resolves.toBeUndefined();
    await expect(work.cleanup()).resolves.toBeUndefined();
    expect(readdirSync(root)).toEqual([ID]);
    busy = false;
    await work.cleanup();
    expect(readdirSync(root)).toEqual([]);
  });
});
