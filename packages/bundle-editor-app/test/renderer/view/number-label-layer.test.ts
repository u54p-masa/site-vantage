// renderer/view/number-label-layer.ts(詳細設計 §4.37。test-unit/app-dataset-style.yml の UT-W292)。
// canvas と 2D の文脈は記録する偽物(表示の大きさ 400 × 300 px・画素比 2)、カメラは実物の PerspectiveCamera の updateMatrixWorld を記録する。
import { PerspectiveCamera } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { NumberLabelLayer, type LabelSpot } from '../../../src/renderer/view/number-label-layer.ts';

function fakeCanvas() {
  const log: (readonly [string, ...unknown[]])[] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    set(_t, prop, value) {
      log.push(['set', String(prop), value]);
      target[String(prop)] = value;
      return true;
    },
    get(_t, prop) {
      if (prop in target) return target[String(prop)];
      return (...args: unknown[]) => void log.push([String(prop), ...args]);
    },
  });
  const attrs: [string, string][] = [];
  const canvas = {
    clientWidth: 400,
    clientHeight: 300,
    width: 300,
    height: 150,
    getContext: () => ctx,
    setAttribute: (name: string, value: string) => void attrs.push([name, value]),
  };
  return { canvas, log, attrs };
}

const spot = (text: string, position: [number, number, number]): LabelSpot => ({ text, color: '#56b4e9', position });
const SPOTS = [spot('00001', [0, 0, -10]), spot('00002', [1, 0, -10]), spot('00003', [0, 0, 10])];

describe('UT-W292 NumberLabelLayer は描くたびに canvas を表示の大きさ × 画素比に合わせて消してから描き、パノラマ表示とマーカーが無い間は消すだけにし、data-count は変わったときだけ書く', () => {
  it('UT-W292 1〜3', () => {
    const f = fakeCanvas();
    const layer = new NumberLabelLayer(f.canvas as unknown as HTMLCanvasElement);
    const camera = new PerspectiveCamera(90, 4 / 3, 0.1, 100);
    const update = vi.spyOn(camera, 'updateMatrixWorld');
    // a
    layer.draw(camera, SPOTS, true, 2);
    expect([f.canvas.width, f.canvas.height]).toEqual([800, 600]);
    const ops = f.log.map((l) => l[0]);
    const clear = ops.indexOf('clearRect');
    expect(f.log[clear]).toEqual(['clearRect', 0, 0, 800, 600]);
    expect(f.log.filter((l) => l[0] === 'fillText').map((l) => l[1])).toEqual(['00001', '00002']);
    expect(clear).toBeLessThan(ops.indexOf('fillText'));
    expect(update).toHaveBeenCalledTimes(1);
    expect(f.attrs).toEqual([['data-count', '2']]);
    // b
    layer.draw(camera, SPOTS, true, 2);
    expect(f.attrs).toEqual([['data-count', '2']]);
    // c: パノラマ表示
    f.log.length = 0;
    layer.draw(camera, SPOTS, false, 2);
    expect(f.log.filter((l) => l[0] === 'clearRect')).toHaveLength(1);
    expect(f.log.filter((l) => l[0] === 'strokeText' || l[0] === 'fillText')).toEqual([]);
    expect(f.attrs).toEqual([['data-count', '2'], ['data-count', '0']]);
    // d: 点群表示で地点が空
    f.log.length = 0;
    layer.draw(camera, [], true, 2);
    expect(f.log.filter((l) => l[0] === 'clearRect')).toHaveLength(1);
    expect(f.log.filter((l) => l[0] === 'strokeText' || l[0] === 'fillText')).toEqual([]);
    expect(f.attrs).toEqual([['data-count', '2'], ['data-count', '0']]);
  });
});
