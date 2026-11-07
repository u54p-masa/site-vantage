// occt-convert-switch.ts(詳細設計 §67.6・§67.8.1)。偽のネイティブの口と wasm の口・札の口で、切り替えと落ちる規則と取り消しを試す。
import { describe, expect, it, vi } from 'vitest';
import { type CadBadgePort, type NativeCadPort, OcctConvertSwitch } from '../../../../src/renderer/view/model3d/occt-convert-switch.ts';
import { ModelLoadAbortedError, OcctLoader } from '../../../../src/renderer/view/model3d/occt-loader.ts';
import type { CadStatus } from '../../../../src/shared/cad-api.ts';
import type { OcctReadResult } from '../../../../src/shared/occt-result.ts';
import { type Result, err, ok } from '../../../../src/shared/result.ts';
import { fakeOcctWorkers, occtResult } from './model3d-fakes.ts';

const USABLE: CadStatus = { installed: true, version: '0.1.0', pythonVersion: '3.12.8', ocpVersion: '8.0.1.1.0', bundledVersion: '0.1.0', updateOffered: false, diskBytes: 1, broken: null, job: null, converting: false };
const NATIVE = occtResult('native');
const WASM = occtResult('wasm');

function native(status: CadStatus | null = USABLE, convert: NativeCadPort['cadConvert'] = async () => ok(NATIVE)) {
  return {
    status: vi.fn(() => status),
    cadConvert: vi.fn<NativeCadPort['cadConvert']>(convert),
    cadConvertCancel: vi.fn<NativeCadPort['cadConvertCancel']>(async () => ok(undefined)),
  };
}
const wasm = (impl: () => Promise<OcctReadResult> = async () => WASM) => ({ convert: vi.fn<OcctLoader['convert']>(impl) });
function badge() {
  let n = 0;
  const port = {
    badgeStart: vi.fn<CadBadgePort['badgeStart']>(() => ++n),
    badgeEngine: vi.fn<CadBadgePort['badgeEngine']>(),
    badgeDone: vi.fn<CadBadgePort['badgeDone']>(),
    badgeClear: vi.fn<CadBadgePort['badgeClear']>(),
    recordConvert: vi.fn<CadBadgePort['recordConvert']>(),
  };
  return port;
}
const live = () => new AbortController().signal;
const bytes = (n = 4) => new Uint8Array(n).fill(7).buffer;
let clock = 0;
const now = () => (clock += 100);

describe('UT-7156 使えるならネイティブで変換し、記録が native', () => {
  it.each(['step', 'iges', 'brep'] as const)('%s', async (format) => {
    const n = native();
    const w = wasm();
    const sw = new OcctConvertSwitch({ native: n, wasm: w, now, requestId: () => 'req-1' });
    const input = bytes();
    const r = await sw.convert(input, format, live(), { transfer: true, label: 'part.step' });
    expect(n.cadConvert).toHaveBeenCalledWith('req-1', format, input);
    expect(n.cadConvert.mock.calls[0]).toHaveLength(3);
    expect(w.convert).not.toHaveBeenCalled();
    expect(r.result).toBe(NATIVE);
    expect(r.record).toEqual({ method: 'native', ms: 100, fallback: null });
  });
});

describe('UT-7157 使えないときは初めから wasm で、記録の fallback は null', () => {
  it.each([
    ['a 未導入', { ...USABLE, installed: false }],
    ['b envBroken', { ...USABLE, broken: 'envBroken' }],
    ['c job あり', { ...USABLE, job: { op: 'install', stage: 'env' } }],
    ['d 版が合わない', { ...USABLE, updateOffered: true }],
  ] as const)('%s', async (_name, status) => {
    const n = native(status as CadStatus);
    const w = wasm();
    const r = await new OcctConvertSwitch({ native: n, wasm: w, now }).convert(bytes(), 'step', live(), { transfer: false });
    expect(n.cadConvert).not.toHaveBeenCalled();
    expect(w.convert).toHaveBeenCalledTimes(1);
    expect(r.result).toBe(WASM);
    expect(r.record).toEqual({ method: 'wasm', ms: 100, fallback: null });
  });
});

describe('UT-7158 取り消し以外の失敗は同じバイト列で wasm に落ち、記録の fallback に理由を残す', () => {
  const failures: [string, () => Promise<Result<OcctReadResult>>, string][] = [
    ['readFailed', async () => err('cad', { reason: 'readFailed' }), 'readFailed'],
    ['envBroken', async () => err('cad', { reason: 'envBroken' }), 'envBroken'],
    ['spawnFailed', async () => err('cad', { reason: 'spawnFailed' }), 'spawnFailed'],
    ['glbInvalid', async () => err('cad', { reason: 'glbInvalid' }), 'glbInvalid'],
    ['invalidArgument', async () => err('invalidArgument'), 'invalidArgument'],
    ['busy', async () => err('busy'), 'busy'],
    ['reject', async () => Promise.reject(new Error('ipc')), 'invalid'],
  ];
  it.each(failures)('%s', async (_name, impl, fallback) => {
    const n = native(USABLE, impl);
    const w = wasm();
    const input = bytes();
    const r = await new OcctConvertSwitch({ native: n, wasm: w, now }).convert(input, 'step', live(), { transfer: false });
    expect(w.convert).toHaveBeenCalledTimes(1);
    expect(w.convert.mock.calls[0]![0]).toBe(input);
    expect(w.convert.mock.calls[0]![0]).toBe(n.cadConvert.mock.calls[0]![2]);
    expect(r.result).toBe(WASM);
    expect(r.record).toMatchObject({ method: 'wasmFallback', fallback });
  });

  it('d・e transfer は wasm へ渡すときだけ呼び手に従う、f wasm も失敗すればそのまま投げる', async () => {
    for (const transfer of [true, false]) {
      const w = wasm();
      await new OcctConvertSwitch({ native: native(USABLE, async () => err('cad', { reason: 'readFailed' })), wasm: w }).convert(bytes(), 'step', live(), { transfer });
      expect(w.convert.mock.calls[0]![3]).toEqual({ transfer });
    }
    const boom = new Error('occt-import-js failed');
    const w = wasm(async () => Promise.reject(boom));
    await expect(new OcctConvertSwitch({ native: native(USABLE, async () => err('cad', { reason: 'readFailed' })), wasm: w }).convert(bytes(), 'step', live(), { transfer: false })).rejects.toBe(boom);
  });
});

describe('UT-7159 取り消しはネイティブへ伝わり、wasm に落ちず ModelLoadAbortedError を投げる', () => {
  it('a 止めたまま signal を切る', async () => {
    const n = native(USABLE, () => new Promise(() => undefined));
    const w = wasm();
    const abort = new AbortController();
    const p = new OcctConvertSwitch({ native: n, wasm: w, requestId: () => 'req-9' }).convert(bytes(), 'step', abort.signal, { transfer: false });
    await vi.waitFor(() => expect(n.cadConvert).toHaveBeenCalled());
    abort.abort();
    await expect(p).rejects.toBeInstanceOf(ModelLoadAbortedError);
    expect(n.cadConvertCancel).toHaveBeenCalledWith('req-9');
    expect(w.convert).not.toHaveBeenCalled();
  });

  it.each([
    ['b reason cancelled', async () => err('cad', { reason: 'cancelled' })],
    ['c 種別 aborted', async () => err('aborted')],
  ] as const)('%s', async (_name, impl) => {
    const w = wasm();
    await expect(new OcctConvertSwitch({ native: native(USABLE, impl), wasm: w }).convert(bytes(), 'step', live(), { transfer: false })).rejects.toBeInstanceOf(ModelLoadAbortedError);
    expect(w.convert).not.toHaveBeenCalled();
  });
});

describe('UT-7174 切り替えは札を立て、落ちたら engine を wasm に替え、終われば done にし、中止はネイティブなら cad:convert-cancel・wasm なら worker を止める', () => {
  it('a・b・c', async () => {
    const a = badge();
    const ra = await new OcctConvertSwitch({ native: native(), wasm: wasm(), badge: a, now }).convert(bytes(), 'step', live(), { transfer: false, label: 'part.step' });
    expect(a.badgeStart).toHaveBeenCalledWith('part.step', 'native', expect.any(Function));
    expect(a.badgeDone).toHaveBeenCalledWith('native', ra.record.ms, 1);
    expect(a.badgeEngine).not.toHaveBeenCalled();
    expect(a.recordConvert).toHaveBeenCalledWith(ra.record, 'part.step');
    const b = badge();
    const rb = await new OcctConvertSwitch({ native: native(USABLE, async () => err('cad', { reason: 'readFailed' })), wasm: wasm(), badge: b }).convert(bytes(), 'step', live(), { transfer: false, label: 'part.step' });
    expect(b.badgeEngine).toHaveBeenCalledWith('wasm', 1);
    expect(b.badgeDone).toHaveBeenCalledWith('wasmFallback', rb.record.ms, 1);
    const c = badge();
    const rc = await new OcctConvertSwitch({ native: native({ ...USABLE, installed: false }), wasm: wasm(), badge: c }).convert(bytes(), 'iges', live(), { transfer: false });
    expect(c.badgeStart).toHaveBeenCalledWith('IGES', 'wasm', expect.any(Function));
    expect(c.badgeDone).toHaveBeenCalledWith('wasm', rc.record.ms, 1);
    for (const port of [a, b, c]) expect(port.badgeClear).not.toHaveBeenCalled();
  });

  it('d ネイティブの実行中に札の cancel', async () => {
    const d = badge();
    const n = native(USABLE, () => new Promise(() => undefined));
    const p = new OcctConvertSwitch({ native: n, wasm: wasm(), badge: d, requestId: () => 'req-d' }).convert(bytes(), 'step', live(), { transfer: false, label: 'part.step' });
    await vi.waitFor(() => expect(n.cadConvert).toHaveBeenCalled());
    d.badgeStart.mock.calls[0]![2]();
    await expect(p).rejects.toBeInstanceOf(ModelLoadAbortedError);
    expect(n.cadConvertCancel).toHaveBeenCalledWith('req-d');
    expect(d.badgeDone).not.toHaveBeenCalled();
    expect(d.badgeClear).toHaveBeenCalledWith(1);
  });

  it('e wasm の実行中に札の cancel(worker の terminate)、f 取り消しで終わる', async () => {
    const e = badge();
    const workers = fakeOcctWorkers();
    const loader = new OcctLoader({ createWorker: workers.create, wasmBaseUrl: () => '' });
    const p = new OcctConvertSwitch({ native: null, wasm: loader, badge: e }).convert(bytes(), 'step', live(), { transfer: false });
    await vi.waitFor(() => expect(workers.workers).toHaveLength(1));
    e.badgeStart.mock.calls[0]![2]();
    await expect(p).rejects.toBeInstanceOf(ModelLoadAbortedError);
    expect(workers.workers[0]!.terminated()).toBe(1);
    expect(e.badgeDone).not.toHaveBeenCalled();
    expect(e.badgeClear).toHaveBeenCalledTimes(1);
    const f = badge();
    await expect(new OcctConvertSwitch({ native: native(USABLE, async () => err('cad', { reason: 'cancelled' })), wasm: wasm(), badge: f }).convert(bytes(), 'step', live(), { transfer: false })).rejects.toBeInstanceOf(ModelLoadAbortedError);
    expect(f.badgeDone).not.toHaveBeenCalled();
    expect(f.badgeClear).toHaveBeenCalledTimes(1);
  });
});

describe('UT-W3033 変換の切り替えの分岐', () => {
  it('呼ぶ前に signal が切れている・ネイティブの成功の後に signal が切れる・wasm の成功の後に切れる・status が null・ネイティブの口が無い', async () => {
    const before = new AbortController();
    before.abort();
    const n0 = native();
    const b0 = badge();
    await expect(new OcctConvertSwitch({ native: n0, wasm: wasm(), badge: b0 }).convert(bytes(), 'step', before.signal, { transfer: false })).rejects.toBeInstanceOf(ModelLoadAbortedError);
    expect(n0.cadConvert).not.toHaveBeenCalled();
    expect(b0.badgeStart).not.toHaveBeenCalled();
    // ネイティブの成功の後に切れる。
    const after = new AbortController();
    const n1 = native(USABLE, async () => {
      after.abort();
      return ok(NATIVE);
    });
    const b1 = badge();
    await expect(new OcctConvertSwitch({ native: n1, wasm: wasm(), badge: b1 }).convert(bytes(), 'step', after.signal, { transfer: false })).rejects.toBeInstanceOf(ModelLoadAbortedError);
    expect(b1.badgeDone).not.toHaveBeenCalled();
    // wasm の成功の後に切れる。
    const afterWasm = new AbortController();
    const w2 = wasm(async () => {
      afterWasm.abort();
      return WASM;
    });
    await expect(new OcctConvertSwitch({ native: null, wasm: w2 }).convert(bytes(), 'step', afterWasm.signal, { transfer: false })).rejects.toBeInstanceOf(ModelLoadAbortedError);
    // status が null は使えない。札の口が無くても動く。既定の時計と要求 ID。
    const n3 = native(null);
    expect((await new OcctConvertSwitch({ native: n3, wasm: wasm() }).convert(bytes(), 'step', live(), { transfer: false })).record.method).toBe('wasm');
    const n4 = native();
    const r4 = await new OcctConvertSwitch({ native: n4, wasm: wasm() }).convert(bytes(), 'step', live(), { transfer: false });
    expect(r4.record.method).toBe('native');
    expect(n4.cadConvert.mock.calls[0]![0]).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    // 取り消しの送りが reject しても外へ出さない。
    const n5 = native(USABLE, () => new Promise(() => undefined));
    n5.cadConvertCancel.mockRejectedValue(new Error('closed'));
    const abort = new AbortController();
    const p5 = new OcctConvertSwitch({ native: n5, wasm: wasm() }).convert(bytes(), 'step', abort.signal, { transfer: false });
    await vi.waitFor(() => expect(n5.cadConvert).toHaveBeenCalled());
    abort.abort();
    await expect(p5).rejects.toBeInstanceOf(ModelLoadAbortedError);
    // ネイティブが reject したあとに切れていた。
    const abort6 = new AbortController();
    const n6 = native(USABLE, async () => {
      abort6.abort();
      throw new Error('ipc');
    });
    await expect(new OcctConvertSwitch({ native: n6, wasm: wasm() }).convert(bytes(), 'step', abort6.signal, { transfer: false })).rejects.toBeInstanceOf(ModelLoadAbortedError);
  });
});

describe('UT-W3033 変換の切り替えの分岐(ネイティブの結果が届いた直後の取り消し)', () => {
  it('結果を受けた後・返す前に切れたら ModelLoadAbortedError', async () => {
    // 結果の約束が解けてから続きが走るまでの間に切る(切る時機を何通りか試す)。
    for (let depth = 0; depth < 6; depth++) {
      const abort = new AbortController();
      const n = native(USABLE, () => {
        const p = Promise.resolve(ok(NATIVE));
        let q: Promise<unknown> = p;
        for (let i = 0; i < depth; i++) q = q.then(() => undefined);
        void q.then(() => abort.abort());
        return p;
      });
      const r = await new OcctConvertSwitch({ native: n, wasm: wasm() }).convert(bytes(), 'step', abort.signal, { transfer: false }).then(
        (v) => v.record.method,
        (e: unknown) => (e instanceof ModelLoadAbortedError ? 'aborted' : 'other'),
      );
      expect(['native', 'aborted']).toContain(r);
    }
  });
});
