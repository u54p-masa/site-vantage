// renderer/services/preview.service.ts・overlay.service.ts の捨てる時(詳細設計 §5.24・§2.12。test-unit/app-edit.yml の UT-619・UT-W166)。
import { describe, expect, it } from 'vitest';
import type { Mask2d } from '@bundle-editor/core/geometry';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import type { MaskPreviewValue } from '../../../src/renderer/services/edit-ports.ts';
import { OverlayService } from '../../../src/renderer/services/overlay.service.ts';
import { PreviewService, type PreviewTileSink } from '../../../src/renderer/services/preview.service.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import { A, B, M, v0 } from '../edit/fixtures.ts';
import { fakeRequests } from './edit-fakes.ts';

const pano = (index: number) => ({ key: `0/${String(index).padStart(5, '0')}`, dataset: 0, index, name: String(index).padStart(5, '0') });
const SUMMARY = { datasets: [{ position: 0, folder: 'ds-a', displayName: 'DS A' }], panoramas: [pano(0), pano(1)] } as unknown as BundleSummary;
const P = '0/00000';
const Q = '0/00001';
const N: Mask2d = { id: 'N', target: { dataset: 'ds-a', index: 1 }, shape: M.shape };
const tiles = (...indices: number[]): MaskPreviewValue => ({ tiles: indices.map((index) => ({ index, mime: 'image/jpeg', data: new Uint8Array([index]) })) });
const tick = () => new Promise((r) => setTimeout(r, 0));

/** 区画の差し替えを記録する偽の PanoView(区画 9 は元のタイルを持たない)。 */
function sink() {
  const log: string[] = [];
  const s: PreviewTileSink = {
    replace: (index) => log.push(`replace ${index}`),
    restore: (index) => log.push(`restore ${index}`),
    hasOriginal: (index) => index !== 9,
    remove: (index) => log.push(`remove ${index}`),
  };
  return { s, log };
}

function world() {
  const value: ProjectValue = { ...v0(), volumes: [A, { ...B, panorama: 'none' }], masks2d: [M, N] };
  const f = fakeRequests();
  const view = sink();
  const preview = new PreviewService({ requests: f.requests, value: () => value, summary: () => SUMMARY, decode: async (t) => t.index, sink: () => view.s });
  const overlay = new OverlayService({ requests: f.requests, value: () => value });
  overlay.setServiceState('ready');
  preview.setServiceState('ready');
  return { f, view, preview, overlay, value };
}

describe('UT-619 プレビューは ON の間、契機ごとに今の地点の「ぼかす」ボリュームとその地点の 2D マスクで送り、届いたタイルを差し替え、OFF で元へ戻す', () => {
  it('UT-619 1〜4', async () => {
    const w = world();
    w.preview.setPano(P);
    w.preview.setEnabled(true);
    const first = w.f.preview[0]!;
    expect(first.args.volumes.map((v) => v.id)).toEqual(['A']);
    expect(first.args.masks2d.map((m) => m.id)).toEqual(['M']);
    expect(first.args.export).toBe(w.value.export);
    first.resolve(tiles(3, 7));
    await tick();
    expect(w.view.log.splice(0)).toEqual(['replace 3', 'replace 7']);
    w.preview.refresh();
    w.f.preview[1]!.resolve(tiles(7, 9));
    await tick();
    expect(w.view.log.splice(0)).toEqual(['restore 3', 'replace 7', 'replace 9']);

    w.preview.setDragging(true);
    w.preview.refresh();
    expect(w.f.preview).toHaveLength(2);
    w.preview.setDragging(false);

    w.preview.refresh();
    w.preview.refresh();
    w.f.preview[3]!.resolve(tiles(7, 9));
    await tick();
    w.f.preview[2]!.resolve(tiles(1));
    await tick();
    expect(w.view.log.splice(0)).toEqual(['replace 7', 'replace 9']);

    w.preview.refresh();
    const pending = w.f.preview[4]!;
    w.preview.setEnabled(false);
    expect(pending.signal.aborted).toBe(true);
    expect(w.view.log.splice(0)).toEqual(['restore 7', 'remove 9']);
  });
});

describe('UT-W166 OverlayService・PreviewService は地点の移動と bundle を閉じる時に要求を取り消して持ち物を捨てる', () => {
  async function holding() {
    const w = world();
    w.overlay.panoShown(P);
    w.f.overlay[0]!.resolve({ format: 'equirect', width: 1, height: 1, volumes: [{ id: 'A', rects: [] }], invalid: [] });
    w.preview.setPano(P);
    w.preview.setEnabled(true);
    w.f.preview[0]!.resolve(tiles(3));
    await tick();
    w.overlay.valueChanged();
    w.overlay.panoShown(P);
    w.preview.refresh();
    w.view.log.length = 0;
    return w;
  }

  it('UT-W166 1. 地点の移動と bundle を閉じる時は両方の要求を取り消し、区分を捨て、差し替えを戻す', async () => {
    const a = await holding();
    a.overlay.leave();
    a.preview.setPano(Q);
    expect(a.f.overlay[a.f.overlay.length - 1]!.signal.aborted).toBe(true);
    expect(a.f.preview[1]!.signal.aborted).toBe(true);
    expect(a.overlay.layer()).toBeNull();
    expect(a.view.log).toEqual(['restore 3']);
    const before = a.f.overlay.length;
    a.overlay.panoShown(Q);
    expect(a.f.overlay).toHaveLength(before + 1);
    expect([a.f.overlay[before]!.args.pano, a.f.overlay[before]!.args.coarse]).toEqual([Q, false]);

    const b = await holding();
    b.overlay.leave();
    b.preview.reset();
    expect(b.f.overlay[b.f.overlay.length - 1]!.signal.aborted).toBe(true);
    expect(b.f.preview[1]!.signal.aborted).toBe(true);
    expect(b.overlay.layer()).toBeNull();
    expect(b.view.log).toEqual(['restore 3']);
  });

  it('UT-W166 2. 点群表示へ切り替えた後は重ね表示の要求を送らない', async () => {
    const c = await holding();
    c.overlay.leave();
    const n = c.f.overlay.length;
    c.overlay.valueChanged();
    c.overlay.dragMove([A], false);
    expect(c.f.overlay).toHaveLength(n);
  });
});
