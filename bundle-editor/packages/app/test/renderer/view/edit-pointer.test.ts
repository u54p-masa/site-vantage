// renderer/view/edit-pointer.ts(詳細設計 §4.27。test-unit/app-edit.yml の UT-W165、app-edit-branches.yml の UT-W191)。
import { describe, expect, it } from 'vitest';
import type { EditTool } from '../../../src/renderer/services/edit-store.service.ts';
import { EditPointer, type PointerTarget } from '../../../src/renderer/view/edit-pointer.ts';

function world(tool: EditTool, onHandle: boolean) {
  const log: string[] = [];
  const target = (name: string): PointerTarget => ({
    down: (_x, _y, b) => log.push(`${name}.down ${b}`),
    move: () => log.push(`${name}.move`),
    up: () => log.push(`${name}.up`),
  });
  const pointer = new EditPointer({
    tool: () => tool,
    hitsHandle: () => onHandle,
    handle: target('handle'),
    rect: target('rect'),
    polygonClick: () => log.push('polygon.click'),
    selectClick: () => log.push('select.click'),
    look: target('look'),
  });
  return { pointer, log };
}

describe('UT-W165 EditPointer はハンドル → 置く道具 → 視点の操作の順に振り分け、多角形の道具では 5 px 以上の左ドラッグを視点に回す', () => {
  it('UT-W165 1. ハンドル・矩形の道具の左右・選ぶ道具', () => {
    const a = world('volumeRect', true);
    a.pointer.down(0, 0, 0);
    expect(a.log).toEqual(['handle.down 0']);
    const b = world('volumeRect', false);
    b.pointer.down(0, 0, 0);
    b.pointer.up(0, 0);
    b.pointer.down(0, 0, 2);
    expect(b.log).toEqual(['rect.down 0', 'rect.up', 'look.down 2']);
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
});

describe('UT-W191 EditPointer は押していない間の動き・離しを捨て、ハンドルと矩形の道具の動き・離しはそれぞれへ渡し、選ぶ道具は 5 px 未満の離しだけを選ぶクリックにする', () => {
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
    expect(r.log).toEqual(['rect.down 0', 'rect.move', 'rect.up']);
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
});
