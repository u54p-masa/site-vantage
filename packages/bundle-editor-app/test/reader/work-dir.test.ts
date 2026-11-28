// reader/work-dir.ts・ReaderService の cloudPrepare・shutdown(詳細設計 §2.10。test-unit/app-reader.yml の UT-467・UT-471)。
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORK_DIR_PREFIX } from '@bundle-editor/core';
import { WorkDir, workDirPrefix } from '../../src/reader/work-dir.ts';
import { APP_WORK_DIR_PREFIX } from '../../src/shared/protocol.ts';
import { errorOf, openViewer, type Opened } from './helpers.ts';

let opened: Opened | null = null;
afterEach(async () => {
  vi.restoreAllMocks();
  await opened?.dispose();
  opened = null;
});

const ownDirs = async (): Promise<string[]> => (await fsp.readdir(tmpdir())).filter((n) => n.startsWith(`${WORK_DIR_PREFIX}app-${process.pid}-`));
const TWO = { siteModel: null, datasets: [0, 1].map((i) => ({ folder: `c${i}`, panoramas: [{ name: '00000' }], cloud: { boundingBox: { min: [0, 0, 0], max: [1, 1, 1] } } })) };

describe('UT-467 一時作業領域を作れなければ cloudPrepare は WORK_DIR_UNAVAILABLE で、パノラマの op は続けて動く', () => {
  it('UT-467 mkdtemp が EACCES', async () => {
    opened = await openViewer(TWO);
    vi.spyOn(fsp, 'mkdtemp').mockRejectedValue(Object.assign(new Error('denied'), { code: 'EACCES' }));
    expect(await errorOf(opened.reader.request('cloudPrepare', { dataset: 0 }).response)).toEqual({ code: 'WORK_DIR_UNAVAILABLE', params: {} });
    expect((await opened.reader.request('panoLevel', { pano: '0/00000', level: 0, regions: [0] }).response).ok).toBe(true);
  });
});

describe('UT-471 作業領域は最初の cloudPrepare で作って使い回し、shutdown で消す', () => {
  it('UT-471 a〜c', async () => {
    const before = await ownDirs();
    opened = await openViewer(TWO);
    const mine = async () => (await ownDirs()).filter((n) => !before.includes(n));
    expect(await mine()).toEqual([]);
    for (const dataset of [0, 1]) expect((await opened.reader.request('cloudPrepare', { dataset }).response).ok).toBe(true);
    const dirs = await mine();
    expect(dirs).toHaveLength(1);
    expect((await fsp.readdir(join(tmpdir(), dirs[0]!))).sort()).toEqual(['cloud-0', 'cloud-1']);
    await opened.reader.service.shutdown();
    expect(await mine()).toEqual([]);
    // 名前の頭はメインの掃除(shared の値)と同じ。
    expect(workDirPrefix(1).replace(/1-$/, '')).toBe(APP_WORK_DIR_PREFIX);
  });
});

describe('UT-W126 作業領域を作っている途中で dispose しても、作れなかったら何も消さず、次の get で作り直す', () => {
  it('UT-W126 無いフォルダの下に作ろうとする', async () => {
    const root = join(tmpdir(), `be-app-nowhere-${process.pid}-${Date.now()}`);
    const rm = vi.spyOn(fsp, 'rm');
    const created: string[] = [];
    const dir = new WorkDir({ root, onCreated: (p) => created.push(p) });
    const first = dir.get();
    const disposed = dir.dispose();
    await expect(first).rejects.toMatchObject({ code: 'WORK_DIR_UNAVAILABLE' });
    await disposed;
    expect(rm).not.toHaveBeenCalled();
    await fsp.mkdir(root);
    try {
      const path = await dir.get();
      expect(created).toEqual([path]);
      await dir.dispose();
      expect(rm.mock.calls.map((c) => c[0])).toEqual([path]);
      expect(await fsp.readdir(root)).toEqual([]);
    } finally {
      await fsp.rm(root, { recursive: true, force: true });
    }
  });
});
