// crop-layer.ts の辺の色(詳細設計 §58.15)。WebGL を持たない three の群で試す。
import { LineBasicMaterial, PerspectiveCamera, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { CROP_EDGE_COLOR, type CropBox } from '../../../src/renderer/view/crop-box.ts';
import { CropLayer } from '../../../src/renderer/view/crop-layer.ts';

const BOX: CropBox = { center: [1, 2, 3], size: [2, 2, 2], yaw: 0.2 };

describe('UT-6526 CropLayer は edgeColor を渡すとその色で辺を描き、無ければ黄', () => {
  it('UT-6526 handles 空で edgeColor #7fd3ff と無し', () => {
    const layer = new CropLayer(new Scene(), new PerspectiveCamera());
    const edgeHex = (): string => {
      const lines = layer.materials().filter((m): m is LineBasicMaterial => m instanceof LineBasicMaterial);
      expect(lines.length).toBe(1);
      return `#${lines[0]!.color.getHexString()}`;
    };
    layer.update({ box: BOX, handles: [], hover: null, edgeColor: '#7fd3ff', metersPerPx: () => 0.01 });
    expect(layer.group.visible).toBe(true);
    expect(edgeHex()).toBe('#7fd3ff');
    layer.update({ box: BOX, handles: [], hover: null, metersPerPx: () => 0.01 });
    expect(edgeHex()).toBe(CROP_EDGE_COLOR);
    layer.dispose();
  });
});
