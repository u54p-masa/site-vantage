// 3D モデルの場面の状態(詳細設計 §14.8.1)。three を知らず、IPC も呼ばない。
// 3D 表示の変形は Model3dLayer の外側の行列が正で、確定(ギズモを離す・数値の入力・再配置)のたびに値をここへ写して未保存の印を付ける。
// 描き直しは 1 操作 1 回(MM model3d-cad 詳細設計 §5.22 と同じ)。
import { computed, signal } from '@angular/core';
import type { PlacementAttribute, PlacementInput, PlacementRecord, Point3, Quaternion4, VersionedDto } from '../../shared/model3d-api.ts';
import type { ErrorKind } from '../../shared/result.ts';

export type OperationMode = 'move' | 'rotate' | 'scale' | 'relocate' | 'deform' | 'collision';
export type CoordinateSpace = 'site' | 'object';
export type RowLoadState = 'idle' | 'loading' | 'ready' | 'failed';

/** 競合の下書き(機能設計 §13.15.3)。removed は他者の削除、versionChanged は戻した下書きの版の違い、overwritten は段 B の上書き。 */
export interface ConflictDraft {
  readonly reason: 'removed' | 'versionChanged' | 'overwritten';
  /** 保存先に記録が残っているか(破棄で今の記録へ置き換えるか、行を消すか)。 */
  readonly recordExists: boolean;
}

/** 位置(サイト座標 m)・姿勢・スケール。 */
export interface SceneTransform {
  readonly position: Point3;
  readonly quaternion: Quaternion4;
  readonly scale: Point3;
}

export interface SceneRow {
  readonly id: string;
  /** 最後に読んだ記録。 */
  readonly record: PlacementRecord;
  /** 読んだ版(保存の条件)。 */
  readonly version: string;
  /** 知らない版の記録は書けない。 */
  readonly writable: boolean;
  /** 今の中身(確定した変形と属性を記録に重ねたもの)。保存でこれを書く。 */
  readonly working: PlacementInput;
  readonly dirty: boolean;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly edges: boolean;
  readonly transparent: boolean;
  readonly boundingBox: boolean;
  readonly load: RowLoadState;
  /** 読み込みの失敗の種別(load が failed のとき)。 */
  readonly loadError: ErrorKind | null;
  readonly conflict: ConflictDraft | null;
}

/** 確定 1 件。属性の null は消す。 */
export interface SceneCommit {
  readonly id: string;
  readonly transform?: Partial<SceneTransform>;
  readonly attributes?: Readonly<Record<string, string | null>>;
}

/** スケールの属性(MM `scaleAttributesOf` と同じ名前と書き方)。 */
export const SCALE_ATTRIBUTES = ['mmviewScaleX', 'mmviewScaleY', 'mmviewScaleZ'] as const;

export function attributeOf(input: Pick<PlacementInput, 'attributes'>, name: string): string | undefined {
  return input.attributes.find((a) => a.name === name)?.value;
}

/** 属性を重ねる(順を保ち、新しい名前は末尾。null は消す)。 */
export function withAttributes(attributes: readonly PlacementAttribute[], patch: Readonly<Record<string, string | null>>): PlacementAttribute[] {
  const out: PlacementAttribute[] = [];
  const seen = new Set<string>();
  for (const a of attributes) {
    seen.add(a.name);
    if (!(a.name in patch)) out.push(a);
    else if (patch[a.name] !== null) out.push({ name: a.name, value: patch[a.name] as string });
  }
  for (const [name, value] of Object.entries(patch)) if (!seen.has(name) && value !== null) out.push({ name, value });
  return out;
}

/** 中身から変形を読む。スケールの属性が無い・数でないなら 1。 */
export function transformOf(input: PlacementInput): SceneTransform {
  const s = (name: string): number => Number(attributeOf(input, name) ?? '1') || 1;
  return { position: input.position, quaternion: input.quaternion, scale: { x: s('mmviewScaleX'), y: s('mmviewScaleY'), z: s('mmviewScaleZ') } };
}

/** 記録から送る中身を取り出す(ID・時刻などメインが決める項目を除く)。 */
export function inputOf(record: PlacementInput): PlacementInput {
  return {
    title: record.title,
    description: record.description,
    position: record.position,
    quaternion: record.quaternion,
    attributes: record.attributes,
    held: record.held,
    // タイル化したモデルのファイルの列と位置の固定(詳細設計 §19.3.4)。書き戻しで落とさない。
    ...(record.files === undefined ? {} : { files: record.files }),
    ...(record.pinned === undefined ? {} : { pinned: record.pinned }),
  };
}

/** 中身へ変形を重ねる。 */
export function applyTransform(input: PlacementInput, t: Partial<SceneTransform>): PlacementInput {
  return {
    ...input,
    position: t.position ?? input.position,
    quaternion: t.quaternion ?? input.quaternion,
    attributes: t.scale === undefined ? input.attributes : withAttributes(input.attributes, { mmviewScaleX: `${t.scale.x}`, mmviewScaleY: `${t.scale.y}`, mmviewScaleZ: `${t.scale.z}` }),
  };
}

/** 一覧に新しく載った行(非表示・ロック。REQ-105)。 */
export function rowFromRecord(v: VersionedDto<PlacementRecord>): SceneRow {
  return {
    id: v.id,
    record: v.content,
    version: v.version,
    writable: v.writable,
    working: inputOf(v.content),
    dirty: false,
    visible: false,
    locked: true,
    edges: false,
    transparent: false,
    boundingBox: false,
    load: 'idle',
    loadError: null,
    conflict: null,
  };
}

/** 変形を止める行か(処理中の対象・競合の下書き・ロック・非表示・書けない)。ギズモを出さない。 */
export function transformBlocked(row: SceneRow, busyTargets: ReadonlySet<string>): boolean {
  // 位置を固定した配置(タイル化したモデル。詳細設計 §19.3.4)はギズモ・数値入力・再配置の対象にしない。
  return busyTargets.has(row.id) || row.conflict !== null || row.locked || !row.visible || !row.writable || row.working.pinned === true;
}

export class Model3dSceneService {
  #render: () => void = () => undefined;
  readonly rows = signal<readonly SceneRow[]>([]);
  readonly selectedId = signal<string | null>(null);
  readonly selected = computed(() => this.rows().find((r) => r.id === this.selectedId()) ?? null);
  readonly checked = signal<ReadonlySet<string>>(new Set());
  readonly mode = signal<OperationMode>('move');
  readonly space = signal<CoordinateSpace>('object');
  /** 移動量(mm。既定 10)と回転量(°。既定 15)。 */
  readonly moveStepMm = signal(10);
  readonly rotateStepDeg = signal(15);
  /** 同時変形の参照アイテムの行(機能設計 §13.10.2)。書くのは setReference と維持の規則だけ(詳細設計 §14.8.7)。 */
  readonly simultaneousRef = signal<string | null>(null);
  /** ロックを外した順の番号(行 ID → 番号。ロックを外している行だけを持つ)と、付番の数。 */
  readonly #unlockSeq = new Map<string, number>();
  #unlockCounter = 0;
  /** 処理中の対象の行(Model3dBusyService の写し。ギズモを出さない)。 */
  readonly busyTargets = signal<ReadonlySet<string>>(new Set());
  /** 開いているサイトの未保存(競合の下書きを除く)。 */
  readonly dirtyCount = computed(() => this.rows().filter((r) => r.dirty && r.conflict === null).length);
  readonly conflictCount = computed(() => this.rows().filter((r) => r.conflict !== null).length);
  /** 未保存の確認に数える件数(未保存と競合の下書き)。 */
  readonly unsavedCount = computed(() => this.dirtyCount() + this.conflictCount());

  /** 描き直しの要求の聞き手(Model3dController が置く)。 */
  setRenderListener(listener: () => void): void {
    this.#render = listener;
  }

  requestRender(): void {
    this.#render();
  }

  row(id: string): SceneRow | null {
    return this.rows().find((r) => r.id === id) ?? null;
  }

  /** 一覧を置き換える(PlacementCatalogService の突き合わせ)。消えた ID の選択・チェックを外す。 */
  setRows(rows: readonly SceneRow[]): void {
    this.rows.set(rows);
    const ids = new Set(rows.map((r) => r.id));
    if (this.selectedId() !== null && !ids.has(this.selectedId()!)) this.selectedId.set(null);
    if ([...this.checked()].some((id) => !ids.has(id))) this.checked.set(new Set([...this.checked()].filter((id) => ids.has(id))));
    this.#syncReference();
  }

  /** 行を足す(同じ ID は置き換える)。 */
  upsertRow(row: SceneRow): void {
    const rows = this.rows();
    this.rows.set(rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row]);
    this.#syncReference();
  }

  patchRow(id: string, patch: Partial<Omit<SceneRow, 'id'>>): void {
    this.rows.update((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    this.#syncReference();
  }

  /** 参照アイテムを選び直す(一覧の行の印)。ロックを外した行だけを受け、同じ行を押しても外さない(MM model3d-cad 機能設計 §2.11.4)。 */
  setReference(id: string): void {
    if (!this.#unlockSeq.has(id)) return;
    this.simultaneousRef.set(id);
    this.#render();
  }

  /**
   * 参照アイテムの維持の規則(MM の規則 1〜3。詳細設計 §14.8.7)。行の状態を書き換える口の最後に呼ぶ。
   * 新しくロックを外した行に番号を付け、ロックした・消えた行の番号を捨てる。集合が空なら null、今の参照が集合に無ければ最も古い 1 件。
   */
  #syncReference(): void {
    const unlocked = this.rows().filter((r) => !r.locked).map((r) => r.id);
    const live = new Set(unlocked);
    for (const id of [...this.#unlockSeq.keys()]) if (!live.has(id)) this.#unlockSeq.delete(id);
    for (const id of unlocked) if (!this.#unlockSeq.has(id)) this.#unlockSeq.set(id, ++this.#unlockCounter);
    const current = this.simultaneousRef();
    if (current !== null && live.has(current)) return;
    let oldest: string | null = null;
    for (const [id, seq] of this.#unlockSeq) if (oldest === null || seq < this.#unlockSeq.get(oldest)!) oldest = id;
    if (oldest !== current) this.simultaneousRef.set(oldest);
  }

  removeRows(ids: readonly string[]): void {
    const drop = new Set(ids);
    this.setRows(this.rows().filter((r) => !drop.has(r.id)));
  }

  /** 確定を写す(同時変形は 1 回にまとめて渡す)。競合の下書きは変形を受けない。描き直しの要求は 1 回。 */
  commit(changes: readonly SceneCommit[]): void {
    const byId = new Map(changes.map((c) => [c.id, c]));
    let changed = false;
    this.rows.update((rows) =>
      rows.map((r) => {
        const c = byId.get(r.id);
        if (c === undefined || r.conflict !== null) return r;
        changed = true;
        let working = applyTransform(r.working, c.transform ?? {});
        if (c.attributes !== undefined) working = { ...working, attributes: withAttributes(working.attributes, c.attributes) };
        return { ...r, working, dirty: true };
      }),
    );
    if (changed) this.#render();
  }

  /** 形のクリックの受け手(画面から拾うモードのあいだだけプロジェクトエクスプローラーが登録する。詳細設計 §63.5.2)。高々 1 つ。 */
  #pickClickReceiver: ((id: string) => boolean) | null = null;

  /** 形のクリックの受け手を 1 つ登録し、外す関数を返す。後の登録は前を置き換え、外す関数は自分が登録中のときだけ外す。 */
  registerPickClickReceiver(receiver: (id: string) => boolean): () => void {
    this.#pickClickReceiver = receiver;
    return () => {
      if (this.#pickClickReceiver === receiver) this.#pickClickReceiver = null;
    };
  }

  /** 選ぶクリックが当たったモデルを受け手へ渡す。受け手が引き取れば真(呼び手は選ばない)。受け手の例外は外へ出さず偽とする。 */
  offerPickClick(id: string): boolean {
    const receiver = this.#pickClickReceiver;
    if (receiver === null) return false;
    try {
      return receiver(id);
    } catch (error) {
      console.warn('[Model3dSceneService] pick click receiver failed.', error);
      return false;
    }
  }

  /** 選択・ロック・操作モード・座標系・参照アイテムはギズモと選択の表示を変える。それらは描く前の同期で決まるので、変えたら描き直しを 1 回頼む(詳細設計 §14.8.1)。 */
  select(id: string | null): void {
    this.selectedId.set(id);
    this.#render();
  }

  setChecked(ids: Iterable<string>): void {
    this.checked.set(new Set(ids));
  }

  toggleChecked(id: string): void {
    const next = new Set(this.checked());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.checked.set(next);
  }

  /** 表示の切り替え。非表示にしたらロックする(REQ-18)。 */
  setVisible(id: string, visible: boolean): void {
    this.patchRow(id, visible ? { visible } : { visible, locked: true });
    this.#render();
  }

  setLocked(id: string, locked: boolean): void {
    this.patchRow(id, { locked });
    this.#render();
  }

  setLook(id: string, look: Partial<Pick<SceneRow, 'edges' | 'transparent' | 'boundingBox'>>): void {
    this.patchRow(id, look);
    this.#render();
  }

  setLoad(id: string, load: RowLoadState, error: ErrorKind | null = null): void {
    this.patchRow(id, { load, loadError: load === 'failed' ? error : null });
  }

  setMode(mode: OperationMode): void {
    this.mode.set(mode);
    this.#render();
  }

  setSpace(space: CoordinateSpace): void {
    this.space.set(space);
    this.#render();
  }

  /** 行を競合の下書きにする(変形と中身を残し、シーンから外した状態にする)。 */
  markConflict(id: string, conflict: ConflictDraft): void {
    this.patchRow(id, { conflict, dirty: true, visible: false, locked: true, load: 'idle', loadError: null });
    if (this.selectedId() === id) this.mode.set('move');
  }

  /** 記録の値へ戻す(印を外し、競合の下書きでなくする)。v を渡せば記録と版も置き換える。 */
  revertRow(id: string, v?: VersionedDto<PlacementRecord>): void {
    this.rows.update((rows) =>
      rows.map((r) => {
        if (r.id !== id) return r;
        const record = v?.content ?? r.record;
        return { ...r, record, version: v?.version ?? r.version, writable: v?.writable ?? r.writable, working: inputOf(record), dirty: false, conflict: null };
      }),
    );
    this.#render();
  }

  /** 未保存を全部捨てる(未保存の確認の確定)。記録が無い競合の下書きの行は消す。 */
  discardAll(): void {
    const rows = this.rows();
    if (!rows.some((r) => r.dirty || r.conflict !== null)) return;
    this.setRows(
      rows
        .filter((r) => r.conflict === null || r.conflict.recordExists)
        .map((r) => (r.dirty || r.conflict !== null ? { ...r, working: inputOf(r.record), dirty: false, conflict: null } : r)),
    );
    this.#render();
  }

  /** サイトを閉じた: 全部を捨てる。 */
  clear(): void {
    this.rows.set([]);
    this.selectedId.set(null);
    this.checked.set(new Set());
    this.#unlockSeq.clear();
    this.simultaneousRef.set(null);
    this.mode.set('move');
  }
}
