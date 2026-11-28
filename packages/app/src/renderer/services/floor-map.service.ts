// フロアマップの状態(詳細設計 §21.4.7、機能設計 §20.5)。開閉(設定 panels.map.open)・回転(設定 panels.map.rotation)・階の選び(自動か手)・データセットごとのグリッドマップの画像と置き方・
// 階ごとのカラーの地図の諸元とタイル(出している階だけを読み、2 階まで持つ)・視点を持つ。
// 地図はサイトごとに 1 回、開いているときだけ main から読む(閉じていれば次に開いたとき)。描くのは <sv-floor-map>。
// カラーの地図の一覧はグリッドマップを待たずに読み、タイルは描くときに要るノードだけをまとめて求める。グリッドマップの復号は要るまで遅らせる(詳細設計 §37.4.1)。
import { computed, signal } from '@angular/core';
import type { FloorView } from '../../shared/bridge-api.ts';
import { type QuadNode, parseQuadtree } from '../../shared/tiled-map.ts';
import { TILED_NODES_MAX, type FloorMapImage, type FloorMapSkipReason, type TiledMapInfo, type ViewerBridge } from '../../shared/viewer-api.ts';
import type { CloudCamera } from '../view/cloud-camera.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import { normalizeMapRotation } from '../../shared/map-rotation.ts';
import { floorContaining, floorIndexOf, floorsWithPlans, northUpRotation } from '../view/floor-map-geom.ts';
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
/** 求めたのに届かなかったタイルを求め直すまでの間(詳細設計 §37.4.1)。 */
export const TILE_RETRY_MS = 2_000;

export interface FloorMapDeps {
  readonly bridge: Pick<ViewerBridge, 'viewerFloorMaps' | 'viewerTiledMaps' | 'viewerTiledMap'>;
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
  /** 地図の回転を設定へ残す(panels.map.rotation。詳細設計 §21.4.7)。無ければ残さない。 */
  readonly saveRotation?: (rotation: number) => void;
  /** 今の時刻(ms。既定 Date.now)。 */
  readonly now?: () => number;
}

/** 読んだ階のタイル(届いた PNG と復号した画像。詳細設計 §37.4.1)。 */
interface TileSet {
  readonly pngs: Map<number, Uint8Array>;
  readonly images: Map<number, ImageBitmap>;
  /** 復号を始めた・読めなかったノード。 */
  readonly decoding: Set<number>;
  /** 求めた(届くのを待っている・届いた)ノード。 */
  readonly asked: Set<number>;
  /** 届かなかったノード → 求め直してよい時刻。 */
  readonly retryAt: Map<number, number>;
  /** 次にまとめて求めるノード。 */
  readonly queue: number[];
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
  readonly camera: { readonly x: number; readonly y: number; readonly outside: boolean; readonly heading: number } | null;
  readonly poi: { readonly x: number; readonly y: number } | null;
  /** 描いたグリッドマップの数。 */
  readonly maps: number;
  /** 描いたカラーの地図のタイルの数。 */
  readonly tiles: number;
  /** 選んだ段の見えているノードのうち、自分の画像で描けていない数(詳細設計 §37.4.2)。 */
  readonly pending: number;
  /** canvas の CSS px の [幅, 高さ]。 */
  readonly size: readonly [number, number];
  readonly hover: number | null;
  /** 描いた POI の印(描く順。最後が最も上。size は一辺 px、icon は絵で描いたか。詳細設計 §41.4)。 */
  readonly pois: readonly { readonly id: number; readonly x: number; readonly y: number; readonly size: number; readonly icon: boolean }[];
  /** 地図でホバーしている POI。 */
  readonly poiHover: number | null;
  /** クロップの箱(クロップ中だけ。corners は 4 隅の px、handles は取っ手の識別と px、hover はホバー・ドラッグ中の取っ手。詳細設計 §10.12.5)。 */
  readonly crop: { readonly corners: readonly (readonly [number, number])[]; readonly handles: readonly { readonly id: string; readonly x: number; readonly y: number }[]; readonly hover: string | null } | null;
  /** 作成・編集中のスペースクリア(置いた後だけ。詳細設計 §62.27.5)。 */
  readonly hide: FloorMapHideDrawn | null;
  /** 地図に描いた計測(詳細設計 §13.17.5)。 */
  readonly measure: FloorMapMeasureDrawn;
  /** 地図に描いたギズモ(移動・回転のモードの対象ごと。詳細設計 §71.5)。 */
  readonly gizmos: readonly FloorMapGizmoDrawn[];
}

/**
 * 地図に描いたギズモ(詳細設計 §71.5)。target は対象の種類、id は対象の ID(スペースクリアは直している立体の ID か追加なら null)、origin は原点の px、
 * parts は部品の掴む点の px(矢印は軸の真ん中、円弧は真ん中の点)、hover は載せている部品、drag はドラッグ中の部品。
 */
export interface FloorMapGizmoDrawn {
  readonly target: 'model3d' | 'hide' | 'measure';
  readonly id: string | null;
  readonly origin: readonly [number, number];
  readonly parts: readonly { readonly part: 'x' | 'y' | 'rz'; readonly x: number; readonly y: number }[];
  readonly hover: 'x' | 'y' | 'rz' | null;
  readonly drag: 'x' | 'y' | 'rz' | null;
}

/**
 * 地図に描いた計測(詳細設計 §13.17.5)。ids は描いた計測の ID(置いている途中を含む)、markers は点の印の px、labels はラベルの中心の px と文字列、
 * candidate は候補の黄の輪の px、placeable は選んでいる種類を地図で置けるか。
 */
export interface FloorMapMeasureDrawn {
  readonly ids: readonly string[];
  readonly markers: readonly { readonly id: string; readonly index: number; readonly x: number; readonly y: number }[];
  readonly labels: readonly { readonly id: string; readonly x: number; readonly y: number; readonly text: string }[];
  readonly candidate: readonly [number, number] | null;
  readonly placeable: boolean;
  /** ホバーの道具を出している計測(出していなければ null)。 */
  readonly tools: string | null;
}

/** 地図に描いたスペースクリア(outline は輪郭の px、handles は隅・頂点・中点、rotate は回転の取っ手の中心と付け根の px、drag は地図のドラッグの種類)。 */
export interface FloorMapHideDrawn {
  readonly level: boolean;
  readonly outline: readonly (readonly [number, number])[];
  readonly handles: readonly { readonly kind: 'corner' | 'vertex' | 'mid'; readonly index: number; readonly x: number; readonly y: number; readonly selected: boolean }[];
  readonly rotate: { readonly x: number; readonly y: number; readonly base: readonly [number, number] } | null;
  readonly gripHover: boolean;
  readonly drag: 'corner' | 'vertex' | 'mid' | 'rotate' | 'inside' | 'gizmo' | null;
}

export class FloorMapService {
  readonly #deps: FloorMapDeps;
  readonly open = signal(true);
  /** 地図の回転(度。画面の中心のまわりに反時計回り。0 でサイト座標の +y が上。詳細設計 §21.4.7)。サイトを替えても保つ。 */
  readonly rotation = signal(0);
  /**
   * サイト座標での北の向き(+x から反時計回りの度)。分からなければ null(北 = サイト座標の +y とみなす)。
   * SiteVantage は IVION から北の向きを読んでいない(機能設計 §20.5.13)ので、今はいつも null。読めるようになったらここへ置く。
   */
  readonly north = signal<number | null>(null);
  /** 北を上にする回転(北の向きが分からなければ 0)。 */
  readonly northUp = computed(() => northUpRotation(this.north()));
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
  readonly #tiles = new Map<number, TileSet>();
  /** 届いたグリッドマップ(復号は要るまで遅らせる。まだ届いていなければ null)。 */
  #rawMaps: readonly FloorMapImage[] | null = null;
  #gridDecoding: Promise<void> | null = null;
  readonly state = signal<LoadState>('idle');
  readonly #skipped = signal<readonly FloorMapSkipReason[]>([]);
  /** 描いた画面の部品が置く(試験の口)。 */
  drawnProbe: (() => FloorMapDrawn) | null = null;
  #handle: number | null = null;
  #loadedFor: number | null = null;
  #seq = 0;

  /** 地図の階(サイトにカラーの地図があればそれを持つ階だけ。機能設計 §20.5.2)。 */
  readonly floors = computed<readonly FloorView[]>(() => floorsWithPlans(this.#deps.floors() ?? [], new Set(this.tiled().map((t) => t.info.floorId))));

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
    this.#rawMaps = null;
    this.#gridDecoding = null;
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

  /** 地図の回転を置く(0.1° に丸めて (−180, 180] へ)。save が真なら設定へ残す(ドラッグの途中は偽、離した時と戻す動きの終わりに真)。 */
  setRotation(deg: number, save: boolean): void {
    const v = normalizeMapRotation(deg);
    this.rotation.set(v);
    if (save) this.#deps.saveRotation?.(v);
  }

  /** 設定から読んだ回転を当てる(保存しない)。 */
  syncRotation(deg: number): void {
    this.rotation.set(normalizeMapRotation(deg));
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
    // カラーの地図の一覧はグリッドマップを待たずに置く(機能設計 §37.3)。
    const tiledDone = this.#deps.bridge.viewerTiledMaps(handle).then((r) => {
      if (seq !== this.#seq) return;
      const tiled: LoadedTiledMap[] = [];
      for (const info of r.ok ? r.value : []) {
        const nodes = parseQuadtree(info.quadtree, info.depth);
        if (nodes !== null) tiled.push({ info, nodes });
      }
      this.tiled.set(tiled);
    });
    const r = await this.#deps.bridge.viewerFloorMaps(handle);
    await tiledDone;
    if (seq !== this.#seq) return;
    if (!r.ok) {
      if (this.tiled().length === 0) {
        this.#loadedFor = null;
        this.state.set('failed');
        return;
      }
      this.#rawMaps = [];
    } else {
      this.#rawMaps = r.value.maps;
      this.#skipped.set(r.value.skipped.map((s) => s.reason));
    }
    if (this.#needGrid()) await this.#decodeGrid();
    if (seq !== this.#seq) return;
    this.state.set('ready');
  }

  /** グリッドマップの画像が要るか: カラーの地図が無い・階が無い・カラーの地図の無い階がある・読めなかったカラーの地図がある。 */
  #needGrid(): boolean {
    const tiled = this.tiled();
    const floors = this.floors();
    if (tiled.length === 0 || floors.length === 0 || this.#failedTiles.size > 0) return true;
    return floors.some((f) => !tiled.some((t) => t.info.floorId === f.id));
  }

  /** グリッドマップの PNG を 1 枚ずつ(UI のスレッドへ戻しながら)復号する。1 回だけ走る。まだ届いていなければ何もしない(届いたときに #load が呼ぶ)。 */
  #decodeGrid(): Promise<void> {
    const raw = this.#rawMaps;
    if (raw === null) return Promise.resolve();
    this.#gridDecoding ??= (async () => {
      const seq = this.#seq;
      const maps: LoadedFloorMap[] = [];
      const unreadable: FloorMapSkipReason[] = [];
      for (const m of raw) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        if (seq !== this.#seq) return;
        const decoded = await this.#deps.decode(m.png);
        if (seq !== this.#seq) return;
        if (decoded === null) {
          unreadable.push('unreadable');
          continue;
        }
        maps.push({ datasetId: m.datasetId, image: decoded.image, width: decoded.width, height: decoded.height, levels: decoded.levels ?? [{ image: decoded.image, width: decoded.width, height: decoded.height }], resolution: m.resolution, origin: m.origin });
      }
      this.maps.set(maps);
      if (unreadable.length > 0) this.#skipped.update((s) => [...s, ...unreadable]);
    })();
    return this.#gridDecoding;
  }

  /**
   * その階のタイルの読み手(詳細設計 §37.4.1)。初めての階は根(ノード 0)を求める。image(k) は、まだ画像が無ければ、PNG があれば復号を始め、
   * 無ければ求める列に積んで null を返す(届いて復号できると tilesVersion を進める)。持つのは新しい順に TILED_KEEP 階(古い階の画像は閉じる)。
   */
  tilesOf(mapId: number): TileAccess | null {
    const handle = this.#handle;
    if (handle === null) return null;
    let set = this.#tiles.get(mapId);
    if (set === undefined) {
      set = { pngs: new Map(), images: new Map(), decoding: new Set(), asked: new Set(), retryAt: new Map(), queue: [] };
      this.#tiles.set(mapId, set);
      this.#trimTiles();
      this.#ask(mapId, set, 0);
    } else {
      this.#tiles.delete(mapId);
      this.#tiles.set(mapId, set);
    }
    const tiles = set;
    return {
      has: (k) => tiles.images.has(k),
      image: (k) => {
        const got = tiles.images.get(k);
        if (got !== undefined) return got;
        if (tiles.pngs.has(k)) this.#decodeTile(mapId, tiles, k);
        else this.#ask(mapId, tiles, k);
        return null;
      },
    };
  }

  /** 読み込み中か読めなかった階(読めた階の読み手は tilesOf)。 */
  tilesFailed(mapId: number): boolean {
    return this.#failedTiles.has(mapId);
  }

  readonly #failedTiles = new Set<number>();

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  /** ノード k を求める列に積む(求めた・待ちの間なら積まない)。同じフレームの分は queueMicrotask でまとめて送る。 */
  #ask(mapId: number, set: TileSet, k: number): void {
    if (k < 0 || set.asked.has(k) || (set.retryAt.get(k) ?? 0) > this.#now()) return;
    set.asked.add(k);
    set.queue.push(k);
    if (set.queue.length === 1) queueMicrotask(() => this.#flush(mapId, set));
  }

  #flush(mapId: number, set: TileSet): void {
    const handle = this.#handle;
    const nodes = set.queue.splice(0);
    if (handle === null || this.#tiles.get(mapId) !== set) return;
    for (let i = 0; i < nodes.length; i += TILED_NODES_MAX) void this.#loadTiles(handle, mapId, set, nodes.slice(i, i + TILED_NODES_MAX));
  }

  async #loadTiles(handle: number, mapId: number, set: TileSet, nodes: readonly number[]): Promise<void> {
    const seq = this.#seq;
    const r = await this.#deps.bridge.viewerTiledMap({ handle, mapId, nodes });
    if (seq !== this.#seq || this.#tiles.get(mapId) !== set) return;
    if (!r.ok) {
      if (r.error.kind === 'aborted') return;
      this.#failedTiles.add(mapId);
      this.tilesVersion.update((v) => v + 1);
      void this.#decodeGrid();
      return;
    }
    const got = new Set<number>();
    for (const t of r.value.tiles) {
      got.add(t.node);
      set.pngs.set(t.node, t.png);
      this.#decodeTile(mapId, set, t.node);
    }
    const missed = nodes.filter((k) => !got.has(k));
    if (missed.length === 0) return;
    const at = this.#now() + TILE_RETRY_MS;
    for (const k of missed) {
      set.asked.delete(k);
      set.retryAt.set(k, at);
    }
    setTimeout(() => {
      if (seq === this.#seq && this.#tiles.get(mapId) === set) this.tilesVersion.update((v) => v + 1);
    }, TILE_RETRY_MS);
  }

  #decodeTile(mapId: number, set: TileSet, k: number): void {
    const png = set.pngs.get(k);
    if (png === undefined || set.decoding.has(k)) return;
    set.decoding.add(k);
    const seq = this.#seq;
    void this.#deps.decodeTile(png).then((image) => {
      if (image === null) return;
      if (seq !== this.#seq || this.#tiles.get(mapId) !== set) {
        image.close();
        return;
      }
      set.images.set(k, image);
      this.tilesVersion.update((v) => v + 1);
    });
  }

  #trimTiles(): void {
    while (this.#tiles.size > TILED_KEEP) {
      const oldest = this.#tiles.keys().next().value as number;
      const set = this.#tiles.get(oldest);
      this.#tiles.delete(oldest);
      for (const image of set?.images.values() ?? []) image.close();
    }
  }

  #closeTiles(): void {
    for (const set of this.#tiles.values()) for (const image of set.images.values()) image.close();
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
