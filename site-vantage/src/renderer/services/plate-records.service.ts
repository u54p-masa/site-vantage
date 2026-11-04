// プレートの記録の一覧・検索・詳細・直し・印の記録(詳細設計 §16.11.2、機能設計 §15.11.3〜§15.11.5)。状態は signal で、サイトごとに持ち閉じると捨てる。
// 検索の欄の入力は 300 ms 待ってから plates:query(offset 0)を送り、条件ごとの通し番号で古い応答を捨てる。末尾まで巻いたら 500 件ずつ足す。
// plates:changed は all なら今の条件で読み直し、他は読み込んだ行のうち ID の合う行だけを plates:get で読み直す。選んだ記録なら詳細も読み直す。
// 画像は plates:image の JPEG から Blob の URL を作り、替えたら放す。印の記録は一覧の行と別に 500 件ずつ 20,000 件まで持つ(表示の入切は保存しない)。
import { computed, signal } from '@angular/core';
import {
  PLATE_LIMITS,
  type PlateBridge,
  type PlateChanged,
  type PlateDeleteTarget,
  type PlateFilter,
  type PlateGroupInfo,
  type PlateImageKind,
  type PlateSort,
  type PlateUpdateOp,
  type RecordDetail,
  type RecordSummary,
  type Vec3Tuple,
} from '../../shared/plate-api.ts';
import type { ErrorKind, ResultError } from '../../shared/result.ts';

/** 検索の欄の入力を待つ時間(ms)。 */
export const PLATE_SEARCH_WAIT_MS = 300;

export type PlateRecordsBridge = Pick<PlateBridge, 'platesQuery' | 'platesGet' | 'platesImage' | 'platesUpdate' | 'platesDelete' | 'platesExportCsv' | 'onPlatesChanged'>;

export interface PlateRecordsDeps {
  readonly bridge: PlateRecordsBridge;
  /** JPEG のバイト列から表示の URL を作る(既定は Blob の URL)。 */
  createUrl(bytes: Uint8Array): string;
  revokeUrl(url: string): void;
  /** 試験で差し替える(既定は setTimeout)。戻りの関数で止める。 */
  setTimer?(fn: () => void, ms: number): () => void;
}

/** 印のための記録(一覧の行と別に持つ)。 */
export type PlateMarkerRecord = Pick<RecordSummary, 'id' | 'groupId' | 'color' | 'center' | 'n' | 'width' | 'height' | 'direction' | 'confidence'>;

/** 飛ぶ要求(一覧で選んで詳細が読めたとき)。seq は同じ記録を選び直しても変わる。 */
export interface PlateFlyRequest {
  readonly seq: number;
  readonly id: string;
  readonly center: Vec3Tuple;
  readonly n: Vec3Tuple;
  readonly longSide: number;
  /** 平らな面の e2(上下に近い面の上の向き)。円筒は null。 */
  readonly e2: Vec3Tuple | null;
  /** 開いて向けるパノラマ(代表の読み、無ければ最初の読み。読みが無ければ null。詳細設計 §21.4.8)。 */
  readonly pano: { readonly imageId: number } | null;
}

export const DEFAULT_PLATE_FILTER: PlateFilter = { groupId: null, includeExcluded: false, confidence: [], review: [], place: [], conflictOnly: false, word: '' };

const defaultTimer = (fn: () => void, ms: number): (() => void) => {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
};

const summaryOf = (d: RecordDetail): RecordSummary => ({
  id: d.id,
  groupId: d.groupId,
  snapshotRev: d.snapshotRev,
  color: d.color,
  text: d.text,
  mainItem: d.mainItem,
  confidence: d.confidence,
  review: d.review,
  state: d.state,
  conflict: d.conflict,
  place: d.place,
  center: d.center,
  n: d.n,
  width: d.width,
  height: d.height,
  direction: d.direction,
  updatedAt: d.updatedAt,
});

const markerOf = (r: RecordSummary): PlateMarkerRecord => ({ id: r.id, groupId: r.groupId, color: r.color, center: r.center, n: r.n, width: r.width, height: r.height, direction: r.direction, confidence: r.confidence });

export class PlateRecordsService {
  readonly #deps: PlateRecordsDeps;
  readonly #setTimer: (fn: () => void, ms: number) => () => void;
  #handle: number | null = null;
  /** 一覧の条件ごとの通し番号(古い応答を捨てる)。 */
  #seq = 0;
  #markerSeq = 0;
  #detailSeq = 0;
  #flySeq = 0;
  #stopWait: (() => void) | null = null;
  #urls: string[] = [];

  /** 検索の欄の入力(待ってから filter.word に当てる)。 */
  readonly word = signal('');
  readonly filter = signal<PlateFilter>(DEFAULT_PLATE_FILTER);
  readonly sort = signal<PlateSort>('updated');
  readonly rows = signal<readonly RecordSummary[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly listError = signal<ErrorKind | null>(null);
  /** データベースにある全部のグループの写し(一覧の切り替え・色・名前)。 */
  readonly groups = signal<readonly PlateGroupInfo[]>([]);
  readonly selectedId = signal<string | null>(null);
  readonly detail = signal<RecordDetail | null>(null);
  readonly detailError = signal<ErrorKind | null>(null);
  /** 画像を出している読みの ID。 */
  readonly readingId = signal<string | null>(null);
  readonly images = signal<{ readonly crop: string | null; readonly context: string | null }>({ crop: null, context: null });
  /** 直しが先に変わっていた(読み直して理由を出す)。 */
  readonly conflict = signal(false);
  /** 直しの失敗(conflict を除く)。 */
  readonly actionError = signal<ResultError | null>(null);
  /** 直す欄の入力を捨てる合図(読み直し・保存のたびに進む)。 */
  readonly editEpoch = signal(0);
  /** 印の記録(除外しない記録。20,000 件まで)。 */
  readonly markerRecords = signal<readonly PlateMarkerRecord[]>([]);
  /** 印の総数(データベースの除外しない記録の数)。 */
  readonly markerTotal = signal(0);
  /** 印を隠したグループ(保存しない)。 */
  readonly hiddenGroups = signal<ReadonlySet<string>>(new Set());
  readonly flyRequest = signal<PlateFlyRequest | null>(null);

  /** データベースに記録があるか(節の状態表の「データベースがあるとき」)。 */
  readonly hasRecords = computed(() => this.markerTotal() > 0 || this.total() > 0);
  readonly markers = computed<readonly PlateMarkerRecord[]>(() => {
    const hidden = this.hiddenGroups();
    return hidden.size === 0 ? this.markerRecords() : this.markerRecords().filter((m) => !hidden.has(m.groupId));
  });
  readonly selectedIndex = computed(() => {
    const id = this.selectedId();
    return id === null ? -1 : this.rows().findIndex((r) => r.id === id);
  });

  constructor(deps: PlateRecordsDeps) {
    this.#deps = deps;
    this.#setTimer = deps.setTimer ?? defaultTimer;
    deps.bridge.onPlatesChanged((event) => void this.changed(event));
  }

  get handle(): number | null {
    return this.#handle;
  }

  // ---- サイト ----

  /** 開いているサイトが変わった(閉じたら null): 一覧・詳細・印・入切を捨てて読み直す。 */
  async siteChanged(handle: number | null): Promise<void> {
    this.#handle = handle;
    this.#stopWait?.();
    this.#stopWait = null;
    this.#seq++;
    this.#markerSeq++;
    this.word.set('');
    this.filter.set(DEFAULT_PLATE_FILTER);
    this.sort.set('updated');
    this.rows.set([]);
    this.total.set(0);
    this.groups.set([]);
    this.listError.set(null);
    this.markerRecords.set([]);
    this.markerTotal.set(0);
    this.hiddenGroups.set(new Set());
    this.flyRequest.set(null);
    this.#clearDetail();
    if (handle === null) return;
    await Promise.all([this.reload(), this.reloadMarkers()]);
  }

  // ---- 一覧の条件 ----

  /** 検索の欄。300 ms 待ってから送り、前の待ちを捨てる。 */
  setWord(text: string): void {
    this.word.set(text);
    this.#stopWait?.();
    this.#stopWait = this.#setTimer(() => {
      this.#stopWait = null;
      this.filter.update((f) => ({ ...f, word: text.trim().slice(0, PLATE_LIMITS.wordMax) }));
      void this.reload();
    }, PLATE_SEARCH_WAIT_MS);
  }

  /** 絞り込み・グループの切り替え(すぐ送る)。待っている語も当てる。 */
  setFilter(patch: Partial<Omit<PlateFilter, 'word'>>): void {
    this.#stopWait?.();
    this.#stopWait = null;
    const word = this.word().trim().slice(0, PLATE_LIMITS.wordMax);
    this.filter.update((f) => ({ ...f, ...patch, word }));
    void this.reload();
  }

  /** 押せる小札の入切(確度・確認の状態・場所)。 */
  toggleChip<K extends 'confidence' | 'review' | 'place'>(key: K, value: PlateFilter[K][number]): void {
    const list = this.filter()[key] as readonly string[];
    const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
    this.setFilter({ [key]: next } as Partial<PlateFilter>);
  }

  setSort(sort: PlateSort): void {
    this.sort.set(sort);
    void this.reload();
  }

  /** 今の条件で offset 0 から読み直す(行を捨てる)。 */
  async reload(): Promise<void> {
    const handle = this.#handle;
    if (handle === null) return;
    const seq = ++this.#seq;
    this.rows.set([]);
    this.total.set(0);
    this.loading.set(true);
    const result = await this.#deps.bridge.platesQuery({ handle, filter: this.filter(), sort: this.sort(), offset: 0, limit: PLATE_LIMITS.rowsMax });
    if (seq !== this.#seq) return;
    this.loading.set(false);
    if (!result.ok) {
      this.listError.set(result.error.kind);
      return;
    }
    this.listError.set(null);
    this.rows.set(result.value.rows);
    this.total.set(result.value.total);
    if (result.value.groups !== undefined) this.groups.set(result.value.groups);
  }

  /** 末尾まで巻いた: 次の 500 件を足す。 */
  async loadMore(): Promise<void> {
    const handle = this.#handle;
    if (handle === null || this.loading() || this.rows().length >= this.total()) return;
    const seq = this.#seq;
    this.loading.set(true);
    const result = await this.#deps.bridge.platesQuery({ handle, filter: this.filter(), sort: this.sort(), offset: this.rows().length, limit: PLATE_LIMITS.rowsMax });
    if (seq !== this.#seq) return;
    this.loading.set(false);
    if (!result.ok) {
      this.listError.set(result.error.kind);
      return;
    }
    const known = new Set(this.rows().map((r) => r.id));
    this.rows.set([...this.rows(), ...result.value.rows.filter((r) => !known.has(r.id))]);
    this.total.set(result.value.total);
  }

  // ---- 知らせ ----

  async changed(event: PlateChanged): Promise<void> {
    if (event.handle !== this.#handle) return;
    if (event.all) {
      const selected = this.selectedId();
      await Promise.all([this.reload(), this.reloadMarkers(), selected === null ? Promise.resolve() : this.#loadDetail(selected, false)]);
      return;
    }
    const ids = new Set(event.ids);
    const loaded = this.rows().filter((r) => ids.has(r.id)).map((r) => r.id);
    const selected = this.selectedId();
    await Promise.all(
      loaded.map(async (id) => {
        if (id === selected) return this.#loadDetail(id, false);
        const handle = this.#handle;
        if (handle === null) return;
        const r = await this.#deps.bridge.platesGet({ handle, id });
        if (r.ok && handle === this.#handle) this.#applySummary(summaryOf(r.value));
      }),
    );
    if (selected !== null && ids.has(selected) && !loaded.includes(selected)) await this.#loadDetail(selected, false);
  }

  /** 行と印へ要約を当てる。除外した記録は除外を出さない条件なら一覧から外し、印からはいつも外す。 */
  #applySummary(s: RecordSummary): void {
    const rows = this.rows();
    const i = rows.findIndex((r) => r.id === s.id);
    if (i >= 0) {
      if (s.state === 'excluded' && !this.filter().includeExcluded) {
        this.rows.set(rows.filter((r) => r.id !== s.id));
        this.total.update((t) => Math.max(0, t - 1));
      } else this.rows.set(rows.map((r) => (r.id === s.id ? s : r)));
    }
    const markers = this.markerRecords();
    const k = markers.findIndex((m) => m.id === s.id);
    if (s.state === 'excluded') {
      if (k >= 0) this.markerRecords.set(markers.filter((m) => m.id !== s.id));
    } else if (k >= 0) this.markerRecords.set(markers.map((m) => (m.id === s.id ? markerOf(s) : m)));
    else if (markers.length < PLATE_LIMITS.markersMax) this.markerRecords.set([...markers, markerOf(s)]);
  }

  // ---- 印 ----

  /** 印の記録を 500 件ずつ 20,000 件まで読み直す(除外しない記録)。 */
  async reloadMarkers(): Promise<void> {
    const handle = this.#handle;
    if (handle === null) return;
    const seq = ++this.#markerSeq;
    const out: PlateMarkerRecord[] = [];
    let total = 0;
    for (let offset = 0; out.length < PLATE_LIMITS.markersMax; offset += PLATE_LIMITS.rowsMax) {
      const limit = Math.min(PLATE_LIMITS.rowsMax, PLATE_LIMITS.markersMax - out.length);
      const r = await this.#deps.bridge.platesQuery({ handle, filter: DEFAULT_PLATE_FILTER, sort: 'updated', offset, limit });
      if (seq !== this.#markerSeq) return;
      if (!r.ok) break;
      total = r.value.total;
      for (const row of r.value.rows) if (row.state === 'normal') out.push(markerOf(row));
      if (r.value.rows.length === 0 || offset + r.value.rows.length >= total) break;
    }
    this.markerRecords.set(out.slice(0, PLATE_LIMITS.markersMax));
    this.markerTotal.set(total);
  }

  setGroupVisible(groupId: string, visible: boolean): void {
    const next = new Set(this.hiddenGroups());
    if (visible) next.delete(groupId);
    else next.add(groupId);
    this.hiddenGroups.set(next);
  }

  // ---- 選ぶ・詳細 ----

  /** 記録を選ぶ(null で一覧へ戻る)。fly なら詳細が読めたときに飛ぶ要求を出す(一覧で選んだとき)。 */
  async select(id: string | null, fly = false): Promise<void> {
    if (id === this.selectedId() && id !== null) {
      if (fly) this.#requestFly();
      return;
    }
    this.#clearDetail();
    this.selectedId.set(id);
    if (id !== null) await this.#loadDetail(id, fly);
  }

  /** 前(-1)・次(+1)の記録へ移る。 */
  async step(delta: -1 | 1): Promise<void> {
    const i = this.selectedIndex();
    const next = this.rows()[i + delta];
    if (i < 0 || next === undefined) return;
    await this.select(next.id, true);
  }

  #clearDetail(): void {
    this.#detailSeq++;
    this.detail.set(null);
    this.detailError.set(null);
    this.readingId.set(null);
    this.conflict.set(false);
    this.actionError.set(null);
    this.#setImages(null, null);
  }

  /** 詳細を読む。画像は代表の読み(無ければ先頭)のもの。 */
  async #loadDetail(id: string, fly: boolean): Promise<void> {
    const handle = this.#handle;
    if (handle === null) return;
    const seq = ++this.#detailSeq;
    const r = await this.#deps.bridge.platesGet({ handle, id });
    if (seq !== this.#detailSeq || this.selectedId() !== id) return;
    if (!r.ok) {
      this.detailError.set(r.error.kind);
      return;
    }
    this.#setDetail(r.value);
    if (fly) this.#requestFly();
    const current = this.readingId();
    const keep = current !== null && r.value.readings.some((x) => x.id === current) ? current : (r.value.representativeId ?? r.value.readings[0]?.id ?? null);
    if (keep !== current || this.images().crop === null) await this.showReading(keep);
  }

  #setDetail(d: RecordDetail): void {
    this.detail.set(d);
    this.detailError.set(null);
    this.#applySummary(summaryOf(d));
  }

  #requestFly(): void {
    const d = this.detail();
    if (d === null) return;
    const e2 = d.shape.kind === 'plane' ? d.shape.e2 : null;
    const reading = d.readings.find((r) => r.id === d.representativeId) ?? d.readings[0];
    this.flyRequest.set({ seq: ++this.#flySeq, id: d.id, center: d.center, n: d.n, longSide: Math.max(d.width, d.height), e2, pano: reading === undefined ? null : { imageId: reading.imageId } });
  }

  /** その読みの画像(切り出しと周りの見え)に替える。null で消す。 */
  async showReading(readingId: string | null): Promise<void> {
    const handle = this.#handle;
    this.readingId.set(readingId);
    const seq = this.#detailSeq;
    if (handle === null || readingId === null) {
      this.#setImages(null, null);
      return;
    }
    const load = async (kind: PlateImageKind): Promise<Uint8Array | null> => {
      const r = await this.#deps.bridge.platesImage({ handle, readingId, kind });
      return r.ok ? r.value : null;
    };
    const [crop, context] = await Promise.all([load('crop'), load('context')]);
    if (seq !== this.#detailSeq || this.readingId() !== readingId) return;
    this.#setImages(crop === null ? null : this.#deps.createUrl(crop), context === null ? null : this.#deps.createUrl(context));
  }

  /** 画像の URL を替え、前の URL を放す。 */
  #setImages(crop: string | null, context: string | null): void {
    for (const url of this.#urls) this.#deps.revokeUrl(url);
    this.#urls = [crop, context].filter((u): u is string => u !== null);
    this.images.set({ crop, context });
  }

  // ---- 直し ----

  /** 選んだ記録を直す。先に変わっていたら詳細を読み直し、入力を捨てて理由を出す。結果の種別(成功は null)を返す。 */
  async update(change: PlateUpdateOp): Promise<ErrorKind | null> {
    const handle = this.#handle;
    const d = this.detail();
    if (handle === null || d === null) return 'invalidArgument';
    this.actionError.set(null);
    const r = await this.#deps.bridge.platesUpdate({ handle, id: d.id, expectedUpdatedAt: d.updatedAt, change });
    if (this.selectedId() !== d.id) return r.ok ? null : r.error.kind;
    if (!r.ok) {
      if (r.error.kind === 'conflict') {
        this.conflict.set(true);
        this.editEpoch.update((n) => n + 1);
        await this.#loadDetail(d.id, false);
        this.conflict.set(true);
      } else this.actionError.set(r.error);
      return r.error.kind;
    }
    this.conflict.set(false);
    this.#setDetail(r.value);
    this.editEpoch.update((n) => n + 1);
    if (change.op === 'representative') await this.showReading(change.readingId);
    return null;
  }

  async deleteRecords(target: PlateDeleteTarget): Promise<ResultError | null> {
    const handle = this.#handle;
    if (handle === null) return { kind: 'invalidArgument' };
    const r = await this.#deps.bridge.platesDelete({ handle, target });
    return r.ok ? null : r.error;
  }

  /** CSV に書き出す(今の絞り込みの結果か全記録)。書いた件数か失敗。取りやめは aborted。 */
  async exportCsv(scope: 'filter' | 'all'): Promise<{ readonly written: number } | ResultError> {
    const handle = this.#handle;
    if (handle === null) return { kind: 'invalidArgument' };
    const r = await this.#deps.bridge.platesExportCsv({ handle, target: scope === 'all' ? 'all' : { filter: this.filter(), sort: this.sort() } });
    return r.ok ? r.value : r.error;
  }
}
