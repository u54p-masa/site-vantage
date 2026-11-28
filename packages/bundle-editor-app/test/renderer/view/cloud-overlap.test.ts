// renderer/view/cloud-overlap.ts・cloud-material.ts・cloud-view.ts・point-pick.ts の重なりの整理(詳細設計 §4.73。test-unit/app-cloud-overlap-winner.yml の UT-1880〜UT-1882・UT-1897・UT-1898)。
import { BufferGeometry, Matrix4, PerspectiveCamera, Scene, type BufferAttribute, type Points } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CLOUD_VERTEX_SHADER, createCloudMaterial, createSharedUniforms } from '../../../src/renderer/view/cloud-material.ts';
import { OVERLAP_ATTRIBUTE, OVERLAP_GLSL, OVERLAP_WINNER_POINT_SCALE, applyOverlapMarks } from '../../../src/renderer/view/cloud-overlap.ts';
import { CloudView } from '../../../src/renderer/view/cloud-view.ts';
import { MAX_OVERLAP_REFRESHES } from '../../../src/renderer/view/constants.ts';
import { pickFloorPoint, type PickNode } from '../../../src/renderer/view/point-pick.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import { ReaderClient, type ClientPort } from '../../../src/renderer/services/reader-client.service.ts';
import type { CloudNodeData, CloudOverlapMarks, ToReader } from '../../../src/shared/protocol.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';

describe('UT-1880 pickFloorPoint は描いているものと同じ印で消している点を拾わない', () => {
  it('UT-1880 拾わない', () => {
    const camera = new PerspectiveCamera(60, 1, 0.01, 1000);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const near = [0, 0, 5];
    const far = [0, 0, 0];
    const node = (marks: PickNode['marks']): PickNode => ({ box: { min: [-1, -1, -1], max: [1, 1, 6] }, offset: [0, 0, 0], matrix: new Matrix4(), positions: Float32Array.from([...near, ...far]), marks });
    const center: [number, number] = [50, 50];
    expect(pickFloorPoint([node(null)], camera, center, 100, 100)).toEqual([0, 0, 5]);
    // none と winner は拾い、drop だけ飛ばす。2 点目の位置は i ÷ 3 で引く。
    expect(pickFloorPoint([node([0, 2])], camera, center, 100, 100)).toEqual([0, 0, 5]);
    expect(pickFloorPoint([node([1, 2])], camera, center, 100, 100)).toEqual([0, 0, 5]);
    expect(pickFloorPoint([node([2, 1])], camera, center, 100, 100)).toEqual([0, 0, 0]);
    expect(pickFloorPoint([node([2, 2])], camera, center, 100, 100)).toBeNull();
  });
});

describe('UT-1881 頂点シェーダは uOverlapOn のときだけ印を見て、消す点を切り取り、勝者の点を大きく描く', () => {
  it('UT-1881 原文', () => {
    expect(CLOUD_VERTEX_SHADER).toContain(OVERLAP_GLSL);
    expect(CLOUD_VERTEX_SHADER).toContain('if (overlapDrops()) outside = true;');
    expect(CLOUD_VERTEX_SHADER).toContain('gl_PointSize = px * overlapPointScale() * uPixelRatio;');
    expect(OVERLAP_GLSL).toContain('attribute float aOverlap;');
    expect(OVERLAP_GLSL).toContain('return uOverlapOn && aOverlap > 1.0 + 0.5;');
    expect(OVERLAP_GLSL).toContain(`return (uOverlapOn && aOverlap > 0.0 + 0.5) ? ${OVERLAP_WINNER_POINT_SCALE.toFixed(2)} : 1.0;`);
    for (const gone of ['sampler3D', 'texelFetch', 'uOverlapSelf', 'uOverlapGrid']) expect(CLOUD_VERTEX_SHADER).not.toContain(gone);
    expect(OVERLAP_WINNER_POINT_SCALE).toBeGreaterThan(1);
  });
  it('UT-1881 uniform の既定と属性の既定', () => {
    const shared = createSharedUniforms();
    expect(new Set(Object.keys(shared).filter((k) => k.startsWith('uOverlap')))).toEqual(new Set(['uOverlapOn']));
    expect(shared.uOverlapOn.value).toBe(false);
    const m = createCloudMaterial(shared, 1, [0, 0, 0]);
    expect(m.uniforms['uOverlapOn']).toBe(shared.uOverlapOn);
    expect(new Set(Object.keys(m.uniforms).filter((k) => k.startsWith('uOverlap')))).toEqual(new Set(['uOverlapOn']));
    expect((m.defaultAttributeValues as Record<string, number[]>)[OVERLAP_ATTRIBUTE]).toEqual([0]);
  });
});

describe('UT-1898 applyOverlapMarks は印を 1 点 1 バイトの属性で当てる', () => {
  it('UT-1898 付ける・外す・同じ長さなら GPU のバッファを作り直さない', () => {
    const g = new BufferGeometry();
    applyOverlapMarks(g, null);
    expect(g.getAttribute(OVERLAP_ATTRIBUTE)).toBeUndefined();
    const first = Uint8Array.from([0, 1, 2]);
    applyOverlapMarks(g, first);
    const a = g.getAttribute(OVERLAP_ATTRIBUTE) as BufferAttribute;
    expect([a.array, a.itemSize, a.normalized, a.array.constructor]).toEqual([first, 1, false, Uint8Array]);
    const version = a.version;
    applyOverlapMarks(g, Uint8Array.from([2, 2, 0]));
    expect(g.getAttribute(OVERLAP_ATTRIBUTE)).toBe(a);
    expect([...a.array]).toEqual([2, 2, 0]);
    expect(a.version).toBe(version + 1);
    applyOverlapMarks(g, Uint8Array.from([1]));
    expect(g.getAttribute(OVERLAP_ATTRIBUTE)).not.toBe(a);
    applyOverlapMarks(g, null);
    expect(g.getAttribute(OVERLAP_ATTRIBUTE)).toBeUndefined();
  });
});

const summary = {
  bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: '1', siteName: '', kind: 'bundle' },
  datasets: [{ position: 0, folder: 'a', displayName: 'a', panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], points: 1, hasMap: false, mapFloor: null }],
  panoramas: [],
  floors: [],
  warnings: [],
} as unknown as BundleSummary;

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

/** 読み取り側の代役のある CloudView。names のノードを選ぶ。 */
function viewWith(names: readonly string[]) {
  const sent: ToReader[] = [];
  let listener: ((event: { data: unknown }) => void) | null = null;
  const port: ClientPort = {
    postMessage: (m) => void sent.push(m),
    addEventListener: ((type: string, l: (event: { data: unknown }) => void) => {
      if (type === 'message') listener = l;
    }) as ClientPort['addEventListener'],
    close: () => undefined,
  };
  const client = new ReaderClient(port);
  let selected = names;
  const selector: Pick<LodSelector, 'select'> = { select: () => selected.map((name) => ({ dataset: 0, name, points: 2, priority: 1 })) };
  const changed = vi.fn();
  const v = new CloudView(new Scene(), () => client, { stats: () => undefined, failed: () => undefined, changed }, selector);
  v.setSummary(summary);
  v.addPrepared(0, { box: { min: [0, 0, 0], max: [2, 2, 2] }, nodes: names.map((name) => ({ name, points: 2 })), colorDivisor: 1, spacing: 1 });
  v.setActive(true);
  const camera = new PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.set(1, 1, 20);
  const reply = (id: number, value: unknown) => (listener as unknown as (event: { data: unknown }) => void)({ data: { t: 'res', id, ok: true, value } });
  const replyError = (id: number) => (listener as unknown as (event: { data: unknown }) => void)({ data: { t: 'res', id, ok: false, error: { code: 'POTREE_NODE', params: {} } } });
  const requests = <O extends 'cloudNode' | 'overlapMarks'>(op: O) => sent.filter((m) => m.t === 'req' && m.op === op) as Extract<ToReader, { t: 'req' }>[];
  const node = (overlapGeneration: number, overlapMarks: Uint8Array | null): CloudNodeData => ({ points: 2, positions: new Float32Array(6), colors: new Uint8Array(6), overlapGeneration, overlapMarks });
  const load = async (marks: Uint8Array | null = null, generation = 0) => {
    v.update(camera, 200);
    for (const r of requests('cloudNode')) reply(r.id, node(generation, marks));
    await settle();
    v.flushUploads();
    v.update(camera, 200);
  };
  const pointsOf = (name: string): Points => v.root.getObjectByName(`0/${name}`) as Points;
  const marksOf = (name: string): number[] | null => {
    const a = pointsOf(name).geometry.getAttribute(OVERLAP_ATTRIBUTE);
    return a === undefined ? null : [...(a.array as Uint8Array)];
  };
  return { v, sent, reply, replyError, requests, node, load, camera, changed, pointsOf, marksOf, select: (next: readonly string[]) => (selected = next) };
}

describe('UT-1882 CloudView は ON / OFF を uniform だけで替え、pickNodes は ON のときだけ印を添える', () => {
  it('UT-1882 uniform の切り替えは読み直さない', async () => {
    const h = viewWith(['r']);
    await h.load(Uint8Array.from([2, 1]));
    const reads = h.sent.length;
    const u = h.v.sharedUniforms;
    expect(u.uOverlapOn.value).toBe(false);
    h.v.setOverlapEnabled(true);
    expect(u.uOverlapOn.value).toBe(true);
    h.v.setOverlapEnabled(false);
    expect(u.uOverlapOn.value).toBe(false);
    expect(h.sent.length).toBe(reads);
    expect(h.marksOf('r')).toEqual([2, 1]);
  });
  it('UT-1882 pickNodes の印', async () => {
    const h = viewWith(['r']);
    await h.load(Uint8Array.from([2, 1]));
    expect(h.v.pickNodes().map((n) => n.marks ?? null)).toEqual([null]);
    h.v.setOverlapEnabled(true);
    expect([...(h.v.pickNodes()[0]!.marks as Uint8Array)]).toEqual([2, 1]);
    h.v.setOverlapEnabled(false);
    expect(h.v.pickNodes().map((n) => n.marks ?? null)).toEqual([null]);
    const none = viewWith(['r']);
    await none.load(null);
    none.v.setOverlapEnabled(true);
    expect(none.v.pickNodes().map((n) => n.marks ?? null)).toEqual([null]);
  });
  it('UT-1882 reset で OFF には戻さず世代を 0 へ戻し、問い直しを捨てる', async () => {
    const names = ['r', 'r0', 'r1', 'r2', 'r3', 'r4'];
    const h = viewWith(names);
    await h.load();
    h.v.setOverlapGeneration(1);
    const asked = h.requests('overlapMarks').length;
    h.v.reset();
    for (const r of h.requests('overlapMarks')) h.reply(r.id, { generation: 1, marks: null });
    await settle();
    expect(h.requests('overlapMarks').length).toBe(asked);
    expect(h.v.root.children).toEqual([]);
  });
});

describe('UT-1897 CloudView は勝者が更新されたら読み込み済みのノードの印を分けて問い直す', () => {
  it('UT-1897 読み込みの応答の印を当て、世代が今と同じなら問い直さない', async () => {
    const h = viewWith(['r']);
    await h.load(Uint8Array.from([2, 0]));
    expect(h.marksOf('r')).toEqual([2, 0]);
    expect(h.requests('overlapMarks')).toEqual([]);
    h.v.setOverlapGeneration(0);
    expect(h.requests('overlapMarks')).toEqual([]);
  });
  it('UT-1897 読み込みの間に世代が進んだノードは問い直す', async () => {
    const h = viewWith(['r']);
    h.v.setOverlapGeneration(2);
    await h.load(null, 1);
    expect(h.requests('overlapMarks').map((r) => r.args)).toEqual([{ dataset: 0, node: 'r' }]);
    h.reply(h.requests('overlapMarks')[0]!.id, { generation: 2, marks: Uint8Array.from([1, 1]) } satisfies CloudOverlapMarks);
    await settle();
    expect(h.marksOf('r')).toEqual([1, 1]);
    expect(h.requests('overlapMarks')).toHaveLength(1);
  });
  it('UT-1897 同時の問い合わせは上限まで、描いているノードから先に、応答のたびに次を出す', async () => {
    const names = ['r', 'r0', 'r1', 'r2', 'r3', 'r4', 'r5'];
    const h = viewWith(names);
    await h.load();
    // 描いているのは r5 と r4 だけにする(ほかは読み込み済みで隠れている)。
    h.select(['r5', 'r4']);
    h.v.update(h.camera, 200);
    const changes = h.changed.mock.calls.length;
    h.v.setOverlapGeneration(1);
    expect(MAX_OVERLAP_REFRESHES).toBe(4);
    let asked = h.requests('overlapMarks');
    expect(asked).toHaveLength(MAX_OVERLAP_REFRESHES);
    const order = (list: typeof asked) => list.map((r) => (r.args as { node: string }).node);
    expect(new Set(order(asked).slice(0, 2))).toEqual(new Set(['r5', 'r4']));
    h.reply(asked[0]!.id, { generation: 1, marks: null } satisfies CloudOverlapMarks);
    await settle();
    asked = h.requests('overlapMarks');
    expect(asked).toHaveLength(MAX_OVERLAP_REFRESHES + 1);
    expect(h.changed.mock.calls.length).toBe(changes + 1);
    for (let i = 1; i < names.length; i++) {
      h.reply(h.requests('overlapMarks')[i]!.id, { generation: 1, marks: Uint8Array.from([2, 2]) } satisfies CloudOverlapMarks);
      await settle();
    }
    // 全ノードをちょうど 1 回ずつ問い直す。
    expect(order(h.requests('overlapMarks')).sort()).toEqual([...names].sort());
    const first = order(asked)[0]!;
    for (const name of names) expect(h.marksOf(name)).toEqual(name === first ? null : [2, 2]);
  });
  it('UT-1897 古い世代の応答は当てて問い直す。問い合わせ中に捨てたノードには当てない', async () => {
    const h = viewWith(['r', 'r0']);
    await h.load();
    h.v.setOverlapGeneration(1);
    const [a, b] = h.requests('overlapMarks');
    h.v.setOverlapGeneration(2);
    h.reply(a!.id, { generation: 1, marks: Uint8Array.from([1, 1]) } satisfies CloudOverlapMarks);
    h.reply(b!.id, { generation: 2, marks: Uint8Array.from([2, 2]) } satisfies CloudOverlapMarks);
    await settle();
    const nameA = (a!.args as { node: string }).node;
    expect(h.marksOf(nameA)).toEqual([1, 1]);
    const again = h.requests('overlapMarks').filter((r) => r.id !== a!.id && r.id !== b!.id);
    // 新しい世代の問い直しの列に入っていた 2 つと、古い応答の 1 つ(同じ鍵は重ねない)。
    expect(again.map((r) => (r.args as { node: string }).node).filter((n) => n === nameA).length).toBeGreaterThan(0);
    for (const r of again) h.reply(r.id, { generation: 2, marks: Uint8Array.from([0, 2]) } satisfies CloudOverlapMarks);
    await settle();
    expect(h.marksOf(nameA)).toEqual([0, 2]);
  });
  it('UT-1897 新しい世代の応答の後に古い応答が届いたら、もう一度問い直して新しい印へ戻す', async () => {
    const h = viewWith(['r']);
    await h.load();
    h.v.setOverlapGeneration(1);
    h.v.setOverlapGeneration(2);
    const [older, newer] = h.requests('overlapMarks');
    h.reply(newer!.id, { generation: 2, marks: Uint8Array.from([2, 2]) } satisfies CloudOverlapMarks);
    await settle();
    h.reply(older!.id, { generation: 1, marks: Uint8Array.from([1, 1]) } satisfies CloudOverlapMarks);
    await settle();
    expect(h.requests('overlapMarks')).toHaveLength(3);
    h.reply(h.requests('overlapMarks')[2]!.id, { generation: 2, marks: Uint8Array.from([2, 2]) } satisfies CloudOverlapMarks);
    await settle();
    expect(h.marksOf('r')).toEqual([2, 2]);
  });
  it('UT-1897 問い合わせの間に捨てたノードには当てない', async () => {
    const h = viewWith(['r']);
    await h.load();
    const points = h.pointsOf('r');
    h.v.setOverlapGeneration(1);
    const [asked] = h.requests('overlapMarks');
    h.v.reset();
    h.reply(asked!.id, { generation: 1, marks: Uint8Array.from([2, 2]) } satisfies CloudOverlapMarks);
    await settle();
    expect(points.geometry.getAttribute(OVERLAP_ATTRIBUTE)).toBeUndefined();
  });
  it('UT-1897 失敗した問い合わせは飛ばして次へ進む', async () => {
    const names = ['r', 'r0', 'r1', 'r2', 'r3'];
    const h = viewWith(names);
    await h.load();
    h.v.setOverlapGeneration(1);
    const asked = h.requests('overlapMarks');
    expect(asked).toHaveLength(MAX_OVERLAP_REFRESHES);
    h.replyError(asked[0]!.id);
    await settle();
    expect(h.requests('overlapMarks')).toHaveLength(5);
    expect(h.marksOf('r')).toBeNull();
  });
});

describe('UT-2057 CloudView は失敗した問い直しを次の選び直しで頼み直し、古い印のまま残さない', () => {
  it('UT-2057 すぐには頼み直さず、次の update で頼み直して当てる', async () => {
    const h = viewWith(['r']);
    await h.load();
    h.v.setOverlapGeneration(1);
    const [first] = h.requests('overlapMarks');
    h.replyError(first!.id);
    await settle();
    // 失敗が続く間まわり続けないよう、応答の流れではもう頼まない。
    expect(h.requests('overlapMarks')).toHaveLength(1);
    h.v.update(h.camera, 200);
    const asked = h.requests('overlapMarks');
    expect(asked).toHaveLength(2);
    h.reply(asked[1]!.id, { generation: 1, marks: Uint8Array.from([2, 2]) } satisfies CloudOverlapMarks);
    await settle();
    expect(h.marksOf('r')).toEqual([2, 2]);
    // 当たった後の選び直しでは頼まない。
    h.v.update(h.camera, 200);
    expect(h.requests('overlapMarks')).toHaveLength(2);
  });
  it('UT-2057 頼み直す前に捨てたノードと reset の後は頼まない', async () => {
    const h = viewWith(['r']);
    await h.load();
    h.v.setOverlapGeneration(1);
    h.replyError(h.requests('overlapMarks')[0]!.id);
    await settle();
    h.v.reset();
    h.v.update(h.camera, 200);
    expect(h.requests('overlapMarks')).toHaveLength(1);
  });
  it('UT-2057 新しい世代が来たら頼み直しの分は世代の問い直しに一本化する', async () => {
    const h = viewWith(['r']);
    await h.load();
    h.v.setOverlapGeneration(1);
    h.replyError(h.requests('overlapMarks')[0]!.id);
    await settle();
    h.v.setOverlapGeneration(2);
    expect(h.requests('overlapMarks')).toHaveLength(2);
    h.reply(h.requests('overlapMarks')[1]!.id, { generation: 2, marks: null } satisfies CloudOverlapMarks);
    await settle();
    h.v.update(h.camera, 200);
    expect(h.requests('overlapMarks')).toHaveLength(2);
  });
});
