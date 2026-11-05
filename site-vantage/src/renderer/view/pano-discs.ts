// 3D 表示のパノラマの床の円盤の印(詳細設計 §21.4.12、機能設計 §20.5.8)。mmview2 の高さ別表示の 3D の印の見せ方を写す
// (height-markers.service.ts の createMapMarker の輪のテクスチャの円盤・getCameraIconTexture のカメラのアイコン・実際の位置の球・垂線、renderOrder の並び)。
// 円盤は床の z + 0.01 m に置く半径 0.4 m の水平の円柱で、面を輪(濃い灰の外周 + 帯の色)のテクスチャで描く。深度を見ない(遮られても描く)。
// 描くたびに画面の半径が 4 px を下回らないよう拡大する。ホバーの円盤だけ不透明度を上げ、撮影位置に球とカメラのアイコンを出して円盤まで垂線で結ぶ。
// three の配線なので単体試験のカバレッジに数えない(式は height-band.ts)。
import { CanvasTexture, Color, CylinderGeometry, Group, Mesh, MeshBasicMaterial, type PerspectiveCamera, type Scene, SphereGeometry, Sprite, SpriteMaterial } from 'three';
import type { Vec3 } from './cloud-camera.ts';
import { DISC_LIFT_M, DISC_RADIUS_M, type HeightBand, HEIGHT_COLORS, type ScreenDisc, discScale, metersPerPxAt } from './height-band.ts';
import { MAP_MARKER_HOVER_OPACITY, MAP_MARKER_OPACITY, MARKER_INNER_ALPHA, MARKER_INNER_RATIO, MARKER_RIM_ALPHA, MARKER_RIM_RGB } from './map-marker.ts';

/** 円盤 1 つの入力。 */
export interface DiscDraw {
  readonly imageId: number;
  /** 撮影位置(サイト座標)。 */
  readonly camera: Vec3;
  /** 床の z。 */
  readonly floorZ: number;
  readonly band: HeightBand;
}

const THICKNESS = 0.02;
const SPHERE_RADIUS = 0.16;
const SPHERE_OPACITY = 0.35;
/** mmview2 と同じく球の半径 : アイコンの一辺 = 2 : 1.6(球の中に収まる)。 */
const ICON_SIZE = SPHERE_RADIUS * 0.8;
const LINE_RADIUS = 0.016;
const LINE_OPACITY = 0.6;
/** mmview2 と同じ並び: 垂線 < 球 < アイコン < 円盤。 */
const ORDER = { line: 0.3, sphere: 0.5, icon: 0.6, disc: 2 } as const;
const TEXTURE_SIZE = 128;

function ringTexture(color: string): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d')!;
  const c = TEXTURE_SIZE / 2;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${MARKER_RIM_RGB.join(', ')}, ${MARKER_RIM_ALPHA})`;
  ctx.fill();
  const rgb = new Color(color)
    .toArray()
    .map((v) => Math.round(v * 255))
    .join(', ');
  ctx.beginPath();
  ctx.arc(c, c, c * MARKER_INNER_RATIO, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${rgb}, ${MARKER_INNER_ALPHA})`;
  ctx.fill();
  const texture = new CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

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

interface DiscEntry {
  readonly draw: DiscDraw;
  readonly mesh: Mesh<CylinderGeometry, MeshBasicMaterial>;
}

export class PanoDiscs {
  readonly group = new Group();
  readonly #geometry = new CylinderGeometry(DISC_RADIUS_M, DISC_RADIUS_M, THICKNESS, 32);
  readonly #textures = new Map<HeightBand, CanvasTexture>();
  #entries: DiscEntry[] = [];
  #hover: number | null = null;
  #visible = true;
  /** ホバーの飾り(球・アイコン・垂線)。 */
  readonly #sphere: Mesh<SphereGeometry, MeshBasicMaterial>;
  readonly #icon: Sprite;
  readonly #line: Mesh<CylinderGeometry, MeshBasicMaterial>;
  readonly #iconTexture = cameraIconTexture();

  constructor(scene: Scene) {
    this.group.name = 'pano-discs';
    scene.add(this.group);
    const decor = { transparent: true, depthTest: false, depthWrite: false } as const;
    this.#sphere = new Mesh(new SphereGeometry(SPHERE_RADIUS, 16, 12), new MeshBasicMaterial({ ...decor, opacity: SPHERE_OPACITY }));
    this.#sphere.renderOrder = ORDER.sphere;
    this.#icon = new Sprite(new SpriteMaterial({ ...decor, map: this.#iconTexture }));
    this.#icon.renderOrder = ORDER.icon;
    this.#icon.scale.set(ICON_SIZE, ICON_SIZE, 1);
    this.#line = new Mesh(new CylinderGeometry(LINE_RADIUS, LINE_RADIUS, 1, 8), new MeshBasicMaterial({ ...decor, opacity: LINE_OPACITY }));
    this.#line.renderOrder = ORDER.line;
    for (const o of [this.#sphere, this.#icon, this.#line]) {
      o.visible = false;
      o.frustumCulled = false;
      scene.add(o);
    }
  }

  #texture(band: HeightBand): CanvasTexture {
    let t = this.#textures.get(band);
    if (t === undefined) {
      t = ringTexture(HEIGHT_COLORS[band]);
      this.#textures.set(band, t);
    }
    return t;
  }

  /** 円盤の列。visible が偽なら描かずに当たりだけに使う。 */
  setDiscs(discs: readonly DiscDraw[], visible = true): void {
    for (const e of this.#entries) {
      e.mesh.removeFromParent();
      e.mesh.material.dispose();
    }
    this.#visible = visible;
    this.#entries = discs.map((draw) => {
      const mesh = new Mesh(this.#geometry, new MeshBasicMaterial({ map: this.#texture(draw.band), transparent: true, depthTest: false, depthWrite: false, opacity: MAP_MARKER_OPACITY }));
      // 円柱の軸(y)をサイトの z へ向けて水平の円盤にする。
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(draw.camera[0], draw.camera[1], draw.floorZ + DISC_LIFT_M);
      mesh.renderOrder = ORDER.disc;
      mesh.frustumCulled = false;
      mesh.visible = visible;
      this.group.add(mesh);
      return { draw, mesh };
    });
    if (this.#hover !== null && !discs.some((d) => d.imageId === this.#hover)) this.#hover = null;
    this.#applyHover();
  }

  get count(): number {
    return this.#entries.length;
  }

  /** ホバーの円盤(無ければ null)。変われば真。 */
  setHover(imageId: number | null): boolean {
    const id = imageId !== null && this.#entries.some((e) => e.draw.imageId === imageId) ? imageId : null;
    if (id === this.#hover) return false;
    this.#hover = id;
    this.#applyHover();
    return true;
  }

  get hover(): number | null {
    return this.#hover;
  }

  /** 飾りを出しているか(試験の口)。 */
  get decorShown(): boolean {
    return this.#sphere.visible;
  }

  #applyHover(): void {
    let hovered: DiscEntry | null = null;
    for (const e of this.#entries) {
      const on = e.draw.imageId === this.#hover;
      e.mesh.material.opacity = on ? MAP_MARKER_HOVER_OPACITY : MAP_MARKER_OPACITY;
      if (on) hovered = e;
    }
    const show = hovered !== null && this.#visible;
    this.#sphere.visible = this.#icon.visible = this.#line.visible = show;
    if (hovered === null || !show) return;
    const { camera, floorZ, band } = hovered.draw;
    const color = new Color(HEIGHT_COLORS[band]);
    this.#sphere.material.color.copy(color);
    (this.#icon.material as SpriteMaterial).color.copy(color);
    this.#line.material.color.copy(color);
    this.#sphere.position.set(camera[0], camera[1], camera[2]);
    // mmview2 と同じく球と同じ撮影位置に置く(上へずらさない)。
    this.#icon.position.set(camera[0], camera[1], camera[2]);
    const height = Math.max(0.01, camera[2] - floorZ);
    this.#line.rotation.x = Math.PI / 2;
    this.#line.scale.set(1, height, 1);
    this.#line.position.set(camera[0], camera[1], floorZ + height / 2);
  }

  /** 描く前に、画面の半径が最小の px を下回らないよう円盤を拡大する。 */
  update(camera: PerspectiveCamera, heightPx: number): void {
    for (const e of this.#entries) {
      const depth = camera.position.distanceTo(e.mesh.position);
      const s = discScale(metersPerPxAt(depth, camera.fov, heightPx));
      e.mesh.scale.set(s, 1, s);
    }
  }

  /** 画面に写した円盤(中心・半径・奥行き。近平面より手前は除く)。 */
  screenDiscs(camera: PerspectiveCamera, width: number, height: number): ScreenDisc[] {
    camera.updateMatrixWorld();
    const e = camera.matrixWorldInverse.elements;
    const f = 1 / Math.tan((camera.fov * Math.PI) / 360);
    const out: ScreenDisc[] = [];
    for (const { draw, mesh } of this.#entries) {
      const p = mesh.position;
      const vx = e[0]! * p.x + e[4]! * p.y + e[8]! * p.z + e[12]!;
      const vy = e[1]! * p.x + e[5]! * p.y + e[9]! * p.z + e[13]!;
      const vz = e[2]! * p.x + e[6]! * p.y + e[10]! * p.z + e[14]!;
      const depth = -vz;
      if (depth < camera.near) continue;
      const mpp = metersPerPxAt(depth, camera.fov, height);
      const r = (DISC_RADIUS_M * discScale(mpp)) / mpp;
      out.push({ imageId: draw.imageId, x: ((f * vx) / camera.aspect / depth + 1) * (width / 2), y: (1 - (f * vy) / depth) * (height / 2), r, depth });
    }
    return out;
  }

  dispose(): void {
    this.setDiscs([]);
    this.group.removeFromParent();
    this.#geometry.dispose();
    for (const t of this.#textures.values()) t.dispose();
    this.#iconTexture.dispose();
    for (const o of [this.#sphere, this.#line]) {
      o.removeFromParent();
      o.geometry.dispose();
      o.material.dispose();
    }
    this.#icon.removeFromParent();
    this.#icon.material.dispose();
  }
}
