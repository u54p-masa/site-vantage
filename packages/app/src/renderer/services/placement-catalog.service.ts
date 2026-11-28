// 配置の目録(詳細設計 §14.8.1・§14.9、機能設計 §13.20・§13.21。移植元 MM `cad-site-models.service.ts`・`cad-placement-catalog.service.ts`・`cad-model-list-order.ts`)。
// 開いているサイトの一覧の世代と、置く・複製・削除・保存・キャンセル・属性編集・読み直しの操作を持つ。変形の値は Model3dSceneService が持つ。
import { signal } from '@angular/core';
import { type FileRefDto, type PlacementInput, type PlacementListing, type PlacementPutResult, type PlacementRecord, type VersionedDto } from '../../shared/model3d-api.ts';
import { err, ok, type ErrorKind, type Result } from '../../shared/result.ts';
import type { DraftSet } from '../view/model3d/drafts.ts';
import { FILE_NAME_ATTRIBUTE, SOURCE_LIBRARY_ATTRIBUTE, type AdoptedConvert, type ModelLoadService } from './model-load.service.ts';
import type { BusyLease, Model3dBusyService } from './model3d-busy.service.ts';
import { applyTransform, attributeOf, inputOf, rowFromRecord, transformOf, withAttributes, type Model3dSceneService, type SceneRow } from './model3d-scene.service.ts';
import type { Model3dStorageService, PrepareStep } from './model3d-storage.service.ts';
import type { NoticeService } from './notice.service.ts';
import type { OpenSiteContext } from './site.service.ts';

/** 一覧の帯の知らせの対象(上端の帯ではない)。 */
export const NOTICE_PLACEMENT_LIST = 'model3d-list';
export const NOTICE_PLACE = 'app:model3d-place';
export const NOTICE_DUPLICATE = 'app:model3d-duplicate';
export const NOTICE_REMOVE = 'app:model3d-remove';
export const NOTICE_SAVE = 'app:model3d-save';
export const NOTICE_CANCEL = 'app:model3d-cancel';
export const NOTICE_CONFLICT = 'app:model3d-conflict';
export const NOTICE_DRAFT = 'app:model3d-draft';
/** 描画の上書き(詳細設計 §69.8)。 */
export const NOTICE_DRAW = 'app:model3d-draw';

/** 複製で X と Y にずらす量(m)。 */
export const DUPLICATE_OFFSET_M = 1;
/** 記録のアイコンの準備の名前。 */
export const ICON_NAME = 'icon.png';

/** 変われば読み直すファイルと補正の属性(MM `LOAD_CORRECTION_KEYS` と旧い綴り)。 */
const RELOAD_ATTRIBUTES = [FILE_NAME_ATTRIBUTE, 'mmviewLeftToRight', 'mmviewUpCorrection', 'mmviewOriginCorrection', 'mmviewYUpToZUp', 'mmviewBoundingBoxOriginCorrectionType'];

export type ListState = 'idle' | 'loading' | 'ready' | 'error';

export type { OpenSiteContext };

/** 置く元のファイル(機能設計 §13.20.1・§13.20.2)。 */
export type PlaceSource =
  | { readonly type: 'local'; readonly name: string; readonly bytes: Uint8Array }
  | { readonly type: 'library'; readonly itemId: string; readonly fileName: string; readonly files?: readonly string[] };

/** 置く要求。content の属性に mmviewCadFilename・補正・可動の補助属性を入れて渡す(ライブラリは mmviewSourceLibraryId も)。 */
export interface PlaceRequest<T = unknown> {
  readonly content: PlacementInput;
  readonly source: PlaceSource;
  /** アイコン: 画像のバイト列か、写す元(ライブラリのサムネイル)。無ければ null。 */
  readonly icon: { readonly type: 'bytes'; readonly bytes: Uint8Array } | { readonly type: 'copy'; readonly from: FileRefDto } | null;
  /** ダイアログで組み立てたオブジェクト(置いた直後の表示に使う)。 */
  readonly object?: T;
  /** object を作った変換の結果と記録(STEP・IGES・BREP。詳細設計 §67.8.2、機能設計 §13.23)。 */
  readonly converted?: AdoptedConvert;
}

/** 属性編集の変更(機能設計 §13.21.4)。 */
export interface AttributeEdit {
  readonly title: string;
  readonly description: string;
  /** 補正などの属性。null は消す。 */
  readonly attributes: Readonly<Record<string, string | null>>;
  /** 替えるアイコン。無ければ undefined。 */
  readonly icon?: Uint8Array;
}

/** 一括の結果。 */
export interface BulkResult {
  readonly succeeded: number;
  readonly failed: number;
  readonly failedTitles: readonly string[];
  readonly filesLeft: number;
  readonly conflict: boolean;
}

export interface PlacementCatalogDeps<T> {
  readonly storage: Pick<Model3dStorageService, 'api' | 'run' | 'onChanged' | 'status' | 'stat'>;
  readonly scene: Model3dSceneService;
  readonly busy: Pick<Model3dBusyService, 'acquire'>;
  readonly notices: Pick<NoticeService, 'report' | 'reportStorage' | 'clear'>;
  readonly loader: Pick<ModelLoadService<T>, 'setSite' | 'show' | 'release' | 'reload' | 'adopt' | 'sourceOf'>;
}

/** 下書きの持ち主(UnsavedGuardService)。 */
export interface DraftSource {
  takeDrafts(instanceUrl: string, siteId: number): DraftSet | null;
}

/** 文字列を UTF-16 のコード単位の順で比べる(照合規則に頼らない。MM `cad-model-list-order.ts`)。 */
function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** 元の並び: タイトル → ID の昇順(REQ-96)。 */
export function compareRows(a: Pick<SceneRow, 'id' | 'working'>, b: Pick<SceneRow, 'id' | 'working'>): number {
  return compareCodeUnits(a.working.title, b.working.title) || compareCodeUnits(a.id, b.id);
}

function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** 正規化した中身が同じか(段 B の読み直しの比べ。詳細設計 §14.9.3)。版でなく中身で比べる。 */
export function samePlacementContent(a: PlacementInput, b: PlacementInput): boolean {
  const unit = (q: PlacementInput['quaternion']): number[] => {
    const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
    return [q.x / len, q.y / len, q.z / len, q.w / len];
  };
  const qa = unit(a.quaternion);
  const qb = unit(b.quaternion);
  const attrs = (x: PlacementInput): string => stableJson([...x.attributes].sort((p, q) => compareCodeUnits(p.name, q.name)));
  return (
    a.title === b.title &&
    a.description === b.description &&
    near(a.position.x, b.position.x) &&
    near(a.position.y, b.position.y) &&
    near(a.position.z, b.position.z) &&
    qa.every((v, i) => near(v, qb[i]!)) &&
    attrs(a) === attrs(b) &&
    stableJson(a.held) === stableJson(b.held)
  );
}

/** ファイルか補正の属性が変わったか。 */
function needsReload(before: PlacementInput, after: PlacementInput): boolean {
  return RELOAD_ATTRIBUTES.some((name) => attributeOf(before, name) !== attributeOf(after, name));
}

/** 下書きの中身から、記録の無い競合の行の記録を組む。 */
function syntheticRecord(id: string, siteId: number, content: PlacementInput): PlacementRecord {
  return { ...content, formatVersion: 1, id, siteId, hasIcon: false, createdAt: '', updatedAt: '' };
}

export class PlacementCatalogService<T = unknown> {
  readonly #deps: PlacementCatalogDeps<T>;
  #drafts: DraftSource | null = null;
  #site: OpenSiteContext | null = null;
  #generation = 0;
  #firstListDone = false;
  /** 実行中の読み直しと、その間に来た次の要求。 */
  #refreshing: Promise<void> | null = null;
  #refreshPending = false;
  #saving = false;

  readonly listState = signal<ListState>('idle');
  readonly listError = signal<ErrorKind | null>(null);
  /** 読めない記録の件数(一覧の帯)。 */
  readonly unreadableCount = signal(0);
  /** 保存中(2 つの保存を同時に走らせない)。 */
  readonly saving = signal(false);
  /** 競合の下書きの「コピーとして保存」の元(ID → 元。null は無い。未確認の ID は持たない)。 */
  readonly copySources = signal<ReadonlyMap<string, FileRefDto | null>>(new Map());
  /** place で置いた配置(プロジェクトエクスプローラーの取り込み。詳細設計 §63.6)。複製・競合のコピーは含めない。 */
  readonly created = signal<{ readonly id: string; readonly name: string; readonly seq: number } | null>(null);

  constructor(deps: PlacementCatalogDeps<T>) {
    this.#deps = deps;
    deps.storage.onChanged((event) => {
      if (event.area === 'placements' && this.#site !== null && event.handle === this.#site.handle) void this.refresh();
    });
  }

  setDraftSource(source: DraftSource): void {
    this.#drafts = source;
  }

  get site(): OpenSiteContext | null {
    return this.#site;
  }

  /** サイトを開いた: 一覧を読む。 */
  siteOpened(ctx: OpenSiteContext): void {
    this.#generation++;
    this.#site = ctx;
    this.#firstListDone = false;
    this.#deps.loader.setSite(ctx.handle);
    this.#deps.scene.clear();
    this.copySources.set(new Map());
    void this.refresh();
  }

  /** サイトを閉じる: 表示中のモデルを解放して全部を捨てる(未保存の下書きへの移しは UnsavedGuardService が先に済ませる)。 */
  siteClosing(): void {
    this.#generation++;
    this.#site = null;
    this.#refreshPending = false;
    this.#deps.loader.setSite(null);
    this.#deps.scene.clear();
    this.listState.set('idle');
    this.listError.set(null);
    this.unreadableCount.set(0);
    this.copySources.set(new Map());
    this.#deps.notices.clear(NOTICE_PLACEMENT_LIST);
  }

  /** 一覧を読み直す。実行中は 1 本に保ち、終わった時点で次の要求があれば 1 回だけ読み直す。 */
  refresh(): Promise<void> {
    if (this.#refreshing !== null) {
      this.#refreshPending = true;
      return this.#refreshing;
    }
    this.#refreshing = (async () => {
      try {
        do {
          this.#refreshPending = false;
          await this.#load();
        } while (this.#refreshPending && this.#site !== null);
      } finally {
        this.#refreshing = null;
      }
    })();
    return this.#refreshing;
  }

  async #load(): Promise<void> {
    const site = this.#site;
    if (site === null) return;
    const generation = this.#generation;
    if (this.listState() !== 'ready') this.listState.set('loading');
    let result: Result<PlacementListing>;
    try {
      result = await this.#deps.storage.api.placementsList(site.handle);
    } catch {
      result = err('outcomeUnknown');
    }
    // 古い世代・別のサイトの応答は捨てる。
    if (generation !== this.#generation || this.#site?.handle !== site.handle) return;
    if (!result.ok) {
      if (result.error.kind === 'aborted') return;
      this.listState.set(this.#firstListDone ? 'ready' : 'error');
      this.listError.set(result.error.kind);
      this.#deps.notices.clear(NOTICE_PLACEMENT_LIST);
      this.#deps.notices.report(NOTICE_PLACEMENT_LIST, result.error.kind);
      return;
    }
    this.listError.set(null);
    this.#deps.notices.clear(NOTICE_PLACEMENT_LIST);
    this.unreadableCount.set(result.value.unreadable.length);
    this.#reconcile(result.value.records);
    if (!this.#firstListDone) {
      this.#firstListDone = true;
      this.#restoreDrafts(site, result.value.records);
    }
    this.listState.set('ready');
  }

  /** ID で突き合わせる(機能設計 §13.21.3)。 */
  #reconcile(records: readonly VersionedDto<PlacementRecord>[]): void {
    const scene = this.#deps.scene;
    const byId = new Map(records.map((r) => [r.id, r]));
    const next: SceneRow[] = [];
    let conflicts = 0;
    let render = false;
    for (const row of scene.rows()) {
      const rec = byId.get(row.id);
      byId.delete(row.id);
      if (rec === undefined) {
        if (row.conflict !== null) {
          next.push(row.conflict.recordExists ? { ...row, conflict: { ...row.conflict, recordExists: false } } : row);
        } else if (row.dirty) {
          // シーンから外して解放し、変形を競合の下書きにして行を残す。
          this.#deps.loader.release(row.id);
          next.push({ ...row, conflict: { reason: 'removed', recordExists: false }, visible: false, locked: true, load: 'idle', loadError: null });
          conflicts++;
        } else {
          this.#deps.loader.release(row.id);
        }
        continue;
      }
      if (rec.version === row.version || row.dirty || row.conflict !== null) {
        // 未保存は自分の変形と古い版を残す(保存すると競合になる)。
        if (row.conflict !== null) next.push(row.conflict.recordExists ? row : { ...row, conflict: { ...row.conflict, recordExists: true } });
        else next.push(row.writable === rec.writable ? row : { ...row, writable: rec.writable });
        continue;
      }
      const replaced: SceneRow = { ...row, record: rec.content, version: rec.version, writable: rec.writable, working: inputOf(rec.content) };
      next.push(replaced);
      if (row.visible) {
        if (needsReload(row.working, replaced.working)) void this.#deps.loader.reload(row.id);
        else render = true;
      }
    }
    // 新しい ID は非表示・ロックで足す。
    for (const rec of byId.values()) next.push(rowFromRecord(rec));
    next.sort(compareRows);
    scene.setRows(next);
    if (render) scene.requestRender();
    if (conflicts > 0) this.#deps.notices.report(NOTICE_CONFLICT, 'conflictRemoved', conflicts);
  }

  /** 下書きを戻す(詳細設計 §14.8.3)。同じ ID で版が同じなら未保存として当て、版が違う・ID が無いものは競合の下書きにする。 */
  #restoreDrafts(site: OpenSiteContext, records: readonly VersionedDto<PlacementRecord>[]): void {
    const drafts = this.#drafts?.takeDrafts(site.instanceUrl, site.siteId) ?? null;
    if (drafts === null || drafts.size === 0) return;
    const scene = this.#deps.scene;
    const byId = new Map(records.map((r) => [r.id, r]));
    let restored = 0;
    let conflicts = 0;
    for (const [id, draft] of drafts) {
      const rec = byId.get(id);
      const row = scene.row(id);
      if (rec !== undefined && rec.version === draft.version && row !== null) {
        scene.patchRow(id, { working: draft.content, dirty: true });
        restored++;
        continue;
      }
      const base = row ?? rowFromRecord(rec ?? { id, version: draft.version, writable: true, content: syntheticRecord(id, site.siteId, draft.content) });
      scene.upsertRow({ ...base, working: draft.content, dirty: true, visible: false, locked: true, conflict: { reason: rec === undefined ? 'removed' : 'versionChanged', recordExists: rec !== undefined } });
      conflicts++;
    }
    scene.setRows([...scene.rows()].sort(compareRows));
    this.#deps.notices.report(NOTICE_DRAFT, 'draftRestored', 1, { restored, conflicts });
  }

  // ---- 置く(機能設計 §13.20.1・§13.20.2) ----

  /** 置く。成功で一覧に足して表示し、選ぶ(ロックは掛けたまま)。失敗は上端の帯で知らせる。 */
  async place(request: PlaceRequest<T>): Promise<Result<string>> {
    const site = this.#site;
    if (site === null) return err('aborted');
    const fileName = request.source.type === 'local' ? request.source.name : request.source.fileName;
    const prepare: PrepareStep[] = [
      request.source.type === 'local'
        ? { type: 'file', area: { kind: 'placements', handle: site.handle }, role: 'model', name: fileName, bytes: request.source.bytes }
        : { type: 'copy', from: { area: 'library', itemId: request.source.itemId, name: fileName }, role: 'model', name: fileName },
    ];
    // タイル化したモデル(.svtiles)は目録に加えてアイテムの files の全部を写し、位置を固定した配置にする(詳細設計 §19.3.4)。
    const files = request.source.type === 'library' ? (request.source.files ?? []) : [];
    for (const name of files) if (request.source.type === 'library') prepare.push({ type: 'copy', from: { area: 'library', itemId: request.source.itemId, name }, role: 'model', name });
    if (request.icon?.type === 'bytes') prepare.push({ type: 'file', area: { kind: 'placements', handle: site.handle }, role: 'icon', name: ICON_NAME, bytes: request.icon.bytes });
    if (request.icon?.type === 'copy') prepare.push({ type: 'copy', from: request.icon.from, role: 'icon', name: ICON_NAME });
    const base: PlacementInput = { ...request.content, attributes: withAttributes(request.content.attributes, { [FILE_NAME_ATTRIBUTE]: fileName }) };
    const content: PlacementInput = files.length === 0 ? base : { ...base, files: [...files], pinned: true };
    const result = await this.#deps.storage.run<PlacementPutResult>('place', { prepare, publish: (opId) => this.#deps.storage.api.placementPut(site.handle, null, content, null, opId) }, { notify: NOTICE_PLACE, retry: () => void this.place(request) });
    if (!result.ok || this.#site !== site) return result.ok ? err('aborted') : result;
    // アイコンを準備に載せて成立したなら、行は初めからアイコンを持つ(読み直しは版が同じだと記録を差し替えないため。機能設計 §13.27.3)。
    const record: PlacementRecord = { ...syntheticRecord(result.value.id, site.siteId, content), hasIcon: request.icon !== null };
    const row = rowFromRecord({ id: result.value.id, version: result.value.version, writable: true, content: record });
    this.#deps.scene.setRows([...this.#deps.scene.rows().filter((r) => r.id !== row.id), { ...row, visible: true }].sort(compareRows));
    this.#deps.scene.select(row.id);
    this.created.update((c) => ({ id: row.id, name: content.title, seq: (c?.seq ?? 0) + 1 }));
    const source: FileRefDto = { area: 'placementModel', handle: site.handle, id: row.id, name: fileName };
    if (request.object !== undefined) this.#deps.loader.adopt(row.id, request.object, source, request.converted);
    else void this.#deps.loader.show(row.id);
    // 記録の時刻・アイコンの有無はメインが決めるので読み直して揃える。
    void this.refresh();
    return ok(row.id);
  }

  // ---- 複製(機能設計 §13.20.3) ----

  /** 読める元: 今読んでいる元、無ければ配置の置き場 → 元のアイテムを file-stat で確かめる。 */
  async #readableSource(row: SceneRow, handle: number): Promise<FileRefDto | null> {
    const loaded = this.#deps.loader.sourceOf(row.id);
    if (loaded !== null) return loaded;
    const fileName = attributeOf(row.working, FILE_NAME_ATTRIBUTE) ?? '';
    if (fileName === '') return null;
    const refs: FileRefDto[] = [{ area: 'placementModel', handle, id: row.id, name: fileName }];
    const itemId = attributeOf(row.working, SOURCE_LIBRARY_ATTRIBUTE);
    if (itemId !== undefined && itemId !== '') refs.push({ area: 'library', itemId, name: fileName });
    for (const ref of refs) {
      const stat = await this.#deps.storage.stat(ref);
      if (stat.ok) return ref;
    }
    return null;
  }

  /** 1 件を新しい記録として作る(複製・競合の下書きのコピーとして保存)。 */
  async #copyAsNew(row: SceneRow, content: PlacementInput, site: OpenSiteContext, lease: BusyLease, kind: 'duplicate' | 'conflictCopy'): Promise<Result<string>> {
    const from = await this.#readableSource(row, site.handle);
    if (from === null) return err('notFound');
    const name = from.area === 'placementIcon' ? ICON_NAME : from.name;
    const prepare: PrepareStep[] = [{ type: 'copy', from, role: 'model', name }];
    if (row.record.hasIcon && from.area === 'placementModel') prepare.push({ type: 'copy', from: { area: 'placementIcon', handle: site.handle, id: row.id }, role: 'icon', name: ICON_NAME });
    const result = await this.#deps.storage.run<PlacementPutResult>(kind, { prepare, publish: (opId) => this.#deps.storage.api.placementPut(site.handle, null, content, null, opId) }, { lease });
    return result.ok ? ok(result.value.id) : result;
  }

  /** チェックした行を 1 件ずつ複製する。位置・姿勢・スケールは表示中なら 3D 表示の値、そうでなければ保存済みの値に X・Y +1 m。元は保存しない。 */
  async duplicate(ids: readonly string[]): Promise<BulkResult | null> {
    const site = this.#site;
    if (site === null) return null;
    const rows = ids.map((id) => this.#deps.scene.row(id)).filter((r): r is SceneRow => r !== null && r.conflict === null && r.writable);
    const lease = this.#deps.busy.acquire('duplicate', 'duplicate');
    if (lease === null) return null;
    lease.targets(rows.map((r) => r.id));
    const tally = { succeeded: 0, failed: 0, failedTitles: [] as string[], filesLeft: 0, conflict: false };
    try {
      for (const [i, row] of rows.entries()) {
        lease.step(i + 1, rows.length);
        const t = transformOf(row.visible ? row.working : inputOf(row.record));
        const base = applyTransform(inputOf(row.record), t);
        const content: PlacementInput = { ...base, position: { x: t.position.x + DUPLICATE_OFFSET_M, y: t.position.y + DUPLICATE_OFFSET_M, z: t.position.z } };
        const result = await this.#copyAsNew(row, content, site, lease, 'duplicate');
        this.#count(tally, result, row);
      }
    } finally {
      lease.release();
    }
    this.#reportBulk(NOTICE_DUPLICATE, tally);
    if (this.#site === site) void this.refresh();
    return tally;
  }

  #count(tally: { succeeded: number; failed: number; failedTitles: string[]; conflict: boolean }, result: Result<unknown>, row: SceneRow): void {
    if (result.ok) tally.succeeded++;
    else if (result.error.kind !== 'aborted') {
      tally.failed++;
      tally.failedTitles.push(row.working.title);
      if (result.error.kind === 'conflict') tally.conflict = true;
    }
  }

  /** 一括の結果を 1 回知らせる(失敗かファイルが残ったときだけ)。 */
  #reportBulk(target: string, tally: BulkResult): void {
    this.#deps.notices.clear(target);
    if (tally.failed === 0 && tally.filesLeft === 0) return;
    this.#deps.notices.report(target, 'bulkResult', 1, { succeeded: tally.succeeded, failed: tally.failed, titles: tally.failedTitles.join('、'), filesLeft: tally.filesLeft, conflict: tally.conflict ? 1 : 0 });
  }

  // ---- 削除(機能設計 §13.20.5) ----

  /** 確認の後、書ける行を 1 件ずつ読んだ版を添えて消す。1 件の失敗で止めない。 */
  async remove(ids: readonly string[]): Promise<BulkResult | null> {
    const site = this.#site;
    if (site === null) return null;
    const rows = ids.map((id) => this.#deps.scene.row(id)).filter((r): r is SceneRow => r !== null && r.writable && r.conflict === null);
    const lease = this.#deps.busy.acquire('remove', 'remove');
    if (lease === null) return null;
    lease.targets(rows.map((r) => r.id));
    const tally = { succeeded: 0, failed: 0, failedTitles: [] as string[], filesLeft: 0, conflict: false };
    try {
      for (const [i, row] of rows.entries()) {
        if (lease.signal.aborted) break;
        lease.step(i + 1, rows.length);
        let result: Result<{ readonly filesLeft: boolean }>;
        try {
          result = await this.#deps.storage.api.placementRemove(site.handle, row.id, row.version);
        } catch {
          result = err('outcomeUnknown');
        }
        this.#count(tally, result, row);
        if (result.ok) {
          if (result.value.filesLeft) tally.filesLeft++;
          if (this.#site === site) {
            this.#deps.loader.release(row.id);
            this.#deps.scene.removeRows([row.id]);
          }
        }
      }
    } finally {
      lease.release();
    }
    this.#reportBulk(NOTICE_REMOVE, tally);
    return tally;
  }

  // ---- 保存・キャンセル(機能設計 §13.21) ----

  /** 未保存の行を 1 件ずつ保存する(ids を省けば全件)。保存中は 2 回目を走らせない。 */
  async save(ids?: readonly string[]): Promise<BulkResult | null> {
    const site = this.#site;
    if (site === null || this.#saving) return null;
    const lease = this.#deps.busy.acquire('save', 'save');
    if (lease === null) return null;
    this.#saving = true;
    this.saving.set(true);
    const wanted = ids === undefined ? null : new Set(ids);
    const rows = this.#deps.scene.rows().filter((r) => r.dirty && r.conflict === null && r.writable && (wanted === null || wanted.has(r.id)));
    const tally = { succeeded: 0, failed: 0, failedTitles: [] as string[], filesLeft: 0, conflict: false };
    const guaranteeB = this.#deps.storage.status()?.guarantee === 'B';
    try {
      for (const row of rows) {
        if (lease.signal.aborted) break;
        const content = row.working;
        let result: Result<PlacementPutResult>;
        try {
          result = await this.#deps.storage.api.placementPut(site.handle, row.id, content, row.version, null);
        } catch {
          result = err('outcomeUnknown');
        }
        this.#count(tally, result, row);
        if (!result.ok || this.#site !== site) continue;
        const now = this.#deps.scene.row(row.id);
        // 保存の途中で確定した変形は印を残す。
        const stillSame = now !== null && now.working === content;
        this.#deps.scene.patchRow(row.id, { version: result.value.version, record: { ...row.record, ...content }, ...(stillSame ? { dirty: false } : {}) });
        if (guaranteeB) await this.#verifyB(site, row.id, content);
      }
    } finally {
      lease.release();
      this.#saving = false;
      this.saving.set(false);
    }
    this.#reportSave(tally);
    return tally;
  }

  /** 段 B: 公開の後に読み直し、自分の書いた中身と違えばその行を競合の下書きにする(上書きされた側の内容を残す)。 */
  async #verifyB(site: OpenSiteContext, id: string, written: PlacementInput): Promise<void> {
    let read: Result<VersionedDto<PlacementRecord>>;
    try {
      read = await this.#deps.storage.api.placementGet(site.handle, id);
    } catch {
      return;
    }
    if (!read.ok || this.#site !== site || samePlacementContent(inputOf(read.value.content), written)) return;
    this.#deps.loader.release(id);
    this.#deps.scene.patchRow(id, { record: read.value.content, version: read.value.version, working: written });
    this.#deps.scene.markConflict(id, { reason: 'overwritten', recordExists: true });
    this.#deps.notices.report(NOTICE_CONFLICT, 'conflictRemoved');
  }

  #reportSave(tally: BulkResult): void {
    this.#deps.notices.clear(NOTICE_SAVE);
    if (tally.failed === 0) return;
    this.#deps.notices.report(NOTICE_SAVE, 'saveResult', 1, { succeeded: tally.succeeded, failed: tally.failed, titles: tally.failedTitles.join('、'), conflict: tally.conflict ? 1 : 0 });
  }

  /** キャンセル(確認の後): 記録を読み直して記録と版を置き換え、変形を戻して印を外す。記録が無ければ一覧から外して知らせる。 */
  async cancel(id: string): Promise<Result<void>> {
    const site = this.#site;
    const row = this.#deps.scene.row(id);
    if (site === null || row === null) return err('aborted');
    let read: Result<VersionedDto<PlacementRecord>>;
    try {
      read = await this.#deps.storage.api.placementGet(site.handle, id);
    } catch {
      read = err('outcomeUnknown');
    }
    if (this.#site !== site) return err('aborted');
    if (!read.ok) {
      if (read.error.kind === 'notFound') {
        this.#deps.loader.release(id);
        this.#deps.scene.removeRows([id]);
        this.#deps.notices.report(NOTICE_CANCEL, 'cancelRemoved');
      } else {
        this.#deps.notices.reportStorage(NOTICE_CANCEL, read.error, () => void this.cancel(id));
      }
      return err(read.error.kind);
    }
    this.#deps.scene.revertRow(id, read.value);
    if (row.visible && needsReload(row.working, inputOf(read.value.content))) void this.#deps.loader.reload(id);
    return ok(undefined);
  }

  // ---- 属性編集(機能設計 §13.21.4) ----

  /** 属性編集の OK: 読んだ版ですぐ保存する。未保存の変形があれば拒む。失敗は呼び手(ダイアログ)が出す。 */
  async editAttributes(id: string, edit: AttributeEdit): Promise<Result<void>> {
    const site = this.#site;
    const row = this.#deps.scene.row(id);
    if (site === null || row === null) return err('aborted');
    if (row.dirty || row.conflict !== null) return err('conflict');
    const before = inputOf(row.record);
    const content: PlacementInput = { ...before, title: edit.title, description: edit.description, attributes: withAttributes(before.attributes, edit.attributes) };
    const prepare: PrepareStep[] = edit.icon === undefined ? [] : [{ type: 'file', area: { kind: 'placements', handle: site.handle }, role: 'icon', name: ICON_NAME, bytes: edit.icon }];
    const result = await this.#deps.storage.run<PlacementPutResult>('edit', { prepare, publish: (opId) => this.#deps.storage.api.placementPut(site.handle, id, content, row.version, opId) });
    if (!result.ok) return result;
    if (this.#site !== site) return err('aborted');
    const record: PlacementRecord = { ...row.record, ...content, hasIcon: row.record.hasIcon || edit.icon !== undefined };
    this.#deps.scene.patchRow(id, { record, version: result.value.version, working: content, dirty: false });
    if (row.visible && needsReload(before, content)) void this.#deps.loader.reload(id);
    return ok(undefined);
  }

  // ---- 描画の上書き(詳細設計 §69.8、機能設計 §69.9) ----

  /**
   * 保存した描画モデルの形を上書きする: 準備にファイル(役は model、同じ名前)を載せ、行の今の中身(未保存の変形を含む)の位置・向きを差し替えた記録を
   * 読んだ版を条件に公開する。成立したら記録・版・中身を替えて未保存の印を外し、表示中なら読み直す。競合の下書き・書けない行は拒む。失敗は上端の帯で知らせる。
   */
  async saveDrawing(id: string, bytes: Uint8Array, position: PlacementInput['position'], quaternion: PlacementInput['quaternion']): Promise<Result<void>> {
    const site = this.#site;
    const row = this.#deps.scene.row(id);
    if (site === null || row === null) return err('aborted');
    if (row.conflict !== null) return err('conflict');
    if (!row.writable) return err('readOnly');
    const fileName = attributeOf(row.working, FILE_NAME_ATTRIBUTE) ?? '';
    if (fileName === '') return err('invalid');
    const content: PlacementInput = applyTransform(row.working, { position, quaternion });
    const prepare: PrepareStep[] = [{ type: 'file', area: { kind: 'placements', handle: site.handle }, role: 'model', name: fileName, bytes }];
    const result = await this.#deps.storage.run<PlacementPutResult>('edit', { prepare, publish: (opId) => this.#deps.storage.api.placementPut(site.handle, id, content, row.version, opId) }, { notify: NOTICE_DRAW });
    if (!result.ok) return result;
    if (this.#site !== site) return err('aborted');
    this.#deps.scene.patchRow(id, { record: { ...row.record, ...content }, version: result.value.version, working: content, dirty: false });
    if (row.visible) void this.#deps.loader.reload(id);
    return ok(undefined);
  }

  // ---- 競合の下書き(機能設計 §13.15.3) ----

  /** 「コピーとして保存」の元を確かめて copySources に置く(元が無ければ null で押せない)。 */
  async checkConflictSource(id: string): Promise<FileRefDto | null> {
    const site = this.#site;
    const row = this.#deps.scene.row(id);
    if (site === null || row === null) return null;
    const from = await this.#readableSource(row, site.handle);
    if (this.#site === site) this.copySources.update((m) => new Map(m).set(id, from));
    return from;
  }

  /** 下書きの中身で新しい記録を作る。成功で下書きの行を片付ける。 */
  async saveConflictCopy(id: string): Promise<Result<string>> {
    const site = this.#site;
    const row = this.#deps.scene.row(id);
    if (site === null || row === null || row.conflict === null) return err('aborted');
    const lease = this.#deps.busy.acquire('conflictCopy', 'copy');
    if (lease === null) return err('busy');
    let result: Result<string>;
    try {
      result = await this.#copyAsNew(row, row.working, site, lease, 'conflictCopy');
    } finally {
      lease.release();
    }
    if (!result.ok) {
      this.#deps.notices.reportStorage(NOTICE_CONFLICT, result.error, () => void this.saveConflictCopy(id));
      return result;
    }
    if (this.#site !== site) return result;
    await this.discardConflict(id);
    void this.refresh();
    return result;
  }

  /** 破棄(確認の後): 記録が残っていれば今の記録で行を置き換え、無ければ行を消す。 */
  async discardConflict(id: string): Promise<Result<void>> {
    const site = this.#site;
    const row = this.#deps.scene.row(id);
    if (site === null || row === null || row.conflict === null) return err('aborted');
    let read: Result<VersionedDto<PlacementRecord>>;
    try {
      read = await this.#deps.storage.api.placementGet(site.handle, id);
    } catch {
      read = err('outcomeUnknown');
    }
    if (this.#site !== site) return err('aborted');
    this.copySources.update((m) => {
      const next = new Map(m);
      next.delete(id);
      return next;
    });
    if (read.ok) {
      this.#deps.scene.revertRow(id, read.value);
      return ok(undefined);
    }
    if (read.error.kind === 'notFound') {
      this.#deps.scene.removeRows([id]);
      return ok(undefined);
    }
    this.#deps.notices.reportStorage(NOTICE_CONFLICT, read.error, () => void this.discardConflict(id));
    return err(read.error.kind);
  }

  /** 行を表示する(初めて ON にしたときに保存先から読む)。 */
  async setVisible(id: string, visible: boolean): Promise<void> {
    this.#deps.scene.setVisible(id, visible);
    if (visible) await this.#deps.loader.show(id);
  }
}
