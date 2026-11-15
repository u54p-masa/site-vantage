// 副ペインの「視点の操作」のポップオーバーの開閉(hover-menu.ts)と段の組み立て(view-ops-menu.ts。詳細設計 §58.17.2・§58.17.5。単体試験仕様 test-unit/center-layout.yml)。
import { describe, expect, it } from 'vitest';
import { HOVER_CLOSE_MS, HOVER_OPEN_MS, HoverMenu, type HoverTimers } from '../../../src/renderer/app/hover-menu.ts';
import { VIEW_OPS_TITLES, lockOps, orientOps, parseViewOp } from '../../../src/renderer/app/view-ops-menu.ts';

/** 手で進める時計。 */
function fakeTimers(): HoverTimers & { advance(ms: number): void; pending(): number } {
  let now = 0;
  let seq = 0;
  const jobs = new Map<number, { at: number; fn: () => void }>();
  return {
    set(fn, ms) {
      const id = ++seq;
      jobs.set(id, { at: now + ms, fn });
      return id;
    },
    clear(h) {
      jobs.delete(h as number);
    },
    advance(ms) {
      now += ms;
      for (const [id, j] of [...jobs].sort((a, b) => a[1].at - b[1].at)) {
        if (j.at > now) continue;
        jobs.delete(id);
        j.fn();
      }
    },
    pending: () => jobs.size,
  };
}

describe('UT-6548 副ペインの視点の操作のポップオーバーの開閉(HoverMenu)と段の組み立て(orientOps・lockOps・parseViewOp)', () => {
  it('ホバーで 100 ms 経つと開き、離れて 200 ms 経つと閉じる。100 ms 前に離れれば開かず、閉じる前に戻れば閉じない', () => {
    expect(HOVER_OPEN_MS).toBe(100);
    expect(HOVER_CLOSE_MS).toBe(200);
    const t = fakeTimers();
    const m = new HoverMenu(t);
    m.enter();
    t.advance(99);
    expect(m.open()).toBe(false);
    t.advance(1);
    expect(m.open()).toBe(true);
    expect(m.pinned).toBe(false);
    m.leave();
    t.advance(150);
    m.enter();
    t.advance(500);
    expect(m.open()).toBe(true);
    m.leave();
    t.advance(199);
    expect(m.open()).toBe(true);
    t.advance(1);
    expect(m.open()).toBe(false);
    // 100 ms 前に離れれば開かない。
    m.enter();
    t.advance(50);
    m.leave();
    t.advance(500);
    expect(m.open()).toBe(false);
    expect(t.pending()).toBe(0);
  });

  it('クリックで開くと固定して離れても閉じず、もう一度のクリックで閉じる。ホバーで開いた後のクリックは固定に替える。close は待ちも止める', () => {
    const t = fakeTimers();
    const m = new HoverMenu(t);
    m.click();
    expect(m.open()).toBe(true);
    expect(m.pinned).toBe(true);
    m.leave();
    t.advance(1000);
    expect(m.open()).toBe(true);
    m.click();
    expect(m.open()).toBe(false);
    expect(m.pinned).toBe(false);
    // ホバーで開く待ちの間のクリックは待ちを止めてすぐ固定で開く。
    m.enter();
    m.click();
    expect(m.open()).toBe(true);
    expect(m.pinned).toBe(true);
    t.advance(1000);
    expect(m.open()).toBe(true);
    m.close();
    // ホバーで開いた後のクリックは閉じずに固定する。
    m.enter();
    t.advance(100);
    m.click();
    expect(m.open()).toBe(true);
    expect(m.pinned).toBe(true);
    m.leave();
    t.advance(1000);
    expect(m.open()).toBe(true);
    // 外の押下・Escape(close)は固定でも閉じ、閉じる待ちも開く待ちも止める。
    m.close();
    expect(m.open()).toBe(false);
    m.enter();
    m.close();
    t.advance(1000);
    expect(m.open()).toBe(false);
    expect(t.pending()).toBe(0);
  });

  it('orientOps は押すだけの 4 つ、lockOps は今の固定を押した見た目の 4 つを並べ、parseViewOp が id を振り分ける', () => {
    const o = orientOps(['top', 'bottom', 'side', 'bird'], true);
    expect(o.title).toBe(VIEW_OPS_TITLES.orient);
    expect(o.items.map((i) => i.id)).toEqual(['view-orient-top', 'view-orient-bottom', 'view-orient-side', 'view-orient-bird']);
    expect(o.items.every((i) => i.on === null && i.disabled)).toBe(true);
    expect(o.items[3]).toMatchObject({ title: 'view.orientBird', label: 'view.ops.bird', icon: { orient: 'bird' } });
    const l = lockOps('side', false);
    expect(l.title).toBe(VIEW_OPS_TITLES.lock);
    expect(l.items.map((i) => [i.id, i.on, i.disabled])).toEqual([
      ['view-lock-top', false, false],
      ['view-lock-bottom', false, false],
      ['view-lock-side', true, false],
      ['view-lock-bird', false, false],
    ]);
    expect(lockOps('bird', false).items.map((i) => i.on)).toEqual([false, false, false, true]);
    expect(l.items[0]).toMatchObject({ title: 'view.lockTop', label: 'view.ops.lockTop', icon: { lock: 'top' } });
    expect(l.items[3]).toMatchObject({ title: 'view.lockBird', label: 'view.ops.lockBird', icon: { lock: 'bird' } });
    expect(lockOps('none', false).items.some((i) => i.on)).toBe(false);
    expect(parseViewOp('view-orient-bird')).toEqual({ kind: 'orient', orient: 'bird' });
    expect(parseViewOp('view-lock-bottom')).toEqual({ kind: 'lock', lock: 'bottom' });
    expect(parseViewOp('view-lock-bird')).toEqual({ kind: 'lock', lock: 'bird' });
    expect(parseViewOp('view-orbit')).toEqual({ kind: 'other', id: 'view-orbit' });
    expect(parseViewOp('view-lock-none')).toEqual({ kind: 'other', id: 'view-lock-none' });
    expect(parseViewOp('view-orient-north')).toEqual({ kind: 'other', id: 'view-orient-north' });
  });
});
