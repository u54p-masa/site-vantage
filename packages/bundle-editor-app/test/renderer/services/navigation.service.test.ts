// renderer/services/navigation.service.ts の見せ方と平面の読み値(詳細設計 §2.18。test-unit/app-pano-equirect.yml の UT-873)。
import { describe, expect, it, vi } from 'vitest';
import { NavigationService, type PanoView, type PlaneReadout, type ViewControl, type ViewMode } from '../../../src/renderer/services/navigation.service.ts';

/** 呼び出しを記録する ViewControl の偽物(実物の口だけ)。 */
class FakeControl implements ViewControl {
  readonly calls: string[] = [];
  moveTo(key: string): void {
    this.calls.push(`moveTo:${key}`);
  }
  setMode(mode: ViewMode): void {
    this.calls.push(`setMode:${mode}`);
  }
  setPanoView(view: PanoView): void {
    this.calls.push(`setPanoView:${view}`);
  }
}

const READOUT: PlaneReadout = { zoom: 2, cursor: [1, 2], ticks: { lon: [], lat: [], top: 0, left: 0 } };

describe('UT-873 見せ方は既定が通常で reset で通常に戻り、点群表示の間も保ち、読み値は正距円筒でないとき null、切り替えは ViewControl を経て渡す', () => {
  it('UT-873 1〜4', () => {
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn(), key: vi.fn(), length: 0 };
    vi.stubGlobal('localStorage', storage);
    try {
      const nav = new NavigationService();
      const control = new FakeControl();
      nav.attach(control);
      // a
      expect([nav.panoView(), nav.planeReadout()]).toEqual(['normal', null]);
      // b
      nav.setPanoView('equirect');
      expect(nav.panoView()).toBe('equirect');
      expect(control.calls).toEqual(['setPanoView:equirect']);
      // c
      nav.setMode('cloud');
      nav.setMode('pano');
      expect(nav.panoView()).toBe('equirect');
      // d
      nav.planeReadout.set(READOUT);
      nav.setPanoView('normal');
      expect([nav.panoView(), nav.planeReadout()]).toEqual(['normal', null]);
      // e
      nav.setPanoView('equirect');
      nav.planeReadout.set(READOUT);
      nav.reset();
      expect([nav.panoView(), nav.planeReadout()]).toEqual(['normal', null]);
      // 4. localStorage を呼ばない(プロジェクトの値と未保存の印は NavigationService が持たず、触る口も無い)。
      for (const f of [storage.getItem, storage.setItem, storage.removeItem, storage.clear, storage.key]) expect(f).not.toHaveBeenCalled();
      expect(control.calls.filter((c) => c.startsWith('setPanoView'))).toEqual(['setPanoView:equirect', 'setPanoView:normal', 'setPanoView:equirect']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
