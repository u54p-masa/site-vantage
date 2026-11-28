// 副ペインの「視点の操作」のポップオーバーの開閉(hover-menu.ts)と組の組み立て(view-ops-menu.ts。詳細設計 §58.17.2・§58.17.5。単体試験仕様 test-unit/center-layout.yml・test-unit/view-lock.yml)。
import { describe, expect, it } from 'vitest';
import { HOVER_CLOSE_MS, HOVER_OPEN_MS, HoverMenu, type HoverTimers } from '../../../src/renderer/app/hover-menu.ts';
import { VIEW_LOCK_OPS, VIEW_OPS_WIDTH_PX, parseViewOp, viewOpsPairs } from '../../../src/renderer/app/view-ops-menu.ts';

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

describe('UT-6548 副ペインの視点の操作のポップオーバーの開閉(HoverMenu)と、parseViewOp の id の振り分け', () => {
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

  it('parseViewOp が ORIENT_KEYS・LOCK_TITLES で id を向き・固定・その他に振り分ける', () => {
    expect(parseViewOp('view-orient-bird')).toEqual({ kind: 'orient', orient: 'bird' });
    expect(parseViewOp('view-lock-bottom')).toEqual({ kind: 'lock', lock: 'bottom' });
    expect(parseViewOp('view-lock-bird')).toEqual({ kind: 'lock', lock: 'bird' });
    expect(parseViewOp('view-orbit')).toEqual({ kind: 'other', id: 'view-orbit' });
    expect(parseViewOp('view-lock-none')).toEqual({ kind: 'other', id: 'view-lock-none' });
    expect(parseViewOp('view-orient-north')).toEqual({ kind: 'other', id: 'view-orient-north' });
  });
});

describe('UT-8670 viewOpsPairs は top・bottom・side・bird の順に向きと鍵の 4 組を返し、鍵の入切と active は今の固定の 1 組だけ真、押せない条件は引数どおり一様、鍵は短い名前を持たない', () => {
  const NAMES = { top: 'Top', bottom: 'Bottom', side: 'Side', bird: 'Bird' } as const;
  /** 組の形(識別子・id・辞書の鍵・絵柄・向きの入切)が a〜c で共通であること。 */
  function shape(pairs: ReturnType<typeof viewOpsPairs>): void {
    expect(pairs.map((p) => p.id)).toEqual(['top', 'bottom', 'side', 'bird']);
    for (const p of pairs) {
      expect(p.orient).toMatchObject({ id: 'view-orient-' + p.id, on: null, title: 'view.orient' + NAMES[p.id], label: 'view.ops.' + p.id, icon: { orient: p.id } });
      expect(p.lock).toMatchObject({ id: 'view-lock-' + p.id, label: null, title: 'view.lock' + NAMES[p.id], icon: 'lock' });
    }
  }
  it('a. 固定がサイドで向きを押せないとき、サイドの組だけが入り、鍵はどれも押せる', () => {
    const a = viewOpsPairs('side', true, false);
    shape(a);
    expect(a.map((p) => p.active)).toEqual([false, false, true, false]);
    expect(a.map((p) => p.lock.on)).toEqual([false, false, true, false]);
    expect(a.every((p) => p.orient.disabled)).toBe(true);
    expect(a.every((p) => !p.lock.disabled)).toBe(true);
  });
  it('b. 固定がバードのとき、バードの組だけが入る', () => {
    const b = viewOpsPairs('bird', false, false);
    shape(b);
    expect(b.map((p) => p.active)).toEqual([false, false, false, true]);
    expect(b.map((p) => p.lock.on)).toEqual([false, false, false, true]);
    expect(b.every((p) => !p.orient.disabled && !p.lock.disabled)).toBe(true);
  });
  it('c. 固定が無く鍵を押せないとき、どの組も入らず、向きは押せて鍵は押せない', () => {
    const c = viewOpsPairs('none', false, true);
    shape(c);
    expect(c.some((p) => p.active || p.lock.on === true)).toBe(false);
    expect(c.every((p) => !p.orient.disabled)).toBe(true);
    expect(c.every((p) => p.lock.disabled)).toBe(true);
  });
  it('d. パネルの幅は 280 px、組の並びは VIEW_LOCK_OPS', () => {
    expect(VIEW_OPS_WIDTH_PX).toBe(280);
    expect(VIEW_LOCK_OPS).toEqual(['top', 'bottom', 'side', 'bird']);
  });
});
