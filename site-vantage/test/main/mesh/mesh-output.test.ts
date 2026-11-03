// 推論の部品の結果の受け取りと検証(詳細設計 §17.4.3・§17.3.4。単体試験仕様 test-unit/mesh-pano.yml の UT-2055・UT-W1113)。
// 結果は試験の中で枠の形(frames.ts の buildFrames)に組む。推論の口は resultPart だけを Pick で導いた偽物。
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildFrames } from '../../../src/main/ai/frames.ts';
import type { InferenceProvider } from '../../../src/main/ai/provider/inference-provider.ts';
import { parseMeshResult, readMeshResult, receiveMeshResult, type MeshResultProvider } from '../../../src/main/mesh/mesh-output.ts';

const HALF = [2, 1.5, 1.5] as const;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sv-mesh-output-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

interface Parts {
  vertices: number[];
  colors: number[];
  faces: number[];
  marks: number[];
  distances: number[];
}

const good = (): Parts => ({
  vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 1.5, -1.5],
  colors: [10, 20, 30, 40, 50, 60, 70, 80, 90, 1, 2, 3],
  faces: [0, 1, 2, 1, 2, 3],
  marks: [1, 8],
  distances: [0.01, 0.2],
});

const f32 = (a: number[]): Uint8Array => new Uint8Array(new Float32Array(a).buffer);
const u32 = (a: number[]): Uint8Array => new Uint8Array(new Uint32Array(a).buffer);

function frame(p: Parts, over: Record<string, unknown> = {}, blobs?: Uint8Array[]): Uint8Array {
  const n = p.vertices.length / 3;
  const m = p.faces.length / 3;
  return buildFrames(
    { status: 'ok', depth: { value: 10, auto: true }, stats: { facesInitial: 9 }, panoramas: [{ index: 0 }], libs: [{ name: 'open3d', version: '0.19.0' }], counts: { vertices: n, faces: m }, ...over },
    blobs ?? [f32(p.vertices), new Uint8Array(p.colors), u32(p.faces), new Uint8Array(p.marks), f32(p.distances)],
  );
}

const bad = { ok: false, error: { kind: 'mesh', reason: 'inferenceResponse' } };

class FakeResult implements MeshResultProvider {
  readonly chunks: Uint8Array[];
  constructor(chunks: Uint8Array[]) {
    this.chunks = chunks;
  }
  resultPart: InferenceProvider['resultPart'] = async (_jobId, seq) => {
    const c = this.chunks[seq];
    if (c === undefined) throw new Error('no part');
    return c;
  };
}

describe('UT-2055 結果は全体の SHA-256 を照合してから読み、形・長さ・番号・数値・印・箱の外を確かめる', () => {
  it('UT-2055 正しい結果は 2 つの塊で受けて result.svf に書き、配列を返す', async () => {
    const body = frame(good());
    const sha256 = createHash('sha256').update(body).digest('hex');
    const path = join(dir, 'result.svf');
    const provider = new FakeResult([body.subarray(0, 40), body.subarray(40)]);
    expect(await receiveMeshResult(provider, 'job', { parts: 2, totalBytes: body.byteLength, sha256 }, path, new AbortController().signal)).toEqual({ ok: true, value: undefined });
    expect(new Uint8Array(await readFile(path))).toEqual(body);
    const r = await readMeshResult(path, HALF);
    expect(r.ok && r.value.status).toBe('ok');
    if (!r.ok || r.value.status !== 'ok') return;
    expect([...r.value.mesh.faces]).toEqual(good().faces);
    expect([...r.value.mesh.marks]).toEqual([1, 8]);
    expect(r.value.depth).toEqual({ value: 10, auto: true });
    expect(r.value.stats).toEqual({ facesInitial: 9 });
  });

  it('UT-2055 a. SHA-256 を 1 バイト変えると inferenceResponse', async () => {
    const body = frame(good());
    const sha = createHash('sha256').update(body).digest('hex');
    const wrong = (sha[0] === '0' ? '1' : '0') + sha.slice(1);
    expect(await receiveMeshResult(new FakeResult([body]), 'job', { parts: 1, totalBytes: body.byteLength, sha256: wrong }, join(dir, 'r.svf'), new AbortController().signal)).toEqual(bad);
  });

  it('UT-2055 b. 枠の形の印が違うと inferenceResponse', () => {
    const body = frame(good());
    body[0] = 0x58;
    expect(parseMeshResult(body, HALF)).toEqual(bad);
  });

  it('UT-2055 c. faces の長さが件数と合わないと inferenceResponse', () => {
    const p = good();
    expect(parseMeshResult(frame(p, { counts: { vertices: 4, faces: 3 } }), HALF)).toEqual(bad);
  });

  it('UT-2055 d. 面の頂点の番号が頂点の数だと inferenceResponse', () => {
    const p = good();
    p.faces[5] = 4;
    expect(parseMeshResult(frame(p), HALF)).toEqual(bad);
  });

  it('UT-2055 e. 頂点に NaN があると inferenceResponse', () => {
    const p = good();
    p.vertices[1] = Number.NaN;
    expect(parseMeshResult(frame(p), HALF)).toEqual(bad);
  });

  it('UT-2055 f. 印のビット 16 は inferenceResponse', () => {
    const p = good();
    p.marks[0] = 16;
    expect(parseMeshResult(frame(p), HALF)).toEqual(bad);
  });

  it('UT-2055 g. 頂点の x が 2 + 0.0001 + 1e-6 は inferenceResponse', () => {
    const p = good();
    p.vertices[9] = 2 + 0.0001 + 1e-6;
    expect(parseMeshResult(frame(p), HALF)).toEqual(bad);
  });

  it('UT-2055 h. x がちょうど 2 + 0.0001 は受けて配列を返す', () => {
    const p = good();
    p.vertices[9] = 2 + 0.0001;
    const r = parseMeshResult(frame(p), HALF);
    expect(r.ok && r.value.status === 'ok' && r.value.mesh.vertices[9]).toBe(Math.fround(2.0001));
  });
});

describe('UT-W1113 mesh-output の結果の status と塊の分岐', () => {
  it('UT-W1113 a. status empty で counts 0 は empty を返す', () => {
    const body = buildFrames({ status: 'empty', depth: { value: 9, auto: false }, stats: {}, panoramas: [], libs: [], counts: { vertices: 0, faces: 0 } }, []);
    const r = parseMeshResult(body, HALF);
    expect(r.ok && r.value.status).toBe('empty');
  });

  it('UT-W1113 b. status が未知の値は inferenceResponse', () => {
    expect(parseMeshResult(frame(good(), { status: 'partial' }), HALF)).toEqual(bad);
  });

  it('UT-W1113 c. 塊の名前(数)が足りないと inferenceResponse', () => {
    const p = good();
    expect(parseMeshResult(frame(p, {}, [f32(p.vertices), new Uint8Array(p.colors), u32(p.faces), new Uint8Array(p.marks)]), HALF)).toEqual(bad);
  });

  it('UT-W1113 d. 塊が余ると inferenceResponse', () => {
    const p = good();
    expect(parseMeshResult(frame(p, {}, [f32(p.vertices), new Uint8Array(p.colors), u32(p.faces), new Uint8Array(p.marks), f32(p.distances), new Uint8Array(4)]), HALF)).toEqual(bad);
  });

  it('UT-W1113 e. 結果の塊の受け取りが失敗すれば inferenceDown、合計が控えを超えれば inferenceResponse', async () => {
    const body = frame(good());
    const sha256 = createHash('sha256').update(body).digest('hex');
    expect(await receiveMeshResult(new FakeResult([body]), 'job', { parts: 2, totalBytes: body.byteLength, sha256 }, join(dir, 'a.svf'), new AbortController().signal)).toEqual({
      ok: false,
      error: { kind: 'mesh', reason: 'inferenceDown' },
    });
    expect(await receiveMeshResult(new FakeResult([body]), 'job', { parts: 1, totalBytes: body.byteLength - 1, sha256 }, join(dir, 'b.svf'), new AbortController().signal)).toEqual(bad);
  });
});
