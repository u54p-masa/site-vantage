// plate-work.ts(詳細設計 §16.1.1・§16.5.4、機能設計 §15.8.3)。作業の置き場は一時のフォルダの実際のファイル。
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createJpegEncoder, ENCODER_WASM_SOURCE, readTileSize, tileFormat } from '../../../src/main/ai/image-decode.ts';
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

describe('UT-1845 切り出しと周りの見えを品質 85 の JPEG にして作業の置き場に置く', () => {
  /** 64 × 32 のなだらかな模様(image-decode.test.ts の UT-1845 と同じ)。 */
  const pattern = (): Uint8Array => {
    const rgb = new Uint8Array(64 * 32 * 3);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 64; x++) rgb.set([x * 4, y * 8, 128 + Math.round(60 * Math.sin(x / 10))], (y * 64 + x) * 3);
    }
    return rgb;
  };

  it('UT-1845 符号化した JPEG を crop・context で置くと <切り出しの ID>-<種別>.jpg になり、読むと同じバイト列が戻り、実行を消すとフォルダが無くなる', async () => {
    const encoder = await createJpegEncoder(new WebAssembly.Module(readFileSync(join(process.cwd(), ENCODER_WASM_SOURCE))));
    const jpeg = await encoder.encode(pattern(), 64, 32);
    expect(tileFormat(jpeg)).toBe('jpeg');
    expect(readTileSize(jpeg)).toEqual({ width: 64, height: 32 });
    const d = tmp();
    const work = new PlateWork(d);
    expect(await work.write(RUN_A, 'c1', 'crop', jpeg)).toEqual({ ok: true, value: undefined });
    expect(await work.write(RUN_A, 'c1', 'context', jpeg)).toEqual({ ok: true, value: undefined });
    expect(readdirSync(join(workRoot(d), RUN_A)).sort()).toEqual(['c1-context.jpg', 'c1-crop.jpg']);
    expect(await work.read(RUN_A, 'c1', 'crop')).toEqual({ ok: true, value: jpeg });
    expect(await work.read(RUN_A, 'c1', 'context')).toEqual({ ok: true, value: jpeg });
    expect(await work.remove(RUN_A)).toEqual({ ok: true, value: undefined });
    expect(existsSync(join(workRoot(d), RUN_A))).toBe(false);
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
