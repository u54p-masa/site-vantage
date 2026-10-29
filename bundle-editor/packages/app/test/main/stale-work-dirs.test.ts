// main/stale-work-dirs.ts(詳細設計 §2.10・§4.20。test-unit/app-main.yml の UT-533)。
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanStaleWorkDirs } from '../../src/main/stale-work-dirs.ts';

afterEach(() => vi.restoreAllMocks());

describe('UT-533 前回の残りの掃除は bundle-editor-app-<pid>-* のうち pid が生きていないもの(ESRCH)だけを消す', () => {
  it('UT-533 101 ESRCH・102 成功・103 EPERM', async () => {
    const root = await fsp.mkdtemp(join(tmpdir(), 'be-app-stale-'));
    try {
      const names = ['bundle-editor-app-101-a', 'bundle-editor-app-102-b', 'bundle-editor-app-103-c', 'bundle-editor-101-d', 'other'];
      for (const n of names) await fsp.mkdir(join(root, n));
      vi.spyOn(process, 'kill').mockImplementation((pid: number) => {
        if (pid === 101) throw Object.assign(new Error('no'), { code: 'ESRCH' });
        if (pid === 103) throw Object.assign(new Error('perm'), { code: 'EPERM' });
        return true;
      });
      await cleanStaleWorkDirs(root);
      const left = new Set(await fsp.readdir(root));
      expect(new Set(names.filter((n) => !left.has(n)))).toEqual(new Set(['bundle-editor-app-101-a']));
    } finally {
      await fsp.rm(root, { recursive: true, force: true });
    }
  });
});
