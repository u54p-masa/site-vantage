// renderer/services/cloud-view.service.ts とクロップの寿命(詳細設計 §2.16・§5.30。test-unit/app-cloud-crop.yml の UT-826)。ViewController は view-harness.ts の偽物で作る。
import { describe, expect, it } from 'vitest';
import { CloudViewService } from '../../../src/renderer/services/cloud-view.service.ts';
import { controllerHarness } from '../view/view-harness.ts';

describe('UT-826 クロップは取り消しの履歴と未保存の印に関わらず、パノラマ表示の間は箱を残して材質と CropLayer から外し、点群表示へ戻ると当て直し、bundle を閉じる・開き直す・読み取りプロセスが止まると既定へ戻す', () => {
  it('UT-826 1. a 出す・動かす・消すで履歴と未保存の印が変わらない', () => {
    const h = controllerHarness();
    h.enterCloud({ position: [0, 0, 1.5] });
    const undo = h.edit.canUndo();
    const dirty = h.project.dirty();
    h.controller.toggleCrop();
    h.cloudView.crop.set({ ...h.cloudView.crop()!, center: [1, 1, 1] });
    h.controller.toggleCrop();
    expect([h.edit.canUndo(), h.project.dirty()]).toEqual([undo, dirty]);
    h.dispose();
  });

  it('UT-826 2・3. b パノラマ表示の間は外し、c 戻ると当て直す', () => {
    const h = controllerHarness();
    h.enterCloud({ position: [0, 0, 1.5] });
    h.controller.toggleCrop();
    const box = h.cloudView.crop();
    h.controller.setMode('pano');
    expect(h.cloudView.crop()).toBe(box);
    expect(h.cloud.sharedUniforms.uCrop.value).toBe(false);
    expect(h.cropVisible.at(-1)).toBe(false);
    h.controller.setMode('cloud');
    expect(h.cloud.sharedUniforms.uCrop.value).toBe(true);
    expect(h.cloud.sharedUniforms.uCropInverse.value.elements[13]).toBeCloseTo(-2 * box!.center[1] / box!.size[1], 9);
    expect(h.cropVisible.at(-1)).toBe(true);
    h.dispose();
  });

  it('UT-826 4. d bundle を閉じる・別の bundle を開く・読み取りプロセスが止まる(要約が null になる)と既定へ戻す', () => {
    for (const next of ['close', 'reopen'] as const) {
      const h = controllerHarness();
      h.enterCloud({ position: [0, 0, 1.5] });
      h.controller.toggleCrop();
      h.controller.setProjection('ortho');
      h.controller.orient('side');
      expect([h.cloudView.projection(), h.cloudView.crop() !== null, h.cloudView.orbitRow() !== null]).toEqual(['ortho', true, true]);
      h.controller.setSummary(next === 'close' ? null : h.summary);
      expect([h.cloudView.projection(), h.cloudView.crop(), h.cloudView.orbitRow()]).toEqual(['perspective', null, null]);
      h.dispose();
    }
    const s = new CloudViewService();
    s.projection.set('ortho');
    s.reset();
    expect([s.projection(), s.crop(), s.orbitRow()]).toEqual(['perspective', null, null]);
  });
});
