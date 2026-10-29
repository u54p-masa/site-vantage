// renderer/view/look-controls.ts の LookState(機能設計 §2.9。test-unit/app-renderer.yml の UT-499)。DOM なしで呼ぶ。
import { describe, expect, it, vi } from 'vitest';
import { LookState, attachLookControls } from '../../../src/renderer/view/look-controls.ts';

describe('UT-499 見回しの上下は ±85° に、画角は 30°〜100°(既定 75°)に留め、右へのドラッグで水平の向きの角が増える', () => {
  it('UT-499 a〜d', () => {
    const s = new LookState();
    expect(s.fov).toBe(75);
    expect([84.9, 85, 85.1, 90, -85, -90].map((p) => s.setPitch(p))).toEqual([84.9, 85, 85, 85, -85, -85]);
    expect([30, 29.9, 100, 100.1, 10].map((f) => s.setFov(f))).toEqual([30, 30, 100, 100, 30]);
    const d = new LookState();
    d.setYaw(0);
    d.drag(50, 0, 500);
    expect(d.yaw).toBeGreaterThan(0);
    expect(d.yaw).toBeLessThan(180);
  });
});

// attachLookControls の DOM の配線。要素と window は Node の実物の EventTarget(口は addEventListener・removeEventListener・dispatchEvent だけ)で、
// 要素には実物の HTMLElement の clientHeight だけを足す。事象は実物の Event に PointerEvent・WheelEvent の使う値を足す。
type LookElement = EventTarget & Pick<HTMLElement, 'clientHeight'>;

function pointer(type: string, button: number, x: number, y: number): Event {
  return Object.assign(new Event(type), { button, clientX: x, clientY: y } satisfies Pick<PointerEvent, 'button' | 'clientX' | 'clientY'>);
}

function wheel(deltaY: number): Event {
  return Object.assign(new Event('wheel', { cancelable: true }), { deltaY } satisfies Pick<WheelEvent, 'deltaY'>);
}

describe('UT-508 見回しの操作は表示中の左ボタンのドラッグとホイールだけを受け、離す・表示が切り替わる・解除の後は向きと画角を変えない', () => {
  it('UT-508 a〜g', () => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    try {
      const element: LookElement = Object.assign(new EventTarget(), { clientHeight: 500 });
      const state = new LookState();
      let active = true;
      let changes = 0;
      const detach = attachLookControls(element as unknown as HTMLElement, state, () => active, () => changes++);
      const snapshot = () => ({ yaw: state.yaw, pitch: state.pitch, fov: state.fov, changes });
      const results: Record<string, ReturnType<typeof snapshot>> = {};
      // a. 左ボタンで (100, 100) から (150, 120) へ。1 px あたり 75 / 500 = 0.15°
      element.dispatchEvent(pointer('pointerdown', 0, 100, 100));
      win.dispatchEvent(pointer('pointermove', 0, 150, 120));
      results['a'] = snapshot();
      // e. 離した後に動かす
      win.dispatchEvent(pointer('pointerup', 0, 150, 120));
      win.dispatchEvent(pointer('pointermove', 0, 200, 120));
      results['e'] = snapshot();
      // b. 右ボタンで押して動かす
      element.dispatchEvent(pointer('pointerdown', 2, 100, 100));
      win.dispatchEvent(pointer('pointermove', 2, 300, 100));
      results['b'] = snapshot();
      // d. 左ボタンで押した後に表示が切り替わってから動かす
      element.dispatchEvent(pointer('pointerdown', 0, 100, 100));
      active = false;
      win.dispatchEvent(pointer('pointermove', 0, 300, 100));
      results['d'] = snapshot();
      // c. 表示中でないときの押す・ホイール
      win.dispatchEvent(pointer('pointerup', 0, 0, 0));
      element.dispatchEvent(pointer('pointerdown', 0, 100, 100));
      active = true;
      win.dispatchEvent(pointer('pointermove', 0, 300, 100));
      active = false;
      const inactiveWheel = wheel(100);
      element.dispatchEvent(inactiveWheel);
      results['c'] = snapshot();
      // f. 表示中のホイール(deltaY 100 で画角 +5°)
      active = true;
      const activeWheel = wheel(100);
      element.dispatchEvent(activeWheel);
      results['f'] = snapshot();
      // g. 解除の後
      detach();
      element.dispatchEvent(pointer('pointerdown', 0, 100, 100));
      win.dispatchEvent(pointer('pointermove', 0, 300, 300));
      element.dispatchEvent(wheel(-100));
      results['g'] = snapshot();

      expect(results['a']!.yaw).toBeCloseTo(7.5, 9);
      expect(results['a']!.pitch).toBeCloseTo(3, 9);
      expect(results['a']!.fov).toBe(75);
      expect(results['a']!.changes).toBe(1);
      for (const k of ['e', 'b', 'd', 'c']) expect(results[k]).toEqual(results['a']);
      expect(inactiveWheel.defaultPrevented).toBe(false);
      expect(results['f']).toEqual({ ...results['a']!, fov: 80, changes: 2 });
      expect(activeWheel.defaultPrevented).toBe(true);
      expect(results['g']).toEqual(results['f']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
