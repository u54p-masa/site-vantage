// model3d-storage.service.ts(詳細設計 §14.9.1・§14.4.3・§14.4.1)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import type { OperationStateDto, PlacementPutResult } from '../../../src/shared/model3d-api.ts';
import { formatMb } from '../../../src/renderer/services/model3d-busy.service.ts';
import { LibraryCatalogService } from '../../../src/renderer/services/library-catalog.service.ts';
import { noticeKey } from '../../../src/renderer/services/notice.service.ts';
import type { RunSteps } from '../../../src/renderer/services/model3d-storage.service.ts';
import { catalogHarness, deferred, flush, MiB, OP_UUID, openWith, placementInput, record, STATUS_A, storageHarness } from './model3d-fakes.ts';

const H = 7;
const putSteps = (h: ReturnType<typeof storageHarness>, prepare: RunSteps<PlacementPutResult>['prepare'] = []): RunSteps<PlacementPutResult> => ({
  prepare,
  publish: (opId) => h.bridge.placementPut(H, null, placementInput(), null, opId),
});
const fileStep = (bytes: number, role: 'model' | 'icon' = 'model') => ({ type: 'file' as const, area: { kind: 'placements' as const, handle: H }, role, name: role === 'icon' ? 'icon.png' : 'a.glb', bytes: new Uint8Array(bytes) });
const queries = (...states: Result<OperationStateDto>[]) => {
  let i = 0;
  return async (): Promise<Result<OperationStateDto>> => states[Math.min(i++, states.length - 1)]!;
};

describe('model3d-storage.service', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('UT-1360 run は操作 ID を作って排他を取り、準備の段を順に送り、公開を 1 回呼んで排他を解く', async () => {
    const h = storageHarness();
    const held: boolean[] = [];
    h.bridge.placementPut.mockImplementation(async (_h, id) => {
      h.log.push('placementPut');
      held.push(!h.busy.canWrite(), h.busy.acquire('save') === null);
      return ok({ id: id ?? 'n1', version: 'v1' });
    });
    let cardAtResolve: unknown = 'unset';
    const result = await h.storage.run('place', putSteps(h, [fileStep(20 * MiB), fileStep(100, 'icon')])).then((r) => {
      cardAtResolve = h.busy.card();
      return r;
    });
    expect(h.log).toEqual(['prepareBegin', 'writeChunk', 'writeChunk', 'writeFinish', 'prepareBegin', 'writeChunk', 'writeFinish', 'placementPut']);
    expect(h.bridge.writeChunk.mock.calls.map((c) => [c[1], c[2].length])).toEqual([
      [0, 16 * MiB],
      [16 * MiB, 4 * MiB],
      [0, 100],
    ]);
    const opIds = [...h.bridge.prepareBegin.mock.calls.map((c) => c[0]), h.bridge.placementPut.mock.calls[0]![4]];
    expect(new Set(opIds).size).toBe(1);
    expect(opIds[0]).toMatch(OP_UUID);
    expect(held).toEqual([true, true]);
    expect(cardAtResolve).toBeNull();
    expect(h.busy.canWrite()).toBe(true);
    expect(result).toEqual(ok({ id: 'n1', version: 'v1', value: { id: 'n1', version: 'v1' } }));
  });

  it('UT-1361 公開の応答が outcomeUnknown なら 1 秒と 3 秒の後に照会し、done なら成功にして公開を送り直さない', async () => {
    const h = storageHarness();
    h.bridge.placementPut.mockResolvedValue(err('outcomeUnknown'));
    h.bridge.opQuery.mockImplementation(queries(err('outcomeUnknown'), ok({ state: 'done', id: 'd1', version: 'dv' })));
    const p = h.storage.run('place', putSteps(h));
    await vi.advanceTimersByTimeAsync(999);
    expect(h.bridge.opQuery).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.bridge.opQuery).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2999);
    expect(h.bridge.opQuery).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.bridge.opQuery).toHaveBeenCalledTimes(2);
    expect(await p).toEqual(ok({ id: 'd1', version: 'dv', value: null }));
    expect(h.bridge.placementPut).toHaveBeenCalledTimes(1);
    expect(h.bridge.opAbort).not.toHaveBeenCalled();
  });

  it('UT-1362 照会が prepared なら同じ操作 ID で公開を送り直し、none なら失敗', async () => {
    // a. prepared → 同じ opId と同じ中身で 2 回目の公開。
    const a = storageHarness();
    let n = 0;
    a.bridge.placementPut.mockImplementation(async () => (n++ === 0 ? err('outcomeUnknown') : ok({ id: 'p1', version: 'v1' })));
    a.bridge.opQuery.mockResolvedValue(ok({ state: 'prepared' }));
    const pa = a.storage.run('place', putSteps(a));
    await vi.advanceTimersByTimeAsync(1000);
    expect((await pa).ok).toBe(true);
    const calls = a.bridge.placementPut.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(calls[0]);
    // b. none → 失敗し、一覧を書き換えない。
    const b = catalogHarness();
    await openWith(b, [record('r1')]);
    const before = b.scene.rows();
    b.bridge.placementPut.mockResolvedValue(err('outcomeUnknown'));
    b.bridge.opQuery.mockResolvedValue(ok({ state: 'none' }));
    const pb = b.catalog.place({ content: placementInput({ title: 'new' }), source: { type: 'local', name: 'a.glb', bytes: new Uint8Array(4) }, icon: null });
    await vi.advanceTimersByTimeAsync(1000);
    expect((await pb).ok).toBe(false);
    expect(b.scene.rows()).toBe(before);
    expect(b.scene.selectedId()).toBeNull();
  });

  it.each(['outcomeUnknown', 'network'] as const)('UT-1363 照会が 2 回とも %s なら失敗とし、準備を回収に任せる', async (kind) => {
    const h = storageHarness();
    h.bridge.placementPut.mockResolvedValue(err('outcomeUnknown'));
    h.bridge.opQuery.mockResolvedValue(err(kind));
    const p = h.storage.run('place', putSteps(h, [fileStep(10)]));
    await vi.advanceTimersByTimeAsync(10_000);
    const result = await p;
    expect(h.bridge.opQuery).toHaveBeenCalledTimes(2);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.kind).toBe('outcomeUnknown');
    expect(h.bridge.opAbort).not.toHaveBeenCalled();
    expect(h.busy.canWrite()).toBe(true);
  });

  it('UT-1364 準備の段の失敗は op-abort を送って失敗で終え、op-abort の失敗は捨てる', async () => {
    // a. write-chunk が noSpace。
    const a = storageHarness();
    a.bridge.writeChunk.mockResolvedValue(err('noSpace'));
    const ra = await a.storage.run('place', putSteps(a, [fileStep(10)]));
    expect(!ra.ok && ra.error.kind).toBe('noSpace');
    expect(a.bridge.opAbort.mock.calls).toEqual([[a.bridge.prepareBegin.mock.calls[0]![0]]]);
    expect(a.bridge.placementPut).not.toHaveBeenCalled();
    // b. prepare-copy が notFound。
    const b = storageHarness();
    b.bridge.prepareCopy.mockResolvedValue(err('notFound'));
    const rb = await b.storage.run('duplicate', putSteps(b, [{ type: 'copy', from: { area: 'library', itemId: 'i1', name: 'a.glb' }, role: 'model', name: 'a.glb' }]));
    expect(!rb.ok && rb.error.kind).toBe('notFound');
    expect(b.bridge.opAbort.mock.calls).toEqual([[b.bridge.prepareCopy.mock.calls[0]![0]]]);
    expect(b.bridge.placementPut).not.toHaveBeenCalled();
    // c. a で op-abort も network。知らせは元の種別だけ。
    const c = storageHarness();
    c.bridge.writeChunk.mockResolvedValue(err('noSpace'));
    c.bridge.opAbort.mockResolvedValue(err('network'));
    const rc = await c.storage.run('place', putSteps(c, [fileStep(10)]), { notify: 'app:model3d-place' });
    expect(!rc.ok && rc.error.kind).toBe('noSpace');
    expect(c.bridge.opAbort).toHaveBeenCalledTimes(1);
    expect(c.notices.notices().map((x) => x.kind)).toEqual(['noSpace']);
  });

  it('UT-1365 reauthResumable は手を保って待ち、認証の後に同じ opId で続きを送る', async () => {
    const h = storageHarness();
    let chunk = 0;
    h.bridge.writeChunk.mockImplementation(async () => (++chunk === 2 ? err('reauthResumable') : ok(undefined)));
    let ready = false;
    h.bridge.model3dStatus.mockImplementation(async () => ok({ ...STATUS_A, state: ready ? 'ready' : 'authRequired' }));
    h.bridge.model3dAuthStart.mockImplementation(async () => {
      ready = true;
      return ok(undefined);
    });
    const p = h.storage.run('place', putSteps(h, [fileStep(32 * MiB)]));
    await flush();
    await h.storage.refreshStatus();
    await flush();
    expect(h.bridge.opAbort).not.toHaveBeenCalled();
    expect(h.bridge.writeAbort).not.toHaveBeenCalled();
    expect(h.busy.canWrite()).toBe(false);
    expect(h.storage.reauthWaiting()).toBe(true);
    expect(h.notices.of('app:model3d-reauth')?.kind).toBe('reauthResumable');
    await h.storage.startAuth();
    const result = await p;
    const chunks = h.bridge.writeChunk.mock.calls.map((c) => [c[0], c[1]]);
    expect(chunks).toEqual([
      ['w1', 0],
      ['w1', 16 * MiB],
      ['w1', 16 * MiB],
    ]);
    expect(result.ok).toBe(true);
    expect(h.bridge.placementPut.mock.calls[0]![4]).toBe(h.bridge.prepareBegin.mock.calls[0]![0]);
    expect(h.storage.reauthWaiting()).toBe(false);
    expect(h.notices.of('app:model3d-reauth')).toBeNull();
  });

  it('UT-1366 公開の失敗(conflict を含む)は op-abort を送り、一覧を書き換えない', async () => {
    const h = catalogHarness();
    await openWith(h, [record('r1')]);
    h.scene.select('r1');
    const rows = h.scene.rows();
    h.bridge.placementPut.mockResolvedValue(err('conflict'));
    const placed = await h.catalog.place({ content: placementInput(), source: { type: 'local', name: 'a.glb', bytes: new Uint8Array(4) }, icon: null });
    expect(placed.ok).toBe(false);
    expect(h.bridge.opAbort).toHaveBeenCalledTimes(1);
    expect(h.scene.rows()).toBe(rows);
    expect(h.scene.selectedId()).toBe('r1');
    expect(h.loader.adopt).not.toHaveBeenCalled();
    // ライブラリ: library-put が readOnly。
    const lib = new LibraryCatalogService({ storage: h.storage, busy: h.busy, notices: h.notices });
    h.bridge.libraryList.mockResolvedValue(ok({ categories: ['c'], items: [{ id: 'i1', version: 'v', writable: true, content: { categoryName: 'c', title: 'A', fileName: 'a.glb', thumbnailFileName: null, boundingBoxOriginCorrectionType: 'none' } }], unreadable: [], hiddenCount: 0, catalogVersion: 'c1' }));
    await lib.tabOpened();
    lib.toggleSelect('i1');
    const items = lib.items();
    h.bridge.libraryPut.mockResolvedValue(err('readOnly'));
    h.bridge.opAbort.mockClear();
    const registered = await lib.register({ content: items[0]!.content, createCategory: null, model: { name: 'b.glb', bytes: new Uint8Array(3) } });
    expect(!registered.ok && registered.error.kind).toBe('readOnly');
    expect(h.bridge.opAbort).toHaveBeenCalledTimes(1);
    expect(lib.items()).toBe(items);
    expect(lib.selectedId()).toBe('i1');
  });

  it.each([
    ['network', undefined, null],
    ['rateLimited', 5000, 5],
  ] as const)('UT-1367 %s は自分ではやり直さず、待つ時間を添えて知らせる', async (kind, retryAfterMs, seconds) => {
    const h = storageHarness();
    h.notices.report('app:sites', 'network');
    h.bridge.placementPut.mockResolvedValue(err(kind, retryAfterMs === undefined ? {} : { retryAfterMs }));
    const p = h.storage.run('place', putSteps(h), { notify: 'app:model3d-place' });
    await vi.advanceTimersByTimeAsync(60_000);
    await p;
    expect(h.bridge.placementPut).toHaveBeenCalledTimes(1);
    const n = h.notices.of('app:model3d-place')!;
    expect(n.target.startsWith('app:model3d-')).toBe(true);
    expect(n.kind).toBe(kind);
    // IVION の知らせとまとまらない。
    expect(h.notices.notices()).toHaveLength(2);
    if (seconds === null) {
      expect(n.params).toBeUndefined();
      expect(noticeKey(n)).toBe('model3d.errors.network');
    } else {
      expect(n.params).toEqual({ seconds });
      expect(noticeKey(n)).toBe('model3d.errors.rateLimitedWait');
    }
  });

  it('UT-1368 塊で読み、16 MiB 以下の範囲を順に版を添えて送り、途中の conflict で継ぎ合わせない', async () => {
    const h = storageHarness();
    h.bridge.fileStat.mockResolvedValue(ok({ size: 40 * MiB, version: 'f9' }));
    const ref = { area: 'placementModel' as const, handle: H, id: 'r1', name: 'a.glb' };
    const progress: string[] = [];
    const read = await h.storage.readFile(ref, { onProgress: (done) => progress.push(formatMb(done)) });
    expect(h.bridge.fileRead.mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([
      [0, 16 * MiB, 'f9'],
      [16 * MiB, 16 * MiB, 'f9'],
      [32 * MiB, 8 * MiB, 'f9'],
    ]);
    expect(progress).toEqual(['16.0', '32.0', '40.0']);
    expect(read.ok && read.value.bytes.length).toBe(40 * MiB);
    // 2 回目の file-read が conflict。
    let i = 0;
    h.bridge.fileRead.mockImplementation(async (_r, _o, size) => (++i === 2 ? err('conflict') : ok(new Uint8Array(size))));
    const failed = await h.storage.readFile(ref);
    expect(failed).toEqual(err('conflict'));
  });

  describe('UT-W840 run の終わり方の分岐', () => {
    const cases: [string, (h: ReturnType<typeof storageHarness>) => RunSteps<PlacementPutResult>, (h: ReturnType<typeof storageHarness>) => void, boolean, string | null][] = [
      ['準備の段なし', (h) => putSteps(h), () => undefined, true, null],
      ['prepare-copy だけ', (h) => putSteps(h, [{ type: 'copy', from: { area: 'library', itemId: 'i', name: 'a.glb' }, role: 'model', name: 'a.glb' }]), () => undefined, true, null],
      ['公開が aborted', (h) => putSteps(h), (h) => h.bridge.placementPut.mockResolvedValue(err('aborted')), false, null],
      [
        '公開が例外で拒否 → 照会が done',
        (h) => ({ prepare: [], publish: () => Promise.reject(new Error('x')) }),
        (h) => h.bridge.opQuery.mockResolvedValue(ok({ state: 'done', id: 'q', version: 'qv' })),
        true,
        null,
      ],
      ['照会が none', (h) => putSteps(h), (h) => (h.bridge.placementPut.mockResolvedValue(err('outcomeUnknown')), h.bridge.opQuery.mockResolvedValue(ok({ state: 'none' }))), false, 'outcomeUnknown'],
      ['照会が失敗', (h) => putSteps(h), (h) => (h.bridge.placementPut.mockResolvedValue(err('outcomeUnknown')), h.bridge.opQuery.mockResolvedValue(err('network'))), false, 'outcomeUnknown'],
      ['公開が conflict', (h) => putSteps(h), (h) => h.bridge.placementPut.mockResolvedValue(err('conflict')), false, 'conflict'],
    ];
    it.each(cases)('%s', async (_name, steps, setup, succeeds, noticed) => {
      const h = storageHarness();
      setup(h);
      const p = h.storage.run('place', steps(h), { notify: 'app:model3d-place' });
      await vi.advanceTimersByTimeAsync(10_000);
      const result = await p;
      expect(result.ok).toBe(succeeds);
      expect(h.busy.card()).toBeNull();
      expect(h.busy.canWrite()).toBe(true);
      expect(h.notices.of('app:model3d-place')?.kind ?? null).toBe(noticed);
    });

    it('照会が prepared で送り直した公開が成功すると、公開の ID と版', async () => {
      const h = storageHarness();
      let n = 0;
      h.bridge.placementPut.mockImplementation(async () => (n++ === 0 ? err('outcomeUnknown') : ok({ id: 'x', version: 'xv' })));
      h.bridge.opQuery.mockResolvedValue(ok({ state: 'prepared' }));
      const p = h.storage.run('place', putSteps(h));
      await vi.advanceTimersByTimeAsync(1000);
      expect(await p).toEqual(ok({ id: 'x', version: 'xv', value: { id: 'x', version: 'xv' } }));
    });

    it('他の操作の途中は busy で走らない。取りやめは aborted で準備を取りやめる', async () => {
      const h = storageHarness();
      const lease = h.busy.acquire('save')!;
      expect(await h.storage.run('place', putSteps(h))).toEqual(err('busy'));
      lease.release();
      // 写しは model3d:cancel を受けたメインが aborted で返す。
      const copy = deferred<Result<void>>();
      h.bridge.prepareCopy.mockImplementation(() => copy.promise);
      h.bridge.model3dCancel.mockImplementation(async () => {
        copy.resolve(err('aborted'));
        return ok(undefined);
      });
      const p = h.storage.run('duplicate', putSteps(h, [{ type: 'copy', from: { area: 'library', itemId: 'i', name: 'a.glb' }, role: 'model', name: 'a.glb' }]), { notify: 'app:model3d-duplicate' });
      await flush();
      h.busy.abortCurrent();
      expect(await p).toEqual(err('aborted'));
      expect(h.bridge.model3dCancel).toHaveBeenCalledTimes(1);
      expect(h.bridge.opAbort).toHaveBeenCalledTimes(1);
      expect(h.bridge.placementPut).not.toHaveBeenCalled();
      expect(h.busy.canWrite()).toBe(true);
      expect(h.notices.notices()).toEqual([]);
    });
  });
});
