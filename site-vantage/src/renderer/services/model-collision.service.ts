// 3D モデルと点群の干渉チェックの状態と操作(詳細設計 §61.6、機能設計 §61.4・§61.9)。three を知らず、IPC も呼ばない。
// 移植元は mmview2 `carryin-route/model-collision-session.service.ts`(設定 6 項目・「モデルを非表示」・自動実行・判定中の行)の振る舞い。
// 条件はセッションの間だけ持ち、設定に保存しない。結果は選んでいるモデル 1 つのもので、変形・表示・選択・判定の条件・サイトが変わると捨てる。
// 方式の切り替え(簡易 / 高精度)・クラスターの強調・クラスターへの視点の移動は origin/moha-devel-main の mmview2 `melco-collision/melco-collision-session.service.ts` の振る舞い(詳細設計 §61.12・§61.13)。
import { computed, signal } from '@angular/core';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import {
  DEFAULT_COLLISION_CONDITIONS,
  judgeBox,
  parseBoxMargin,
  parseGroundMargin,
  parseSphereRadius,
  previewBoxes,
  type CollisionConditions,
  type CollisionPose,
  type CollisionPreview,
  type JudgeBox,
} from '../model-collision/collision-judge.ts';
import { clusterFocusRadius, type CollisionCluster } from '../model-collision/collision-clusters.ts';
import { meshJudgeBox, type MeshSurfacePort } from '../model-collision/collision-mesh-judge.ts';
import type { CollisionOutcome, CollisionProgress, CollisionResult, CollisionRunInput } from '../model-collision/collision-run.ts';
import type { FullResSource } from '../volume/full-res-reader.ts';
import { type OperationMode, type SceneRow, transformOf } from './model3d-scene.service.ts';

export type CollisionState = 'idle' | 'running' | 'done' | 'failed';
export type CollisionBlocked = 'hidden' | 'loading' | 'noShape' | 'preparing' | null;
export type CollisionFailureReason = 'hierarchy' | 'invalid' | 'mesh';

/** 自動実行の間引き(ms)。モデルや条件が変わってからこの時間が過ぎたら判定する。 */
export const AUTO_RUN_DELAY_MS = 300;

interface XYZ {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** 3D モデルの層のうち干渉チェックが使う口(Model3dLayer が満たす)。 */
export interface CollisionLayerPort {
  localBox(id: string): { readonly min: XYZ; readonly max: XYZ } | null;
  setCollisionPoints(origin: Vec3 | null, positions: Float32Array | null): void;
  setCollisionPointRadius(radius: number): void;
  setCollisionFlashing(on: boolean): void;
  setCollisionPreview(preview: CollisionPreview | null): void;
  setCheckHidden(id: string | null): void;
  collisionPointCount(): number;
  collisionPointsShown(): boolean;
  /** 重ねたクラスターの点を黄色で手前に描く(null で外す。詳細設計 §61.13)。 */
  setCollisionHighlight(origin: Vec3 | null, positions: Float32Array | null, radius: number): void;
}

/** クラスターへ視点を移す口(3D 表示ができてから付く。SiteViewController.fitSphere が満たす)。 */
export interface CollisionViewPort {
  fitSphere(center: Vec3, radius: number): void;
}

export interface ModelCollisionDeps {
  /** 選んでいる行(無ければ null)。 */
  readonly selected: () => SceneRow | null;
  /** 操作モード(「干渉チェック」のモードにいるあいだだけ、隠しとマージンプレビューを当てる)。 */
  readonly mode: () => OperationMode;
  readonly layer: () => CollisionLayerPort | null;
  readonly sources: () => FullResSource[];
  /** 表示しているデータセットの準備がすべて済んでいる。 */
  readonly ready: () => boolean;
  readonly run: (input: CollisionRunInput, signal: AbortSignal, progress: (p: CollisionProgress) => void) => Promise<CollisionOutcome>;
  /** 高精度のメッシュの表面(尺度を当てた形。形の版と尺度で控える。三角形が無ければ null)。無ければ高精度は失敗にする。 */
  readonly surface?: (id: string, scale: Vec3) => MeshSurfacePort | null;
}

/** 結果を捨てる署名(選択・表示・読み込み・確定した変形)。 */
export function rowSignature(row: SceneRow | null): string {
  return row === null ? '' : JSON.stringify([row.id, row.visible, row.load, transformOf(row.working)]);
}

const toBox = (b: { readonly min: XYZ; readonly max: XYZ }): Box3 => ({ min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] });

const poseOf = (row: SceneRow): CollisionPose => {
  const t = transformOf(row.working);
  return {
    position: [t.position.x, t.position.y, t.position.z],
    quaternion: [t.quaternion.x, t.quaternion.y, t.quaternion.z, t.quaternion.w],
    scale: [t.scale.x, t.scale.y, t.scale.z],
  };
};

export class ModelCollisionService {
  readonly #deps: ModelCollisionDeps;
  #generation = 0;
  #abort: AbortController | null = null;
  #signature = '';
  #autoTimer: ReturnType<typeof setTimeout> | null = null;
  #wasActive = false;
  #view: CollisionViewPort | null = null;

  readonly conditions = signal<CollisionConditions>(DEFAULT_COLLISION_CONDITIONS);
  readonly state = signal<CollisionState>('idle');
  readonly progress = signal<CollisionProgress | null>(null);
  readonly result = signal<CollisionResult | null>(null);
  readonly failure = signal<CollisionFailureReason | null>(null);
  readonly targetId = signal<string | null>(null);
  /** 「モデルを非表示」(mmview2 と同じく条件の組に入れず、結果を消しても戻さない。モードを離れると戻す)。 */
  readonly hideModel = signal(false);
  /** 「干渉チェックの自動実行」(ON のあいだ、モデルや条件を変えるたびに判定し直す)。 */
  readonly autoRun = signal(false);
  /** 自動実行の判定を控えている(「判定中」の行)。 */
  readonly pending = signal(false);
  /** 層が描いている干渉した点の数(見えていなければ 0)。 */
  readonly drawn = signal(0);
  /** 重ねているクラスターの id(無ければ null)。 */
  readonly hoveredCluster = signal<number | null>(null);
  /** 層の変化を数える(blocked の読み直し)。 */
  readonly #layerTick = signal(0);

  readonly running = computed(() => this.state() === 'running');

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
    this.#wasActive = deps.mode() === 'collision';
  }

  /** 「干渉チェック」のモードにいるか。 */
  get active(): boolean {
    return this.#deps.mode() === 'collision';
  }

  /** 層が付いた・中身が替わった(blocked を読み直し、隠しとプレビューを当て直す)。 */
  layerChanged(): void {
    this.#layerTick.update((n) => n + 1);
    const layer = this.#deps.layer();
    if (layer !== null) {
      layer.setCollisionPointRadius(this.conditions().sphereRadius);
      layer.setCollisionFlashing(this.conditions().flashing);
    }
    this.#applyHide();
    this.#applyPreview();
  }

  /** 「実行」(mmview2 `beginRun` + `execute`)。 */
  async run(): Promise<void> {
    this.#cancelAuto();
    await this.#start();
  }

  async #start(): Promise<void> {
    if (this.state() === 'running' || this.blocked() !== null) return;
    const row = this.#deps.selected();
    const layer = this.#deps.layer();
    if (row === null || layer === null) return;
    const local = layer.localBox(row.id);
    const cond = this.conditions();
    const pose = poseOf(row);
    const judge: JudgeBox | null = (cond.meshMode ? meshJudgeBox : judgeBox)(local === null ? null : toBox(local), pose, cond);
    if (judge === null) return;
    this.discard();
    // 高精度: メッシュの表面を用意する(形の版と尺度で控える。三角形が無ければ失敗。melco E-KAN-007 の止め方)。
    const surface = cond.meshMode ? (this.#deps.surface?.(row.id, pose.scale) ?? null) : null;
    if (cond.meshMode && surface === null) {
      this.#signature = rowSignature(row);
      this.targetId.set(row.id);
      this.failure.set('mesh');
      this.state.set('failed');
      this.#applyPreview();
      return;
    }
    const generation = ++this.#generation;
    const abort = new AbortController();
    this.#abort = abort;
    this.#signature = rowSignature(row);
    this.targetId.set(row.id);
    this.state.set('running');
    this.progress.set({ stage: 'hierarchy', done: 0, total: 0, points: 0 });
    // 実行中はガイドを描かない(mmview2 §4.16.2)。
    layer.setCollisionPreview(null);
    const outcome = await this.#deps.run({ sources: this.#deps.sources(), judge, surface }, abort.signal, (p) => {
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
    this.#applyPreview();
  }

  /** クラスターへ視点を移す口を付ける・外す(viewport が 3D 表示の開始と終了で呼ぶ)。 */
  attachView(view: CollisionViewPort | null): void {
    this.#view = view;
  }

  /** クラスターの行に重ねた・外した(重ねたクラスターの点を黄色で強調する。球半径の 1.5 倍。melco `hoverCluster`)。 */
  hoverCluster(id: number | null): void {
    const result = this.result();
    const cluster = id === null || result === null ? undefined : result.clusters.find((c) => c.id === id);
    this.hoveredCluster.set(cluster === undefined ? null : cluster.id);
    this.#deps.layer()?.setCollisionHighlight(cluster === undefined ? null : result!.origin, cluster === undefined ? null : cluster.points, this.conditions().sphereRadius * 1.5);
  }

  /** クラスターへ視点を移す(⌖。今の向きのまま重心が画面の中央に来て、モデルの大きさから決めた距離へ寄る。melco `zoomToCluster` の点群の表示の形)。 */
  focusCluster(id: number): boolean {
    const result = this.result();
    const cluster: CollisionCluster | undefined = result?.clusters.find((c) => c.id === id);
    if (result == null || cluster === undefined || this.#view === null) return false;
    const center: Vec3 = [result.origin[0] + cluster.centroid[0], result.origin[1] + cluster.centroid[1], result.origin[2] + cluster.centroid[2]];
    this.#view.fitSphere(center, clusterFocusRadius(this.#modelRadius()));
    return true;
  }

  /** 選んでいるモデルの外接球の半径(尺度を当てた局所の箱の対角の半分。読めなければ null)。 */
  #modelRadius(): number | null {
    const row = this.#deps.selected();
    const local = row === null ? null : (this.#deps.layer()?.localBox(row.id) ?? null);
    if (row === null || local === null) return null;
    const s = poseOf(row).scale;
    return Math.hypot((local.max.x - local.min.x) * s[0], (local.max.y - local.min.y) * s[1], (local.max.z - local.min.z) * s[2]) / 2;
  }

  /** 判定中なら中止して判定していない状態へ。 */
  cancel(): void {
    if (this.state() !== 'running') return;
    this.#stop();
    this.progress.set(null);
    this.state.set('idle');
    this.#applyPreview();
  }

  /** 「結果クリア」(可視化と結果を消す。「モデルを非表示」は戻さない。mmview2 `clearResults`)。 */
  clear(): void {
    this.#cancelAuto();
    this.discard();
    this.#applyPreview();
  }

  setGroundMargin(raw: string): void {
    const v = parseGroundMargin(raw);
    if (v === null || v === this.conditions().groundMargin) return;
    this.conditions.set({ ...this.conditions(), groundMargin: v });
    this.#conditionChanged();
  }

  setBoxMargin(raw: string): void {
    const v = parseBoxMargin(raw);
    if (v === null || v === this.conditions().boxMargin) return;
    this.conditions.set({ ...this.conditions(), boxMargin: v });
    this.#conditionChanged();
  }

  /** 方式(簡易 / 高精度。melco KS-P01)。判定に効くので結果を捨てる。 */
  setMeshMode(on: boolean): void {
    if (on === this.conditions().meshMode) return;
    this.conditions.set({ ...this.conditions(), meshMode: on });
    this.#conditionChanged();
  }

  setExcludeBottom(on: boolean): void {
    if (on === this.conditions().excludeBottom) return;
    this.conditions.set({ ...this.conditions(), excludeBottom: on });
    this.#conditionChanged();
  }

  /** 球半径: 判定には効かず、描いている点の大きさだけを替える(結果は捨てない)。 */
  setSphereRadius(raw: string): void {
    const v = parseSphereRadius(raw);
    if (v === null || v === this.conditions().sphereRadius) return;
    this.conditions.set({ ...this.conditions(), sphereRadius: v });
    this.#deps.layer()?.setCollisionPointRadius(v);
  }

  setPreviewEnabled(on: boolean): void {
    if (on === this.conditions().previewEnabled) return;
    this.conditions.set({ ...this.conditions(), previewEnabled: on });
    this.#applyPreview();
  }

  setFlashing(on: boolean): void {
    if (on === this.conditions().flashing) return;
    this.conditions.set({ ...this.conditions(), flashing: on });
    this.#deps.layer()?.setCollisionFlashing(on);
  }

  setHideModel(on: boolean): void {
    this.hideModel.set(on);
    this.#applyHide();
  }

  /** 自動実行の ON / OFF。ON にしたときに判定できる状態で結果が無ければ判定する。OFF は控えた判定を取り下げる(結果は残す)。 */
  setAutoRun(on: boolean): void {
    this.autoRun.set(on);
    if (on) this.#scheduleAuto();
    else this.#cancelAuto();
  }

  /** 判定の条件(余裕・底面)が変わった: 結果を捨て、プレビューを描き直し、自動実行なら判定し直す。 */
  #conditionChanged(): void {
    this.discard();
    this.#applyPreview();
    this.#scheduleAuto();
  }

  /** 場面が変わった(行・選択・操作モード): 対象の行の署名が控えと違えば捨て、隠しとプレビューを当て直し、自動実行なら判定し直す。 */
  sceneChanged(): void {
    if ((this.state() === 'running' || this.result() !== null || this.failure() !== null) && rowSignature(this.#deps.selected()) !== this.#signature) this.discard();
    const active = this.active;
    if (this.#wasActive && !active) {
      // モードを離れる: 「モデルを非表示」を戻し、自動実行でなければ結果と可視化も消す(mmview2 の離脱の後始末)。
      this.hideModel.set(false);
      if (!this.autoRun()) this.discard();
    }
    this.#wasActive = active;
    this.#applyHide();
    this.#applyPreview();
    this.#scheduleAuto();
  }

  /** サイトが替わった・閉じた。 */
  siteChanged(): void {
    this.#cancelAuto();
    this.discard();
    this.hideModel.set(false);
    this.#applyHide();
    this.#applyPreview();
  }

  /** 判定中なら中止し、結果と点を捨てて判定していない状態へ(「モデルを非表示」は触らない)。 */
  discard(): void {
    this.#stop();
    const had = this.result() !== null;
    this.result.set(null);
    this.failure.set(null);
    this.progress.set(null);
    this.targetId.set(null);
    this.state.set('idle');
    this.#signature = '';
    if (had) this.#deps.layer()?.setCollisionPoints(null, null);
    if (this.hoveredCluster() !== null) {
      this.hoveredCluster.set(null);
      this.#deps.layer()?.setCollisionHighlight(null, null, this.conditions().sphereRadius * 1.5);
    }
    this.drawn.set(0);
  }

  #stop(): void {
    this.#generation++;
    this.#abort?.abort();
    this.#abort = null;
  }

  /** 自動実行の判定を控える(ON で、判定できて、結果が無いときだけ)。 */
  #scheduleAuto(): void {
    if (!this.autoRun() || this.state() !== 'idle' || this.blocked() !== null) {
      if (this.state() !== 'idle' || this.blocked() !== null || !this.autoRun()) this.#cancelAuto();
      return;
    }
    if (this.#autoTimer !== null) clearTimeout(this.#autoTimer);
    this.pending.set(true);
    this.#autoTimer = setTimeout(() => {
      this.#autoTimer = null;
      this.pending.set(false);
      void this.#start();
    }, AUTO_RUN_DELAY_MS);
  }

  #cancelAuto(): void {
    if (this.#autoTimer !== null) clearTimeout(this.#autoTimer);
    this.#autoTimer = null;
    this.pending.set(false);
  }

  /** 「モデルを非表示」を層へ当てる(モードにいて ON のとき、選んでいる行を 3D 表示の上だけ隠す)。 */
  #applyHide(): void {
    const row = this.#deps.selected();
    this.#deps.layer()?.setCheckHidden(this.hideModel() && this.active && row !== null ? row.id : null);
  }

  /** マージンプレビューを層へ当てる(モードにいて ON で、判定中でないとき)。 */
  #applyPreview(): void {
    const layer = this.#deps.layer();
    if (layer === null) return;
    const row = this.#deps.selected();
    if (!this.active || !this.conditions().previewEnabled || this.state() === 'running' || row === null) {
      layer.setCollisionPreview(null);
      return;
    }
    const local = layer.localBox(row.id);
    // 高精度ではマージンは表面からの距離なので、マージンの箱は描かない(melco `applyPreview` の bboxMarginMeters 0)。
    const cond = this.conditions();
    layer.setCollisionPreview(previewBoxes(local === null ? null : toBox(local), poseOf(row), cond.meshMode ? { ...cond, boxMargin: 0 } : cond));
  }

  /** 結果を層へ写す。 */
  #paint(): void {
    const layer = this.#deps.layer();
    const result = this.result();
    if (layer === null || result === null) return;
    layer.setCollisionPointRadius(this.conditions().sphereRadius);
    layer.setCollisionPoints(result.origin, result.shown);
    layer.setCollisionFlashing(this.conditions().flashing);
    this.drawn.set(layer.collisionPointsShown() ? layer.collisionPointCount() : 0);
  }
}
