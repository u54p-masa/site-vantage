// renderer/ai/work-files.ts の作業の置き場(詳細設計 §15.7.3)。OPFS は createSyncAccessHandle を持つ偽(work-files.ts の口の形)。
import { describe, expect, it, vi } from 'vitest';
import { DEPTH_CELLS } from '../../../src/renderer/ai/depth-grid.ts';
import {
  WORK_BODY_BYTES,
  WORK_DIR,
  WORK_FILE_BYTES,
  WORK_HEADER_BYTES,
  WorkFileError,
  WorkFiles,
  clearWorkFiles,
  startRemoveRun,
  workFilePath,
  type SyncAccessHandle,
  type WorkDirectory,
  type WorkFileHandle,
  type WorkPano,
} from '../../../src/renderer/ai/work-files.ts';
import { createBitGrid } from '../../../src/shared/bit-grid.ts';

const MIB = 1024 * 1024;
/** 大きな型付き配列の比べ(toEqual は 1 要素ずつで遅い)。 */
const same = (a: ArrayBufferView, b: ArrayBufferView): boolean => Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));

class FakeHandle implements SyncAccessHandle {
  readonly file: FakeFile;
  failWrite = false;
  constructor(file: FakeFile) {
    this.file = file;
  }
  read(buffer: Uint8Array, options: { at: number }): number {
    const part = this.file.data.subarray(options.at, options.at + buffer.length);
    buffer.set(part);
    return part.length;
  }
  write(buffer: Uint8Array, options: { at: number }): number {
    if (this.file.failWrite) throw new DOMException('quota', 'QuotaExceededError');
    const end = options.at + buffer.length;
    if (end > this.file.data.length) {
      const next = new Uint8Array(end);
      next.set(this.file.data);
      this.file.data = next;
    }
    this.file.data.set(buffer, options.at);
    this.file.writes.push([options.at, buffer.length]);
    return buffer.length;
  }
  truncate(size: number): void {
    this.file.data = this.file.data.slice(0, size);
  }
  getSize(): number {
    return this.file.data.length;
  }
  flush(): void {}
  close(): void {}
}

class FakeFile implements WorkFileHandle {
  data = new Uint8Array(0);
  failWrite = false;
  readonly writes: [number, number][] = [];
  async createSyncAccessHandle(): Promise<SyncAccessHandle> {
    return new FakeHandle(this);
  }
}

class FakeDir implements WorkDirectory {
  readonly dirs = new Map<string, FakeDir>();
  readonly files = new Map<string, FakeFile>();
  /** removeEntry を保留する(片付けを待たないことを見る)。 */
  hold: Promise<void> | null = null;
  readonly removed: string[] = [];
  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FakeDir> {
    let dir = this.dirs.get(name);
    if (dir === undefined) {
      if (options?.create !== true) throw new DOMException('missing', 'NotFoundError');
      dir = new FakeDir();
      this.dirs.set(name, dir);
    }
    return dir;
  }
  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FakeFile> {
    let file = this.files.get(name);
    if (file === undefined) {
      if (options?.create !== true) throw new DOMException('missing', 'NotFoundError');
      file = new FakeFile();
      this.files.set(name, file);
    }
    return file;
  }
  async removeEntry(name: string, _options?: { recursive?: boolean }): Promise<void> {
    this.removed.push(name);
    if (this.hold !== null) await this.hold;
    if (!this.dirs.delete(name) && !this.files.delete(name)) throw new DOMException('missing', 'NotFoundError');
  }
}

function pano(seed: number): WorkPano {
  const union = createBitGrid(4096, 2048);
  const edge = createBitGrid(4096, 2048);
  const unknown = createBitGrid(2048, 1024);
  const near = new Uint16Array(DEPTH_CELLS);
  for (let i = 0; i < union.bits.length; i += 997) union.bits[i] = (i + seed) & 0xff;
  for (let i = 0; i < edge.bits.length; i += 991) edge.bits[i] = (i * 3 + seed) & 0xff;
  for (let i = 0; i < near.length; i += 983) near[i] = (i * 7 + seed) & 0xffff;
  for (let i = 0; i < unknown.bits.length; i += 977) unknown.bits[i] = (i * 5 + seed) & 0xff;
  return { header: { imageId: 12_345, position: [1.5, -2.25, 3], quaternion: [0.5, 0.5, -0.5, 0.5], radius: 12 }, union, edge, near, unknown };
}

describe('work-files', () => {
  it('UT-1754 作業のファイルの置き場と中身の並び', async () => {
    const root = new FakeDir();
    const files = new WorkFiles(async () => root);
    // 1. パス。
    expect(workFilePath('run1', 3)).toEqual(['ai-work', 'run1', '3.bin']);
    const written = pano(7);
    await files.write('run1', 3, written);
    const file = root.dirs.get('ai-work')?.dirs.get('run1')?.files.get('3.bin');
    expect(file).toBeDefined();
    // 2. 見出しの後に和 1 MiB・縁 1 MiB・near 4 MiB・unknown 0.25 MiB。
    expect(WORK_BODY_BYTES).toBe(6.25 * MIB);
    expect(file!.data.length).toBe(WORK_HEADER_BYTES + 6.25 * MIB);
    expect(file!.writes).toEqual([
      [0, WORK_HEADER_BYTES],
      [WORK_HEADER_BYTES, MIB],
      [WORK_HEADER_BYTES + MIB, MIB],
      [WORK_HEADER_BYTES + 2 * MIB, 4 * MIB],
      [WORK_HEADER_BYTES + 6 * MIB, 0.25 * MIB],
    ]);
    expect([...file!.data.subarray(WORK_HEADER_BYTES, WORK_HEADER_BYTES + 16)]).toEqual([...written.union.bits.subarray(0, 16)]);
    // 3. 読み戻した値が書いた値と同じ。
    const back = await files.read('run1', 3);
    expect(back.header).toEqual(written.header);
    expect(same(back.union.bits, written.union.bits)).toBe(true);
    expect(same(back.edge.bits, written.edge.bits)).toBe(true);
    expect(same(back.near, written.near)).toBe(true);
    expect(same(back.unknown.bits, written.unknown.bits)).toBe(true);
    expect(same(back.near, pano(8).near)).toBe(false);
    // 4. 失敗は workFile。
    file!.failWrite = true;
    await expect(files.write('run1', 3, pano(1))).rejects.toBeInstanceOf(WorkFileError);
    await expect(files.read('run1', 4)).rejects.toBeInstanceOf(WorkFileError);
    file!.failWrite = false;
    file!.data = file!.data.subarray(0, WORK_FILE_BYTES - 1);
    await expect(files.read('run1', 3)).rejects.toBeInstanceOf(WorkFileError);
    // 版の違う見出し・形の違う中身・実行 ID の形・置き場の失敗も workFile。
    const other = await files.write('run1', 5, pano(2)).then(() => root.dirs.get('ai-work')!.dirs.get('run1')!.files.get('5.bin')!);
    other.data[0] = 9;
    await expect(files.read('run1', 5)).rejects.toBeInstanceOf(WorkFileError);
    await expect(files.write('run1', 6, { ...pano(3), near: new Uint16Array(4) })).rejects.toBeInstanceOf(WorkFileError);
    expect(() => workFilePath('../x', 0)).toThrow(WorkFileError);
    expect(() => workFilePath('run1', -1)).toThrow(WorkFileError);
    await expect(new WorkFiles(async () => Promise.reject(new Error('no opfs'))).write('run1', 0, pano(4))).rejects.toBeInstanceOf(WorkFileError);
  });

  it('UT-1755 作業の置き場は実行の終わりで消し始め、起動のときに全部消す', async () => {
    // a. 終わり・取り消し・失敗のどれも同じ片付けを呼ぶ。削除を保留しても待たずに返る。
    for (const runId of ['end', 'cancel', 'fail']) {
      const root = new FakeDir();
      const base = await root.getDirectoryHandle(WORK_DIR, { create: true });
      await base.getDirectoryHandle(runId, { create: true });
      let release!: () => void;
      base.hold = new Promise((r) => (release = r));
      const returned = startRemoveRun(async () => root, runId);
      expect(returned).toBeUndefined();
      await vi.waitFor(() => expect(base.removed).toEqual([runId]));
      expect(base.dirs.has(runId)).toBe(true);
      release();
      await vi.waitFor(() => expect(base.dirs.has(runId)).toBe(false));
    }
    // 無い置き場・形の違う ID でも例外を外へ出さない。
    expect(() => startRemoveRun(async () => new FakeDir(), 'none')).not.toThrow();
    const untouched = new FakeDir();
    startRemoveRun(async () => untouched, '../x');
    expect(untouched.removed).toEqual([]);
    // b. 他の実行の残りがある ai-work を起動のときに全部消す。
    const root = new FakeDir();
    const base = await root.getDirectoryHandle(WORK_DIR, { create: true });
    await base.getDirectoryHandle('old1', { create: true });
    await base.getDirectoryHandle('old2', { create: true });
    await clearWorkFiles(async () => root);
    expect(root.dirs.has(WORK_DIR)).toBe(false);
    // 無いときも失敗しない。
    await expect(clearWorkFiles(async () => root)).resolves.toBeUndefined();
  });
});
