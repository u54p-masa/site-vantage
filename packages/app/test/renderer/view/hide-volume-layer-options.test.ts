// 輪郭の層の名前と色の差し替え(HideVolumeLayerOptions)、viewport の輪郭の effect に渡すセッションの形(hideOutlineSession)、
// 描く立体の最小の形(HideOutlineVolume)(詳細設計 §62.28。単体試験仕様 test-unit/mask.yml の UT-9366〜UT-9369)。
// hide-volume-layer.test.ts と同じく、WebGL を持たない three の Scene の上で HideVolumeLayer を直接作る。
import { Scene, type MeshBasicMaterial } from 'three';
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { describe, expect, it, vi } from 'vitest';
import { HIDE_FILL_STRIPE_COLORS } from '../../../src/renderer/view/hide-volume-fill.ts';
import { HIDE_FILL_GROUP_NAME, HIDE_OUTLINE_GROUP_NAME, HideVolumeLayer } from '../../../src/renderer/view/hide-volume-layer.ts';
import { HIDE_OUTLINE_COLOR, HIDE_OUTLINE_HOVER_COLOR, HIDE_PREVIEW_PX, hideOutlineItems, hideOutlineSession, type HideOutlineVolume, type HideVolumeLayerState } from '../../../src/renderer/view/hide-volume.ts';
import { placeRect, startCreateSession, startEditSession } from '../../../src/renderer/view/hide-volume-session.ts';

const P0 = { origin: [0, 0, 0] as const, orientationDeg: [0, 0, 0] as const };
const sq = (id: string, x0: number): HideOutlineVolume => ({ id, ...P0, vertices: [[x0, 0], [x0 + 2, 0], [x0 + 2, 2], [x0, 2]], bottom: 0, top: 3 });
const state = (volumes: readonly HideOutlineVolume[], hoverId: string | null = null, session: HideVolumeLayerState['session'] = null): HideVolumeLayerState => ({
  volumes,
  outlined: new Set(volumes.map((v) => v.id)),
  hoverId,
  session,
  fill: 'all',
});
const PREVIEW: HideVolumeLayerState['session'] = { id: null, ...P0, vertices: [[10, 0], [12, 0], [12, 2], [10, 2]], bottom: 0, top: 1 };
const lineColors = (layer: HideVolumeLayer): number[] => layer.materials().map((m: LineMaterial) => m.color.getHex());

describe('UT-9366 options 無しの層は今の名前と色', () => {
  it('群の名前・塗りの群の名前・probe の色', () => {
    const scene = new Scene();
    const layer = new HideVolumeLayer(scene);
    layer.update(state([sq('a', 0), sq('b', 5)], 'b', PREVIEW));
    expect(layer.group.name).toBe(HIDE_OUTLINE_GROUP_NAME);
    expect(layer.fillGroup.name).toBe(HIDE_FILL_GROUP_NAME);
    expect(layer.probe().map((p) => [p.id, p.color])).toEqual([
      ['a', HIDE_OUTLINE_COLOR],
      ['b', HIDE_OUTLINE_HOVER_COLOR],
    ]);
    expect(layer.probePreview()).toMatchObject({ color: HIDE_OUTLINE_COLOR, widthPx: HIDE_PREVIEW_PX });
    layer.setTopFill(true);
    expect((layer.plainTop()!.material as MeshBasicMaterial).color.getHex()).toBe(HIDE_OUTLINE_COLOR);
    layer.dispose();
  });
});

describe('UT-9367 options の名前と色を渡すと、群の名前が替わり、立体の線・塗りの縞・水色の上面にその色を使う(ホバーの線はマゼンタのまま)', () => {
  it("{ groupName: 'sv-mask-outline', fillGroupName: 'sv-mask-fill', color: 0x00a0ff }", () => {
    const scene = new Scene();
    const layer = new HideVolumeLayer(scene, { groupName: 'sv-mask-outline', fillGroupName: 'sv-mask-fill', color: 0x00a0ff });
    layer.update(state([sq('a', 0), sq('b', 5)], 'b', PREVIEW));
    expect(layer.group.name).toBe('sv-mask-outline');
    expect(layer.group.parent).toBe(scene);
    expect(layer.fillGroup.name).toBe('sv-mask-fill');
    expect(layer.probe().map((p) => [p.id, p.color])).toEqual([
      ['a', 0x00a0ff],
      ['b', HIDE_OUTLINE_HOVER_COLOR],
    ]);
    // 線の材質: ホバーの区画 b の 2 段(手前・奥)だけがマゼンタ、ほか(a とプレビュー)は options の色。
    const colors = lineColors(layer);
    expect(colors.filter((c) => c === HIDE_OUTLINE_HOVER_COLOR)).toHaveLength(2);
    expect(colors.filter((c) => c !== HIDE_OUTLINE_HOVER_COLOR).every((c) => c === 0x00a0ff)).toBe(true);
    // プレビューの線の決まり(立体の線と同じ色・底面の太さ)は今のまま。
    expect(layer.probePreview()).toMatchObject({ color: 0x00a0ff, widthPx: HIDE_PREVIEW_PX });
    layer.setTopFill(true);
    expect((layer.plainTop()!.material as MeshBasicMaterial).color.getHex()).toBe(0x00a0ff);
    layer.dispose();
  });
  it('縞の明るい帯の色(options 無しは HIDE_FILL_STRIPE_COLORS の黄)', () => {
    const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;
    for (const [options, color] of [
      [undefined, HIDE_FILL_STRIPE_COLORS[0]],
      [{ color: 0x00a0ff }, 0x00a0ff],
    ] as const) {
      // 縞のテクスチャの canvas を、塗った色を記録する偽物にする。
      const styles: string[] = [];
      const ctx = { set fillStyle(v: string) { styles.push(v); }, fillRect: () => {}, beginPath: () => {}, moveTo: () => {}, lineTo: () => {}, closePath: () => {}, fill: () => {} };
      vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
      try {
        const layer = new HideVolumeLayer(undefined, options);
        layer.update(state([sq('a', 0)]));
        expect(layer.fillMaterial()).not.toBeNull();
        expect(styles).toEqual([hex(HIDE_FILL_STRIPE_COLORS[1]), hex(color)]);
        layer.dispose();
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });
});

describe('UT-9368 hideOutlineSession はセッションの形を返し、置く前・セッション無し・客のセッションは null', () => {
  it('4 つの場合', () => {
    expect(hideOutlineSession(null, false)).toBeNull();
    const before = startCreateSession('N', null);
    expect(hideOutlineSession(before, false)).toBeNull();
    const placed = placeRect(before, [1, 2, 3]);
    const shape = placed.shape!;
    expect(hideOutlineSession(placed, false)).toEqual({ id: null, origin: shape.origin, orientationDeg: shape.orientationDeg, vertices: shape.vertices, bottom: shape.bottom, top: shape.top });
    const edit = startEditSession({ ...sq('x', 0), name: 'X', version: 2, shape: 'polygon', enabled: true });
    expect(hideOutlineSession(edit, false)).toMatchObject({ id: 'x' });
    expect(hideOutlineSession(placed, true)).toBeNull();
    expect(hideOutlineSession(edit, true)).toBeNull();
  });
});

describe('UT-9369 hideOutlineItems は { id, origin, orientationDeg, vertices, bottom, top } だけの volumes を受ける', () => {
  it('HideVolume の残りの項目を読まない', () => {
    const a = sq('a', 0);
    // 読まれた項目を記録する(HideVolume の name・enabled・shape・version を読めば分かる)。
    const read = new Set<string>();
    const watched = new Proxy(a, {
      get(t, k, r) {
        if (typeof k === 'string') read.add(k);
        return Reflect.get(t, k, r) as unknown;
      },
    });
    const items = hideOutlineItems(state([watched, sq('b', 5)], 'a'));
    expect(items.map((i) => i.id)).toEqual(['b', 'a']);
    expect(items[1]).toEqual({ ...a, hover: true, preview: false });
    expect([...read].filter((k) => !['id', 'origin', 'orientationDeg', 'vertices', 'bottom', 'top'].includes(k))).toEqual([]);
  });
});
