// model3d-backend.ts(詳細設計 §14.4)。実物の Backend でサイトを開き、保存先は MemoryStorageProvider の段 A を見張りの包みで使う。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_ERROR_KINDS, StorageError, type FileWriter, type RecordId } from '../../../src/main/model3d/storage-provider.ts';
import { CHANGE_BATCH_MS, PROGRESS_INTERVAL_MS, WRITER_TIMEOUT_MS } from '../../../src/main/model3d/model3d-backend.ts';
import { MODEL3D_CHANNELS as C, MODEL3D_EVENTS } from '../../../src/shared/model3d-api.ts';
import { useTmp } from '../helpers.ts';
import { MIB, OP, OP2, RECORD_ID, type Model3dHarness, itemInput, model3dHarness, placementInput } from './backend-harness.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const INVALID = { ok: false, error: { kind: 'invalidArgument' } };
const ABORTED = { ok: false, error: { kind: 'aborted' } };
const bytes = (n: number, fill = 1) => new Uint8Array(n).fill(fill);

/** 書き込みの手を開く(ライブラリか、開いているサイトの配置)。 */
async function begin(h: Model3dHarness, area: { kind: 'library' } | { kind: 'placements'; handle: number }, total: number, op = OP, name = 'a.glb'): Promise<string> {
  const r = await h.call(C.prepareBegin, op, area, area.kind === 'library' ? 'model' : 'model', name, total);
  if (!r.ok) throw new Error(`開けない ${JSON.stringify(r)}`);
  return r.value as string;
}
/** 開いた FileWriter(保存先の戻り)に見張りを掛ける。 */
const writerOf = async (h: Model3dHarness, index: number): Promise<FileWriter> => (await h.spies.prepare.mock.results[index]!.value) as FileWriter;

describe('UT-1302 取り回し番号は正の安全な整数で、閉じたサイトの番号は aborted', () => {
  it('形の違反・開いている番号の範囲・閉じた番号', async () => {
    const h = await model3dHarness(tmp());
    const handle = await h.open();
    expect(handle).toBe(1);
    for (const v of [0, 1.5, -1, 2 ** 53, '1']) expect(await h.call(C.placementsList, v), String(v)).toEqual(INVALID);
    expect(h.spies.listPlacements).not.toHaveBeenCalled();
    expect(await h.call(C.placementsList, handle)).toEqual({ ok: true, value: { records: [], unreadable: [] } });
    expect(h.spies.listPlacements).toHaveBeenCalledWith({ instanceUrl: 'https://x.example/iv', siteId: 7 });
    h.m.b.siteClose();
    expect(await h.call(C.placementsList, handle)).toEqual(ABORTED);
    expect(h.spies.listPlacements).toHaveBeenCalledOnce();
    // 開き直した番号は別の番号で、古い番号は aborted のまま。
    const next = await h.open(8);
    expect(next).not.toBe(handle);
    expect(await h.call(C.placementsList, handle)).toEqual(ABORTED);
    expect(h.spies.listPlacements).toHaveBeenCalledOnce();
  });
});

describe('UT-1308 書き込みの手は 8 個まで、順に送り、直前の塊の再送だけを受け、全体まで送ってから終える', () => {
  it('9 個目は invalidArgument', async () => {
    const h = await model3dHarness(tmp());
    for (let i = 0; i < 8; i++) await begin(h, { kind: 'library' }, 1, OP, `a${i}.glb`);
    expect(await h.call(C.prepareBegin, OP, { kind: 'library' }, 'model', 'a8.glb', 1)).toEqual(INVALID);
    expect(h.spies.prepare).toHaveBeenCalledTimes(8);
  });

  it('a〜h', async () => {
    const h = await model3dHarness(tmp());
    const id = await begin(h, { kind: 'library' }, 3 * MIB);
    const writer = await writerOf(h, 0);
    // 塊の中身は保存先に書かせない(手の表の判定だけを見る)。
    const write = vi.spyOn(writer, 'write').mockResolvedValue(undefined);
    // a・b
    expect(await h.call(C.writeChunk, id, 0, bytes(MIB))).toEqual({ ok: true, value: undefined });
    expect(await h.call(C.writeChunk, id, 0, bytes(MIB))).toEqual({ ok: true, value: undefined });
    // c〜e: 長さの違う offset 0・飛んだ offset・全体を超える
    expect(await h.call(C.writeChunk, id, 0, bytes(MIB - 1))).toEqual(INVALID);
    expect(await h.call(C.writeChunk, id, 2 * MIB, bytes(MIB))).toEqual(INVALID);
    expect(await h.call(C.writeChunk, id, MIB, bytes(3 * MIB))).toEqual(INVALID);
    expect(write).toHaveBeenCalledTimes(2);
    // f: 応答の前の次の塊
    let release!: () => void;
    write.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    const pending = h.call(C.writeChunk, id, MIB, bytes(MIB));
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(3));
    expect(await h.call(C.writeChunk, id, 2 * MIB, bytes(MIB))).toEqual(INVALID);
    expect(await h.call(C.writeFinish, id)).toEqual(INVALID);
    release();
    expect(await pending).toEqual({ ok: true, value: undefined });
    // g: 2 MiB までで write-finish
    expect(await h.call(C.writeFinish, id)).toEqual(INVALID);
    // h: 知らない writeId
    expect(await h.call(C.writeChunk, OP2, 0, bytes(1))).toEqual(INVALID);
    expect(await h.call(C.writeFinish, OP2)).toEqual(INVALID);
    expect(h.model3d.statsForTest().writers).toBe(1);
    // 全体まで送れば終えられる。
    const finish = vi.spyOn(writer, 'finish').mockResolvedValueOnce(null);
    expect(await h.call(C.writeChunk, id, 2 * MIB, bytes(MIB))).toEqual({ ok: true, value: undefined });
    expect(await h.call(C.writeFinish, id)).toEqual({ ok: true, value: null });
    expect(finish).toHaveBeenCalledOnce();
    expect(h.model3d.statsForTest().writers).toBe(0);
  });

  it('全体まで実物へ送った準備は確定し、照会が prepared', async () => {
    const h = await model3dHarness(tmp());
    const id = await begin(h, { kind: 'library' }, 2);
    expect((await h.call(C.writeChunk, id, 0, bytes(1))).ok).toBe(true);
    expect((await h.call(C.writeChunk, id, 1, bytes(1))).ok).toBe(true);
    expect(await h.call(C.writeFinish, id)).toEqual({ ok: true, value: null });
    expect(await h.call(C.opQuery, OP)).toEqual({ ok: true, value: { state: 'prepared' } });
  });
});

describe('UT-1309 保存先の種別は同じ名前で Result の kind へ写り、rateLimited は待つ時間を添える', () => {
  it('13 種と普通の Error', async () => {
    const h = await model3dHarness(tmp());
    expect(STORAGE_ERROR_KINDS).toHaveLength(13);
    const results: unknown[] = [];
    for (const kind of STORAGE_ERROR_KINDS) {
      h.spies.listLibrary.mockRejectedValueOnce(new StorageError(kind, kind === 'rateLimited' ? 1500 : undefined));
      const r = await h.call(C.libraryList);
      results.push(r);
      expect(r).toEqual({ ok: false, error: kind === 'rateLimited' ? { kind, retryAfterMs: 1500 } : { kind } });
    }
    h.spies.listLibrary.mockRejectedValueOnce(new Error('C:\\Users\\MARK_PATH\\model3d\\x'));
    const plain = await h.call(C.libraryList);
    results.push(plain);
    expect(plain).toMatchObject({ ok: false, error: { kind: 'invalid' } });
    expect(JSON.stringify(results)).not.toContain('MARK_PATH');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('MARK_PATH');
  });
});

describe('UT-1310 配置の手と写しはサイトを閉じる・選択が変わると切れ、ライブラリの手は残る', () => {
  it.each([
    ['a. site:close', (h: Model3dHarness): void => h.m.b.siteClose()],
    ['b. instances:select で別のインスタンス', (h: Model3dHarness): void => void h.m.b.instancesSelect(h.m.b.instancesAdd('https://y.example', 'Y').id)],
  ] as const)('%s', async (_label, close) => {
    const h = await model3dHarness(tmp());
    const handle = await h.open();
    const placement = await begin(h, { kind: 'placements', handle }, 2, OP);
    const library = await begin(h, { kind: 'library' }, 2, OP2);
    const placementAbort = vi.spyOn(await writerOf(h, 0), 'abort');
    const libraryAbort = vi.spyOn(await writerOf(h, 1), 'abort');
    let signal!: AbortSignal;
    h.spies.prepareCopy.mockImplementation((_op, _from, _role, _name, _progress, s) => {
      signal = s;
      return new Promise<void>((_resolve, reject) => s.addEventListener('abort', () => reject(new StorageError('aborted'))));
    });
    const copyOp = '7a0c6c1e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';
    const copy = h.call(C.prepareCopy, copyOp, { area: 'placementModel', handle, id: RECORD_ID, name: 'a.glb' }, 'model', 'a.glb');
    await vi.waitFor(() => expect(signal).toBeDefined());

    close(h);
    expect(placementAbort).toHaveBeenCalledOnce();
    expect(await copy).toEqual(ABORTED);
    expect(signal.aborted).toBe(true);
    expect(await h.call(C.writeChunk, placement, 0, bytes(1))).toEqual(INVALID);
    expect(libraryAbort).not.toHaveBeenCalled();
    expect(await h.call(C.writeChunk, library, 0, bytes(2))).toEqual({ ok: true, value: undefined });
    expect(await h.call(C.writeFinish, library)).toEqual({ ok: true, value: null });
    // 準備の置き場は消さない。
    expect(await h.call(C.opQuery, OP)).toEqual({ ok: true, value: { state: 'prepared' } });
    expect(h.spies.abortOperation).not.toHaveBeenCalled();
  });

  it('開く間にサイトが替われば手を捨てて aborted', async () => {
    const h = await model3dHarness(tmp());
    const handle = await h.open();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const writer: FileWriter = { write: vi.fn(async () => undefined), finish: vi.fn(async () => null), abort: vi.fn(async () => undefined) };
    h.spies.prepare.mockImplementationOnce(async () => {
      await gate;
      return writer;
    });
    const opening = h.call(C.prepareBegin, OP, { kind: 'placements', handle }, 'model', 'a.glb', 1);
    await vi.waitFor(() => expect(h.spies.prepare).toHaveBeenCalledOnce());
    h.m.b.siteClose();
    release();
    expect(await opening).toEqual(ABORTED);
    expect(writer.abort).toHaveBeenCalledOnce();
    expect(h.model3d.statsForTest().writers).toBe(0);
  });
});

describe('UT-1311 書き込みの手は最後の塊か開始から 60 秒で時間切れ', () => {
  it('a. 開いて 59,999 ms と 60,000 ms', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const h = await model3dHarness(tmp());
    const id = await begin(h, { kind: 'library' }, 10);
    const abort = vi.spyOn(await writerOf(h, 0), 'abort');
    await vi.advanceTimersByTimeAsync(WRITER_TIMEOUT_MS - 1);
    expect(abort).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(abort).toHaveBeenCalledOnce();
    expect(await h.call(C.writeChunk, id, 0, bytes(1))).toEqual(INVALID);
  });

  it('b. 塊ごとに 59,999 ms 空けても切れず、c. 最後の塊から 60,000 ms で切れる', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const h = await model3dHarness(tmp());
    const id = await begin(h, { kind: 'library' }, 10);
    const abort = vi.spyOn(await writerOf(h, 0), 'abort');
    expect((await h.call(C.writeChunk, id, 0, bytes(1))).ok).toBe(true);
    for (let i = 1; i <= 3; i++) {
      await vi.advanceTimersByTimeAsync(WRITER_TIMEOUT_MS - 1);
      expect((await h.call(C.writeChunk, id, i, bytes(1))).ok, String(i)).toBe(true);
    }
    expect(abort).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(WRITER_TIMEOUT_MS);
    expect(abort).toHaveBeenCalledOnce();
    expect(await h.call(C.writeChunk, id, 4, bytes(1))).toEqual(INVALID);
  });
});

describe('UT-1312 レンダラが落ちた・終了で全部の手を捨て、写しの取り消しは aborted', () => {
  it.each(['a. render-process-gone', 'b. dispose'])('%s は 3 つの abort を呼び、監視が止まる', async () => {
    // render-process-gone は main.ts が dispose を呼ぶ(配線は ipc.test.ts の UT-1317 で見る)。
    const h = await model3dHarness(tmp());
    const handle = await h.open();
    await begin(h, { kind: 'placements', handle }, 2, OP, 'a.glb');
    await begin(h, { kind: 'library' }, 2, OP2, 'b.glb');
    await begin(h, { kind: 'library' }, 2, '8a0c6c1e-8a7b-4c3d-9e2f-1a2b3c4d5e6f', 'c.glb');
    const aborts = await Promise.all([0, 1, 2].map(async (i) => vi.spyOn(await writerOf(h, i), 'abort')));
    let signal!: AbortSignal;
    h.spies.prepareCopy.mockImplementation((_op, _from, _role, _name, _progress, s) => {
      signal = s;
      return new Promise<void>((_resolve, reject) => s.addEventListener('abort', () => reject(new StorageError('aborted'))));
    });
    const copy = h.call(C.prepareCopy, '9a0c6c1e-8a7b-4c3d-9e2f-1a2b3c4d5e6f', { area: 'library', itemId: RECORD_ID, name: 'a.glb' }, 'model', 'a.glb');
    await vi.waitFor(() => expect(signal).toBeDefined());
    expect(h.listeners.filter((l) => !l.stopped)).toHaveLength(2);
    await h.model3d.dispose();
    for (const a of aborts) expect(a).toHaveBeenCalledOnce();
    expect(await copy).toEqual(ABORTED);
    expect(h.listeners.every((l) => l.stopped)).toBe(true);
    expect(h.model3d.statsForTest()).toMatchObject({ writers: 0, copies: 0, watches: 0 });
    expect(h.spies.abortOperation).not.toHaveBeenCalled();
    // 重ねて呼んでよく、後の開始は aborted。
    await h.model3d.dispose();
    expect(await h.call(C.prepareBegin, OP, { kind: 'library' }, 'model', 'z.glb', 1)).toEqual(ABORTED);
  });

  it('写しの途中の model3d:cancel は aborted で、書きかけを消す(偽の保存先の写し)', async () => {
    const h = await model3dHarness(tmp());
    let signal!: AbortSignal;
    h.spies.prepareCopy.mockImplementation((_op, _from, _role, _name, _progress, s) => {
      signal = s;
      return new Promise<void>((_resolve, reject) => s.addEventListener('abort', () => reject(new StorageError('aborted'))));
    });
    const copy = h.call(C.prepareCopy, OP, { area: 'library', itemId: RECORD_ID, name: 'a.glb' }, 'model', 'a.glb');
    await vi.waitFor(() => expect(signal).toBeDefined());
    expect(await h.call(C.cancel, OP)).toEqual({ ok: true, value: undefined });
    expect(await copy).toEqual(ABORTED);
    expect(h.model3d.statsForTest().copies).toBe(0);
    // 知らない操作 ID の取り消しは何もしない。
    expect(await h.call(C.cancel, OP2)).toEqual({ ok: true, value: undefined });
  });

  it('保存先が取り消しの後に成功で返しても aborted', async () => {
    const h = await model3dHarness(tmp());
    let finish!: () => void;
    h.spies.prepareCopy.mockImplementation(() => new Promise<void>((r) => (finish = r)));
    const copy = h.call(C.prepareCopy, OP, { area: 'library', itemId: RECORD_ID, name: 'a.glb' }, 'model', 'a.glb');
    await vi.waitFor(() => expect(finish).toBeDefined());
    await h.call(C.cancel, OP);
    finish();
    expect(await copy).toEqual(ABORTED);
  });
});

describe('UT-1313 写しの進みは操作ごとに 100 ms に 1 回まで', () => {
  it('10 ms ごとの進みを 2 つ同時に送る', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const h = await model3dHarness(tmp());
    h.spies.prepareCopy.mockImplementation(
      (_op, _from, _role, _name, onProgress) =>
        new Promise<void>((resolve) => {
          let done = 0;
          const timer = setInterval(() => {
            done += 10;
            onProgress(done, 1000);
            if (done >= 1000) {
              clearInterval(timer);
              resolve();
            }
          }, 10);
        }),
    );
    const a = h.call(C.prepareCopy, OP, { area: 'library', itemId: RECORD_ID, name: 'a.glb' }, 'model', 'a.glb');
    const b = h.call(C.prepareCopy, OP2, { area: 'library', itemId: RECORD_ID, name: 'b.glb' }, 'model', 'b.glb');
    await vi.advanceTimersByTimeAsync(1000);
    expect(await a).toEqual({ ok: true, value: undefined });
    expect(await b).toEqual({ ok: true, value: undefined });
    for (const op of [OP, OP2]) {
      const sent = h.sent.filter((s) => s.channel === MODEL3D_EVENTS.progress && (s.payload as { opId: string }).opId === op);
      expect(sent.length).toBeGreaterThanOrEqual(5);
      expect(sent.length).toBeLessThanOrEqual(10);
      for (let i = 1; i < sent.length; i++) {
        expect(sent[i]!.at - sent[i - 1]!.at).toBeGreaterThanOrEqual(PROGRESS_INTERVAL_MS);
        expect((sent[i]!.payload as { done: number }).done).toBeGreaterThanOrEqual((sent[i - 1]!.payload as { done: number }).done);
      }
    }
  });
});

describe('UT-1314 変更の知らせは 500 ms まとめ、配置は開いているサイトの分だけを今の handle で送る', () => {
  it('まとめと絞り込み', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const h = await model3dHarness(tmp());
    const handle = await h.open();
    const site = h.listeners.find((l) => l.target !== 'library' && !l.stopped)!;
    const library = h.listeners.find((l) => l.target === 'library')!;
    expect(site.target).toEqual({ instanceUrl: 'https://x.example/iv', siteId: 7 });
    const scope = site.target as { instanceUrl: string; siteId: number };
    const ids = (...v: string[]) => v as RecordId[];
    site.listener({ area: 'placements', scope, ids: ids('a') });
    await vi.advanceTimersByTimeAsync(100);
    site.listener({ area: 'placements', scope, ids: ids('b') });
    await vi.advanceTimersByTimeAsync(100);
    library.listener({ area: 'library', ids: ids('c') });
    await vi.advanceTimersByTimeAsync(100);
    site.listener({ area: 'placements', scope: { ...scope, siteId: 8 }, ids: ids('d') });
    await vi.advanceTimersByTimeAsync(CHANGE_BATCH_MS);
    const changed = () => h.sent.filter((s) => s.channel === MODEL3D_EVENTS.changed).map((s) => s.payload);
    expect(changed()).toEqual([
      { area: 'placements', handle, ids: ['a', 'b'] },
      { area: 'library', ids: ['c'] },
    ]);
    site.listener({ area: 'placements', scope, ids: ids('e') });
    site.listener({ area: 'placements', scope, ids: null });
    await vi.advanceTimersByTimeAsync(CHANGE_BATCH_MS);
    expect(changed().slice(2)).toEqual([{ area: 'placements', handle, ids: null }]);
  });

  it('サイトを開き直すと監視を掛け替え、閉じたサイトの分を送らない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const h = await model3dHarness(tmp());
    await h.open();
    const first = h.listeners.find((l) => l.target !== 'library')!;
    const scope = first.target as { instanceUrl: string; siteId: number };
    first.listener({ area: 'placements', scope, ids: ['a' as RecordId] });
    const second = await h.open(8);
    expect(first.stopped).toBe(true);
    const now = h.listeners.find((l) => l.target !== 'library' && !l.stopped)!;
    expect(now.target).toEqual({ instanceUrl: 'https://x.example/iv', siteId: 8 });
    now.listener({ area: 'placements', scope: now.target as typeof scope, ids: ['b' as RecordId] });
    await vi.advanceTimersByTimeAsync(CHANGE_BATCH_MS);
    expect(h.sent.map((s) => s.payload)).toEqual([{ area: 'placements', handle: second, ids: ['b'] }]);
    h.m.b.siteClose();
    now.listener({ area: 'placements', scope: now.target as typeof scope, ids: ['c' as RecordId] });
    await vi.advanceTimersByTimeAsync(CHANGE_BATCH_MS);
    expect(h.sent).toHaveLength(1);
  });
});

describe('UT-1315 回収は起動の後に裏で 1 回と、削除でファイルが残った後に呼ぶ', () => {
  it('起動の回収を待たずに status が返り、filesLeft の後にもう 1 回呼ぶ', async () => {
    let release!: () => void;
    const h = await model3dHarness(tmp(), {
      before: (spies) => {
        spies.recover.mockImplementation(() => new Promise((r) => (release = () => r({ removed: 1, completed: 0 }))));
      },
    });
    expect(h.spies.recover).toHaveBeenCalledOnce();
    expect((await h.call(C.status)).ok).toBe(true);
    const handle = await h.open();
    h.spies.removePlacement.mockResolvedValueOnce({ filesLeft: true });
    h.spies.recover.mockResolvedValueOnce({ removed: 2, completed: 0 });
    expect(await h.call(C.placementRemove, handle, RECORD_ID, 'v')).toEqual({ ok: true, value: { filesLeft: true } });
    expect(h.spies.recover).toHaveBeenCalledTimes(2);
    h.spies.removeItem.mockResolvedValueOnce({ filesLeft: false });
    expect(await h.call(C.libraryRemove, RECORD_ID, 'v')).toEqual({ ok: true, value: { filesLeft: false } });
    expect(h.spies.recover).toHaveBeenCalledTimes(2);
    release();
    await vi.waitFor(() => expect(h.model3d.statsForTest().recovered).toEqual({ runs: 2, removed: 3, completed: 0 }));
    // 回収の結果はレンダラへ送らない。
    expect(h.sent).toEqual([]);
  });

  it('回収の失敗はログにだけ残す', async () => {
    const h = await model3dHarness(tmp(), { before: (spies) => void spies.recover.mockRejectedValue(new StorageError('storageUnavailable')) });
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledWith('[site-vantage] storageFailed kind=storageUnavailable'));
    expect(h.model3d.statsForTest().recovered.runs).toBe(0);
  });
});

describe('UT-W831 Model3dBackend の手の表と知らせのまとめの分岐', () => {
  it('finish の成功・失敗・abort・時間切れの後は表から消えて時計が止まる', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const h = await model3dHarness(tmp());
    const ok = await begin(h, { kind: 'library' }, 1, OP, 'a.glb');
    await h.call(C.writeChunk, ok, 0, bytes(1));
    expect((await h.call(C.writeFinish, ok)).ok).toBe(true);
    const failing = await begin(h, { kind: 'library' }, 1, OP, 'b.glb');
    await h.call(C.writeChunk, failing, 0, bytes(1));
    vi.spyOn(await writerOf(h, 1), 'finish').mockRejectedValueOnce(new StorageError('noSpace'));
    expect(await h.call(C.writeFinish, failing)).toEqual({ ok: false, error: { kind: 'noSpace' } });
    const aborted = await begin(h, { kind: 'library' }, 1, OP, 'c.glb');
    expect(await h.call(C.writeAbort, aborted)).toEqual({ ok: true, value: undefined });
    expect(await h.call(C.writeAbort, aborted)).toEqual(INVALID);
    const timed = await begin(h, { kind: 'library' }, 1, OP, 'd.glb');
    await h.call(C.writeChunk, timed, 0, bytes(1));
    expect(h.model3d.statsForTest().writers).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(WRITER_TIMEOUT_MS);
    expect(await h.call(C.writeFinish, timed)).toEqual(INVALID);
    expect(h.model3d.statsForTest().writers).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('書き込みの失敗は手を残し、書いている間に捨てられた手は aborted', async () => {
    const h = await model3dHarness(tmp());
    const id = await begin(h, { kind: 'library' }, 2);
    const writer = await writerOf(h, 0);
    vi.spyOn(writer, 'write').mockRejectedValueOnce(new StorageError('reauthResumable'));
    expect(await h.call(C.writeChunk, id, 0, bytes(1))).toEqual({ ok: false, error: { kind: 'reauthResumable' } });
    expect(h.model3d.statsForTest().writers).toBe(1);
    let release!: () => void;
    vi.spyOn(writer, 'write').mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    const writing = h.call(C.writeChunk, id, 0, bytes(1));
    await vi.waitFor(() => expect(release).toBeDefined());
    await h.call(C.writeAbort, id);
    release();
    expect(await writing).toEqual(ABORTED);
  });

  it('変換結果の手は名前が <名前>.json のときだけ開き、配置のアイコンを拒む', async () => {
    const h = await model3dHarness(tmp());
    const handle = await h.open();
    const cond = { kind: 'absent' };
    expect(await h.call(C.convertedBegin, { area: 'library', itemId: RECORD_ID, name: 'a.step' }, 1, cond)).toEqual(INVALID);
    expect(await h.call(C.convertedBegin, { area: 'placementIcon', handle, id: RECORD_ID }, 1, cond)).toEqual(INVALID);
    expect(h.spies.writeConverted).not.toHaveBeenCalled();
    expect(await h.call(C.convertedBegin, { area: 'library', itemId: RECORD_ID, name: 'a.step.json' }, 1, { kind: 'match', version: 'v' })).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(h.spies.writeConverted).toHaveBeenCalledWith({ area: 'library', itemId: RECORD_ID, name: 'a.step.json' }, 1, { kind: 'match', version: 'v' });
  });

  it('まとめは ids の重なりを 1 つにし、null が 1 つでもあれば null。ライブラリだけでも送る', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const h = await model3dHarness(tmp());
    const library = h.listeners.find((l) => l.target === 'library')!;
    library.listener({ area: 'library', ids: ['a', 'b'] as RecordId[] });
    library.listener({ area: 'library', ids: ['b', 'c'] as RecordId[] });
    // サイトが開いていなければ配置の知らせは捨てる。
    library.listener({ area: 'placements', scope: { instanceUrl: 'https://x.example/iv', siteId: 7 }, ids: ['z'] as RecordId[] });
    await vi.advanceTimersByTimeAsync(CHANGE_BATCH_MS);
    library.listener({ area: 'library', ids: null });
    library.listener({ area: 'library', ids: ['d'] as RecordId[] });
    await vi.advanceTimersByTimeAsync(CHANGE_BATCH_MS);
    expect(h.sent.map((s) => s.payload)).toEqual([
      { area: 'library', ids: ['a', 'b', 'c'] },
      { area: 'library', ids: null },
    ]);
  });

  it('ライブラリと配置の口は保存先へ渡る(版は不透明な値のまま)', async () => {
    const h = await model3dHarness(tmp());
    const handle = await h.open();
    const put = await h.call(C.placementPut, handle, null, placementInput(), null, OP);
    expect(put.ok).toBe(true);
    const { id, version } = put.value as { id: string; version: string };
    expect((await h.call(C.placementGet, handle, id)).value).toMatchObject({ id, version });
    expect((await h.call(C.placementsList, handle)).value.records).toHaveLength(1);
    expect((await h.call(C.categoryAdd, 'c')).ok).toBe(true);
    expect((await h.call(C.categoryRename, 'c', 'd')).ok).toBe(true);
    expect((await h.call(C.categoryRemove, 'd')).ok).toBe(true);
    await h.call(C.libraryPut, null, itemInput(), null, 'c', null);
    expect(h.spies.putItem).toHaveBeenCalledWith(null, itemInput(), null, 'c', null);
    expect((await h.call(C.opAbort, OP)).ok).toBe(true);
    expect((await h.call(C.authStart)).ok).toBe(true);
    expect((await h.call(C.fileStat, { area: 'placementIcon', handle, id })).error?.kind).toBe('notFound');
  });
});
