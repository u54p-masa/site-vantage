// 3D モデルの簡易物理の状態と操作(詳細設計 §65.12、機能設計 §65.4・§65.9・§65.10)。three を直に使わず、IPC は索引のキャッシュの口だけを呼ぶ。
// 入切・設定・索引の状態・形の持ち主・判定の結果・契機・接地の控え(§65.22)を持ち、Model3dController へは位置と判定を計算して返すだけの口を出す(層と場面への書き込みはコントローラが行う)。
import { computed, signal } from '@angular/core';
import type { CropBox } from '../../shared/crop.ts';
import { DEFAULT_MODEL_PHYSICS, PHYSICS_INDEX_CHUNK_BYTES, findPhysicsMode, findPhysicsVoxel, type ModelPhysicsPatch, type ModelPhysicsSettings, type PhysicsIndexMode, type PhysicsKeyCloud, type PhysicsIndexKey } from '../../shared/model-physics.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { type ContactModel, type ContactResult, type GroundRef, type Quat, type ShapePort, type ShapePose, groundSkip, insideRange, judgeContact } from '../physics/contact.ts';
import { type DropInput, type DropStart, drop } from '../physics/drop.ts';
import { HeightMapCache } from '../physics/height-map.ts';
import { physicsIndexKey } from '../physics/index-cache.ts';
import { overlapKeyDigest } from '../physics/overlap-key.ts';
import type { IndexRunInput, IndexRunOutcome, IndexRunProgress } from '../physics/index-run.ts';
import { ShapeCache } from '../physics/model-shape.ts';
import { type OccupancyIndex, indexCellSize, indexCount } from '../physics/occupancy-index.ts';
import { PHYSICS_CELL_M, PHYSICS_INDEX_MARGIN_M, PHYSICS_TILE_M } from '../physics/physics-constants.ts';
import { classifyFace, type DropHint } from '../physics/surface-normal.ts';
import { type StartContactRule, type SweepSettings, horizontalBase, startContactRule, sweepMove } from '../physics/sweep.ts';
import type { OverlapJudge } from '../view/cloud-overlap.ts';
import type { HideShape } from '../view/hide-volume.ts';
import type { GizmoAxis } from '../view/model3d/gizmo.ts';
import type { PhysicsTint } from '../view/model3d/physics-marks.ts';
import type { FullResSource } from '../volume/full-res-reader.ts';
import type { SettingsService } from './settings.service.ts';

export type PhysicsIndexState = 'off' | 'noCrop' | 'loading' | 'building' | 'ready' | 'stale' | 'failed';
export type PhysicsFailure = 'hierarchy' | 'invalid' | 'tooMany' | 'tooLarge' | 'memory';
export type PhysicsJudgementKind = 'hit' | 'edge' | 'outside';

export interface PhysicsJudgement {
  readonly id: string;
  readonly kind: PhysicsJudgementKind | null;
  readonly contacts: number;
}

export interface PhysicsStats {
  /** 出来ている索引の方式(状態行の文言を選ぶ)。 */
  readonly kind: PhysicsIndexMode;
  /** ボクセルの数。 */
  readonly indexCount: number;
  readonly voxel: number;
  readonly unreadable: number;
}

/** 全体の設定と開いているサイトの v・索引の方式を合わせた値。 */
export interface PhysicsEffectiveSettings extends ModelPhysicsSettings {
  readonly voxel: number;
  readonly mode: PhysicsIndexMode;
}

/** 層のうち簡易物理が使う口(Model3dLayer が満たす。位置・姿勢・尺度はサイト座標の外側の変形)。 */
export interface PhysicsLayerPort {
  /** 外側の変形(無ければ null)。 */
  pose(id: string): { readonly position: Vec3; readonly quaternion: Quat; readonly scale: Vec3 } | null;
  shapeRevision(id: string): number | null;
  setPhysicsTint(id: string, tint: PhysicsTint | null): void;
  setPhysicsContacts(origin: Vec3 | null, positions: Float32Array | null): void;
}

/** 場面の行のうち簡易物理が読む値。 */
export interface PhysicsRow {
  readonly id: string;
  readonly visible: boolean;
  readonly ready: boolean;
}

/** 開いているサイト(簡易物理の索引の持ち主)。 */
export interface PhysicsSite {
  readonly handle: number;
  readonly instanceId: string;
  readonly siteId: number;
}

/** 階の床(サイト座標。区画は無ければ null)。 */
export interface PhysicsFloor {
  readonly floor: number;
  readonly region: { readonly xMin: number; readonly yMin: number; readonly xMax: number; readonly yMax: number } | null;
}

export interface ModelPhysicsDeps {
  readonly settings: Pick<SettingsService, 'settings' | 'patch'>;
  readonly crop: { settled(): CropBox | null; box(): CropBox | null };
  readonly site: () => PhysicsSite | null;
  readonly sources: () => FullResSource[];
  readonly clouds: () => PhysicsKeyCloud[];
  /** 表示しているデータセットの準備がすべて済んでいる。 */
  readonly ready: () => boolean;
  /** 入っているスペースクリアの立体(サイト座標)。 */
  readonly hide: () => HideShape[];
  /**
   * 重なりの整理の判定(入で表があるときだけ。切・表が無ければ null)と、要約に使う SHA-256(16 進を返す)。無ければ判定は null(§65.5.1・§72.10.5)。
   * 判定が変わったときは立体が変わったときと同じく鍵が替わる。
   */
  readonly overlap?: {
    readonly judge: () => OverlapJudge | null;
    /** 判定がまだ決まっていないか(入で数え終えていない・表を引いている途中。CloudOverlapService.pending)。真の間は鍵を組まず待つ。無ければ偽。 */
    readonly pending?: () => boolean;
    readonly sha256: (bytes: Uint8Array) => Promise<string>;
  };
  readonly layer: () => PhysicsLayerPort | null;
  readonly rows: () => readonly PhysicsRow[];
  readonly floors: () => readonly PhysicsFloor[];
  readonly run: (input: IndexRunInput, signal: AbortSignal, progress: (p: IndexRunProgress) => void) => Promise<IndexRunOutcome>;
  readonly cache: {
    /** chunkBytes は -read の 1 回の長さ(§65.5.4)。 */
    read(handle: number, key: PhysicsIndexKey, chunkBytes: number): Promise<OccupancyIndex | null>;
    /** chunkBytes は -put-chunk の塊の大きさ。 */
    write(handle: number, key: PhysicsIndexKey, index: OccupancyIndex, chunkBytes: number): Promise<boolean>;
    remove(handle: number): Promise<void>;
  };
  /** モデルの形を作る(尺度まで当てた形。作れなければ null)。 */
  readonly buildShape: (id: string, scale: Vec3) => ShapePort | null;
}

/** コントローラへ返す 1 回の結果(位置はサイト座標)。 */
export interface PhysicsOutcome {
  /** 位置を変えるなら新しい位置、変えないなら null。 */
  readonly position: Vec3 | null;
  /** 四元数を変えるなら新しい四元数(dragMove の通れた姿勢)、変えないなら null。 */
  readonly quaternion: Quat | null;
  readonly kind: PhysicsJudgementKind | null;
  /** 接触点(origin からの相対の単精度。無ければ null)。 */
  readonly contacts: Float32Array | null;
  readonly origin: Vec3;
  /** 当たった相手のモデル(上掛けを当てる)。 */
  readonly models: readonly string[];
}

/** Model3dController が使う口(§65.12.2)。 */
export type ModelPhysicsPort = Pick<ModelPhysicsService, 'active' | 'dragBegin' | 'dragMove' | 'dragEnd' | 'settle' | 'judge' | 'dropAt' | 'queueDrop' | 'takeQueued' | 'shapeChanged'>;

/** 試験の口 physicsTuning が渡す値(§65.14)。渡さない項目は今の値のまま。 */
export interface PhysicsTuning {
  /** タイルの一辺の目安(m。1 以上の有限の数)。 */
  readonly tile?: number;
  /** キャッシュの塊の大きさ(バイト。64 KiB 以上 PHYSICS_INDEX_CHUNK_BYTES 以下の整数)。 */
  readonly chunk?: number;
}

/** 塊の大きさの下限(試験の口が受ける値。§65.14)。 */
const TUNING_CHUNK_MIN = 64 * 1024;

/** 要約を求められなかったときに求め直すまでの間(ms。§65.5.1)。 */
const DIGEST_RETRY_MS = 1000;

/** 離した後の落とし直しで「位置が変わった」とみなす距離(m。これ以下なら箱の縁の判定を保つ)。 */
const SETTLE_MOVED_EPS = 1e-6;
const HORIZONTAL: ReadonlySet<GizmoAxis | null> = new Set(['x', 'y', 'xy']);
const sameBox = (a: CropBox | null, b: CropBox | null): boolean => JSON.stringify(a) === JSON.stringify(b);
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** ドラッグの間の規則 B(§65.11・§65.21)と、作った時の索引と設定の値(§65.12.2)。 */
interface DragRule {
  readonly rule: StartContactRule;
  readonly index: OccupancyIndex;
  readonly settingsKey: string;
}

/** 接地の控え(§65.22。どれもサイト座標)。 */
interface GroundNote {
  /** 支持の高さ(サイト座標の z)。 */
  readonly support: number;
  /** 控えた時点の外側の位置。 */
  readonly position: Vec3;
  /** 控えた時点の外側の四元数。 */
  readonly quaternion: Quat;
}

/** ドラッグの間に持つもの(§65.12.2・§65.22)。 */
interface DragState {
  readonly id: string;
  readonly horizontal: boolean;
  readonly wantsRule: boolean;
  /** 当たったまま始まる移動の規則 B(移動・回転だけ。尺度では作らず null)と、作った時の索引と設定の値。 */
  rule: DragRule | null;
  /** dragBegin で読んだ始めの接地の控え(取り消しの書き戻し用。無ければ null)。 */
  readonly start: GroundNote | null;
  /** そのドラッグの今の接地(サイト座標の z。支持に置かれていなければ null)。 */
  ground: number | null;
}

/** 設定の値の比べの鍵(signal が同じ値の新しい写しを出しても作り直さない)。 */
const settingsKey = (s: SweepSettings): string => JSON.stringify(s);

export class ModelPhysicsService {
  readonly #deps: ModelPhysicsDeps;
  readonly indexState = signal<PhysicsIndexState>('off');
  readonly progress = signal<IndexRunProgress | null>(null);
  readonly failure = signal<PhysicsFailure | null>(null);
  readonly stats = signal<PhysicsStats | null>(null);
  readonly judgement = signal<PhysicsJudgement | null>(null);
  /** クロップが無くて入れられなかった(案内を出す)。 */
  readonly needCrop = signal(false);
  readonly settings = computed<PhysicsEffectiveSettings>(() => {
    const s = this.#deps.settings.settings();
    const site = this.#deps.site();
    const rows = site === null ? [] : s.physicsVoxels;
    const voxel = findPhysicsVoxel(rows, site?.instanceId ?? '', site?.siteId ?? 0);
    const mode = findPhysicsMode(rows, site?.instanceId ?? '', site?.siteId ?? 0);
    return { ...(s.modelPhysics ?? DEFAULT_MODEL_PHYSICS), voxel, mode };
  });

  /** 使える索引と、その鍵の文字列。 */
  #index: OccupancyIndex | null = null;
  #indexKey = '';
  /** 走っている用意(キャッシュ → 構築)の鍵と取り消し。 */
  #pendingKey = '';
  /** 求め終えた判定の要約(同じ判定の要約は 1 度だけ求める。§65.5.1)。 */
  readonly #digests = new WeakMap<OverlapJudge, string>();
  /** 要約を求めている判定(求め終えたら refresh し直す)。 */
  #digesting: OverlapJudge | null = null;
  /** 要約を求められなかったときの求め直しの待ち(切・サイトの替わりで消す。§65.5.1)。 */
  #digestRetry: ReturnType<typeof setTimeout> | null = null;
  /** 判定を待っている間に「作り直す」が押された(鍵が組めたら作り直す。§65.12.2)。 */
  #rebuildQueued = false;
  #abort: AbortController | null = null;
  #generation = 0;
  #workerGeneration = 0;
  #siteKey = '';
  readonly #shapes = new ShapeCache();
  readonly #maps = new HeightMapCache();
  readonly #queued = new Map<string, DropHint>();
  /** ドラッグの間に持つもの。規則は始めに作れなかった・索引か設定の値が替わったときは、その回の from で作り直す(§65.12.2)。 */
  #drag: DragState | null = null;
  /** モデルの ID ごとの接地の控え(§65.22)。止めない操作の当たりとドラッグの始めの「今の位置を決めた支持」の正はこれだけ。保存も signal にもしない。 */
  readonly #grounds = new Map<string, GroundNote>();
  /** タイルの一辺と塊の大きさ(試験の口だけが替える。再起動で既定に戻る)。 */
  #tileM = PHYSICS_TILE_M;
  #chunkBytes = PHYSICS_INDEX_CHUNK_BYTES;

  constructor(deps: ModelPhysicsDeps) {
    this.#deps = deps;
  }

  // ---- 状態 ----

  /** 判定を効かせるか: 入っていて、使える索引を持つ(古い索引でもよい。§65.12.1)。 */
  active(): boolean {
    const st = this.indexState();
    return this.settings().enabled && this.#index !== null && st !== 'off' && st !== 'noCrop';
  }

  /** 索引のボクセルの数(索引が無ければ 0)。 */
  indexCount(): number {
    return this.#index === null ? 0 : indexCount(this.#index);
  }

  /** 試験の口が読む索引の方式と数(索引が無ければ null。§65.14)。 */
  index(): { readonly kind: PhysicsIndexMode; readonly count: number } | null {
    return this.#index === null ? null : { kind: this.#index.kind, count: indexCount(this.#index) };
  }

  // ---- 区画の口 ----

  /** 入切(§65.12.2)。確定した箱が無ければ入れずに案内を出す。 */
  setEnabled(on: boolean): void {
    if (on) {
      if (this.#deps.crop.settled() === null) {
        this.needCrop.set(true);
        return;
      }
      this.needCrop.set(false);
      if (!this.settings().enabled) void this.#deps.settings.patch({ modelPhysics: { enabled: true } });
      this.refresh();
      return;
    }
    this.needCrop.set(false);
    if (this.settings().enabled) void this.#deps.settings.patch({ modelPhysics: { enabled: false } });
    this.#dropAll();
    this.indexState.set('off');
  }

  /** 受けた値だけを保存する。occupancyMin は索引の鍵に入るので refresh が作り直し、bottomSpacing は高さマップを捨てる。 */
  setSetting(patch: ModelPhysicsPatch): void {
    void this.#deps.settings.patch({ modelPhysics: patch });
    if (patch.bottomSpacing !== undefined) this.#maps.clear();
    this.refresh();
  }

  /** 開いているサイトの v を保存する(今の方式といっしょに 1 つの行で。索引を作り直す)。 */
  setVoxel(voxel: number): void {
    this.#saveVoxelRow(voxel, this.settings().mode);
  }

  /** 開いているサイトの索引の方式を保存する(今の v といっしょに 1 つの行で。索引を作り直す)。 */
  setMode(mode: PhysicsIndexMode): void {
    this.#saveVoxelRow(this.settings().voxel, mode);
  }

  #saveVoxelRow(voxel: number, mode: PhysicsIndexMode): void {
    const site = this.#deps.site();
    if (site === null) return;
    void this.#deps.settings.patch({ physicsVoxel: { instanceId: site.instanceId, siteId: site.siteId, voxel, mode } });
    this.refresh();
  }

  /** キャッシュを消してから作り直す。 */
  rebuild(): void {
    const site = this.#deps.site();
    const desired = this.#desiredKey();
    if (site === null || desired === null || !this.settings().enabled) return;
    if (desired === 'wait') {
      // 判定を待っている間は黙って捨てず、鍵が組めたら作り直す(refresh が受ける)。
      this.#rebuildQueued = true;
      return;
    }
    this.#rebuildQueued = false;
    this.#stop();
    const generation = this.#generation;
    void this.#deps.cache.remove(site.handle).then(() => {
      if (generation === this.#generation) void this.#prepare(desired.key, desired.judge, false);
    });
  }

  /**
   * タイルの一辺(m)と塊の大きさ(バイト)を替える(試験の口 physicsTuning だけが呼ぶ。§65.12.2・§65.14)。範囲の外の項目は無視し、渡さない項目は今の値のまま。
   * 次の構築(IndexRunInput.tileM)と次の読み書き(read・write の塊の大きさ)から使い、走っている構築と読み書きは替えない。
   */
  setTuning(tuning: PhysicsTuning): void {
    const { tile, chunk } = tuning;
    if (typeof tile === 'number' && Number.isFinite(tile) && tile >= 1) this.#tileM = tile;
    if (Number.isSafeInteger(chunk) && (chunk as number) >= TUNING_CHUNK_MIN && (chunk as number) <= PHYSICS_INDEX_CHUNK_BYTES) this.#chunkBytes = chunk as number;
  }

  /** 構築を止める。失敗にせず、古い索引があれば stale、無ければ off の表示へ(入のまま)。 */
  cancel(): void {
    const st = this.indexState();
    if (st !== 'loading' && st !== 'building') return;
    this.#stop();
    this.progress.set(null);
    this.indexState.set(this.#index !== null ? 'stale' : 'off');
  }

  // ---- 契機(§65.12.3) ----

  /** 設定・箱・サイト・点群・スペースクリアの変化で呼ぶ。今の条件の索引が無ければ用意し、状態を合わせる。 */
  refresh(): void {
    const site = this.#deps.site();
    const siteKey = site === null ? '' : `${site.instanceId}\n${site.siteId}`;
    if (siteKey !== this.#siteKey) {
      // サイトが替わった: 構築を止め、索引・形・判定を捨てる。
      this.#siteKey = siteKey;
      this.#dropAll();
    }
    if (!this.settings().enabled || site === null) {
      if (this.indexState() !== 'off') {
        this.#dropAll();
        this.indexState.set('off');
      }
      return;
    }
    const settled = this.#deps.crop.settled();
    if (settled === null) {
      this.#dropAll();
      this.indexState.set('noCrop');
      return;
    }
    if (!this.#deps.ready()) return;
    const desired = this.#desiredKey();
    if (desired === null || desired === 'wait') return;
    if (this.#rebuildQueued) {
      this.rebuild();
      return;
    }
    const { key, judge } = desired;
    const keyText = JSON.stringify(key);
    if (keyText === this.#indexKey && this.#index !== null) {
      if (this.#pendingKey !== '') this.#stop();
      this.indexState.set(sameBox(this.#deps.crop.box(), settled) ? 'ready' : 'stale');
      return;
    }
    if (keyText === this.#pendingKey) return;
    void this.#prepare(key, judge, true);
  }

  /** 場面の行が変わった: 消えた行の形・高さマップ・上掛け・待ちを捨て、読み込みの済んだ行の形を作る。 */
  rowsChanged(): void {
    const rows = this.#deps.rows();
    const ids = new Set(rows.map((r) => r.id));
    for (const id of this.#shapes.ids()) {
      if (ids.has(id)) continue;
      this.#shapes.delete(id);
      this.#maps.delete(id);
    }
    for (const id of [...this.#queued.keys()]) if (!ids.has(id)) this.#queued.delete(id);
    for (const id of [...this.#grounds.keys()]) if (!ids.has(id)) this.#grounds.delete(id);
    if (!this.settings().enabled) return;
    for (const r of rows) if (r.ready) this.#shape(r.id);
  }

  /** 尺度・補正が替わった(形を作り直す。尺度のドラッグを離した時点)。 */
  shapeChanged(id: string): void {
    this.#grounds.delete(id);
    this.#shapes.delete(id);
    this.#maps.delete(id);
    if (this.settings().enabled) this.#shape(id);
  }

  // ---- コントローラの口(§65.12.2) ----

  dragBegin(id: string, axis: GizmoAxis | null, mode: 'translate' | 'rotate' | 'scale' = 'translate'): void {
    const wantsRule = mode !== 'scale';
    const start = this.#ground(id);
    this.#drag = { id, horizontal: mode === 'translate' && HORIZONTAL.has(axis), wantsRule, rule: null, start, ground: start?.support ?? null };
    // 移動・回転では、押した時の姿勢と今の接地で規則 B を 1 回作って持つ(判定できない間は作らず、最初の dragMove で作る)。
    if (wantsRule) {
      const ctx = this.#context(id);
      if (ctx !== null) this.#drag.rule = this.#makeRule(ctx, ctx.pose, this.#drag);
    }
    this.#clearPaint();
  }

  /**
   * ドラッグの 1 回の移動(from は最後に通れた姿勢、to はギズモが求めた姿勢。位置はサイト座標)。通れた位置と四元数を返す。
   * 水平の移動は拘束した位置、自由移動・Z の軸・回転は to が当たれば from の姿勢・当たらなければ to の姿勢(§65.11)。判定しないなら null。
   */
  dragMove(id: string, from: ShapePose, to: ShapePose): PhysicsOutcome | null {
    const ctx = this.#context(id);
    if (ctx === null || this.#drag?.id !== id) return null;
    const o = ctx.index.origin;
    const local = (p: ShapePose): ShapePose => ({ position: sub(p.position, o), quaternion: p.quaternion });
    const drag = this.#drag;
    let startRule: StartContactRule | undefined;
    if (drag.wantsRule) {
      const rule = drag.rule;
      // 始めに作れなかった・索引か設定の値が替わったら、その回の from と今の接地で作り直す。
      if (rule === null || rule.index !== ctx.index || rule.settingsKey !== settingsKey(ctx.settings)) drag.rule = this.#makeRule(ctx, local(from), drag);
      startRule = drag.rule!.rule;
    }
    const r = sweepMove({ ...ctx.base, settings: ctx.settings }, local(from), local(to), drag.horizontal, startRule, this.#groundI(drag.ground, o));
    const position = add(r.position, o);
    // 戻りの接地があれば返す姿勢で控え、無ければ捨てる。そのドラッグの今の接地も替える(§65.22)。
    drag.ground = r.ground === null ? null : r.ground.support + o[2];
    this.#note(id, drag.ground, position, r.quaternion);
    // 当たったまま始まった移動で、当たりが悪くならない向きへ動けた(free)ときは当たりを出さない。箱の縁は出す(機能設計 §65.8)。
    const contact = r.kind === 'outside' ? 'outside' : r.kind === 'free' && r.contact?.hit === true && r.contact.kind !== 'edge' ? null : r.contact;
    return this.#outcome(id, position, contact, r.quaternion);
  }

  dragEnd(id: string, cancelled: boolean): void {
    if (this.#drag?.id === id) {
      // 取り消しは、押した時の姿勢へ戻るので dragBegin で読んだ始めの控えを書き戻す(始めに無ければ捨てる)。
      if (cancelled) {
        const start = this.#drag.start;
        if (start === null) this.#grounds.delete(id);
        else this.#grounds.set(id, start);
      }
      this.#drag = null;
    }
    if (cancelled) this.#clearPaint();
  }

  /**
   * 回転・尺度・Z の軸・自由移動を離した後の落とし直し(手がかり無し)。
   * ドラッグの最後の 1 回が箱の縁で止めていて、落とし直しで位置が変わらない(支持が無い場合を含む)なら、縁の判定を保つ。位置が変われば落とし直しの判定に従う(機能設計 §65.8)。
   * 手がかりが無いので落とし直しは範囲の外(outside)を返さない。
   */
  settle(id: string): PhysicsOutcome | null {
    const before = this.judgement();
    const edge = before !== null && before.id === id && before.kind === 'edge' ? before : null;
    const from = edge === null ? null : (this.#deps.layer()?.pose(id)?.position ?? null);
    const r = this.#drop(id, null);
    if (edge === null || r === null) return r;
    if (r.position !== null && (from === null || Math.hypot(r.position[0] - from[0], r.position[1] - from[1], r.position[2] - from[2]) > SETTLE_MOVED_EPS)) return r;
    this.judgement.set(edge);
    return { ...r, kind: 'edge', contacts: null, models: [] };
  }

  /** 数値の入力・± のボタン・同時変形の後: 位置を変えずに当たりだけを求める。 */
  judge(id: string): PhysicsOutcome | null {
    const ctx = this.#context(id);
    if (ctx === null) return null;
    // 箱の外へ出す(outside が free)なら、外接箱が範囲から出ている間は判定なしの表示にする(機能設計 §65.7.4)。
    if (ctx.settings.outside === 'free' && !insideRange(ctx.index, ctx.shape.bounds(ctx.pose))) return this.#outcome(id, null, 'outside');
    // 接地の控えが合えば、その支持と今の姿勢の外接箱で作った範囲を当てる(控えは書かない。§65.22)。
    const ground = this.#groundI(this.#ground(id)?.support ?? null, ctx.index.origin);
    const skip = ground === null ? undefined : groundSkip(ground, ctx.shape.bounds(ctx.pose), ctx.settings);
    return this.#outcome(id, null, judgeContact(ctx.index, ctx.shape, ctx.pose, ctx.base.others, ctx.settings, true, undefined, undefined, skip));
  }

  /** 再配置と置いた直後に落とす(手がかりはサイト座標)。範囲の外の手がかりは outside で位置を変えない。keepXY(再配置)は今の xy を保ち、横向きの面のずらしだけを足す。 */
  dropAt(id: string, hint: DropHint | null, keepXY = false): PhysicsOutcome | null {
    return this.#drop(id, hint, keepXY);
  }

  /** 置いた直後の待ちに積む(位置の欄を変えていれば呼び手が法線を外して渡す)。 */
  queueDrop(id: string, hint: DropHint): void {
    this.#queued.set(id, hint);
  }

  /** 置いた直後の待ちを 1 度だけ受ける(無ければ null)。 */
  takeQueued(id: string): DropHint | null {
    const hint = this.#queued.get(id) ?? null;
    this.#queued.delete(id);
    return hint;
  }

  // ---- 中身 ----

  /**
   * 今の条件の鍵と、鍵の要約を求めた判定。箱が無ければ null。重なりの整理の判定がまだ決まっていない(入で数え終えていない・表を引いている途中)か、
   * 判定の要約を求めている途中なら 'wait'(判定が決まる・求め終えると refresh し直す。§65.5.1)。
   */
  #desiredKey(): { readonly key: PhysicsIndexKey; readonly judge: OverlapJudge | null } | 'wait' | null {
    const box = this.#deps.crop.settled();
    if (box === null) return null;
    if (this.#deps.overlap?.pending?.() === true) return 'wait';
    const judge = this.#deps.overlap?.judge() ?? null;
    const overlap = this.#overlapDigest(judge);
    if (overlap === undefined) return 'wait';
    const s = this.settings();
    const key = physicsIndexKey({ mode: s.mode, box, voxel: s.voxel, occupancyMin: s.occupancyMin, margin: PHYSICS_INDEX_MARGIN_M, cell: indexCellSize(s.mode, s.voxel, PHYSICS_CELL_M), hide: this.#deps.hide(), clouds: this.#deps.clouds(), overlap });
    return { key, judge };
  }

  /** 判定の要約(§65.5.1)。判定が null なら null、求め終えていればその値、まだなら求め始めて undefined。 */
  #overlapDigest(judge: OverlapJudge | null): string | null | undefined {
    const port = this.#deps.overlap;
    if (judge === null || port === undefined) return null;
    const known = this.#digests.get(judge);
    if (known !== undefined) return known;
    if (this.#digesting !== judge) {
      this.#digesting = judge;
      overlapKeyDigest(judge, port.sha256).then(
        (digest) => {
          if (digest !== null) this.#digests.set(judge, digest);
          if (this.#digesting !== judge) return;
          this.#digesting = null;
          this.refresh();
        },
        () => {
          // 求められなければ間を置いて求め直す(待ったままにしない)。
          if (this.#digesting !== judge) return;
          this.#digesting = null;
          this.#clearDigestRetry();
          this.#digestRetry = setTimeout(() => {
            this.#digestRetry = null;
            this.refresh();
          }, DIGEST_RETRY_MS);
        },
      );
    }
    return undefined;
  }

  /** キャッシュ → 構築の順に用意する。作り直しの間も古い索引で判定を続け、作り終えたら一度に入れ替える。judge は鍵の要約を求めた判定(構築で負けの点を除く)。 */
  async #prepare(key: PhysicsIndexKey, judge: OverlapJudge | null, useCache: boolean): Promise<void> {
    const site = this.#deps.site();
    if (site === null) return;
    this.#stop();
    const generation = this.#generation;
    const abort = new AbortController();
    this.#abort = abort;
    const keyText = JSON.stringify(key);
    this.#pendingKey = keyText;
    this.failure.set(null);
    if (useCache) {
      this.indexState.set('loading');
      const cached = await this.#deps.cache.read(site.handle, key, this.#chunkBytes);
      if (generation !== this.#generation) return;
      if (cached !== null) {
        this.#adopt(cached, keyText, key.voxel);
        return;
      }
    }
    this.indexState.set('building');
    this.progress.set({ stage: 'hierarchy', done: 0, total: 0 });
    const input: IndexRunInput = { mode: key.mode, sources: this.#deps.sources(), box: key.box, margin: key.margin, cell: key.cell, voxel: key.voxel, occupancyMin: key.occupancyMin, hide: this.#deps.hide(), overlap: judge, generation: ++this.#workerGeneration, tileM: this.#tileM };
    const outcome = await this.#deps.run(input, abort.signal, (p) => {
      if (generation === this.#generation) this.progress.set(p);
    });
    if (generation !== this.#generation) return;
    this.#abort = null;
    this.#pendingKey = '';
    this.progress.set(null);
    if (outcome.ok) {
      this.#adopt(outcome.index, keyText, key.voxel);
      void this.#deps.cache.write(site.handle, key, outcome.index, this.#chunkBytes);
    } else if (outcome.reason === 'aborted') {
      this.indexState.set(this.#index !== null ? 'stale' : 'off');
    } else {
      this.failure.set(outcome.reason);
      this.indexState.set('failed');
    }
  }

  #adopt(index: OccupancyIndex, keyText: string, voxel: number): void {
    this.#abort = null;
    this.#pendingKey = '';
    this.progress.set(null);
    this.#index = index;
    this.#indexKey = keyText;
    this.stats.set({ kind: index.kind, indexCount: indexCount(index), voxel, unreadable: index.unreadable });
    this.indexState.set(sameBox(this.#deps.crop.box(), this.#deps.crop.settled()) ? 'ready' : 'stale');
    for (const r of this.#deps.rows()) if (r.ready) this.#shape(r.id);
  }

  #stop(): void {
    this.#generation++;
    this.#abort?.abort();
    this.#abort = null;
    this.#pendingKey = '';
  }

  /** 索引・形・高さマップ・判定を捨て、上掛けと接触点を消す。 */
  #dropAll(): void {
    this.#stop();
    this.#rebuildQueued = false;
    this.#index = null;
    this.#indexKey = '';
    this.progress.set(null);
    this.stats.set(null);
    this.failure.set(null);
    this.#shapes.clear();
    this.#maps.clear();
    this.#grounds.clear();
    this.#drag = null;
    // 求めている途中の要約が後から失敗・成功しても、捨てた後の待ち・refresh を作らない(求め終えた値は #digests に残る。§65.5.1)。
    this.#digesting = null;
    this.#clearDigestRetry();
    this.#clearPaint();
  }

  #clearDigestRetry(): void {
    if (this.#digestRetry !== null) clearTimeout(this.#digestRetry);
    this.#digestRetry = null;
  }

  #clearPaint(): void {
    const layer = this.#deps.layer();
    if (layer !== null) {
      for (const r of this.#deps.rows()) layer.setPhysicsTint(r.id, null);
      layer.setPhysicsContacts(null, null);
    }
    this.judgement.set(null);
  }

  #shape(id: string): ShapePort | null {
    const layer = this.#deps.layer();
    const pose = layer?.pose(id) ?? null;
    const revision = layer?.shapeRevision(id) ?? null;
    if (pose === null || revision === null) return null;
    return this.#shapes.get(id, revision, pose.scale, () => this.#deps.buildShape(id, pose.scale));
  }

  /**
   * 規則 B を from(I)の姿勢とそのドラッグの今の接地で作り、作った時の索引と設定の値を添える(§65.22)。
   * 水平のドラッグは horizontalBase で底を上げた姿勢で horizontal 真、回転・Z の軸だけ・自由移動は from のまま偽。
   */
  #makeRule(ctx: { readonly index: OccupancyIndex; readonly shape: ShapePort; readonly settings: SweepSettings; readonly base: { readonly others: readonly ContactModel[]; readonly map: DropInput['map'] } }, from: ShapePose, drag: DragState): DragRule {
    const ground = this.#groundI(drag.ground, ctx.index.origin);
    const input = { index: ctx.index, shape: ctx.shape, others: ctx.base.others, settings: ctx.settings };
    const rule = drag.horizontal ? startContactRule(input, horizontalBase({ map: ctx.base.map, settings: ctx.settings }, from, ground), ground, true) : startContactRule(input, from, ground, false);
    return { rule, index: ctx.index, settingsKey: settingsKey(ctx.settings) };
  }

  /** 接地の控えを読む(§65.22)。層の外側の位置と四元数が控えと完全一致でなければ控えを捨てて null。尺度は比べない。 */
  #ground(id: string): GroundNote | null {
    const note = this.#grounds.get(id);
    if (note === undefined) return null;
    const outer = this.#deps.layer()?.pose(id) ?? null;
    const same = outer !== null && note.position.every((v, a) => v === outer.position[a]) && note.quaternion.every((v, a) => v === outer.quaternion[a]);
    if (same) return note;
    this.#grounds.delete(id);
    return null;
  }

  /** サイト座標の支持の高さを今の索引の I の接地へ直す(無ければ null)。 */
  #groundI(support: number | null, origin: Vec3): GroundRef | null {
    return support === null ? null : { support: support - origin[2] };
  }

  /** 接地の控えを書く(support がサイト座標の z。null なら捨てる)。 */
  #note(id: string, support: number | null, position: Vec3, quaternion: Quat): void {
    if (support === null) this.#grounds.delete(id);
    else this.#grounds.set(id, { support, position, quaternion });
  }

  /** そのモデルの判定の材料(判定しないなら null)。 */
  #context(id: string): {
    readonly index: OccupancyIndex;
    readonly shape: ShapePort;
    readonly pose: ShapePose;
    readonly settings: SweepSettings;
    readonly base: Omit<DropInput, 'settings' | 'position' | 'hint' | 'keepXY'>;
  } | null {
    if (!this.active()) return null;
    const index = this.#index!;
    const layer = this.#deps.layer();
    const outer = layer?.pose(id) ?? null;
    const shape = this.#shape(id);
    if (layer === null || outer === null || shape === null) return null;
    const s = this.settings();
    const o = index.origin;
    const pose: ShapePose = { position: sub(outer.position, o), quaternion: outer.quaternion };
    const shapeKey = this.#shapes.keyOf(id) ?? '';
    const map = this.#maps.get(id, shapeKey, shape, outer.quaternion, s.bottomSpacing);
    if (Number.isNaN(map.lowest)) return null;
    const others: ContactModel[] = this.#deps.rows().flatMap((r) => {
      if (r.id === id) return [];
      const p = layer.pose(r.id);
      if (p === null) return [];
      return [{ id: r.id, shape: r.ready ? this.#shape(r.id) : null, pose: { position: sub(p.position, o), quaternion: p.quaternion }, visible: r.visible }];
    });
    const settings: SweepSettings = { ...s };
    const floors = this.#deps.floors();
    const floorBelow = (x: number, y: number, h: number): number | null => {
      const sx = x + o[0];
      const sy = y + o[1];
      const sh = h + o[2];
      let best: number | null = null;
      for (const f of floors) {
        if (f.floor > sh) continue;
        const r = f.region;
        if (r !== null && (sx < r.xMin || sx > r.xMax || sy < r.yMin || sy > r.yMax)) continue;
        if (best === null || f.floor > best) best = f.floor;
      }
      return best === null ? null : best - o[2];
    };
    return { index, shape, pose, settings, base: { index, shape, quaternion: outer.quaternion, map, others, floorBelow } };
  }

  #drop(id: string, hint: DropHint | null, keepXY = false): PhysicsOutcome | null {
    const ctx = this.#context(id);
    if (ctx === null) return null;
    const o = ctx.index.origin;
    const start: DropStart | null = hint === null ? null : { point: sub(hint.point, o), face: classifyFace(hint.normal) };
    const r = drop({ ...ctx.base, settings: ctx.settings, position: ctx.pose.position, hint: start, keepXY });
    const position = add(r.position, o);
    // 支持に置いたときは返す位置と今の四元数で接地を控え、他の種類では捨てる(§65.22)。
    this.#note(id, r.ground === null ? null : r.ground.support + o[2], position, ctx.pose.quaternion);
    if (r.kind === 'outside') return this.#outcome(id, null, 'outside');
    if (r.kind === 'unsupported') return this.#outcome(id, null, null);
    return this.#outcome(id, position, r.contact);
  }

  /** 判定を上掛けと接触点の形にし、judgement を当てる。 */
  #outcome(id: string, position: Vec3 | null, contact: ContactResult | 'outside' | null, quaternion: Quat | null = null): PhysicsOutcome {
    const origin = this.#index?.origin ?? [0, 0, 0];
    if (contact === 'outside') {
      this.judgement.set({ id, kind: 'outside', contacts: 0 });
      return { position, quaternion, kind: 'outside', contacts: null, origin, models: [] };
    }
    const kind: PhysicsJudgementKind | null = contact === null || !contact.hit ? null : contact.kind === 'edge' ? 'edge' : 'hit';
    const points = contact === null || contact.contacts.length === 0 ? null : new Float32Array(contact.contacts.flat());
    this.judgement.set(kind === null ? null : { id, kind, contacts: contact?.contacts.length ?? 0 });
    return { position, quaternion, kind, contacts: points, origin, models: contact?.models ?? [] };
  }
}
