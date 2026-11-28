// 3D モデルの renderer の側のタイル化したモデル(詳細設計 §19.3.4)。ライブラリから置く .svtiles の写しと位置の固定、目録とタイルのファイルの読み込み。
import { describe, expect, it } from 'vitest';
import type { FileRefDto } from '../../../src/shared/model3d-api.ts';
import { inputOf, rowFromRecord, transformBlocked } from '../../../src/renderer/services/model3d-scene.service.ts';
import { isTiledModelFile } from '../../../src/renderer/view/model3d/file-types.ts';
import { catalogHarness, openWith, placementInput, record } from './model3d-fakes.ts';

describe('タイル化したモデルの配置(詳細設計 §19.3.4)', () => {
  it('ライブラリの .svtiles を置くと目録と files の全部を写し、files と pinned を持つ配置にする', async () => {
    const h = catalogHarness();
    await openWith(h, []);
    const source = { type: 'library' as const, itemId: 'item-1', fileName: 'floor.svtiles', files: ['A1-g1-l0.glb', 'A1-g1-l1.glb'] };
    const placed = await h.catalog.place({ content: placementInput({ title: 'floor' }), source, icon: null });
    expect(placed.ok).toBe(true);
    const copies = h.bridge.prepareCopy.mock.calls.map((c) => [(c[1] as Extract<FileRefDto, { area: 'library' }>).name, c[3]]);
    expect(copies).toEqual([
      ['floor.svtiles', 'floor.svtiles'],
      ['A1-g1-l0.glb', 'A1-g1-l0.glb'],
      ['A1-g1-l1.glb', 'A1-g1-l1.glb'],
    ]);
    const input = h.bridge.placementPut.mock.calls[0]![2];
    expect(input.files).toEqual(['A1-g1-l0.glb', 'A1-g1-l1.glb']);
    expect(input.pinned).toBe(true);
    // files の無いアイテムは今までどおり。
    const g = catalogHarness();
    await openWith(g, []);
    await g.catalog.place({ content: placementInput({ title: 'box' }), source: { type: 'library', itemId: 'item-2', fileName: 'box.glb' }, icon: null });
    expect(g.bridge.placementPut.mock.calls[0]![2].pinned).toBeUndefined();
    expect(g.bridge.prepareCopy).toHaveBeenCalledTimes(1);
  });

  it('pinned の配置はギズモ・数値入力・再配置の対象にせず、書き戻しで files と pinned を落とさない', () => {
    const pinned = { ...rowFromRecord(record('A', 'v1', { files: ['A1-g1-l1.glb'], pinned: true })), visible: true, locked: false };
    expect(transformBlocked(pinned, new Set())).toBe(true);
    expect(inputOf(pinned.working)).toMatchObject({ files: ['A1-g1-l1.glb'], pinned: true });
    const plain = { ...rowFromRecord(record('B', 'v1')), visible: true, locked: false };
    expect(transformBlocked(plain, new Set())).toBe(false);
    expect('files' in inputOf(plain.working)).toBe(false);
  });

  it('isTiledModelFile は .svtiles を大文字小文字に依らず見分ける', () => {
    expect(isTiledModelFile('a.svtiles')).toBe(true);
    expect(isTiledModelFile('A.SVTILES')).toBe(true);
    expect(isTiledModelFile('a.glb')).toBe(false);
  });
});
