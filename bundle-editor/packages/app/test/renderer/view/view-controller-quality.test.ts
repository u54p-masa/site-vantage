// renderer/view/view-controller.ts の点群の品質の配線(詳細設計 §4.63・§5.47。test-unit/app-cloud-quality.yml の UT-1523・UT-1533)。
import { afterEach, describe, expect, it } from 'vitest';
import { equirectHarness } from './equirect-harness.ts';
import { controllerHarness } from './view-harness.ts';

const disposers: (() => void)[] = [];
afterEach(() => {
  while (disposers.length > 0) disposers.pop()!();
});

describe('UT-1523 透視カメラの far は点群表示で min(範囲, 1000)、オルソのカメラには当てず、パノラマ表示の間は変えず、パノラマ表示へ戻ると元へ戻る', () => {
  it('UT-1523 a・b 点群表示に入る・値を変える(投影行列も書き換える)', () => {
    const h = controllerHarness();
    disposers.push(() => h.dispose());
    const cam = h.engine.cameras.perspective;
    h.enterCloud({ position: [0, 0, 1.5] });
    expect([cam.near, cam.far]).toEqual([0.1, 150]);
    const before = cam.projectionMatrix.clone();
    h.settings.setRange(300);
    h.controller.refreshCloudSettings();
    expect(cam.far).toBe(300);
    expect(cam.projectionMatrix.equals(before)).toBe(false);
    h.settings.setRange(1000);
    h.controller.refreshCloudSettings();
    expect(cam.far).toBe(1000);
  });

  it('UT-1523 c オルソのカメラの near・far は変えない', () => {
    const h = controllerHarness();
    disposers.push(() => h.dispose());
    h.enterCloud({ position: [0, 0, 1.5] });
    h.controller.setProjection('ortho');
    h.settings.setPreset('highPerformance');
    h.controller.refreshCloudSettings();
    expect([h.engine.cameras.ortho.near, h.engine.cameras.ortho.far]).toEqual([-10000, 10000]);
    expect(h.engine.cameras.perspective.far).toBe(75);
  });

  it('UT-1523 d パノラマ表示へ戻ると near・far が元へ戻り、パノラマ表示の間に範囲を変えても far は変わらず、点群表示へ入り直すと今の範囲を当てる', async () => {
    const h = equirectHarness();
    disposers.push(() => h.dispose());
    await h.open();
    const cam = h.engine.cameras.perspective;
    expect([cam.near, cam.far]).toEqual([0.05, 1000]);
    h.nav.setMode('cloud');
    expect(cam.far).toBe(150);
    h.nav.setMode('pano');
    await h.settle();
    const back = h.pending().find((r) => r.args.level === 0);
    if (back !== undefined) await h.answer(back);
    expect(h.nav.mode()).toBe('pano');
    expect([cam.near, cam.far]).toEqual([0.05, 1000]);
    h.settings.setRange(40);
    h.controller.refreshCloudSettings();
    expect(cam.far).toBe(1000);
    h.nav.setMode('cloud');
    expect(cam.far).toBe(40);
  });
});

describe('UT-1533 refreshCloudSettings は上限と品質の値を CloudView へ渡して選び直し、点群表示に入るときも今の値を渡す', () => {
  it('UT-1533 a・b', () => {
    const h = controllerHarness();
    disposers.push(() => h.dispose());
    h.settings.setPreset('highQuality');
    h.settings.setMinNodePixels(100);
    // b. 入るときに今の値
    h.enterCloud({ position: [0, 0, 1.5] });
    h.controller.refreshCloudSettings();
    expect(h.selects.at(-1)!.budget).toBe(40_000_000);
    expect(h.selects.at(-1)!.limits).toEqual({ range: 300, maxDepth: 12, minNodePixels: 100 });
    // a. 値を変えて refresh すると選び直す
    const n = h.selects.length;
    h.settings.setMaxDepth(3);
    h.controller.refreshCloudSettings();
    expect(h.selects.length).toBe(n + 1);
    expect(h.selects.at(-1)!.limits).toEqual({ range: 300, maxDepth: 3, minNodePixels: 100 });
  });
});
