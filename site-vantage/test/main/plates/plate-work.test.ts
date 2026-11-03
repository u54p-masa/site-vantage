// plate-work.ts(詳細設計 §16.1.1・§16.5.4、機能設計 §15.8.3)。作業の置き場は一時のフォルダの実際のファイル。
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PlateWork, isCropId, type WorkFileSystem } from '../../../src/main/plates/plate-work.ts';
import { workRoot } from '../../../src/main/plates/plate-paths.ts';
import { useTmp } from './plate-fixture.ts';

const tmp = useTmp();
const RUN_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const RUN_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const JPEG = new Uint8Array([0xff, 0xd8, 9, 0xff, 0xd9]);

describe('UT-1908 作業の置き場は実行の ID ごとに置き、保存・取り消し・捨てるで消し、起動で残りを消す', () => {
  it('2 つの実行で置き、片方を消す', async () => {
    const d = tmp();
    const work = new PlateWork(d);
    expect(await work.write(RUN_A, 'c1', 'crop', JPEG)).toEqual({ ok: true, value: undefined });
    expect(await work.write(RUN_A, 'c1', 'context', JPEG)).toMatchObject({ ok: true });
    expect(await work.write(RUN_B, 'c1', 'crop', JPEG)).toMatchObject({ ok: true });
    expect(readdirSync(join(workRoot(d), RUN_A)).sort()).toEqual(['c1-context.jpg', 'c1-crop.jpg']);
    expect(await work.read(RUN_A, 'c1', 'crop')).toEqual({ ok: true, value: JPEG });
    expect(await work.stats()).toEqual({ files: 3, bytes: 15 });
    expect(await work.remove(RUN_A)).toMatchObject({ ok: true });
    expect(existsSync(join(workRoot(d), RUN_A))).toBe(false);
    expect(existsSync(join(workRoot(d), RUN_B, 'c1-crop.jpg'))).toBe(true);
    expect(await work.read(RUN_A, 'c1', 'crop')).toEqual({ ok: false, error: { kind: 'notFound' } });
  });

  it('実行の ID に ../x は invalidArgument', async () => {
    const d = tmp();
    const work = new PlateWork(d);
    expect(await work.write('../x', 'c1', 'crop', JPEG)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await work.read('../x', 'c1', 'crop')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await work.remove('../x')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await work.write(RUN_A, '../c', 'crop', JPEG)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(existsSync(join(d, 'plates'))).toBe(false);
  });

  it('起動の片付けで work の下が空になる', async () => {
    const d = tmp();
    const work = new PlateWork(d);
    await work.write(RUN_A, 'c1', 'crop', JPEG);
    mkdirSync(join(workRoot(d), 'leftover'), { recursive: true });
    writeFileSync(join(workRoot(d), 'stray.tmp'), 'x');
    await work.sweep();
    expect(readdirSync(workRoot(d))).toEqual([]);
    // 置き場が無くても片付けと数えは失敗しない。
    const empty = new PlateWork(tmp());
    await empty.sweep();
    expect(await empty.stats()).toEqual({ files: 0, bytes: 0 });
  });
});

describe('UT-W1048 plate-work.ts の分岐', () => {
  it('置き場の作成・書き込み・読み・消しの失敗は workFile', async () => {
    const fail = async (): Promise<never> => {
      throw new Error('EACCES /secret');
    };
    const fs: WorkFileSystem = { mkdir: fail, writeFile: fail, readFile: fail, rm: fail, readdir: async () => ['x'], size: fail };
    const work = new PlateWork('/u', fs);
    expect(await work.write(RUN_A, 'c1', 'crop', JPEG)).toEqual({ ok: false, error: { kind: 'storage', reason: 'workFile' } });
    expect(await work.read(RUN_A, 'c1', 'crop')).toEqual({ ok: false, error: { kind: 'storage', reason: 'workFile' } });
    expect(await work.remove(RUN_A)).toEqual({ ok: false, error: { kind: 'storage', reason: 'workFile' } });
    await work.sweep();
    expect(await work.stats()).toEqual({ files: 0, bytes: 0 });
    expect(isCropId('a'.repeat(65))).toBe(false);
    expect(isCropId(3)).toBe(false);
  });
});
