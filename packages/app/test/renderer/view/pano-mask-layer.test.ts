// 写真の上のパノラマのマスクの層(詳細設計 §73.23.5・§73.23.6。単体試験仕様 test-unit/mask-8.yml の UT-9691〜UT-9693・UT-9997)。
// three のオブジェクトは WebGL を持たない Scene で見る。輪郭の点は outlineOf を四元数で回した向き、塗りの画素は core の mask2dContains と照らす。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PerspectiveCamera, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { mask2dContains, rotateByQuat, unwrapLongitudes, type Mask2dShape, type Point2, type Quat } from '../../../src/shared/be-core.ts';
import { outlineOf } from '../../../src/shared/mask-pano-shape.ts';
import type { ViewPano } from '../../../src/shared/viewer-api.ts';
import { MASK_OVERLAY_ALPHA, MASK_OVERLAY_EDITING_RGB, MASK_OVERLAY_OTHER_RGB } from '../../../src/renderer/view/pano-overlay-pixels.ts';
import { PANO_OVERLAY_RENDER_ORDER } from '../../../src/renderer/view/pano-overlay.ts';
import { HIDE_OUTLINE_HOVER_COLOR, HIDE_OUTLINE_PX, HIDE_PREVIEW_PX, MASK_OUTLINE_COLOR } from '../../../src/renderer/view/hide-volume.ts';
import { HIDE_HANDLE_STYLE } from '../../../src/renderer/view/hide-volume-handles.ts';
import { PANO_MASK_FILL_SIZE, PANO_MASK_INVALID_COLOR, PanoMaskLayer, panoMaskFillPixels, type PanoMaskLayerState } from '../../../src/renderer/view/pano-mask-layer.ts';

const DEG = Math.PI / 180;
const norm = (q: Quat): Quat => {
  const n = Math.hypot(...q);
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
};
const TILT: Quat = norm([0.8, 0.2, -0.3, 0.45]);
const pano: ViewPano = { imageId: 7, datasetId: 1, position: [1, 2, 3], quaternion: TILT, hidden: false, floorZ: null };
const RECT: Mask2dShape = { type: 'rect', latMin: -10, latMax: 10, lonMin: -10, lonMax: 10 };
const SEAM: Mask2dShape = { type: 'rect', latMin: -20, latMax: 30, lonMin: 170, lonMax: -170 };
const POLY: Mask2dShape = { type: 'polygon', points: [[0, 170], [5, -175], [25, -170], [20, 175]] };
const dir = (p: Point2): [number, number, number] => [Math.cos(p[0] * DEG) * Math.cos(p[1] * DEG), Math.cos(p[0] * DEG) * Math.sin(p[1] * DEG), Math.sin(p[0] * DEG)];

function make() {
  const scene = new Scene();
  const camera = new PerspectiveCamera(90, 800 / 600, 0.1, 100);
  camera.position.set(1, 2, 3);
  camera.updateMatrixWorld();
  const layer = new PanoMaskLayer(scene, { camera: () => camera, size: () => ({ width: 800, height: 600 }) });
  layer.place([1, 2, 3], 50);
  return { scene, camera, layer };
}

const base = (over: Partial<PanoMaskLayerState> = {}): PanoMaskLayerState => ({ pano, masks: [], draft: null, handles: [], fill: false, ...over });
const mask = (id: string, shape: Mask2dShape, f: Partial<{ editing: boolean; outlined: boolean; hover: boolean }> = {}) => ({ id, shape, editing: false, outlined: true, hover: false, ...f });

describe('UT-9691 輪郭: outlineOf を四元数で回した向きに、写真の球の内側(0.9 倍)で載せる。色と太さは 3D の区画の輪郭と同じ', () => {
  it('a. 線分の端は outlineOf の点の向き(パノラマの向きで回し、視点 + 半径 × 0.9)', () => {
    const t = make();
    t.layer.update(base({ masks: [mask('a', SEAM)] }));
    const probe = t.layer.probe();
    expect(probe.lines).toHaveLength(1);
    const line = probe.lines[0]!;
    const pts = outlineOf(SEAM);
    expect(line.points).toHaveLength(pts.length - 1);
    line.points.forEach((w, i) => {
      const d = rotateByQuat(TILT, dir(pts[i]!));
      const e = [1 + d[0] * 45, 2 + d[1] * 45, 3 + d[2] * 45];
      w.forEach((x, k) => expect(x).toBeCloseTo(e[k]!, 4));
    });
    expect(line).toMatchObject({ id: 'a', color: MASK_OUTLINE_COLOR, widthPx: HIDE_OUTLINE_PX, dashed: false });
    // 3D の区画の輪郭の層(viewport.ts)と同じ橙。値は view/hide-volume.ts の MASK_OUTLINE_COLOR 1 つだけが持つ(UT-9997)。
    expect(MASK_OUTLINE_COLOR).toBe(0xff8c1a);
  });
  it('b. 輪郭の目が切のマスクは出さず、ホバーはマゼンタで最後(3D の区画と同じ並び)、編集中は輪郭の目によらず橙の太線。奥行きと比べない', () => {
    const t = make();
    t.layer.update(base({ masks: [mask('off', RECT, { outlined: false }), mask('h', RECT, { outlined: false, hover: true }), mask('e', POLY, { outlined: false, editing: true })] }));
    const lines = t.layer.probe().lines;
    expect(lines.map((l) => [l.id, l.color, l.widthPx])).toEqual([
      ['e', MASK_OUTLINE_COLOR, HIDE_PREVIEW_PX.bottom],
      ['h', HIDE_OUTLINE_HOVER_COLOR, HIDE_OUTLINE_PX],
    ]);
    expect(lines.every((l) => l.depthTest === false)).toBe(true);
  });
  it('c. pano が null なら何も出さない。替わらない状態では作り直さない', () => {
    const t = make();
    const s = base({ masks: [mask('a', RECT)] });
    t.layer.update(s);
    const first = t.layer.probe().builds;
    t.layer.update(base({ masks: [mask('a', RECT)] }));
    expect(t.layer.probe().builds).toBe(first);
    t.layer.update(base({ pano: null, masks: [mask('a', RECT)] }));
    expect(t.layer.group.visible).toBe(false);
    expect(t.layer.probe().lines).toEqual([]);
  });
});

describe('UT-9692 置いている線とハンドル', () => {
  it('a. 置いた辺は実線、最後の点 → カーソル・カーソル → 最初の点は破線。受け付けない位置なら赤', () => {
    const t = make();
    const points: Point2[] = [[0, 0], [0, 20], [15, 10]];
    t.layer.update(base({ draft: { kind: 'polygon', points, cursor: [20, -5], invalid: false, closable: false } }));
    const lines = t.layer.probe().lines;
    expect(lines.map((l) => [l.id, l.dashed])).toEqual([
      ['draft', false],
      ['draft-cursor', true],
    ]);
    expect(lines[1]!.color).toBe(MASK_OUTLINE_COLOR);
    t.layer.update(base({ draft: { kind: 'polygon', points, cursor: [20, -5], invalid: true, closable: false } }));
    expect(t.layer.probe().lines[1]!.color).toBe(PANO_MASK_INVALID_COLOR);
    // カーソルが無ければ破線は無い
    t.layer.update(base({ draft: { kind: 'polygon', points, cursor: null, invalid: false, closable: false } }));
    expect(t.layer.probe().lines.map((l) => l.id)).toEqual(['draft']);
  });
  it('b. 矩形の 1 つ目の隅の後は、隅からカーソルまでの矩形を破線で出す', () => {
    const t = make();
    t.layer.update(base({ draft: { kind: 'rect', points: [[0, 0]], cursor: [10, 20], invalid: false, closable: false } }));
    const lines = t.layer.probe().lines;
    expect(lines.map((l) => [l.id, l.dashed])).toEqual([['draft-cursor', true]]);
  });
  it('c. ハンドルはスペースクリアのハンドルの層(色・大きさ)で、写真の球の内側の向きに出す。選んだものは選んだ見た目', () => {
    const t = make();
    t.layer.update(base({ handles: [{ at: [0, 0], selected: true, kind: 'vertex' }, { at: [0, 10], selected: false, kind: 'midpoint' }] }));
    const h = t.layer.probe().handles;
    expect(h).toHaveLength(2);
    const d = rotateByQuat(TILT, dir([0, 0]));
    expect(h[0]!.p[0]).toBeCloseTo(1 + d[0] * 45, 4);
    expect(h[0]!).toMatchObject({ kind: 'vertex', selected: true });
    expect(h[1]!.kind).toBe('mid');
    expect(t.layer.handleLayer.probe().handles).toBe(2);
    expect(HIDE_HANDLE_STYLE.handlePx).toBe(16);
    expect(t.scene.getObjectByName('sv-hide-volume-handles')).toBeUndefined();
  });
});

describe('UT-9693 塗り: 正距円筒 1,024 × 512 の RGBA を mask2dContains で作り、写真の球の内側の面に貼る', () => {
  const contains = (shape: Mask2dShape, lat: number, lon: number): boolean =>
    mask2dContains(shape.type === 'rect' ? { id: '', ...shape } : { id: '', type: 'polygon', points: unwrapLongitudes(shape.points) }, lat, lon);
  it('a. 画素の中心の緯度・経度で mask2dContains と合う(継ぎ目を跨ぐ矩形の両端の列を含む)。編集中は橙、ほかは青、濃さ 0.35', () => {
    const [w, h] = PANO_MASK_FILL_SIZE;
    expect([w, h]).toEqual([1024, 512]);
    const px = panoMaskFillPixels([mask('s', SEAM), mask('p', POLY, { editing: true })], w, h);
    let painted = 0;
    let firstCol = 0;
    let lastCol = 0;
    const wrong: string[] = [];
    const alpha = Math.round(MASK_OVERLAY_ALPHA.visible * 255);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const lat = 90 - ((y + 0.5) / h) * 180;
        const lon = 180 - ((x + 0.5) / w) * 360;
        const inP = contains(POLY, lat, lon);
        const inS = contains(SEAM, lat, lon);
        const k = (y * w + x) * 4;
        const want = !inP && !inS ? [0, 0, 0, 0] : [...(inP ? MASK_OVERLAY_EDITING_RGB : MASK_OVERLAY_OTHER_RGB), alpha];
        if (px[k] !== want[0] || px[k + 1] !== want[1] || px[k + 2] !== want[2] || px[k + 3] !== want[3]) wrong.push(`${x},${y}`);
        if (!inP && !inS) continue;
        painted++;
        if (inS && x === 0) firstCol++;
        if (inS && x === w - 1) lastCol++;
      }
    }
    expect(wrong).toEqual([]);
    expect(painted).toBeGreaterThan(0);
    expect(firstCol).toBeGreaterThan(0);
    expect(lastCol).toBeGreaterThan(0);
  });
  it('b. fill が真なら面を出し(renderOrder −9・深度を比べない・書かない)、偽なら出さない。形が替わらなければ作り直さない', () => {
    const t = make();
    t.layer.update(base({ masks: [mask('a', RECT)], fill: true }));
    const f = t.layer.probe().fill;
    expect(f).toMatchObject({ visible: true, renderOrder: PANO_OVERLAY_RENDER_ORDER, depthTest: false, depthWrite: false });
    const n = f.builds;
    t.layer.update(base({ masks: [mask('a', RECT)], fill: true }));
    expect(t.layer.probe().fill.builds).toBe(n);
    t.layer.update(base({ masks: [mask('a', { ...RECT, latMax: 12 })], fill: true }));
    expect(t.layer.probe().fill.builds).toBe(n + 1);
    t.layer.update(base({ masks: [mask('a', RECT)], fill: false }));
    expect(t.layer.probe().fill.visible).toBe(false);
  });
  it('c. 輪郭の目が切のマスクも塗る(当たる範囲は全部)。読めない形は塗らない', () => {
    const bad: Mask2dShape = { type: 'polygon', points: [[0, 0], [10, 10], [0, 10], [10, 0]] };
    const px = panoMaskFillPixels([mask('a', RECT, { outlined: false }), mask('b', bad)], 64, 32);
    let n = 0;
    for (let i = 3; i < px.length; i += 4) if (px[i]! > 0) n++;
    expect(n).toBeGreaterThan(0);
    const only = panoMaskFillPixels([mask('b', bad)], 64, 32);
    expect(only.every((v) => v === 0)).toBe(true);
  });
});

describe('UT-9997 マスクの輪郭の橙は view/hide-volume.ts の MASK_OUTLINE_COLOR 1 つだけが持ち、写真の上の層と 3D の区画の輪郭の層が同じ定数を読む。パノラマの処理の欄の文字は 12 px', () => {
  const src = (p: string): string => readFileSync(join(process.cwd(), 'src/renderer', p), 'utf8');
  it('a. 色の値を持つのは hide-volume.ts だけ', () => {
    const layer = src('view/pano-mask-layer.ts');
    const viewport = src('app/viewport.ts');
    expect(src('view/hide-volume.ts')).toContain('export const MASK_OUTLINE_COLOR = 0xff8c1a;');
    expect(layer).not.toContain('0xff8c1a');
    expect(layer).not.toContain('PANO_MASK_OUTLINE_COLOR');
    expect(layer).toMatch(/import \{[^}]*\bMASK_OUTLINE_COLOR\b[^}]*\} from '\.\/hide-volume\.ts';/);
    expect(viewport).not.toContain('0xff8c1a');
    expect(viewport).toMatch(/import \{[^}]*\bMASK_OUTLINE_COLOR\b[^}]*\} from '\.\.\/view\/hide-volume\.ts';/);
    expect(viewport).toContain('color: MASK_OUTLINE_COLOR })');
  });
  it('b. パノラマの処理の欄(3D の属性の欄と共有)の文字は 12 px(3D の属性の欄 .mask-attributes と同じ)', () => {
    expect(src('app/mask-panorama-process.ts')).toContain('.process { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }');
    expect(src('app/mask-attributes.ts')).toContain('.mask-attributes { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; font-size: 12px; }');
  });
});
