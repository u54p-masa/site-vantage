// PanoViewService(詳細設計 §21.4.5。単体試験仕様 test-unit/pano-map.yml)。橋・3D 表示の口・画像の読みを偽物にする。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import type { ViewPano, ViewPanoDepth, ViewPanoDepthRequest, ViewPanoImage, ViewPanoImageRequest, ViewPanoList, ViewerBridge } from '../../../src/shared/viewer-api.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { PANO_VIEW_NOTICE, PanoViewService, type PanoViewPort } from '../../../src/renderer/services/pano-view.service.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import type { PanoLook } from '../../../src/renderer/view/pano-look.ts';

const pano = (imageId: number, datasetId: number, x: number, y = 0, extra: Partial<ViewPano> = {}): ViewPano => ({ imageId, datasetId, position: [x, y, 1.5], quaternion: [1, 0, 0, 0], hidden: false, floorZ: null, ...extra });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(v: T): void;
}
const deferred = <T,>(): Deferred<T> => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

/** 偽の 3D 表示の口(実物の PanoViewPort の形)。実物と同じく、入ると視点が撮影位置へ移り、戻っても視点はそこに残る。visit は動きを待たずに移す。 */
function port(camera: CloudCamera | null = { position: [0, 0, 0], yaw: 30, pitch: -10, fov: 60 }) {
  const log: string[] = [];
  let look: PanoLook | null = null;
  const p: PanoViewPort & { log: string[]; entered: { pano: ViewPano; look: PanoLook }[]; camera: CloudCamera | null; depths: [number, unknown][] } = {
    log,
    entered: [],
    depths: [],
    setDepth(id, depth) {
      p.depths.push([id, depth]);
    },
    camera,
    visit(position) {
      log.push(`visit ${position.join(',')}`);
      if (p.camera !== null) p.camera = { ...p.camera, position };
    },
    enter(pano, l, image) {
      look = l;
      p.entered.push({ pano, look: l });
      if (p.camera !== null) p.camera = { ...p.camera, position: pano.position };
      log.push(`enter ${pano.imageId} ${(image as unknown as { tag: string }).tag}`);
    },
    setImage(id, image) {
      log.push(`image ${id} ${(image as unknown as { tag: string }).tag}`);
    },
    exit() {
      look = null;
      log.push('exit');
    },
    get look() {
      return look;
    },
    cloudCamera: () => p.camera,
  };
  return p;
}

function harness(opts: { panos?: ViewPano[]; reason?: 'notPinned' | null; image?: (r: ViewPanoImageRequest) => Promise<Result<ViewPanoImage>>; floors?: FloorView[]; depth?: (r: ViewPanoDepthRequest) => Promise<Result<ViewPanoDepth | null>> } = {}) {
  const datasets = signal([
    { id: 1, visible: true },
    { id: 2, visible: true },
  ]);
  const handle = signal<number | null>(null);
  const requests: ViewPanoImageRequest[] = [];
  const bridge: Pick<ViewerBridge, 'viewerPanoramas' | 'viewerPanoImage' | 'viewerPanoDepth'> = {
    viewerPanoDepth: async (r) => (opts.depth === undefined ? ok({ width: 2, height: 1, mm: Uint16Array.from([r.imageId, 0]) }) : opts.depth(r)),
    viewerPanoramas: vi.fn(async (): Promise<Result<ViewPanoList>> => ok({ panos: opts.panos ?? [pano(1, 1, 0), pano(2, 1, 5), pano(3, 2, 30)], reason: opts.reason ?? null })),
    viewerPanoImage: async (r) => {
      requests.push(r);
      return opts.image === undefined ? jpegImage(`${r.imageId}-${r.stage}`) : opts.image(r);
    },
  };
  const notices = new NoticeService();
  const service = new PanoViewService({
    bridge,
    notices,
    site: { handle: () => handle(), datasets: () => datasets() },
    floors: () => opts.floors ?? null,
    decode: async (image) => ({ tag: image.kind === 'jpeg' ? new TextDecoder().decode(image.jpeg) : `tiles${image.level}`, close: vi.fn() }) as unknown as ImageBitmap,
    // 先読みは test/renderer/services/pano-view-fast.test.ts で見る。
    prefetchCount: 0,
  });
  return { service, datasets, handle, requests, notices, bridge };
}

/** キューブの型の JPEG の応答(段を持たないので、段の名前の順で深さを比べる)。 */
const jpegImage = (tag: string): Result<ViewPanoImage> => ok({ kind: 'jpeg', level: null, jpeg: new TextEncoder().encode(tag), width: 1, height: 1 });

async function opened(h: ReturnType<typeof harness>, p = port()) {
  h.handle.set(5);
  await h.service.handleChanged(5);
  h.service.attachView(p);
  return p;
}

describe('UT-2955 サイトが替わると一覧を読み直し、非表示と表示していないデータセットのパノラマを除く', () => {
  it('一覧・データセットの表示の切り替え・理由', async () => {
    const h = harness({ panos: [pano(1, 1, 0), pano(2, 1, 5, 0, { hidden: true }), pano(3, 2, 30)] });
    expect(h.service.reason()).toBeNull();
    await opened(h);
    expect(h.service.panos().map((p) => p.imageId)).toEqual([1, 3]);
    h.datasets.set([
      { id: 1, visible: true },
      { id: 2, visible: false },
    ]);
    expect(h.service.panos().map((p) => p.imageId)).toEqual([1]);
    h.datasets.set([]);
    expect(h.service.reason()).toBe('noPanos');
    expect(h.service.canEnter()).toBe(false);
    const n = harness({ panos: [], reason: 'notPinned' });
    await opened(n);
    expect(n.service.reason()).toBe('notPinned');
  });
});

describe('UT-2956 open はまず粗い写真で入り(点群の向きを引き継ぐ)、続けて中くらい・細かい写真に替える', () => {
  it('粗い → 入る → 中くらい → 細かい の順と段の状態', async () => {
    const h = harness();
    const p = await opened(h);
    expect(await h.service.open(2)).toBe(true);
    expect(p.log).toEqual(['enter 2 2-coarse', 'image 2 2-medium', 'image 2 2-fine']);
    expect(p.entered[0]!.look).toEqual({ yaw: 30, pitch: -10, fov: 60 });
    expect(h.requests.map((r) => r.stage)).toEqual(['coarse', 'medium', 'fine']);
    expect(h.service.kind()).toBe('pano');
    expect(h.service.current()?.imageId).toBe(2);
    expect(h.service.stage()).toBe('fine');
  });
});

describe('UT-2957 target があれば撮影位置からそこを向き、パノラマから移るときは今の向きを保つ', () => {
  it('プレートへ向ける・移る', async () => {
    const h = harness();
    const p = await opened(h);
    await h.service.open(1, { target: [0, 10, 1.5] });
    expect(p.entered[0]!.look.yaw).toBeCloseTo(90);
    expect(p.entered[0]!.look.pitch).toBeCloseTo(0);
    expect(p.entered[0]!.look.fov).toBe(60);
    await h.service.open(2);
    expect(p.entered[1]!.look).toEqual(p.entered[0]!.look);
  });
});

describe('UT-2958 粗い写真の前に別のパノラマを選ぶ・戻ると、古い要求の結果を捨てる', () => {
  it('1 の粗い写真の返事を遅らせて 2 を開く、3 を開いて戻る', async () => {
    const waits: Deferred<Result<ViewPanoImage>>[] = [];
    const h = harness({ image: () => {
      const d = deferred<Result<ViewPanoImage>>();
      waits.push(d);
      return d.promise;
    } });
    const p = await opened(h);
    const first = h.service.open(1);
    const second = h.service.open(2);
    const img = jpegImage;
    waits[1]!.resolve(img('b'));
    await flush();
    waits[0]!.resolve(img('a'));
    expect(await first).toBe(false);
    waits[2]!.resolve(img('b2'));
    await flush();
    waits[3]!.resolve(img('b3'));
    expect(await second).toBe(true);
    expect(p.log).toEqual(['enter 2 b', 'image 2 b2', 'image 2 b3']);
    const third = h.service.open(3);
    h.service.back();
    waits[4]!.resolve(img('c'));
    expect(await third).toBe(false);
    expect(p.log.at(-1)).toBe('exit');
    expect(h.service.kind()).toBe('cloud');
  });
});

describe('UT-2959 粗い写真を読めなければ入らずに知らせ、中くらい・細かい写真を読めなければ粗い写真のまま続ける', () => {
  it('粗いの失敗・中くらいと細かいの失敗', async () => {
    const h = harness({ image: async (r) => (r.imageId === 1 || r.stage !== 'coarse' ? err('skipped', { reason: 'panoCorrupt' }) : jpegImage('x')) });
    const p = await opened(h);
    expect(await h.service.open(1)).toBe(false);
    expect(h.service.kind()).toBe('cloud');
    expect(h.notices.notices().map((n) => [n.target, n.kind])).toEqual([[PANO_VIEW_NOTICE, 'panoViewFailed']]);
    expect(await h.service.open(2)).toBe(true);
    expect(h.service.stage()).toBe('coarse');
    expect(p.log).toEqual(['enter 2 x']);
    expect(h.notices.notices()).toEqual([]);
  });
});

describe('UT-2960 toggle は最後に開いたものか近いものを開き、点群で戻り、back は点群の表示で何もしない', () => {
  it('最後のもの・近いもの・視点が無ければ先頭', async () => {
    const h = harness();
    const p = await opened(h, port({ position: [29, 0, 0], yaw: 0, pitch: 0, fov: 60 }));
    h.service.back();
    expect(p.log).toEqual([]);
    h.service.toggle('pano');
    await flush();
    expect(h.service.current()?.imageId).toBe(3);
    h.service.toggle('pano');
    h.service.toggle('cloud');
    expect(p.log.at(-1)).toBe('exit');
    await h.service.open(1);
    h.service.toggle('cloud');
    h.service.toggle('pano');
    await flush();
    expect(h.service.current()?.imageId).toBe(1);
    const n = harness();
    await opened(n, port(null));
    n.service.toggle('pano');
    await flush();
    expect(n.service.current()?.imageId).toBe(1);
  });
});

describe('UT-2961 入れない操作の間・一覧に無い・3D 表示が無い・サイトが無いと開かない', () => {
  it('blocked・無い ID・port 無し・handle 無し', async () => {
    const h = harness();
    expect(await h.service.open(1)).toBe(false);
    const p = await opened(h);
    h.service.blocked.set(true);
    expect(h.service.canEnter()).toBe(false);
    expect(await h.service.open(1)).toBe(false);
    h.service.blocked.set(false);
    expect(await h.service.open(99)).toBe(false);
    h.service.attachView(null);
    expect(await h.service.open(1)).toBe(false);
    expect(p.log).toEqual([]);
    expect(h.requests).toEqual([]);
  });
});

describe('UT-2962 今のパノラマのデータセットを隠すと戻り、サイトを閉じると戻って一覧を捨てる', () => {
  it('checkCurrent・handleChanged(null)', async () => {
    const h = harness();
    const p = await opened(h);
    await h.service.open(3);
    h.service.checkCurrent();
    expect(h.service.kind()).toBe('pano');
    h.datasets.set([{ id: 1, visible: true }]);
    h.service.checkCurrent();
    expect(h.service.kind()).toBe('cloud');
    await h.service.open(1);
    await h.service.handleChanged(null);
    expect(p.log.at(-1)).toBe('exit');
    expect(h.service.panos()).toEqual([]);
    expect(h.service.reason()).toBeNull();
  });
});

describe('UT-2963 印の列は表示するパノラマ全部を(撮影位置・床の z・高さの帯)にし、パノラマの表示へ入っても同じ', () => {
  it('階の床の高さ', async () => {
    const h = harness({ floors: [{ name: '1F', building: null, floor: 0, top: 3, id: null, region: null }] });
    await opened(h);
    const before = h.service.marks();
    expect(before.map((m) => m.imageId)).toEqual(h.service.panos().map((p) => p.imageId));
    expect(before.find((m) => m.imageId === 2)).toEqual({ imageId: 2, camera: [5, 0, 1.5], floorZ: 0, band: 'medium' });
    await h.service.open(1);
    expect(h.service.marks()).toEqual(before);
  });
});

describe('UT-2964 openNear は最も近い表示するパノラマを開き、無ければ偽', () => {
  it('近いもの・空の一覧', async () => {
    const h = harness();
    await opened(h);
    expect(await h.service.openNear([4, 0, 0])).toBe(true);
    expect(h.service.current()?.imageId).toBe(2);
    const n = harness({ panos: [] });
    await opened(n);
    expect(await n.service.openNear([0, 0, 0])).toBe(false);
  });
});

describe('UT-W1602 一覧の読みの途中でサイトが替わると古い一覧を捨て、読めなければ理由が failed', () => {
  it('遅れた一覧・失敗', async () => {
    const h = harness();
    const d = deferred<Result<ViewPanoList>>();
    (h.bridge.viewerPanoramas as ReturnType<typeof vi.fn>).mockImplementationOnce(() => d.promise);
    const first = h.service.handleChanged(5);
    await h.service.handleChanged(6);
    d.resolve(ok({ panos: [pano(9, 1, 0)], reason: null }));
    await first;
    expect(h.service.panos().map((p) => p.imageId)).toEqual([1, 2, 3]);
    (h.bridge.viewerPanoramas as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => err('network'));
    await h.service.handleChanged(7);
    expect(h.service.reason()).toBe('failed');
    await h.service.handleChanged(7);
    expect(h.service.probe()).toMatchObject({ kind: 'cloud', currentId: null, panos: 0, reason: 'failed' });
  });
});

describe('UT-2998 visit は点群の表示のまま撮影位置へ動かして直前のパノラマにし、上部の切り替えは視点が直前のパノラマの 1 m 以内ならそれ、外なら最も近いものを開く', () => {
  it('a visit・b 1 m 以内・c 外', async () => {
    const h = harness({ panos: [pano(1, 1, 0), pano(2, 1, 10), pano(3, 1, 20)] });
    const p = await opened(h, port({ position: [0, 0, 1.5], yaw: 0, pitch: 0, fov: 60 }));
    h.service.visit(3);
    expect(p.log.at(-1)).toBe('visit 20,0,1.5');
    expect(h.service.kind()).toBe('cloud');
    p.camera = { ...p.camera!, position: [20.5, 0, 1.5] };
    h.service.toggle('pano');
    await flush();
    expect(h.service.current()?.imageId).toBe(3);
    h.service.toggle('cloud');
    p.camera = { ...p.camera!, position: [9, 0, 1.5] };
    h.service.toggle('pano');
    await flush();
    expect(h.service.current()?.imageId).toBe(2);
  });
});

describe('UT-4332 パノラマを開くと奥行きの画像を求めて 3D 表示の口へ渡し、読めなければ null、古い世代は捨てる', () => {
  it('a 渡す・b 失敗は null・c 別のパノラマを開いた後に届いたものは捨てる', async () => {
    const h = harness();
    const p = await opened(h);
    await h.service.open(1);
    await flush();
    expect(p.depths).toEqual([[1, { width: 2, height: 1, mm: Uint16Array.from([1, 0]) }]]);
    const f = harness({ depth: async () => err('offline') });
    const q = await opened(f);
    await f.service.open(2);
    await flush();
    expect(q.depths).toEqual([[2, null]]);
    let release: (() => void) | null = null;
    const s = harness({ depth: (r) => new Promise((resolve) => (release = () => resolve(ok({ width: 1, height: 1, mm: Uint16Array.from([r.imageId]) })))) });
    const t = await opened(s);
    await s.service.open(1);
    const first = release!;
    await s.service.open(2);
    first();
    await flush();
    expect(t.depths.every(([id]) => id !== 1)).toBe(true);
  });
});

describe('UT-8782 open は look を渡せばその向きと画角で入り、currentLook はパノラマの表示の間だけ今の向きを返す(ビュープリセット。詳細設計 §70.6)', () => {
  it('look・currentLook', async () => {
    const h = harness();
    const p = await opened(h);
    expect(h.service.currentLook()).toBeNull();
    expect(await h.service.open(2, { look: { yaw: 120, pitch: 15, fov: 50 } })).toBe(true);
    expect(p.entered[0]!.look).toEqual({ yaw: 120, pitch: 15, fov: 50 });
    expect(h.service.currentLook()).toEqual({ yaw: 120, pitch: 15, fov: 50 });
    h.service.back();
    expect(h.service.currentLook()).toBeNull();
  });
});

describe('UT-9548 all は main が送ったパノラマの全部(非表示と表示していないデータセットのものを含む)を読むだけの signal で出す(詳細設計 §73.13.4)', () => {
  it('全部・読み直し・書けない', async () => {
    const h = harness({ panos: [pano(1, 1, 0), pano(2, 1, 5, 0, { hidden: true }), pano(3, 2, 30)] });
    expect(h.service.all()).toEqual([]);
    await opened(h);
    h.datasets.set([
      { id: 1, visible: true },
      { id: 2, visible: false },
    ]);
    expect(h.service.all().map((p) => p.imageId)).toEqual([1, 2, 3]);
    expect(h.service.panos().map((p) => p.imageId)).toEqual([1]);
    expect('set' in h.service.all).toBe(false);
    await h.service.handleChanged(null);
    expect(h.service.all()).toEqual([]);
  });
});

describe('UT-9557 refreshImage は今の地点の画像を今の段でもう一度読んで載せ直し、応えの前に地点が変わったら捨てる(詳細設計 §73.14.4)', () => {
  it('UT-9557 a. 今の段で読み直して setImage する。パノラマの表示でなければ何もしない', async () => {
    const h = harness();
    const p = await opened(h);
    await h.service.refreshImage();
    expect(h.requests).toEqual([]);
    expect(await h.service.open(1)).toBe(true);
    expect(h.service.stage()).toBe('fine');
    const before = h.requests.length;
    p.log.length = 0;
    await h.service.refreshImage();
    expect(h.requests.slice(before)).toEqual([{ handle: 5, imageId: 1, stage: 'fine' }]);
    expect(p.log).toEqual(['image 1 1-fine']);
  });
  it('UT-9557 b. 応えの前に別の地点へ移る・点群へ戻ると捨てて閉じる。読めなければ前の画像のまま', async () => {
    const gate: { next: Deferred<Result<ViewPanoImage>> | null } = { next: null };
    const h = harness({ image: (r) => (gate.next !== null && r.imageId === 1 && r.stage === 'fine' ? gate.next.promise : Promise.resolve(jpegImage(`${r.imageId}-${r.stage}`))) });
    const p = await opened(h);
    await h.service.open(1);
    gate.next = deferred();
    const pending = h.service.refreshImage();
    const held = gate.next;
    gate.next = null;
    await h.service.open(2);
    p.log.length = 0;
    held.resolve(jpegImage('stale'));
    await pending;
    expect(p.log).toEqual([]);
    // 点群へ戻ったときも捨てる。
    await h.service.open(1);
    gate.next = deferred();
    const back = h.service.refreshImage();
    const held2 = gate.next;
    gate.next = null;
    h.service.back();
    p.log.length = 0;
    held2.resolve(jpegImage('stale'));
    await back;
    expect(p.log).toEqual([]);
    // 読めない: 何もしない。
    const failing = harness({ image: (r) => Promise.resolve(r.stage === 'fine' && failing.requests.filter((q) => q.stage === 'fine').length > 1 ? err('skipped', { reason: 'panoCorrupt' }) : jpegImage(`${r.imageId}-${r.stage}`)) });
    const fp = await opened(failing);
    await failing.service.open(1);
    fp.log.length = 0;
    await failing.service.refreshImage();
    expect(fp.log).toEqual([]);
  });
  it('UT-9557 c. 段を読み進めている間に頼まれたら、細かい段まで読んだ後に読み直す。続けて頼まれたら最後の読み直しだけを載せる', async () => {
    const gate: { medium: Deferred<Result<ViewPanoImage>> | null } = { medium: deferred() };
    let seq = 0;
    const h = harness({ image: (r) => (r.stage === 'medium' && gate.medium !== null ? gate.medium.promise : Promise.resolve(jpegImage(`${r.imageId}-${r.stage}-${r.stage === 'fine' ? ++seq : 0}`))) });
    const p = await opened(h);
    const opening = h.service.open(1);
    await flush();
    expect(h.service.stage()).toBe('coarse');
    // 中くらいの段を待つ間の読み直しは、段を読み終えた後に回す。
    await h.service.refreshImage();
    expect(h.requests.filter((r) => r.stage === 'coarse')).toHaveLength(1);
    const m = gate.medium!;
    gate.medium = null;
    m.resolve(jpegImage('1-medium'));
    await opening;
    await flush();
    expect(p.log.filter((l) => l.startsWith('image'))).toEqual(['image 1 1-medium', 'image 1 1-fine-1', 'image 1 1-fine-2']);
    // 続けて 2 回: 後の読み直しだけが載る(先の応えが後に届いても捨てる)。
    const slow = deferred<Result<ViewPanoImage>>();
    let first = true;
    const h2 = harness({ image: (r) => (r.stage === 'fine' && h2.requests.filter((q) => q.stage === 'fine').length === 2 && first ? ((first = false), slow.promise) : Promise.resolve(jpegImage(`${r.imageId}-${r.stage}-${h2.requests.length}`))) });
    const p2 = await opened(h2);
    await h2.service.open(1);
    p2.log.length = 0;
    const a = h2.service.refreshImage();
    const b = h2.service.refreshImage();
    await b;
    slow.resolve(jpegImage('old'));
    await a;
    expect(p2.log).toHaveLength(1);
    expect(p2.log[0]).not.toContain('old');
  });
});

describe('UT-9572 open の段の読みが投げても・古い世代で抜けても、段を読む印を残さず、後の refreshImage は後回しにならない', () => {
  it('UT-9572 投げる', async () => {
    let fail = true;
    const h = harness({ image: async (r) => (fail && r.stage === 'medium' ? Promise.reject(new Error('ipc')) : jpegImage(`${r.imageId}-${r.stage}`)) });
    const p = await opened(h);
    await expect(h.service.open(1)).rejects.toThrow('ipc');
    fail = false;
    p.log.length = 0;
    const before = h.requests.length;
    await h.service.refreshImage();
    expect(h.requests.slice(before)).toEqual([{ handle: 5, imageId: 1, stage: 'coarse' }]);
    expect(p.log).toEqual(['image 1 1-coarse']);
  });
});
