// CloudView の色の受け手 setPaint と塗り直し(詳細設計 §15.10.3・§15.1.4)。WebGL を持たない three の Scene の上で試す。
// cloud-view.test.ts は 50KB を超えているので、ラベルの色の分をこのファイルに分ける。
import { BufferAttribute, PerspectiveCamera, Points, Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import { CloudView, type NodeLoader, type NodePaint } from '../../../src/renderer/view/cloud-view.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import type { DecodedNode } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const ROOT_BOX = { min: [0, 0, 0], max: [8, 8, 8] } as const;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function harness() {
  const resolves: ((r: Result<DecodedNode>) => void)[] = [];
  const loadNode = vi.fn<NodeLoader['loadNode']>(() => new Promise((resolve) => resolves.push(resolve)));
  const loader: NodeLoader = { loadNode, loadProxy: () => new Promise(() => undefined) };
  const selector: Pick<LodSelector, 'select'> = { select: () => ({ selected: [{ dataset: 3, name: 'r', points: 3, priority: 1 }], proxies: [] }) };
  const scene = new Scene();
  const view = new CloudView(scene, loader, { stats: () => undefined, changed: () => undefined }, { selector });
  view.setDatasets([3]);
  view.addPrepared(3, { rootBox: ROOT_BOX, matrix: IDENTITY, tree: new NodeTree({ nodes: [{ name: 'r', points: 3, offset: 0, size: 10 }], proxies: [] }, null), pointBytes: 24 });
  const camera = new PerspectiveCamera();
  const colorAttr = (): BufferAttribute => {
    let found: BufferAttribute | null = null;
    scene.traverse((o) => {
      if (o instanceof Points && o.name === '3/r') found = o.geometry.getAttribute('color') as BufferAttribute;
    });
    return found!;
  };
  return { view, loadNode, resolves, update: () => view.update(camera, 100), colorAttr };
}

describe('UT-1791 CloudView.setPaint はノードを載せるときに色の受け手を呼び、入切で読み直さず塗り直す', () => {
  it('1. 読み込みで受け手が (データセット, r0, indices, 元の色) で 1 回呼ばれ、戻りの色が属性に入る。2. 塗り直しで NodeLoader を呼ばず元の色から塗り直す', async () => {
    const h = harness();
    const original = Uint8Array.from([1, 1, 1, 2, 2, 2, 3, 3, 3]);
    const indices = Uint32Array.from([0, 2, 4]);
    let labelOn = true;
    const paint = vi.fn<NodePaint>((_d, _n, _i, colors) => {
      if (!labelOn) return colors;
      const out = colors.slice();
      out.set([255, 0, 0], 3);
      return out;
    });
    h.view.setPaint(paint);
    h.update();
    expect(h.loadNode).toHaveBeenCalledTimes(1);
    h.resolves[0]!(ok({ points: 3, positions: new Float32Array(9), colors: original, indices }));
    await flush();
    expect(paint).toHaveBeenCalledTimes(1);
    expect(paint).toHaveBeenCalledWith(3, 'r', indices, original);
    const attr = h.colorAttr();
    expect([...(attr.array as Uint8Array)]).toEqual([1, 1, 1, 255, 0, 0, 3, 3, 3]);
    expect([...original]).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3]);

    // ラベルの表示を切って塗り直す: 読み直さず、元の色の配列から書き直して needsUpdate を立てる。
    labelOn = false;
    const version = attr.version;
    h.view.repaint();
    expect(h.loadNode).toHaveBeenCalledTimes(1);
    expect(paint).toHaveBeenCalledTimes(2);
    expect([...(h.colorAttr().array as Uint8Array)]).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3]);
    expect(h.colorAttr().version).toBeGreaterThan(version);
    // 元の色の配列は変えない。
    expect([...original]).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3]);
  });

  it('受け手が元の色をそのまま返したノードに後で色を当てても、元の色の配列を書き換えない', async () => {
    const h = harness();
    const original = Uint8Array.from([1, 1, 1, 2, 2, 2, 3, 3, 3]);
    let on = false;
    h.view.setPaint((_d, _n, _i, colors) => (on ? Uint8Array.from([9, 9, 9, 9, 9, 9, 9, 9, 9]) : colors));
    h.update();
    h.resolves[0]!(ok({ points: 3, positions: new Float32Array(9), colors: original }));
    await flush();
    expect(h.colorAttr().array).toBe(original);
    on = true;
    h.view.repaint();
    expect([...(h.colorAttr().array as Uint8Array)]).toEqual([9, 9, 9, 9, 9, 9, 9, 9, 9]);
    expect([...original]).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3]);
    // 受け手を外すと元の色へ戻す。保持の写しの番号は indices が無ければ null。
    h.view.setPaint(null);
    expect([...(h.colorAttr().array as Uint8Array)]).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3]);
    expect(h.view.retainedIndices(3, 'r')).toBeNull();
  });

  it('retainedIndices は保持しているノードの番号の写しを返す', async () => {
    const h = harness();
    h.update();
    const indices = Uint32Array.from([1, 5, 6]);
    h.resolves[0]!(ok({ points: 3, positions: new Float32Array(9), colors: new Uint8Array(9), indices }));
    await flush();
    const copy = h.view.retainedIndices(3, 'r');
    expect(copy).toEqual(indices);
    expect(copy).not.toBe(indices);
    expect(h.view.retainedIndices(3, 'r0')).toBeNull();
  });
});
