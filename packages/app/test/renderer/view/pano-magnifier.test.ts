// pano-magnifier.ts(詳細設計 §13.15.3)。置き場と写す範囲の純関数と、偽の canvas へ描く部品。
import { describe, expect, it } from 'vitest';
import { MAGNIFIER_DOT_COLOR, MAGNIFIER_OFFSET_PX, MAGNIFIER_SIZE_PX, MAGNIFIER_ZOOM, PanoMagnifier, magnifierLayout } from '../../../src/renderer/view/pano-magnifier.ts';

describe('UT-8851 拡大鏡の中心はカーソルの右上 100 px で、右端・上端からはみ出すときはそれぞれ左・下へ置き換え、写す範囲はカーソルを中心にした一辺 140 / 3 px の正方形', () => {
  it('a 真ん中 b 右端 c 上端 d 右上の隅 e 範囲', () => {
    expect([MAGNIFIER_SIZE_PX, MAGNIFIER_ZOOM, MAGNIFIER_OFFSET_PX]).toEqual([140, 3, 100]);
    // a: (400, 300) は (500, 200)。
    expect(magnifierLayout(400, 300, 800, 600)).toMatchObject({ cx: 500, cy: 200 });
    // b: 右端は 500 + 70 = 570 ちょうどならそのまま、571 なら左へ。
    expect(magnifierLayout(400, 300, 570, 600).cx).toBe(500);
    expect(magnifierLayout(400, 300, 569, 600).cx).toBe(300);
    // c: 上端は 170 − 100 − 70 = 0 ちょうどならそのまま、169 なら下へ。
    expect(magnifierLayout(400, 170, 800, 600).cy).toBe(70);
    expect(magnifierLayout(400, 169, 800, 600).cy).toBe(269);
    // d: 右上の隅は左下。
    expect(magnifierLayout(790, 10, 800, 600)).toMatchObject({ cx: 690, cy: 110 });
    // e: 写す範囲。
    const s = magnifierLayout(400, 300, 800, 600).source;
    expect(s.size).toBeCloseTo(140 / 3, 9);
    expect(s.x).toBeCloseTo(400 - 70 / 3, 9);
    expect(s.y).toBeCloseTo(300 - 70 / 3, 9);
  });
});

/** 2D の文脈の呼び出しを記録する偽の canvas。 */
function fakeCanvas() {
  const calls: { name: string; args: unknown[]; fill?: string }[] = [];
  const ctx: Record<string, unknown> = { fillStyle: '', strokeStyle: '', lineWidth: 0, imageSmoothingEnabled: false };
  for (const name of ['save', 'restore', 'clearRect', 'beginPath', 'arc', 'clip', 'fillRect', 'drawImage', 'stroke', 'fill']) {
    ctx[name] = (...args: unknown[]) => calls.push({ name, args, fill: String(ctx['fillStyle']) });
  }
  const canvas = { width: 0, height: 0, style: {} as Record<string, string>, getContext: () => ctx };
  return { canvas, calls };
}

describe('UT-8852 拡大鏡は canvas を直径 × 画素比の大きさにし、写す範囲を画素比の倍で全体へ描いて中央に赤い点を描き、置き場へ出し、hide で消す', () => {
  it('a 作った直後は出さない b 描く c 消す', () => {
    const { canvas, calls } = fakeCanvas();
    const mag = new PanoMagnifier(canvas as unknown as HTMLCanvasElement);
    expect(canvas.style['display']).toBe('none');
    expect(mag.shown).toBeNull();
    const at = magnifierLayout(400, 300, 800, 600);
    const source = {} as HTMLCanvasElement;
    mag.draw(source, at, 2);
    expect([canvas.width, canvas.height]).toEqual([280, 280]);
    const draw = calls.find((c) => c.name === 'drawImage')!;
    expect(draw.args[0]).toBe(source);
    const [sx, sy, sw, sh, dx, dy, dw, dh] = draw.args.slice(1) as number[];
    expect(sx).toBeCloseTo((400 - 70 / 3) * 2, 9);
    expect(sy).toBeCloseTo((300 - 70 / 3) * 2, 9);
    expect(sw).toBeCloseTo((140 / 3) * 2, 9);
    expect(sh).toBeCloseTo((140 / 3) * 2, 9);
    expect([dx, dy, dw, dh]).toEqual([0, 0, 280, 280]);
    // 最後の塗りが中央の赤い点(半径 3 × 2 px)。
    const fills = calls.filter((c) => c.name === 'fill');
    expect(fills.at(-1)!.fill).toBe(MAGNIFIER_DOT_COLOR);
    expect(calls.filter((c) => c.name === 'arc').at(-1)!.args.slice(0, 3)).toEqual([140, 140, 6]);
    expect(canvas.style).toMatchObject({ display: 'block', left: '430px', top: '130px', width: '140px', height: '140px' });
    expect(mag.shown).toBe(at);
    mag.hide();
    expect(canvas.style['display']).toBe('none');
    expect(mag.shown).toBeNull();
  });
});
