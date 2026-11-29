// 点群の描画と LOD(詳細設計 §1.5・§5.5・§5.7)。データセットごとの Group に site_transform の行列を当て、ノードごとの Points を
// ノードの箱の最小の角に置く。読み込みは予算の許す間 32 本まで、選ばれなくなった読み込みは取り消す。読み込んだノードは隠して足し、
// 描くたびに 20 ノードずつ描ける印を付ける(flushUploads)。消したデータセットは選び直しから外し、読み込み済みのノードは捨てずに Group ごと隠す。
// 読み込みはデータセットの世代を札に持ち、取り消されたものと世代が違うものは結果を捨てて予算を返す。失敗はノード単位で、読めた点は残す。
// マスクの点群のプレビュー(§73.16.4)は、見えているノードに判定を世代ごとに 1 回だけ当てて点の属性 svMask に置く(計算は cloud-mask-preview.ts)。
// クロップの箱(§10.5・§10.6)は材質の行列と選択の有向の箱へ書き、点の配列と GPU の写しは作り直さない。切り取る高さ(§12.5・§12.6)も同じく材質の係数と選択の高さへ書く。ドールハウス(§12.12)と点の大きさの方式(§12.13)は共有の uniform だけを替える。
import { BufferAttribute, BufferGeometry, Group, Points, type Matrix4, type OrthographicCamera, type PerspectiveCamera, type Scene, type ShaderMaterial } from 'three';
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import { nodeBox, type Box3, type Vec3 } from '../../shared/node-box.ts';
import type { ErrorKind, Result } from '../../shared/result.ts';
import { depthNodePlane, sameSlab, type DepthSlab } from './crop-mode.ts';
import { CLOUD_COLOR_MODE, createCloudMaterial, createSharedUniforms, setCropMatrix, setDepthPlane, setHideMatrix, setMaterialDatasetColor, setMaterialTranslucent, type SharedCloudUniforms } from './cloud-material.ts';
import { HIDE_MAX_VOLUMES, hideNodeMatrix, hideOrigin, packHideTable, type HideShape, type HidePointDisplay } from './hide-volume.ts';
import { isPointHiddenFixed } from './pick-hidden.ts';
import { datasetColorOf, datasetColorRgb, type PointColorMode } from '../../shared/cloud-display.ts';
import type { CullNode } from './dollhouse-cull.ts';
import { attenuatedWorldSize, type PointSizeMode } from './point-size.ts';
import { cropNodeMatrix, cropOriented, type CropBox, type OrientedBox } from './crop-box.ts';
import { MAX_NODE_LOADS, MAX_NODE_UPLOADS, NODE_RETRY_AFTER_MS } from './constants.ts';
import { LoadBudget, RETAINED_BUDGET_BYTES, chunkLoadBytes, nodeLoadBytes, retainedNodeBytes, retainedTreeBytes } from './load-budget.ts';
import { LOD_LIMITS_DEFAULT, LodSelector, type LodCamera, type LodLimits, type LodResult, type LodSelection, type LodTree } from './lod-selector.ts';
import { NodeCache } from './node-cache.ts';
import type { DecodedNode } from './node-decode.ts';
import type { NodePlan, NodeTree, ProxyPlan } from './node-tree.ts';
import type { DrawnNode } from './pick.ts';
import type { HierarchyChunk } from '../../shared/potree-hierarchy.ts';
import { affineMatrix, siteBox, unionBoxes } from './site-fit.ts';
import type { CloudPreviewJudge } from '../../shared/be-core.ts';
import { MASK_SYNC_POINTS_PER_FRAME, detachNodeMask, disposeNodeMask, syncMaskNodes, syncNodeMask } from './cloud-mask-preview.ts';

/** 読む口(site.service.ts がつなぐ。詳細設計 §4.2)。 */
/** busy を受けたときに要求を止める時間(ms)。 */
const BUSY_PAUSE_MS = 1000;

export interface NodeLoader {
  /** ノードを読んで復号する。 */
  loadNode(dataset: number, name: string, plan: Extract<NodePlan, { kind: 'read' }>, signal: AbortSignal, onDecoding?: () => void): Promise<Result<DecodedNode>>;
  /** proxy の塊(可視性があれば両方)を読んで解析する。 */
  loadProxy(dataset: number, name: string, plan: Extract<ProxyPlan, { kind: 'read' }>, signal: AbortSignal): Promise<Result<{ readonly cloud: HierarchyChunk; readonly visibility: HierarchyChunk | null }>>;
}

export interface CloudPreparedTree {
  readonly rootBox: Box3;
  /** 全体表示の箱(実データに沿う)。無ければ rootBox。 */
  readonly contentBox?: Box3;
  readonly matrix: AffineMatrix12;
  readonly tree: NodeTree;
  /** 読むノードの 1 点の実サイズの和(見積もり用)。 */
  readonly pointBytes: number;
}

export interface CloudStats {
  /** 描いている点数。 */
  readonly drawn: number;
  /** 読み込み中のノード数。 */
  readonly loading: number;
  /** 読めていないノード数。 */
  readonly failed: number;
  /** 最後の失敗の種別(失敗が無ければ null)。 */
  readonly failedKind: ErrorKind | null;
}

/** 描いているノード 1 つ(bundle-editor の point-pick.ts の PickNode の形)。点は positions + offset をデータセット座標とし、matrix でサイトへ移す。 */
export interface VolumeDrawnNode {
  /** サイト座標のノードの箱。 */
  readonly box: Box3;
  readonly offset: Vec3;
  readonly matrix: Matrix4;
  readonly positions: ArrayLike<number>;
}

/**
 * ノードの色の受け手(ラベルの色の置き換え。詳細設計 §15.10.3)。元の色 colors を変えず、ラベルの色を当てた配列を返す
 * (当てるものが無ければ colors をそのまま返してよい)。indices はマスクの後の点の元の番号で、null なら点の並びの番号が元の番号。
 */
export type NodePaint = (dataset: number, name: string, indices: Uint32Array | null, colors: Uint8Array) => Uint8Array;

export interface CloudViewEvents {
  stats(stats: CloudStats): void;
  /** 描き直しと選び直しが要る。 */
  changed(): void;
}

interface Load {
  readonly controller: AbortController;
  /** 本数(部分可視のノードと可視性ありの proxy は 2)。 */
  readonly requests: number;
  readonly bytes: number;
  readonly generation: number;
  /** worker が復号を始めた(選択から外れても切らず、結果を残す。機能設計 §4.7)。 */
  decoding: boolean;
}

interface Upload {
  readonly key: string;
  readonly generation: number;
  readonly bytes: number;
}

const key = (dataset: number, name: string): string => `${dataset}/${name}`;
const datasetOf = (k: string): number => Number(k.slice(0, k.indexOf('/')));

export class CloudView {
  readonly root = new Group();
  readonly #groups = new Map<number, Group>();
  readonly #trees = new Map<number, LodTree & { readonly contentBox: Box3; readonly source: CloudPreparedTree }>();
  #hidden: ReadonlySet<number> = new Set();
  readonly #cache = new NodeCache<Points>();
  readonly #loading = new Map<string, Load>();
  /** データセットの世代(表示の切り替えのたびに進める)。 */
  readonly #generations = new Map<number, number>();
  /** 失敗したノードの鍵 → 失敗の時刻。 */
  readonly #failedNodes = new Map<string, number>();
  #failedKind: ErrorKind | null = null;
  readonly #selector: Pick<LodSelector, 'select'>;
  readonly #uniforms = createSharedUniforms();
  readonly #loader: NodeLoader;
  readonly #events: CloudViewEvents;
  readonly #now: () => number;
  readonly #inFlight: LoadBudget;
  readonly #retainedLimit: number;
  #selection: LodResult = { selected: [], proxies: [] };
  #selectedKeys: ReadonlySet<string> = new Set();
  #budget = 8_000_000;
  /** 直近の選び直しで渡したカメラの上限の最大(ペインごとの上限。控えを捨てる目安に使う。詳細設計 §47.6)。 */
  #viewBudget = 0;
  /** 段の上限と最小ノードサイズ(詳細設計 §47.4)。 */
  #limits: LodLimits = LOD_LIMITS_DEFAULT;
  #rangeFar: number | null = null;
  /** データセットの色(ID → 各成分 0〜1。詳細設計 §47.4)。 */
  #datasetColors = new Map<number, [number, number, number]>();
  /** GPU へ載せる(描ける印を付ける)のを待つノード(来た順)と、印を付けたノードの鍵。 */
  #uploads: Upload[] = [];
  readonly #uploaded = new Set<string>();
  /** マスクの後の点数が 0 だったノード(Points を作らず、頼み直さない)。 */
  readonly #emptyNodes = new Set<string>();
  #time = 0;
  /** 保持の予算と点の上限で捨てたノードの数(累計)。 */
  #evictedNodes = 0;
  /** 読み込み途中の予約ができずに要求を出さずに待った回数(累計)。 */
  #deferredRequests = 0;
  /** busy を受けたら、この時刻まで新しい要求を出さない。 */
  #pausedUntil = 0;
  /** クロップの箱とその有向の箱(クロップ中でなければ null)。サイトを替えても残す(サイトの箱は CropService が置き換える)。 */
  #crop: CropBox | null = null;
  #cropOriented: OrientedBox | null = null;
  /** uCrop・uCropMatrix に今当てている箱(pushCrop の間はその箱、それ以外は #crop)と、pushCrop の前の箱の積み(詳細設計 §58.15)。 */
  #cropApplied: CropBox | null = null;
  readonly #cropStack: (CropBox | null)[] = [];
  /** クロップの奥行きのスラブ(奥行きのモードでクロップ中でなければ null。詳細設計 §10.15.4)。 */
  #depth: DepthSlab | null = null;
  /** uDepth・uDepthPlane に今当てているスラブ(pushDepth の間はその値、それ以外は #depth)と、pushDepth の前の値の積み(副ペインの描画。詳細設計 §10.15.8)。 */
  #depthApplied: DepthSlab | null = null;
  readonly #depthStack: (DepthSlab | null)[] = [];
  /** スペースクリアの立体と形の表の原点(詳細設計 §62.6)。 */
  #hideShapes: readonly HideShape[] = [];
  #hideEdit: HideShape | null = null;
  #hideDisplay: HidePointDisplay = { insideOnly: false, highlight: false };
  #hideOrigin: Vec3 = [0, 0, 0];
  /** 見せているノードの鍵の組と、その組の版(詳細設計 §13.5.2)。 */
  #drawnKeys: ReadonlySet<string> = new Set();
  #drawnVersion = 0;
  /** 色の受け手(無ければ元の色で描く)。 */
  #paint: NodePaint | null = null;
  /** 載っているノードの元の色と元の番号(塗り直しの元。§4.3 の CPU の写し。色の属性の配列と同じものを指すこともある)。 */
  readonly #originals = new Map<string, { readonly colors: Uint8Array; readonly indices: Uint32Array | null }>();
  /** マスクの点群のプレビューの判定と世代、1 回の描画で判定する点の上限、判定の済んでいない見えているノードがあるかもしれない(§73.16.4)。 */
  #maskJudge: CloudPreviewJudge | null = null;
  #maskGeneration = 0;
  readonly #maskPointsPerFrame: number;
  #maskStale = false;

  /** 後ろの引数は試験で差し替える。 */
  constructor(
    scene: Scene,
    loader: NodeLoader,
    events: CloudViewEvents,
    options: { readonly selector?: Pick<LodSelector, 'select'>; readonly now?: () => number; readonly inFlightBytes?: number; readonly retainedBytes?: number; readonly maskPointsPerFrame?: number } = {},
  ) {
    this.#maskPointsPerFrame = options.maskPointsPerFrame ?? MASK_SYNC_POINTS_PER_FRAME;
    this.#selector = options.selector ?? new LodSelector();
    this.#now = options.now ?? Date.now;
    this.#inFlight = new LoadBudget(options.inFlightBytes);
    this.#retainedLimit = options.retainedBytes ?? RETAINED_BUDGET_BYTES;
    scene.add(this.root);
    this.#loader = loader;
    this.#events = events;
  }

  /** サイトを替える(全部捨てて、データセットの Group を置く)。 */
  setDatasets(ids: readonly number[], colors?: ReadonlyMap<number, string>): void {
    this.reset();
    this.#datasetColors = new Map(ids.map((id, i) => [id, datasetColorRgb(colors?.get(id) ?? datasetColorOf(i))]));
    for (const id of ids) {
      const g = new Group();
      g.matrixAutoUpdate = false;
      this.root.add(g);
      this.#groups.set(id, g);
      this.#generations.set(id, 0);
    }
  }

  /** 準備の済んだデータセットを足す。 */
  addPrepared(dataset: number, prepared: CloudPreparedTree): void {
    const g = this.#groups.get(dataset);
    if (g === undefined) return;
    const matrix = affineMatrix(prepared.matrix);
    g.matrix.copy(matrix);
    g.matrixWorldNeedsUpdate = true;
    this.#trees.set(dataset, { dataset, matrix, rootBox: prepared.rootBox, contentBox: prepared.contentBox ?? prepared.rootBox, nodes: prepared.tree.nodes, source: prepared });
  }

  get preparedCount(): number {
    return this.#trees.size;
  }

  /** 準備の済んだデータセットの座標変換(データセット → サイト。まだなら null。フロアマップの置き方。詳細設計 §21.4.7)。 */
  datasetMatrix(dataset: number): AffineMatrix12 | null {
    return this.#trees.get(dataset)?.source.matrix ?? null;
  }

  /** 準備の済んだ全データセットのサイト座標の外接箱(消しているものも含む)。無ければ null。 */
  bounds(): Box3 | null {
    return unionBoxes([...this.#trees.values()].map((t) => siteBox(t.contentBox, t.matrix)));
  }

  /** 点の大きさ(共有の uniform を書き換えるだけ。選び直さない)。 */
  setPointSize(px: number): void {
    this.#uniforms.uFixedPx.value = px;
  }

  /** 画素比を合わせる(描くたびに直前に呼ぶ)。 */
  /** 点の大きさの方式と減衰の大きさ(詳細設計 §12.13)。 */
  setPointSizeMode(mode: PointSizeMode, attenuatedSize: number): void {
    this.#uniforms.uAttenuated.value = mode === 'attenuated';
    this.#uniforms.uAttenuatedSize.value = attenuatedWorldSize(attenuatedSize);
  }

  /** 描く面の高さ(CSS px。減衰の式が使う)。 */
  syncViewport(heightPx: number): void {
    this.#uniforms.uViewportHeight.value = Math.max(1, heightPx);
  }

  /** ドールハウスの入切(詳細設計 §12.12.2): 共有の uDollhouse だけを替え、点の配列と選択は作り直さない。 */
  setDollhouse(on: boolean): void {
    this.#uniforms.uDollhouse.value = on;
  }

  get dollhouse(): boolean {
    return this.#uniforms.uDollhouse.value;
  }

  syncPixelRatio(pixelRatio: number): void {
    this.#uniforms.uPixelRatio.value = pixelRatio;
  }

  /** 全ノードの材質で共有する uniform(同じ参照)。 */
  get sharedUniforms(): SharedCloudUniforms {
    return this.#uniforms;
  }

  setBudget(budget: number): void {
    this.#budget = budget;
  }

  /** 段の上限と最小ノードサイズ(次の選び直しから効く。詳細設計 §47.4)。 */
  setLodLimits(limits: LodLimits): void {
    this.#limits = limits;
  }

  get lodLimits(): LodLimits {
    return this.#limits;
  }

  /** 範囲の奥行き(m。null は切らない。詳細設計 §47.6): 点のシェーダの uRangeFar と LOD の距離の上限。選び直しは呼び手が行う。 */
  setRangeFar(far: number | null): void {
    this.#uniforms.uRangeFar.value = far ?? 0;
    this.#rangeFar = far;
  }

  get rangeFar(): number | null {
    return this.#rangeFar;
  }

  /** 点の色の選び方(共有の uniform を書き換えるだけ。選び直さない)。 */
  setColorMode(mode: PointColorMode): void {
    this.#uniforms.uColorMode.value = CLOUD_COLOR_MODE[mode];
  }

  /** 単色(X-Ray)の点の色('#rrggbb'。共有の uniform を書き換えるだけ。詳細設計 §47.4)。 */
  setMonoColor(hex: string): void {
    this.#uniforms.uMonoColor.value.set(hex);
  }

  /** データセットの色(ID → '#rrggbb')を置き換え、載っているノードの材質へ書く。 */
  setDatasetColors(colors: ReadonlyMap<number, string>): void {
    for (const [id, hex] of colors) if (this.#groups.has(id)) this.#datasetColors.set(id, datasetColorRgb(hex));
    for (const n of this.#cache.values()) {
      const rgb = this.#datasetColors.get(datasetOf(n.key));
      if (rgb !== undefined) setMaterialDatasetColor(n.value.material as ShaderMaterial, rgb);
    }
  }

  /** データセットの色(試験の口。ID → 各成分 0〜1)。 */
  get datasetColors(): ReadonlyMap<number, readonly [number, number, number]> {
    return this.#datasetColors;
  }

  /** 点の不透明度(共有の uniform と載っているノードの材質。選び直さない)。 */
  setPointOpacity(opacity: number): void {
    this.#uniforms.uOpacity.value = opacity;
    for (const n of this.#cache.values()) setMaterialTranslucent(n.value.material as ShaderMaterial, opacity < 1);
  }

  /** 混ぜて描いているノードの数(試験の口)。 */
  get translucentNodes(): number {
    let n = 0;
    for (const c of this.#cache.values()) if ((c.value.material as ShaderMaterial).transparent) n++;
    return n;
  }

  /** 選んだノードの最も深い段(試験の口。選んでいなければ −1)。 */
  get maxSelectedDepth(): number {
    let d = -1;
    for (const s of this.#selection.selected) d = Math.max(d, s.name.length - 1);
    return d;
  }

  /** クロップの箱を替える(null で切る): 共有の uCrop と全ノードの行列を書き直す。選び直しは呼び手が行う。 */
  setCrop(box: CropBox | null): void {
    this.#crop = box;
    this.#cropOriented = box === null ? null : cropOriented(box);
    // 一時の箱の積みは捨てる(後の popCrop は何もしない)
    this.#cropStack.length = 0;
    this.#applyCrop(box);
  }

  /** 描く間だけ切り取りの箱を替える(null は切り取らない。副ペインの描画。詳細設計 §58.15)。選び直しの箱(#cropOriented)と crop の getter は替えない。今と同じ参照なら書き直さない。 */
  pushCrop(box: CropBox | null): void {
    const prev = this.#cropApplied;
    this.#cropStack.push(prev);
    if (box !== prev) this.#applyCrop(box);
  }

  /** pushCrop の前の箱へ戻す(積みが空なら何もしない)。 */
  popCrop(): void {
    if (this.#cropStack.length === 0) return;
    const prev = this.#cropStack.pop() ?? null;
    if (prev !== this.#cropApplied) this.#applyCrop(prev);
  }

  /** 共有の uCrop と全ノードの行列を box に書き直す。 */
  #applyCrop(box: CropBox | null): void {
    this.#cropApplied = box;
    this.#uniforms.uCrop.value = box !== null;
    if (box === null) return;
    for (const n of this.#cache.values()) this.#writeCropMatrix(n.key, n.value);
  }

  get crop(): CropBox | null {
    return this.#crop;
  }

  /** 奥行きのスラブを替える(null で切る): 共有の uDepth・uDepthRange と全ノードの係数を書き直す。選び直さない(LOD は奥行きで絞らない。詳細設計 §10.15.4)。 */
  setDepth(slab: DepthSlab | null): void {
    this.#depth = slab;
    // 一時のスラブの積みは捨てる(後の popDepth は何もしない)
    this.#depthStack.length = 0;
    this.#applyDepth(slab);
  }

  /** 描く間だけ奥行きのスラブを替える(null は切らない。副ペインの描画。詳細設計 §10.15.8)。depth の getter は替えない。同じ値なら書き直さない。 */
  pushDepth(slab: DepthSlab | null): void {
    const prev = this.#depthApplied;
    this.#depthStack.push(prev);
    if (!sameSlab(slab, prev)) this.#applyDepth(slab);
  }

  /** pushDepth の前のスラブへ戻す(積みが空なら何もしない)。 */
  popDepth(): void {
    if (this.#depthStack.length === 0) return;
    const prev = this.#depthStack.pop() ?? null;
    if (!sameSlab(prev, this.#depthApplied)) this.#applyDepth(prev);
  }

  #applyDepth(slab: DepthSlab | null): void {
    this.#depthApplied = slab;
    this.#uniforms.uDepth.value = slab !== null;
    if (slab === null) return;
    this.#uniforms.uDepthRange.value.set(slab.near, slab.far);
    for (const n of this.#cache.values()) this.#writeDepthPlane(n.key, n.value);
  }

  get depth(): DepthSlab | null {
    return this.#depth;
  }

  /** スペースクリアの立体を替える: 形の表と個数を書き、原点が変わったら載っているノードの行列を書き直す(選び直さない。詳細設計 §62.6)。 */
  setHideShapes(shapes: readonly HideShape[]): void {
    this.#hideShapes = shapes.slice(0, HIDE_MAX_VOLUMES);
    this.#applyHide();
  }

  /**
   * 作成・編集中の立体と点群の見せ方を替える(詳細設計 §62.26.3): 立体があり見せ方のどちらかが真なら、立体を表の HIDE_EDIT_ROW に詰めて見せ方の uniform を立てる。
   * 原点は除去の立体と合わせて求め直す(選び直さない)。
   */
  setHideEdit(edit: HideShape | null, display: HidePointDisplay): void {
    this.#hideEdit = edit;
    this.#hideDisplay = display;
    this.#applyHide();
  }

  /** 今当てている見せ方(作成・編集中の立体が無ければ 2 つとも偽。試験の口)。 */
  get hideEditApplied(): HidePointDisplay {
    return { insideOnly: this.#uniforms.uHideEditInside.value, highlight: this.#uniforms.uHideEditHighlight.value };
  }

  /** 表・個数・見せ方の uniform を書く。見せ方が 2 つとも偽なら作成・編集中の立体は表に入れない(原点を動かさない)。 */
  #applyHide(): void {
    const { insideOnly, highlight } = this.#hideDisplay;
    const edit = this.#hideEdit !== null && (insideOnly || highlight) ? this.#hideEdit : null;
    const table = this.#uniforms.uHideTable.value;
    const origin = hideOrigin(this.#hideShapes, edit);
    packHideTable(this.#hideShapes, origin, table.image.data as Float32Array, edit);
    table.needsUpdate = true;
    this.#uniforms.uHideCount.value = this.#hideShapes.length;
    this.#uniforms.uHideEditInside.value = edit !== null && insideOnly;
    this.#uniforms.uHideEditHighlight.value = edit !== null && highlight;
    if ((this.#hideShapes.length > 0 || edit !== null) && origin.some((v, i) => v !== this.#hideOrigin[i])) {
      this.#hideOrigin = origin;
      for (const n of this.#cache.values()) this.#writeHideMatrix(n.key, n.value);
    }
  }

  get hideShapes(): readonly HideShape[] {
    return this.#hideShapes;
  }

  /** サイト座標の点がスペースクリアの立体の中か(計測の断面の走査で描かない点を落とす。ピックは cloudPickable が hideShapes で同じ判定を当てる)。 */
  hiddenAt(p: Vec3): boolean {
    return isPointHiddenFixed(p, this.#hideShapes);
  }

  /** ノードのスペースクリアの行列を今の原点で書く。 */
  #writeHideMatrix(k: string, points: Points): void {
    const tree = this.#trees.get(datasetOf(k));
    if (tree === undefined) return;
    const name = k.slice(k.indexOf('/') + 1);
    setHideMatrix(points.material as ShaderMaterial, hideNodeMatrix(this.#hideOrigin, tree.source.matrix, nodeBox(tree.rootBox, name).min));
  }

  /** ノードの奥行きの P を書く(奥行きで切っている間だけ)。 */
  #writeDepthPlane(k: string, points: Points): void {
    const slab = this.#depthApplied;
    if (slab === null) return;
    const tree = this.#trees.get(datasetOf(k));
    if (tree === undefined) return;
    const name = k.slice(k.indexOf('/') + 1);
    setDepthPlane(points.material as ShaderMaterial, depthNodePlane(slab, tree.source.matrix, nodeBox(tree.rootBox, name).min));
  }

  /** ノードの K を書く(クロップ中だけ。今当てている箱で書く)。 */
  #writeCropMatrix(k: string, points: Points): void {
    const box = this.#cropApplied;
    if (box === null) return;
    const tree = this.#trees.get(datasetOf(k));
    if (tree === undefined) return;
    const name = k.slice(k.indexOf('/') + 1);
    setCropMatrix(points.material as ShaderMaterial, cropNodeMatrix(box, tree.source.matrix, nodeBox(tree.rootBox, name).min));
  }

  /** 読み込み途中の予算(体積の読み込みが同じ予約で数える。詳細設計 §11.4)。 */
  get loadBudget(): LoadBudget {
    return this.#inFlight;
  }

  /** 保持しているノードの位置の写し(マスクの後。ノードの箱の最小の角からの相対)。無ければ null(§11.4)。 */
  retainedPositions(dataset: number, name: string): Float32Array | null {
    const n = this.#cache.get(key(dataset, name));
    if (n === undefined) return null;
    const attr = n.value.geometry.getAttribute('position');
    return attr === undefined ? null : (attr.array as Float32Array).slice();
  }

  /** 保持しているノードの元の色の写し(位置と同じ並び、8 ビット × 3。メッシュ化の点の段階。詳細設計 §17.5.2)。無ければ null。 */
  retainedColors(dataset: number, name: string): Uint8Array | null {
    const k = key(dataset, name);
    const original = this.#originals.get(k);
    if (original !== undefined) return original.colors.slice();
    const attr = this.#cache.get(k)?.value.geometry.getAttribute('color');
    return attr !== undefined && attr.array instanceof Uint8Array ? attr.array.slice() : null;
  }

  /** 保持しているノードの残した点の元の番号の写し(マスクで落としていなければ、また保持していなければ null。ラベルの写し §15.7.1)。 */
  retainedIndices(dataset: number, name: string): Uint32Array | null {
    return this.#originals.get(key(dataset, name))?.indices?.slice() ?? null;
  }

  /** 色の受け手を替え(null で外す)、載っているノードを塗り直す(詳細設計 §15.10.3)。 */
  setPaint(paint: NodePaint | null): void {
    this.#paint = paint;
    this.repaint();
  }

  /** 載っているノードを元の色の配列から塗り直す(ラベルの表示の入切・削除・追加)。点は読み直さない。 */
  repaint(): void {
    for (const n of this.#cache.values()) {
      const original = this.#originals.get(n.key);
      const attr = n.value.geometry.getAttribute('color') as BufferAttribute | undefined;
      if (original === undefined || attr === undefined) continue;
      const k = n.key;
      const next = this.#paint === null ? original.colors : this.#paint(datasetOf(k), k.slice(k.indexOf('/') + 1), original.indices, original.colors);
      // 属性が元の配列を指したまま塗った色を書くと元が変わるので、配列を差し替える(長さは同じなので GPU の写しは作り直さない)。
      if (attr.array === original.colors && next !== original.colors) attr.array = next;
      else if (attr.array !== next) (attr.array as Uint8Array).set(next);
      attr.needsUpdate = true;
    }
    this.#events.changed();
  }

  /** マスクの点群のプレビューの判定を替える(§73.16.4)。見えているノードは次の描画の前から点の上限ずつ判定し、見えていないノードは見えたときに判定する。null で全ノードの印を外す。 */
  setMaskJudge(judge: CloudPreviewJudge | null): void {
    this.#maskJudge = judge;
    this.#maskGeneration++;
    this.#maskStale = judge !== null;
    if (judge === null) for (const n of this.#cache.values()) detachNodeMask(n.value);
    this.#events.changed();
  }

  get maskJudgeApplied(): boolean {
    return this.#maskJudge !== null;
  }

  /** 見えているノードのうち今の世代の判定が済んでいないものを点の上限まで判定する(cloud-mask-preview.ts)。まだ残っていれば真。 */
  #syncMaskStep(): boolean {
    if (this.#maskJudge === null || !this.#maskStale) return false;
    return (this.#maskStale = syncMaskNodes(this.#cache.values(), this.#maskGeneration, this.#maskPointsPerFrame, (n) => this.#syncMask(n.key, n.value)));
  }

  /** ノードに今の世代の判定を当てる(ノードのサイトの箱・隅とデータセットの行列を渡す)。 */
  #syncMask(k: string, points: Points): void {
    const tree = this.#trees.get(datasetOf(k));
    const box = tree === undefined ? null : nodeBox(tree.rootBox, k.slice(k.indexOf('/') + 1));
    if (this.#maskJudge !== null) syncNodeMask(points, this.#maskJudge, this.#maskGeneration, tree === undefined || box === null ? null : { box: siteBox(box, tree.matrix), min: box.min, matrix: tree.source.matrix });
  }

  /** 今描いているノード(仮の高さを求める。§11.7。計測の drawnNodes とは形が違う)。 */
  volumeDrawnNodes(): VolumeDrawnNode[] {
    const out: VolumeDrawnNode[] = [];
    for (const n of this.#cache.values()) {
      if (!n.value.visible) continue;
      const tree = this.#trees.get(datasetOf(n.key));
      if (tree === undefined) continue;
      const box = nodeBox(tree.rootBox, n.key.slice(n.key.indexOf('/') + 1));
      const attr = n.value.geometry.getAttribute('position');
      if (attr === undefined) continue;
      out.push({ box: siteBox(box, tree.matrix), offset: box.min, matrix: tree.matrix, positions: attr.array });
    }
    return out;
  }

  /** 読み込み途中の予約の合計(試験と状態の確かめ用)。 */
  get inFlightBytes(): number {
    return this.#inFlight.used;
  }

  /** 保持の合計(載せたノードと階層の木。§4.1 の数え方。試験と状態の確かめ用)。 */
  get retainedBytes(): number {
    return this.#cache.totalBytes + this.#treeBytes();
  }

  /** 保持の予算と点の上限で捨てたノードの数(累計。試験と状態の確かめ用)。 */
  get evictedNodes(): number {
    return this.#evictedNodes;
  }

  /** 読み込み途中の予約ができずに要求を出さずに待った回数(累計。試験と状態の確かめ用)。 */
  get deferredRequests(): number {
    return this.#deferredRequests;
  }

  /** 見せているノードの組が変わるたびに進む整数(断面の「表示が変わりました」の判定)。 */
  get drawnVersion(): number {
    return this.#drawnVersion;
  }

  /** 今見せているノード(詳細設計 §13.5.2)。配列は写さず参照を渡す。法線は拾う側の判定に使う(§12.12.3)。 */
  drawnNodes(): DrawnNode[] {
    const out: DrawnNode[] = [];
    for (const n of this.#cache.values()) {
      const points = n.value;
      if (!points.visible) continue;
      const dataset = datasetOf(n.key);
      const tree = this.#trees.get(dataset);
      const group = this.#groups.get(dataset);
      if (tree === undefined || group === undefined || !group.visible) continue;
      const box = nodeBox(tree.rootBox, n.key.slice(n.key.indexOf('/') + 1));
      const position = points.geometry.getAttribute('position');
      const color = points.geometry.getAttribute('color');
      const normal = points.geometry.getAttribute('normal');
      out.push({ transform: group.matrix.elements, min: box.min, box, count: position.count, positions: position.array as Float32Array, colors: color.array, normals: normal === undefined ? null : (normal.array as Int8Array) });
    }
    return out;
  }

  /** 今見せているノードと法線(ドールハウスの試験の口が裏側の点を数える。詳細設計 §12.12.2)。 */
  cullNodes(): CullNode[] {
    const out: CullNode[] = [];
    for (const n of this.#cache.values()) {
      const points = n.value;
      if (!points.visible) continue;
      const dataset = datasetOf(n.key);
      const tree = this.#trees.get(dataset);
      const group = this.#groups.get(dataset);
      if (tree === undefined || group === undefined || !group.visible) continue;
      const box = nodeBox(tree.rootBox, n.key.slice(n.key.indexOf('/') + 1));
      const position = points.geometry.getAttribute('position');
      const normal = points.geometry.getAttribute('normal');
      out.push({ transform: group.matrix.elements, min: box.min, box, count: position.count, positions: position.array as Float32Array, colors: points.geometry.getAttribute('color').array, normals: normal === undefined ? null : (normal.array as Int8Array) });
    }
    return out;
  }

  /** 今見せているノードをデータセットとノードの名前と組で(部材の残差の色。詳細設計 §18.5.5)。 */
  drawnNodeEntries(): { readonly dataset: number; readonly name: string; readonly node: DrawnNode }[] {
    const out: { readonly dataset: number; readonly name: string; readonly node: DrawnNode }[] = [];
    for (const n of this.#cache.values()) {
      const points = n.value;
      if (!points.visible) continue;
      const dataset = datasetOf(n.key);
      const tree = this.#trees.get(dataset);
      const group = this.#groups.get(dataset);
      if (tree === undefined || group === undefined || !group.visible) continue;
      const name = n.key.slice(n.key.indexOf('/') + 1);
      const box = nodeBox(tree.rootBox, name);
      const position = points.geometry.getAttribute('position');
      const color = points.geometry.getAttribute('color');
      out.push({ dataset, name, node: { transform: group.matrix.elements, min: box.min, box, count: position.count, positions: position.array as Float32Array, colors: color.array } });
    }
    return out;
  }

  /** 見せているノードの組を数え直し、変わっていれば版を進める。 */
  #syncDrawn(): void {
    const keys = new Set<string>();
    for (const n of this.#cache.values()) if (n.value.visible) keys.add(n.key);
    const same = keys.size === this.#drawnKeys.size && [...keys].every((k) => this.#drawnKeys.has(k));
    if (same) return;
    this.#drawnKeys = keys;
    this.#drawnVersion++;
  }

  /** 消すデータセットを替える: 消したデータセットの世代を進め、Group を隠し、読み込みを取り消す。読み込み済みのノードは捨てない。 */
  setHidden(hidden: ReadonlySet<number>): void {
    for (const id of this.#groups.keys()) {
      if (!this.#hidden.has(id) && hidden.has(id)) this.#generations.set(id, (this.#generations.get(id) ?? 0) + 1);
    }
    this.#hidden = new Set(hidden);
    // 消したデータセットの登録待ちは捨てる(機能設計 §4.7)。
    this.#uploads = this.#uploads.filter((u) => {
      if (!this.#hidden.has(datasetOf(u.key))) return true;
      this.#inFlight.release(u.bytes);
      const n = this.#cache.get(u.key);
      if (n !== undefined) {
        this.#cache.delete(u.key);
        this.#disposePoints(n.value);
      }
      return false;
    });
    for (const [dataset, g] of this.#groups) g.visible = !this.#hidden.has(dataset);
    for (const n of this.#cache.values()) if (this.#hidden.has(datasetOf(n.key))) n.value.visible = false;
    this.#cancelLoads((k) => this.#hidden.has(datasetOf(k)));
    this.#stats();
  }

  /** データセットの表示だけを捨てる(Group は残し、次の addPrepared で読み直す)。版が変わったデータセットの開き直しに使う(詳細設計 §8.10.4)。 */
  dropDataset(dataset: number): void {
    const g = this.#groups.get(dataset);
    if (g === undefined) return;
    this.#generations.set(dataset, (this.#generations.get(dataset) ?? 0) + 1);
    this.#cancelLoads((k) => datasetOf(k) === dataset);
    for (const n of [...this.#cache.values()]) {
      if (datasetOf(n.key) !== dataset) continue;
      this.#cache.delete(n.key);
      this.#disposeNode(n.key, n.value);
    }
    for (const k of [...this.#emptyNodes]) if (datasetOf(k) === dataset) this.#emptyNodes.delete(k);
    for (const k of [...this.#failedNodes.keys()]) if (datasetOf(k) === dataset) this.#failedNodes.delete(k);
    if (this.#failedNodes.size === 0) this.#failedKind = null;
    this.#trees.delete(dataset);
    this.#stats();
  }

  /** 手動の再試行: 失敗の記録を空にする(次の選び直しで読み直す)。 */
  retryFailed(): void {
    this.#failedNodes.clear();
    this.#failedKind = null;
    this.#stats();
  }

  /** 選び直す(透視か平面図の平行投影のカメラ)。1 つのカメラの updateViews と同じ。 */
  update(camera: PerspectiveCamera | OrthographicCamera, height: number): void {
    this.updateViews([{ camera, height }]);
  }

  /** 複数のカメラの和で選び直す(詳細設計 §58.10)。範囲は limits の maxDistance で渡し、選ぶ側が透視のカメラごとに当てる。 */
  updateViews(views: readonly LodCamera[]): void {
    const trees = [...this.#trees.values()].filter((t) => !this.#hidden.has(t.dataset));
    this.#viewBudget = views.reduce((m, v) => Math.max(m, v.budget ?? 0), 0);
    this.#selection = this.#selector.select(views, trees, this.#budget, this.#cropOriented, this.#rangeFar === null ? this.#limits : { ...this.#limits, maxDistance: this.#rangeFar });
    const selectedKeys = new Set(this.#selection.selected.map((s) => key(s.dataset, s.name)));
    this.#selectedKeys = selectedKeys;
    const proxyKeys = new Set(this.#selection.proxies.map((p) => key(p.dataset, p.name)));
    this.#time++;
    this.#cache.touch(selectedKeys, this.#time);
    this.#cancelLoads((k, l) => !l.decoding && !selectedKeys.has(k) && !proxyKeys.has(k));
    for (const n of this.#cache.values()) n.value.visible = selectedKeys.has(n.key) && this.#uploaded.has(n.key);
    if (this.#maskJudge !== null) this.#maskStale = true; // 新しく見えたノードは次の描画の前にマスクの判定を当てる(§73.16.4)。
    this.#evict(this.#retainedLimit - this.#treeBytes());
    this.#pump();
    this.#stats();
  }

  #treeBytes(): number {
    let sum = 0;
    for (const t of this.#trees.values()) sum += retainedTreeBytes(t.source.tree.size);
    return sum;
  }

  #evict(byteLimit: number): void {
    for (const removed of this.#cache.evict(Math.max(this.#budget, this.#viewBudget), this.#selectedKeys, byteLimit)) {
      this.#evictedNodes++;
      this.#disposeNode(removed.key, removed.value);
    }
  }

  /**
   * 描くたびに直前に呼ぶ: 載せる列の先頭から MAX_NODE_UPLOADS ノードに描ける印を付け、今選んでいるものを見せる。予約はここで返す。
   * 世代が違うノードは見せずに捨てる。列が残れば次の描画を求める。取り出した数を返す。
   */
  flushUploads(): number {
    if (this.#uploads.length === 0) {
      if (this.#syncMaskStep()) this.#events.changed();
      return 0;
    }
    const batch = this.#uploads.splice(0, MAX_NODE_UPLOADS);
    for (const u of batch) {
      this.#inFlight.release(u.bytes);
      const n = this.#cache.get(u.key);
      if (n === undefined) continue;
      if (u.generation !== this.#generations.get(datasetOf(u.key))) {
        this.#cache.delete(u.key);
        this.#disposePoints(n.value);
        continue;
      }
      this.#uploaded.add(u.key);
      n.value.visible = this.#selectedKeys.has(u.key) && !this.#hidden.has(datasetOf(u.key));
      if (n.value.visible) this.#syncMask(u.key, n.value); // 見せる前にマスクの判定を当てる(§73.16.4)。
    }
    const maskLeft = this.#syncMaskStep();
    this.#pump();
    this.#stats();
    if (this.#uploads.length > 0 || maskLeft) this.#events.changed();
    return batch.length;
  }

  get pendingUploads(): number {
    return this.#uploads.length;
  }

  #blocked(k: string): boolean {
    const at = this.#failedNodes.get(k);
    return at !== undefined && this.#now() - at < NODE_RETRY_AFTER_MS;
  }

  #requestsInUse(): number {
    let sum = 0;
    for (const l of this.#loading.values()) sum += l.requests;
    return sum;
  }

  /** 読み込みを出す。proxy を先に(木が広がらないと選べないため)、続いて選択の順に。本数か予算が尽きたらそこで止め、返るのを待つ。 */
  #pump(): void {
    if (this.#now() < this.#pausedUntil) return;
    let inUse = this.#requestsInUse();
    for (const p of this.#selection.proxies) {
      const k = key(p.dataset, p.name);
      if (this.#loading.has(k) || this.#blocked(k) || this.#hidden.has(p.dataset)) continue;
      const tree = this.#trees.get(p.dataset);
      if (tree === undefined) continue;
      // 読み終えて実ノードに置き換わった proxy は飛ばす。読み終わりの出し直しは選び直しの前に走り、選択がまだ古いため(選び直しで実ノードとして読む)。
      if (tree.nodes.get(p.name)?.proxy === false) continue;
      const plan = tree.source.tree.planProxy(p.name);
      if (plan.kind === 'invalid') {
        this.#fail(k, 'invalid');
        continue;
      }
      const requests = plan.visibility === null ? 1 : 2;
      if (inUse + requests > MAX_NODE_LOADS) return;
      const bytes = chunkLoadBytes(plan.cloud.size) + (plan.visibility === null ? 0 : chunkLoadBytes(plan.visibility.size));
      if (!this.#inFlight.reserve(bytes)) {
        this.#deferredRequests++;
        return;
      }
      inUse += requests;
      this.#startProxy(k, p.dataset, p.name, plan, requests, bytes);
    }
    for (const s of this.#selection.selected) {
      const k = key(s.dataset, s.name);
      // 点数 0 のノード(全不可視)は読まない。消したデータセットは取り消した読み込みの後始末からも頼まない。
      if (s.points === 0 || this.#emptyNodes.has(k) || this.#cache.has(k) || this.#loading.has(k) || this.#blocked(k) || this.#hidden.has(s.dataset)) continue;
      const tree = this.#trees.get(s.dataset);
      if (tree === undefined) continue;
      const plan = tree.source.tree.planNode(s.name);
      if (plan.kind === 'skip') continue;
      if (plan.kind === 'invalid') {
        this.#fail(k, 'invalid');
        continue;
      }
      const requests = plan.mask === null ? 1 : 2;
      if (inUse + requests > MAX_NODE_LOADS) return;
      const expected = plan.points * tree.source.pointBytes;
      const bytes = nodeLoadBytes(plan.cloud.size, expected, plan.points) + (plan.mask === null ? 0 : nodeLoadBytes(plan.mask.size, plan.points, 0));
      // 保持の予算: 選択していないノードを古い順に捨て、それでも超えるなら新しい読み込みを止めて描いている分を保つ(§4.1)。
      const estimate = retainedNodeBytes(plan.points);
      const limit = this.#retainedLimit - this.#treeBytes() - estimate;
      this.#evict(limit);
      if (this.#cache.totalBytes > limit) return;
      if (!this.#inFlight.reserve(bytes)) {
        this.#deferredRequests++;
        return;
      }
      inUse += requests;
      this.#startNode(k, s, plan, requests, bytes);
    }
  }

  #begin(k: string, dataset: number, requests: number, bytes: number): Load {
    const load: Load = { controller: new AbortController(), requests, bytes, generation: this.#generations.get(dataset) ?? 0, decoding: false };
    this.#loading.set(k, load);
    return load;
  }

  /** 読み込みの後始末。keepBytes なら予約を返さない(載せる列が持つ)。 */
  #finish(k: string, load: Load, keepBytes: boolean): void {
    if (this.#loading.get(k) === load) this.#loading.delete(k);
    if (!keepBytes) this.#inFlight.release(load.bytes);
    this.#pump();
    this.#stats();
    this.#events.changed();
  }

  /** 結果がまだ有効か(取り消されておらず世代が同じ)。 */
  #current(k: string, dataset: number, load: Load): boolean {
    return this.#loading.get(k) === load && load.generation === this.#generations.get(dataset);
  }

  #startProxy(k: string, dataset: number, name: string, plan: Extract<ProxyPlan, { kind: 'read' }>, requests: number, bytes: number): void {
    const load = this.#begin(k, dataset, requests, bytes);
    this.#loader.loadProxy(dataset, name, plan, load.controller.signal).then(
      (result) => {
        if (this.#current(k, dataset, load)) {
          if (result.ok) {
            this.#trees.get(dataset)?.source.tree.insert(result.value.cloud, result.value.visibility);
            this.#succeeded(k);
          } else if (result.error.kind !== 'aborted') {
            this.#fail(k, result.error.kind);
          }
        }
        this.#finish(k, load, false);
      },
      () => {
        if (this.#current(k, dataset, load)) this.#fail(k, 'invalid');
        this.#finish(k, load, false);
      },
    );
  }

  #startNode(k: string, s: LodSelection, plan: Extract<NodePlan, { kind: 'read' }>, requests: number, bytes: number): void {
    const load = this.#begin(k, s.dataset, requests, bytes);
    const onDecoding = (): void => {
      load.decoding = true;
    };
    this.#loader.loadNode(s.dataset, s.name, plan, load.controller.signal, onDecoding).then(
      (result) => {
        let added = false;
        if (this.#current(k, s.dataset, load)) {
          if (result.ok) added = this.#addNode(k, s, result.value, load);
          else if (result.error.kind !== 'aborted') this.#fail(k, result.error.kind);
        }
        this.#finish(k, load, added);
      },
      () => {
        if (this.#current(k, s.dataset, load)) this.#fail(k, 'invalid');
        this.#finish(k, load, false);
      },
    );
  }

  #addNode(k: string, s: LodSelection, data: DecodedNode, load: Load): boolean {
    const tree = this.#trees.get(s.dataset);
    const group = this.#groups.get(s.dataset);
    if (tree === undefined || group === undefined) return false;
    if (data.points === 0) {
      this.#emptyNodes.add(k);
      this.#succeeded(k);
      return false;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(data.positions, 3));
    const indices = data.indices ?? null;
    this.#originals.set(k, { colors: data.colors, indices });
    const colors = this.#paint === null ? data.colors : this.#paint(s.dataset, s.name, indices, data.colors);
    geometry.setAttribute('color', new BufferAttribute(colors, 3, true));
    // 法線(ドールハウス。詳細設計 §12.12.2)。無いノードは属性を置かず uNormals を偽にする。
    const normals = data.normals ?? null;
    if (normals !== null) geometry.setAttribute('normal', new BufferAttribute(normals, 3, true));
    const material = createCloudMaterial(this.#uniforms, normals !== null, this.#datasetColors.get(s.dataset) ?? [1, 1, 1]);
    setMaterialTranslucent(material, this.#uniforms.uOpacity.value < 1);
    const points = new Points(geometry, material);
    const box = nodeBox(tree.rootBox, s.name);
    points.position.set(box.min[0], box.min[1], box.min[2]);
    points.frustumCulled = false;
    points.name = k;
    points.visible = false;
    this.#writeCropMatrix(k, points);
    this.#writeDepthPlane(k, points);
    this.#writeHideMatrix(k, points);
    group.add(points);
    this.#cache.add(k, data.points, points, this.#time);
    this.#uploads.push({ key: k, generation: load.generation, bytes: load.bytes });
    this.#succeeded(k);
    return true;
  }

  #succeeded(k: string): void {
    this.#failedNodes.delete(k);
    if (this.#failedNodes.size === 0) this.#failedKind = null;
  }

  #fail(k: string, kind: ErrorKind): void {
    // 混雑は画面に出さず、少し待って選び直しで出し直す(§3.3)。
    if (kind === 'busy') {
      this.#pausedUntil = this.#now() + BUSY_PAUSE_MS;
      return;
    }
    this.#failedNodes.set(k, this.#now());
    this.#failedKind = kind;
  }

  #cancelLoads(predicate: (k: string, load: Load) => boolean): void {
    for (const [k, l] of [...this.#loading.entries()]) {
      if (!predicate(k, l)) continue;
      this.#loading.delete(k);
      l.controller.abort();
    }
  }

  #stats(): void {
    let drawn = 0;
    for (const n of this.#cache.values()) if (n.value.visible) drawn += n.points;
    this.#syncDrawn();
    this.#events.stats({ drawn, loading: this.#loading.size, failed: this.#failedNodes.size, failedKind: this.#failedKind });
  }

  #disposeNode(k: string, points: Points): void {
    this.#uploaded.delete(k);
    const i = this.#uploads.findIndex((u) => u.key === k);
    if (i >= 0) this.#inFlight.release(this.#uploads.splice(i, 1)[0]!.bytes);
    this.#disposePoints(points);
  }

  #disposePoints(points: Points): void {
    this.#originals.delete(points.name);
    disposeNodeMask(points);
    points.removeFromParent();
    points.geometry.dispose();
    (points.material as ShaderMaterial).dispose();
  }

  reset(): void {
    this.#cancelLoads(() => true);
    for (const n of this.#cache.clear()) this.#disposePoints(n.value);
    for (const u of this.#uploads) this.#inFlight.release(u.bytes);
    this.#uploads = [];
    this.#uploaded.clear();
    this.#emptyNodes.clear();
    for (const g of this.#groups.values()) g.removeFromParent();
    this.#groups.clear();
    this.#generations.clear();
    this.#trees.clear();
    this.#failedNodes.clear();
    this.#failedKind = null;
    this.#hidden = new Set();
    this.#selection = { selected: [], proxies: [] };
    this.#selectedKeys = new Set();
    this.#stats();
  }
}
