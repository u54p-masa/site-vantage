// ツールチップの部品(詳細設計 §62.10.2、機能設計 §62.3.2。単体試験仕様 test-unit/hide-volume-6.yml の UT-7480〜UT-7483)。
// 出し方は Angular に依存しない SvTooltipCore を偽の時計・偽の面・偽の環境で確かめ、見た目と import は原文で lib の LibTooltip と照合する。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SV_TOOLTIP_DELAY_MS, SV_TOOLTIP_HIDE_GRACE_MS, SV_TOOLTIP_POSITIONS, SvTooltipCore, placeSvTooltip, svTooltipCovers, svTooltipTextOf, type SvTooltipEnv, type SvTooltipHost, type SvTooltipSurface } from '../../../src/renderer/app/tooltip.ts';

const SRC = readFileSync(join(process.cwd(), 'src/renderer/app/tooltip.ts'), 'utf8');
const LIB = readFileSync(join(process.cwd(), '..', '..', 'ng-apps', 'projects', 'lib', 'src', 'lib', 'tooltip', 'tooltip.ts'), 'utf8');

describe('UT-7480 ツールチップの定数は待ち 1000 ms・猶予 100 ms(lib と同じ)で、向きごとの候補の順を持つ', () => {
  it('UT-7480', () => {
    expect(SV_TOOLTIP_DELAY_MS).toBe(1000);
    expect(SV_TOOLTIP_HIDE_GRACE_MS).toBe(100);
    expect(LIB).toContain(`export const TOOLTIP_HOVER_DELAY_MS = ${SV_TOOLTIP_DELAY_MS};`);
    expect(LIB).toContain(`export const TOOLTIP_HIDE_GRACE_MS = ${SV_TOOLTIP_HIDE_GRACE_MS};`);
    expect(SV_TOOLTIP_POSITIONS).toEqual({
      below: ['below', 'above', 'right', 'left'],
      above: ['above', 'below', 'right', 'left'],
      left: ['left', 'right', 'below', 'above'],
      right: ['right', 'left', 'below', 'above'],
    });
  });
});

describe('UT-7481 placeSvTooltip は候補の順に間隔 6 px で置き、収まり塞がない最初の候補、無ければ収まる最初の候補、それも無ければ見える面積が最大の候補を端の内へ押し戻す', () => {
  const view = { width: 800, height: 600 };
  const size = { width: 60, height: 24 };
  const a = { left: 100, top: 100, width: 40, height: 20 };
  const never = (): boolean => false;
  it('UT-7481 a〜f', () => {
    // a. 下(引き金の下端 120 + 6)
    expect(placeSvTooltip(a, size, view, 'below', never)).toEqual({ left: 90, top: 126, width: 60, height: 24 });
    // b. 下に収まらなければ上(下端が 570 − 6)
    const b = placeSvTooltip({ left: 100, top: 570, width: 40, height: 20 }, size, view, 'below', never);
    expect(b.top + b.height).toBe(564);
    // c. 下の箱だけ塞ぐなら上
    expect(placeSvTooltip(a, size, view, 'below', (box) => box.top > 120).top).toBe(100 - 6 - 24);
    // d. どれも塞ぐなら収まる最初の候補(下)
    expect(placeSvTooltip(a, size, view, 'below', () => true).top).toBe(126);
    // e. どの候補も収まらない大きさ: 余白の内に見える面積が最大の候補(右)を押し戻す。余白の内より大きい軸は、端からはみ出すときだけ余白の位置へ寄せる
    //    (lib の LibTooltip = CDK の FlexibleConnectedPositionStrategy の fallback と withPush。例外を投げない)
    const e = placeSvTooltip(a, { width: 900, height: 700 }, view, 'below', never);
    expect(e.left).toBeGreaterThanOrEqual(8);
    expect(e).toEqual({ left: 146, top: 8, width: 900, height: 700 });
    // 余白の内に入る大きさで収まる候補が無いとき(幅 780 の吹き出しを左端の引き金に): 見える面積が最大の右を、右端の余白の内へ押し戻す
    const wide = placeSvTooltip({ left: 10, top: 300, width: 40, height: 20 }, { width: 780, height: 24 }, view, 'below', never);
    expect(wide).toEqual({ left: 12, top: 298, width: 780, height: 24 });
    // f. 左に収まらなければ右(引き金の右端 42 + 6)
    expect(placeSvTooltip({ left: 2, top: 100, width: 40, height: 20 }, size, view, 'left', never).left).toBe(48);
  });
});

/** 偽の面: 出している文・位置・出した回数と吹き出しのポインタの受け手を持つ。 */
function fakeSurface(): SvTooltipSurface & { text: string | null; at: [number, number] | null; shows: number; enter: (() => void) | null; leave: (() => void) | null } {
  return {
    text: null,
    at: null,
    shows: 0,
    enter: null,
    leave: null,
    show(text) {
      this.text = text;
      this.shows++;
      return { width: 60, height: 24 };
    },
    moveTo(left, top) {
      this.at = [left, top];
    },
    hide() {
      this.text = null;
      this.at = null;
    },
    listen(enter, leave) {
      this.enter = enter;
      this.leave = leave;
    },
  };
}

function fakeEnv(): SvTooltipEnv & { key: ((e: { key: string }) => void) | null } {
  const env = {
    key: null as ((e: { key: string }) => void) | null,
    viewport: () => ({ width: 800, height: 600 }),
    controls: () => [],
    onKeydown(fn: (e: { key: string }) => void) {
      env.key = fn;
      return () => {
        env.key = null;
      };
    },
  };
  return env;
}

const host = (left = 100, top = 100): SvTooltipHost => ({ getBoundingClientRect: () => ({ left, top, width: 40, height: 20 }) });

describe('UT-7482 SvTooltip はポインタで指して 1000 ms で出し、離れて 100 ms の猶予で消し、押下・Escape・空の文・破棄で消し、出ている間の文の変化を当てる', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const make = (text: string | null = '保存'): { core: SvTooltipCore; surface: ReturnType<typeof fakeSurface>; env: ReturnType<typeof fakeEnv> } => {
    const surface = fakeSurface();
    const env = fakeEnv();
    const core = new SvTooltipCore(host(), () => surface, env);
    core.setText(text);
    return { core, surface, env };
  };
  const shownAfterEnter = (): ReturnType<typeof make> => {
    const m = make();
    m.core.enter('mouse');
    vi.advanceTimersByTime(1000);
    return m;
  };
  it('UT-7482 a. 999 ms では出さず 1000 ms で 1 つ出す', () => {
    const { core, surface } = make();
    core.enter('mouse');
    vi.advanceTimersByTime(999);
    expect(surface.text).toBeNull();
    vi.advanceTimersByTime(1);
    expect(surface.text).toBe('保存');
    expect(surface.shows).toBe(1);
    expect(surface.at).toEqual([90, 126]);
    core.dispose();
  });
  it('UT-7482 b. 離れて 99 ms は残り、100 ms で消える', () => {
    const { core, surface } = shownAfterEnter();
    core.leave('mouse');
    vi.advanceTimersByTime(99);
    expect(surface.text).toBe('保存');
    vi.advanceTimersByTime(1);
    expect(surface.text).toBeNull();
    expect(core.shown()).toBe(false);
  });
  it('UT-7482 c. 猶予の間に吹き出しへ移れば消さない', () => {
    const { core, surface } = shownAfterEnter();
    core.leave('mouse');
    vi.advanceTimersByTime(50);
    surface.enter?.();
    vi.advanceTimersByTime(200);
    expect(surface.text).toBe('保存');
    core.dispose();
  });
  it('UT-7482 d. pointerdown・Escape・空の文・破棄で消える', () => {
    for (const kill of [(m: ReturnType<typeof make>) => m.core.hide(), (m: ReturnType<typeof make>) => m.env.key?.({ key: 'Escape' }), (m: ReturnType<typeof make>) => m.core.setText(''), (m: ReturnType<typeof make>) => m.core.dispose()]) {
      const m = shownAfterEnter();
      expect(m.surface.text).toBe('保存');
      kill(m);
      expect(m.surface.text).toBeNull();
      expect(m.core.shown()).toBe(false);
      expect(m.env.key).toBeNull();
      m.core.dispose();
    }
  });
  it('UT-7482 e. 出ている間に文が変われば吹き出しの文を替える', () => {
    const { core, surface } = shownAfterEnter();
    core.setText('別の文');
    expect(surface.text).toBe('別の文');
    core.dispose();
  });
  it('UT-7482 f. タッチの pointerenter では出さない', () => {
    const { core, surface } = make();
    core.enter('touch');
    vi.advanceTimersByTime(2000);
    expect(surface.text).toBeNull();
  });
  it('UT-7482 g. 文が null なら出さない', () => {
    const { core, surface } = make(null);
    core.enter('mouse');
    vi.advanceTimersByTime(1000);
    expect(surface.text).toBeNull();
    expect(core.shown()).toBe(false);
  });
});

/** :host の宣言の集合(コメントと空白をならす)。 */
const hostDecls = (src: string, selector: string): string[] => {
  const block = new RegExp(`selector: '${selector}'[\\s\\S]*?styles: \`[\\s\\S]*?:host \\{([^}]*)\\}`).exec(src)![1]!;
  return block
    .split(';')
    .map((d) => d.trim().replace(/\s+/g, ' '))
    .filter((d) => d !== '');
};

describe('UT-7483 吹き出しは文書に 1 つで aria-hidden を持ち、見た目は lib の LibTooltipBubble の写しで、svTooltipTextOf が要素の今の文を返す', () => {
  it('UT-7483 a. 2 つの引き金で続けて出すと吹き出しは 1 つで後の文になる', () => {
    vi.useFakeTimers();
    try {
      const surface = fakeSurface();
      const one = new SvTooltipCore(host(), () => surface, fakeEnv());
      const two = new SvTooltipCore(host(300, 300), () => surface, fakeEnv());
      one.setText('一つ目');
      two.setText('二つ目');
      one.enter('mouse');
      vi.advanceTimersByTime(1000);
      two.enter('mouse');
      vi.advanceTimersByTime(1000);
      expect(surface.text).toBe('二つ目');
      expect(one.shown()).toBe(false);
      expect(two.shown()).toBe(true);
      one.dispose();
      two.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
  it('UT-7483 b・c. 吹き出しは aria-hidden で position fixed、宣言は lib の LibTooltipBubble と同じ', () => {
    expect(SRC).toMatch(/selector: 'sv-tooltip-bubble',[\s\S]*?host: \{ 'aria-hidden': 'true'/);
    const mine = hostDecls(SRC, 'sv-tooltip-bubble');
    expect(mine).toContain('position: fixed');
    const lib = hostDecls(LIB, 'lib-tooltip-bubble');
    for (const d of lib) expect(mine, d).toContain(d.replace('lib-tooltip-reveal', 'sv-tooltip-reveal'));
  });
  it('UT-7483 d. svTooltipTextOf は付いた要素の今の文、付いていない要素は空', () => {
    const el = host();
    const core = new SvTooltipCore(el, () => fakeSurface(), fakeEnv());
    core.setText('保存');
    expect(svTooltipTextOf(el)).toBe('保存');
    expect(svTooltipTextOf(host())).toBe('');
    expect(svTooltipTextOf(null)).toBe('');
    core.dispose();
    expect(svTooltipTextOf(el)).toBe('');
  });
  it('UT-7483 e. @angular/cdk と lib の LibTooltip を import しない', () => {
    const imports = [...SRC.matchAll(/^import [^;]*;/gm)].map((m) => m[0]).join('\n');
    expect(imports).not.toContain('@angular/cdk');
    expect(imports).not.toMatch(/LibTooltip|from 'lib'/);
  });
});

describe('UT-7481 g. svTooltipCovers は吹き出しの 6 点(横 0.1・0.5・0.9 × 縦 0.25・0.75)だけで塞ぐかを見る(lib の coversOtherControl と同じ)', () => {
  it('UT-7481 g', () => {
    const b = { left: 0, top: 0, width: 100, height: 20 };
    // 点 (10, 5) に掛かる小さな箱は塞ぐ
    expect(svTooltipCovers(b, [{ left: 8, top: 3, right: 12, bottom: 7 }])).toBe(true);
    // 点の間(x 20〜40)だけに掛かる箱は塞がない
    expect(svTooltipCovers(b, [{ left: 20, top: 0, right: 40, bottom: 20 }])).toBe(false);
    // 大きさ 0 の吹き出しは塞がない
    expect(svTooltipCovers({ left: 0, top: 0, width: 0, height: 20 }, [{ left: -1, top: -1, right: 200, bottom: 200 }])).toBe(false);
    expect(svTooltipCovers(b, [])).toBe(false);
    // lib も同じ 6 点
    expect(LIB).toContain('for (const fx of [0.1, 0.5, 0.9])');
    expect(LIB).toContain('for (const fy of [0.25, 0.75])');
  });
});
