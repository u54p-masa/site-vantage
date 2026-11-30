// パノラマの表示のマスクの持ち手(詳細設計 §73.23.2〜§73.23.4。単体試験仕様 test-unit/mask-8.yml の UT-9683〜UT-9690・UT-9697)。
// 本物の MaskPanoSession(作り物の deps)の上で、画面の px は pano-mask-project.ts の latLonToScreen で求める。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { Mask2dShape, Point2, Quat } from '../../../src/shared/be-core.ts';
import { dragMaskPano, maskPanoHandles } from '../../../src/shared/mask-pano-shape.ts';
import type { ViewPano } from '../../../src/shared/viewer-api.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { PANO_MASK_HIT_PX, PanoMaskInput } from '../../../src/renderer/view/pano-mask-input.ts';
import { latLonToScreen } from '../../../src/renderer/view/pano-mask-project.ts';
import { MASK_PANO_DRAFT_ID, MaskPanoSession, type MaskPanoStart } from '../../../src/renderer/services/mask-pano-session.ts';
import type { MaskPanoView } from '../../../src/shared/mask-pano.ts';

const W = 800;
const H = 600;
const LEFT = { button: 0, shift: false, ctrl: false, alt: false, pointerId: 1 } as const;
const IDENT: Quat = [1, 0, 0, 0];
const PANORAMA = { method: 'gaussian' as const };
const RECT: Mask2dShape = { type: 'rect', latMin: -10, latMax: 10, lonMin: -10, lonMax: 10 };
const POLY: Mask2dShape = { type: 'polygon', points: [[-10, -10], [-10, 10], [10, 10], [10, -10]] };

const panoOf = (imageId: number, quaternion: Quat = IDENT): ViewPano => ({ imageId, datasetId: 1, position: [0, 0, 0], quaternion, hidden: false, floorZ: null });

function make(start: Partial<MaskPanoStart> = {}, opts: { yaw?: number } = {}) {
  const cur = signal<number | null>(7);
  const panos = new Map<number, ViewPano>([[7, panoOf(7)], [8, panoOf(8)]]);
  const end = vi.fn();
  const full: MaskPanoStart = { kind: 'create', id: null, tool: 'rect', name: 'n', shape: null, panorama: PANORAMA, imageId: null, ...start };
  const session = new MaskPanoSession(full, { title: signal(''), body: null, currentImageId: () => cur(), open: () => undefined, save: async () => true, end }, (c, p) => ({ ...c, ...p }) as typeof c);
  const holder = signal<MaskPanoSession | null>(session);
  const cam: CloudCamera = { position: [0, 0, 0], yaw: opts.yaw ?? 0, pitch: 0, fov: 90 };
  const requestRender = vi.fn();
  const input = new PanoMaskInput({
    session: () => holder(),
    pano: () => (cur() === null ? null : (panos.get(cur()!) ?? null)),
    camera: () => cam,
    size: () => ({ width: W, height: H }),
    requestRender,
  });
  const px = (p: Point2): [number, number] => latLonToScreen(cam, panos.get(7)!, p, W, H)!;
  return { session, holder, input, cur, end, px, requestRender, cam };
}

/** 押して離す(3 px 以内のクリック。パノラマの表示が押下を持ち手へ問い、取らなければ click を渡すのと同じ順)。 */
function tap(input: PanoMaskInput, at: [number, number], time: number): boolean {
  const taken = input.down(at[0], at[1], time, LEFT);
  if (!taken) input.click(at[0], at[1], time, LEFT);
  else input.up(at[0], at[1], time);
  return taken;
}

describe('UT-9683 置く前と置いている間: 押下は取らず、3 px 以内のクリックを置き方へ渡す', () => {
  it('a. active は置く前・置いている間だけ真。押下は取らない(見回しのまま)', () => {
    const t = make();
    expect(t.input.active()).toBe(true);
    expect(t.input.down(400, 300, 0, LEFT)).toBe(false);
    t.holder.set(null);
    expect(t.input.active()).toBe(false);
  });
  it('b. 置く前の 3 px 以内のクリックで 1 つ目の点が置かれ、描く先が決まる', () => {
    const t = make();
    expect(t.input.down(400, 300, 0, LEFT)).toBe(false);
    t.input.click(402, 300, 10, LEFT);
    const d = t.session.draft();
    expect(d.kind === 'rect' && d.phase === 'corner').toBe(true);
    expect(t.session.imageId()).toBe(7);
  });
  it('c. 押した位置から 4 px 動いて離した押下は点を置かない。左の素の押下でないクリックも置かない', () => {
    const t = make();
    t.input.down(400, 300, 0, LEFT);
    t.input.click(404, 300, 10, LEFT);
    expect(t.session.draft()).toEqual({ kind: 'rect', phase: 'before' });
    t.input.down(400, 300, 20, LEFT);
    t.input.click(400, 300, 30, { ...LEFT, shift: true });
    t.input.down(400, 300, 40, { ...LEFT, button: 2 });
    t.input.click(400, 300, 50, { ...LEFT, button: 2 });
    expect(t.session.draft()).toEqual({ kind: 'rect', phase: 'before' });
  });
  it('d. 矩形は 2 回のクリックで置き、形状編集のモードになる。置いた後は active が偽', () => {
    const t = make();
    tap(t.input, t.px([0, 0]), 0);
    tap(t.input, t.px([10, 20]), 1000);
    const s = t.session.shape();
    expect(s?.type).toBe('rect');
    expect(t.session.mode()).toBe('shape');
    expect(t.input.active()).toBe(false);
  });
});

describe('UT-9684 多角形の置き方: 最初の点(8 px)・ダブルクリック・Enter・Backspace・Esc', () => {
  const three = (t: ReturnType<typeof make>): void => {
    tap(t.input, t.px([0, 0]), 0);
    tap(t.input, t.px([0, 20]), 1000);
    tap(t.input, t.px([15, 10]), 2000);
  };
  it('a. 3 点の後、最初の点から 8 px 以内のクリックで閉じる(9 px では点を足す)', () => {
    const t = make({ tool: 'polygon' });
    three(t);
    const [fx, fy] = t.px([0, 0]);
    // 右下(経度が減り緯度が下がる外側)へ 9.05 px
    tap(t.input, [fx + 6.4, fy + 6.4], 3000);
    const d = t.session.draft();
    expect(d.kind === 'polygon' && d.points.length).toBe(4);
    t.input.key('Backspace');
    tap(t.input, [fx + 5.6, fy + 5.6], 4000);
    expect(t.session.shape()).toEqual({ type: 'polygon', points: expect.any(Array) });
    expect((t.session.shape() as { readonly points: readonly Point2[] }).points).toHaveLength(3);
  });
  it('b. ダブルクリック(400 ms・3 px)で閉じ、続く dblclick の知らせを 1 回受ける。置いている間の dblclick も受けて真を返す', () => {
    const t = make({ tool: 'polygon' });
    three(t);
    const at = t.px([5, -10]);
    tap(t.input, at, 3000);
    tap(t.input, [at[0] + 1, at[1]], 3200);
    expect(t.session.shape()?.type).toBe('polygon');
    // 続く dblclick の知らせは 1 回だけ受けて捨てる(POI へ移らせない)。次の押下の後は受けない
    expect(t.input.dblclick(at[0], at[1])).toBe(true);
    expect(t.input.dblclick(at[0], at[1])).toBe(false);
    const u = make({ tool: 'polygon' });
    three(u);
    expect(u.input.dblclick(1, 1)).toBe(true);
    expect(u.session.shape()?.type).toBe('polygon');
  });
  it('c. Enter で閉じ、Backspace で最後の点を消し、Esc でやめてセッションを閉じる。どれも真', () => {
    const t = make({ tool: 'polygon' });
    three(t);
    expect(t.input.key('Backspace')).toBe(true);
    const d = t.session.draft();
    expect(d.kind === 'polygon' && d.points.length).toBe(2);
    tap(t.input, t.px([15, 10]), 5000);
    expect(t.input.key('Enter')).toBe(true);
    expect(t.session.shape()?.type).toBe('polygon');
    const u = make({ tool: 'polygon' });
    tap(u.input, u.px([0, 0]), 0);
    expect(u.input.key('Escape')).toBe(true);
    expect(u.end).toHaveBeenCalledTimes(1);
    expect(u.input.key('Delete')).toBe(false);
  });
});

describe('UT-9685 形状編集: ハンドルの 12 px の内の押下を取り、外は取らない。ドラッグは描画のフレームごとに高々 1 回 dragMaskPano を当てる', () => {
  const placed = (shape: Mask2dShape) => make({ kind: 'edit', id: 'm', tool: shape.type, shape, imageId: 7 });
  it('a. 隅から 12 px の押下は取り、どのハンドルからも 12 px を越える押下は取らない', () => {
    const t = placed(RECT);
    const [cx, cy] = t.px([-10, -10]);
    expect(PANO_MASK_HIT_PX).toBe(12);
    expect(t.input.down(cx + 12, cy, 0, LEFT)).toBe(true);
    t.input.up(cx + 12, cy, 1);
    // 形の真ん中はどのハンドルからも遠い(形状編集のモードでは形の中を取らない)
    expect(t.input.down(400, 300, 2, LEFT)).toBe(false);
    const all = maskPanoHandles(RECT).map((h) => t.px(h.at));
    const far: [number, number] = [cx - 13, cy];
    expect(all.every(([x, y]) => Math.hypot(x - far[0], y - far[1]) > 12)).toBe(true);
    expect(t.input.down(far[0], far[1], 3, LEFT)).toBe(false);
    expect(t.input.down(cx, cy, 4, { ...LEFT, button: 2 })).toBe(false);
  });
  it('b. 移動を溜め、frame で 1 回だけ dragMaskPano(押した時点の形)を当てる。離すと残りを当てる', () => {
    const t = placed(RECT);
    const set = vi.spyOn(t.session, 'setShape');
    const from = t.px([10, 10]);
    expect(t.input.down(from[0], from[1], 0, LEFT)).toBe(true);
    expect(t.input.dragging).toBe(true);
    t.input.move(from[0] + 10, from[1]);
    t.input.move(from[0] + 30, from[1] - 20);
    expect(set).not.toHaveBeenCalled();
    t.input.frame();
    t.input.frame();
    expect(set).toHaveBeenCalledTimes(1);
    const shape = set.mock.calls[0]![0];
    expect(shape.type).toBe('rect');
    const r = shape as Extract<Mask2dShape, { type: 'rect' }>;
    expect(r.latMin).toBe(-10);
    expect(r.lonMin).toBe(-10);
    expect(r.latMax).toBeGreaterThan(10);
    expect(r.lonMax).toBeLessThan(10);
    t.input.move(from[0] + 40, from[1] - 20);
    t.input.up(from[0] + 40, from[1] - 20, 10);
    expect(set).toHaveBeenCalledTimes(2);
    expect(t.input.dragging).toBe(false);
  });
  it('c. 継ぎ目を跨ぐドラッグは短い弧の差を足し続けた連続の経度で当て、裏返らない', () => {
    const shape: Mask2dShape = { type: 'rect', latMin: -10, latMax: 10, lonMin: 160, lonMax: 175 };
    const t = make({ kind: 'edit', id: 'm', tool: 'rect', shape, imageId: 7 }, { yaw: 180 });
    const from = t.px([0, 175]);
    expect(t.input.down(from[0], from[1], 0, LEFT)).toBe(true);
    // 画面の左(経度が増える向き)へ少しずつ動かして 175° → 185°(−175°)へ
    for (let i = 1; i <= 8; i++) {
      t.input.move(from[0] - i * 5, from[1]);
      t.input.frame();
    }
    t.input.up(from[0] - 40, from[1], 1);
    const r = t.session.shape() as Extract<Mask2dShape, { type: 'rect' }>;
    expect(r.lonMin).toBe(160);
    expect(r.lonMax).toBeLessThan(0);
    // 幅は 15° + 動かした分(360° − 幅 の裏返しにならない)
    const span = r.lonMax - r.lonMin + 360;
    expect(span).toBeGreaterThan(15);
    expect(span).toBeLessThan(60);
  });
  it('d. 受け付けない形(自己交差)は形を変えずに知らせを出す', () => {
    const t = placed(POLY);
    const from = t.px([-10, -10]);
    expect(t.input.down(from[0], from[1], 0, LEFT)).toBe(true);
    const to = t.px([12, 5]);
    t.input.move(to[0], to[1]);
    t.input.frame();
    expect(dragMaskPano(POLY, { kind: 'vertex', index: 0 }, [-10, -10], [12, 5])).toEqual({ rejected: 'selfIntersect' });
    expect(t.session.shape()).toBe(POLY);
    expect(t.session.notice()).toBe('selfIntersect');
  });
});

describe('UT-9686 移動のモード: 形の中の押下を取り、外は取らない。属性編集では取らない', () => {
  it('a. 中を押してドラッグすると全体が動き、外の押下は取らない', () => {
    const t = make({ kind: 'edit', id: 'm', tool: 'rect', shape: RECT, imageId: 7 });
    t.session.setMode('move');
    const out = t.px([0, 30]);
    expect(t.input.down(out[0], out[1], 0, LEFT)).toBe(false);
    // 隅のハンドルの位置でも、移動のモードでは形の中でなければ取らない
    const corner = t.px([-10, -10]);
    expect(t.input.down(corner[0] - 6, corner[1] + 6, 0, LEFT)).toBe(false);
    expect(t.input.down(400, 300, 0, LEFT)).toBe(true);
    const to = t.px([0, -5]);
    t.input.move(to[0], to[1]);
    t.input.up(to[0], to[1], 1);
    const r = t.session.shape() as Extract<Mask2dShape, { type: 'rect' }>;
    expect(r.lonMin).toBeCloseTo(-15, 6);
    expect(r.lonMax).toBeCloseTo(5, 6);
  });
  it('b. 属性編集のモードでは中もハンドルも取らない', () => {
    const t = make({ kind: 'edit', id: 'm', tool: 'rect', shape: RECT, imageId: 7 });
    t.session.setMode('attributes');
    const corner = t.px([-10, -10]);
    expect(t.input.down(400, 300, 0, LEFT)).toBe(false);
    expect(t.input.down(corner[0], corner[1], 0, LEFT)).toBe(false);
  });
});

describe('UT-9687 Esc はそのドラッグを取り消し、pointercancel は押した時の形へ戻す', () => {
  it('a. ドラッグ中の Esc は真を返して押した時の形へ戻す。ドラッグしていない Esc は偽', () => {
    const t = make({ kind: 'edit', id: 'm', tool: 'rect', shape: RECT, imageId: 7 });
    expect(t.input.key('Escape')).toBe(false);
    const from = t.px([10, 10]);
    t.input.down(from[0], from[1], 0, LEFT);
    t.input.move(from[0] + 30, from[1] - 30);
    t.input.frame();
    expect(t.session.shape()).not.toBe(RECT);
    expect(t.input.key('Escape')).toBe(true);
    expect(t.session.shape()).toBe(RECT);
    expect(t.input.dragging).toBe(false);
  });
  it('b. cancel(pointercancel)は押した時の形へ戻し、溜めた移動を捨てる', () => {
    const t = make({ kind: 'edit', id: 'm', tool: 'rect', shape: RECT, imageId: 7 });
    const from = t.px([10, 10]);
    t.input.down(from[0], from[1], 0, LEFT);
    t.input.move(from[0] + 30, from[1] - 30);
    t.input.frame();
    t.input.move(from[0] + 50, from[1] - 30);
    t.input.cancel();
    t.input.frame();
    expect(t.session.shape()).toBe(RECT);
  });
});

describe('UT-9688 away の間は何も取らない', () => {
  it('置いた後に別のパノラマへ移ると、押下・クリック・キー・dblclick を取らない', () => {
    const t = make({ kind: 'edit', id: 'm', tool: 'polygon', shape: POLY, imageId: 7 });
    t.session.selectVertex(0);
    t.cur.set(8);
    expect(t.session.away()).toBe(true);
    const v = t.px([-10, -10]);
    expect(t.input.down(v[0], v[1], 0, LEFT)).toBe(false);
    t.session.setMode('move');
    expect(t.input.down(400, 300, 0, LEFT)).toBe(false);
    t.session.setMode('shape');
    t.session.selectVertex(0);
    expect(t.input.key('Delete')).toBe(false);
    expect(t.input.dblclick(0, 0)).toBe(false);
    expect(t.session.shape()).toBe(POLY);
    expect(t.input.layerState({ masks: [], outlined: new Set(), hoverId: null, fill: false }).handles).toEqual([]);
  });
});

describe('UT-9689 頂点の選び・消す・中点のドラッグ', () => {
  it('a. 頂点の押下で選び、Delete・Backspace で消す(選んでいなければ偽)', () => {
    const shape: Mask2dShape = { type: 'polygon', points: [[-10, -10], [-10, 10], [10, 10], [10, -10], [0, -15]] };
    const t = make({ kind: 'edit', id: 'm', tool: 'polygon', shape, imageId: 7 });
    expect(t.input.key('Delete')).toBe(false);
    const v = t.px([10, 10]);
    expect(t.input.down(v[0], v[1], 0, LEFT)).toBe(true);
    t.input.up(v[0], v[1], 1);
    expect(t.session.selected()).toBe(2);
    expect(t.input.key('Delete')).toBe(true);
    expect((t.session.shape() as { readonly points: readonly Point2[] }).points).toHaveLength(4);
    t.input.down(t.px([10, -10])[0], t.px([10, -10])[1], 2, LEFT);
    t.input.up(t.px([10, -10])[0], t.px([10, -10])[1], 3);
    expect(t.input.key('Backspace')).toBe(true);
    expect((t.session.shape() as { readonly points: readonly Point2[] }).points).toHaveLength(3);
  });
  it('b. 中点をドラッグすると頂点を足し、離すと足した頂点を選ぶ', () => {
    const t = make({ kind: 'edit', id: 'm', tool: 'polygon', shape: POLY, imageId: 7 });
    const m = t.px([-10, 0]);
    expect(t.input.down(m[0], m[1], 0, LEFT)).toBe(true);
    t.input.move(m[0], m[1] + 20);
    t.input.up(m[0], m[1] + 20, 1);
    expect((t.session.shape() as { readonly points: readonly Point2[] }).points).toHaveLength(5);
    expect(t.session.selected()).toBe(1);
  });
});

describe('UT-9690 層へ渡す状態: 今のパノラマのマスク・置いている線・ハンドル', () => {
  const view = (id: string, imageId: number | null, shape: Mask2dShape): MaskPanoView => ({ id, imageId, mask: { id, shape, panorama: PANORAMA } });
  it('a. 今のパノラマのマスクだけを、編集中・輪郭の目・ホバーの印と一緒に渡す', () => {
    const t = make({ kind: 'edit', id: 'b', tool: 'rect', shape: RECT, imageId: 7 });
    const s = t.input.layerState({ masks: [view('a', 7, RECT), view('b', 7, RECT), view('c', 8, RECT), view('d', null, RECT)], outlined: new Set(['a']), hoverId: 'c', fill: true });
    expect(s.pano?.imageId).toBe(7);
    expect(s.masks.map((m) => [m.id, m.editing, m.outlined, m.hover])).toEqual([
      ['a', false, true, false],
      ['b', true, false, false],
    ]);
    expect(s.fill).toBe(true);
    expect(s.handles.map((h) => h.kind)).toEqual(['corner', 'corner', 'corner', 'corner', 'edge', 'edge', 'edge', 'edge']);
  });
  it('b. 追加のセッションで置いた形は MASK_PANO_DRAFT_ID が編集中。移動のモードではハンドルを渡さない', () => {
    const t = make();
    tap(t.input, t.px([0, 0]), 0);
    tap(t.input, t.px([10, 20]), 1000);
    const s = t.input.layerState({ masks: [view(MASK_PANO_DRAFT_ID, 7, t.session.shape()!)], outlined: new Set(), hoverId: null, fill: false });
    expect(s.masks[0]!.editing).toBe(true);
    expect(s.handles).toHaveLength(8);
    t.session.setMode('move');
    expect(t.input.layerState({ masks: [], outlined: new Set(), hoverId: null, fill: false }).handles).toEqual([]);
  });
  it('c. 置いている間: 点とカーソル、受け付けない位置は invalid、最初の点の 8 px 以内は closable で最初の点を選んだハンドルにする', () => {
    const t = make({ tool: 'polygon' });
    const empty = { masks: [], outlined: new Set<string>(), hoverId: null, fill: false };
    expect(t.input.layerState(empty).draft).toBeNull();
    tap(t.input, t.px([0, 0]), 0);
    tap(t.input, t.px([0, 20]), 1000);
    tap(t.input, t.px([15, 10]), 2000);
    const near = t.px([0, 0]);
    t.input.hover(near[0] + 5, near[1]);
    let s = t.input.layerState(empty);
    expect(s.draft?.kind).toBe('polygon');
    expect(s.draft?.points).toHaveLength(3);
    expect(s.draft?.closable).toBe(true);
    expect(s.draft?.invalid).toBe(false);
    expect(s.handles.map((h) => h.selected)).toEqual([true, false, false]);
    // 辺と交わる位置(最初の辺の向こう側を横切る)は invalid
    const cross = t.px([-5, 10]);
    t.input.hover(cross[0], cross[1]);
    s = t.input.layerState(empty);
    expect(s.draft?.closable).toBe(false);
    expect(s.draft?.invalid).toBe(true);
    expect(s.draft?.cursor?.[0]).toBeCloseTo(-5, 6);
    t.input.hover(null, null);
    expect(t.input.layerState(empty).draft?.cursor).toBeNull();
  });
  it('d. 矩形の 1 つ目の隅の後は kind rect、幅が 0.2° に満たないカーソルは invalid', () => {
    const t = make();
    tap(t.input, t.px([0, 0]), 0);
    const p = t.px([0, 0]);
    t.input.hover(p[0], p[1] + 1);
    const s = t.input.layerState({ masks: [], outlined: new Set(), hoverId: null, fill: false });
    expect(s.draft?.kind).toBe('rect');
    expect(s.draft?.invalid).toBe(true);
    expect(t.requestRender).toHaveBeenCalled();
  });
  it('e. パノラマの表示でなければ何も渡さない', () => {
    const t = make({ kind: 'edit', id: 'b', tool: 'rect', shape: RECT, imageId: 7 });
    t.cur.set(null);
    const s = t.input.layerState({ masks: [view('b', 7, RECT)], outlined: new Set(['b']), hoverId: null, fill: true });
    expect(s).toEqual({ pano: null, masks: [], draft: null, handles: [], fill: false });
  });
});

describe('UT-9697 ドラッグは押した時のセッションにだけ当て、ドラッグの間は Delete・Backspace を受けない(§73.23.3)', () => {
  it('a. セッションが終わった・替わったら、frame・up・cancel はそのセッションへ何も当てずにドラッグを捨てる', () => {
    for (const end of ['frame', 'up', 'cancel'] as const) {
      const t = make({ kind: 'edit', id: 'm', tool: 'polygon', shape: POLY, imageId: 7 });
      const from = t.px([-10, 0]);
      expect(t.input.down(from[0], from[1], 0, LEFT)).toBe(true);
      t.input.move(from[0], from[1] + 20);
      const set = vi.spyOn(t.session, 'setShape');
      const reject = vi.spyOn(t.session, 'reject');
      const select = vi.spyOn(t.session, 'selectVertex');
      t.holder.set(end === 'cancel' ? make().session : null);
      if (end === 'frame') t.input.frame();
      else if (end === 'up') t.input.up(from[0], from[1] + 20, 1);
      else t.input.cancel();
      expect(set).not.toHaveBeenCalled();
      expect(reject).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();
      expect(t.input.dragging).toBe(false);
    }
  });
  it('b. ドラッグの間の Delete・Backspace は偽で頂点を消さず、離した後は消す', () => {
    const shape: Mask2dShape = { type: 'polygon', points: [[-10, -10], [-10, 10], [10, 10], [10, -10], [0, -15]] };
    const t = make({ kind: 'edit', id: 'm', tool: 'polygon', shape, imageId: 7 });
    const v = t.px([10, 10]);
    expect(t.input.down(v[0], v[1], 0, LEFT)).toBe(true);
    t.input.move(v[0] - 10, v[1]);
    t.input.frame();
    expect(t.input.key('Delete')).toBe(false);
    expect(t.input.key('Backspace')).toBe(false);
    expect((t.session.shape() as { readonly points: readonly Point2[] }).points).toHaveLength(5);
    t.input.up(v[0] - 10, v[1], 1);
    expect(t.input.key('Delete')).toBe(true);
    expect((t.session.shape() as { readonly points: readonly Point2[] }).points).toHaveLength(4);
  });
});

