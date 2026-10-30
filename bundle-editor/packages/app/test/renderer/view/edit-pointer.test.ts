// renderer/view/edit-pointer.ts(詳細設計 §4.27。test-unit/app-edit.yml の UT-W165)。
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
