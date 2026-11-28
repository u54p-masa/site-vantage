// 描画面の外で放す・取り消される操作(詳細設計 §4.23・§4.32.2・§4.40。test-unit/app-pointer-release.yml の UT-1950〜UT-1955)。
// 足場の releaseOutside は実物の Chromium で測った順でイベントを流す(捕まえていなければ canvas に放しが届かない)。
import { describe, expect, it, vi } from 'vitest';
import { LookState, attachLookControls } from '../../../src/renderer/view/look-controls.ts';
import { equirectHarness } from './equirect-harness.ts';
import { controllerHarness } from './view-harness.ts';

const globalWindow = (): EventTarget => (globalThis as unknown as { window: EventTarget }).window;

describe('UT-1950 パノラマ表示で canvas の外で放しても、戻ればマーカーの当たりが更新される', () => {
  it('UT-1950 1. 戻って載せると強調と吹き出しが出る', () => {
    const h = controllerHarness();
    h.setMarkerUnder('P');
    h.pointer('pointerdown', 150, 100);
    h.releaseOutside(400, 100);
    h.pointer('pointermove', 150, 100);
    expect([h.nav.hover(), h.highlighted]).toEqual([{ key: 'P', x: 150, y: 100 }, 'P']);
    h.dispose();
  });
  it('UT-1950 2. 外で放してもクリックに数えない', () => {
    const h = controllerHarness();
    const moveTo = vi.spyOn(h.controller, 'moveTo');
    h.setMarkerUnder('P');
    h.pointer('pointerdown', 150, 100);
    h.releaseOutside(400, 100);
    expect(moveTo).not.toHaveBeenCalled();
    h.dispose();
  });
  it('UT-1950 3. bundle を開く前に押して外で放しても、開いた後の当たりが止まらない', () => {
    const h = controllerHarness();
    h.controller.setSummary(null);
    h.pointer('pointerdown', 150, 100);
    h.releaseOutside(400, 100);
    h.controller.setSummary(h.summary);
    h.setMarkerUnder('P');
    h.pointer('pointermove', 150, 100);
    expect(h.highlighted).toBe('P');
    h.dispose();
  });
});

describe('UT-1951 編集のドラッグの行き先は外で放すと終わり、後の放しをクリックに数えない', () => {
  it('UT-1951 1. 多角形の道具', async () => {
    const h = equirectHarness();
    try {
      await h.open();
      h.edit.setTool('maskPolygon');
      h.pointer('pointerdown', 100, 100);
      h.releaseOutside(400, 100);
      // 外(右の枠など)で押して canvas の押した位置で放す: canvas には放しだけが届く。
      h.pointer('pointerup', 100, 100);
      expect(h.edit.placing()).toBeNull();
    } finally {
      h.dispose();
    }
  });
});

describe('UT-1952 canvas で押せば表示・道具・ボタン・bundle の有無によらずポインタを捕まえる', () => {
  it('UT-1952 1. パノラマ表示・点群表示・bundle なし', () => {
    const results: Record<string, number[]> = {};
    const h = controllerHarness();
    const press = (name: string, button = 0): void => {
      h.pointer('pointerdown', 150, 100, button);
      results[name] = [...h.canvas.captured];
      h.pointer('pointerup', 150, 100, button);
    };
    press('pano-select');
    press('pano-right', 2);
    for (const tool of ['maskPolygon', 'maskRect'] as const) {
      h.edit.setTool(tool);
      press(`pano-${tool}`);
    }
    h.edit.setTool('select');
    h.enterCloud({ position: [0, 0, 1.5] });
    press('cloud-select');
    h.controller.setSummary(null);
    press('no-bundle');
    h.dispose();
    expect(results).toEqual({ 'pano-select': [1], 'pano-right': [1], 'pano-maskPolygon': [1], 'pano-maskRect': [1], 'cloud-select': [1], 'no-bundle': [1] });
  });
  it('UT-1952 2. 正距円筒の表示', async () => {
    const h = equirectHarness();
    try {
      await h.open();
      h.nav.setPanoView('equirect');
      h.pointer('pointerdown', 100, 100);
      expect(h.canvas.captured).toEqual([1]);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-1953 見回しと平面の移動は外で放すと終わる', () => {
  it('UT-1953 1. 見回し: 放すまでは向きが変わり、放した後は変わらない', async () => {
    const h = equirectHarness();
    try {
      await h.open();
      const yaw0 = h.look.yaw;
      h.pointer('pointerdown', 100, 100);
      h.releaseOutside(400, 100);
      const yaw = h.look.yaw;
      expect(yaw).not.toBe(yaw0);
      h.pointer('pointermove', 500, 100, 0, globalWindow());
      expect(h.look.yaw).toBe(yaw);
    } finally {
      h.dispose();
    }
  });
  it('UT-1953 2. 平面の移動: 放すまでは動き、放した後は動かない', async () => {
    const h = equirectHarness();
    try {
      await h.open();
      h.nav.setPanoView('equirect');
      const ticks0 = h.nav.planeReadout()?.ticks;
      h.pointer('pointerdown', 100, 100);
      h.releaseOutside(400, 100);
      const ticks1 = h.nav.planeReadout()?.ticks;
      expect(ticks1).not.toEqual(ticks0);
      h.pointer('pointermove', 500, 100, 0, globalWindow());
      expect(h.nav.planeReadout()?.ticks).toEqual(ticks1);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-1954 正距円筒の表示の読み値のカーソルは窓の外を指さない', () => {
  it('UT-1954 1. 捕まえたまま窓の外へ出ると消え、窓の中へ戻ると出る(境目は 0 以上・幅と高さ未満)', async () => {
    const h = equirectHarness({ width: 720, height: 360 });
    const outside: [number, number][] = [[-1, 100], [720, 100], [100, -1], [100, 360]];
    try {
      await h.open();
      h.nav.setPanoView('equirect');
      // 捕まえている間の動きは canvas を target にして window へ泡立つ(偽の EventTarget は泡立たないので target を与えて window へ流す)。
      const move = (x: number, y: number): void => {
        const e = Object.assign(new Event('pointermove'), { clientX: x, clientY: y, button: 0, pointerId: 1 });
        Object.defineProperty(e, 'target', { value: h.canvas });
        globalWindow().dispatchEvent(e);
      };
      h.pointer('pointerdown', 100, 100);
      const results: [number, number, boolean][] = [];
      for (const [x, y] of outside) {
        move(100, 100);
        move(x, y);
        results.push([x, y, h.nav.planeReadout()?.cursor === null]);
      }
      expect(results).toEqual(outside.map(([x, y]) => [x, y, true]));
      for (const [x, y] of [[0, 0], [719, 359]] as const) {
        move(-1, 100);
        move(x, y);
        expect(h.nav.planeReadout()?.cursor).not.toBeNull();
      }
    } finally {
      h.dispose();
    }
  });
});

describe('UT-1955 pointercancel でも押している途中を終える', () => {
  const event = (type: string, x: number): Event => Object.assign(new Event(type), { clientX: x, clientY: 100, button: 0, pointerId: 1 });
  it('UT-1955 1. マーカーの当たりは戻り、取り消しをクリックに数えない', () => {
    const h = controllerHarness();
    const moveTo = vi.spyOn(h.controller, 'moveTo');
    h.setMarkerUnder('P');
    h.pointer('pointerdown', 150, 100);
    h.pointer('pointercancel', 150, 100);
    expect(moveTo).not.toHaveBeenCalled();
    h.pointer('pointermove', 150, 100);
    expect(h.highlighted).toBe('P');
    h.dispose();
  });
  it('UT-1955 2. 見回し', () => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    try {
      const element = Object.assign(new EventTarget(), { clientHeight: 500 });
      const state = new LookState();
      const detach = attachLookControls(element as unknown as HTMLElement, state, () => true, () => undefined);
      element.dispatchEvent(event('pointerdown', 100));
      win.dispatchEvent(event('pointercancel', 100));
      win.dispatchEvent(event('pointermove', 300));
      expect(state.yaw).toBe(0);
      detach();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('UT-1955 3. 平面の移動', async () => {
    const h = equirectHarness();
    try {
      await h.open();
      h.nav.setPanoView('equirect');
      h.pointer('pointerdown', 100, 100);
      h.pointer('pointercancel', 100, 100);
      globalWindow().dispatchEvent(event('pointercancel', 100));
      const ticks = h.nav.planeReadout()?.ticks;
      globalWindow().dispatchEvent(event('pointermove', 300));
      expect(h.nav.planeReadout()?.ticks).toEqual(ticks);
    } finally {
      h.dispose();
    }
  });
});
