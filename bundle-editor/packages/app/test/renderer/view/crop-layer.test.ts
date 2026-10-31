// renderer/view/crop-layer.ts(詳細設計 §4.34。test-unit/app-cloud-crop.yml の UT-829)。three の群と材質は WebGL なしで作れる。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Color, LineBasicMaterial, Mesh, MeshBasicMaterial, Quaternion, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { CROP_COLOR, CROP_HOVER_COLOR, cropHandles, type CropBox, type CropHandle } from '../../../src/renderer/view/crop-box.ts';
import { CropLayer } from '../../../src/renderer/view/crop-layer.ts';

const BOX: CropBox = { center: [0, 0, 0], size: [4, 2, 6], rotation: [1, 0, 0, 0] };
const colorOf = (m: MeshBasicMaterial | LineBasicMaterial): string => `#${m.color.getHexString()}`;

function layer(hover: CropHandle | null) {
  const scene = new Scene();
  const l = new CropLayer(scene);
  l.update({ box: BOX, handles: cropHandles(BOX, [10, 10, 10], 0.7), hover, metersPerPx: () => 0.01, facing: new Quaternion() });
  return { l, scene };
}

describe('UT-829 CropLayer の辺とハンドルの材質は transparent 真・depthTest 偽で、色は CROP_COLOR とカーソルを載せた白、パノラマ表示の間は群ごと隠す', () => {
  it('UT-829 1. a', () => {
    const { l } = layer(null);
    const mats = l.materials() as (MeshBasicMaterial | LineBasicMaterial)[];
    // 辺 1・面の丸 6・軸の線 3・円弧 3。
    expect(mats).toHaveLength(13);
    for (const m of mats) {
      expect([m.transparent, m.depthTest]).toEqual([true, false]);
      expect(colorOf(m)).toBe(`#${new Color(CROP_COLOR).getHexString()}`);
    }
  });

  it('UT-829 2. b 載せた丸だけ白・c パノラマ表示で隠す', () => {
    const hover: CropHandle = { kind: 'face', axis: 0, sign: 1 };
    const { l } = layer(hover);
    const dots = l.group.children.filter((o): o is Mesh => o instanceof Mesh);
    const white = dots.filter((d) => colorOf(d.material as MeshBasicMaterial) === `#${new Color(CROP_HOVER_COLOR).getHexString()}`);
    expect(white).toHaveLength(1);
    expect(white[0]!.position.toArray()).toEqual([2, 0, 0]);
    expect(l.materials().filter((m) => colorOf(m as MeshBasicMaterial) === `#${new Color(CROP_COLOR).getHexString()}`)).toHaveLength(12);
    l.setVisible(false);
    expect(l.group.visible).toBe(false);
    // 面の丸は画面で直径 14 px(1 px = 0.01 m)。
    expect(dots[0]!.scale.x).toBeCloseTo(0.14, 9);
  });

  it('UT-829 3. d crop-layer.ts と map-renderer.ts は色を crop-box.ts から import し、値を直書きしない', () => {
    for (const path of ['packages/app/src/renderer/view/crop-layer.ts', 'packages/app/src/renderer/map/map-renderer.ts']) {
      const src = readFileSync(join(process.cwd(), path), 'utf8');
      expect(src).toMatch(/import \{[^}]*\bCROP_COLOR\b[^}]*\} from '\.\.\/view\/crop-box\.ts'|import \{[^}]*\bCROP_COLOR\b[^}]*\} from '\.\/crop-box\.ts'/);
      expect(src.toLowerCase()).not.toContain(CROP_COLOR.toLowerCase());
    }
  });
});
