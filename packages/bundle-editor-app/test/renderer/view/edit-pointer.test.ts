// renderer/view/edit-pointer.ts(詳細設計 §2.11・§4.27・§4.32.2。test-unit/app-edit.yml の UT-W165、app-edit-branches.yml の UT-W191、app-edit-draft.yml の UT-W220、
// app-cloud-camera.yml の UT-782・UT-W264、app-vertical-volume.yml の UT-1203)。UT-W165・UT-W191 は修飾キーなし・書き出し中でない・クロップのハンドルに当たらない前提。
import { describe, expect, it, vi } from 'vitest';
import { CLICK_PX } from '../../../src/renderer/edit/placement.ts';
import type { EditTool } from '../../../src/renderer/services/edit-store.service.ts';
import { EditPointer, type PointerModifiers, type PointerTarget } from '../../../src/renderer/view/edit-pointer.ts';

function world(tool: EditTool, onHandle: boolean, placing = false, options: { readonly onCrop?: boolean; readonly readOnly?: boolean } = {}) {
  const log: string[] = [];
  const target = (name: string): PointerTarget => ({
    down: (_x, _y, b) => log.push(`${name}.down ${b}`),
    move: () => log.push(`${name}.move`),
    up: () => log.push(`${name}.up`),
  });
  const pointer = new EditPointer({
    tool: () => tool,
    readOnly: () => options.readOnly === true,
    placing: () => placing,
    hitsHandle: () => onHandle,
    handle: target('handle'),
    rect: { ...target('rect'), up: (_x: number, _y: number, click: boolean) => log.push(`rect.up ${click}`) },
    polygonClick: () => log.push('polygon.click'),
    selectClick: () => log.push('select.click'),
    look: target('look'),
    hitsCrop: () => options.onCrop === true,
    crop: target('crop'),
  });
  return { pointer, log };
}

describe('UT-W165 EditPointer はハンドル → 置く道具 → 視点の操作の順に振り分け、置いている途中はハンドルより置く道具を先にし、多角形の道具では 5 px 以上の左ドラッグを視点に回す', () => {
  it('UT-W165 1. ハンドル・矩形の道具の左右・選ぶ道具', () => {
    const a = world('volumeRect', true);
    a.pointer.down(0, 0, 0);
    expect(a.log).toEqual(['handle.down 0']);
    const b = world('volumeRect', false);
    b.pointer.down(0, 0, 0);
    b.pointer.up(0, 0);
    b.pointer.down(0, 0, 2);
    expect(b.log).toEqual(['rect.down 0', 'rect.up true', 'look.down 2']);
    const d = world('select', false);
    d.pointer.down(0, 0, 0);
    expect(d.log).toEqual(['look.down 0']);
  });

  it('UT-W165 2. 多角形の道具の 4.9 px は頂点を足し、5 px は視点の操作だけ', () => {
    for (const [dx, click] of [
      [4.9, true],
      [5, false],
    ] as const) {
      const c = world('volumePolygon', false);
      c.pointer.down(0, 0, 0);
      c.pointer.move(dx, 0);
      c.pointer.up(dx, 0);
      expect(c.log.includes('polygon.click')).toBe(click);
      expect(c.log[0]).toBe('look.down 0');
    }
  });

  it('UT-W165 3. 置いている途中(矩形の armed・多角形の頂点 1 個以上)はハンドルの上でも置く道具へ渡す', () => {
    const r = world('volumeRect', true, true);
    r.pointer.down(0, 0, 0);
    r.pointer.up(0, 0);
    expect(r.log).toEqual(['rect.down 0', 'rect.up true']);
    const p = world('maskPolygon', true, true);
    p.pointer.down(0, 0, 0);
    p.pointer.up(0, 0);
    expect(p.log).toEqual(['look.down 0', 'look.up', 'polygon.click']);
  });
});

describe('UT-W191 EditPointer は押していない間の動き・離しを捨て、ハンドルと矩形の道具の動き・離しはそれぞれへ渡し(矩形の離しにはクリックかを添える)、選ぶ道具は 5 px 未満の離しだけを選ぶクリックにする', () => {
  it('UT-W191 1. 押していない間の move・up は何も渡さない', () => {
    const a = world('select', false);
    a.pointer.move(1, 1);
    a.pointer.up(1, 1);
    expect([a.log, a.pointer.route]).toEqual([[], null]);
  });

  it('UT-W191 2. ハンドルと矩形の道具は押す・動かす・離すを同じ行き先へ渡す', () => {
    const h = world('select', true);
    h.pointer.down(0, 0, 0);
    expect(h.pointer.route).toBe('handle');
    h.pointer.move(3, 0);
    h.pointer.up(3, 0);
    expect(h.log).toEqual(['handle.down 0', 'handle.move', 'handle.up']);
    const r = world('maskRect', false);
    r.pointer.down(0, 0, 0);
    r.pointer.move(3, 0);
    r.pointer.up(3, 0);
    expect(r.log).toEqual(['rect.down 0', 'rect.move', 'rect.up true']);
  });

  it('UT-W191 3. 選ぶ道具の 4.9 px は選ぶクリック、5 px は視点の操作だけ', () => {
    for (const [dx, click] of [
      [4.9, true],
      [5, false],
    ] as const) {
      const s = world('select', false);
      s.pointer.down(0, 0, 0);
      s.pointer.move(dx, 0);
      s.pointer.up(dx, 0);
      expect(s.log).toEqual(click ? ['look.down 0', 'look.move', 'look.up', 'select.click'] : ['look.down 0', 'look.move', 'look.up']);
    }
  });

  it('UT-W191 4. 矩形の離しに添えるクリックかは 4.9 px が真、5 px が偽', () => {
    for (const [dx, click] of [
      [4.9, true],
      [5, false],
    ] as const) {
      const r = world('volumeRect', false);
      r.pointer.down(0, 0, 0);
      r.pointer.move(dx, 0);
      r.pointer.up(dx, 0);
      expect(r.log.at(-1)).toBe(`rect.up ${click}`);
    }
  });
});

describe('UT-W220 クリックの閾値は placement.ts の 1 つの定数を矩形・多角形・選ぶの全道具で共有する', () => {
  it('UT-W220 1. 定数は 5', () => {
    expect(CLICK_PX).toBe(5);
  });

  it('UT-W220 2. 定数を 8 に差し替えると、どの道具も 7.9 px がクリック・8 px がドラッグ', async () => {
    vi.resetModules();
    vi.doMock('../../../src/renderer/edit/placement.ts', async (importOriginal) => ({ ...(await importOriginal<object>()), CLICK_PX: 8 }));
    try {
      const { EditPointer: Mocked } = await import('../../../src/renderer/view/edit-pointer.ts');
      const run = (tool: EditTool, dx: number): string[] => {
        const log: string[] = [];
        const t = (name: string): PointerTarget => ({ down: () => log.push(`${name}.down`), move: () => log.push(`${name}.move`), up: () => log.push(`${name}.up`) });
        const p = new Mocked({
          tool: () => tool,
          readOnly: () => false,
          hitsCrop: () => false,
          crop: t('crop'),
          placing: () => false,
          hitsHandle: () => false,
          handle: t('handle'),
          rect: { ...t('rect'), up: (_x: number, _y: number, click: boolean) => log.push(`rect.up ${click}`) },
          polygonClick: () => log.push('polygon.click'),
          selectClick: () => log.push('select.click'),
          look: t('look'),
        });
        p.down(0, 0, 0);
        p.move(dx, 0);
        p.up(dx, 0);
        return log;
      };
      expect(run('volumeRect', 7.9).at(-1)).toBe('rect.up true');
      expect(run('volumeRect', 8).at(-1)).toBe('rect.up false');
      expect(run('volumePolygon', 7.9).includes('polygon.click')).toBe(true);
      expect(run('volumePolygon', 8)).toEqual(['look.down', 'look.move', 'look.up']);
      expect(run('select', 7.9).includes('select.click')).toBe(true);
      expect(run('select', 8)).toEqual(['look.down', 'look.move', 'look.up']);
    } finally {
      vi.doUnmock('../../../src/renderer/edit/placement.ts');
      vi.resetModules();
    }
  });
});

/** 押して離した時の行き先(押す前の route ではなく、押した直後の route)。 */
function routeOf(tool: EditTool, onHandle: boolean, mods: PointerModifiers, options: { readonly onCrop?: boolean; readonly readOnly?: boolean } = {}, button = 0) {
  const w = world(tool, onHandle, false, options);
  w.pointer.down(0, 0, button, mods);
  const route = w.pointer.route;
  w.pointer.up(0, 0);
  return { route, log: w.log };
}

describe('UT-782 EditPointer は Shift・Ctrl の左を視点の操作に、Alt の左を矩形の道具のときだけ視点の操作にし、選ぶ道具ではクロップのハンドルを受け、書き出し中は編集の行き先だけを外す', () => {
  it('UT-782 1. a・b・c 修飾キー', () => {
    expect(['shift', 'ctrl', 'alt'].map((m) => routeOf('select', true, { [m]: true }).route)).toEqual(['look', 'look', 'handle']);
    expect([{}, { alt: true }, { shift: true }].map((m) => routeOf('volumeRect', false, m).route)).toEqual(['rect', 'look', 'look']);
    expect([{ alt: true }, { shift: true }].map((m) => routeOf('maskPolygon', false, m).route)).toEqual(['polygon', 'look']);
  });

  it('UT-782 2. d・e クロップのハンドル', () => {
    expect((['select', 'volumeRect', 'volumePolygon'] as const).map((t) => routeOf(t, false, {}, { onCrop: true }).route)).toEqual(['crop', 'rect', 'polygon']);
    expect(routeOf('select', true, {}, { onCrop: true }).route).toBe('handle');
  });

  it('UT-782 3. f 書き出し中', () => {
    const a = routeOf('select', true, {}, { readOnly: true });
    expect(a.route).toBe('look');
    expect(a.log).toEqual(['look.down 0', 'look.up']);
    expect(routeOf('select', false, {}, { onCrop: true, readOnly: true }).route).toBe('crop');
    expect(routeOf('volumeRect', false, {}, { readOnly: true }).route).toBe('look');
  });

  it('UT-782 4. crop の行き先は押す・動かす・離すがクロップの口だけへ届く', () => {
    const w = world('select', false, false, { onCrop: true });
    w.pointer.down(0, 0, 0);
    w.pointer.move(10, 0);
    w.pointer.up(10, 0);
    expect(w.log).toEqual(['crop.down 0', 'crop.move', 'crop.up']);
  });
});

describe('UT-W264 EditPointer の修飾キーとクロップの残りの枝: Ctrl の矩形の道具、Alt の選ぶ道具のハンドル、書き出し中の多角形、右と中のボタン', () => {
  it('UT-W264 1. a・b', () => {
    expect(routeOf('volumeRect', false, { ctrl: true }).route).toBe('look');
    expect(routeOf('select', true, { alt: true }).route).toBe('handle');
  });

  it('UT-W264 2. c 書き出し中の多角形は look で、多角形のクリックを出さない', () => {
    const c = routeOf('volumePolygon', false, {}, { readOnly: true });
    expect(c.route).toBe('look');
    expect(c.log).not.toContain('polygon.click');
  });

  it('UT-W264 3. d 右と中はハンドルの上でも look・e 修飾キーの引数を省くと修飾キーなしと同じ', () => {
    for (const button of [1, 2]) expect(routeOf('select', true, {}, { onCrop: true }, button).route).toBe('look');
    for (const tool of ['select', 'volumeRect', 'maskPolygon'] as const) {
      const w = world(tool, false);
      w.pointer.down(0, 0, 0);
      expect(w.pointer.route).toBe(routeOf(tool, false, {}).route);
    }
  });
});

// ---- 垂直のボリューム(詳細設計 §4.56。単体試験仕様 test-unit/app-vertical-volume.yml の UT-1203) ----

describe('UT-1203 ポインタの振り分けは volumeVertical を矩形の押し方にし、Alt は見回し', () => {
  it('UT-1203 1', () => {
    const a = world('volumeVertical', false);
    a.pointer.down(10, 10, 0);
    expect(a.pointer.route).toBe('rect');
    const b = world('volumeVertical', false);
    b.pointer.down(10, 10, 0, { alt: true });
    expect(b.pointer.route).toBe('look');
  });
});
