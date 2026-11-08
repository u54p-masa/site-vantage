// renderer/view/view-controller.ts のプレビューの差し替え口 previewSink と段の読み込みの取り合い(詳細設計 §5.24・§5.35。test-unit/app-edit-branches.yml の UT-920〜UT-924)。
// 足場は equirect-harness.ts(ViewController を Node で直接作り、読み取りプロセスの応答とフレームを試験が進める)。区画に貼ったタイルは PanoNode.setTile を spy して見る。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEVEL_COUNT, REGION_COUNT } from '../../../src/shared/pano-geometry.ts';
import { PanoNode } from '../../../src/renderer/view/pano-node.ts';
import { WHEEL_ZOOM_RATE } from '../../../src/renderer/view/equirect-plane.ts';
import { equirectHarness, pano, summaryOf } from './equirect-harness.ts';

const TOP = LEVEL_COUNT - 1;
const N = REGION_COUNT.equirect;
/** 最上段の区画 region の nvr の画像の番号。 */
const indexOf = (region: number): number => TOP * N + region;
/** プレビューのタイル(偽の ImageBitmap。実物の口 width・height・close だけ)。 */
const previewTile = (): ImageBitmap => ({ width: 1, height: 1, close: () => undefined }) as unknown as ImageBitmap;

type H = ReturnType<typeof equirectHarness>;
const summary = summaryOf([pano('P', [1, 0, 0, 0], 0), pano('Q', [1, 0, 0, 0], 1)]);

/** 区画 → 最後に貼ったタイル(node が key の地点の分だけ)。 */
function lastTiles(spy: ReturnType<typeof spyTiles>, key: string): Map<number, unknown> {
  const out = new Map<number, unknown>();
  spy.mock.calls.forEach(([region, bitmap], i) => {
    if ((spy.mock.contexts[i] as PanoNode).key === key) out.set(region, bitmap);
  });
  return out;
}
const spyTiles = () => vi.spyOn(PanoNode.prototype, 'setTile');

/** Q へ移って最下段に答える(地点の移動の直後 = 中の段・最上段はまだ届いていない)。 */
async function moveToQ(h: H): Promise<void> {
  h.controller.moveTo('0/Q', { fade: false });
  await h.settle();
  await h.answer(h.pending().find((r) => r.args.pano === '0/Q' && r.args.level === 0)!);
}
/** 今の地点の中の段と最上段に順に答える。 */
async function loadLevels(h: H, key: string): Promise<void> {
  for (const level of [1, 2, TOP]) {
    const req = h.pending().find((r) => r.args.pano === key && r.args.level === level);
    if (req !== undefined) await h.answer(req);
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('UT-920 地点を移った直後に届いたプレビューは、あとから届く中の段・最上段のタイルで上書きされない', () => {
  it('UT-920 移動直後に全区画を差し替え、段 1・2・3 が届いても差し替えたタイルが残り、最上段を読んだ区画は元のタイルがある扱いになる', async () => {
    const h = equirectHarness({ summary });
    try {
      await h.open();
      await loadLevels(h, '0/P');
      await moveToQ(h);
      const sink = h.controller.previewSink();
      const images = new Map<number, ImageBitmap>();
      for (let r = 0; r < N; r++) {
        images.set(r, previewTile());
        sink.replace(indexOf(r), images.get(r)!);
      }
      const spy = spyTiles();
      await loadLevels(h, '0/Q');
      // 段 1・2 と最上段は求めて届いている(段の読み込みは止めない)。
      expect(h.levelReqs().filter((r) => r.args.pano === '0/Q').map((r) => r.args.level)).toEqual([0, 1, 2, TOP]);
      // 差し替えた区画へは段のタイルを貼らない。
      expect(lastTiles(spy, '0/Q').size).toBe(0);
      // 最上段を求めた区画は読んだ段として記録され、戻すときは最上段を読み直す。
      const top = h.levelReqs().find((r) => r.args.pano === '0/Q' && r.args.level === TOP)!.args.regions!;
      expect(top.length).toBeGreaterThan(0);
      for (const r of top) expect(sink.hasOriginal(indexOf(r))).toBe(true);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-921 戻しの読み直しは、届く前に同じ区画がまた差し替えられたら捨て、差し替えが無ければ貼る', () => {
  it('UT-921 restore と remove のどちらも、読み直しの間の replace を残す', async () => {
    const h = equirectHarness({ summary });
    try {
      await h.open();
      await loadLevels(h, '0/P');
      const sink = h.controller.previewSink();
      const top = h.levelReqs().find((r) => r.args.pano === '0/P' && r.args.level === TOP)!.args.regions!;
      const withTop = top[0]!;
      const withoutTop = [...Array(N).keys()].find((r) => !top.includes(r))!;
      for (const [region, undo] of [
        [withTop, 'restore'],
        [withoutTop, 'remove'],
      ] as const) {
        expect(sink.hasOriginal(indexOf(region))).toBe(undo === 'restore');
        sink.replace(indexOf(region), previewTile());
        sink[undo](indexOf(region));
        const reload = h.pending().at(-1)!;
        expect(reload.args.regions).toEqual([region]);
        const again = previewTile();
        sink.replace(indexOf(region), again);
        const spy = spyTiles();
        await h.answer(reload);
        // 遅れて届いた元のタイルは捨てる。
        expect(lastTiles(spy, '0/P').has(region)).toBe(false);
        // 差し替えを外したあとの読み直しは貼る。
        sink[undo](indexOf(region));
        await h.answer(h.pending().at(-1)!);
        expect(lastTiles(spy, '0/P').has(region)).toBe(true);
        spy.mockRestore();
      }
    } finally {
      h.dispose();
    }
  });
});

describe('UT-924 戻しの読み直しは、届く前にその区画がより上の段を貼っていたら捨てる(remove のあとに最上段が届いても下の段へ戻らない)', () => {
  it('UT-924 段 2 まで読んだ区画を差し替えて remove し、段 2 の読み直しより先に最上段が届くと、最上段のタイルが残る', async () => {
    const h = equirectHarness({ summary });
    try {
      await h.open();
      // 段 1・2 だけ答える(最上段は求めたまま届いていない)。
      for (const level of [1, 2]) await h.answer(h.pending().find((r) => r.args.pano === '0/P' && r.args.level === level)!);
      const topReq = h.pending().find((r) => r.args.pano === '0/P' && r.args.level === TOP)!;
      expect(topReq).toBeDefined();
      const region = topReq.args.regions![0]!;
      const sink = h.controller.previewSink();
      expect(sink.hasOriginal(indexOf(region))).toBe(false);
      sink.replace(indexOf(region), previewTile());
      sink.remove(indexOf(region));
      const reload = h.pending().at(-1)!;
      expect(reload.args).toMatchObject({ level: 2, regions: [region] });
      const spy = spyTiles();
      // 最上段が先に届き、そのあとで段 2 の読み直しが届く。
      await h.answer(topReq);
      const topWidth = (lastTiles(spy, '0/P').get(region) as ImageBitmap).width;
      await h.answer(reload);
      expect((lastTiles(spy, '0/P').get(region) as ImageBitmap).width).toBe(topWidth);
      expect(sink.hasOriginal(indexOf(region))).toBe(true);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-922 差し替え中の区画は地点の移動で忘れ、移った先の段の読み込みはその区画へ貼る', () => {
  it('UT-922 P で全区画を差し替えたまま Q へ移ると、Q の段のタイルはどの区画にも貼られる', async () => {
    const h = equirectHarness({ summary });
    try {
      await h.open();
      const sink = h.controller.previewSink();
      for (let r = 0; r < N; r++) sink.replace(indexOf(r), previewTile());
      await moveToQ(h);
      const spy = spyTiles();
      await loadLevels(h, '0/Q');
      expect(lastTiles(spy, '0/Q').size).toBe(N);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-923 正距円筒の表示でも、差し替え中の区画へ中の段のタイルを貼らない', () => {
  it('UT-923 移動直後に差し替え、拡大で段 1 を読んでも差し替えたタイルが残る', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const h = equirectHarness({ summary });
    try {
      await h.open();
      h.nav.setPanoView('equirect');
      await moveToQ(h);
      h.advance(200);
      await vi.advanceTimersByTimeAsync(200);
      await h.settle();
      const sink = h.controller.previewSink();
      for (let r = 0; r < N; r++) sink.replace(indexOf(r), previewTile());
      const spy = spyTiles();
      h.wheel(h.size.width / 2, h.size.height / 2, -Math.log((64 / 45) * 1.01) / WHEEL_ZOOM_RATE);
      h.advance(200);
      await vi.advanceTimersByTimeAsync(200);
      const l1 = h.pending().find((r) => r.args.pano === '0/Q' && r.args.level === 1)!;
      expect(l1).toBeDefined();
      await h.answer(l1);
      expect(lastTiles(spy, '0/Q').size).toBe(0);
    } finally {
      h.dispose();
      vi.useRealTimers();
    }
  });
});
