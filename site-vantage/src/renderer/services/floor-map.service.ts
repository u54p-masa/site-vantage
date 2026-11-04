// フロアマップの状態(詳細設計 §21.4.7、機能設計 §20.5)。開閉・大きさ・階の選び(自動か手)・データセットごとの地図の画像と置き方・視点を持つ。
// 地図はサイトごとに 1 回、開いているときだけ main から読む(閉じていれば次に開いたとき)。描くのは <sv-floor-map>。
import { computed, signal } from '@angular/core';
import type { FloorView } from '../../shared/bridge-api.ts';
import type { FloorMapSkipReason, ViewerBridge } from '../../shared/viewer-api.ts';
import type { CloudCamera } from '../view/cloud-camera.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import { floorContaining, floorIndexOf } from '../view/floor-map-geom.ts';
import { nearestPano } from '../view/pano-look.ts';

/** 墨の段 1 つ(段 k は元の 2^k 分の 1。詳細設計 §21.4.7)。 */
export interface FloorMapLevel {
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
}

/** 読んだ地図 1 枚(画像は描ける形へ直したもの。width・height は元の画像の大きさ)。 */
export interface LoadedFloorMap {
  readonly datasetId: number;
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  /** 墨の段の列(段 0 は元の大きさ)。 */
  readonly levels: readonly FloorMapLevel[];
  readonly resolution: number;
  readonly origin: readonly [number, number, number];
}

export interface FloorMapDeps {
  readonly bridge: Pick<ViewerBridge, 'viewerFloorMaps'>;
  readonly site: { handle(): number | null };
  readonly floors: () => readonly FloorView[] | null;
  /** 表示するパノラマ(PanoViewService.panos)。自動の階の手がかりにする。 */
  readonly panos: () => readonly ViewPano[];
  /** PNG を描ける画像へ(読めなければ null)。 */
  readonly decode: (png: Uint8Array) => Promise<{ readonly image: CanvasImageSource; readonly width: number; readonly height: number; readonly levels?: readonly FloorMapLevel[] } | null>;
}

/** 地図を出せない理由(noMap は置ける地図が 1 枚も無い、notPinned は PIN に地図の置き方が無い、failed は読めなかった)。 */
export type FloorMapReason = 'noMap' | 'notPinned' | 'failed';

type LoadState = 'idle' | 'loading' | 'ready' | 'failed';

/** <sv-floor-map> が描いたもの(試験の口 floorMap。座標は canvas の CSS px)。 */
export interface FloorMapDrawn {
  readonly view: { readonly cx: number; readonly cy: number; readonly height: number } | null;
  readonly panos: readonly { readonly imageId: number; readonly x: number; readonly y: number }[];
  /** 描いた視点の位置(地図の外なら縁へ寄せた位置で outside が真)。 */
  readonly camera: { readonly x: number; readonly y: number; readonly outside: boolean } | null;
  readonly poi: { readonly x: number; readonly y: number } | null;
  readonly maps: number;
}

export class FloorMapService {
  readonly #deps: FloorMapDeps;
  readonly open = signal(true);
  readonly large = signal(false);
  /** 'auto' か、階の番号(deps.floors の並びの番号)。 */
  readonly choice = signal<'auto' | number>('auto');
  /** 今の視点(Viewport が描くたびに比べて置く)。 */
  readonly camera = signal<CloudCamera | null>(null, { equal: sameCamera });
  readonly maps = signal<readonly LoadedFloorMap[]>([]);
  readonly state = signal<LoadState>('idle');
  readonly #skipped = signal<readonly FloorMapSkipReason[]>([]);
  /** 描いた画面の部品が置く(試験の口)。 */
  drawnProbe: (() => FloorMapDrawn) | null = null;
  #handle: number | null = null;
  #loadedFor: number | null = null;
  #seq = 0;

  readonly floors = computed<readonly FloorView[]>(() => this.#deps.floors() ?? []);

  /**
   * 出す階の番号(階の無いサイトは null)。自動は、視点の高さを含む階にパノラマがある(パノラマの無いサイトでは階に入る)ならその階、
   * そうでなければ(全体を見下ろす視点など)視点に水平に最も近いパノラマの階、パノラマも無ければ高さに最も近い階。
   */
  readonly shownFloor = computed<number | null>(() => {
    const floors = this.floors();
    if (floors.length === 0) return null;
    const c = this.choice();
    if (c !== 'auto' && c >= 0 && c < floors.length) return c;
    const cam = this.camera();
    const panos = this.#deps.panos();
    const z = cam === null ? (panos[0]?.position[2] ?? (floors[0] as FloorView).floor) : cam.position[2];
    const inside = floorContaining(floors, z);
    if (inside !== null && (panos.length === 0 || panos.some((p) => floorIndexOf(floors, p.position[2]) === inside))) return inside;
    const near = cam === null ? (panos[0] ?? null) : nearestPano(panos, cam.position);
    return floorIndexOf(floors, near === null ? z : near.position[2]);
  });

  readonly reason = computed<FloorMapReason | null>(() => {
    const s = this.state();
    if (s === 'failed') return 'failed';
    if (s !== 'ready' || this.maps().length > 0) return null;
    const skipped = this.#skipped();
    return skipped.length > 0 && skipped.every((r) => r === 'notPinned') ? 'notPinned' : 'noMap';
  });

  constructor(deps: FloorMapDeps) {
    this.#deps = deps;
  }

  /** 開いているサイトが替わった(閉じたら null)。地図を捨て、開いていれば読み直す。階の選びは自動へ戻す。 */
  handleChanged(handle: number | null): void {
    if (handle === this.#handle) return;
    this.#handle = handle;
    this.#loadedFor = null;
    this.#seq++;
    this.#closeImages();
    this.maps.set([]);
    this.#skipped.set([]);
    this.state.set('idle');
    this.choice.set('auto');
    if (handle !== null && this.open()) void this.#load(handle);
  }

  setOpen(open: boolean): void {
    this.open.set(open);
    const handle = this.#handle;
    if (open && handle !== null && this.#loadedFor !== handle && this.state() !== 'loading') void this.#load(handle);
  }

  async #load(handle: number): Promise<void> {
    const seq = ++this.#seq;
    this.#loadedFor = handle;
    this.state.set('loading');
    const r = await this.#deps.bridge.viewerFloorMaps(handle);
    if (seq !== this.#seq) return;
    if (!r.ok) {
      this.#loadedFor = null;
      this.state.set('failed');
      return;
    }
    const maps: LoadedFloorMap[] = [];
    const skipped: FloorMapSkipReason[] = r.value.skipped.map((s) => s.reason);
    for (const m of r.value.maps) {
      const decoded = await this.#deps.decode(m.png);
      if (seq !== this.#seq) return;
      if (decoded === null) {
        skipped.push('unreadable');
        continue;
      }
      maps.push({ datasetId: m.datasetId, image: decoded.image, width: decoded.width, height: decoded.height, levels: decoded.levels ?? [{ image: decoded.image, width: decoded.width, height: decoded.height }], resolution: m.resolution, origin: m.origin });
    }
    this.maps.set(maps);
    this.#skipped.set(skipped);
    this.state.set('ready');
  }

  #closeImages(): void {
    for (const m of this.maps()) {
      (m.image as Partial<ImageBitmap>).close?.();
      for (const l of m.levels) if (l.image !== m.image) (l.image as Partial<ImageBitmap>).close?.();
    }
  }
}

function sameCamera(a: CloudCamera | null, b: CloudCamera | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.yaw === b.yaw && a.pitch === b.pitch && a.fov === b.fov && a.position[0] === b.position[0] && a.position[1] === b.position[1] && a.position[2] === b.position[2];
}
