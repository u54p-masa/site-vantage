// build-info.ts(詳細設計 §1.6)。
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBuildInfo } from '../../src/shared/build-info.ts';

describe('parseBuildInfo', () => {
  const v = { name: 'n', version: '1', commit: 'c', dirty: false, builtAt: 't', electron: 'e', node: 'electron', target: 'x' };
  it('UT-197 build-info の形の読みは bundle-editor と同じ', () => {
    expect(parseBuildInfo(v)).toEqual(v);
    expect(parseBuildInfo({ ...v, extra: 1 })).toEqual(v);
    for (const key of ['name', 'version', 'commit', 'builtAt', 'electron', 'node', 'target']) {
      expect(parseBuildInfo({ ...v, [key]: 1 }), key).toBeNull();
      const { [key as keyof typeof v]: _removed, ...rest } = v;
      expect(parseBuildInfo(rest), key).toBeNull();
    }
    for (const b of [null, [], 'x', 1, { ...v, dirty: 'no' }]) expect(parseBuildInfo(b)).toBeNull();
    expect(existsSync(join(process.cwd(), 'src/main/build-info-reader.ts'))).toBe(false);
  });
});
