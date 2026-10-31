// renderer/services/edit-ports.ts の readerMaskRequests と誤りの形(詳細設計 §3.13・§5.23・§5.24。test-unit/app-edit-ports.yml の UT-628・UT-W169・UT-W192)。
// 点群のプレビューの口(詳細設計 §4.52。test-unit/app-cloud-process-preview.yml の UT-1067)。
// UT-628 は request の引数を記録して応答を外から決める偽の ReaderClient(型は実物の request だけを Pick する)、UT-W169 は MessageChannel でつないだ本物の ReaderClient。
import { MessageChannel } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { errorCode, readerMaskRequests, toProtocolError, type MaskCheckOutputArgs, type MaskCountArgs, type MaskOverlayArgs, type MaskPreviewArgs } from '../../../src/renderer/services/edit-ports.ts';
import { ReaderClient, ReaderRequestError, type ClientPort } from '../../../src/renderer/services/reader-client.service.ts';
import type { ToReader } from '../../../src/shared/protocol.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';

type Summary = Pick<BundleSummary, 'datasets' | 'panoramas'>;

/** データセット 0 が正距円筒・1 がキューブで、地点 P が 0・Q が 1 の要約。 */
const SUMMARY = {
  datasets: [
    { position: 0, folder: 'd0', displayName: 'D0', panoramaFormat: 'equirect' },
    { position: 1, folder: 'd1', displayName: 'D1', panoramaFormat: 'cubemap' },
  ],
  panoramas: [
    { key: '0/00000', dataset: 0, index: 0, name: '00000' },
    { key: '1/00000', dataset: 1, index: 0, name: '00000' },
  ],
} as unknown as Summary;
const [P, Q] = ['0/00000', '1/00000'];

const overlayArgs = (pano: string): MaskOverlayArgs => ({ pano, volumes: [], occlusion: undefined, level: 3, coarse: false });
const previewArgs = (pano: string): MaskPreviewArgs => ({ pano, volumes: [], masks2d: [], export: {} as MaskPreviewArgs['export'] });
const countArgs: MaskCountArgs = { volumes: [], occlusion: undefined };
const checkArgs: MaskCheckOutputArgs = { bundle: '/d/a.bundle', project: '/d/a.json', output: '/d/a_masked.bundle' };

/** request の引数を記録し、応答を外から決める偽の ReaderClient(実物の request の型だけを持つ)。 */
function fakeClient() {
  const calls: { readonly args: readonly unknown[]; resolve(value: unknown): void; reject(error: unknown): void }[] = [];
  const fake: Pick<ReaderClient, 'request'> = {
    request: ((...args: unknown[]) =>
      new Promise((resolve, reject) => {
        calls.push({ args, resolve, reject });
      })) as ReaderClient['request'],
  };
  return { client: fake as unknown as ReaderClient, calls };
}

const bytes = (n: number) => new Uint8Array([n]);

describe('UT-628 readerMaskRequests は 4 つの口を ReaderClient のマスクの op へつなぎ、プレビューの区画の番号を nvr の最上段の画像の番号へ直し、読み取りプロセスが無ければ MASK_SERVICE_UNAVAILABLE で拒否する', () => {
  it('UT-628 1. a・b プレビューの区画の番号は段 3 の画像の番号で、mime と data は応答と同じ参照', async () => {
    const f = fakeClient();
    const requests = readerMaskRequests({ client: () => f.client, summary: () => SUMMARY });
    const signal = new AbortController().signal;
    const a = requests.preview(previewArgs(P), signal);
    const b = requests.preview(previewArgs(Q), signal);
    await Promise.resolve();
    const tilesA = [0, 5, 31].map((region) => ({ region, mime: 'image/jpeg' as const, bytes: bytes(region) }));
    const tilesB = [0, 47].map((region) => ({ region, mime: 'image/webp' as const, bytes: bytes(region) }));
    f.calls[0]!.resolve(tilesA);
    f.calls[1]!.resolve(tilesB);
    const [va, vb] = await Promise.all([a, b]);
    expect(va.tiles.map((t) => t.index)).toEqual([96, 101, 127]);
    expect(vb.tiles.map((t) => t.index)).toEqual([144, 191]);
    va.tiles.forEach((t, i) => {
      expect(t.mime).toBe(tilesA[i]!.mime);
      expect(t.data).toBe(tilesA[i]!.bytes);
    });
    vb.tiles.forEach((t, i) => {
      expect(t.mime).toBe(tilesB[i]!.mime);
      expect(t.data).toBe(tilesB[i]!.bytes);
    });
  });

  it('UT-628 2. c 4 つの口の request の引数と返す値', async () => {
    const f = fakeClient();
    const requests = readerMaskRequests({ client: () => f.client, summary: () => SUMMARY });
    const signal = new AbortController().signal;
    const onProgress = () => undefined;
    const oArgs = overlayArgs(P);
    const pArgs = previewArgs(P);
    const overlay = requests.overlay(oArgs, signal);
    const count = requests.count(countArgs, { signal, onProgress });
    const check = requests.checkOutput(checkArgs);
    const preview = requests.preview(pArgs, signal);
    await Promise.resolve();
    expect(f.calls.map((c) => c.args)).toEqual([
      ['maskOverlay', oArgs, 'current', { signal }],
      ['maskCount', countArgs, 'current', { signal, onCountProgress: onProgress }],
      ['maskCheckOutput', checkArgs, 'current'],
      ['maskPreview', pArgs, 'current', { signal }],
    ]);
    expect(f.calls[0]!.args[1]).toBe(oArgs);
    expect((f.calls[1]!.args[3] as { onCountProgress: unknown }).onCountProgress).toBe(onProgress);
    const overlayValue = { rects: [] };
    const checkValue = { ok: true };
    f.calls[0]!.resolve(overlayValue);
    f.calls[1]!.resolve(undefined);
    f.calls[2]!.resolve(checkValue);
    f.calls[3]!.resolve([]);
    expect(await overlay).toBe(overlayValue);
    expect(await count).toBeUndefined();
    expect(await check).toBe(checkValue);
    expect(await preview).toEqual({ tiles: [] });
  });

  it('UT-628 3. d 応答の失敗は同じ誤りで拒否し、e client() が null なら 4 つとも request を呼ばずに MASK_SERVICE_UNAVAILABLE で拒否する', async () => {
    const f = fakeClient();
    const requests = readerMaskRequests({ client: () => f.client, summary: () => SUMMARY });
    const signal = new AbortController().signal;
    const aborted = new ReaderRequestError({ code: 'ABORTED', params: {} });
    const p = requests.preview(previewArgs(P), signal);
    await Promise.resolve();
    f.calls[0]!.reject(aborted);
    await expect(p).rejects.toBe(aborted);

    // 一度は client を返し、以後は null を返す口(読み取りプロセスが閉じた後)。null の間は request を呼ばない。
    const g = fakeClient();
    let present = true;
    const none = readerMaskRequests({ client: () => (present ? g.client : null), summary: () => SUMMARY });
    present = false;
    let calls: Promise<unknown>[] = [];
    expect(() => {
      calls = [
        none.overlay(overlayArgs(P), signal),
        none.preview(previewArgs(P), signal),
        none.count(countArgs, { signal, onProgress: () => undefined }),
        none.checkOutput(checkArgs),
      ];
    }).not.toThrow();
    for (const c of calls) await expect(c).rejects.toMatchObject({ code: 'MASK_SERVICE_UNAVAILABLE' });
    expect(g.calls).toEqual([]);
  });
});

describe('UT-W169 readerMaskRequests を本物の ReaderClient につなぐと、countProgress が count の onProgress に届き、signal の中断で cancel を送り、要約に地点が無いときは正距円筒の始まりで直す', () => {
  function setup(summary: () => Summary | null = () => SUMMARY) {
    const channel = new MessageChannel();
    const fromClient: ToReader[] = [];
    channel.port2.on('message', (m: ToReader) => fromClient.push(m));
    const client = new ReaderClient(channel.port1 as unknown as ClientPort);
    const requests = readerMaskRequests({ client: () => client, summary });
    const tick = () => new Promise((r) => setTimeout(r, 10));
    return { requests, reader: channel.port2, fromClient, tick, close: () => channel.port1.close() };
  }
  const V1 = [{ key: 'k1', done: 1, total: 4, found: ['0/00000'] }];

  it('UT-W169 1. a countProgress は count の onProgress に 1 回届き、count は undefined で解決する', async () => {
    const s = setup();
    const got: unknown[] = [];
    const count = s.requests.count(countArgs, { signal: new AbortController().signal, onProgress: (p) => got.push(p) });
    await s.tick();
    const id = s.fromClient[0]!.id;
    s.reader.postMessage({ t: 'countProgress', id, volumes: V1 });
    s.reader.postMessage({ t: 'res', id, ok: true, value: undefined });
    expect(await count).toBeUndefined();
    expect(got).toEqual([{ volumes: V1 }]);
    s.close();
  });

  it('UT-W169 2. b preview の signal の中断で cancel を送り、ABORTED で拒否する', async () => {
    const s = setup();
    const ac = new AbortController();
    const preview = s.requests.preview(previewArgs(P), ac.signal);
    await s.tick();
    const id = s.fromClient[0]!.id;
    ac.abort();
    await expect(preview).rejects.toMatchObject({ code: 'ABORTED' });
    await s.tick();
    expect(s.fromClient.filter((m) => m.t === 'cancel')).toEqual([{ t: 'cancel', id }]);
    s.close();
  });

  it('UT-W169 3. c 要約が null と、要約に無い地点は正距円筒の段 3 の始まり 96 で直す', async () => {
    for (const [summary, pano] of [
      [() => null, P],
      [() => SUMMARY, '9/00042'],
    ] as const) {
      const s = setup(summary);
      const preview = s.requests.preview(previewArgs(pano), new AbortController().signal);
      await s.tick();
      const id = s.fromClient[0]!.id;
      s.reader.postMessage({ t: 'res', id, ok: true, value: [{ region: 2, mime: 'image/jpeg', bytes: bytes(2) }] });
      expect((await preview).tiles.map((t) => t.index)).toEqual([98]);
      s.close();
    }
  });
});

describe('UT-W192 誤りのコードと口の形: ProtocolError の形でない誤りは INTERNAL で、Error は message・それ以外は文字列にし、params の無い誤りは空の params', () => {
  it('UT-W192 errorCode と toProtocolError', () => {
    expect([errorCode({ code: 'X' }), errorCode(new Error('e')), errorCode(null), errorCode({ code: 1 }), errorCode('ABORTED')]).toEqual(['X', 'INTERNAL', 'INTERNAL', 'INTERNAL', 'INTERNAL']);
    expect(toProtocolError({ code: 'X', params: { a: 1 } })).toEqual({ code: 'X', params: { a: 1 } });
    expect(toProtocolError({ code: 'X' })).toEqual({ code: 'X', params: {} });
    expect(toProtocolError(new Error('boom'))).toEqual({ code: 'INTERNAL', params: { message: 'boom' } });
    expect(toProtocolError('text')).toEqual({ code: 'INTERNAL', params: { message: 'text' } });
    expect(toProtocolError(null)).toEqual({ code: 'INTERNAL', params: { message: 'null' } });
  });
});

describe('UT-1067 cloudPreview は maskCloudPreview を current と signal で頼んで応答をそのまま返し、口の無い間の既定は MASK_SERVICE_UNAVAILABLE で拒否する', () => {
  it('UT-1067 1. request の引数と返す値', async () => {
    const f = fakeClient();
    const requests = readerMaskRequests({ client: () => f.client, summary: () => SUMMARY });
    const signal = new AbortController().signal;
    const args = { volumes: [] };
    const pending = requests.cloudPreview(args, signal);
    await Promise.resolve();
    expect(f.calls.map((c) => c.args)).toEqual([['maskCloudPreview', args, 'current', { signal }]]);
    const value = { paints: [], invalid: ['x'] };
    f.calls[0]!.resolve(value);
    expect(await pending).toBe(value);
  });

  it('UT-1067 2. 読み取りプロセスが無い・口の無い間は MASK_SERVICE_UNAVAILABLE', async () => {
    const requests = readerMaskRequests({ client: () => null, summary: () => SUMMARY });
    await expect(requests.cloudPreview({ volumes: [] }, new AbortController().signal)).rejects.toMatchObject({ code: 'MASK_SERVICE_UNAVAILABLE' });
    const { unavailableEditPorts } = await import('../../../src/renderer/services/edit-ports.ts');
    await expect(unavailableEditPorts().requests.cloudPreview({ volumes: [] }, new AbortController().signal)).rejects.toMatchObject({ code: 'MASK_SERVICE_UNAVAILABLE' });
  });
});
