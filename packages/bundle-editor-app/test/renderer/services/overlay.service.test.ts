// renderer/services/overlay.service.ts(詳細設計 §5.22・§2.12・§4.49.4。test-unit/app-edit.yml の UT-617・UT-669・UT-672・UT-673、per-volume-settings.yml の UT-1112)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Volume } from '@bundle-editor/core/geometry';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import type { MaskOverlayValue } from '../../../src/renderer/services/edit-ports.ts';
import { OverlayService } from '../../../src/renderer/services/overlay.service.ts';
import { A, B, v0 } from '../edit/fixtures.ts';
import { aborted, fakeRequests } from './edit-fakes.ts';

const result = (ids: string[], invalid: string[] = []): MaskOverlayValue => ({
  format: 'equirect',
  width: 2048,
  height: 1024,
  volumes: ids.map((id) => ({ id, rects: [{ face: 0, x: 0, y: 0, width: 1, height: 1, classes: new Uint8Array([1]) }] })),
  invalid,
});

function world() {
  let value: ProjectValue = v0();
  const f = fakeRequests();
  const overlay = new OverlayService({ requests: f.requests, value: () => value });
  overlay.setServiceState('ready');
  return { f, overlay, set: (v: ProjectValue) => (value = v), get: () => value };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('UT-617 重ね表示は精密の要求を世代つきで送り、ドラッグの間は 100 ms おき・応答待ちでないときだけ粗い要求を送り、古い世代と ABORTED は捨てる', () => {
  it('UT-617 1. 最下段の表示の後に精密で 1 回、形・高さ・パノラマへの処理の変更でだけ送る', () => {
    const w = world();
    w.overlay.panoShown('P');
    expect(w.f.overlay.map((r) => [r.args.pano, r.args.level, r.args.coarse])).toEqual([['P', 2, false]]);
    const change = (patch: Partial<Volume>) => {
      w.set({ ...w.get(), volumes: [{ ...(w.get().volumes[0] as Volume), ...patch }, B] });
      w.overlay.valueChanged();
    };
    change({ zTop: 3 });
    change({ panorama: { method: 'none', strengthDeg: 1, fillColor: '#808080' } });
    change({ name: '別' });
    change({ pointCloud: { method: 'mosaic', strengthCm: 5, fillColor: '#808080' } });
    expect(w.f.overlay).toHaveLength(3);
  });

  it('UT-617 2. ドラッグの粗い要求は 0・100・200・300 ms の 4 回、応答が無ければ 1 回、自己交差の下書きは送らない', async () => {
    for (const respond of [true, false]) {
      const w = world();
      w.overlay.panoShown('P');
      w.f.overlay[0]!.resolve(result(['A']));
      await vi.advanceTimersByTimeAsync(0);
      const coarseAt: number[] = [];
      const start = Date.now();
      for (let t = 0; t <= 350; t += 10) {
        const before = w.f.overlay.length;
        w.overlay.dragMove([A, B], false);
        if (w.f.overlay.length > before) {
          coarseAt.push(t);
          const req = w.f.overlay[w.f.overlay.length - 1]!;
          expect([req.args.level, req.args.coarse]).toEqual([0, true]);
          if (respond) setTimeout(() => req.resolve(result(['A'])), 30);
        }
        await vi.advanceTimersByTimeAsync(10);
      }
      expect(Date.now() - start).toBeGreaterThanOrEqual(350);
      expect(coarseAt).toEqual(respond ? [0, 100, 200, 300] : [0]);
    }
    const d = world();
    d.overlay.panoShown('P');
    d.f.overlay[0]!.resolve(result(['A']));
    await vi.advanceTimersByTimeAsync(0);
    d.overlay.dragMove([A, B], true);
    expect(d.f.overlay).toHaveLength(1);
  });

  it('UT-617 3. 古い世代は捨て、ABORTED は層を変えず、失敗は層を消して理由を出し、正規化できなかったボリュームは描かない', async () => {
    const w = world();
    w.overlay.panoShown('P');
    w.overlay.panoShown('P');
    w.f.overlay[1]!.resolve(result(['A', 'B'], ['B']));
    await vi.advanceTimersByTimeAsync(0);
    w.f.overlay[0]!.resolve(result(['X']));
    await vi.advanceTimersByTimeAsync(0);
    expect(w.overlay.layer()?.generation).toBe(2);
    expect(w.overlay.layer()?.value.volumes.map((v) => v.id)).toEqual(['A']);
    const layer = w.overlay.layer();
    w.overlay.panoShown('P');
    w.f.overlay[2]!.reject(aborted);
    await vi.advanceTimersByTimeAsync(0);
    expect(w.overlay.layer()).toBe(layer);
    w.overlay.panoShown('P');
    w.f.overlay[3]!.reject({ code: 'NVR_FORMAT', params: { entry: 'd0/pano/00000.nvr' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.overlay.layer()).toBeNull();
    expect(w.overlay.error()?.code).toBe('NVR_FORMAT');
  });
});

describe('UT-669 重ね表示のエラーは地点が替わると消え(移動中の印を経ずに panoShown だけが来ても)、同じ地点を求め直すだけでは残る', () => {
  it('UT-669 1・2', async () => {
    const w = world();
    w.overlay.panoShown('P');
    w.f.overlay[0]!.reject({ code: 'NVR_FORMAT', params: { entry: 'd0/pano/00000.nvr' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.overlay.error()?.code).toBe('NVR_FORMAT');
    // 1. 同じ地点の panoShown(ヘルパーの ready への戻りなど)では消さない(次の応答まで残す)。
    w.overlay.panoShown('P');
    expect(w.overlay.error()?.code).toBe('NVR_FORMAT');
    // 2. leave を経ずに別の地点の panoShown が来たら、応答を待たずに消す。
    w.overlay.panoShown('Q');
    expect(w.overlay.error()).toBeNull();
    expect(w.f.overlay.map((r) => r.args.pano)).toEqual(['P', 'P', 'Q']);
  });
});

describe('UT-672 重ね表示の失敗の応答が古い世代で届いたときは捨て、層・error・応答待ちの印を変えない', () => {
  it('UT-672 1. 世代 2 の層を描いた後に世代 1 が失敗しても、層は世代 2 のまま・error は null', async () => {
    const w = world();
    w.overlay.panoShown('P');
    w.overlay.panoShown('P');
    w.f.overlay[1]!.resolve(result(['A']));
    await vi.advanceTimersByTimeAsync(0);
    const layer = w.overlay.layer();
    expect(layer?.generation).toBe(2);
    w.f.overlay[0]!.reject({ code: 'NVR_FORMAT', params: { entry: 'd0/pano/00000.nvr' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.overlay.layer()).toBe(layer);
    expect(w.overlay.error()).toBeNull();
  });

  it('UT-672 2. 世代 2 を待つ間に世代 1 が失敗しても、層・error は null のままで、応答待ちが続くのでドラッグの粗い要求を送らない', async () => {
    const w = world();
    w.overlay.panoShown('P');
    w.overlay.panoShown('P');
    w.f.overlay[0]!.reject({ code: 'NVR_FORMAT', params: { entry: 'd0/pano/00000.nvr' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.overlay.layer()).toBeNull();
    expect(w.overlay.error()).toBeNull();
    w.overlay.dragMove([A, B], false);
    expect(w.f.overlay.map((r) => [r.args.level, r.args.coarse])).toEqual([
      [2, false],
      [2, false],
    ]);
  });
});

describe('UT-673 重ね表示は、地点を表示した後に値が無くなって値の変更が来ても要求を送らず、層・error を変えない', () => {
  it('UT-673 1〜3. 値が null の valueChanged は何も変えず、同じ形の値に戻しても送らず、形を変えたら精密で 1 回送る', async () => {
    let value: ProjectValue | null = v0();
    const f = fakeRequests();
    const overlay = new OverlayService({ requests: f.requests, value: () => value });
    overlay.setServiceState('ready');
    overlay.panoShown('P');
    f.overlay[0]!.resolve(result(['A']));
    await vi.advanceTimersByTimeAsync(0);
    const layer = overlay.layer();
    expect(layer).not.toBeNull();
    // 1. 値が無い(#pano は非 null のまま)。
    value = null;
    expect(() => overlay.valueChanged()).not.toThrow();
    expect(f.overlay).toHaveLength(1);
    expect(overlay.layer()).toBe(layer);
    expect(overlay.error()).toBeNull();
    // 2. 同じ形の値に戻す。
    value = v0();
    overlay.valueChanged();
    expect(f.overlay).toHaveLength(1);
    // 3. 形を変える。
    value = { ...v0(), volumes: [{ ...A, zTop: 3 }, B] };
    overlay.valueChanged();
    expect(f.overlay.map((r) => [r.args.level, r.args.coarse])).toEqual([
      [2, false],
      [2, false],
    ]);
  });
});

describe('UT-1112 重ね表示はパノラマへの処理が「無し」とそれ以外の間で変わったときだけ求め直し、「無し」以外の方式どうし・強さ・色・点群への処理では求め直さない', () => {
  it('UT-1112 1', () => {
    const w = world();
    w.overlay.panoShown('P');
    const pano = (method: 'gaussian' | 'mosaic' | 'fill' | 'none', strengthDeg = 1, fillColor = '#808080') => ({ panorama: { method, strengthDeg, fillColor } });
    const change = (patch: Partial<Volume>) => {
      w.set({ ...w.get(), volumes: [{ ...(w.get().volumes[0] as Volume), ...patch }, B] });
      w.overlay.valueChanged();
      return w.f.overlay.length;
    };
    expect([
      change(pano('mosaic')),
      change(pano('mosaic', 2.5)),
      change(pano('fill', 2.5, '#ff0000')),
      change(pano('none', 2.5, '#ff0000')),
      change(pano('none', 1)),
      change(pano('gaussian')),
      change({ pointCloud: { method: 'fill', strengthCm: 12, fillColor: 'average' } }),
    ]).toEqual([1, 1, 1, 2, 2, 3, 3]);
  });
});
