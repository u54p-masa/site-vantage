// 地点の鍵から NvrArchive(詳細設計 §4.21)。最近に使った 8 本まで。読み込み中の Promise を共有し、失敗は控えない。
import type { NvrArchive } from '@bundle-editor/core';

export const NVR_CACHE_SIZE = 8;

export class NvrCache {
  readonly #load: (key: string) => Promise<NvrArchive>;
  readonly #size: number;
  /** 挿入の順 = 使った順(古い順)。 */
  readonly #entries = new Map<string, Promise<NvrArchive>>();

  constructor(load: (key: string) => Promise<NvrArchive>, size = NVR_CACHE_SIZE) {
    this.#load = load;
    this.#size = size;
  }

  get(key: string): Promise<NvrArchive> {
    const hit = this.#entries.get(key);
    if (hit !== undefined) {
      this.#entries.delete(key);
      this.#entries.set(key, hit);
      return hit;
    }
    const promise = this.#load(key);
    this.#entries.set(key, promise);
    promise.catch(() => {
      if (this.#entries.get(key) === promise) this.#entries.delete(key);
    });
    while (this.#entries.size > this.#size) {
      const oldest = this.#entries.keys().next().value as string;
      this.#entries.delete(oldest);
    }
    return promise;
  }

  /** 控えている鍵(古い順。試験用)。 */
  keys(): string[] {
    return [...this.#entries.keys()];
  }
}
