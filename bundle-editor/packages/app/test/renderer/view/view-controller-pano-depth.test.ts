// ViewController の地点の深度(詳細設計 §5.55。test-unit/app-pano-depth-occlusion.yml の UT-1848)。足場は equirect-harness.ts。
import { Texture } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReaderClient } from '../../../src/renderer/services/reader-client.service.ts';
import { EditLayer } from '../../../src/renderer/view/edit-layer.ts';
import type { PanoDepth } from '../../../src/renderer/view/pano-depth.ts';
import type { PanoDepthImage } from '../../../src/shared/protocol.ts';
import { v0 } from '../edit/fixtures.ts';
import { equirectHarness, pano, summaryOf } from './equirect-harness.ts';

vi.mock('../../../src/renderer/view/edit-icons.ts', () => ({ iconTexture: () => new Texture() }));

const summary = summaryOf([pano('P', [1, 0, 0, 0], 0), pano('Q', [1, 0, 0, 0], 1)]);
const IMAGE: PanoDepthImage = { format: 'equirect', width: 2, height: 1, values: new Float32Array([1, 2]) };

afterEach(() => vi.restoreAllMocks());

function setup(options: Parameters<typeof equirectHarness>[0] = { summary }) {
  const depths = vi.spyOn(EditLayer.prototype, 'setPanoDepth');
  const h = equirectHarness(options);
  /** 透視の編集の層へ渡した深度の最後(平面の層は渡されない)。 */
  const last = (): PanoDepth | null | undefined => depths.mock.lastCall?.[0];
  const reqs = () => h.sent.filter((r) => r.op === 'panoDepth');
  return { h, last, reqs, depths };
}

describe('UT-1848 ViewController は地点の表示後に panoDepth を求めて渡し、移動と点群表示で捨て、古い応答を使わない', () => {
  it('UT-1848 1 応答で渡し、点群表示で切る。優先度は markers', async () => {
    const request = vi.spyOn(ReaderClient.prototype, 'request');
    const { h, last, reqs } = setup();
    try {
      await h.open();
      expect(h.sent.filter((r) => r.op === 'panoDepth').map((r) => r.args.pano)).toEqual(['0/P']);
      expect(request.mock.calls.filter((c) => c[0] === 'panoDepth').map((c) => c[2])).toEqual(['markers']);
      expect(last() ?? null).toBeNull();
      await h.respond(reqs()[0]!.id, IMAGE);
      expect(last()).toMatchObject({ image: IMAGE, position: expect.any(Array), quaternion: [1, 0, 0, 0] });
      h.controller.setMode('cloud');
      await h.settle();
      expect(last()).toBeNull();
    } finally {
      h.dispose();
    }
  });
  it('UT-1848 2 応答前に移ると前の地点の応答を使わず、null の応答は切れたまま、移った先の応答を使う', async () => {
    const { h, last, reqs } = setup();
    try {
      await h.open();
      const old = reqs()[0]!;
      h.controller.moveTo('0/Q', { fade: false });
      await h.settle();
      await h.answer(h.pending().find((r) => r.args.pano === '0/Q' && r.args.level === 0)!);
      await h.respond(old.id, IMAGE);
      expect(last() ?? null).toBeNull();
      const toQ = reqs().find((r) => r.args.pano === '0/Q')!;
      await h.respond(toQ.id, null);
      expect(last() ?? null).toBeNull();
      h.controller.moveTo('0/P', { fade: false });
      await h.settle();
      await h.answer(h.pending().find((r) => r.args.pano === '0/P' && r.args.level === 0)!);
      await h.respond(reqs().at(-1)!.id, IMAGE);
      expect(last()).toMatchObject({ image: IMAGE });
      h.controller.moveTo('0/Q', { fade: false });
      await h.settle();
      await h.answer(h.pending().find((r) => r.args.pano === '0/Q' && r.args.level === 0)!);
      expect(last()).toBeNull();
    } finally {
      h.dispose();
    }
  });
  it('UT-1848 3 τ はプロジェクトの export.occlusion.toleranceM(無ければ既定の値)', async () => {
    const spy = vi.spyOn(EditLayer.prototype, 'setPanoTolerance');
    const value = { ...v0(), export: { occlusion: { toleranceM: 0.9 } } };
    const a = setup({ summary, value });
    a.h.controller.refreshEdit();
    expect(spy.mock.lastCall).toEqual([0.9]);
    a.h.dispose();
    const b = setup({ summary, value: { ...v0(), export: {} } });
    b.h.controller.refreshEdit();
    expect(spy.mock.lastCall).toEqual([0.1]);
    b.h.dispose();
  });
});
