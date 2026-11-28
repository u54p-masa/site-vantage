// occt-loader.ts の待ち行列と取り消し(詳細設計 §14.5.2)。Worker は偽で、作った数・terminate・postMessage の transfer を数える。
import { describe, expect, it } from 'vitest';
import { Group } from 'three';
import { ModelLoader } from '../../../../src/renderer/view/model3d/model-loader.ts';
import { OcctLoader, isModelLoadAborted } from '../../../../src/renderer/view/model3d/occt-loader.ts';
import { OcctConvertSwitch } from '../../../../src/renderer/view/model3d/occt-convert-switch.ts';
import { IfcLoader } from '../../../../src/renderer/view/model3d/ifc-loader.ts';
import { UrdfLoader } from '../../../../src/renderer/view/model3d/urdf-loader.ts';
import { bytesOf, fakeIfcApi, fakeOcctWorkers, occtResult } from './model3d-fakes.ts';

const WASM = 'app://site-vantage/wasm/occt/';
const live = () => new AbortController().signal;
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const fakes = fakeOcctWorkers();
  const loader = new OcctLoader({ createWorker: fakes.create, wasmBaseUrl: () => WASM });
  return { ...fakes, loader };
}

describe('occt-loader', () => {
  it('UT-1436 STEP の変換は worker を 1 本ずつ動かし、終わるたびに terminate する', async () => {
    const { loader, workers, alive } = setup();
    const order: string[] = [];
    const formats = ['step', 'iges', 'brep'] as const;
    const promises = formats.map((f) => loader.convert(bytesOf(f), f, live(), { transfer: true }).then((r) => order.push(r.meshes[0]!.name!)));
    for (let i = 0; i < 3; i++) {
      // 1. 同時に存在する worker はいつも 1 つ以下
      expect(alive()).toBe(1);
      expect(workers).toHaveLength(i + 1);
      const w = workers[i]!;
      // 4. wasmBaseUrl
      expect(w.posted[0]!.message.wasmBaseUrl).toBe(WASM);
      expect(w.posted[0]!.message.format).toBe(formats[i]);
      w.reply({ success: true, result: occtResult(formats[i]) });
      // 2. 応答のたびに terminate
      expect(w.terminated()).toBe(1);
      await flush();
    }
    await Promise.all(promises);
    expect(workers).toHaveLength(3);
    expect(alive()).toBe(0);
    // 3. 頼んだ順
    expect(order).toEqual(['step', 'iges', 'brep']);
  });

  it('UT-1436 既定の wasm の場所は document.baseURI から wasm/occt/', async () => {
    const g = globalThis as { document?: unknown };
    const previous = g.document;
    g.document = { baseURI: 'app://site-vantage/index.html' };
    try {
      const fakes = fakeOcctWorkers();
      const loader = new OcctLoader({ createWorker: fakes.create });
      const p = loader.convert(bytesOf('s'), 'step', live(), { transfer: false });
      expect(fakes.workers[0]!.posted[0]!.message.wasmBaseUrl).toBe(WASM);
      fakes.workers[0]!.reply({ success: true, result: occtResult() });
      await p;
    } finally {
      g.document = previous;
    }
  });

  it('UT-1437 待ちの取り消しは列から外し、変換中の取り消しは terminate して aborted', async () => {
    const { loader, workers } = setup();
    const p = new AbortController();
    const q = new AbortController();
    const P = loader.convert(bytesOf('p'), 'step', p.signal, { transfer: true });
    const Q = loader.convert(bytesOf('q'), 'step', q.signal, { transfer: true });
    const R = loader.convert(bytesOf('r'), 'step', live(), { transfer: true });
    expect(workers).toHaveLength(1);
    // 1. Q は worker を作らずに aborted
    q.abort();
    await expect(Q).rejects.toSatisfy(isModelLoadAborted);
    expect(workers).toHaveLength(1);
    // 2. 変換中の P は terminate されて aborted
    p.abort();
    await expect(P).rejects.toSatisfy(isModelLoadAborted);
    expect(workers[0]!.terminated()).toBe(1);
    // 3. その後に R の worker が作られて変換される
    expect(workers).toHaveLength(2);
    expect(new TextDecoder().decode(workers[1]!.posted[0]!.message.buffer)).toBe('r');
    workers[1]!.reply({ success: true, result: occtResult('r') });
    expect((await R).meshes[0]!.name).toBe('r');
    // 取り消した P の worker が後から応答しても何も起きない
    workers[0]!.reply({ success: true, result: occtResult('late') });
  });

  it('UT-1438 worker の失敗はその変換だけを失敗にして次へ進む', async () => {
    const { loader, workers } = setup();
    const a = loader.convert(bytesOf('a'), 'step', live(), { transfer: true });
    const b = loader.convert(bytesOf('b'), 'iges', live(), { transfer: true });
    workers[0]!.crash('wasm out of memory');
    await expect(a).rejects.toThrow('wasm out of memory');
    expect(workers[0]!.terminated()).toBe(1);
    workers[1]!.reply({ success: true, result: occtResult('b') });
    expect((await b).meshes[0]!.name).toBe('b');
    // 解析の失敗の応答と、文の無い error
    const c = loader.convert(bytesOf('c'), 'step', live(), { transfer: true });
    workers[2]!.reply({ success: false, error: 'occt-import-js failed to parse the STEP file.' });
    await expect(c).rejects.toThrow('failed to parse the STEP file');
    const d = loader.convert(bytesOf('d'), 'brep', live(), { transfer: true });
    workers[3]!.crash();
    await expect(d).rejects.toThrow('BREP worker failed.');
  });

  it('UT-1439 バイト列を worker へ transfer するか写すかは呼び手が決める', async () => {
    const { loader, workers } = setup();
    // a. 写す指定
    const copied = bytesOf('ISO-10303-21;');
    const a = loader.convert(copied, 'step', live(), { transfer: false });
    expect(workers[0]!.posted[0]!.transfer).not.toContain(copied);
    expect(workers[0]!.posted[0]!.message.buffer).not.toBe(copied);
    workers[0]!.reply({ success: true, result: occtResult() });
    await a;
    expect(copied.byteLength).toBe(13);
    // b. transfer の指定
    const moved = bytesOf('ISO-10303-21;');
    const b = loader.convert(moved, 'step', live(), { transfer: true });
    expect(workers[1]!.posted[0]!.transfer).toContain(moved);
    workers[1]!.reply({ success: true, result: occtResult() });
    await b;
    // model-loader の入口から: 既定は写し、transfer: true で元のバイト列
    const fakes = fakeOcctWorkers();
    const model = new ModelLoader({ ifc: new IfcLoader(fakeIfcApi()), occt: new OcctConvertSwitch({ native: null, wasm: new OcctLoader({ createWorker: fakes.create, wasmBaseUrl: () => WASM }) }), urdf: new UrdfLoader() });
    const viaCopy = bytesOf('s');
    const l1 = model.load('stp', viaCopy, live());
    await flush();
    expect(fakes.workers[0]!.posted[0]!.transfer).not.toContain(viaCopy);
    fakes.workers[0]!.reply({ success: true, result: occtResult() });
    expect((await l1).root).toBeInstanceOf(Group);
    const viaMove = bytesOf('s');
    const l2 = model.load('stp', viaMove, live(), { transfer: true });
    await flush();
    expect(fakes.workers[1]!.posted[0]!.transfer).toContain(viaMove);
    fakes.workers[1]!.reply({ success: true, result: occtResult() });
    await l2;
  });

  it('UT-W861 occt-loader の待ち行列の分岐', async () => {
    const { loader, workers, alive } = setup();
    // 切れた signal はすぐ aborted で worker を作らない
    await expect(loader.convert(bytesOf('x'), 'step', AbortSignal.abort(), { transfer: true })).rejects.toSatisfy(isModelLoadAborted);
    expect(workers).toHaveLength(0);
    // 空の列で頼む → すぐ worker
    const c1 = new AbortController();
    const first = loader.convert(bytesOf('1'), 'step', c1.signal, { transfer: true });
    expect(workers).toHaveLength(1);
    // 列があるときに頼む → 待つ
    const c2 = new AbortController();
    const last = loader.convert(bytesOf('2'), 'step', c2.signal, { transfer: true });
    expect(workers).toHaveLength(1);
    workers[0]!.reply({ success: true, result: occtResult() });
    await first;
    // 応答の後の取り消しは何もしない
    c1.abort();
    expect(workers).toHaveLength(2);
    expect(workers[1]!.terminated()).toBe(0);
    // 最後の変換の取り消し → 列が空になり worker が無い
    c2.abort();
    await expect(last).rejects.toSatisfy(isModelLoadAborted);
    expect(alive()).toBe(0);
    expect(workers).toHaveLength(2);
    // dispose は待ち・変換中を aborted にする
    const d1 = loader.convert(bytesOf('3'), 'step', live(), { transfer: true });
    const d2 = loader.convert(bytesOf('4'), 'step', live(), { transfer: true });
    loader.dispose();
    await expect(d1).rejects.toSatisfy(isModelLoadAborted);
    await expect(d2).rejects.toSatisfy(isModelLoadAborted);
    expect(alive()).toBe(0);
  });
});
