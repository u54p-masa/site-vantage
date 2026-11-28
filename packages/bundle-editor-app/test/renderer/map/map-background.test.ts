// 2D 地図の背景色(詳細設計 §4.69。test-unit/app-view-background.yml の UT-1767)。呼び出しを記録する偽の 2D context で MapRenderer を描かせる。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapModel } from '../../../src/renderer/map/map-model.ts';
import { MapRenderer, type MapDrawState, type MapFloorLayer, type SiteTileDraw } from '../../../src/renderer/map/map-renderer.ts';

function fakeContext() {
  const log: string[] = [];
  const ctx = {
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    font: '',
    lineJoin: 'miter',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    globalCompositeOperation: 'multiply',
    imageSmoothingEnabled: false,
    setTransform: () => undefined,
    fillRect: (x: number, y: number, w: number, h: number) => void log.push(`fillRect:${ctx.fillStyle}:${ctx.globalCompositeOperation}:${x},${y},${w},${h}`),
    drawImage: (image: { readonly id: string }) => void log.push(`drawImage:${image.id}:${ctx.globalCompositeOperation}`),
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    arc: () => undefined,
    closePath: () => undefined,
    stroke: () => undefined,
    fill: () => undefined,
    strokeText: () => undefined,
    fillText: () => undefined,
  };
  return { ctx, log };
}

beforeEach(() => {
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => {
    cb(0);
    return 1;
  });
});
afterEach(() => vi.unstubAllGlobals());

const bitmap = (id: string): ImageBitmap => ({ id, width: 4, height: 4, close: () => undefined }) as unknown as ImageBitmap;

function draw(background: string, floorLayers: readonly MapFloorLayer[], withImage = false): string[] {
  const { ctx, log } = fakeContext();
  const canvas = { clientWidth: 100, clientHeight: 50, width: 100, height: 50, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const model = new MapModel();
  model.setViewport(100, 50);
  if (withImage) model.addImage({ dataset: 0, floor: 0, width: 4, height: 4, placement: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } });
  const state: MapDrawState = {
    bitmaps: new Map([[0, bitmap('img')]]),
    floorLayers,
    panoramas: [],
    polygons: [],
    current: null,
    hover: null,
    fan: null,
    crop: null,
    colors: new Map(),
    numbered: new Set(),
    volumes: [],
    background,
  };
  new MapRenderer(canvas).request(model, () => state);
  return log;
}

const tile = (id: string): SiteTileDraw => ({ placement: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, tileSizePx: 4, bitmap: bitmap(id), u: 0, v: 0, size: 1 });

describe('UT-1767 MapRenderer は背景色で全面を塗ってから素材を描くので、透明な部分と未読み込みの間も同じ色になる', () => {
  it.each(['#16171a', '#ffffff', '#000000'])('UT-1767 1. 素材が無い(未読み込み)・%s', (color) => {
    expect(draw(color, [{ floor: null, siteTiles: null }])).toEqual([`fillRect:${color}:source-over:0,0,100,50`]);
  });

  it('UT-1767 2. サイト地図のタイルは背景の後に source-over で描く(まだ届いていないタイルが無ければ背景だけ)', () => {
    expect(draw('#ffffff', [{ floor: 0, siteTiles: [tile('t')] }])).toEqual(['fillRect:#ffffff:source-over:0,0,100,50', 'drawImage:t:source-over']);
    expect(draw('#ffffff', [{ floor: 0, siteTiles: [] }])).toEqual(['fillRect:#ffffff:source-over:0,0,100,50']);
  });

  it('UT-1767 3. 占有図は背景の後に lighten で描く', () => {
    expect(draw('#808080', [{ floor: 0, siteTiles: null }], true)).toEqual(['fillRect:#808080:source-over:0,0,100,50', 'drawImage:img:lighten']);
  });
});
