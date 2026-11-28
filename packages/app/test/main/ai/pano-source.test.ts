// 画像の一覧と .nvr の取得(詳細設計 §15.6.1。単体試験仕様 test-unit/ai-label-pano.yml の UT-1700・UT-1701・UT-1702)。
// SiteSession の PinSource の口を偽にして渡す(偽は実物の型 Pick<PinSource, …> の口だけを持つ)。206 の契約・署名付き URL の差し込みは
// SiteSession の側の試験(site-session.test.ts)が見るので、ここでは口が返す結果と例外の扱いを見る。
import { describe, expect, it, vi } from 'vitest';
import { fetchNvr, listPanoramas, NVR_MAX_BYTES, parseImageRow, type PanoSourcePort } from '../../../src/main/ai/pano-source.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import type { ByteSink, DataRef, FetchedRange } from '../../../src/main/site-session.ts';
import type { DatasetView } from '../../../src/shared/bridge-api.ts';

const SITE = 42;
const DATASETS: DatasetView[] = [
  { id: 1, label: 'A', streamable: true },
  { id: 2, label: 'B', streamable: false, reason: 'notPotree2' },
];
// kke の実物の images の行の形(2026-11-04): scs_location [x, y, z]・scs_orientation [w, x, y, z]。dataset_location・dataset_orientation(データセット座標)は読まない。
const POSE = { scs_location: [1, 2, 3], scs_orientation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], dataset_location: [9, 9, 9], dataset_orientation: [1, 0, 0, 0] };
const row = (over: Record<string, unknown>): Record<string, unknown> => ({ id: 10, dataset_id: 1, storage_file_path: `${SITE}/p1/pano/1.nvr`, file_path: '1.nvr', hidden: false, ...POSE, ...over });

/** 偽の PinSource(使う 4 つの口だけ)。 */
function fakeSource(over: Partial<PanoSourcePort> & { readonly images?: unknown } = {}): PanoSourcePort & { readonly readApi: ReturnType<typeof vi.fn> } {
  const body = new TextEncoder().encode(JSON.stringify(over.images ?? []));
  const readApi = vi.fn(async (kind: string) => {
    if (kind !== 'images') throw new IvionError('notFound', { status: 404 });
    return body;
  });
  return {
    datasetViews: over.datasetViews ?? (() => DATASETS),
    readApi: (over.readApi as typeof readApi | undefined) ?? readApi,
    probe: over.probe ?? (async () => ({ size: 1, etag: null })),
    fetchTo: over.fetchTo ?? (async () => ({ length: 0, sha256: '', etag: null, total: null })),
  };
}

/** size バイトの .nvr を 1 MiB ずつ流す偽の fetchTo(Range bytes=0- の 206 を受けたものとして振る舞う)。 */
function streamingFetch(size: number): PanoSourcePort['fetchTo'] {
  return async (_datasetId: number, _ref: DataRef, offset: number, length: number, sink: ByteSink): Promise<FetchedRange> => {
    expect([offset, length]).toEqual([0, size]);
    await sink.reset();
    const chunk = new Uint8Array(Math.min(length, 1024 * 1024)).fill(7);
    for (let o = 0; o < length; o += chunk.byteLength) await sink.write(chunk.subarray(0, Math.min(chunk.byteLength, length - o)));
    return { length, sha256: 'x', etag: '"e"', total: size };
  };
}

describe('UT-1700 画像の一覧は型・データセット・パスの形の合わない行を数えて捨てる', () => {
  it('UT-1700 a と f が残り、b〜e は捨てて 4 件と数える。一覧は readApi(images)で読む', async () => {
    const source = fakeSource({
      images: [
        row({ id: 1 }),
        row({ id: '2' }),
        row({ id: 3, dataset_id: 99 }),
        row({ id: 4, dataset_id: 2 }),
        row({ id: 5, storage_file_path: `${SITE}/p1/../pano/5.nvr` }),
        row({ id: 6, hidden: true }),
      ],
    });
    const result = await listPanoramas(source);
    expect(source.readApi).toHaveBeenCalledWith('images');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.images.map((i) => [i.imageId, i.hidden])).toEqual([
      [1, false],
      [6, true],
    ]);
    expect(result.value.dropped).toBe(4);
    const first = result.value.images[0]!;
    expect(first).toMatchObject({ imageId: 1, datasetId: 1, storagePath: `${SITE}/p1/pano/1.nvr`, position: [1, 2, 3], hidden: false });
    // scs_orientation は [w, x, y, z] のまま読み、dataset_location・dataset_orientation は読まない。
    [Math.SQRT1_2, 0, 0, Math.SQRT1_2].forEach((v, i) => expect(first.quaternion[i]).toBeCloseTo(v, 12));
  });

  it('UT-1700 補 位置と向きの項目(scs_location・scs_orientation)の型が合わない行と、正規化できない四元数は捨て、四元数は正規化する', () => {
    expect(parseImageRow(row({ scs_location: null }))).toBeNull();
    expect(parseImageRow(row({ scs_location: [1, 2] }))).toBeNull();
    expect(parseImageRow(row({ scs_location: [1, 2, Number.NaN] }))).toBeNull();
    expect(parseImageRow(row({ scs_location: { x: 1, y: 2, z: 3 } }))).toBeNull();
    expect(parseImageRow(row({ scs_orientation: { x: 0, y: 0, z: 0, w: 1 } }))).toBeNull();
    expect(parseImageRow(row({ scs_orientation: [1, 0, 0] }))).toBeNull();
    expect(parseImageRow(row({ scs_orientation: [0, 0, 0, 0] }))).toBeNull();
    expect(parseImageRow(row({ scs_orientation: [1, 0, '0', 0] }))).toBeNull();
    // 偽 IVION の旧い形(location {x, y, z}・orientation {x, y, z, w})だけの行は読まない。
    expect(parseImageRow({ ...row({}), scs_location: undefined, scs_orientation: undefined, location: { x: 1, y: 2, z: 3 }, orientation: { x: 0, y: 0, z: 0, w: 1 } })).toBeNull();
    expect(parseImageRow(row({ dataset_id: 1.5 }))).toBeNull();
    expect(parseImageRow(row({ storage_file_path: 5 }))).toBeNull();
    expect(parseImageRow('x')).toBeNull();
    expect(parseImageRow(row({ scs_orientation: [2, 0, 0, 0], hidden: 'yes' }))).toMatchObject({ quaternion: [1, 0, 0, 0], hidden: false });
  });

  it('UT-1700 補 一覧の読みの失敗は Result の失敗(読めない本文は invalid response)', async () => {
    const notArray = await listPanoramas(fakeSource({ images: { rows: [] } }));
    expect(notArray).toEqual({ ok: false, error: { kind: 'invalid', reason: 'response' } });
    const broken = fakeSource({ readApi: async () => new TextEncoder().encode('{') });
    expect(await listPanoramas(broken)).toEqual({ ok: false, error: { kind: 'invalid', reason: 'response' } });
    const forbidden = fakeSource({ readApi: async () => Promise.reject(new IvionError('forbidden', { status: 403 })) });
    expect(await listPanoramas(forbidden)).toEqual({ ok: false, error: { kind: 'forbidden', status: 403 } });
    const unknown = fakeSource({ datasetViews: () => { throw new Error('x'); } });
    expect(await listPanoramas(unknown)).toEqual({ ok: false, error: { kind: 'network' } });
    const invalid = fakeSource({ readApi: async () => Promise.reject(new IvionError('invalid', { reason: 'response' })) });
    expect(await listPanoramas(invalid)).toEqual({ ok: false, error: { kind: 'invalid', reason: 'response' } });
  });
});

describe('UT-1701 .nvr は Range bytes=0- の 206 で全体を受け、256 MiB を超えたら panoCorrupt', () => {
  const image = { datasetId: 1, storagePath: `${SITE}/p1/pano/1.nvr` };
  const signal = new AbortController().signal;

  it('UT-1701 a. 全長 1 MiB と b. 全長 256 MiB は読め、戻りに署名付き URL が無い', async () => {
    for (const size of [1024 * 1024, NVR_MAX_BYTES]) {
      const probe = vi.fn(async (_id: number, ref: DataRef) => {
        expect(ref).toEqual({ storagePath: image.storagePath });
        return { size, etag: '"e"' };
      });
      const result = await fetchNvr(fakeSource({ probe, fetchTo: streamingFetch(size) }), image, signal);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.byteLength).toBe(size);
      expect(result.value[size - 1]).toBe(7);
      expect(Object.keys(result)).toEqual(['ok', 'value']);
    }
  }, 30_000);

  it('UT-1701 c. 全長 256 MiB + 1 は全体を読まずに panoCorrupt', async () => {
    const fetchTo = vi.fn(streamingFetch(1));
    const result = await fetchNvr(fakeSource({ probe: async () => ({ size: NVR_MAX_BYTES + 1, etag: null }), fetchTo }), image, signal);
    expect(result).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
    expect(fetchTo).not.toHaveBeenCalled();
    expect(await fetchNvr(fakeSource({ probe: async () => ({ size: 0, etag: null }) }), image, signal)).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
  });

  it('UT-1701 d. 404 は panoNotFound、e. 通信の失敗は panoNetwork、f. 200(Range を無視)は panoCorrupt', async () => {
    const probe = async (): Promise<{ size: number; etag: null }> => ({ size: 100, etag: null });
    const failing = (error: unknown): PanoSourcePort['fetchTo'] => async () => Promise.reject(error);
    expect(await fetchNvr(fakeSource({ probe: async () => Promise.reject(new IvionError('notFound', { status: 404 })) }), image, signal)).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoNotFound' } });
    expect(await fetchNvr(fakeSource({ probe, fetchTo: failing(new IvionError('notFound', { status: 404 })) }), image, signal)).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoNotFound' } });
    expect(await fetchNvr(fakeSource({ probe, fetchTo: failing(new IvionError('network')) }), image, signal)).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoNetwork' } });
    expect(await fetchNvr(fakeSource({ probe, fetchTo: failing(new TypeError('fetch failed')) }), image, signal)).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoNetwork' } });
    // SiteSession.fetchTo は 206 でない成功(200)を invalid の range にする。
    expect(await fetchNvr(fakeSource({ probe, fetchTo: failing(new IvionError('invalid', { status: 200, reason: 'range' })) }), image, signal)).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
    // 長さの食い違い(受けた長さが probe と違う)。
    const short: PanoSourcePort['fetchTo'] = async () => ({ length: 50, sha256: '', etag: null, total: 100 });
    expect(await fetchNvr(fakeSource({ probe, fetchTo: short }), image, signal)).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
    // 受け手へ長さを超えて書けば panoCorrupt。
    const over: PanoSourcePort['fetchTo'] = async (_d, _r, _o, _s, sink) => {
      await sink.write(new Uint8Array(101));
      return { length: 101, sha256: '', etag: null, total: 101 };
    };
    expect(await fetchNvr(fakeSource({ probe, fetchTo: over }), image, signal)).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
  });
});

describe('UT-1702 .nvr の取得は要求 ID ごとの AbortController で切る', () => {
  const image = { datasetId: 1, storagePath: `${SITE}/p1/pano/1.nvr` };

  it('UT-1702 応答を止めたまま取り消すと fetch の signal が切れ、結果は飛ばす理由でなく aborted', async () => {
    const controller = new AbortController();
    let seen: AbortSignal | null = null;
    const fetchTo: PanoSourcePort['fetchTo'] = async (_d, _r, _o, _s, _sink, signal) => {
      seen = signal;
      await new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(new IvionError('aborted')), { once: true }));
      throw new Error('unreachable');
    };
    const pending = fetchNvr(fakeSource({ probe: async () => ({ size: 10, etag: null }), fetchTo }), image, controller.signal);
    await vi.waitFor(() => expect(seen).not.toBeNull());
    controller.abort();
    expect(await pending).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(seen!.aborted).toBe(true);
  });

  it('UT-1702 補 取り消しの後の probe・取得の後の取り消し・始める前の取り消しも aborted', async () => {
    const already = new AbortController();
    already.abort();
    expect(await fetchNvr(fakeSource(), image, already.signal)).toEqual({ ok: false, error: { kind: 'aborted' } });
    const duringProbe = new AbortController();
    const probe = async (): Promise<{ size: number; etag: null }> => {
      duringProbe.abort();
      return { size: 10, etag: null };
    };
    expect(await fetchNvr(fakeSource({ probe }), image, duringProbe.signal)).toEqual({ ok: false, error: { kind: 'aborted' } });
    const afterFetch = new AbortController();
    const fetchTo: PanoSourcePort['fetchTo'] = async () => {
      afterFetch.abort();
      return { length: 10, sha256: '', etag: null, total: 10 };
    };
    expect(await fetchNvr(fakeSource({ probe: async () => ({ size: 10, etag: null }), fetchTo }), image, afterFetch.signal)).toEqual({ ok: false, error: { kind: 'aborted' } });
    // signal の外で IvionError の aborted を受けても aborted。
    const fetchAborted: PanoSourcePort['fetchTo'] = async () => Promise.reject(new IvionError('aborted'));
    expect(await fetchNvr(fakeSource({ probe: async () => ({ size: 10, etag: null }), fetchTo: fetchAborted }), image, new AbortController().signal)).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});
