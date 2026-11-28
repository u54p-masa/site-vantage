// 全周の枠の見えている範囲と点群マスクの描画(詳細設計 §4.74.3・§4.74.5。test-unit/app-mask-thumbnails.yml の UT-1932〜UT-1938)。
import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Group, PerspectiveCamera, type WebGLRenderTarget } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { FRAME_LOOK } from '../../../src/renderer/edit/edit-look.ts';
import { continuousPolylineToPlane, normalViewFrame, type NormalViewInput } from '../../../src/renderer/view/equirect-plane.ts';
import { THUMB_FRAME_LOOK, drawThumbFrame, thumbFrameVisible, thumbViewFrame } from '../../../src/renderer/view/equirect-thumb.ts';
import { drawThumbPixels, thumbDirection, thumbNear, type ThumbRenderer } from '../../../src/renderer/view/view-controller.ts';

const W = 360;
const H = 180;
const input = (over: Partial<NormalViewInput> = {}): NormalViewInput => ({ yaw: 0, pitch: 0, fovY: 60, aspect: 1, quaternion: [1, 0, 0, 0], ...over });

describe('UT-1932 thumbViewFrame は正距円筒の表示の枠と同じ形を枠の px へ写す', () => {
  it('UT-1932 平面の座標との対応(1 px = 1°)', () => {
    const lines = thumbViewFrame(input({ yaw: 30, pitch: 10 }), W, H);
    expect(lines).toHaveLength(1);
    const plane = continuousPolylineToPlane(normalViewFrame(input({ yaw: 30, pitch: 10 })));
    expect(lines[0]).toHaveLength(plane.length);
    lines[0]!.forEach((q, i) => {
      expect(q[0]).toBeCloseTo(plane[i]![0] + 180, 9);
      expect(q[1]).toBeCloseTo(90 - plane[i]![1], 9);
    });
    // yaw 30 は局所の経度 30 = X −30 なので枠の x は中央より左。
    const xs = lines[0]!.map((p) => p[0]);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(150, 0);
    const half = thumbViewFrame(input({ yaw: 30, pitch: 10 }), W / 2, H / 2);
    expect(half[0]![5]![0]).toBeCloseTo(lines[0]![5]![0] / 2, 9);
    expect(half[0]![5]![1]).toBeCloseTo(lines[0]![5]![1] / 2, 9);
  });

  it('UT-1932 向きの変化に追従し、地点の姿勢も当たる', () => {
    const a = thumbViewFrame(input({ yaw: 0 }), W, H)[0]!;
    const b = thumbViewFrame(input({ yaw: -20 }), W, H)[0]!;
    expect(b[0]![0] - a[0]![0]).toBeCloseTo(20, 6);
    const turned = thumbViewFrame(input({ quaternion: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] }), W, H)[0]!;
    const xs = turned.map((p) => p[0]);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(270, 0);
  });
});

describe('UT-1933 継ぎ目で分かれる範囲は枠の両側に描き、枠に掛からない写しは除く', () => {
  it('UT-1933 写しの本数', () => {
    expect(thumbViewFrame(input({ yaw: 0 }), W, H)).toHaveLength(1);
    const seam = thumbViewFrame(input({ yaw: 180 }), W, H);
    expect(seam).toHaveLength(2);
    expect(seam[1]![0]![0] - seam[0]![0]![0]).toBeCloseTo(360, 6);
    for (const line of seam) {
      const xs = line.map((p) => p[0]);
      expect(Math.max(...xs)).toBeGreaterThanOrEqual(0);
      expect(Math.min(...xs)).toBeLessThanOrEqual(W);
    }
  });
});

describe('UT-1934 極を含む範囲は枠の上端まで延ばした開いた折れ線になる', () => {
  it('UT-1934 極', () => {
    const lines = thumbViewFrame(input({ pitch: 80, fovY: 60 }), W, H);
    expect(lines.length).toBeGreaterThanOrEqual(1);
    for (const line of lines) {
      expect(line[0]![1]).toBeCloseTo(0, 9);
      expect(line[line.length - 1]![1]).toBeCloseTo(0, 9);
      const xs = line.map((p) => p[0]);
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(360, 6);
    }
    const down = thumbViewFrame(input({ pitch: -80, fovY: 60 }), W, H);
    expect(down[0]![0]![1]).toBeCloseTo(H, 9);
  });
});

describe('UT-1935 枠は通常の見せ方のパノラマ表示で地点があるときだけ出し、線は同じ黄で太さ 2 px と縁取り', () => {
  it('UT-1935 組み合わせの全部', () => {
    const shown: string[] = [];
    for (const mode of ['pano', 'cloud'] as const) for (const view of ['normal', 'equirect'] as const) for (const key of ['k', null]) if (thumbFrameVisible(mode, view, key)) shown.push(`${mode}/${view}/${key}`);
    expect(shown).toEqual(['pano/normal/k']);
  });

  it('UT-1935 縁取り → 線の順に全部の折れ線を描く', () => {
    expect(THUMB_FRAME_LOOK).toEqual({ color: FRAME_LOOK.color, width: 2, outlineColor: FRAME_LOOK.outlineColor, outlineWidth: 4 });
    const log: string[] = [];
    const context = {
      lineJoin: 'miter',
      strokeStyle: '',
      lineWidth: 0,
      beginPath: () => log.push('begin'),
      moveTo: (x: number, y: number) => log.push(`m${x},${y}`),
      lineTo: (x: number, y: number) => log.push(`l${x},${y}`),
      stroke() {
        log.push(`stroke ${String(this.strokeStyle)} ${this.lineWidth}`);
      },
    };
    drawThumbFrame(context as unknown as Parameters<typeof drawThumbFrame>[0], [[[1, 2], [3, 4]]]);
    expect(log).toEqual(['begin', 'm1,2', 'l3,4', 'stroke #202124 4', 'begin', 'm1,2', 'l3,4', 'stroke #ffd400 2']);
  });
});

describe('UT-1936 全周の部品は線の面だけを nav の signal で描き直し、タイルを読み直さない', () => {
  it('UT-1936 原文', () => {
    const src = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app/pano-thumb.ts'), 'utf8');
    const body = src.slice(src.indexOf('#drawFrame(): void {'), src.indexOf('#show(key: string | null): void {'));
    for (const read of ['this.#nav.yaw()', 'this.#nav.pitch()', 'this.#nav.fovY()', 'this.#nav.aspect()', 'this.frameShown()']) expect(body).toContain(read);
    for (const none of ['#loadUp', '#thumb', 'request(']) expect(body).not.toContain(none);
    expect(src).toContain('data-testid="pano-thumb-frame"');
    expect(src).toContain('pointer-events: none');
    const ctl = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/view/view-controller.ts'), 'utf8');
    expect(ctl).toContain('this.#deps.nav.pitch.set(this.#look.pitch)');
    expect(ctl).toContain('deps.nav.aspect.set(engine.cameras.aspect)');
  });
});

describe('UT-1931 水平の画像の向きは今の方位から 45° 見下ろし、近い面は外接球の手前に置く', () => {
  it('UT-1931 向きと近い面', () => {
    const d = thumbDirection(90);
    expect(d[0]).toBeCloseTo(0, 9);
    expect(d[1]).toBeCloseTo(Math.SQRT1_2, 9);
    expect(d[2]).toBeCloseTo(-Math.SQRT1_2, 9);
    // 画角 60° で距離 10 → 半径 10 · sin(atan(0.6 · tan 30°))。
    const r = 10 * Math.sin(Math.atan(0.6 * Math.tan(Math.PI / 6)));
    expect(thumbNear(10, 60)).toBeCloseTo(10 - 1.2 * r, 9);
    expect(thumbNear(0.1, 60)).toBe(0.1);
  });
});

describe('UT-1937 drawThumbPixels は描画先を元へ戻し、行を上からにして不透明で返す', () => {
  it('UT-1937 上下の反転', () => {
    const before = { name: 'before' } as unknown as WebGLRenderTarget;
    const targets: unknown[] = [];
    const renderer = {
      getRenderTarget: () => before,
      setRenderTarget: vi.fn((t: unknown) => void targets.push(t)),
      render: vi.fn(),
      readRenderTargetPixels: (_t: unknown, _x: number, _y: number, w: number, h: number, buffer: Uint8Array) => {
        // 下の行は 1、上の行は 2。
        buffer.fill(1, 0, w * 4);
        buffer.fill(2, w * 4, h * w * 4);
      },
    } as unknown as ThumbRenderer;
    const root = new Group();
    const camera = new PerspectiveCamera();
    const out = drawThumbPixels(renderer, root, camera, 2);
    expect([...out]).toEqual([2, 2, 2, 255, 2, 2, 2, 255, 1, 1, 1, 255, 1, 1, 1, 255]);
    expect(renderer.render).toHaveBeenCalledWith(root, camera);
    expect(targets[targets.length - 1]).toBe(before);
    expect(targets).toHaveLength(2);
  });

  it('UT-1937 描くのに失敗しても描画先を元へ戻す', () => {
    const set = vi.fn();
    const renderer = { getRenderTarget: () => null, setRenderTarget: set, render: () => { throw new Error('x'); }, readRenderTargetPixels: vi.fn() } as unknown as ThumbRenderer;
    expect(() => drawThumbPixels(renderer, new Group(), new PerspectiveCamera(), 2)).toThrow('x');
    expect(set).toHaveBeenLastCalledWith(null);
  });
});
