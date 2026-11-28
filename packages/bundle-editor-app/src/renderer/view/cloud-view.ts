// 点群の描画と LOD(詳細設計 §4.23・§5.14)。データセットごとの Group に site_transform の行列を当て、ノードごとの Points を
// ノードの箱の最小の角に置く。読み込みは同時に 16 まで、選ばれなくなったノードの読み込みは取り消す。読み込んだノードは隠して足し、
// 描くたびに 20 ノードずつ描ける印を付ける(flushUploads)。データセットの重みはカメラの位置が変わった選び直しで求め直す。
// 材質はノードごとの ShaderMaterial(cloud-material.ts)で、点の大きさ・階の切り取りは共有の uniform を書き換えるだけにする。
// 点群を消したデータセット(§4.45)は選び直し・重み・床の点・強調・点数から外し、読み込み済みのノードは捨てずに Group ごと隠す。
// 点の色の選び方とデータセットの色(§4.48)は uniform を書き換えるだけで、ノードを読み直さない。
// 点群の品質(§4.63)は範囲をデータセットの重みの半径に、詳細度と最小ノードサイズを選び直しに渡す。
// 重なりの整理(§4.73)の ON / OFF は共有の uniform を書き換えるだけ。勝者が更新されたら読み込み済みのノードの印を少しずつ読み取り側へ問い直す。
// 点群のプレビュー(§4.53)は描いているノードの色の配列を差し替え用に作り(元は残す)、落とす点には印 aPreview を付ける。ノードを読み直さない。
import { POINT_HIGHLIGHT_COLOR } from '../edit/edit-look.ts';
import { BufferAttribute, BufferGeometry, Group, Matrix4, OrthographicCamera, Points, Vector3, type PerspectiveCamera, type Scene, type ShaderMaterial } from 'three';
import { nodeBox, type Box3 } from '../../shared/node-box.ts';
import type { Vec3 } from '../../shared/pano-geometry.ts';
import type { CloudPreviewJudge } from '@bundle-editor/core/geometry';
import type { CloudPrepared } from '../../shared/protocol.ts';
import type { BundleSummary } from '../../shared/summary.ts';
import { BUDGET_DEFAULT, CLOUD_QUALITY_PRESETS, CLOUD_QUALITY_PRESET_DEFAULT, MIN_NODE_PIXELS_DEFAULT } from '../services/cloud-settings.service.ts';
import { isAborted, type ReaderClient } from '../services/reader-client.service.ts';
import { colorOfDataset } from '../services/dataset-style.ts';
import { OVERLAP_ATTRIBUTE, applyOverlapMarks } from './cloud-overlap.ts';
import { CLOUD_COLOR_MODE, createCloudMaterial, createSharedUniforms, datasetColorRgb, setMaterialDatasetColor, setMaterialSpacing, setMaterialTranslucent, type SharedCloudUniforms } from './cloud-material.ts';
import { previewNodeColors } from './cloud-preview-apply.ts';
import { MAX_NODE_LOADS, MAX_NODE_UPLOADS, MAX_OVERLAP_REFRESHES } from './constants.ts';
import { cropInverse, cropOriented, type CropBox, type CropInverse, type OrientedBox } from './crop-box.ts';
import { LodSelector, OVERLAP_DATASET_WEIGHT_MAX, datasetWeights, type LodLimits, type LodSelection, type LodTree, type WeightSpot } from './lod-selector.ts';
import { NodeCache } from './node-cache.ts';
import type { PickNode } from './point-pick.ts';
import { nodeSpacings, orthoProjectionScale, projectionScale } from './point-size.ts';

/** データセット座標の箱をサイト座標の外接箱へ。 */
function siteBox(box: Box3, matrix: Matrix4): Box3 {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const v = new Vector3();
  for (let c = 0; c < 8; c++) {
    v.set(c & 4 ? box.max[0] : box.min[0], c & 2 ? box.max[1] : box.min[1], c & 1 ? box.max[2] : box.min[2]).applyMatrix4(matrix);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, v.getComponent(i));
      max[i] = Math.max(max[i]!, v.getComponent(i));
    }
  }
  return { min, max };
}

/** 点群の品質の値(§4.63)。 */
export interface CloudQuality extends LodLimits {
  /** 範囲(m。データセットの重みの半径)。 */
  readonly range: number;
}

export interface CloudViewEvents {
  /** 描いている点数・読み込み中の数が変わった。 */
  stats(drawn: number, loading: number): void;
  /** データセットの失敗(1 ノードでも)。 */
  failed(dataset: number, error: unknown): void;
  changed(): void;
}

const key = (dataset: number, name: string): string => `${dataset}/${name}`;
const splitKey = (k: string): [number, string] => {
  const i = k.indexOf('/');
  return [Number(k.slice(0, i)), k.slice(i + 1)];
};

export class CloudView {
  readonly root = new Group();
  readonly #groups = new Map<number, Group>();
  readonly #trees = new Map<number, LodTree>();
  readonly #failed = new Set<number>();
  /** 点群を消しているデータセット(§4.45)。 */
  #hidden: ReadonlySet<number> = new Set();
  readonly #cache = new NodeCache<Points>();
  readonly #loading = new Map<string, AbortController>();
  readonly #selector: Pick<LodSelector, 'select'>;
  /** 全ノードの材質で共有する uniform。 */
  readonly #uniforms = createSharedUniforms();
  /** データセットの色の表(位置 → #rrggbb。§4.48)と、データセットごとに材質へ当てた色。 */
  #colors: ReadonlyMap<number, string> = new Map();
  readonly #appliedColors = new Map<number, string>();
  /** データセット → 根の段の点の間隔。 */
  readonly #rootSpacing = new Map<number, number>();
  /** 階の範囲(null は全階)。 */
  /** クロップの箱(null は無し。§4.34)。 */
  #crop: { readonly box: OrientedBox; readonly inverse: CropInverse } | null = null;
  readonly #client: () => ReaderClient | null;
  readonly #events: CloudViewEvents;
  #selected: LodSelection[] = [];
  #highlightGeneration = 0;
  #budget = BUDGET_DEFAULT;
  #quality: CloudQuality = { range: CLOUD_QUALITY_PRESETS[CLOUD_QUALITY_PRESET_DEFAULT].range, maxDepth: CLOUD_QUALITY_PRESETS[CLOUD_QUALITY_PRESET_DEFAULT].maxDepth, minNodePixels: MIN_NODE_PIXELS_DEFAULT };
  /** データセットの重みに使う地点(要約の hidden でない地点の cam_head)。 */
  #spots: WeightSpot[] = [];
  /** データセットの重み(null は全部 1)と、求めたときのカメラの位置(null は求め直す)。 */
  #weights: Map<number, number> | null = null;
  #weightsEye: Vector3 | null = null;
  /** GPU へ載せる(描ける印を付ける)のを待つノードの鍵(来た順)と、印を付けたノードの鍵。 */
  #uploads: string[] = [];
  readonly #uploaded = new Set<string>();
  #time = 0;
  #active = false;
  /** 点群のプレビューの判定(null は OFF)と、判定を替えるたびに進める世代(ノードに当てた世代を userData に持つ)。 */
  #preview: CloudPreviewJudge | null = null;
  #previewGeneration = 0;
  /** 重なりの整理を当てるか・今の勝者の表の世代・印を問い直すノードの鍵(先頭から)・問い合わせ中の数(§4.73)。 */
  #overlapEnabled = false;
  #overlapGeneration = 0;
  readonly #overlapQueue = new Set<string>();
  /** 問い直しに失敗したノード(次の選び直しで列へ戻す)。 */
  readonly #overlapRetry = new Set<string>();
  #overlapRefreshing = 0;

  /** selector は試験で差し替える(既定は LodSelector)。 */
  constructor(scene: Scene, client: () => ReaderClient | null, events: CloudViewEvents, selector: Pick<LodSelector, 'select'> = new LodSelector()) {
    this.#selector = selector;
    scene.add(this.root);
    this.root.visible = false;
    this.#client = client;
    this.#events = events;
  }

  setSummary(summary: BundleSummary): void {
    this.reset();
    this.#spots = summary.panoramas.filter((p) => !p.hidden).map((p) => ({ dataset: p.dataset, position: p.position }));
    for (const ds of summary.datasets) {
      const g = new Group();
      const r = ds.rotation;
      const t = ds.translation;
      g.matrixAutoUpdate = false;
      g.matrix.set(r[0]!, r[1]!, r[2]!, t[0], r[3]!, r[4]!, r[5]!, t[1], r[6]!, r[7]!, r[8]!, t[2], 0, 0, 0, 1);
      g.matrixWorldNeedsUpdate = true;
      this.root.add(g);
      this.#groups.set(ds.position, g);
    }
  }

  /** 準備の済んだデータセットを足す。 */
  addPrepared(dataset: number, prepared: CloudPrepared): void {
    const g = this.#groups.get(dataset);
    if (g === undefined) return;
    this.#trees.set(dataset, {
      dataset,
      matrix: g.matrix.clone(),
      rootBox: prepared.box,
      nodes: new Map(prepared.nodes.map((n) => [n.name, n.points])),
    });
    this.#rootSpacing.set(dataset, prepared.spacing);
    this.#weightsEye = null;
  }

  get preparedCount(): number {
    return this.#trees.size;
  }

  /** 点の大きさの別と固定の px(共有の uniform を書き換えるだけ。選び直さない)。 */
  setPointSize(mode: 'fixed' | 'attenuated', fixedPx: number): void {
    this.#uniforms.uAttenuated.value = mode === 'attenuated';
    this.#uniforms.uFixedPx.value = fixedPx;
  }

  /** 点の不透明度(共有の uniform と読み込み済みの材質を書き換える。選び直さない)。 */
  setPointOpacity(opacity: number): void {
    this.#uniforms.uOpacity.value = opacity;
    this.root.traverse((o) => {
      if (o instanceof Points) setMaterialTranslucent(o.material as ShaderMaterial, opacity < 1);
    });
  }

  /** 点の色の選び方(共有の uniform を書き換えるだけ。選び直さない。§4.48)。 */
  setColorMode(mode: 'rgb' | 'dataset'): void {
    this.#uniforms.uColorMode.value = CLOUD_COLOR_MODE[mode];
  }

  /** データセットの色の表: 色の替わったデータセットの読み込み済みの材質だけ uDatasetColor を書き換える(§4.48)。 */
  setDatasetColors(colors: ReadonlyMap<number, string>): void {
    this.#colors = new Map(colors);
    const changed = new Map<number, [number, number, number]>();
    for (const dataset of this.#groups.keys()) {
      const hex = colorOfDataset(this.#colors, dataset);
      if (this.#appliedColors.get(dataset) === hex) continue;
      this.#appliedColors.set(dataset, hex);
      changed.set(dataset, datasetColorRgb(hex));
    }
    if (changed.size === 0) return;
    for (const n of this.#cache.values()) {
      const rgb = changed.get(splitKey(n.key)[0]);
      if (rgb !== undefined) setMaterialDatasetColor(n.value.material as ShaderMaterial, rgb);
    }
  }

  /** クロップの箱(null で外す)。共有の uniform と選び直しの範囲・床の点の範囲に渡す(点の配列は作り直さない。§4.34・§5.31)。 */
  setCrop(box: CropBox | null): void {
    if (box === null) {
      this.#crop = null;
      this.#uniforms.uCrop.value = false;
      return;
    }
    const inverse = cropInverse(box);
    this.#crop = { box: cropOriented(box), inverse };
    this.#uniforms.uCrop.value = true;
    const m = inverse;
    this.#uniforms.uCropInverse.value.set(m[0]!, m[1]!, m[2]!, m[3]!, m[4]!, m[5]!, m[6]!, m[7]!, m[8]!, m[9]!, m[10]!, m[11]!, 0, 0, 0, 1);
  }

  /** 重なりの整理の ON / OFF(共有の uniform を替え、次の選び直しからデータセットの重みの上限を替える。読み込み済みの点は読み直さない。§4.73)。 */
  setOverlapEnabled(on: boolean): void {
    if (on !== this.#overlapEnabled) this.#weights = null;
    this.#overlapEnabled = on;
    this.#uniforms.uOverlapOn.value = on;
  }

  /** 勝者の表の世代が進んだ: 読み込み済みのノードの印を、描いているものから順に問い直す(§4.73)。 */
  setOverlapGeneration(generation: number): void {
    if (generation === this.#overlapGeneration) return;
    this.#overlapGeneration = generation;
    this.#overlapQueue.clear();
    this.#overlapRetry.clear();
    const stale = [...this.#cache.values()].filter((n) => n.value.userData['overlapGeneration'] !== generation);
    for (const n of stale) if (n.value.visible) this.#overlapQueue.add(n.key);
    for (const n of stale) this.#overlapQueue.add(n.key);
    this.#pumpOverlap();
  }

  /** 問い合わせを同時に MAX_OVERLAP_REFRESHES まで出す。応答ごとに当てるので描画のフレームを止めない。 */
  #pumpOverlap(): void {
    const client = this.#client();
    if (client === null) return;
    for (const k of this.#overlapQueue) {
      if (this.#overlapRefreshing >= MAX_OVERLAP_REFRESHES) return;
      this.#overlapQueue.delete(k);
      const points = this.#cache.get(k)?.value;
      if (points === undefined) continue;
      const [dataset, name] = splitKey(k);
      this.#overlapRefreshing++;
      client
        .request('overlapMarks', { dataset, node: name }, 'cloudNode')
        .then(
          (result) => {
            // 問い合わせの間に捨てたノードには当てない。世代が古い応答は当てて、次の問い直しを待つ。
            if (this.#cache.get(k)?.value !== points) return;
            applyOverlapMarks(points.geometry, result.marks);
            points.userData['overlapGeneration'] = result.generation;
            if (result.generation !== this.#overlapGeneration) this.#overlapQueue.add(k);
            this.#events.changed();
          },
          () => {
            // 古い印のまま残さない。すぐ頼み直すと失敗が続く間まわり続けるので、次の選び直しで列へ戻す。
            if (this.#cache.get(k)?.value === points) this.#overlapRetry.add(k);
          },
        )
        .finally(() => {
          this.#overlapRefreshing--;
          this.#pumpOverlap();
        });
    }
  }

  /** 全ノードの材質で共有する uniform(同じ参照)。 */
  get sharedUniforms(): SharedCloudUniforms {
    return this.#uniforms;
  }

  /** 点群のプレビューの間か(§4.53)。 */
  get previewActive(): boolean {
    return this.#preview !== null;
  }

  /** 読み込みが落ち着いたか(点群があり、読み込み中と載せ待ちのノードが無い。サムネイルを描く時機。詳細設計 §4.74.3)。 */
  get settled(): boolean {
    return this.preparedCount > 0 && this.#loading.size === 0 && this.pendingUploads === 0;
  }

  /**
   * 読み込み済みの描けるノードをすべて見せ、点の強調を外した状態で draw を 1 回呼び、元へ戻す(詳細設計 §4.74.3)。
   * 消しているデータセットは見せない。ノードの配列と選び直しの状態は変えない。
   */
  withPlainNodes(draw: () => void): void {
    const undo: (() => void)[] = [];
    for (const n of this.#cache.values()) {
      const points = n.value;
      const visible = points.visible;
      points.visible = this.#uploaded.has(n.key) && !this.#hiddenKey(n.key);
      undo.push(() => (points.visible = visible));
      const original = points.userData['originalColor'] as BufferAttribute | undefined;
      if (original !== undefined) {
        const geometry = points.geometry;
        const color = geometry.getAttribute('color') as BufferAttribute;
        const mark = geometry.getAttribute('aHighlight') as BufferAttribute | undefined;
        geometry.setAttribute('color', original);
        geometry.deleteAttribute('aHighlight');
        undo.push(() => {
          geometry.setAttribute('color', color);
          if (mark !== undefined) geometry.setAttribute('aHighlight', mark);
        });
      }
    }
    try {
      draw();
    } finally {
      for (const u of undo) u();
    }
  }

  /** 投影の倍率と画素比を合わせる(描くたびに直前に呼ぶ)。オルソは H ÷ orthoHeight、奥行きを 1 にする(§4.23)。 */
  syncView(camera: PerspectiveCamera | OrthographicCamera, heightPx: number, pixelRatio: number): void {
    const ortho = camera instanceof OrthographicCamera;
    this.#uniforms.uOrtho.value = ortho;
    this.#uniforms.uProjScale.value = ortho ? orthoProjectionScale(heightPx, (camera.top - camera.bottom) / camera.zoom) : projectionScale(heightPx, camera.fov);
    this.#uniforms.uPixelRatio.value = pixelRatio;
  }

  setBudget(budget: number): void {
    this.#budget = budget;
  }

  /** 点群の品質の値(選び直さない。範囲が変わったら重みを次の選び直しで求め直す。§4.63)。 */
  setQuality(quality: CloudQuality): void {
    if (quality.range !== this.#quality.range) this.#weightsEye = null;
    this.#quality = quality;
  }

  /**
   * 点群を消すデータセットを替える(§4.45): Group を隠し、消したデータセットのノードを描かず読み込みを取り消す。読み込み済みのノードは捨てない。
   * 重みは次の選び直しで求め直し、点数は今出し直す。
   */
  setHidden(hidden: ReadonlySet<number>): void {
    this.#hidden = new Set(hidden);
    for (const [dataset, g] of this.#groups) g.visible = !this.#hidden.has(dataset);
    for (const n of this.#cache.values()) if (this.#hiddenKey(n.key)) n.value.visible = false;
    this.#cancelLoads((k) => this.#hiddenKey(k));
    this.#weightsEye = null;
    this.#stats();
  }

  /** 鍵のノードが消したデータセットのものか。 */
  #hiddenKey(k: string): boolean {
    return this.#hidden.has(splitKey(k)[0]);
  }

  /** 点群表示に入る・出る。出るときは読み込みを取り消す。 */
  setActive(active: boolean): void {
    this.#active = active;
    this.root.visible = active;
    if (!active) this.#cancelLoads(() => true);
  }

  /** 選び直す。 */
  update(camera: PerspectiveCamera | OrthographicCamera, height: number): void {
    if (!this.#active) return;
    const trees = [...this.#trees.values()].filter((t) => !this.#failed.has(t.dataset) && !this.#hidden.has(t.dataset));
    this.#selected = this.#selector.select({ camera, height }, trees, this.#budget, this.#crop?.box ?? null, this.#datasetWeights(camera), this.#quality);
    const selectedKeys = new Set(this.#selected.map((s) => key(s.dataset, s.name)));
    this.#time++;
    this.#cache.touch(selectedKeys, this.#time);
    this.#cancelLoads((k) => !selectedKeys.has(k));
    for (const n of this.#cache.values()) {
      n.value.visible = selectedKeys.has(n.key) && this.#uploaded.has(n.key);
      if (n.value.visible && this.#preview !== null) this.#syncPreview(n.key, n.value);
    }
    for (const removed of this.#cache.evict(this.#budget, selectedKeys)) this.#disposeNode(removed.key, removed.value);
    this.#applySpacings();
    this.#pump();
    this.#stats();
    if (this.#overlapRetry.size > 0) {
      for (const k of this.#overlapRetry) this.#overlapQueue.add(k);
      this.#overlapRetry.clear();
      this.#pumpOverlap();
    }
  }

  /** データセットの重み: オルソは null(全部 1)。パースペクティブはカメラの位置が前に求めたときと変わったときだけ求め直す(§5.14)。出しているデータセットだけで求める(§4.45)。 */
  #datasetWeights(camera: PerspectiveCamera | OrthographicCamera): Map<number, number> | null {
    if (camera instanceof OrthographicCamera) {
      this.#weightsEye = null;
      return null;
    }
    const eye = camera.getWorldPosition(new Vector3());
    if (this.#weights === null || this.#weightsEye === null || !this.#weightsEye.equals(eye)) {
      this.#weights = datasetWeights([eye.x, eye.y, eye.z], this.#spots, [...this.#trees.keys()].filter((ds) => !this.#hidden.has(ds)), this.#quality.range, this.#overlapEnabled ? OVERLAP_DATASET_WEIGHT_MAX : Infinity);
      this.#weightsEye = eye;
    }
    return this.#weights;
  }

  /**
   * 描くたびに直前に呼ぶ: 載せる列の先頭から MAX_NODE_UPLOADS ノードに描ける印を付け、今選んでいるものを見せる。
   * 列が残れば次の描画を求める(§5.14)。印を付けた数を返す。
   */
  flushUploads(): number {
    if (this.#uploads.length === 0) return 0;
    const batch = this.#uploads.splice(0, MAX_NODE_UPLOADS);
    const selectedKeys = new Set(this.#selected.map((s) => key(s.dataset, s.name)));
    for (const k of batch) {
      const n = this.#cache.get(k);
      if (n === undefined) continue;
      this.#uploaded.add(k);
      n.value.visible = this.#active && selectedKeys.has(k) && !this.#hiddenKey(k);
      if (n.value.visible && this.#preview !== null) this.#syncPreview(k, n.value);
    }
    this.#applySpacings();
    this.#stats();
    if (this.#uploads.length > 0) this.#events.changed();
    return batch.length;
  }

  /** 載せる列に待っているノードの数(試験と状態の確かめ用)。 */
  get pendingUploads(): number {
    return this.#uploads.length;
  }
  /** 描いているノード(選ばれて読み込み済み)の名前から、各ノードの材質の点の間隔を求め直す(§5.14)。 */
  #applySpacings(): void {
    const drawn = new Map<number, Map<string, Points>>();
    for (const n of this.#cache.values()) {
      if (!n.value.visible) continue;
      const [dataset, name] = splitKey(n.key);
      let names = drawn.get(dataset);
      if (names === undefined) drawn.set(dataset, (names = new Map()));
      names.set(name, n.value);
    }
    for (const [dataset, names] of drawn) {
      const spacings = nodeSpacings(names.keys(), this.#rootSpacing.get(dataset)!);
      for (const [name, points] of names) setMaterialSpacing(points.material as ShaderMaterial, spacings.get(name) as number);
    }
  }

  #pump(): void {
    const client = this.#client();
    if (client === null) return;
    for (const s of this.#selected) {
      if (this.#loading.size >= MAX_NODE_LOADS) break;
      const k = key(s.dataset, s.name);
      // 消したデータセットは、消す前の選び直しで選んだノードでも頼まない(取り消した読み込みの後始末から呼ばれるため。§4.45)。
      if (this.#cache.has(k) || this.#loading.has(k) || this.#failed.has(s.dataset) || this.#hidden.has(s.dataset)) continue;
      const controller = new AbortController();
      this.#loading.set(k, controller);
      client
        .request('cloudNode', { dataset: s.dataset, node: s.name }, 'cloudNode', { signal: controller.signal })
        .then(
          (data) => {
            if (this.#loading.get(k) !== controller) return;
            const tree = this.#trees.get(s.dataset);
            const group = this.#groups.get(s.dataset);
            if (tree === undefined || group === undefined) return;
            const geometry = new BufferGeometry();
            geometry.setAttribute('position', new BufferAttribute(data.positions, 3));
            geometry.setAttribute('color', new BufferAttribute(data.colors, 3, true));
            applyOverlapMarks(geometry, data.overlapMarks);
            const hex = colorOfDataset(this.#colors, s.dataset);
            this.#appliedColors.set(s.dataset, hex);
            const points = new Points(geometry, createCloudMaterial(this.#uniforms, this.#rootSpacing.get(s.dataset)!, datasetColorRgb(hex)));
            setMaterialTranslucent(points.material, this.#uniforms.uOpacity.value < 1);
            const box = nodeBox(tree.rootBox, s.name);
            points.position.set(box.min[0], box.min[1], box.min[2]);
            points.frustumCulled = false;
            points.name = k;
            group.add(points);
            this.#cache.add(k, data.points, points, this.#time);
            points.visible = false;
            this.#uploads.push(k);
            points.userData['overlapGeneration'] = data.overlapGeneration;
            if (data.overlapGeneration !== this.#overlapGeneration) {
              this.#overlapQueue.add(k);
              this.#pumpOverlap();
            }
          },
          (error: unknown) => {
            if (isAborted(error)) return;
            this.#fail(s.dataset, error);
          },
        )
        .finally(() => {
          if (this.#loading.get(k) === controller) this.#loading.delete(k);
          this.#pump();
          this.#stats();
          this.#events.changed();
        });
    }
  }

  #fail(dataset: number, error: unknown): void {
    if (this.#failed.has(dataset)) return;
    this.#failed.add(dataset);
    this.#cancelLoads((k) => k.startsWith(`${dataset}/`));
    for (const n of this.#cache.removeWhere((n) => n.key.startsWith(`${dataset}/`))) this.#disposeNode(n.key, n.value);
    this.#events.failed(dataset, error);
  }

  /** データセットを描かない(準備の失敗)。 */
  markFailed(dataset: number): void {
    this.#failed.add(dataset);
  }

  #cancelLoads(predicate: (k: string) => boolean): void {
    for (const [k, c] of [...this.#loading.entries()]) {
      if (!predicate(k)) continue;
      this.#loading.delete(k);
      c.abort();
    }
  }

  #stats(): void {
    let drawn = 0;
    for (const n of this.#cache.values()) if (n.value.visible) drawn += n.points;
    this.#events.stats(drawn, this.#loading.size);
  }

  #disposeNode(k: string, points: Points): void {
    this.#uploaded.delete(k);
    const i = this.#uploads.indexOf(k);
    if (i >= 0) this.#uploads.splice(i, 1);
    this.#disposePoints(points);
  }

  #disposePoints(points: Points): void {
    points.removeFromParent();
    points.geometry.dispose();
    (points.material as ShaderMaterial).dispose();
  }

  /** 床の点を選ぶ候補: 今描いているノード(詳細設計 §4.27。描いていないノードと消したデータセットのノードは見ない。§4.45)。クロップの箱を添える(§4.23)。 */
  pickNodes(): PickNode[] {
    const out: PickNode[] = [];
    for (const n of this.#cache.values()) {
      const points = n.value;
      const group = points.parent;
      if (!points.visible || group === null || this.#hiddenKey(n.key)) continue;
      const position = points.geometry.getAttribute('position');
      const offset: Vec3 = [points.position.x, points.position.y, points.position.z];
      const tree = this.#trees.get(Number(n.key.split('/')[0]));
      if (tree === undefined) continue;
      const box = nodeBox(tree.rootBox, n.key.split('/')[1] as string);
      const marks = this.#overlapEnabled ? ((points.geometry.getAttribute(OVERLAP_ATTRIBUTE)?.array as ArrayLike<number> | undefined) ?? null) : null;
      out.push({ box: siteBox(box, group.matrix), offset, matrix: group.matrix, positions: position.array as ArrayLike<number>, crop: this.#crop?.inverse ?? null, marks });
    }
    return out;
  }

  /**
   * 点の強調(機能設計 §2.19): prism の中の点を強調色(マゼンタ)で描く。判定は highlight.worker.ts へ送り、古い世代の結果は捨てる。
   * null で元の色へ戻す(元の色の配列は持ったまま差し替える)。描いていないノードと消したデータセットのノードは元の色へ戻す(§4.45)。
   */
  highlight(request: ((positions: Float32Array, min: Vec3, rotation: readonly number[], translation: readonly number[]) => Promise<Uint8Array>) | null): void {
    // 点群のプレビューの間は強調を止める(§4.53)。
    if (this.#preview !== null) request = null;
    const generation = ++this.#highlightGeneration;
    for (const n of this.#cache.values()) {
      const points = n.value;
      const original = (points.userData['originalColor'] as BufferAttribute | undefined) ?? (points.geometry.getAttribute('color') as BufferAttribute);
      if (request === null || !points.visible || this.#hiddenKey(n.key)) {
        if (points.userData['originalColor'] !== undefined) {
          points.geometry.setAttribute('color', original);
          points.geometry.deleteAttribute('aHighlight');
          delete points.userData['originalColor'];
        }
        continue;
      }
      const group = points.parent;
      if (group === null) continue;
      const e = group.matrix.elements;
      const positions = Float32Array.from(points.geometry.getAttribute('position').array as ArrayLike<number>);
      void request(positions, [points.position.x, points.position.y, points.position.z], [e[0]!, e[4]!, e[8]!, e[1]!, e[5]!, e[9]!, e[2]!, e[6]!, e[10]!], [e[12]!, e[13]!, e[14]!]).then((flags) => {
        if (generation !== this.#highlightGeneration) return;
        const colors = Float32Array.from(original.array as ArrayLike<number>, (v) => v / (original.normalized ? 255 : 1));
        for (let i = 0; i < flags.length; i++) {
          if (flags[i] !== 1) continue;
          colors[i * 3] = ((POINT_HIGHLIGHT_COLOR >> 16) & 0xff) / 255;
          colors[i * 3 + 1] = ((POINT_HIGHLIGHT_COLOR >> 8) & 0xff) / 255;
          colors[i * 3 + 2] = (POINT_HIGHLIGHT_COLOR & 0xff) / 255;
        }
        points.userData['originalColor'] = original;
        points.geometry.setAttribute('color', new BufferAttribute(colors, 3));
        // データセットの色で描くときも強調の点は強調色のまま(§4.48)。
        points.geometry.setAttribute('aHighlight', new BufferAttribute(Float32Array.from(flags, (f) => (f === 1 ? 1 : 0)), 1));
        this.#events.changed();
      });
    }
  }

  /**
   * 点群のプレビューの判定を替える(§4.53)。判定を当てるときは先に強調を止め、世代を進めて、描いているノードにすぐ当てる
   * (描いていないノードは描くときに当てる)。null で全ノードを元の色と点へ戻す。
   */
  setCloudPreview(judge: CloudPreviewJudge | null): void {
    if (judge !== null) this.highlight(null);
    this.#preview = judge;
    this.#previewGeneration++;
    for (const n of this.#cache.values()) {
      if (judge === null) {
        this.#restorePreview(n.value);
        delete n.value.userData['previewGeneration'];
      } else if (n.value.visible) {
        this.#syncPreview(n.key, n.value);
      }
    }
    this.#events.changed();
  }

  /**
   * ノードに今の世代の判定を当てる(当て済みなら何もしない)。ノードの箱をサイト座標へ写した箱がどのボリュームとも交わらなければ点を見ずに元へ戻す。
   * 差し替える色は元の色の配列から作り、元の配列は userData の previewOriginalColor に残す。
   */
  #syncPreview(k: string, points: Points): void {
    const judge = this.#preview;
    if (judge === null || points.userData['previewGeneration'] === this.#previewGeneration) return;
    points.userData['previewGeneration'] = this.#previewGeneration;
    const group = points.parent;
    const [dataset, name] = splitKey(k);
    const tree = this.#trees.get(dataset);
    const original = (points.userData['previewOriginalColor'] as BufferAttribute | undefined) ?? (points.geometry.getAttribute('color') as BufferAttribute);
    const e = group?.matrix.elements;
    const result =
      group === null || tree === undefined || e === undefined || !judge.intersects(siteBox(nodeBox(tree.rootBox, name), group.matrix))
        ? null
        : previewNodeColors(
            points.geometry.getAttribute('position').array as ArrayLike<number>,
            [points.position.x, points.position.y, points.position.z],
            { rotation: [e[0]!, e[4]!, e[8]!, e[1]!, e[5]!, e[9]!, e[2]!, e[6]!, e[10]!], translation: [e[12]!, e[13]!, e[14]!] },
            original.array as ArrayLike<number>,
            original.normalized ? 255 : 1,
            judge,
          );
    if (result === null) {
      this.#restorePreview(points);
      return;
    }
    points.userData['previewOriginalColor'] = original;
    points.geometry.setAttribute('color', new BufferAttribute(result.colors, 3));
    points.geometry.setAttribute('aPreview', new BufferAttribute(result.marks, 1));
  }

  /** プレビューの差し替えを元の色の配列へ戻し、印を外す。 */
  #restorePreview(points: Points): void {
    const original = points.userData['previewOriginalColor'] as BufferAttribute | undefined;
    if (original === undefined) return;
    points.geometry.setAttribute('color', original);
    points.geometry.deleteAttribute('aPreview');
    delete points.userData['previewOriginalColor'];
  }

  reset(): void {
    this.#overlapGeneration = 0;
    this.#overlapQueue.clear();
    this.#overlapRetry.clear();
    this.#preview = null;
    this.#cancelLoads(() => true);
    for (const n of this.#cache.clear()) this.#disposePoints(n.value);
    this.#uploads = [];
    this.#uploaded.clear();
    this.#weights = null;
    this.#weightsEye = null;
    for (const g of this.#groups.values()) g.removeFromParent();
    this.#groups.clear();
    this.#trees.clear();
    this.#rootSpacing.clear();
    this.#failed.clear();
    this.#hidden = new Set();
    this.#colors = new Map();
    this.#appliedColors.clear();
    this.#selected = [];
  }
}

/** site_transform の行列。 */
export function siteMatrix(rotation: readonly number[], translation: readonly number[]): Matrix4 {
  const r = rotation;
  return new Matrix4().set(r[0]!, r[1]!, r[2]!, translation[0]!, r[3]!, r[4]!, r[5]!, translation[1]!, r[6]!, r[7]!, r[8]!, translation[2]!, 0, 0, 0, 1);
}

/** 描いた後の GL のエラーが OUT_OF_MEMORY か(GPU のメモリが足りずバッファを作れなかった。§5.14)。 */
export function gpuOutOfMemory(gl: Pick<WebGLRenderingContext, 'getError' | 'OUT_OF_MEMORY'>): boolean {
  return gl.getError() === gl.OUT_OF_MEMORY;
}
