// main/build-info-reader.ts(詳細設計 §3.19・§2.14。test-unit/app-package.yml の UT-697)。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readBuildInfo } from '../../src/main/build-info-reader.ts';
import { V } from '../scripts/package/fixtures.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'be-ut697-'));
  dirs.push(d);
  return d;
};

describe('UT-697 build-info-reader はパッケージでなければ読まずに null、パッケージなら resourcesPath の build-info.json を読み、無い・壊れた・形の合わない記録は null', () => {
  it('UT-697 a〜f', () => {
    const r = tmp();
    writeFileSync(join(r, 'build-info.json'), JSON.stringify(V));
    // a. パッケージでなければ読み取りを呼ばない。
    const readFile = vi.fn((_p: string) => JSON.stringify(V));
    expect(readBuildInfo({ isPackaged: false, resourcesPath: r, readFile })).toBeNull();
    expect(readFile).not.toHaveBeenCalled();
    // b. パッケージなら読む(既定の読み取り)。
    expect(readBuildInfo({ isPackaged: true, resourcesPath: r })).toEqual(V);
    // c. 記録が無い。
    expect(readBuildInfo({ isPackaged: true, resourcesPath: tmp() })).toBeNull();
    // d. 中身が "{"。
    const d = tmp();
    writeFileSync(join(d, 'build-info.json'), '{');
    expect(readBuildInfo({ isPackaged: true, resourcesPath: d })).toBeNull();
    // e. commit を欠いた JSON。
    const e = tmp();
    const { commit: _c, ...noCommit } = V;
    writeFileSync(join(e, 'build-info.json'), JSON.stringify(noCommit));
    expect(readBuildInfo({ isPackaged: true, resourcesPath: e })).toBeNull();
    // f. 読み取りが EACCES を投げる。
    const eacces = (): string => {
      throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    };
    expect(readBuildInfo({ isPackaged: true, resourcesPath: r, readFile: eacces })).toBeNull();
  });
});
