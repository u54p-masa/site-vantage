// renderer/edit/mask-list.ts(詳細設計 §4.26・§5.23。test-unit/app-edit.yml の UT-613・UT-614、app-edit-branches.yml の UT-W173、app-vertical-volume.yml の UT-1196)。
import { describe, expect, it } from 'vitest';
import type { Mask2d, Vec3, Volume } from '@bundle-editor/core/geometry';
import { mask2dCenter, maskListItems, panoMarks, volumeCamera, type CountResult } from '../../../src/renderer/edit/mask-list.ts';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { volumeShapeKey } from '../../../src/shared/edit-keys.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import { A, B, M, near, t, v0 } from './fixtures.ts';
import { V1, withoutOrientation } from './vertical-fixtures.ts';

const pano = (index: number) => ({ key: `0/${String(index).padStart(5, '0')}`, dataset: 0, index, name: String(index).padStart(5, '0') });
const SUMMARY = { datasets: [{ position: 0, folder: 'ds-a', displayName: 'DS A' }], panoramas: [pano(0), pano(1), pano(2)] } as unknown as Pick<
  BundleSummary,
  'datasets' | 'panoramas'
>;
const [P, Q, R] = ['0/00000', '0/00001', '0/00002'];

describe('UT-613 一覧の項目はボリュームの後に 2D マスクを並べ、効く範囲と左の一覧の「● N」は今の鍵の数え上げの結果から作る', () => {
  const value: ProjectValue = { ...v0(), volumes: [A, { ...B, panorama: { method: 'none', strengthDeg: 1, fillColor: '#808080' } }], masks2d: [M] };
  const keyOf = (v: Volume) => volumeShapeKey(v, value.export.occlusion);
  const counts = new Map<string, CountResult>([
    [keyOf(A), { done: 4, total: 4, found: new Set([P!, Q!]) }],
    [keyOf(B), { done: 1, total: 4, found: new Set([P!]) }],
  ]);

  it('UT-613 1〜4', () => {
    const items = maskListItems(value, counts, SUMMARY, 'available', t);
    expect(items.map((i) => i.id)).toEqual(['A', 'B', 'M']);
    expect(items[2]!.name).toBe('パノラママスク 1');
    expect(items.map((i) => i.range)).toEqual(['写る 2 枚', '数え中 1 / 4(パノラマ: 無し)', 'DS A / 00000']);
    const empty = new Map(counts);
    empty.set(keyOf(A), { done: 4, total: 4, found: new Set() });
    expect(maskListItems(value, empty, SUMMARY, 'available', t)[0]!.range).toBe('写らない');
    const marks = panoMarks(value, counts, SUMMARY, 'available');
    expect([marks.get(P!), marks.get(Q!), marks.has(R!)]).toEqual([2, 1, false]);
    const renamed = { ...value, volumes: [{ ...A, name: '別の名前' }, value.volumes[1]!] };
    expect(maskListItems(renamed, counts, SUMMARY, 'available', t).map((i) => i.range)).toEqual(items.map((i) => i.range));
  });
});

describe('UT-614 一覧から移るとき、ボリュームは水平の向きを保って全体を画面の 6 割に収め、2D マスクは中心の方向を向く', () => {
  /** カメラの位置・向きから点の NDC(縦は縦の半幅、横は横の半幅で割る)。 */
  function ndc(position: Vec3, dir: Vec3, q: Vec3, fovY: number, aspect: number): [number, number] {
    const right: Vec3 = [dir[1], -dir[0], 0];
    const rn = Math.hypot(...right);
    const r: Vec3 = [right[0] / rn, right[1] / rn, 0];
    const up: Vec3 = [r[1] * dir[2] - r[2] * dir[1], r[2] * dir[0] - r[0] * dir[2], r[0] * dir[1] - r[1] * dir[0]];
    const v: Vec3 = [q[0] - position[0], q[1] - position[1], q[2] - position[2]];
    const z = v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2];
    const x = v[0] * r[0] + v[1] * r[1];
    const y = v[0] * up[0] + v[1] * up[1] + v[2] * up[2];
    const ty = Math.tan((fovY * Math.PI) / 360);
    return [x / z / (ty * aspect), y / z / ty];
  }

  it('UT-614 1. 水平の向き +y を保ち、注視点は外接箱の中心で、8 隅は縦横それぞれ半幅の 0.6 倍以内', () => {
    const dir: Vec3 = [0, 1, 0];
    for (const zTop of [2, 20]) {
      const v: Volume = { ...A, zTop };
      const fit = volumeCamera(v, dir, 60, 1.5);
      expect(fit.target.map((n) => Math.round(n * 1e9) / 1e9)).toEqual([0, 0, zTop / 2]);
      const along = [fit.target[0] - fit.position[0], fit.target[1] - fit.position[1], fit.target[2] - fit.position[2]];
      expect(near(along[0]!, 0) && near(along[2]!, 0) && along[1]! > 0).toBe(true);
      for (let c = 0; c < 8; c++) {
        const q: Vec3 = [c & 4 ? 2 : -2, c & 2 ? 1 : -1, c & 1 ? zTop : 0];
        const [x, y] = ndc(fit.position, dir, q, 60, 1.5);
        expect(Math.abs(x)).toBeLessThanOrEqual(0.6 + 1e-9);
        expect(Math.abs(y)).toBeLessThanOrEqual(0.6 + 1e-9);
      }
    }
  });

  it('UT-614 2. 外接球の見かけの半径は縦の半画角の 6 割(比 0.6 ± 1e-6)で、距離を 1% 変えると外れる', () => {
    const tanHalfY = Math.tan((60 * Math.PI) / 360);
    /** 外接球の見かけの半径を縦の半画角の tan で割った比。 */
    const ratio = (r: number, distance: number) => Math.tan(Math.asin(r / distance)) / tanHalfY;
    for (const zTop of [2, 20]) {
      const fit = volumeCamera({ ...A, zTop }, [0, 1, 0], 60, 1.5);
      // 外接箱は x −2〜2・y −1〜1・z 0〜zTop。r はその対角の半分を手で求める。
      const r = Math.hypot(4, 2, zTop) / 2;
      const distance = Math.hypot(fit.target[0] - fit.position[0], fit.target[1] - fit.position[1], fit.target[2] - fit.position[2]);
      expect(Math.abs(ratio(r, distance) - 0.6)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(ratio(r, distance * 1.01) - 0.6)).toBeGreaterThan(1e-6);
      expect(Math.abs(ratio(r, distance * 0.99) - 0.6)).toBeGreaterThan(1e-6);
    }
  });

  it('UT-614 3. 2D マスクの中心の方向', () => {
    expect(mask2dCenter(M)).toEqual([15, 35]);
    const across: Mask2d = { ...M, shape: { type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -170 } };
    const [lat, lon] = mask2dCenter(across);
    expect(lat).toBe(15);
    expect(Math.abs(Math.abs(lon) - 180)).toBeLessThanOrEqual(1e-9);
  });
});

describe('UT-W173 一覧の残りの枝: 要約に無い地点とデータセット、数えられない状態と結果の無い鍵、無い対象の 2D マスク、多角形のボリュームと 2D マスクの中心', () => {
  it('UT-W173 1. 地点の文言は要約に無い鍵なら鍵のまま、データセットが無ければ表示名を空にする', async () => {
    const { panoLabel } = await import('../../../src/renderer/edit/mask-list.ts');
    const summary = { datasets: [], panoramas: [{ key: '5/00007', dataset: 5, index: 7, name: '00007' }] } as unknown as Pick<BundleSummary, 'datasets' | 'panoramas'>;
    expect(panoLabel(summary, '9/00001')).toBe('9/00001');
    expect(panoLabel(summary, '5/00007')).toBe(' / 00007');
    expect(panoLabel(SUMMARY, P!)).toBe('DS A / 00000');
  });

  it('UT-W173 2. 効く範囲と属性の文言は failed なら「数えられません」、結果が無ければ 0 / 0、available なら属性の文言は null', async () => {
    const { panoramasNote, volumeRange } = await import('../../../src/renderer/edit/mask-list.ts');
    expect(volumeRange(A, undefined, 'failed', t)).toBe(t('maskList.rangeFailed'));
    expect(volumeRange(A, undefined, 'available', t)).toBe(t('maskList.counting', { done: 0, total: 0 }));
    expect(volumeRange(A, undefined, 'available', t)).toBe('数え中 0 / 0');
    expect(panoramasNote('available', t)).toBeNull();
    expect(panoramasNote('failed', t)).toBe(t('maskAttr.countUnavailable'));
  });

  it('UT-W173 3. 無い対象の 2D マスクは「フォルダ / 番号」で印に数えず、数えられないときと結果の無い鍵はボリュームを印に数えない', async () => {
    const { foundPanoramas } = await import('../../../src/renderer/edit/mask-list.ts');
    const lost: Mask2d = { ...M, id: 'L', target: { dataset: 'ds-z', index: 9 } };
    const value: ProjectValue = { ...v0(), volumes: [A, B], masks2d: [M, lost] };
    const counts = new Map<string, CountResult>([[volumeShapeKey(A, value.export.occlusion), { done: 2, total: 2, found: new Set([Q!, P!]) }]]);
    expect(maskListItems(value, counts, SUMMARY, 'available', t)[3]!.range).toBe('ds-z / 9');
    expect([...panoMarks(value, counts, SUMMARY, 'available')]).toEqual([[P, 2], [Q, 1]]);
    for (const availability of ['unavailable', 'failed'] as const) expect([...panoMarks(value, counts, SUMMARY, availability)]).toEqual([[P, 1]]);
    expect(foundPanoramas(A, value, counts, SUMMARY)).toEqual([P, Q]);
    expect(foundPanoramas(B, value, counts, SUMMARY)).toEqual([]);
  });

  it('UT-W173 4. 多角形のボリュームは同じ外接箱の矩形と同じカメラ、多角形の 2D マスクの中心は経度をほどいて平均する', () => {
    const square: Volume = { ...B, shape: { type: 'rect', center: [1, 1], width: 2, depth: 2, rotationDeg: 0 } };
    const dir: Vec3 = [0.3, 1, -0.4];
    expect(volumeCamera(B, dir, 50, 1.5)).toEqual(volumeCamera(square, dir, 50, 1.5));
    expect(volumeCamera(B, dir, 50, 1.5).target).toEqual([1, 1, 0.5]);
    const [lat, lon] = mask2dCenter({ ...M, shape: { type: 'polygon', points: [[0, 170], [10, -170], [-10, 175]] } });
    expect([lat, near(lon, (170 + 190 + 175) / 3)]).toEqual([0, true]);
    expect(mask2dCenter({ ...M, shape: { type: 'polygon', points: [] } }).every(Number.isNaN)).toBe(true);
  });
});

describe('UT-918 一覧の処理の表記は点群への処理 4 つとパノラマへの処理 4 つの 16 通りを「・」でつなぎ、ツールチップは値を添えた「点群: 〜 / パノラマ: 〜」、2D マスクは書き出し設定の方式と値', () => {
  const CLOUD = ['cut', 'blur', 'mosaic', 'fill'] as const;
  const PANO = ['gaussian', 'mosaic', 'fill', 'none'] as const;
  const itemOf = (cloud: (typeof CLOUD)[number], pano: (typeof PANO)[number]) => {
    const volume: Volume = {
      ...A,
      pointCloud: { method: cloud, strengthCm: 12, fillColor: 'average' },
      panorama: { method: pano, strengthDeg: 2.5, fillColor: '#010203' },
    };
    return maskListItems({ ...v0(), volumes: [volume], masks2d: [] }, new Map(), SUMMARY, 'unavailable', t)[0]!;
  };
  const cloudName = ['切り取り', 'ぼかす', 'モザイク', 'べた塗り'];
  const panoName = ['ぼかす', 'モザイク', 'べた塗り', '無し'];

  it('UT-918 1', () => {
    const texts = CLOUD.flatMap((c) => PANO.map((p) => itemOf(c, p).process));
    expect(texts).toEqual(cloudName.flatMap((c) => panoName.map((p) => `${c}・${p}`)));
  });

  it('UT-918 2', () => {
    const tips: string[] = [];
    const ranges: string[] = [];
    for (const c of CLOUD) {
      for (const p of PANO) {
        const item = itemOf(c, p);
        tips.push(item.tooltip.split('\n')[0]!);
        ranges.push(item.tooltip.split('\n').slice(1).join('\n') === item.range ? 'ok' : item.tooltip);
      }
    }
    const cloudValue = ['切り取り', 'ぼかす 12 cm', 'モザイク 12 cm', 'べた塗り 平均色'];
    const panoValue = ['ぼかす 2.5°', 'モザイク 2.5°', 'べた塗り #010203', '無し'];
    expect(tips).toEqual(cloudValue.flatMap((c) => panoValue.map((p) => `点群: ${c} / パノラマ: ${p}`)));
    expect(ranges).toEqual(Array.from({ length: 16 }, () => 'ok'));
  });

  it('UT-918 3', () => {
    const mask2d = (panorama: Mask2d['panorama']) => maskListItems({ ...v0(), volumes: [], masks2d: [{ ...M, panorama }], export: { panorama: { method: 'mosaic', strengthDeg: 4 } } }, new Map(), SUMMARY, 'available', t)[0]!;
    const rows = ([{ method: 'gaussian' }, { method: 'mosaic', strengthDeg: 0.5 }, { method: 'fill', fillColor: 'average' }, { method: 'fill', fillColor: '#ABCDEF' }] as Mask2d['panorama'][]).map((p) => {
      const item = mask2d(p);
      return [item.process, item.tooltip.split('\n')[0]];
    });
    expect(rows).toEqual([
      ['ぼかす', 'パノラマ: ぼかす 1.0°'],
      ['モザイク', 'パノラマ: モザイク 0.5°'],
      ['べた塗り', 'パノラマ: べた塗り 平均色'],
      ['べた塗り', 'パノラマ: べた塗り #abcdef'],
    ]);
  });
});

// ---- 垂直のボリューム(詳細設計 §4.59。単体試験仕様 test-unit/app-vertical-volume.yml の UT-1196) ----

describe('UT-1196 一覧の項目はボリュームに向きを、2D マスクに null を持つ', () => {
  it('UT-1196 1', () => {
    const value: ProjectValue = { ...v0(), volumes: [withoutOrientation(A), V1], masks2d: [M] };
    const items = maskListItems(value, new Map(), SUMMARY, 'available', t);
    expect(items.map((i) => [i.kind, i.orientation])).toEqual([
      ['volume', 'horizontal'],
      ['volume', 'vertical'],
      ['mask2d', null],
    ]);
  });
});

// ---- 2D マスクごとの処理(詳細設計 §4.49.4。単体試験仕様 test-unit/mask2d-process.yml の UT-1660) ----

describe('UT-1660 一覧の 2D マスクの表記はマスクごとの値で、書き出し設定を見ない', () => {
  it('UT-1660 1', () => {
    const value: ProjectValue = {
      ...v0(),
      volumes: [],
      masks2d: [
        { ...M, panorama: { method: 'mosaic', strengthDeg: 2 } },
        { ...M, id: 'N', panorama: { method: 'fill', fillColor: 'average' } },
      ],
      export: { panorama: { method: 'mosaic', strengthDeg: 4 } },
    };
    const rows = maskListItems(value, new Map(), SUMMARY, 'available', t).map((item) => [item.process, item.tooltip.split('\n')[0]]);
    expect(rows).toEqual([
      ['モザイク', 'パノラマ: モザイク 2.0°'],
      ['べた塗り', 'パノラマ: べた塗り 平均色'],
    ]);
  });
});
