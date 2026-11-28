// CropController(詳細設計 §10.4・§10.7・§10.8)。CloudView と CropLayer は実物の型から口を取った偽物にする。
import { describe, expect, it, vi } from 'vitest';
import type { CropBox } from '../../../src/shared/crop.ts';
import { projectToScreen, type CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import type { CloudView } from '../../../src/renderer/view/cloud-view.ts';
import { cropHandleId, cursorRay, dragCropBox, pickCropCandidates } from '../../../src/renderer/view/crop-box.ts';
import { CropController, type CropControllerDeps, type CropCursor } from '../../../src/renderer/view/crop-controller.ts';
import type { CropLayer, CropLayerState } from '../../../src/renderer/view/crop-layer.ts';

const BOX: CropBox = { center: [0, 0, 0], size: [4, 4, 2], yaw: 0 };
const OTHER: CropBox = { center: [1, 1, 1], size: [2, 2, 2], yaw: 0.5 };
const lookAt = (position: readonly [number, number, number]): CloudCamera => ({ position, yaw: (Math.atan2(-position[1], -position[0]) * 180) / Math.PI, pitch: (Math.atan2(-position[2], Math.hypot(position[0], position[1])) * 180) / Math.PI, fov: 90 });

/** gizmo: 軸の線・回転の円弧・面の丸を出すか(既存のケースはギズモを使うので既定は真。設定の既定の偽は UT-7410)。時計とタイマーは差し替える。 */
function harness(opts: { readonly gizmo?: boolean } = {}) {
  let camera: CloudCamera | null = lookAt([10, 0, 3]);
  let time = 0;
  const timers: { fn: () => void; at: number; id: number }[] = [];
  let nextId = 1;
  const setCrop = vi.fn<CloudView['setCrop']>();
  const update = vi.fn<CropLayer['update']>();
  const view: Pick<CloudView, 'setCrop'> = { setCrop };
  const layer: Pick<CropLayer, 'update'> = { update };
  const changed: [CropBox, boolean][] = [];
  const cursors: CropCursor[] = [];
  const deps: CropControllerDeps = {
    view,
    layer,
    camera: () => camera,
    size: () => ({ width: 200, height: 200 }),
    near: () => 0.1,
    changed: (box, done) => void changed.push([box, done]),
    reselectNow: vi.fn(),
    requestReselect: vi.fn(),
    requestRender: vi.fn(),
    cursor: (c) => void cursors.push(c),
    now: () => time,
    schedule: (fn, ms) => {
      const id = nextId++;
      timers.push({ fn, at: time + ms, id });
      return id;
    },
    unschedule: (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
  };
  const c = new CropController(deps);
  if (opts.gizmo ?? true) c.setGizmo(true);
  /** 時計を進め、期限の来たタイマーを呼ぶ。 */
  const advance = (ms: number): void => {
    time += ms;
    for (const t of timers.filter((x) => x.at <= time)) {
      timers.splice(timers.indexOf(t), 1);
      t.fn();
    }
  };
  /** 取っ手の画面の位置(識別で引く)。 */
  const at = (id: string): [number, number] => {
    const h = c.handles().find((p) => cropHandleId(p.handle) === id)!;
    if (h.point !== undefined) return [h.point.px[0], h.point.px[1]];
    const s = h.segments![Math.floor(h.segments!.length / 2)]!;
    return [(s.pa[0] + s.pb[0]) / 2, (s.pa[1] + s.pb[1]) / 2];
  };
  return { c, setCrop, update, changed, cursors, deps, at, advance, timers, setCamera: (cam: CloudCamera | null) => (camera = cam), camera: () => camera };
}

describe('UT-830 CropController は箱を CloudView と CropLayer へ当て、自分が出した箱と同じ参照なら何もしない', () => {
  it('a. 箱 b. null c. changed で出した箱を渡し直す', () => {
    const h = harness();
    h.c.setCrop(BOX);
    expect(h.setCrop.mock.calls).toEqual([[BOX]]);
    h.c.prepareFrame();
    expect(h.update.mock.lastCall?.[0]).toMatchObject({ box: BOX });
    h.c.setCrop(null);
    expect(h.setCrop.mock.lastCall).toEqual([null]);
    expect(h.update.mock.lastCall).toEqual([null]);

    h.c.setCrop(BOX);
    const [x, y] = h.at('face:x+');
    h.c.down(x, y);
    h.c.move(x, y + 10);
    const emitted = h.changed.at(-1)![0];
    const calls = [h.setCrop.mock.calls.length, h.update.mock.calls.length];
    h.c.up();
    h.c.setCrop(emitted);
    expect([h.setCrop.mock.calls.length, h.update.mock.calls.length]).toEqual(calls);
  });
});

describe('UT-831 ドラッグは動くたびに changed(箱, 偽) を出し、離した時だけ changed(箱, 真)', () => {
  it('a. 取っ手の外 b. 面の丸 c. 箱が null', () => {
    const h = harness();
    expect(h.c.down(100, 100)).toBe(false);
    h.c.setCrop(BOX);
    expect(h.c.down(2, 2)).toBe(false);
    expect(h.changed).toEqual([]);
    const [x, y] = h.at('face:x+');
    expect(h.c.down(x, y)).toBe(true);
    h.c.move(x, y - 10);
    h.c.move(x, y - 20);
    h.c.up();
    expect(h.changed.map(([, d]) => d)).toEqual([false, false, true]);
    expect(h.changed[2]![0]).toBe(h.changed[1]![0]);
    expect(h.changed[2]![0]).not.toEqual(BOX);
  });
});

describe('UT-832 取り消しは押した時の箱へ戻して changed(押した時の箱, 偽) を出す', () => {
  it('a. ドラッグ中 b. ドラッグしていない間', () => {
    const h = harness();
    h.c.cancel();
    expect(h.changed).toEqual([]);
    h.c.setCrop(BOX);
    const [x, y] = h.at('face:x+');
    h.c.down(x, y);
    h.c.move(x, y - 10);
    h.c.move(x, y - 20);
    h.c.cancel();
    expect(h.changed.at(-1)).toEqual([BOX, false]);
    expect(h.setCrop.mock.lastCall).toEqual([BOX]);
    const n = h.changed.length;
    h.c.up();
    expect(h.changed).toHaveLength(n);
    expect(h.c.dragging).toBe(false);
  });
});

describe('UT-833 ドラッグ中に別の箱が来たらドラッグを捨てて置き換え、保存しない', () => {
  it.each([
    ['a. 別の箱', OTHER],
    ['b. null', null],
  ])('%s', (_n, next) => {
    const h = harness();
    h.c.setCrop(BOX);
    const [x, y] = h.at('face:x+');
    h.c.down(x, y);
    h.c.setCrop(next);
    const n = h.changed.length;
    h.c.move(x, y - 10);
    h.c.up();
    expect(h.changed).toHaveLength(n);
    expect(h.c.box).toBe(next);
    if (next === null) expect(h.update.mock.lastCall).toEqual([null]);
  });
});

describe('UT-834 定まらない移動では直前の箱のまま置く', () => {
  it('光線が法線とほぼ平行な位置への move は changed を出さない', () => {
    const h = harness();
    h.c.setCrop(BOX);
    const [x, y] = h.at('face:x+');
    h.c.down(x, y);
    h.c.move(x, y - 10);
    const first = h.changed.at(-1)![0];
    // カメラ (10, 0, 3) から (0, 0, 3) への光線は法線 (1, 0, 0) と平行。
    const p = projectToScreen(h.camera()!, [0, 0, 3], 200, 200);
    h.c.move(p.x, p.y);
    expect(h.changed).toHaveLength(1);
    expect(h.c.box).toBe(first);
    h.c.up();
    expect(h.changed.at(-1)).toEqual([first, true]);
  });
});

describe('UT-835 カーソルは取っ手の上で grab、ドラッグ中は grabbing、他は既定', () => {
  it('順に grab・既定・grabbing・既定・既定', () => {
    const h = harness();
    h.c.setCrop(BOX);
    const [x, y] = h.at('face:x+');
    h.c.hover(x, y);
    h.c.hover(2, 2);
    h.c.down(x, y);
    h.c.move(x, y - 10);
    h.c.up();
    h.c.hover(2, 2);
    expect(h.cursors).toEqual(['grab', '', 'grabbing', 'grab', '']);
    h.c.hover(...h.at('face:x+'));
    h.c.setCrop(null);
    expect(h.cursors.slice(-2)).toEqual(['grab', '']);
  });
});

describe('UT-836 描く前に箱があれば今のカメラで取っ手を置き直して層を書く', () => {
  it('a. カメラを動かして 2 回 b. 箱が null', () => {
    const h = harness();
    h.c.prepareFrame();
    expect(h.update).not.toHaveBeenCalled();
    h.c.setCrop(BOX);
    const before = h.update.mock.calls.length;
    h.c.prepareFrame();
    const first = h.update.mock.lastCall![0] as CropLayerState;
    h.setCamera(lookAt([0, 12, 4]));
    h.c.prepareFrame();
    const second = h.update.mock.lastCall![0] as CropLayerState;
    expect(h.update.mock.calls.length - before).toBe(2);
    const face = (s: CropLayerState) => s.handles.find((p) => cropHandleId(p.handle) === 'face:x+')?.point?.px;
    expect(face(first)).not.toEqual(face(second));
    const px = projectToScreen(h.camera()!, [2, 0, 0], 200, 200);
    expect(face(second)).toEqual([px.x, px.y]);
  });
});

describe('UT-W403 CropController の状態の分岐', () => {
  it('a. ドラッグしていない間の move と up b. 箱が null の hover c. 同じ箱を 2 回', () => {
    const h = harness();
    h.c.move(10, 10);
    h.c.up();
    h.c.hover(10, 10);
    expect(h.changed).toEqual([]);
    expect(h.cursors).toEqual([]);
    h.c.setCrop(OTHER);
    h.c.setCrop(OTHER);
    expect(h.setCrop).toHaveBeenCalledOnce();
    // カメラが無ければ押しても受けない。
    h.setCamera(null);
    expect(h.c.down(100, 100)).toBe(false);
  });

  it.each(['corner:+++', 'face:z+', 'arc', 'axis:y'])('d. %s の down・move・up が changed に出る', (id) => {
    const h = harness();
    h.c.setCrop(BOX);
    const [x, y] = h.at(id);
    expect(h.c.down(x, y)).toBe(true);
    h.c.move(x + 12, y + 7);
    h.c.up();
    expect(h.changed.at(-1)![1]).toBe(true);
    expect(h.changed.at(-1)![0]).not.toEqual(BOX);
  });
});

describe('UT-856 軸の線の候補が 2 本以上なら、3 px を超えて動くまで箱を変えず、動いた向きで軸を選ぶ', () => {
  // カメラが箱の中心の x の面にあり、y と z の軸の線が画面で同じ縦の線に写る(FT-421 の視点)。
  const BIG: CropBox = { center: [0, 0, 0], size: [10, 10, 10], yaw: 0 };
  const setup = () => {
    const h = harness();
    h.setCamera(lookAt([0, -10, 10]));
    h.c.setCrop(BIG);
    const cam = h.camera()!;
    const p = projectToScreen(cam, [0, 0, -2], 200, 200);
    return { h, x: p.x, y: p.y };
  };
  it('a. 押した時は決めず、3 px 以内の動きでは箱を変えない。超えたら上へ引いた向きの z を選ぶ', () => {
    const { h, x, y } = setup();
    expect(pickCropCandidates(h.c.handles(), [x, y]).map((c) => cropHandleId(c.handle))).toEqual(['axis:y', 'axis:z']);
    expect(h.c.down(x, y)).toBe(true);
    expect(h.c.dragging).toBe(true);
    h.c.move(x, y - 3);
    expect(h.changed).toEqual([]);
    expect(h.c.box).toBe(BIG);
    h.c.move(x, y - 30);
    expect(h.c.hovered).toEqual({ kind: 'axis', axis: 2 });
    const moved = h.changed.at(-1)![0];
    expect(moved.center[2]).toBeGreaterThan(0.5);
    expect([moved.center[0], moved.center[1]]).toEqual([0, 0]);
    expect(moved.size).toEqual(BIG.size);
    h.c.up();
    expect(h.changed.at(-1)).toEqual([moved, true]);
  });
  it('b. 決まる前に離すと保存しない。決まる前の取り消しは押した時の箱のまま', () => {
    const { h, x, y } = setup();
    h.c.down(x, y);
    h.c.move(x + 1, y - 2);
    h.c.up();
    expect(h.changed).toEqual([]);
    expect(h.c.dragging).toBe(false);
    h.c.down(x, y);
    h.c.cancel();
    expect(h.changed).toEqual([[BIG, false]]);
    expect(h.c.box).toBe(BIG);
  });
});

describe('UT-868 地図のドラッグの途中で届いた箱は間引いて選び直し、それ以外はすぐ選び直す', () => {
  it('a〜c', () => {
    const h = harness();
    h.c.setCrop(BOX);
    const now = vi.mocked(h.deps.reselectNow);
    const later = vi.mocked(h.deps.requestReselect);
    now.mockClear();
    h.c.setCrop(OTHER, true);
    expect(h.c.box).toBe(OTHER);
    expect(h.setCrop.mock.lastCall).toEqual([OTHER]);
    expect([later.mock.calls.length, now.mock.calls.length]).toEqual([1, 0]);
    const z: CropBox = { center: [2, 2, 2], size: [1, 1, 1], yaw: 0 };
    h.c.setCrop(z, false);
    expect([later.mock.calls.length, now.mock.calls.length]).toEqual([1, 1]);
    const calls = h.setCrop.mock.calls.length;
    h.c.setCrop(z, true);
    expect([h.setCrop.mock.calls.length, later.mock.calls.length, now.mock.calls.length]).toEqual([calls, 1, 1]);
  });
});

describe('UT-880 CropController の編集を切ると取っ手と層を出さず押下とホバーを取らず、箱は CloudView に当てたまま、入れると戻る', () => {
  /** 画面に出ている角の四角の 1 つの位置。 */
  const cornerAt = (h: ReturnType<typeof harness>): [number, number] => {
    const p = h.c.handles().find((x) => x.handle.kind === 'corner' && x.point !== undefined)!;
    return [p.point!.px[0], p.point!.px[1]];
  };
  it('a. 既定は真 b. 切ると取っ手・層・押下・ホバー・カーソルを持たず、箱は当てたまま', () => {
    const h = harness();
    expect(h.c.editable).toBe(true);
    h.c.setCrop(BOX);
    const [x, y] = cornerAt(h);
    h.c.setEditable(false);
    expect(h.c.editable).toBe(false);
    expect(h.c.handles()).toEqual([]);
    expect(h.update.mock.lastCall).toEqual([null]);
    const updates = h.update.mock.calls.length;
    h.c.prepareFrame();
    expect(h.update.mock.calls.length).toBe(updates);
    expect(h.c.down(x, y)).toBe(false);
    h.c.hover(x, y);
    expect(h.c.hovered).toBeNull();
    expect(h.cursors.at(-1) ?? '').toBe('');
    expect(h.setCrop.mock.lastCall).toEqual([BOX]);
    expect(h.c.box).toBe(BOX);
  });
  it('c. ホバー中に切るとホバーが外れてカーソルが既定へ戻る', () => {
    const h = harness();
    h.c.setCrop(BOX);
    const [x, y] = cornerAt(h);
    h.c.hover(x, y);
    expect(h.c.hovered).not.toBeNull();
    expect(h.cursors.at(-1)).toBe('grab');
    h.c.setEditable(false);
    expect(h.c.hovered).toBeNull();
    expect(h.cursors.at(-1)).toBe('');
  });
  it('d. ドラッグの途中で切ると押した時の箱へ戻し、保存させない', () => {
    const h = harness();
    h.c.setCrop(BOX);
    const [x, y] = h.at('face:x+');
    h.c.down(x, y);
    h.c.move(x, y - 20);
    expect(h.c.box).not.toBe(BOX);
    h.c.setEditable(false);
    expect(h.c.dragging).toBe(false);
    expect(h.c.box).toBe(BOX);
    expect(h.changed.at(-1)).toEqual([BOX, false]);
    expect(h.changed.some(([, done]) => done)).toBe(false);
    h.c.up();
    expect(h.changed.some(([, done]) => done)).toBe(false);
  });
  it('e. 入れ直すと取っ手・層・押下が戻る f. 同じ値では何もしない', () => {
    const h = harness();
    h.c.setCrop(BOX);
    h.c.setEditable(false);
    const renders = (h.deps.requestRender as ReturnType<typeof vi.fn>).mock.calls.length;
    h.c.setEditable(false);
    expect((h.deps.requestRender as ReturnType<typeof vi.fn>).mock.calls.length).toBe(renders);
    h.c.setEditable(true);
    expect(h.c.handles().length).toBeGreaterThan(0);
    h.c.prepareFrame();
    expect(h.update.mock.lastCall?.[0]).toMatchObject({ box: BOX });
    const [x, y] = cornerAt(h);
    expect(h.c.down(x, y)).toBe(true);
    const renders2 = (h.deps.requestRender as ReturnType<typeof vi.fn>).mock.calls.length;
    h.c.up();
    h.c.setEditable(true);
    expect((h.deps.requestRender as ReturnType<typeof vi.fn>).mock.calls.length).toBe(renders2 + 1);
  });
});

describe('UT-8602 CropController は角の四角の上の右ボタンの押下を上下の変形として受け、カーソルを ns-resize にする。角以外の右と修飾キー付きの右は受けない', () => {
  const press = (button: number, shift = false): { button: number; shift: boolean; ctrl: boolean; alt: boolean; pointerId: number } => ({ button, shift, ctrl: false, alt: false, pointerId: 0 });
  it('角の右ドラッグで高さが変わり、カーソルが ns-resize → 離すと戻る', () => {
    const h = harness();
    h.c.setCrop(BOX);
    const [x, y] = h.at('corner:+-+');
    expect(h.c.down(x, y, 0, press(2))).toBe(true);
    expect(h.cursors.at(-1)).toBe('ns-resize');
    h.c.move(x, y - 10);
    const box = h.changed.at(-1)![0];
    expect(box.size[2]).toBeGreaterThan(BOX.size[2]);
    expect([box.size[0], box.size[1], box.yaw]).toEqual([BOX.size[0], BOX.size[1], BOX.yaw]);
    h.c.up();
    expect(h.changed.at(-1)![1]).toBe(true);
    expect(h.cursors.at(-1)).not.toBe('ns-resize');
  });
  it('面の丸の右・Shift + 右・取っ手の外の右は受けない', () => {
    const h = harness();
    h.c.setCrop(BOX);
    const [fx, fy] = h.at('face:x+');
    expect(h.c.down(fx, fy, 0, press(2))).toBe(false);
    const [cx, cy] = h.at('corner:+-+');
    expect(h.c.down(cx, cy, 0, press(2, true))).toBe(false);
    expect(h.c.down(2, 2, 0, press(2))).toBe(false);
    expect(h.cursors).not.toContain('ns-resize');
  });
});

describe('UT-7410 ギズモ(軸の線・回転の円弧・面の丸)は既定で出さず当たりも取らない。setGizmo(true) で出し、ギズモのドラッグの途中で隠すと押した時の箱へ戻す', () => {
  const kinds = (h: ReturnType<typeof harness>): string[] => [...new Set(h.c.handles().map((p) => p.handle.kind))];
  it('a. 既定は偽で、角の四角だけ', () => {
    const h = harness({ gizmo: false });
    h.c.setCrop(BOX);
    expect(h.c.gizmo).toBe(false);
    expect(kinds(h)).toEqual(['corner']);
  });
  it('b. 入れると面の丸・軸の線・回転の円弧も出し、同じ値は何もしない', () => {
    const h = harness({ gizmo: false });
    h.c.setCrop(BOX);
    h.c.setGizmo(true);
    expect(h.c.gizmo).toBe(true);
    expect(kinds(h)).toEqual(['corner', 'face', 'arc', 'axis']);
    const renders = (h.deps.requestRender as ReturnType<typeof vi.fn>).mock.calls.length;
    h.c.setGizmo(true);
    expect((h.deps.requestRender as ReturnType<typeof vi.fn>).mock.calls.length).toBe(renders);
  });
  it('c. 回転の円弧・面の丸のドラッグの途中で隠すと押した時の箱へ戻して保存しない。角の四角のドラッグは続く', () => {
    const h = harness();
    h.c.setCrop(BOX);
    const [x, y] = h.at('arc');
    expect(h.c.down(x, y)).toBe(true);
    expect(h.c.hovered).toEqual({ kind: 'arc' });
    h.c.move(x + 30, y);
    h.c.setGizmo(false);
    expect(h.c.dragging).toBe(false);
    expect(h.c.box).toBe(BOX);
    expect(h.changed.at(-1)).toEqual([BOX, false]);
    expect(h.c.hovered).toBeNull();
    h.c.setGizmo(true);
    const [fx, fy] = h.at('face:x+');
    expect(h.c.down(fx, fy)).toBe(true);
    h.c.setGizmo(false);
    expect(h.c.dragging).toBe(false);
    h.c.setGizmo(true);
    const [cx, cy] = h.at('corner:+++');
    expect(h.c.down(cx, cy)).toBe(true);
    h.c.setGizmo(false);
    expect(h.c.dragging).toBe(true);
  });
});

describe('UT-7413 頂点に載せると回転の取っ手の外に垂直変形の取っ手も出し、そのドラッグは角の四角の右ドラッグと同じ箱を出し(カーソル ns-resize)、離すと保存し、取っ手の上でも猶予を止め、Escape で戻す', () => {
  it('a. 出し方と猶予', () => {
    const h = harness({ gizmo: false });
    h.c.setCrop(BOX);
    h.c.hover(...h.at('corner:+++'));
    const ids = h.c.handles().map((p) => cropHandleId(p.handle));
    expect(ids.slice(-2)).toEqual(['rotate:+++', 'vertical:+++']);
    h.c.hover(1, 1);
    h.advance(999);
    h.c.hover(...h.at('vertical:+++'));
    expect(h.c.hovered).toEqual({ kind: 'vertical', corner: 7 });
    expect(h.timers.length).toBe(0);
    h.c.hover(null, null);
    h.advance(1000);
    expect(h.c.handles().some((p) => p.handle.kind === 'vertical')).toBe(false);
  });
  it('b. ドラッグは右ドラッグと同じ、離すと保存、Escape で戻す', () => {
    const h = harness({ gizmo: false });
    h.c.setCrop(BOX);
    const [cx, cy] = h.at('corner:+++');
    h.c.hover(cx, cy);
    const [vx, vy] = h.at('vertical:+++');
    expect(h.c.down(vx, vy)).toBe(true);
    expect(h.cursors.at(-1)).toBe('ns-resize');
    h.c.move(vx, vy - 15);
    const got = h.changed.at(-1)![0];
    // 角の四角の右ドラッグと同じ式(dragCropBox の vertical)に同じ光線を当てた箱。
    const ray = (x: number, y: number) => cursorRay(h.camera()!, x, y, 200, 200);
    const want = dragCropBox(BOX, { kind: 'corner', corner: 7 }, ray(vx, vy), ray(vx, vy - 15), true)!;
    expect(got).toEqual(want);
    expect(got.size[2]).toBeGreaterThan(BOX.size[2]);
    expect(got.size.slice(0, 2)).toEqual([4, 4]);
    h.c.up();
    expect(h.changed.at(-1)).toEqual([got, true]);
    h.c.hover(cx, cy);
    const [vx2, vy2] = h.at('vertical:+++');
    h.c.down(vx2, vy2);
    h.c.move(vx2, vy2 - 15);
    expect(h.c.key('Escape')).toBe(true);
    expect(h.c.box).toBe(got);
  });
});

describe('UT-7411 頂点に載せると回転の取っ手を出し、外れても 1 秒は出し続けてつかめ、載せている間は消さず、過ぎると消して描き直す', () => {
  const has = (h: ReturnType<typeof harness>): boolean => h.c.handles().some((p) => cropHandleId(p.handle) === 'rotate:+++');
  it('a. 載せる → 外す → 999 ms は出す → 取っ手に載せると消えない → 外して 1000 ms で消える', () => {
    const h = harness({ gizmo: false });
    h.c.setCrop(BOX);
    expect(has(h)).toBe(false);
    const [cx, cy] = h.at('corner:+++');
    h.c.hover(cx, cy);
    expect(h.c.rotateCorner()).toBe(7);
    expect(has(h)).toBe(true);
    h.c.hover(1, 1);
    expect(h.timers.length).toBe(1);
    h.advance(999);
    expect(h.c.rotateCorner()).toBe(7);
    const [rx, ry] = h.at('rotate:+++');
    h.c.hover(rx, ry);
    expect(h.c.hovered).toEqual({ kind: 'rotate', corner: 7 });
    expect(h.cursors.at(-1)).toBe('grab');
    expect(h.timers.length).toBe(0);
    h.advance(5000);
    expect(h.c.rotateCorner()).toBe(7);
    h.c.hover(null, null);
    const renders = (h.deps.requestRender as ReturnType<typeof vi.fn>).mock.calls.length;
    h.advance(1000);
    expect(h.c.rotateCorner()).toBeNull();
    expect(has(h)).toBe(false);
    expect((h.deps.requestRender as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(renders);
  });
  it('b. 箱を切る・編集を切ると消す', () => {
    const h = harness();
    h.c.setCrop(BOX);
    h.c.hover(...h.at('corner:+++'));
    h.c.setEditable(false);
    expect(h.c.rotateCorner()).toBeNull();
    h.c.setEditable(true);
    h.c.hover(...h.at('corner:+++'));
    h.c.setCrop(null);
    expect(h.c.rotateCorner()).toBeNull();
  });
});

describe('UT-7412 回転の取っ手のドラッグは箱を Z 軸の周りに回し(中心と辺は変えない)、離すと保存し、その時刻から猶予を数える。Escape は押した時の箱へ戻す', () => {
  it('a. ドラッグと離す', () => {
    const h = harness({ gizmo: false });
    h.c.setCrop(BOX);
    h.c.hover(...h.at('corner:+++'));
    const [rx, ry] = h.at('rotate:+++');
    expect(h.c.down(rx, ry)).toBe(true);
    expect(h.cursors.at(-1)).toBe('grabbing');
    h.c.move(rx - 20, ry + 10);
    const moved = h.changed.at(-1)!;
    expect(moved[1]).toBe(false);
    expect(moved[0].yaw).not.toBe(0);
    expect(moved[0].center).toEqual(BOX.center);
    expect(moved[0].size).toEqual(BOX.size);
    // 回している間も取っ手を出し続ける。
    expect(h.c.rotateCorner()).toBe(7);
    h.c.up();
    expect(h.changed.at(-1)).toEqual([moved[0], true]);
    expect(h.timers.length).toBe(1);
    h.advance(1000);
    expect(h.c.rotateCorner()).toBeNull();
  });
  it('b. Escape', () => {
    const h = harness();
    h.c.setCrop(BOX);
    h.c.hover(...h.at('corner:+++'));
    const [rx, ry] = h.at('rotate:+++');
    h.c.down(rx, ry);
    h.c.move(rx - 20, ry + 10);
    expect(h.c.key('Escape')).toBe(true);
    expect(h.c.box).toBe(BOX);
    expect(h.changed.at(-1)).toEqual([BOX, false]);
  });
});
