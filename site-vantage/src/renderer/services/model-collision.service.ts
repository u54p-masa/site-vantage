// 3D モデルと点群の干渉チェックの状態と操作(詳細設計 §61.6、機能設計 §61.4・§61.9)。three を知らず、IPC も呼ばない。
// 条件はセッションの間だけ持ち、設定に保存しない。結果は選んでいるモデル 1 つのもので、変形・表示・選択・条件・サイトが変わると捨てる。
import { computed, signal } from '@angular/core';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { DEFAULT_COLLISION_CONDITIONS, judgeBox, parseBoxMargin, parseGroundMargin, type CollisionConditions, type JudgeBox } from '../model-collision/collision-judge.ts';
import type { CollisionOutcome, CollisionProgress, CollisionResult, CollisionRunInput } from '../model-collision/collision-run.ts';
import type { FullResSource } from '../volume/full-res-reader.ts';
import { transformOf, type SceneRow } from './model3d-scene.service.ts';

export type CollisionState = 'idle' | 'running' | 'done' | 'failed';
export type CollisionBlocked = 'hidden' | 'loading' | 'noShape' | 'preparing' | null;
export type CollisionFailureReason = 'hierarchy' | 'invalid';

interface XYZ {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** 3D モデルの層のうち干渉チェックが使う口(Model3dLayer が満たす)。 */
export interface CollisionLayerPort {
  localBox(id: string): { readonly min: XYZ; readonly max: XYZ } | null;
  setCollisionPoints(origin: Vec3 | null, positions: Float32Array | null): void;
  setCollisionPointsVisible(visible: boolean): void;
  setCheckHidden(id: string | null): void;
  collisionPointCount(): number;
  collisionPointsShown(): boolean;
}

export interface ModelCollisionDeps {
  /** 選んでいる行(無ければ null)。 */
  readonly selected: () => SceneRow | null;
  readonly layer: () => CollisionLayerPort | null;
  readonly sources: () => FullResSource[];
  /** 表示しているデータセットの準備がすべて済んでいる。 */
  readonly ready: () => boolean;
  readonly run: (input: CollisionRunInput, signal: AbortSignal, progress: (p: CollisionProgress) => void) => Promise<CollisionOutcome>;
}

/** 結果を捨てる署名(選択・表示・読み込み・確定した変形)。 */
export function rowSignature(row: SceneRow | null): string {
  return row === null ? '' : JSON.stringify([row.id, row.visible, row.load, transformOf(row.working)]);
}

const toBox = (b: { readonly min: XYZ; readonly max: XYZ }): Box3 => ({ min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] });

export class ModelCollisionService {
  readonly #deps: ModelCollisionDeps;
  #generation = 0;
  #abort: AbortController | null = null;
  #signature = '';

  readonly conditions = signal<CollisionConditions>(DEFAULT_COLLISION_CONDITIONS);
  readonly state = signal<CollisionState>('idle');
  readonly progress = signal<CollisionProgress | null>(null);
  readonly result = signal<CollisionResult | null>(null);
  readonly failure = signal<CollisionFailureReason | null>(null);
  readonly targetId = signal<string | null>(null);
  readonly showPoints = signal(true);
  readonly hideModel = signal(false);
  /** 層が描いている干渉した点の数(見えていなければ 0)。 */
  readonly drawn = signal(0);
  /** 層の変化を数える(blocked の読み直し)。 */
  readonly #layerTick = signal(0);

  /** 始められない理由(始められるなら null)。 */
  readonly blocked = computed<CollisionBlocked>(() => {
    this.#layerTick();
    const row = this.#deps.selected();
    if (row === null || !row.visible) return 'hidden';
    if (row.load !== 'ready') return 'loading';
    if (this.#deps.layer()?.localBox(row.id) == null) return 'noShape';
    return this.#deps.ready() ? null : 'preparing';
  });

  constructor(deps: ModelCollisionDeps) {
    this.#deps = deps;
  }

  /** 層が付いた・中身が替わった(blocked を読み直す)。 */
  layerChanged(): void {
    this.#layerTick.update((n) => n + 1);
  }

  async run(): Promise<void> {
    if (this.state() === 'running' || this.blocked() !== null) return;
    const row = this.#deps.selected();
    const layer = this.#deps.layer();
    if (row === null || layer === null) return;
    const local = layer.localBox(row.id);
    const t = transformOf(row.working);
    const judge: JudgeBox | null = judgeBox(local === null ? null : toBox(local), {
      position: [t.position.x, t.position.y, t.position.z],
      quaternion: [t.quaternion.x, t.quaternion.y, t.quaternion.z, t.quaternion.w],
      scale: [t.scale.x, t.scale.y, t.scale.z],
    }, this.conditions());
    if (judge === null) return;
    this.discard();
    const generation = ++this.#generation;
    const abort = new AbortController();
    this.#abort = abort;
    this.#signature = rowSignature(row);
    this.targetId.set(row.id);
    this.state.set('running');
    this.progress.set({ stage: 'hierarchy', done: 0, total: 0, points: 0 });
    const outcome = await this.#deps.run({ sources: this.#deps.sources(), judge }, abort.signal, (p) => {
      if (generation === this.#generation) this.progress.set(p);
    });
    if (generation !== this.#generation) return;
    this.#abort = null;
    this.progress.set(null);
    if (outcome.ok) {
      this.result.set(outcome.result);
      this.state.set('done');
      this.#paint();
    } else if (outcome.reason === 'aborted') {
      this.state.set('idle');
    } else {
      this.failure.set(outcome.reason);
      this.state.set('failed');
    }
  }

  /** 判定中なら中止して判定していない状態へ。 */
  cancel(): void {
    if (this.state() !== 'running') return;
    this.#stop();
    this.progress.set(null);
    this.state.set('idle');
  }

  /** 「結果を消す」。 */
  clear(): void {
    this.discard();
  }

  setGroundMargin(raw: string): void {
    const v = parseGroundMargin(raw);
    if (v === null || v === this.conditions().groundMargin) return;
    this.conditions.set({ ...this.conditions(), groundMargin: v });
    this.discard();
  }

  setBoxMargin(raw: string): void {
    const v = parseBoxMargin(raw);
    if (v === null || v === this.conditions().boxMargin) return;
    this.conditions.set({ ...this.conditions(), boxMargin: v });
    this.discard();
  }

  setExcludeBottom(on: boolean): void {
    if (on === this.conditions().excludeBottom) return;
    this.conditions.set({ ...this.conditions(), excludeBottom: on });
    this.discard();
  }

  setShowPoints(on: boolean): void {
    this.showPoints.set(on);
    if (this.result() !== null) this.#paint();
  }

  setHideModel(on: boolean): void {
    this.hideModel.set(on);
    if (this.result() !== null) this.#paint();
  }

  /** 場面が変わった: 対象の行の署名が控えと違えば捨てる。 */
  sceneChanged(): void {
    if (this.state() !== 'running' && this.result() === null) return;
    if (rowSignature(this.#deps.selected()) !== this.#signature) this.discard();
  }

  /** サイトが替わった・閉じた。 */
  siteChanged(): void {
    this.discard();
  }

  /** 判定中なら中止し、結果と点と隠しを捨てて判定していない状態へ。 */
  discard(): void {
    this.#stop();
    const had = this.result() !== null || this.hideModel();
    this.result.set(null);
    this.failure.set(null);
    this.progress.set(null);
    this.targetId.set(null);
    this.hideModel.set(false);
    this.state.set('idle');
    this.#signature = '';
    if (had) {
      const layer = this.#deps.layer();
      layer?.setCollisionPoints(null, null);
      layer?.setCheckHidden(null);
    }
    this.drawn.set(0);
  }

  #stop(): void {
    this.#generation++;
    this.#abort?.abort();
    this.#abort = null;
  }

  /** 結果を層へ写す。 */
  #paint(): void {
    const layer = this.#deps.layer();
    const result = this.result();
    if (layer === null || result === null) return;
    layer.setCollisionPoints(result.origin, result.shown);
    layer.setCollisionPointsVisible(this.showPoints());
    layer.setCheckHidden(this.hideModel() ? this.targetId() : null);
    this.drawn.set(layer.collisionPointsShown() ? layer.collisionPointCount() : 0);
  }
}
