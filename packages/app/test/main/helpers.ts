// main の試験の共通(一時フォルダ)。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { CacheService, type CacheServiceDeps } from '../../src/main/cache/cache-service.ts';

export function useTmp(): () => string {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  return () => {
    const d = mkdtempSync(join(tmpdir(), 'sv-main-'));
    dirs.push(d);
    return d;
  };
}

/** Backend へ渡す CacheService(<dir>/cache に置く。詳細設計 §8.1)。 */
export function testCache(dir: string, settings: CacheServiceDeps['settings'], over: Partial<CacheServiceDeps> = {}): CacheService {
  return new CacheService({ dir: join(dir, 'cache'), settings, send: () => undefined, ...over });
}
