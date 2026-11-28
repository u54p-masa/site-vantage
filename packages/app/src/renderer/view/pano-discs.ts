// 3D 表示のパノラマの印(詳細設計 §21.4.13、機能設計 §20.5.9)。mmview2 の高さ別表示のパノラマのグルーピングの印を写す
// (height-markers.service.ts の createGroupMarker・showSubMarkersFor・createSubMarkerSphere / Icon / Line・getCameraIconTexture)。
// グループの円盤(白・半径 0.4 m)を床の z + 0.01 m に置き、ホバーしたグループにだけ帯ごとのサブマーカー(帯の色の小さい円盤)を扇状に出し、
// サブマーカーごとに撮影位置へ半透明の球・カメラのアイコン・グループの円盤の面までの垂線を出す。既定は深度を見ない(遮られても描く)。
// パノラマの表示で遮蔽 ON の間だけ setDepthTest(true) で全部の材質の depthTest を入れ、奥行きの球(pano-depth-sphere.ts)の深度で画素ごとに隠す(詳細設計 §21.4.16)。
// 描くたびに円盤の画面の半径が 4 px を下回らないよう、グループの円盤とその上のサブマーカーを拡大する。
// 印は点群と別の重ねの canvas(mark-overlay.ts)のシーンに置く。three の配線なので単体試験のカバレッジに数えない(式は pano-groups.ts・height-band.ts)。
import { CanvasTexture, Color, CylinderGeometry, Group, Mesh, MeshBasicMaterial, type OrthographicCamera, type PerspectiveCamera, type Scene, SphereGeometry, Sprite, SpriteMaterial } from 'three';
import { DISC_LIFT_M, DISC_RADIUS_M, HEIGHT_COLORS, type ScreenDisc, discScale, metersPerPxAt } from './height-band.ts';
import { GROUP_THICKNESS_M, type MarkPano, type PanoGroup, lineSpan, subAngle, subCenter, subEntries, subLayout } from './pano-groups.ts';

/** mmview2 の値: グループの円盤 白・通常 0.5 / ホバー 0.7、サブマーカー 0.9・ホバーで白、球 0.35 / 0.65、垂線 0.6 / 1.0。 */
export const MARK_STYLE = {
  groupColor: '#FFFFFF',
  groupOpacity: 0.5,
  groupHoverOpacity: 0.7,
  subOpacity: 0.9,
  subHoverColor: '#FFFFFF',
  sphereOpacity: 0.35,
  sphereHoverOpacity: 0.65,
  lineOpacity: 0.6,
  lineHoverOpacity: 1.0,
} as const;
/** mmview2 と同じ並び: 垂線 0.3 < 球 0.5 < アイコン 0.6 < グループの円盤 1 < サブマーカー 100。 */
export const MARK_ORDER = { line: 0.3, sphere: 0.5, icon: 0.6, group: 1, sub: 100 } as const;
const TEXTURE_SIZE = 128;

/** mmview2 の getCameraIconTexture と同じ線画(白。SpriteMaterial.color で帯の色にする)。 */
function cameraIconTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(TEXTURE_SIZE / 24, TEXTURE_SIZE / 24);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(new Path2D('M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z'));
  ctx.beginPath();
  ctx.arc(12, 13, 4, 0, Math.PI * 2);
  ctx.stroke();
  const texture = new CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

const decor = { transparent: true, depthTest: false, depthWrite: false } as const;

interface GroupEntry {
  readonly group: PanoGroup;
  readonly mesh: Mesh<CylinderGeometry, MeshBasicMaterial>;
}

/** 展開したサブマーカー 1 つ(円盤と飾り)。 */
interface SubEntry {
  readonly pano: MarkPano;
  readonly color: Color;
  readonly disc: Mesh<CylinderGeometry, MeshBasicMaterial>;
  readonly sphere: Mesh<SphereGeometry, MeshBasicMaterial>;
  readonly icon: Sprite;
  readonly line: Mesh<CylinderGeometry, MeshBasicMaterial>;
  /** グループの中心から見たサブマーカーの中心の向きの x・y(拡大の前の m)。 */
  readonly dx: number;
  readonly dy: number;
}

/** ホバーの的: グループの円盤(base の画像 ID)かサブマーカー(そのパノラマの画像 ID)。 */
export interface MarkTarget {
  readonly kind: 'group' | 'sub';
  readonly imageId: number;
}

export class PanoDiscs {
  readonly group = new Group();
  readonly #geometry = new CylinderGeometry(DISC_RADIUS_M, DISC_RADIUS_M, GROUP_THICKNESS_M, 32);
  readonly #iconTexture = cameraIconTexture();
  #entries: GroupEntry[] = [];
  #visible = true;
  /** 展開しているグループ(base の画像 ID)と、ホバーしているサブマーカーの画像 ID。 */
  #expanded: GroupEntry | null = null;
  #subs: SubEntry[] = [];
  #hoverSub: number | null = null;
  #layout = subLayout(1, DISC_RADIUS_M);
  /** 材質の深度の比較(パノラマの表示で遮蔽 ON の間だけ真)。 */
  #depthTest = false;

  constructor(scene: Scene) {
    this.group.name = 'pano-marks';
    scene.add(this.group);
  }

  /** グループの列。visible が偽なら描かずに当たりだけに使う。 */
  setGroups(groups: readonly PanoGroup[], visible = true): void {
    const expandedId = this.#expanded?.group.base.imageId ?? null;
    const hoverSub = this.#hoverSub;
    this.#collapse();
    for (const e of this.#entries) {
      e.mesh.removeFromParent();
      e.mesh.material.dispose();
    }
    this.#visible = visible;
    this.#entries = groups.map((group) => {
      const mesh = new Mesh(this.#geometry, new MeshBasicMaterial({ ...decor, depthTest: this.#depthTest, color: MARK_STYLE.groupColor, opacity: MARK_STYLE.groupOpacity }));
      // 円柱の軸(y)をサイトの z へ向けて水平の円盤にする。
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(group.base.camera[0], group.base.camera[1], group.base.floorZ + DISC_LIFT_M);
      mesh.renderOrder = MARK_ORDER.group;
      mesh.frustumCulled = false;
      mesh.visible = visible;
      this.group.add(mesh);
      return { group, mesh };
    });
    const again = this.#entries.find((e) => e.group.base.imageId === expandedId);
    if (again !== undefined) {
      this.#expand(again);
      this.#setHoverSub(this.#subs.some((s) => s.pano.imageId === hoverSub) ? hoverSub : null);
    }
  }

  /** 描いているか(setGroups の visible)。 */
  get visible(): boolean {
    return this.#visible;
  }

  /** グループの円盤を描くかを後から替える(副ペインがプライマリで隠した印を描く間だけ出す。詳細設計 §58.7)。 */
  setVisible(on: boolean): void {
    if (on === this.#visible) return;
    this.#visible = on;
    for (const e of this.#entries) e.mesh.visible = on;
  }

  /** 全部の材質の深度の比較を入れ切りする(後から作るサブマーカーにも当てる。depthWrite は偽のまま)。 */
  setDepthTest(on: boolean): void {
    if (on === this.#depthTest) return;
    this.#depthTest = on;
    for (const e of this.#entries) e.mesh.material.depthTest = on;
    for (const s of this.#subs) for (const m of [s.disc.material, s.sphere.material, s.icon.material, s.line.material]) m.depthTest = on;
  }

  get count(): number {
    return this.#entries.length;
  }

  /** ホバーの的を当てる(null で畳む)。サブマーカーは展開中のグループのものだけ。変われば真。 */
  setHover(target: MarkTarget | null): boolean {
    const before = `${this.#expanded?.group.base.imageId ?? ''}/${this.#hoverSub ?? ''}`;
    if (target === null) this.#collapse();
    else if (target.kind === 'group') {
      const e = this.#entries.find((x) => x.group.base.imageId === target.imageId);
      if (e === undefined) this.#collapse();
      else {
        if (e !== this.#expanded) this.#expand(e);
        this.#setHoverSub(null);
      }
    } else if (this.#subs.some((s) => s.pano.imageId === target.imageId)) this.#setHoverSub(target.imageId);
    else this.#collapse();
    return before !== `${this.#expanded?.group.base.imageId ?? ''}/${this.#hoverSub ?? ''}`;
  }

  /** 見えている画素の当たりに描く円盤(グループの円盤とサブマーカーの円盤)と、ID ごとの的(詳細設計 §21.4.17)。 */
  pickItems(): { readonly items: { readonly mesh: Mesh; readonly id: number }[]; readonly targets: readonly MarkTarget[] } {
    const targets: MarkTarget[] = [];
    const items: { mesh: Mesh; id: number }[] = [];
    for (const e of this.#entries) {
      items.push({ mesh: e.mesh, id: targets.length });
      targets.push({ kind: 'group', imageId: e.group.base.imageId });
    }
    for (const s of this.#subs) {
      items.push({ mesh: s.disc, id: targets.length });
      targets.push({ kind: 'sub', imageId: s.pano.imageId });
    }
    return { items, targets };
  }

  /** 展開しているグループ(無ければ null)。 */
  get expanded(): PanoGroup | null {
    return this.#expanded?.group ?? null;
  }

  get hoverSub(): number | null {
    return this.#hoverSub;
  }

  /** 出している飾り(球・アイコン・垂線)の組の数(試験の口)。 */
  get decorCount(): number {
    return this.#visible ? this.#subs.length : 0;
  }

  /** 試験の口: 展開中のサブマーカーの飾りの位置(球・アイコン)と色。 */
  decorProbe(): { imageId: number; sphere: number[]; icon: number[]; disc: number[]; color: string }[] {
    return this.#subs.map((s) => ({ imageId: s.pano.imageId, sphere: s.sphere.position.toArray(), icon: s.icon.position.toArray(), disc: s.disc.position.toArray(), color: `#${s.color.getHexString()}` }));
  }

  #expand(e: GroupEntry): void {
    this.#collapse();
    this.#expanded = e;
    e.mesh.material.opacity = MARK_STYLE.groupHoverOpacity;
    const entries = subEntries(e.group);
    const n = entries.length;
    const L = subLayout(n, DISC_RADIUS_M);
    this.#layout = L;
    const planeZ = e.mesh.position.z;
    this.#subs = entries.map((pano, i) => {
      const color = new Color(HEIGHT_COLORS[pano.band]);
      const [sx, sy] = subCenter(0, 0, L.orbit, subAngle(i, n));
      const disc = new Mesh(new CylinderGeometry(L.radius, L.radius, L.thickness, 16), new MeshBasicMaterial({ ...decor, depthTest: this.#depthTest, color, opacity: MARK_STYLE.subOpacity }));
      disc.rotation.x = Math.PI / 2;
      disc.renderOrder = MARK_ORDER.sub;
      const [cx, cy, cz] = pano.camera;
      const sphere = new Mesh(new SphereGeometry(L.sphereRadius, 24, 16), new MeshBasicMaterial({ ...decor, depthTest: this.#depthTest, color, opacity: MARK_STYLE.sphereOpacity }));
      sphere.position.set(cx, cy, cz);
      sphere.renderOrder = MARK_ORDER.sphere;
      const icon = new Sprite(new SpriteMaterial({ ...decor, depthTest: this.#depthTest, map: this.#iconTexture, color }));
      icon.scale.set(L.iconSize, L.iconSize, 1);
      // mmview2 と同じく球と同じ撮影位置に置く。
      icon.position.set(cx, cy, cz);
      icon.renderOrder = MARK_ORDER.icon;
      const span = lineSpan(cz, planeZ, L.sphereRadius);
      const length = Math.abs(span.to - span.from);
      const line = new Mesh(new CylinderGeometry(L.lineRadius, L.lineRadius, length, 8), new MeshBasicMaterial({ ...decor, depthTest: this.#depthTest, color, opacity: MARK_STYLE.lineOpacity }));
      line.rotation.x = Math.PI / 2;
      line.position.set(cx, cy, (span.from + span.to) / 2);
      line.renderOrder = MARK_ORDER.line;
      for (const o of [disc, sphere, icon, line]) {
        o.frustumCulled = false;
        o.visible = this.#visible;
        this.group.add(o);
      }
      return { pano, color, disc, sphere, icon, line, dx: sx, dy: sy };
    });
    this.#placeSubs();
  }

  #collapse(): void {
    if (this.#expanded !== null) this.#expanded.mesh.material.opacity = MARK_STYLE.groupOpacity;
    this.#expanded = null;
    this.#hoverSub = null;
    for (const s of this.#subs) {
      for (const m of [s.disc, s.sphere, s.line]) {
        m.removeFromParent();
        m.geometry.dispose();
        m.material.dispose();
      }
      // Sprite の geometry は three の共有なので捨てない(mmview2 の disposeSubMarkerObject と同じ)。
      s.icon.removeFromParent();
      s.icon.material.dispose();
    }
    this.#subs = [];
  }

  #setHoverSub(imageId: number | null): void {
    this.#hoverSub = imageId;
    for (const s of this.#subs) {
      const on = s.pano.imageId === imageId;
      s.disc.material.color.set(on ? MARK_STYLE.subHoverColor : s.color);
      // mmview2 は球に帯の色の emissive を足して光らせる。MeshBasicMaterial には emissive が無いので白へ半分寄せて明るくする。
      s.sphere.material.color.copy(s.color);
      if (on) s.sphere.material.color.lerp(new Color('#FFFFFF'), 0.5);
      s.sphere.material.opacity = on ? MARK_STYLE.sphereHoverOpacity : MARK_STYLE.sphereOpacity;
      s.line.material.opacity = on ? MARK_STYLE.lineHoverOpacity : MARK_STYLE.lineOpacity;
    }
  }

  /** サブマーカーをグループの円盤の拡大に合わせて置く(半径・軌道・高さを同じ倍率で)。 */
  #placeSubs(): void {
    const e = this.#expanded;
    if (e === null) return;
    const s = e.mesh.scale.x;
    const p = e.mesh.position;
    for (const sub of this.#subs) {
      sub.disc.scale.set(s, 1, s);
      sub.disc.position.set(p.x + sub.dx * s, p.y + sub.dy * s, p.z + this.#layout.lift);
    }
  }

  /** 描く前に、画面の半径が最小の px を下回らないよう円盤を拡大する。 */
  update(camera: PerspectiveCamera | OrthographicCamera, heightPx: number): void {
    const persp = (camera as PerspectiveCamera).isPerspectiveCamera === true;
    // 平行投影は 1 px の長さが奥行きによらない(詳細設計 §53.9)。
    const orthoMpp = persp ? 0 : orthoMetersPerPx(camera as OrthographicCamera, heightPx);
    for (const e of this.#entries) {
      const s = discScale(persp ? metersPerPxAt(camera.position.distanceTo(e.mesh.position), (camera as PerspectiveCamera).fov, heightPx) : orthoMpp);
      e.mesh.scale.set(s, 1, s);
    }
    this.#placeSubs();
  }

  /** 画面に写したグループの円盤(imageId は base。中心・半径・奥行き。近平面より手前は除く)。 */
  screenGroups(camera: PerspectiveCamera | OrthographicCamera, width: number, height: number): ScreenDisc[] {
    return project(
      camera,
      width,
      height,
      this.#entries.map((e) => ({ imageId: e.group.base.imageId, x: e.mesh.position.x, y: e.mesh.position.y, z: e.mesh.position.z, radius: DISC_RADIUS_M })),
    );
  }

  /** 画面に写した展開中のサブマーカー(imageId はそのパノラマ)。 */
  screenSubs(camera: PerspectiveCamera | OrthographicCamera, width: number, height: number): ScreenDisc[] {
    return project(
      camera,
      width,
      height,
      this.#subs.map((s) => ({ imageId: s.pano.imageId, x: s.disc.position.x, y: s.disc.position.y, z: s.disc.position.z, radius: this.#layout.radius, scale: s.disc.scale.x })),
    );
  }

  dispose(): void {
    this.setGroups([]);
    this.group.removeFromParent();
    this.#geometry.dispose();
    this.#iconTexture.dispose();
  }
}

/** 平行投影の 1 px の長さ(m)。 */
function orthoMetersPerPx(camera: OrthographicCamera, heightPx: number): number {
  return (camera.top - camera.bottom) / camera.zoom / Math.max(1, heightPx);
}

/** 位置と実寸の半径を画面へ写す。scale があればその倍率、無ければ discScale で最小の px を当てる。平行投影は x・y を半幅・半高で割る(詳細設計 §53.9)。 */
function project(camera: PerspectiveCamera | OrthographicCamera, width: number, height: number, items: readonly { imageId: number; x: number; y: number; z: number; radius: number; scale?: number }[]): ScreenDisc[] {
  camera.updateMatrixWorld();
  const e = camera.matrixWorldInverse.elements;
  const persp = (camera as PerspectiveCamera).isPerspectiveCamera === true;
  const f = persp ? 1 / Math.tan(((camera as PerspectiveCamera).fov * Math.PI) / 360) : 0;
  const ortho = camera as OrthographicCamera;
  const orthoMpp = persp ? 0 : orthoMetersPerPx(ortho, height);
  const out: ScreenDisc[] = [];
  for (const p of items) {
    const vx = e[0]! * p.x + e[4]! * p.y + e[8]! * p.z + e[12]!;
    const vy = e[1]! * p.x + e[5]! * p.y + e[9]! * p.z + e[13]!;
    const vz = e[2]! * p.x + e[6]! * p.y + e[10]! * p.z + e[14]!;
    const depth = -vz;
    if (depth < camera.near) continue;
    const mpp = persp ? metersPerPxAt(depth, (camera as PerspectiveCamera).fov, height) : orthoMpp;
    const r = (p.radius * (p.scale ?? discScale(mpp))) / mpp;
    if (persp) {
      out.push({ imageId: p.imageId, x: ((f * vx) / (camera as PerspectiveCamera).aspect / depth + 1) * (width / 2), y: (1 - (f * vy) / depth) * (height / 2), r, depth });
    } else {
      const cx = (ortho.left + ortho.right) / 2;
      const cy = (ortho.top + ortho.bottom) / 2;
      const halfW = (ortho.right - ortho.left) / 2 / ortho.zoom;
      const halfH = (ortho.top - ortho.bottom) / 2 / ortho.zoom;
      out.push({ imageId: p.imageId, x: ((vx - cx) / halfW + 1) * (width / 2), y: (1 - (vy - cy) / halfH) * (height / 2), r, depth });
    }
  }
  return out;
}
