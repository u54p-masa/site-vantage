// POIツールの状態と操作(詳細設計 §26.5)。一覧・選択・読み直しは PoiService(§9)のものを使い、絞り込み・チェック・位置登録・書き込み・ファイルを持つ。
// Angular の注入を使わず、依存は deps で受ける(試験で偽にする)。
import { computed, signal } from '@angular/core';
import type { SiteVantageBridge } from '../../shared/bridge-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { POI_LIMITS, type PoiCreate, type PoiFile, type PoiFileExtension, type PoiGroupTree, type PoiUpdate } from '../../shared/poi-api.ts';
import type { ErrorKind, Result } from '../../shared/result.ts';
import { exportWorkbook } from './poi-sheet.ts';
import { type SortMode, type ToolRow, deletePlan, exportTable, filterToolRows, nextSort, shareUrl, sortRows, toolRows } from './poi-table.ts';
import type { HtmlNode } from './poi-text.ts';
import type { PoiService } from './poi.service.ts';

export interface PoiToolsDeps {
  readonly bridge: Pick<SiteVantageBridge, 'poisCreate' | 'poisUpdate' | 'poisDelete' | 'poisGroups' | 'poiFileOpen' | 'poiFileSave' | 'siteModel'>;
  readonly poi: Pick<PoiService, 'list' | 'retry' | 'select' | 'open' | 'state'>;
  handle(): number | null;
  siteId(): number | null;
  instanceUrl(): string | null;
  language(): string;
  untitled(): string;
  parseHtml(html: string): HtmlNode;
  /** 訳した文言。 */
  t(key: string, params?: Record<string, string | number>): string;
  /** 確かめ(承諾で真)。 */
  confirm(request: { readonly title: string; readonly body: string; readonly lines?: readonly string[]; readonly confirmLabel: string }): Promise<boolean>;
}

export interface ToolMessage {
  readonly kind: 'info' | 'error';
  readonly text: string;
}

export type PoiToolDialog = 'import' | 'writeback' | 'batch' | null;

/** 書き込みの結果(失敗は種別、count は IVION の応答の件数の和。読めなければ null)。 */
export type WriteOutcome = { readonly ok: true; readonly count: number | null } | { readonly ok: false; readonly error: ErrorKind; readonly done: number };

export class PoiToolsService {
  readonly #deps: PoiToolsDeps;
  #formatResolve: ((v: PoiFileExtension | null) => void) | null = null;

  readonly query = signal('');
  readonly sort = signal<SortMode>('original');
  readonly unregistered = signal(false);
  readonly checked = signal<ReadonlySet<number>>(new Set());
  readonly locate = signal(false);
  readonly picked = signal<Vec3 | null>(null);
  readonly busy = signal(false);
  readonly progress = signal<{ readonly done: number; readonly total: number } | null>(null);
  readonly message = signal<ToolMessage | null>(null);
  readonly dialog = signal<PoiToolDialog>(null);
  /** 形式の小さなダイアログの文言(出していなければ null)。 */
  readonly formatPrompt = signal<string | null>(null);
  /** エンティティ ID → 名前(サイトの階層の階。「建物 > 階」)。 */
  readonly entityNames = signal<ReadonlyMap<number, string>>(new Map());

  /** 元の並びの全行(内部の POI を除く)。 */
  readonly allRows = computed<readonly ToolRow[]>(() => {
    const list = this.#deps.poi.list();
    return list === null ? [] : toolRows(list, this.#deps.language(), this.#deps.untitled(), this.entityNames(), (h) => this.#deps.parseHtml(h));
  });
  /** 出している行。 */
  readonly rows = computed(() => filterToolRows(sortRows(this.allRows(), this.sort(), this.#deps.language()), this.query(), this.unregistered()));
  readonly checkedShown = computed(() => this.rows().filter((r) => this.checked().has(r.id)).length);

  constructor(deps: PoiToolsDeps) {
    this.#deps = deps;
  }

  /** サイトの切り替え・POI の表示の入切で既定へ戻す。 */
  reset(): void {
    this.query.set('');
    this.sort.set('original');
    this.unregistered.set(false);
    this.checked.set(new Set());
    this.locate.set(false);
    this.picked.set(null);
    this.message.set(null);
    this.progress.set(null);
    this.dialog.set(null);
    this.answerFormat(null);
  }

  /** サイトの階層の階の名前を読む(読めなければ空)。 */
  async loadEntities(handle: number | null): Promise<void> {
    this.entityNames.set(new Map());
    if (handle === null) return;
    const r = await this.#deps.bridge.siteModel(handle);
    if (!r.ok || this.#deps.handle() !== handle) return;
    const names = new Map<number, string>();
    for (const f of r.value.floors) {
      const id = Number(f.id);
      if (f.id !== null && Number.isSafeInteger(id)) names.set(id, f.building === null || f.building === '' ? f.name : `${f.building} > ${f.name}`);
    }
    this.entityNames.set(names);
  }

  // ---- チェック ----

  toggleCheck(id: number, on: boolean): void {
    const next = new Set(this.checked());
    if (on) next.add(id);
    else next.delete(id);
    this.checked.set(next);
  }

  checkAll(): void {
    this.checked.set(new Set([...this.checked(), ...this.rows().map((r) => r.id)]));
  }

  uncheckAll(): void {
    this.checked.set(new Set());
  }

  /** 読み直しの後: 一覧に無くなった ID の選択を捨てる。 */
  pruneChecked(): void {
    const ids = new Set(this.allRows().map((r) => r.id));
    const kept = [...this.checked()].filter((id) => ids.has(id));
    if (kept.length !== this.checked().size) this.checked.set(new Set(kept));
  }

  cycleSort(): void {
    this.sort.set(nextSort(this.sort()));
  }

  async reload(): Promise<void> {
    await this.#deps.poi.retry();
    this.pruneChecked();
  }

  // ---- 削除 ----

  async remove(): Promise<void> {
    const handle = this.#deps.handle();
    const plan = deletePlan(this.checked(), this.rows());
    if (handle === null || this.busy()) return;
    const t = this.#deps.t;
    if (plan.ids.length === 0) {
      this.message.set({ kind: 'info', text: t('poiTools.deleteNone') });
      return;
    }
    const lines = plan.hidden > 0 ? [t('poiTools.deleteHidden', { count: plan.hidden })] : [];
    if (!(await this.#deps.confirm({ title: t('poiTools.deleteTitle'), body: t('poiTools.deleteBody', { count: plan.ids.length }), lines, confirmLabel: t('poiTools.delete') }))) return;
    this.busy.set(true);
    try {
      const deleted: number[] = [];
      let failed = 0;
      let error: ErrorKind | null = null;
      for (let i = 0; i < plan.ids.length; i += POI_LIMITS.deleteMax) {
        const r = await this.#deps.bridge.poisDelete(handle, plan.ids.slice(i, i + POI_LIMITS.deleteMax));
        if (!r.ok) {
          error = r.error.kind;
          failed += plan.ids.length - i;
          break;
        }
        deleted.push(...r.value.deleted);
        failed += r.value.failed.length;
      }
      if (this.#deps.handle() !== handle) return;
      const gone = new Set(deleted);
      this.checked.set(new Set([...this.checked()].filter((id) => !gone.has(id))));
      this.message.set(
        failed === 0
          ? { kind: 'info', text: t('poiTools.deleted', { count: deleted.length }) }
          : { kind: 'error', text: t('poiTools.deletePartial', { done: deleted.length, failed }) + (error === null ? '' : ` ${t('errors.' + error)}`) },
      );
      await this.reload();
    } finally {
      this.busy.set(false);
    }
  }

  // ---- 位置登録 ----

  setLocate(on: boolean): void {
    this.locate.set(on);
    if (!on) this.picked.set(null);
  }

  /** 3D 表示で拾った点(位置登録モードの間だけ受ける)。 */
  pick(point: Vec3 | null): void {
    if (!this.locate() || point === null) return;
    this.picked.set([point[0], point[1], point[2]]);
  }

  async place(id: number): Promise<boolean> {
    const point = this.picked();
    if (point === null || this.busy()) return false;
    const r = await this.writeUpdates([{ id, location: point }]);
    if (!r.ok) {
      this.message.set({ kind: 'error', text: `${this.#deps.t('poiTools.placeFailed')} ${this.#deps.t('errors.' + r.error)}` });
      return false;
    }
    this.picked.set(null);
    this.message.set({ kind: 'info', text: this.#deps.t('poiTools.placed') });
    await this.reload();
    return true;
  }

  // ---- 書き込み(50 件ずつ) ----

  writeCreates(creates: readonly PoiCreate[]): Promise<WriteOutcome> {
    return this.#write(creates, (h, part) => this.#deps.bridge.poisCreate(h, part));
  }

  writeUpdates(updates: readonly PoiUpdate[]): Promise<WriteOutcome> {
    return this.#write(updates, (h, part) => this.#deps.bridge.poisUpdate(h, part));
  }

  async #write<T>(items: readonly T[], send: (handle: number, part: readonly T[]) => Promise<Result<{ readonly count: number | null }>>): Promise<WriteOutcome> {
    const handle = this.#deps.handle();
    if (handle === null) return { ok: false, error: 'aborted', done: 0 };
    this.busy.set(true);
    let count: number | null = 0;
    let done = 0;
    try {
      this.progress.set({ done: 0, total: items.length });
      for (let i = 0; i < items.length; i += POI_LIMITS.batch) {
        const part = items.slice(i, i + POI_LIMITS.batch);
        const r = await send(handle, part);
        if (!r.ok) return { ok: false, error: r.error.kind, done };
        done += part.length;
        count = r.value.count === null || count === null ? null : count + r.value.count;
        this.progress.set({ done, total: items.length });
      }
      return { ok: true, count };
    } finally {
      this.busy.set(false);
      this.progress.set(null);
    }
  }

  async groups(): Promise<PoiGroupTree | null> {
    const handle = this.#deps.handle();
    if (handle === null) return null;
    const r = await this.#deps.bridge.poisGroups(handle);
    return r.ok ? r.value : null;
  }

  // ---- ファイル ----

  async openFile(): Promise<Result<PoiFile | null>> {
    return this.#deps.bridge.poiFileOpen();
  }

  async saveFile(name: string, extension: PoiFileExtension, bytes: Uint8Array): Promise<Result<string | null>> {
    return this.#deps.bridge.poiFileSave({ name, extension, bytes });
  }

  /** 形式の小さなダイアログ(キャンセルで null)。 */
  askFormat(prompt: string): Promise<PoiFileExtension | null> {
    this.answerFormat(null);
    this.formatPrompt.set(prompt);
    return new Promise((resolve) => {
      this.#formatResolve = resolve;
    });
  }

  answerFormat(value: PoiFileExtension | null): void {
    const resolve = this.#formatResolve;
    this.#formatResolve = null;
    this.formatPrompt.set(null);
    resolve?.(value);
  }

  /** 共有 URL(サイトとインスタンスが無ければ null)。 */
  urlOf(poiId: number): string | null {
    const base = this.#deps.instanceUrl();
    const siteId = this.#deps.siteId();
    return base === null || siteId === null ? null : shareUrl(base, siteId, poiId);
  }

  // ---- エクスポート ----

  async exportFile(): Promise<void> {
    const t = this.#deps.t;
    const base = this.#deps.instanceUrl();
    const siteId = this.#deps.siteId();
    if (base === null || siteId === null) return;
    const format = await this.askFormat(t('poiTools.exportFormat'));
    if (format === null) return;
    const rows = this.rows();
    let bytes: Uint8Array;
    try {
      bytes = exportWorkbook(exportTable(rows, { instanceUrl: base, siteId }), format);
    } catch {
      this.message.set({ kind: 'error', text: t('poiTools.exportFailed') });
      return;
    }
    const r = await this.saveFile(`exported-pois.${format}`, format, bytes);
    if (!r.ok) this.message.set({ kind: 'error', text: `${t('poiTools.exportFailed')} ${t('errors.' + r.error.kind)}` });
    else if (r.value !== null) this.message.set({ kind: 'info', text: t('poiTools.exported', { count: rows.length, name: r.value }) });
  }
}
