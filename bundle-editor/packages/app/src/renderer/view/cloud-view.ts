// 点群の描画と LOD(詳細設計 §4.23・§5.14)。データセットごとの Group に site_transform の行列を当て、ノードごとの Points を
// ノードの箱の最小の角に置く。読み込みは同時に 4 つまで、選ばれなくなったノードの読み込みは取り消す。
import { BufferAttribute, BufferGeometry, Group, Matrix4, Points, PointsMaterial, Vector3, type PerspectiveCamera, type Scene } from 'three';
import { nodeBox, type Box3 } from '../../shared/node-box.ts';
import type { Vec3 } from '../../shared/pano-geometry.ts';
import type { CloudPrepared } from '../../shared/protocol.ts';
import type { BundleSummary } from '../../shared/summary.ts';
import { isAborted, type ReaderClient } from '../services/reader-client.service.ts';
import { MAX_NODE_LOADS } from './constants.ts';
import { LodSelector, type LodSelection, type LodTree } from './lod-selector.ts';
import { NodeCache } from './node-cache.ts';
import type { PickNode } from './point-pick.ts';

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

export interface CloudViewEvents {
  /** 描いている点数・読み込み中の数が変わった。 */
  stats(drawn: number, loading: number): void;
  /** データセットの失敗(1 ノードでも)。 */
  failed(dataset: number, error: unknown): void;
  changed(): void;
}

const key = (dataset: number, name: string): string => `${dataset}/${name}`;

export class CloudView {
  readonly root = new Group();
  readonly #groups = new Map<number, Group>();
  readonly #trees = new Map<number, LodTree>();
  readonly #failed = new Set<number>();
  readonly #cache = new NodeCache<Points>();
  readonly #loading = new Map<string, AbortController>();
  readonly #selector = new LodSelector();
  readonly #material = new PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: true });
  readonly #client: () => ReaderClient | null;
  readonly #events: CloudViewEvents;
  #selected: LodSelection[] = [];
  #highlightGeneration = 0;
  #budget = 1_000_000;
  #time = 0;
  #active = false;

  constructor(scene: Scene, client: () => ReaderClient | null, events: CloudViewEvents) {
    scene.add(this.root);
    this.root.visible = false;
    this.#client = client;
    this.#events = events;
  }

  setSummary(summary: BundleSummary): void {
    this.reset();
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
  }

  get preparedCount(): number {
    return this.#trees.size;
  }

  setPointSize(size: number): void {
    this.#material.size = size;
    this.#material.needsUpdate = true;
  }

  setBudget(budget: number): void {
    this.#budget = budget;
  }

  /** 点群表示に入る・出る。出るときは読み込みを取り消す。 */
  setActive(active: boolean): void {
    this.#active = active;
    this.root.visible = active;
    if (!active) this.#cancelLoads(() => true);
  }

  /** 選び直す。 */
  update(camera: PerspectiveCamera, height: number): void {
    if (!this.#active) return;
    const trees = [...this.#trees.values()].filter((t) => !this.#failed.has(t.dataset));
    this.#selected = this.#selector.select({ camera, height }, trees, this.#budget);
    const selectedKeys = new Set(this.#selected.map((s) => key(s.dataset, s.name)));
    this.#time++;
    this.#cache.touch(selectedKeys, this.#time);
    this.#cancelLoads((k) => !selectedKeys.has(k));
    for (const n of this.#cache.values()) n.value.visible = selectedKeys.has(n.key);
    for (const removed of this.#cache.evict(this.#budget, selectedKeys)) this.#disposePoints(removed.value);
    this.#pump();
    this.#stats();
  }

  #pump(): void {
    const client = this.#client();
    if (client === null) return;
    for (const s of this.#selected) {
      if (this.#loading.size >= MAX_NODE_LOADS) break;
      const k = key(s.dataset, s.name);
      if (this.#cache.has(k) || this.#loading.has(k) || this.#failed.has(s.dataset)) continue;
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
            const points = new Points(geometry, this.#material);
            const box = nodeBox(tree.rootBox, s.name);
            points.position.set(box.min[0], box.min[1], box.min[2]);
            points.frustumCulled = false;
            group.add(points);
            this.#cache.add(k, data.points, points, this.#time);
            points.visible = this.#selected.some((x) => key(x.dataset, x.name) === k);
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
    for (const n of this.#cache.removeWhere((n) => n.key.startsWith(`${dataset}/`))) this.#disposePoints(n.value);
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

  #disposePoints(points: Points): void {
    points.removeFromParent();
    points.geometry.dispose();
  }

  /** 床の点を選ぶ候補: 今描いているノード(詳細設計 §4.27。描いていないノードは見ない)。 */
  pickNodes(): PickNode[] {
    const out: PickNode[] = [];
    for (const n of this.#cache.values()) {
      const points = n.value;
      const group = points.parent;
      if (!points.visible || group === null) continue;
      const position = points.geometry.getAttribute('position');
      const offset: Vec3 = [points.position.x, points.position.y, points.position.z];
      const tree = this.#trees.get(Number(n.key.split('/')[0]));
      if (tree === undefined) continue;
      const box = nodeBox(tree.rootBox, n.key.split('/')[1] as string);
      out.push({ box: siteBox(box, group.matrix), offset, matrix: group.matrix, positions: position.array as ArrayLike<number> });
    }
    return out;
  }

  /**
   * 点の強調(機能設計 §2.19): prism の中の点を橙で描く。判定は highlight.worker.ts へ送り、古い世代の結果は捨てる。
   * null で元の色へ戻す(元の色の配列は持ったまま差し替える)。
   */
  highlight(request: ((positions: Float32Array, min: Vec3, rotation: readonly number[], translation: readonly number[]) => Promise<Uint8Array>) | null): void {
    const generation = ++this.#highlightGeneration;
    for (const n of this.#cache.values()) {
      const points = n.value;
      const original = (points.userData['originalColor'] as BufferAttribute | undefined) ?? (points.geometry.getAttribute('color') as BufferAttribute);
      if (request === null || !points.visible) {
        if (points.userData['originalColor'] !== undefined) {
          points.geometry.setAttribute('color', original);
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
          colors[i * 3] = 1;
          colors[i * 3 + 1] = 0.6;
          colors[i * 3 + 2] = 0.18;
        }
        points.userData['originalColor'] = original;
        points.geometry.setAttribute('color', new BufferAttribute(colors, 3));
        this.#events.changed();
      });
    }
  }

  reset(): void {
    this.#cancelLoads(() => true);
    for (const n of this.#cache.clear()) this.#disposePoints(n.value);
    for (const g of this.#groups.values()) g.removeFromParent();
    this.#groups.clear();
    this.#trees.clear();
    this.#failed.clear();
    this.#selected = [];
  }
}

/** site_transform の行列。 */
export function siteMatrix(rotation: readonly number[], translation: readonly number[]): Matrix4 {
  const r = rotation;
  return new Matrix4().set(r[0]!, r[1]!, r[2]!, translation[0]!, r[3]!, r[4]!, r[5]!, translation[1]!, r[6]!, r[7]!, r[8]!, translation[2]!, 0, 0, 0, 1);
}
