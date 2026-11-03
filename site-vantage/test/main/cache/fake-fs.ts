// DiskCache の試験の偽のファイルの口(実物の CacheFs の形だけを持つ。詳細設計 §8.8)。失敗と止めを口ごとに差し込める。
import { dirname } from 'node:path';
import type { CacheFileHandle, CacheFs } from '../../../src/main/cache/disk-cache.ts';

export type FsOp = keyof CacheFs | 'write' | 'close';

export const fsError = (code: string): Error => Object.assign(new Error(code), { code });

export function fakeFs() {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>(['/']);
  const calls: [FsOp, string][] = [];
  /** 口ごとの失敗(戻りが Error なら投げる)。 */
  const fail: Partial<Record<FsOp, (path: string) => Error | undefined>> = {};
  /** 口ごとの止め(戻りの Promise が解かれるまで待つ)。 */
  const hold: Partial<Record<FsOp, (path: string) => Promise<void> | undefined>> = {};
  const free = { bytes: 1e15 };
  const step = async (op: FsOp, path: string): Promise<void> => {
    calls.push([op, path]);
    const h = hold[op]?.(path);
    if (h !== undefined) await h;
    const e = fail[op]?.(path);
    if (e !== undefined) throw e;
  };
  const addDirs = (p: string): void => {
    for (let d = p; d !== '/' && d !== '.'; d = dirname(d)) dirs.add(d);
  };
  const fs: CacheFs = {
    readFile: async (p) => {
      await step('readFile', p);
      const f = files.get(p);
      if (f === undefined) throw fsError('ENOENT');
      return f.slice();
    },
    open: async (p) => {
      await step('open', p);
      const chunks: Uint8Array[] = [];
      const handle: CacheFileHandle = {
        write: async (data) => {
          await step('write', p);
          chunks.push(data.slice());
        },
        close: async () => {
          await step('close', p);
          files.set(p, Buffer.concat(chunks));
        },
      };
      files.set(p, new Uint8Array(0));
      return handle;
    },
    rename: async (a, b) => {
      await step('rename', b);
      const f = files.get(a);
      if (f === undefined) throw fsError('ENOENT');
      files.delete(a);
      files.set(b, f);
    },
    unlink: async (p) => {
      await step('unlink', p);
      if (!files.delete(p)) throw fsError('ENOENT');
    },
    readdir: async (p) => {
      await step('readdir', p);
      if (!dirs.has(p)) throw fsError('ENOENT');
      const out = new Set<string>();
      for (const k of [...files.keys(), ...dirs]) if (k !== p && dirname(k) === p) out.add(k.slice(p.length + 1));
      return [...out];
    },
    mkdir: async (p) => {
      await step('mkdir', p);
      addDirs(p);
    },
    rm: async (p) => {
      await step('rm', p);
      for (const k of [...files.keys()]) if (k === p || k.startsWith(`${p}/`)) files.delete(k);
      for (const d of [...dirs]) if (d === p || d.startsWith(`${p}/`)) dirs.delete(d);
    },
    statfs: async (p) => {
      await step('statfs', p);
      return { bavail: free.bytes, bsize: 1 };
    },
  };
  /** 外から置く(偽の初期状態)。 */
  const put = (p: string, bytes: Uint8Array | string): void => {
    addDirs(dirname(p));
    files.set(p, typeof bytes === 'string' ? Buffer.from(bytes) : bytes);
  };
  return { fs, files, dirs, calls, fail, hold, free, put };
}
export type FakeFs = ReturnType<typeof fakeFs>;

export function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

export const settleIo = async (n = 30): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};
