// python-env/pyenv-paths.ts(詳細設計 §66.2)。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bundledUvPath, pythonEnvDirs, uvCommand, venvPython } from '../../../src/main/python-env/pyenv-paths.ts';
import { useTmp } from '../helpers.ts';

const R = '/res';
const A = '/app';
const combos = [
  { name: 'a', packaged: true, platform: 'win32', path: join(R, 'uv', 'uv.exe') },
  { name: 'b', packaged: true, platform: 'linux', path: join(R, 'uv', 'uv') },
  { name: 'c', packaged: false, platform: 'win32', path: join(A, 'tools', 'uv', 'win32', 'uv.exe') },
  { name: 'd', packaged: false, platform: 'linux', path: join(A, 'tools', 'uv', 'linux', 'uv') },
] as const;

describe('UT-7100 bundledUvPath は組み立て済みで resourcesPath の uv/、開発で appRoot の tools/uv/<platform>/ を指し、Windows だけ uv.exe', () => {
  it('a〜d', () => {
    for (const c of combos) expect(bundledUvPath({ packaged: c.packaged, resourcesPath: R, appRoot: A, platform: c.platform }), c.name).toBe(c.path);
  });
});

describe('UT-7101 uvCommand は組み立て済みなら uv が無くても同梱のパスを返し、開発では在れば同梱のパス・無ければ PATH の uv', () => {
  it('a〜d の各組で exists の真偽', () => {
    for (const c of combos) {
      const input = { packaged: c.packaged, resourcesPath: R, appRoot: A, platform: c.platform };
      const seen: string[] = [];
      expect(uvCommand({ ...input, exists: (p) => (seen.push(p), true) }), `${c.name} 在る`).toBe(c.path);
      expect(uvCommand({ ...input, exists: () => false }), `${c.name} 無い`).toBe(c.packaged ? c.path : 'uv');
      // 組み立て済みは在るかを見ない(PATH に落ちない)。
      expect(seen, c.name).toEqual(c.packaged ? [] : [c.path]);
    }
  });
});

describe('UT-7102 pythonEnvDirs は導入先の下の python と uv-cache、venvPython は Windows で Scripts/python.exe・他で bin/python', () => {
  it('a〜c', () => {
    expect(pythonEnvDirs('/t')).toEqual({ python: join('/t', 'python'), uvCache: join('/t', 'uv-cache') });
    expect(venvPython('/v', 'win32')).toBe(join('/v', 'Scripts', 'python.exe'));
    expect(venvPython('/v', 'linux')).toBe(join('/v', 'bin', 'python'));
  });
});

describe('UT-W3020 pyenv-paths の分岐(exists を省くと existsSync)', () => {
  const tmp = useTmp();
  it('開発で一時フォルダに置いた uv と置かない uv', () => {
    const appRoot = tmp();
    const input = { packaged: false, resourcesPath: R, appRoot, platform: 'linux' } as const;
    expect(uvCommand(input)).toBe('uv');
    mkdirSync(join(appRoot, 'tools', 'uv', 'linux'), { recursive: true });
    writeFileSync(join(appRoot, 'tools', 'uv', 'linux', 'uv'), '');
    expect(uvCommand(input)).toBe(join(appRoot, 'tools', 'uv', 'linux', 'uv'));
    expect(uvCommand({ ...input, packaged: true })).toBe(join(R, 'uv', 'uv'));
  });
});
