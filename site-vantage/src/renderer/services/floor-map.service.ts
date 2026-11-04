// フロアマップの状態(詳細設計 §21.4.7、機能設計 §20.5)。開閉(設定 panels.map.open)・階の選び(自動か手)・データセットごとのグリッドマップの画像と置き方・
// 階ごとのカラーの地図の諸元とタイル(出している階だけを読み、2 階まで持つ)・視点を持つ。
// 地図はサイトごとに 1 回、開いているときだけ main から読む(閉じていれば次に開いたとき)。描くのは <sv-floor-map>。
import { computed, signal } from '@angular/core';
import type { FloorView } from '../../shared/bridge-api.ts';
import { type QuadNode, parseQuadtree } from '../../shared/tiled-map.ts';
import type { FloorMapSkipReason, TiledMapInfo, ViewerBridge } from '../../shared/viewer-api.ts';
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

/** カラーの地図 1 階(諸元と四分木のノード)。 */
export interface LoadedTiledMap {
  readonly info: TiledMapInfo;
  readonly nodes: readonly QuadNode[];
}

/** 階のタイルの読み手(<sv-floor-map> が描くときに引く)。image はまだ復号していなければ復号を始めて null。 */
export interface TileAccess {
  image(node: number): ImageBitmap | null;
  has(node: number): boolean;
}

/** 持つ階の数(新しい順)。 */
export const TILED_KEEP = 2;

export interface FloorMapDeps {
  readonly bridge: Pick<ViewerBridge, 'viewerFloorMaps' | 'viewerTiledMap'>;
  readonly site: { handle(): number | null };
  readonly floors: () => readonly FloorView[] | null;
  /** 表示するパノラマ(PanoViewService.panos)。自動の階の手がかりにする。 */
  readonly panos: () => readonly ViewPano[];
  /** PNG を描ける画像へ(読めなければ null)。 */
  readonly decode: (png: Uint8Array) => Promise<{ readonly image: CanvasImageSource; readonly width: number; readonly height: number; readonly levels?: readonly FloorMapLevel[] } | null>;
  /** カラーの地図のタイルの PNG を描ける画像へ(読めなければ null)。 */
  readonly decodeTile: (png: Uint8Array) => Promise<ImageBitmap | null>;
  /** 区画の開閉を設定へ残す(panels.map.open。詳細設計 §21.4.11)。 */
  readonly saveOpen: (open: boolean) => void;
}

/** 読んだ階のタイル(PNG と復号した画像)。 */
interface TileSet {
  readonly pngs: readonly Uint8Array[];
  readonly images: (ImageBitmap | null)[];
  /** 復号を始めた・読めなかったノード。 */
  readonly started: Set<number>;
}

/** 地図を出せない理由(noMap は置ける地図が 1 枚も無い、notPinned は PIN に地図の置き方が無い、failed は読めなかった)。 */
export type FloorMapReason = 'noMap' | 'notPinned' | 'failed';

type LoadState = 'idle' | 'loading' | 'ready' | 'failed';

/** <sv-floor-map> が描いたもの(試験の口 floorMap。座標は canvas の CSS px)。 */
export interface FloorMapDrawn {
  readonly view: { readonly cx: number; readonly cy: number; readonly height: number } | null;
  /** 描いた(間引いていない)パノラマの印。r は画面の半径。 */
  readonly panos: readonly { readonly imageId: number; readonly x: number; readonly y: number; readonly r: number }[];
  /** 間引いた印の数。 */
  readonly hidden: number;
  /** 描いた視点の位置(地図の外なら縁へ寄せた位置で outside が真)。 */
  readonly camera: { readonly x: number; readonly y: number; readonly outside: boolean } | null;
  readonly poi: { readonly x: number; readonly y: number } | null;
  /** 描いたグリッドマップの数。 */
  readonly maps: number;
  /** 描いたカラーの地図のタイルの数。 */
  readonly tiles: number;
  /** canvas の CSS px の [幅, 高さ]。 */
  readonly size: readonly [number, number];
  readonly hover: number | null;
}

export class FloorMapService {
  readonly #deps: FloorMapDeps;
  readonly open = signal(true);
  /** 'auto' か、階の番号(deps.floors の並びの番号)。 */
  readonly choice = signal<'auto' | number>('auto');
  /** 今の視点(Viewport が描くたびに比べて置く)。 */
  readonly camera = signal<CloudCamera | null>(null, { equal: sameCamera });
  readonly maps = signal<readonly LoadedFloorMap[]>([]);
  /** カラーの地図(階ごと。機能設計 §20.5.5)。 */
  readonly tiled = signal<readonly LoadedTiledMap[]>([]);
  /** タイルが届く・復号できるたびに進む(描き直しの合図)。 */
  readonly tilesVersion = signal(0);
  /** 地図の ID → タイル(新しいものが後。読み込み中は null)。 */
  readonly #tiles = new Map<number, TileSet | null>();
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
    if (s !== 'ready' || this.maps().length > 0 || this.tiled().length > 0) return null;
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
    this.#closeTiles();
    this.maps.set([]);
    this.tiled.set([]);
    this.#skipped.set([]);
    this.state.set('idle');
    this.choice.set('auto');
    if (handle !== null && this.open()) void this.#load(handle);
  }

  /** 区画の開閉(設定へ残す)。 */
  setOpen(open: boolean): void {
    if (open !== this.open()) this.#deps.saveOpen(open);
    this.syncOpen(open);
  }

  /** 設定から読んだ開閉を当てる(保存しない)。開いたら地図を読む。 */
  syncOpen(open: boolean): void {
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
    const tiled: LoadedTiledMap[] = [];
    for (const info of r.value.tiled ?? []) {
      const nodes = parseQuadtree(info.quadtree, info.depth);
      if (nodes !== null) tiled.push({ info, nodes });
    }
    this.maps.set(maps);
    this.tiled.set(tiled);
    this.#skipped.set(skipped);
    this.state.set('ready');
  }

  /**
   * その階のタイルの読み手(詳細設計 §21.4.7)。まだ読んでいなければ main から読み始めて null を返し、届いたら tilesVersion を進める。
   * 持つのは新しい順に TILED_KEEP 階(古い階の画像は閉じる)。読めなかった階は null のまま(グリッドマップに戻す)。
   */
  tilesOf(mapId: number): TileAccess | null {
    const handle = this.#handle;
    if (handle === null) return null;
    if (!this.#tiles.has(mapId)) {
      this.#tiles.set(mapId, null);
      this.#trimTiles();
      void this.#loadTiles(handle, mapId);
      return null;
    }
    const set = this.#tiles.get(mapId) ?? null;
    if (set === null) return null;
    this.#tiles.delete(mapId);
    this.#tiles.set(mapId, set);
    return {
      has: (k) => set.images[k] != null,
      image: (k) => {
        const got = set.images[k] ?? null;
        if (got === null && !set.started.has(k) && k >= 0 && k < set.pngs.length) {
          set.started.add(k);
          const seq = this.#seq;
          void this.#deps.decodeTile(set.pngs[k]!).then((image) => {
            if (image === null) return;
            if (seq !== this.#seq || this.#tiles.get(mapId) !== set) {
              image.close();
              return;
            }
            set.images[k] = image;
            this.tilesVersion.update((v) => v + 1);
          });
        }
        return got;
      },
    };
  }

  /** 読み込み中か読めなかった階(読めた階の読み手は tilesOf)。 */
  tilesFailed(mapId: number): boolean {
    return this.#failedTiles.has(mapId);
  }

  readonly #failedTiles = new Set<number>();

  async #loadTiles(handle: number, mapId: number): Promise<void> {
    const seq = this.#seq;
    const r = await this.#deps.bridge.viewerTiledMap({ handle, mapId });
    if (seq !== this.#seq || !this.#tiles.has(mapId)) return;
    if (!r.ok) {
      this.#failedTiles.add(mapId);
      this.tilesVersion.update((v) => v + 1);
      return;
    }
    this.#tiles.set(mapId, { pngs: r.value.tiles, images: r.value.tiles.map(() => null), started: new Set() });
    this.tilesVersion.update((v) => v + 1);
  }

  #trimTiles(): void {
    while (this.#tiles.size > TILED_KEEP) {
      const oldest = this.#tiles.keys().next().value as number;
      const set = this.#tiles.get(oldest);
      this.#tiles.delete(oldest);
      for (const image of set?.images ?? []) image?.close();
    }
  }

  #closeTiles(): void {
    for (const set of this.#tiles.values()) for (const image of set?.images ?? []) image?.close();
    this.#tiles.clear();
    this.#failedTiles.clear();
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
