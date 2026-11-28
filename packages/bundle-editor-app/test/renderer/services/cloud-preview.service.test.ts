// renderer/services/cloud-preview.service.ts の点群のプレビューの状態(詳細設計 §4.52・§5.43。test-unit/app-cloud-process-preview.yml の UT-1068〜UT-1072、test-unit/app-vertical-volume.yml の UT-1195)。
// 要求の口は edit-fakes.ts の偽物(MaskRequests の型から導出)、判定を当てる口は受けた判定を記録する偽物にする。
import { describe, expect, it } from 'vitest';
import { CLOUD_PREVIEW_CUT, CLOUD_PREVIEW_KEEP, type CloudPreviewJudge, type Volume, type VolumePaint } from '@bundle-editor/core/geometry';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { cloudPaintKey, CloudPreviewService, previewEntries } from '../../../src/renderer/services/cloud-preview.service.ts';
import { A, B, v0 } from '../edit/fixtures.ts';
import { fakeRequests } from './edit-fakes.ts';
import { V1, withoutOrientation, withPlane } from '../edit/vertical-fixtures.ts';

const tick = () => new Promise((r) => setTimeout(r, 0));

/** 中心 (x, 0)・1 m 四方・z 0〜2 の矩形のボリューム。 */
const at = (id: string, x: number, pointCloud: Volume['pointCloud']): Volume => ({
  id,
  name: id,
  shape: { type: 'rect', center: [x, 0], width: 1, depth: 1, rotationDeg: 0 },
  zBottom: 0,
  zTop: 2,
  pointCloud,
  panorama: { method: 'none' },
});
const CUT = at('cut', 0, { method: 'cut' });
const RED = at('red', 2, { method: 'fill', fillColor: '#FF0000' });
const BLUR = at('blur', 4, { method: 'blur', strengthCm: 10 });
const AVG = at('avg', 6, { method: 'fill', fillColor: 'average' });
/** 自己交差の多角形(判定に入れない)。 */
const BOW: Volume = {
  ...CUT,
  id: 'bow',
  shape: {
    type: 'polygon',
    points: [
      [0, 0],
      [1, 1],
      [1, 0],
      [0, 1],
    ],
  },
};
const green: VolumePaint = { kind: 'color', rgb: [0, 255, 0] };
const gray: VolumePaint = { kind: 'color', rgb: [9, 9, 9] };

function world(volumes: readonly Volume[]) {
  let value: ProjectValue = { ...v0(), volumes };
  const f = fakeRequests();
  const applied: (CloudPreviewJudge | null)[] = [];
  const service = new CloudPreviewService({ requests: f.requests, value: () => value, sink: () => ({ apply: (j) => void applied.push(j) }) });
  service.setServiceState('ready');
  return {
    f,
    service,
    applied,
    set: (vs: readonly Volume[]) => {
      value = { ...value, volumes: vs };
    },
  };
}

/** 判定の結果を点ごとに並べる(ボリュームの中心と外)。 */
const probe = (judge: CloudPreviewJudge | null | undefined): number[] => [0, 2, 4, 6, 9].map((x) => judge!.judge([x, 0, 1]));
const packed = (rgb: readonly number[]): number => (rgb[0]! << 16) | (rgb[1]! << 8) | rgb[2]!;

describe('UT-1068 ON にすると、集計の要らないボリュームだけなら要求を出さずにすぐ判定を当て、OFF で null を当てる', () => {
  it('UT-1068 1. 切り取りと色を決めたべた塗り', () => {
    const w = world([CUT, RED]);
    w.service.refresh();
    expect(w.applied).toEqual([]);
    w.service.setEnabled(true);
    expect(w.f.cloudPreview).toHaveLength(0);
    expect(w.applied).toHaveLength(1);
    expect(probe(w.applied[0])).toEqual([CLOUD_PREVIEW_CUT, packed([255, 0, 0]), CLOUD_PREVIEW_KEEP, CLOUD_PREVIEW_KEEP, CLOUD_PREVIEW_KEEP]);
    expect([w.service.busy(), w.service.enabled()]).toEqual([false, true]);
    w.service.setEnabled(false);
    expect(w.applied.at(-1)).toBeNull();
    // 同じ値への切り替えは何もしない。
    w.service.setEnabled(false);
    expect(w.applied).toHaveLength(2);
  });
});

describe('UT-1069 集計の要るボリュームは足りない鍵の分だけ id を鍵にして求め、作っている間は前の見え方を残し、そろってから当てる', () => {
  it('UT-1069 1. 最初の要求・控えの再利用・変えたボリュームだけの求め直し', async () => {
    const w = world([CUT, BLUR, AVG]);
    w.service.setEnabled(true);
    expect(w.f.cloudPreview).toHaveLength(1);
    const first = w.f.cloudPreview[0]!;
    expect(first.args.volumes.map((v) => v.id)).toEqual([cloudPaintKey(BLUR, { pointCloud: { method: 'blur', strengthCm: 10, fillColor: '#808080' } }), cloudPaintKey(AVG, { pointCloud: { method: 'fill', strengthCm: 5, fillColor: 'average' } })]);
    expect(first.args.volumes.map((v) => v.name)).toEqual(['blur', 'avg']);
    expect([w.service.busy(), w.applied.length]).toEqual([true, 0]);
    first.resolve({ paints: [{ id: first.args.volumes[0]!.id, paint: green }, { id: first.args.volumes[1]!.id, paint: gray }], invalid: [] });
    await tick();
    expect([w.service.busy(), w.applied.length, w.service.cachedPaints]).toEqual([false, 1, 2]);
    expect(probe(w.applied[0])).toEqual([CLOUD_PREVIEW_CUT, CLOUD_PREVIEW_KEEP, packed([0, 255, 0]), packed([9, 9, 9]), CLOUD_PREVIEW_KEEP]);
    // 名前とパノラマへの処理を変えても求め直さない。
    w.set([CUT, { ...BLUR, name: 'renamed', panorama: { method: 'gaussian' } }, AVG]);
    w.service.refresh();
    expect([w.f.cloudPreview.length, w.applied.length]).toEqual([1, 2]);
    // 強さを変えたボリュームだけ求め、使わなくなった鍵は当てた時点で捨てる。
    const blur20 = { ...BLUR, pointCloud: { method: 'blur' as const, strengthCm: 20 } };
    w.set([CUT, blur20, AVG]);
    w.service.refresh();
    expect(w.f.cloudPreview).toHaveLength(2);
    expect(w.f.cloudPreview[1]!.args.volumes.map((v) => v.name)).toEqual(['blur']);
    w.f.cloudPreview[1]!.resolve({ paints: [{ id: w.f.cloudPreview[1]!.args.volumes[0]!.id, paint: gray }], invalid: [] });
    await tick();
    expect([w.applied.length, w.service.cachedPaints]).toEqual([3, 2]);
  });

  it('UT-1069 2. 同じ鍵のボリュームは 1 度だけ求め、自己交差のボリュームは判定に入れない', () => {
    const twin = { ...BLUR, id: 'twin', name: 'twin' };
    const w = world([BLUR, twin, BOW]);
    w.service.setEnabled(true);
    expect(w.f.cloudPreview[0]!.args.volumes.map((v) => v.name)).toEqual(['blur']);
    expect(previewEntries([BLUR, BOW, CUT]).map((e) => [e.volume.id, e.collect])).toEqual([
      ['blur', true],
      ['cut', false],
    ]);
  });

  it('UT-1069 3. 走っている要求の後の作り直しは前の要求を取り消し、前の結果は捨てる', async () => {
    const w = world([BLUR]);
    w.service.setEnabled(true);
    const first = w.f.cloudPreview[0]!;
    w.set([{ ...BLUR, zTop: 3 }]);
    w.service.refresh();
    expect(first.signal.aborted).toBe(true);
    first.resolve({ paints: [{ id: first.args.volumes[0]!.id, paint: green }], invalid: [] });
    await tick();
    expect(w.applied).toHaveLength(0);
    // 形を戻すと控えに無いので求め直す(前の結果は捨てた)。値を切り取りに替えれば要求を取り消してすぐ当てる。
    w.set([{ ...BLUR, pointCloud: { method: 'cut' } }]);
    w.service.refresh();
    expect([w.f.cloudPreview[1]!.signal.aborted, w.applied.length, w.service.busy()]).toEqual([true, 1, false]);
  });
});

describe('UT-1070 ドラッグの間・OFF・ヘルパーが ready でない間は求めず、ready に戻ったら作り直す', () => {
  it('UT-1070 1. ドラッグと状態', () => {
    const w = world([BLUR]);
    w.service.setServiceState('starting');
    w.service.setEnabled(true);
    expect([w.f.cloudPreview.length, w.applied.length]).toEqual([0, 0]);
    w.service.setDragging(true);
    w.service.setServiceState('ready');
    expect(w.f.cloudPreview).toHaveLength(0);
    w.service.setDragging(false);
    w.service.setServiceState('starting');
    w.service.setServiceState('ready');
    expect(w.f.cloudPreview).toHaveLength(1);
    // ready のままの知らせでは作り直さない。
    w.service.setServiceState('ready');
    expect(w.f.cloudPreview).toHaveLength(1);
  });
});

describe('UT-1071 中断とヘルパーの起こし直しは前の見え方を残し、ほかの誤りは error に出し、OFF・作り直し・reset で消す', () => {
  it('UT-1071 1. 誤りの扱い', async () => {
    const w = world([BLUR]);
    w.service.setEnabled(true);
    w.f.cloudPreview[0]!.reject({ code: 'ABORTED', params: {} });
    await tick();
    expect([w.service.error(), w.service.busy(), w.applied.length]).toEqual([null, false, 0]);
    w.service.refresh();
    w.f.cloudPreview[1]!.reject({ code: 'MASK_SERVICE_UNAVAILABLE', params: {} });
    await tick();
    expect(w.service.error()).toBeNull();
    w.service.refresh();
    w.f.cloudPreview[2]!.reject({ code: 'VOXEL_LIMIT', params: { id: 'k' } });
    await tick();
    expect(w.service.error()).toEqual({ code: 'VOXEL_LIMIT', params: { id: 'k' } });
    // 集計の要らない形に替えると、すぐ当てて誤りを消す。
    w.set([CUT]);
    w.service.refresh();
    expect([w.service.error(), w.applied.length]).toEqual([null, 1]);
    w.set([BLUR]);
    w.service.refresh();
    w.f.cloudPreview[3]!.reject(new Error('x'));
    await tick();
    expect(w.service.error()).toEqual({ code: 'INTERNAL', params: { message: 'x' } });
    w.service.setEnabled(false);
    expect([w.service.error(), w.applied.at(-1)]).toEqual([null, null]);
  });

  it('UT-1071 2. reset は要求を取り消し、OFF にして控えを捨てる', async () => {
    const w = world([BLUR]);
    w.service.setEnabled(true);
    w.f.cloudPreview[0]!.resolve({ paints: [{ id: w.f.cloudPreview[0]!.args.volumes[0]!.id, paint: green }], invalid: [] });
    await tick();
    w.set([{ ...BLUR, zTop: 5 }]);
    w.service.refresh();
    w.service.reset();
    expect([w.f.cloudPreview[1]!.signal.aborted, w.service.enabled(), w.service.busy(), w.service.cachedPaints, w.applied.at(-1)]).toEqual([true, false, false, 0, null]);
  });
});

describe('UT-1072 控えの鍵は形・高さ・方式と、その方式が使う値(ぼかす・モザイクは強さ、べた塗りは色)だけで決まる', () => {
  it('UT-1072 1. 鍵の同じ・違う組', () => {
    const key = (v: Volume): string => previewEntries([v])[0]!.key;
    const base = key(BLUR);
    expect([
      key({ ...BLUR, name: 'x' }),
      key({ ...BLUR, pointCloud: { method: 'blur', strengthCm: 10, fillColor: '#123456' } }),
      key({ ...BLUR, panorama: { method: 'fill' } }),
    ]).toEqual([base, base, base]);
    const others = [
      key({ ...BLUR, pointCloud: { method: 'blur', strengthCm: 11 } }),
      key({ ...BLUR, pointCloud: { method: 'mosaic', strengthCm: 10 } }),
      key({ ...BLUR, zBottom: -1 }),
      key({ ...BLUR, shape: { type: 'rect', center: [4, 0.5], width: 1, depth: 1, rotationDeg: 0 } }),
    ];
    expect(new Set([base, ...others]).size).toBe(5);
    expect(key({ ...AVG, pointCloud: { method: 'fill', strengthCm: 9, fillColor: 'average' } })).toBe(key(AVG));
    expect(key({ ...AVG, pointCloud: { method: 'fill', fillColor: '#000000' } })).not.toBe(key(AVG));
    expect([A, B].map((v) => previewEntries([v])[0]!.collect)).toEqual([false, false]);
  });
});

// ---- 垂直のボリューム(詳細設計 §2.22。単体試験仕様 test-unit/app-vertical-volume.yml の UT-1195) ----

describe('UT-1195 点群の塗り方の控えの鍵は向きと面を含み、向きを省いたものと horizontal は同じ鍵', () => {
  it('UT-1195 1・2', () => {
    const blur = { pointCloud: { method: 'blur', strengthCm: 5, fillColor: '#808080' } } as const;
    const a = withoutOrientation({ ...V1, pointCloud: blur.pointCloud });
    const key = (v: Volume): string => cloudPaintKey(v, blur);
    expect(key(a)).toBe(key({ ...a, orientation: 'horizontal' }));
    const vertical = { ...V1, pointCloud: blur.pointCloud };
    expect(new Set([key(a), key(vertical), key(withPlane(vertical, { headingDeg: 91 }))]).size).toBe(3);
  });
});
