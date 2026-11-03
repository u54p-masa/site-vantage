// json-file.ts(詳細設計 §1.2)。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { writeJsonAtomic } from '../../src/main/json-file.ts';
import { useTmp } from './helpers.ts';

vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  return { ...real, renameSync: vi.fn(real.renameSync) };
});

const tmp = useTmp();

describe('writeJsonAtomic', () => {
  it('UT-137 一時ファイルと rename で書き、rename の失敗で元を壊さない', () => {
    const d = tmp();
    const path = join(d, 'a.json');
    writeJsonAtomic(path, { x: 1 });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ x: 1 });
    expect(readdirSync(d)).toEqual(['a.json']);
    vi.mocked(fs.renameSync).mockImplementationOnce(() => {
      throw new Error('rename failed');
    });
    expect(() => writeJsonAtomic(path, { x: 2 })).toThrow('rename failed');
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ x: 1 });
    expect(readdirSync(d)).toEqual(['a.json']);
  });
  it('書けなければ投げる', () => {
    const d = tmp();
    writeFileSync(join(d, 'keep'), '');
    expect(() => writeJsonAtomic(join(d, 'none', 'a.json'), {})).toThrow();
    expect(readdirSync(d)).toEqual(['keep']);
  });
});
