// 今のサイトの計測の列・選択・道具の signal と、読み込み・保存・知らせ(詳細設計 §13.10)。
// 書きは写しへすぐ当ててから measure:put を出す。同じ id の書きが出ている間は最新の 1 件だけを控え、応答の後に出す(古い書きが新しい書きを追い越さない)。
import { computed, signal } from '@angular/core';
import type { SiteVantageBridge } from '../../shared/bridge-api.ts';
import { MEASURE_LIMITS, type MeasureKind, type MeasurePoint, type Measurement, type ToGeo, nameLength } from '../../shared/measure.ts';
import { duplicateMeasurement, nextColor, normalizeFolder, normalizeNote, withinLimits } from '../view/measure-edit.ts';
import type { SectionState } from '../view/measure-controller.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';

/** 上端の帯の対象(詳細設計 §13.10)。 */
export const NOTICE_MEASURE_SAVE = `${APP_TARGET_PREFIX}measure-save`;
export const NOTICE_MEASURE_LOAD = `${APP_TARGET_PREFIX}measure-load`;

export interface MeasureServiceDeps {
  readonly bridge: Pick<SiteVantageBridge, 'measureList' | 'measurePut' | 'measureRemove'>;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
  /** 今の言語の種類の名前(既定の名前に使う。作った後は言語を替えても変えない)。 */
  kindName(kind: MeasureKind): string;
  /** 複製の id(省けば crypto.randomUUID)。 */
  newId?(): string;
  /** 今の時刻(UNIX ミリ秒。省けば Date.now)。 */
  now?(): number;
  /** 開いたサイトの地理座標への変換を読む(持たない・読めなければ null。省けば読まない。詳細設計 §13.22.5)。 */
  geoRef?(handle: number): Promise<ToGeo | null>;
  /** [0, 1) の乱数(色のスポイト。省けば Math.random)。 */
  random?(): number;
}

/** 既定の名前: 種類の名前と、サイトの中で種類ごとに振る通し番号(機能設計 §12.4)。 */
export function defaultName(list: readonly Measurement[], kind: MeasureKind, kindName: string): string {
  const re = new RegExp(`^${kindName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d+)$`);
  let max = 0;
  for (const m of list) {
    if (m.kind !== kind) continue;
    const hit = re.exec(m.name);
    if (hit !== null) max = Math.max(max, Number(hit[1]));
  }
  return Array.from(`${kindName} ${max + 1}`).slice(0, MEASURE_LIMITS.nameLength).join('');
}

/** 名前の入力を確かめる(空と 100 字を超えるものは取りやめ)。 */
export function normalizeName(input: string): string | null {
  const name = input.trim();
  return name === '' || nameLength(name) > MEASURE_LIMITS.nameLength ? null : name;
}

export class MeasureService {
  readonly #deps: MeasureServiceDeps;
  #handle: number | null = null;
  /** 応答待ちの id と、その間に控えた最新の書き。 */
  readonly #inFlight = new Set<string>();
  readonly #queued = new Map<string, Measurement>();
  /** put の応答を待つ間に消した id(応答の後にもう一度 remove を出し、写しに戻さない)。 */
  readonly #removed = new Set<string>();
  #seq = 0;

  readonly measurements = signal<readonly Measurement[]>([]);
  readonly selectedId = signal<string | null>(null);
  readonly selected = computed(() => this.measurements().find((m) => m.id === this.selectedId()) ?? null);
  /** 選んでいる種類(null は道具を選んでいない)。 */
  readonly tool = signal<MeasureKind | null>(null);
  /** 置いている途中の計測(コントローラの写し。2D フロアマップが描き、続けて置く。詳細設計 §13.17.3)。 */
  readonly placing = signal<Measurement | null>(null);
  /** 動かしている保存済みの計測の写し(点のドラッグ・ギズモの間。3D 表示と地図の両方が描く。null で無し。詳細設計 §13.21.2)。 */
  readonly preview = signal<Measurement | null>(null);
  /** 件数の上限に達している。 */
  readonly full = computed(() => this.measurements().length >= MEASURE_LIMITS.perSite);
  /** 削除の確認待ちの計測。 */
  readonly confirm = signal<Measurement | null>(null);
  /** 断面の帯の状態(コントローラから)。 */
  readonly section = signal<SectionState | null>(null);
  /** 断面を求める要求(null は閉じる)。Viewport がコントローラへ渡す。 */
  readonly sectionRequest = signal<{ readonly measurement: Measurement | null; readonly seq: number }>({ measurement: null, seq: 0 });
  /** 「見る」の要求。 */
  readonly fitRequest = signal<{ readonly measurement: Measurement; readonly seq: number } | null>(null);
  /** 開いているサイトがある。 */
  readonly open = signal(false);
  /** 止める事象(サイトを替えた・閉じた)の通し番号。Viewport がコントローラの stop へ渡す。 */
  readonly stops = signal(0);
  /** 置き終えた計測(プロジェクトエクスプローラーの取り込み。詳細設計 §63.6)。seq は add のたびに増える。 */
  readonly created = signal<{ readonly id: string; readonly name: string; readonly seq: number } | null>(null);
  /** 今のサイトの列を読み終えた(参照切れの判定。詳細設計 §63.6)。 */
  readonly loaded = signal(false);
  /** Ctrl+C で写した計測(このウィンドウの中だけ。サイトを替えても残す。機能設計 §12.18.2)。 */
  readonly clipboard = signal<Measurement | null>(null);
  /** 今のサイトの地理座標への変換(地理基準を持たない・読み終えていなければ null。詳細設計 §13.22.5)。 */
  readonly geo = signal<ToGeo | null>(null);

  constructor(deps: MeasureServiceDeps) {
    this.#deps = deps;
  }

  /** 開いているサイトの handle が変わった: 前のサイトの計測を捨てて読み直す。 */
  async siteChanged(handle: number | null): Promise<void> {
    this.#handle = handle;
    this.#queued.clear();
    this.#removed.clear();
    this.stops.update((n) => n + 1);
    this.measurements.set([]);
    this.selectedId.set(null);
    this.confirm.set(null);
    this.tool.set(null);
    this.placing.set(null);
    this.preview.set(null);
    this.closeSection();
    this.loaded.set(false);
    this.geo.set(null);
    this.open.set(handle !== null);
    if (handle === null) return;
    void this.#loadGeo(handle);
    const result = await this.#deps.bridge.measureList(handle);
    // handle の違う応答は捨てる。
    if (handle !== this.#handle || !result.ok) return;
    this.measurements.set(result.value.measurements);
    this.loaded.set(true);
    if (result.value.loadFailed) this.#deps.notices.report(NOTICE_MEASURE_LOAD, 'measureLoadFailed');
  }

  /** 地理座標への変換を読む。handle が変わっていれば捨てる。失敗は持たないとみなす(知らせない)。 */
  async #loadGeo(handle: number): Promise<void> {
    const load = this.#deps.geoRef;
    if (load === undefined) return;
    let geo: ToGeo | null;
    try {
      geo = await load(handle);
    } catch {
      geo = null;
    }
    if (handle === this.#handle) this.geo.set(geo);
  }

  /** 新しい計測の既定の名前(種類ごとに今ある番号の最大 + 1。削除しても詰めない)。 */
  nameFor(kind: MeasureKind): string {
    return defaultName(this.measurements(), kind, this.#deps.kindName(kind));
  }

  /** 種類のボタン: 選んでいる種類をもう一度押すと選びをやめる。上限に達している間は選ばない。 */
  toggleTool(kind: MeasureKind): void {
    if (this.tool() === kind) this.tool.set(null);
    else if (!this.full() && this.open()) this.tool.set(kind);
  }

  /** 数字のキーで種類を選ぶ(機能設計 §12.16.2)。選んでいる種類でも外さない。上限に達している間とサイトを開いていない間は選ばない。 */
  selectTool(kind: MeasureKind): void {
    if (this.tool() !== kind && !this.full() && this.open()) this.tool.set(kind);
  }

  /** コントローラの置いている途中の計測が変わった。 */
  placingChanged(m: Measurement | null): void {
    this.placing.set(m);
  }

  /** 動かしている計測の写しが変わった(null で動かし終えた・戻した)。 */
  previewChanged(m: Measurement | null): void {
    this.preview.set(m);
  }

  /** コントローラが道具を変えた(止める事象を含む)。 */
  toolChanged(kind: MeasureKind | null): void {
    this.tool.set(kind);
  }

  select(id: string | null): void {
    this.selectedId.set(id);
    const m = id === null ? null : (this.measurements().find((x) => x.id === id) ?? null);
    // 断面を選んだら帯を開く(表示を切った断面は開かない)。
    if (m !== null && m.kind === 'section' && m.visible) this.#requestSection(m);
  }

  /** 置き終えた計測: 末尾へ足して選び、保存する。 */
  add(m: Measurement): void {
    this.measurements.update((list) => [...list.filter((x) => x.id !== m.id), m]);
    this.#write(m);
    this.created.update((c) => ({ id: m.id, name: m.name, seq: (c?.seq ?? 0) + 1 }));
  }

  /** 点を動かした・名前・表示・幅を変えた計測を写しへすぐ当てて保存する。 */
  update(m: Measurement): void {
    const before = this.measurements().find((x) => x.id === m.id);
    if (before === undefined) return;
    this.measurements.update((list) => list.map((x) => (x.id === m.id ? m : x)));
    this.#write(m);
    const open = this.sectionRequest().measurement;
    if (open !== null && open.id === m.id) {
      if (!m.visible) this.closeSection();
      else if (m.points !== before.points || m.width !== before.width) this.#requestSection(m);
    } else if (m.kind === 'section' && m.visible && !before.visible && this.selectedId() === m.id) {
      this.#requestSection(m);
    }
  }

  rename(id: string, input: string): void {
    const name = normalizeName(input);
    const m = this.measurements().find((x) => x.id === id);
    if (name === null || m === undefined || m.name === name) return;
    this.update({ ...m, name });
  }

  setVisible(id: string, visible: boolean): void {
    const m = this.measurements().find((x) => x.id === id);
    if (m !== undefined && m.visible !== visible) this.update({ ...m, visible });
  }

  setWidth(id: string, width: number): void {
    const m = this.measurements().find((x) => x.id === id);
    const { min, max } = MEASURE_LIMITS.sectionWidth;
    if (m === undefined || m.kind !== 'section' || !Number.isFinite(width) || width < min || width > max || m.width === width) return;
    this.update({ ...m, width });
  }

  /** 色のスポイト: 今の色と違う候補から乱数で選んで当てる(機能設計 §12.18.3)。 */
  recolor(id: string): void {
    const m = this.measurements().find((x) => x.id === id);
    if (m === undefined) return;
    this.update({ ...m, color: nextColor(m.color, this.#deps.random ?? Math.random) });
  }

  /** 説明を変える(空なら説明を外す。上限を超えたら取りやめ。機能設計 §12.18.4)。 */
  setNote(id: string, input: string): void {
    const note = normalizeNote(input);
    const m = this.measurements().find((x) => x.id === id);
    if (note === undefined || m === undefined || (m.note ?? null) === note) return;
    const { note: _drop, ...rest } = m;
    this.update(note === null ? rest : { ...rest, note });
  }

  /** フォルダを変える(空ならフォルダから出す。上限を超えたら取りやめ。機能設計 §12.18.4)。 */
  setFolder(id: string, input: string): void {
    const folder = normalizeFolder(input);
    const m = this.measurements().find((x) => x.id === id);
    if (folder === undefined || m === undefined || (m.folder ?? null) === folder) return;
    const { folder: _drop, ...rest } = m;
    this.update(folder === null ? rest : { ...rest, folder });
  }

  /** フォルダの表示の入切(中の計測を全部同じにする)。 */
  setFolderVisible(folder: string, visible: boolean): void {
    for (const m of this.measurements()) if (m.folder === folder && m.visible !== visible) this.update({ ...m, visible });
  }

  /** Ctrl+C: 選んでいる計測を写す。選んでいなければ何もしない。写したら真。 */
  copy(): boolean {
    const m = this.selected();
    if (m === null) return false;
    this.clipboard.set(m);
    return true;
  }

  /** Ctrl+V: 写した計測を新しい計測として足して選ぶ。at があれば 1 点目をそこへ動かす。上限に達している・写していない・サイトを開いていないなら何もしない。足したら真。 */
  paste(at: MeasurePoint | null): boolean {
    const src = this.clipboard();
    if (src === null || this.full() || !this.open()) return false;
    const m = duplicateMeasurement(src, { id: this.#deps.newId?.() ?? crypto.randomUUID(), name: this.nameFor(src.kind), createdAt: Math.trunc(this.#deps.now?.() ?? Date.now()) }, at);
    if (!withinLimits(m)) return false;
    this.add(m);
    this.select(m.id);
    return true;
  }

  /** 削除の確認を出す(Delete と一覧の「削除」)。 */
  requestRemove(id: string): void {
    const m = this.measurements().find((x) => x.id === id);
    if (m !== undefined) this.confirm.set(m);
  }

  cancelRemove(): void {
    this.confirm.set(null);
  }

  /** 確認した計測を消す。 */
  async confirmRemove(): Promise<void> {
    const m = this.confirm();
    this.confirm.set(null);
    if (m === null) return;
    this.measurements.update((list) => list.filter((x) => x.id !== m.id));
    this.#queued.delete(m.id);
    if (this.selectedId() === m.id) this.selectedId.set(null);
    if (this.sectionRequest().measurement?.id === m.id) this.closeSection();
    // put の応答を待つ間に消したら消すほうを勝たせる(応答の後にもう一度 remove を出す)。
    if (this.#inFlight.has(m.id)) this.#removed.add(m.id);
    await this.#remove(m.id);
  }

  /** again は put の後に出し直す remove(先の remove で消えていれば invalidArgument で返るので知らせない)。 */
  async #remove(id: string, again = false): Promise<void> {
    const handle = this.#handle;
    if (handle === null) return;
    const result = await this.#deps.bridge.measureRemove(handle, id);
    if (handle !== this.#handle) return;
    if (again && !result.ok && result.error.kind === 'invalidArgument') return;
    this.#saved(result.ok ? result.value.saved : result.error.kind === 'aborted' ? null : false);
  }

  /** 「見る」。 */
  fit(id: string): void {
    const m = this.measurements().find((x) => x.id === id);
    if (m !== undefined) this.fitRequest.set({ measurement: m, seq: ++this.#seq });
  }

  /** コントローラの断面の状態。 */
  sectionChanged(state: SectionState | null): void {
    this.section.set(state);
  }

  /** 断面の帯を閉じる。 */
  closeSection(): void {
    if (this.sectionRequest().measurement !== null) this.sectionRequest.set({ measurement: null, seq: ++this.#seq });
    this.section.set(null);
  }

  /** 求め直す。 */
  recomputeSection(): void {
    const open = this.sectionRequest().measurement;
    const m = open === null ? undefined : this.measurements().find((x) => x.id === open.id);
    if (m !== undefined) this.#requestSection(m);
  }

  #requestSection(m: Measurement): void {
    this.sectionRequest.set({ measurement: m, seq: ++this.#seq });
  }

  #write(m: Measurement): void {
    if (this.#inFlight.has(m.id)) {
      this.#queued.set(m.id, m);
      return;
    }
    void this.#send(m);
  }

  async #send(m: Measurement): Promise<void> {
    const handle = this.#handle;
    if (handle === null) return;
    this.#inFlight.add(m.id);
    const result = await this.#deps.bridge.measurePut(handle, m);
    this.#inFlight.delete(m.id);
    if (handle !== this.#handle) return;
    if (this.#removed.delete(m.id)) {
      await this.#remove(m.id, true);
      return;
    }
    const next = this.#queued.get(m.id);
    if (result.ok && next === undefined) {
      const saved = result.value.measurement;
      this.measurements.update((list) => list.map((x) => (x.id === saved.id ? saved : x)));
    }
    this.#saved(result.ok ? result.value.saved : result.error.kind === 'aborted' ? null : false);
    if (next !== undefined) {
      this.#queued.delete(m.id);
      void this.#send(next);
    }
  }

  /** 保存の失敗は上端の帯に出し、次に保存できたら消す。null は知らせない(閉じたサイト)。写しは巻き戻さない。 */
  #saved(saved: boolean | null): void {
    if (saved === null) return;
    if (saved) this.#deps.notices.clear(NOTICE_MEASURE_SAVE);
    else this.#deps.notices.report(NOTICE_MEASURE_SAVE, 'measureSaveFailed');
  }
}
