// プライマリ以外の 3D 表示のペインの視点 PaneView(詳細設計 §58.16)。WebGL を使わない。
import { OrthographicCamera, PerspectiveCamera } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PANE_VIEW, type PaneView3dSetting } from '../../../src/shared/bridge-api.ts';
import type { Box3, Vec3 } from '../../../src/shared/node-box.ts';
import { PANE_PANO_FOV, PaneView } from '../../../src/renderer/view/pane-view.ts';
import { FrameScheduler } from '../../../src/renderer/view/view-engine.ts';
import { fitView } from '../../../src/renderer/view/site-fit.ts';
import { boxCorners, fitBoxView } from '../../../src/renderer/view/fit-box.ts';
import { cropCorners } from '../../../src/renderer/view/crop-box.ts';
import { type CloudCamera, orthoDistanceMatching } from '../../../src/renderer/view/cloud-camera.ts';
import { orbitMaxDistance } from '../../../src/renderer/view/orbit-camera.ts';
import type { ViewLock } from '../../../src/renderer/view/view-lock.ts';

const SITE: Box3 = { min: [0, 0, 0], max: [20, 10, 4] };

function harness(over: { bounds?: Box3 | null; lockChanged?: (lock: ViewLock) => void } = {}) {
  const pending: ((t: number) => void)[] = [];
  const frames = new FrameScheduler({ request: (cb) => pending.push(cb), cancel: () => undefined }, () => undefined);
  const changed = vi.fn();
  let bounds: Box3 | null = over.bounds === undefined ? SITE : over.bounds;
  const pane = new PaneView({
    frames,
    size: () => ({ width: 400, height: 200 }),
    now: () => 1000,
    bounds: () => bounds,
    changed,
    ...(over.lockChanged === undefined ? {} : { lockChanged: over.lockChanged }),
  });
  return {
    pane,
    changed,
    setBounds(b: Box3 | null) {
      bounds = b;
    },
  };
}

const orbitOf = (pane: PaneView) => {
  const s = pane.navigator.state;
  if (s?.kind !== 'orbit') throw new Error('orbit でない');
  return s.orbit;
};

const PERSPECTIVE_FREE: PaneView3dSetting = { ...DEFAULT_PANE_VIEW, projection: 'perspective', nav: 'firstPerson', viewLock: 'none' };

describe('UT-6532 PaneView.setState のサイドの固定と setLockCenter', () => {
  it('既定の設定と北向きで、仰角 0・方位 90・注視点がサイトの箱の中心のオービットになり、平行投影のカメラで描く', () => {
    const { pane } = harness();
    pane.setState(DEFAULT_PANE_VIEW, 'north');
    const o = orbitOf(pane);
    expect(o.pitch).toBe(0);
    expect(o.yaw).toBe(90);
    expect(o.target).toEqual([10, 5, 2]);
    // 距離はサイトの箱を収める距離(ペインの aspect 2)の物が透視と同じ見かけになる縮尺の距離(ペインの高さ 200 px)。
    expect(o.distance).toBeCloseTo(orthoDistanceMatching(o.fov, fitView(SITE, 2, o.fov).distance, 200), 6);
    expect(pane.navigator.viewLock).toBe('side');
    expect(pane.activeCamera).toBe(pane.orthoCamera);
    expect(pane.activeCamera).toBeInstanceOf(OrthographicCamera);
    expect(pane.cloudCamera?.orthoMpp).toBeGreaterThan(0);
  });

  it('setLockCenter((5, 5, 1)) は距離と方位と仰角を保って注視点だけを移し、null でサイトの箱の中心へ戻す', () => {
    const { pane } = harness();
    pane.setState(DEFAULT_PANE_VIEW, 'north');
    const before = orbitOf(pane);
    pane.setLockCenter([5, 5, 1]);
    const after = orbitOf(pane);
    expect(after.target).toEqual([5, 5, 1]);
    expect(after.distance).toBe(before.distance);
    expect(after.yaw).toBe(before.yaw);
    expect(after.pitch).toBe(0);
    pane.setLockCenter(null);
    expect(orbitOf(pane).target).toEqual([10, 5, 2]);
  });

  it('向きを替えると方位が向きの方位になり(南 270・東 0・西 180)、距離は保つ', () => {
    const { pane } = harness();
    pane.setState(DEFAULT_PANE_VIEW, 'north');
    const d = orbitOf(pane).distance;
    pane.setState(DEFAULT_PANE_VIEW, 'south');
    expect(orbitOf(pane).yaw).toBe(270);
    expect(orbitOf(pane).distance).toBeCloseTo(d, 9);
    pane.setState(DEFAULT_PANE_VIEW, 'east');
    expect(orbitOf(pane).yaw).toBe(0);
    pane.setState(DEFAULT_PANE_VIEW, 'west');
    expect(orbitOf(pane).yaw).toBe(180);
  });

  it('サイトの箱がまだ無ければ視点を置かず、届いた後の syncSize で収める。syncSize は透視の aspect をペインに合わせる', () => {
    const h = harness({ bounds: null });
    h.pane.setState(DEFAULT_PANE_VIEW, 'north');
    expect(h.pane.cloudCamera).toBeNull();
    expect(h.pane.lodView(300, null)).toBeNull();
    h.setBounds(SITE);
    h.pane.syncSize();
    expect(orbitOf(h.pane).target).toEqual([10, 5, 2]);
    expect(h.pane.camera.aspect).toBe(2);
    expect(h.changed).toHaveBeenCalled();
  });

  it('トップの固定は真下を向く一人称、ボトムは真上を向く一人称', () => {
    const { pane } = harness();
    pane.setState({ ...DEFAULT_PANE_VIEW, viewLock: 'top' }, 'north');
    expect(pane.navigator.state?.kind).toBe('firstPerson');
    expect(pane.cloudCamera?.pitch).toBe(-89.9);
    expect(pane.cloudCamera?.position[0]).toBeCloseTo(10, 9);
    expect(pane.cloudCamera?.position[1]).toBeCloseTo(5, 9);
    pane.setState({ ...DEFAULT_PANE_VIEW, viewLock: 'bottom' }, 'north');
    expect(pane.cloudCamera?.pitch).toBe(89.9);
  });
});

describe('UT-6533 PaneView.setState の透視・一人称・固定なし', () => {
  it('UT-6532 の後に透視・一人称・固定なしへ替えると、透視のカメラで一人称・固定なしになり、視点の向きは保つ', () => {
    const { pane } = harness();
    pane.setState(DEFAULT_PANE_VIEW, 'north');
    const yaw = pane.cloudCamera!.yaw;
    pane.setState(PERSPECTIVE_FREE, 'north');
    expect(pane.activeCamera).toBe(pane.camera);
    expect(pane.activeCamera).toBeInstanceOf(PerspectiveCamera);
    expect(pane.navigator.state?.kind).toBe('firstPerson');
    expect(pane.navigator.viewLock).toBe('none');
    expect(pane.cloudCamera?.orthoMpp).toBeUndefined();
    expect(pane.cloudCamera?.yaw).toBe(yaw);
    expect(pane.cloudCamera?.pitch).toBe(0);
  });

  it('固定なしでオービットへ替えると視点を動かさずにオービットになり、平行投影へ戻すと平行投影のカメラになる', () => {
    const { pane } = harness();
    pane.setState(PERSPECTIVE_FREE, 'north');
    const pos = pane.cloudCamera!.position;
    pane.setState({ ...PERSPECTIVE_FREE, nav: 'orbit' }, 'north');
    expect(pane.navigator.state?.kind).toBe('orbit');
    for (let i = 0; i < 3; i++) expect(pane.cloudCamera!.position[i]).toBeCloseTo(pos[i]!, 6);
    pane.setState({ ...PERSPECTIVE_FREE, nav: 'orbit', projection: 'ortho' }, 'north');
    expect(pane.activeCamera).toBe(pane.orthoCamera);
    expect(pane.orthoCamera.top - pane.orthoCamera.bottom).toBeCloseTo(pane.cloudCamera!.orthoMpp! * 200, 6);
    // 固定の無いオービットは IVION と同じ初めの縮尺(距離 20 m ÷ 300)で平行投影へ入る
    expect(orbitOf(pane).distance).toBeCloseTo(20, 9);
    expect(pane.cloudCamera!.orthoMpp).toBeCloseTo(1 / 15, 12);
    expect((pane.orthoCamera.right - pane.orthoCamera.left) / (pane.orthoCamera.top - pane.orthoCamera.bottom)).toBeCloseTo(2, 6);
  });
});

describe('UT-6534 PaneView.fit と orient', () => {
  it('固定なし・オービットで orient(top) は仰角 −89.9 にして真', () => {
    const { pane } = harness();
    pane.setState({ ...DEFAULT_PANE_VIEW, viewLock: 'none' }, 'north');
    expect(pane.orient('top')).toBe(true);
    expect(pane.cloudCamera?.pitch).toBe(-89.9);
    expect(orbitOf(pane).target).toEqual([10, 5, 2]);
  });

  it('サイドの固定の間は orient(top) が偽で視点が変わらない', () => {
    const { pane } = harness();
    pane.setState(DEFAULT_PANE_VIEW, 'north');
    const before = pane.cloudCamera;
    expect(pane.orient('top')).toBe(false);
    expect(pane.cloudCamera).toBe(before);
  });

  it('fit はサイトの箱を収め、サイドの固定の間は今の方位と仰角 0 のまま収める距離へ戻す', () => {
    const { pane } = harness();
    pane.setState(DEFAULT_PANE_VIEW, 'north');
    pane.navigator.setOrbit({ ...orbitOf(pane), yaw: 30, distance: 3 }, false);
    expect(pane.fit()).toBe(true);
    const o = orbitOf(pane);
    expect(o.yaw).toBe(30);
    expect(o.pitch).toBe(0);
    expect(o.distance).toBeCloseTo(orthoDistanceMatching(o.fov, fitView(SITE, 2, o.fov).distance, 200), 6);
  });

  it('固定なしの一人称の fit はサイトの箱を収める初期の視点、サイトの箱が無ければ偽', () => {
    const h = harness();
    h.pane.setState(PERSPECTIVE_FREE, 'north');
    h.pane.navigator.set({ position: [100, 100, 100], yaw: 0, pitch: 0, fov: 60 });
    expect(h.pane.fit()).toBe(true);
    expect(h.pane.cloudCamera?.position).toEqual(fitView(SITE, 2).camera.position);
    h.setBounds(null);
    expect(h.pane.fit()).toBe(false);
  });
});

describe('UT-6535 PaneView のパノラマの表示', () => {
  const PANO = { imageId: 7, position: [3, 4, 1.5] as Vec3 };

  it('openPano は撮影位置にカメラを置いてナビゲータを止め、look で方位、zoomFov で画角が変わり(下限 30°。プライマリの PANO_FOV_MIN と同じ)、closePano で点群の一人称へ戻る', () => {
    const { pane } = harness();
    pane.setState(PERSPECTIVE_FREE, 'north');
    pane.openPano(PANO);
    expect(pane.panoOn).toBe(true);
    expect(pane.panoId).toBe(7);
    expect(pane.cloudCamera?.position).toEqual([3, 4, 1.5]);
    expect(pane.camera.position.toArray()).toEqual([3, 4, 1.5]);
    expect(pane.activeCamera).toBe(pane.camera);
    expect(pane.navigator.viewLock).toBe('none');
    const yaw = pane.cloudCamera!.yaw;
    pane.look(100, 0, 400);
    expect(pane.cloudCamera!.yaw).toBeCloseTo((yaw + 25) % 360, 9);
    expect(pane.cloudCamera?.position).toEqual([3, 4, 1.5]);
    const fov = pane.cloudCamera!.fov;
    pane.zoomFov(-300);
    expect(pane.cloudCamera!.fov).toBeLessThan(fov);
    pane.zoomFov(-100_000);
    expect(pane.cloudCamera!.fov).toBe(PANE_PANO_FOV.min);
    expect(PANE_PANO_FOV.min).toBe(30);
    pane.closePano();
    expect(pane.panoOn).toBe(false);
    expect(pane.panoId).toBeNull();
    expect(pane.navigator.state?.kind).toBe('firstPerson');
    expect(pane.cloudCamera?.position).toEqual([3, 4, 1.5]);
    // 画角は入る前の点群の画角へ戻す。
    expect(pane.cloudCamera?.fov).toBe(fov);
  });

  it('パノラマの表示の間は orient を受けず、setState は覚えるだけで閉じたときに当てる(既定の設定ならサイドの固定へ)', () => {
    const { pane } = harness();
    pane.setState(PERSPECTIVE_FREE, 'north');
    pane.openPano(PANO, { yaw: 45, pitch: 10 });
    expect(pane.cloudCamera?.yaw).toBe(45);
    expect(pane.cloudCamera?.pitch).toBe(10);
    expect(pane.orient('top')).toBe(false);
    pane.setState(DEFAULT_PANE_VIEW, 'east');
    expect(pane.navigator.viewLock).toBe('none');
    expect(pane.activeCamera).toBe(pane.camera);
    pane.closePano();
    expect(pane.navigator.viewLock).toBe('side');
    expect(orbitOf(pane).yaw).toBe(0);
    expect(orbitOf(pane).pitch).toBe(0);
    expect(pane.activeCamera).toBe(pane.orthoCamera);
  });
});

describe('UT-6536 PaneView.lodView', () => {
  it('点群の表示の間は今のカメラと高さとクロップを返し、パノラマの表示の間は null', () => {
    const { pane } = harness();
    pane.setState(DEFAULT_PANE_VIEW, 'north');
    expect(pane.lodView(300, null)).toEqual({ camera: pane.activeCamera, height: 300, crop: null });
    expect(pane.lodView(300, null)?.camera).toBe(pane.orthoCamera);
    expect(pane.lodView(300, undefined)).toEqual({ camera: pane.orthoCamera, height: 300 });
    // ペインごとの表示設定の limits と上限(budget)はあるときだけ載せる(詳細設計 §47.6)。
    expect(pane.lodView(300, null, { maxDepth: 8, minNodePixels: 50 }, 4_000_000)).toEqual({ camera: pane.orthoCamera, height: 300, crop: null, limits: { maxDepth: 8, minNodePixels: 50 }, budget: 4_000_000 });
    pane.openPano({ imageId: 1, position: [1, 1, 1] });
    expect(pane.lodView(300, null)).toBeNull();
    pane.closePano();
    pane.dispose();
    expect(pane.lodView(300, null)).toBeNull();
  });
});

describe('UT-6541 PaneView.fitBox は今の向きのまま箱(クロップの箱があればその箱)の 8 頂点を収め、種類を変えない(詳細設計 §5.6.1)', () => {
  const cam = { position: [50, 50, 50] as Vec3, yaw: 25, pitch: -30, fov: 60 };
  it('a. 一人称でサイトの箱 b. 一人称でクロップの箱 c. 平行投影のオービット d. サイドの固定 e. 視点が無い・パノラマの表示', () => {
    const a = harness();
    a.pane.setState(PERSPECTIVE_FREE, 'north');
    a.pane.navigator.set(cam);
    expect(a.pane.fitBox(null)).toBe(true);
    expect(a.pane.navigator.state?.kind).toBe('firstPerson');
    expect(a.pane.cloudCamera?.position).toEqual(fitBoxView(boxCorners(SITE), cam, 2, null).camera.position);

    const crop = { center: [5, 5, 1] as Vec3, size: [2, 2, 2] as Vec3, yaw: 0.3 };
    expect(a.pane.fitBox(crop)).toBe(true);
    expect(a.pane.cloudCamera?.position).toEqual(fitBoxView(cropCorners(crop), cam, 2, null).camera.position);

    const c = harness();
    c.pane.setState({ ...DEFAULT_PANE_VIEW, viewLock: 'none' }, 'north');
    c.pane.navigator.setOrbit({ target: [0, 0, 0], distance: 3, yaw: 25, pitch: -30, fov: 60 }, false);
    expect(c.pane.fitBox(null)).toBe(true);
    const o = orbitOf(c.pane);
    expect(o.target).toEqual([10, 5, 2]);
    expect([o.yaw, o.pitch]).toEqual([25, -30]);
    expect(c.pane.cloudCamera?.orthoMpp).toBeCloseTo(fitBoxView(boxCorners(SITE), cam, 2, 200).orthoMpp!, 9);

    const d = harness();
    d.pane.setState(DEFAULT_PANE_VIEW, 'north');
    expect(d.pane.fitBox(null)).toBe(true);
    const side = orbitOf(d.pane);
    expect(side.pitch).toBe(0);
    expect(side.target).toEqual([10, 5, 2]);
    expect(d.pane.cloudCamera?.orthoMpp).toBeCloseTo(fitBoxView(boxCorners(SITE), { ...cam, yaw: side.yaw, pitch: 0 }, 2, 200).orthoMpp!, 9);

    const e = harness();
    expect(e.pane.fitBox(null)).toBe(false);
    a.pane.openPano({ imageId: 1, position: [1, 1, 1] });
    expect(a.pane.fitBox(null)).toBe(false);
  });
});

describe('UT-8620 副ペイン: バードは渡した中心で仰角 −45° に置き、飛ぶ操作で解けると lockChanged(none) を 1 回知らせて設定の nav へ戻り、1 mm 以下は解かず、固定なしの flyTo はカメラの種類と投影を変えず、移動のキーは固定の間に受けない', () => {
  const lockHarness = () => {
    const locks: ViewLock[] = [];
    return { ...harness({ lockChanged: (l) => locks.push(l) }), locks };
  };
  const shifted = (cam: CloudCamera, d: readonly [number, number, number]): CloudCamera => ({ ...cam, position: [cam.position[0] + d[0], cam.position[1] + d[1], cam.position[2] + d[2]] });
  it('a. バードと setLockCenter', () => {
    const { pane } = lockHarness();
    pane.setState({ ...DEFAULT_PANE_VIEW, viewLock: 'bird' }, 'north');
    pane.setLockCenter([4, 4, 4]);
    const o = orbitOf(pane);
    expect(o.target).toEqual([4, 4, 4]);
    expect(o.pitch).toBe(-45);
    expect('pitchMax' in o).toBe(false);
  });
  it('b. 一人称の種類の side c. オービットの種類の bird で解ける', () => {
    for (const [nav, lock, kind] of [['firstPerson', 'side', 'firstPerson'], ['orbit', 'bird', 'orbit']] as const) {
      const { pane, locks } = lockHarness();
      pane.setState({ ...DEFAULT_PANE_VIEW, nav, viewLock: lock }, 'north');
      pane.navigator.flyTo(shifted(pane.cloudCamera!, [5, 0, 0]));
      expect(locks, lock).toEqual(['none']);
      expect(pane.navigator.viewLock, lock).toBe('none');
      expect(pane.navigator.state?.kind, lock).toBe(kind);
      expect(pane.activeCamera, lock).toBe(pane.orthoCamera);
    }
  });
  it('d. 1 mm 以下 e. 固定なしの flyTo f. 移動のキー', () => {
    const d = lockHarness();
    d.pane.setState({ ...DEFAULT_PANE_VIEW, viewLock: 'side' }, 'north');
    const cam = d.pane.cloudCamera!;
    d.pane.navigator.flyTo(shifted(cam, [0.001, 0, 0]));
    expect(d.locks).toEqual([]);
    expect(d.pane.navigator.viewLock).toBe('side');
    expect(d.pane.cloudCamera).toBe(cam);

    const e = lockHarness();
    e.pane.setState({ ...DEFAULT_PANE_VIEW, viewLock: 'none', nav: 'orbit', projection: 'ortho' }, 'north');
    e.pane.navigator.flyTo(shifted(e.pane.cloudCamera!, [5, 0, 0]));
    expect(e.locks).toEqual([]);
    expect(e.pane.navigator.state?.kind).toBe('orbit');
    expect(e.pane.activeCamera).toBe(e.pane.orthoCamera);

    const f = lockHarness();
    f.pane.setState({ ...DEFAULT_PANE_VIEW, viewLock: 'bird' }, 'north');
    const before = f.pane.cloudCamera;
    expect(f.pane.navigator.keydown({ code: 'KeyW', shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: () => undefined, target: null })).toBe(false);
    expect(f.pane.cloudCamera).toBe(before);
  });
});

describe('UT-8629 副ペインの setLockCenter はサイド・バードの固定でない間・パノラマの表示の間は中心を覚えるだけで視点を動かさず、透視のサイド・バードは距離を 0.5 m〜オービットの距離の上限に挟む', () => {
  it('a. 固定なし b. パノラマの表示の間 c. 透視のバード', () => {
    const a = harness();
    a.pane.setState(PERSPECTIVE_FREE, 'north');
    const cam = a.pane.cloudCamera;
    a.pane.setLockCenter([1, 1, 1]);
    expect(a.pane.cloudCamera).toBe(cam);
    // 中心は覚えていて、固定に入ると使う。
    a.pane.setState({ ...PERSPECTIVE_FREE, viewLock: 'bird', nav: 'orbit' }, 'north');
    expect(orbitOf(a.pane).target).toEqual([1, 1, 1]);

    const b = harness();
    b.pane.setState({ ...DEFAULT_PANE_VIEW, viewLock: 'bird' }, 'north');
    b.pane.openPano({ imageId: 7, position: [2, 2, 1.5] });
    // パノラマの表示の間はナビゲータの固定が none になるので、口から直に固定を置いても setLockCenter は視点を動かさない。
    b.pane.navigator.setViewLock('bird');
    const pcam = b.pane.cloudCamera;
    b.pane.setLockCenter([3, 3, 3]);
    expect(b.pane.cloudCamera).toBe(pcam);

    const c = harness();
    c.pane.setState({ ...PERSPECTIVE_FREE, viewLock: 'bird', nav: 'orbit' }, 'north');
    const o = orbitOf(c.pane);
    expect(c.pane.activeCamera).toBe(c.pane.camera);
    expect(o.pitch).toBe(-45);
    expect(o.distance).toBeGreaterThanOrEqual(0.5);
    expect(o.distance).toBeLessThanOrEqual(orbitMaxDistance(SITE, 2));
    expect(c.pane.cloudCamera?.orthoMpp).toBeUndefined();
  });
});
