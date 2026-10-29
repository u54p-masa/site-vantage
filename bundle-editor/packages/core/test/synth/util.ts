// 合成データの共通の道具(詳細設計 §5.7)。生成はディスクに残さず、ファイルが要る試験は試験ごとの一時フォルダに書いて後で消す。
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 種を固定した乱数(mulberry32)。[0, 1) を返す。 */
export function createRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 種を固定した乱数のバイト列。 */
export function randomBytes(length: number, seed: number): Buffer {
  const rnd = createRandom(seed);
  const buf = Buffer.alloc(length);
  for (let i = 0; i < length; i++) buf[i] = Math.floor(rnd() * 256);
  return buf;
}

/** 文字列から種を作る(FNV-1a 32 ビット)。 */
export function seedOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** 試験ごとの一時フォルダ。dispose で消す。 */
export interface TempDir {
  readonly path: string;
  /** フォルダの中に書いてそのパスを返す。 */
  write(name: string, bytes: Uint8Array | string): Promise<string>;
  dispose(): Promise<void>;
}

export async function makeTempDir(prefix = 'be-test-'): Promise<TempDir> {
  const path = await mkdtemp(join(tmpdir(), prefix));
  return {
    path,
    async write(name, bytes) {
      const p = join(path, name);
      await writeFile(p, bytes);
      return p;
    },
    async dispose() {
      await rm(path, { recursive: true, force: true });
    },
  };
}
