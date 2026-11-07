// scripts/package/uv-bundle.ts(詳細設計 §66.5)。tools/uv/<platform>/ に試験の uv(PE・ELF の見出しを合成したもの)を置いて写し、確かめる。
import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UV_MARK_FILE, type UvPlatform, uvToolsDir } from '../../../scripts/fetch-uv.ts';
import { PackageError } from '../../../scripts/package/fetch.ts';
import { workPaths } from '../../../scripts/package/stage.ts';
import { stageUv, verifyUvBundle } from '../../../scripts/package/uv-bundle.ts';
import { useTmp } from '../../main/helpers.ts';
import { pe } from './fixtures.ts';

/** x86-64(machine 0x3e)か他の ELF64 の見出し。 */
function elf(machine = 0x3e): Buffer {
  const b = Buffer.alloc(128);
  b.write('\x7fELF', 0, 'latin1');
  b[4] = 2;
  b[5] = 1;
  b.writeUInt16LE(machine, 0x12);
  return b;
}

const binaryOf = (p: UvPlatform) => (p === 'win32' ? 'uv.exe' : 'uv');

function setup(tmp: () => string, platform: UvPlatform) {
  const appRoot = tmp();
  const work = tmp();
  const dir = uvToolsDir(appRoot, platform);
  mkdirSync(dir, { recursive: true });
  const src = join(dir, binaryOf(platform));
  writeFileSync(src, platform === 'win32' ? pe(0x8664) : elf());
  if (platform === 'linux') chmodSync(src, 0o755);
  writeFileSync(join(dir, UV_MARK_FILE), '0.13.7 x\n');
  stageUv(appRoot, work, platform);
  const out = join(workPaths(work).resources, 'uv');
  return { appRoot, out, exe: join(out, binaryOf(platform)), verify: () => verifyUvBundle({ dir: out, platform, appRoot }) };
}

describe('UT-7114 stageUv は uv と 2 つのライセンスを resources/uv/ へ写し、verifyUvBundle は余分・形の違い・SHA-256 の違いを項目 uv の外れにする', () => {
  const tmp = useTmp();
  it('a〜f(win32・linux)', async () => {
    for (const platform of ['win32', 'linux'] as const) {
      const fresh = () => setup(tmp, platform);
      const s = fresh();
      expect(readdirSync(s.out).sort(), platform).toEqual(['LICENSE-APACHE', 'LICENSE-MIT', binaryOf(platform)].sort());
      expect(await s.verify(), `${platform} a`).toEqual([]);
      const outOf = async (mutate: (x: ReturnType<typeof fresh>) => void, name: string) => {
        const x = fresh();
        mutate(x);
        const p = await x.verify();
        expect(p.length, `${platform} ${name}`).toBeGreaterThan(0);
        expect(p.every((q) => q.item === 'uv'), `${platform} ${name}`).toBe(true);
      };
      await outOf((x) => writeFileSync(join(x.out, 'uvx'), 'x'), 'b');
      await outOf((x) => writeFileSync(x.exe, platform === 'win32' ? pe(0x8664, new Uint8Array(64).fill(1)) : Buffer.concat([elf(), Buffer.from('x')])), 'c');
      await outOf((x) => writeFileSync(x.exe, platform === 'win32' ? pe(0xaa64) : elf(0xb7)), 'd');
      if (platform === 'linux') await outOf((x) => chmodSync(x.exe, 0o644), 'e');
      await outOf((x) => rmSync(join(x.out, 'LICENSE-MIT')), 'f');
    }
  });

  it('tools/uv/<platform>/ に uv が無ければ stageUv が止まり、resources/uv が無ければ外れ 1 件', async () => {
    const appRoot = tmp();
    expect(() => stageUv(appRoot, tmp(), 'linux')).toThrow(PackageError);
    expect(await verifyUvBundle({ dir: join(tmp(), 'none'), platform: 'linux', appRoot })).toHaveLength(1);
  });
});
