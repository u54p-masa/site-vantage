// meshBuild の見出しと入力の並び・塊の送り(詳細設計 §17.4.3・§17.3.4。単体試験仕様 test-unit/mesh-pano.yml の UT-2053・UT-2054・UT-W1112)。
// 作業の置き場は一時のフォルダに試験が書き、推論の口は InferenceProvider の入力の操作だけを Pick で導いた偽物。
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InferenceProvider } from '../../../src/main/ai/provider/inference-provider.ts';
import { createMeshInput, INPUT_PART_BYTES, readInputParts, sendMeshInput, type MeshInputProvider, type MeshInputSpec } from '../../../src/main/mesh/mesh-input.ts';
import { readGridLayout, writeGridFile } from '../../../src/main/mesh/mesh-pano.ts';

vi.setConfig({ testTimeout: 120_000 });

const PIX = 2048 * 1024;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sv-mesh-input-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function writePoints(n: number): Promise<void> {
  const pos = new Uint8Array(n * 12);
  for (let i = 0; i < pos.length; i++) pos[i] = (i * 7) & 255;
  const col = new Uint8Array(n * 3);
  for (let i = 0; i < col.length; i++) col[i] = (i * 13 + 1) & 255;
  await writeFile(join(dir, 'points.f32'), pos);
  await writeFile(join(dir, 'colors.u8'), col);
}

async function writeGrid(index: number, estimate: boolean): Promise<string> {
  const path = join(dir, `pano-${index}.grid`);
  const depth = new Float32Array(PIX).fill(index + 1.5);
  await writeGridFile(path, {
    header: { format: 'sv-mesh-grid', version: 1, index, imageId: 100 + index, source: 'cloud', depthPixels: PIX, mask: true, estimate },
    depth,
    count: new Uint8Array(PIX).fill(3),
    mask: new Uint8Array(PIX / 8).fill(0x0f),
    estimate: estimate ? new Float32Array(PIX).fill(2) : null,
    color: estimate ? new Uint8Array(PIX * 3).fill(5) : null,
  });
  return path;
}

const spec = (points: number, panoramas: MeshInputSpec['panoramas']): MeshInputSpec => ({
  workDir: dir,
  yaw: 0.3,
  box: { center: [0, 0, 0], half: [2, 1.5, 1.5] },
  range: { center: [0, 0, 0], half: [3, 2.5, 2.5] },
  voxel: { size: 0.02, origin: [0, 0, 0] },
  conditions: { depth: 'auto', densityPercent: 1, distanceThreshold: 0.05, holeFill: true, threads: 8, seed: 0 },
  points,
  panoramas,
});

/** 偽の入力の操作(送られた塊と閉じる値を控える)。 */
class FakeInput implements MeshInputProvider {
  readonly parts: { seq: number; bytes: Uint8Array }[] = [];
  readonly log: string[] = [];
  readonly cancelled: string[] = [];
  closed: Parameters<InferenceProvider['closeInput']>[1] | null = null;
  failures: (seq: number, attempt: number) => boolean = () => false;
  readonly #attempts = new Map<number, number>();
  #pending = 0;
  openInput: InferenceProvider['openInput'] = async (r) => {
    this.log.push(`open:${r.totalBytes}`);
    return { jobId: 'job-1' };
  };
  sendInputPart: InferenceProvider['sendInputPart'] = async (_jobId, seq, bytes) => {
    // 応答を待たずに次を送ると重なりが 2 になる。
    this.#pending++;
    expect(this.#pending).toBe(1);
    const attempt = (this.#attempts.get(seq) ?? 0) + 1;
    this.#attempts.set(seq, attempt);
    this.log.push(`part:${seq}`);
    await new Promise((r) => setTimeout(r, 1));
    this.#pending--;
    if (this.failures(seq, attempt)) throw new Error('send failed');
    this.parts.push({ seq, bytes: bytes.slice() });
  };
  closeInput: InferenceProvider['closeInput'] = async (_jobId, close) => {
    this.log.push('close');
    this.closed = close;
  };
  cancel: InferenceProvider['cancel'] = async (jobId) => {
    this.cancelled.push(jobId);
  };
}

describe('UT-2053 入力の見出しと塊の表は控えとファイルの大きさから作り、塊は 32 MiB で SHA-256 は全体の値', () => {
  it('UT-2053 代表の点 3,000,001・パノラマ 2 枚(1 枚目は推定あり、2 枚目は推定が skipped)', async () => {
    const n = 3_000_001;
    await writePoints(n);
    const g0 = await writeGrid(0, true);
    const g1 = await writeGrid(1, false);
    const r = await createMeshInput(
      spec(n, [
        { index: 0, position: [0.5, 0, 1.5], depthSource: 'cloud', gridPath: g0 },
        { index: 1, position: [-1, 0, 1.5], depthSource: 'cloud', gridPath: g1 },
      ]),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { header, totalBytes } = r.value;
    expect(header.blobs.map((b) => b.name)).toEqual(['positions', 'colors', 'depth-0', 'count-0', 'mask-0', 'estimate-0', 'rgb-0', 'depth-1', 'count-1', 'mask-1']);
    let at = 0;
    for (const b of header.blobs) {
      expect(b.offset).toBe(at);
      at += b.length;
    }
    expect(at).toBe(totalBytes);
    expect(header.blobs[1]!.length).toBe(9_000_004);
    expect(header.points).toEqual({ count: n });
    expect(header.panoramas).toEqual([
      { index: 0, position: [0.5, 0, 1.5], depthSource: 'cloud', mask: true, estimate: true },
      { index: 1, position: [-1, 0, 1.5], depthSource: 'cloud', mask: true, estimate: false },
    ]);
    expect(Object.keys(header).sort()).toEqual(['blobs', 'box', 'conditions', 'panoramas', 'points', 'range', 'version', 'voxel', 'yaw']);

    const fake = new FakeInput();
    expect(await sendMeshInput(fake, 'req-uuid', r.value, new AbortController().signal)).toEqual({ ok: true, value: { jobId: 'job-1' } });
    const sizes = fake.parts.map((p) => p.bytes.byteLength);
    expect(sizes.slice(0, -1).every((s) => s === INPUT_PART_BYTES)).toBe(true);
    expect(sizes.at(-1)!).toBeLessThanOrEqual(INPUT_PART_BYTES);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(totalBytes);
    // 最初の塊の境(32 MiB)は positions(36,000,012 バイト)の途中にある(ファイルの境と合わせない)。
    expect(INPUT_PART_BYTES).toBeLessThan(header.blobs[0]!.length);
    // 期待の SHA-256 はファイルを試験の中で並べ直して求める。
    const hash = createHash('sha256');
    hash.update(await readFile(join(dir, 'points.f32')));
    hash.update(await readFile(join(dir, 'colors.u8')));
    hash.update(new Uint8Array(1));
    for (const [path, est] of [
      [g0, true],
      [g1, false],
    ] as const) {
      const layout = (await readGridLayout(path))!;
      const file = await readFile(path);
      for (const blob of [layout.depth, layout.count, layout.mask, ...(est ? [layout.estimate!, layout.color!] : [])]) hash.update(file.subarray(blob.offset, blob.offset + blob.length));
    }
    expect(fake.closed).toEqual({ parts: fake.parts.length, totalBytes, sha256: hash.digest('hex') });
  });
});

describe('UT-2054 塊は応答を待ってから次を送り、失敗は同じ番号で 2 回まで送り直し、3 回目の失敗で inferenceDown', () => {
  const input = async (): Promise<Parameters<typeof sendMeshInput>[2]> => {
    await writePoints(200);
    const r = await createMeshInput(spec(200, []));
    if (!r.ok) throw new Error('input');
    return r.value;
  };

  it('UT-2054 a. 2 つめが 2 回失敗して 3 回目に通れば seq 1 を 3 回送ってから seq 2 と closeInput', async () => {
    const fake = new FakeInput();
    fake.failures = (seq, attempt) => seq === 1 && attempt <= 2;
    const r = await sendMeshInput(fake, 'req', await input(), new AbortController().signal, 1024);
    expect(r.ok).toBe(true);
    expect(fake.log).toEqual(['open:3000', 'part:0', 'part:1', 'part:1', 'part:1', 'part:2', 'close']);
  });

  it('UT-2054 b. 2 つめが 3 回失敗すれば seq 2 と closeInput を送らず inferenceDown', async () => {
    const fake = new FakeInput();
    fake.failures = (seq) => seq === 1;
    const r = await sendMeshInput(fake, 'req', await input(), new AbortController().signal, 1024);
    expect(r).toEqual({ ok: false, error: { kind: 'mesh', reason: 'inferenceDown' } });
    expect(fake.log).toEqual(['open:3000', 'part:0', 'part:1', 'part:1', 'part:1']);
    expect(fake.cancelled).toEqual(['job-1']);
  });
});

describe('UT-W1112 mesh-input の境の分岐', () => {
  it('UT-W1112 a. 全パノラマの推定が skipped なら estimate・rgb の塊が無い', async () => {
    await writePoints(10);
    const g = await writeGrid(0, false);
    const r = await createMeshInput(spec(10, [{ index: 0, position: [0, 0, 0], depthSource: 'cloud', gridPath: g }]));
    expect(r.ok && r.value.header.blobs.map((b) => b.name)).toEqual(['positions', 'colors', 'depth-0', 'count-0', 'mask-0']);
  });

  it('UT-W1112 b. 点の数 4・5・6・7 の colors は 12・16・20・24 バイト(詰め 0〜3)', async () => {
    const lengths: number[] = [];
    for (const n of [4, 5, 6, 7]) {
      await writePoints(n);
      const r = await createMeshInput(spec(n, []));
      if (r.ok) lengths.push(r.value.header.blobs[1]!.length);
    }
    expect(lengths).toEqual([12, 16, 20, 24]);
  });

  it('UT-W1112 c. 全体がちょうど塊の大きさの 2 倍なら塊 2 つで空の塊を送らない', async () => {
    // 点 4 つは 48 + 12 = 60 バイト。塊の大きさを 30 にしてちょうど 2 倍にする(32 MiB の 2 倍と同じ分岐)。
    await writePoints(4);
    const r = await createMeshInput(spec(4, []));
    if (!r.ok) throw new Error('input');
    const parts: number[] = [];
    for await (const p of readInputParts(r.value, 30)) parts.push(p.byteLength);
    expect(parts).toEqual([30, 30]);
    const fake = new FakeInput();
    await sendMeshInput(fake, 'req', r.value, new AbortController().signal, 30);
    expect(fake.closed?.parts).toBe(2);
  });

  it('UT-W1112 d. 点のファイルの大きさが点の数と合わなければ inputIncomplete', async () => {
    await writePoints(10);
    expect(await createMeshInput(spec(11, []))).toEqual({ ok: false, error: { kind: 'mesh', reason: 'inputIncomplete' } });
  });
});

describe('UT-2493 mesh-input の見出しの tile(詳細設計 §19.3.3)', () => {
  it('UT-2493 mesh-input は見出しに tile を足し、voxel.origin を −o_t にし、tile が無ければ §16 の見出しのまま', async () => {
    await writePoints(10);
    // b. §16 の 1 つの箱の控え(tile のキーが無い)。
    const single = await createMeshInput(spec(10, []));
    expect(single.ok && Object.hasOwn(single.value.header, 'tile')).toBe(false);
    const singleBytes = single.ok ? JSON.stringify(single.value.header) : '';
    // a. タイルの実行の控え(B1、o_t (5, −2, 1.5))。
    const tiled = await createMeshInput({ ...spec(10, []), tile: { name: 'B1', origin: [5, -2, 1.5] } });
    expect(tiled.ok).toBe(true);
    if (!tiled.ok || !single.ok) return;
    expect(tiled.value.header['tile']).toEqual({ name: 'B1', origin: [5, -2, 1.5], lod: { ratios: [0.25, 0.0625] } });
    expect(tiled.value.header.voxel).toEqual({ size: 0.02, origin: [-5, 2, -1.5] });
    // tile と voxel 以外は同じで、塊の表と区間も同じ。
    const { tile: _t, voxel: _v, ...rest } = tiled.value.header;
    const { voxel: _v2, ...restSingle } = single.value.header;
    expect(rest).toEqual(restSingle);
    expect(tiled.value.segments).toEqual(single.value.segments);
    // 同じ控えで作り直しても §16 の見出しのバイト列は変わらない。
    const again = await createMeshInput(spec(10, []));
    expect(again.ok && JSON.stringify(again.value.header)).toBe(singleBytes);
  });
});
