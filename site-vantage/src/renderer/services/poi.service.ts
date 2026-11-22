// POI の一覧の状態・世代・アイコンの読み込みの列・選択と、表示の木の判定による印の絞り込み(詳細設計 §9.4.1・§9.4.8・§33.5)。three を知らず、ビューへは PoiViewPort を通して渡す。
// 画像の復号と HTML の解析は依存として受ける(試験で偽にする)。
import { computed, signal, untracked } from '@angular/core';
import type { PoiIcon, PoiList, PoiView, SiteVantageBridge } from '../../shared/bridge-api.ts';
import { isUnregistered } from '../../shared/poi-api.ts';
import type { MapPoiSource } from '../view/map-poi.ts';
import type { SiteViewController } from '../view/site-view-controller.ts';
import type { NoticeService } from './notice.service.ts';
import { buildRows, chooseIcon, filterRows, htmlToText, iconCandidates, iconsToLoad, markerIcons, pickLocalized, typeOf, type HtmlNode, type PoiRow } from './poi-text.ts';

export const NOTICE_POIS = 'pois';
/** 種別・グループの失敗(POI の節に出す)。 */
export const NOTICE_POI_META = 'poiMeta';
/** アイコンの同時の読み込み(詳細設計 §9.4.9)。 */
export const MAX_ICON_LOADS = 4;

/** closed はサイトを開いていない。 */
export type PoiLoadState = 'closed' | 'loading' | 'ready' | 'error';

/** サービスが使うビューの口。 */
export type PoiViewPort = Pick<SiteViewController, 'setPois' | 'setPoiIcon' | 'setPoiState' | 'focusPoi' | 'clearPoiIcons'>;

/** 復号した絵(アトラスの区画と一覧の行の画像の URL)。 */
export interface PoiImage {
  readonly image: CanvasImageSource;
  readonly url: string;
}

export interface PoiServiceDeps {
  readonly bridge: Pick<SiteVantageBridge, 'poisList' | 'poiIcon'>;
  readonly notices: NoticeService;
  /** アプリの言語(signal を読む)。 */
  language(): string;
  /** タイトルの無い POI の文言(辞書の「(タイトルなし)」。言語の signal を読む)。 */
  untitled(): string;
  /** 復号できなければ null。 */
  decodeIcon(icon: PoiIcon): Promise<PoiImage | null>;
  /** 行の画像の URL を解く。 */
  releaseIcon(image: PoiImage): void;
  /** 説明の HTML を不活性な文書にする。 */
  parseHtml(html: string): HtmlNode;
}

/** 右パネルの詳細。値の無い項目は空文字か null(画面は「—」を出す)。 */
export interface PoiDetail {
  readonly id: number;
  readonly title: string;
  readonly typeName: string;
  readonly groupName: string;
  readonly description: string;
  readonly updatedAt: number | null;
  readonly iconUrl: string | null;
}

export class PoiService {
  readonly #deps: PoiServiceDeps;
  #view: PoiViewPort | null = null;
  #jump: ((id: number) => void) | null = null;
  #handle: number | null = null;
  /** 印を出すかの判定(表示の木。既定は出さない。詳細設計 §33.5)。 */
  readonly #shown = signal<(poi: PoiView) => boolean>(() => false);
  #generation = 0;
  readonly #list = signal<PoiList | null>(null);
  readonly #images = new Map<number, PoiImage>();
  readonly #failed = new Set<number>();
  readonly #loading = new Set<number>();
  #queue: number[] = [];
  /** 印に使う iconId(ビューのアトラスへ渡すのはこれだけ)。 */
  #markerIcons = new Set<number>();

  readonly state = signal<PoiLoadState>('closed');
  /** 読み込んだ一覧(POIツールが使う。詳細設計 §26.5)。 */
  readonly list = this.#list.asReadonly();
  /** 世代が進んだ(サイトの切り替え)ときの聞き手(POIツールの状態を戻す)。 */
  #advanceListener: () => void = () => undefined;
  readonly filter = signal('');
  readonly selectedId = signal<number | null>(null);
  /** 利用者が隠した POI の ID(プロジェクトエクスプローラーのピンの表示。描画だけを変え、サイトの切り替えで空に戻す。詳細設計 §63.5.4)。 */
  readonly hiddenIds = signal<ReadonlySet<number>>(new Set());
  readonly hoverId = signal<number | null>(null);
  /** 選んだ POI の位置(フロアマップが描く。詳細設計 §21.4.7)。 */
  readonly selectedLocation = computed(() => {
    const id = this.selectedId();
    const list = this.#list();
    return id === null || list === null ? null : (list.pois.find((p) => p.id === id)?.location ?? null);
  });
  /** 読み込んだ絵の URL(iconId → blob:)。 */
  readonly iconUrls = signal<ReadonlyMap<number, string>>(new Map());
  /** 表示の木で出す POI のうち位置未登録でないものと、印の絵の ID(読み込み済みの最初の候補。フロアマップが描く。詳細設計 §41.3)。 */
  readonly shownPois = computed<readonly MapPoiSource[]>(() => {
    const list = this.#list();
    const shown = this.#shown();
    const hidden = this.hiddenIds();
    const urls = this.iconUrls();
    if (list === null) return [];
    return list.pois
      .filter((poi) => shown(poi) && !hidden.has(poi.id) && !isUnregistered(poi.location))
      .map((poi) => ({ id: poi.id, location: poi.location, importance: poi.importance, iconId: chooseIcon(iconCandidates(poi, typeOf(list, poi)), (i) => urls.has(i)) }));
  });
  readonly rows = computed<readonly PoiRow[]>(() => {
    const list = this.#list();
    return list === null ? [] : buildRows(list, this.#deps.language(), this.#deps.untitled());
  });
  readonly filteredRows = computed(() => filterRows(this.rows(), this.filter()));
  readonly hovered = computed(() => {
    const id = this.hoverId();
    return id === null ? null : (this.rows().find((r) => r.id === id) ?? null);
  });
  readonly detail = computed<PoiDetail | null>(() => {
    const id = this.selectedId();
    const row = id === null ? undefined : this.rows().find((r) => r.id === id);
    if (row === undefined) return null;
    const html = pickLocalized(row.poi.descriptions, this.#deps.language());
    return {
      id: row.id,
      title: row.title,
      typeName: row.typeName,
      groupName: row.groupName,
      description: html === '' ? '' : htmlToText(this.#deps.parseHtml(html)),
      updatedAt: row.poi.updatedAt,
      iconUrl: this.iconUrlOf(row.poi),
    };
  });

  constructor(deps: PoiServiceDeps) {
    this.#deps = deps;
  }

  /** 読み込んだ絵(無ければ null。フロアマップが描く。詳細設計 §41.3)。 */
  iconImage(iconId: number): CanvasImageSource | null {
    return this.#images.get(iconId)?.image ?? null;
  }

  /** 行と詳細の絵の URL(読み込み済みの最初の候補。無ければ null)。 */
  iconUrlOf(poi: PoiView): string | null {
    const list = this.#list();
    const urls = this.iconUrls();
    if (list === null) return null;
    const id = chooseIcon(iconCandidates(poi, typeOf(list, poi)), (i) => urls.has(i));
    return id === null ? null : (urls.get(id) ?? null);
  }

  /** ビューができた: 読み込んだ絵と印を渡し直す。 */
  attachView(view: PoiViewPort): void {
    this.#view = view;
    for (const [id, image] of this.#images) if (this.#markerIcons.has(id)) view.setPoiIcon(id, image.image);
    this.#syncView();
  }

  detachView(): void {
    this.#view = null;
  }

  /** サイトを開いた(handle)・閉じた(null)。 */
  setSite(handle: number | null): void {
    if (handle === this.#handle) return;
    this.#handle = handle;
    this.#advance();
  }

  /** 印を出すかの判定を替える(表示の木の入切。詳細設計 §33.5)。世代は進めず、一覧・絵・選択は捨てない。 */
  setShown(predicate: (poi: PoiView) => boolean): void {
    this.#shown.set(predicate);
    this.#syncView();
  }

  /** 利用者が隠した POI の集合を置き換える(表示の木の判定と重ね、どちらか一方でも隠していれば印を描かない)。中身が同じなら何もしない。 */
  setHidden(ids: ReadonlySet<number>): void {
    const cur = this.hiddenIds();
    if (cur.size === ids.size && [...ids].every((id) => cur.has(id))) return;
    this.hiddenIds.set(new Set(ids));
    this.#syncView();
  }

  /** 世代が進んだときの聞き手を置く(POIツール。詳細設計 §26.5)。 */
  setAdvanceListener(listener: () => void): void {
    this.#advanceListener = listener;
  }

  /** 世代を進め、持っているものを捨て、条件が揃っていれば読む。 */
  #advance(): void {
    this.#generation++;
    this.#advanceListener();
    this.#list.set(null);
    this.selectedId.set(null);
    this.hoverId.set(null);
    this.filter.set('');
    this.hiddenIds.set(new Set());
    for (const image of this.#images.values()) this.#deps.releaseIcon(image);
    this.#images.clear();
    this.#failed.clear();
    this.#loading.clear();
    this.#queue = [];
    this.#markerIcons = new Set();
    this.iconUrls.set(new Map());
    this.#deps.notices.clear(NOTICE_POIS);
    this.#deps.notices.clear(NOTICE_POI_META);
    this.#view?.clearPoiIcons();
    this.#view?.setPois([]);
    this.#view?.setPoiState(null, null);
    if (this.#handle === null) this.state.set('closed');
    else void this.#load();
  }

  /** 再試行: 今の世代のまま 3 つの一覧を読み直す。読み込み済みの絵は使い続ける。 */
  retry(): Promise<void> {
    if (this.#handle === null) return Promise.resolve();
    return this.#load();
  }

  async #load(): Promise<void> {
    const generation = this.#generation;
    const handle = this.#handle as number;
    this.state.set('loading');
    const result = await this.#deps.bridge.poisList(handle);
    if (generation !== this.#generation) return;
    const notices = this.#deps.notices;
    notices.clear(NOTICE_POIS);
    if (!result.ok) {
      // 印と一覧を出さない。点群の表示は続ける。
      this.#list.set(null);
      this.selectedId.set(null);
      this.hoverId.set(null);
      this.state.set('error');
      notices.report(NOTICE_POIS, result.error.kind);
      this.#syncView();
      return;
    }
    const list = result.value;
    notices.clear(NOTICE_POI_META);
    for (const e of [list.typesError, list.groupsError]) if (e !== null) notices.report(NOTICE_POI_META, e.kind);
    this.#list.set(list);
    const selected = this.selectedId();
    if (selected !== null && !list.pois.some((p) => p.id === selected)) this.selectedId.set(null);
    this.state.set('ready');
    // 印に使う絵だけをビューのアトラスへ渡す(木のためだけの絵で区画を埋めない)。読み込み済みで新たに印に使うものはここで渡す。
    const before = this.#markerIcons;
    this.#markerIcons = new Set(markerIcons(list));
    for (const id of this.#markerIcons) {
      const image = this.#images.get(id);
      if (image !== undefined && !before.has(id)) this.#view?.setPoiIcon(id, image.image);
    }
    this.#syncView();
    for (const id of iconsToLoad(list)) if (!this.#images.has(id) && !this.#failed.has(id) && !this.#loading.has(id) && !this.#queue.includes(id)) this.#queue.push(id);
    this.#pump(generation, handle);
  }

  #pump(generation: number, handle: number): void {
    while (this.#loading.size < MAX_ICON_LOADS && this.#queue.length > 0) {
      const id = this.#queue.shift() as number;
      this.#loading.add(id);
      void this.#loadIcon(id, generation, handle);
    }
  }

  async #loadIcon(id: number, generation: number, handle: number): Promise<void> {
    const result = await this.#deps.bridge.poiIcon(handle, id);
    if (generation !== this.#generation) return;
    const image = result.ok ? await this.#deps.decodeIcon(result.value) : null;
    if (generation !== this.#generation) {
      if (image !== null) this.#deps.releaseIcon(image);
      return;
    }
    this.#loading.delete(id);
    if (image === null) {
      // 取得の失敗と復号できない画像は知らせず、以後も飛ばす。
      this.#failed.add(id);
    } else {
      this.#images.set(id, image);
      this.iconUrls.update((m) => new Map(m).set(id, image.url));
      if (this.#markerIcons.has(id)) this.#view?.setPoiIcon(id, image.image);
      this.#syncView();
    }
    this.#pump(generation, handle);
  }

  /** 選ぶ(null で外す)。視点は動かさない。 */
  select(id: number | null): void {
    this.selectedId.set(id);
    this.#syncState();
  }

  /** 一覧の行: 選んで視点を移す。 */
  open(id: number): void {
    this.select(id);
    this.focus(id);
  }

  /** ダブルクリック(3D の印と POIツールの行。詳細設計 §39.4): 選んで、置いてあれば見えるパノラマへ移る処理を、無ければ視点を寄せる。 */
  jump(id: number): void {
    this.select(id);
    if (this.#jump !== null) this.#jump(id);
    else this.focus(id);
  }

  /** 見えるパノラマへ移る処理を置く(Viewport が置き、破棄で null)。 */
  setJump(fn: ((id: number) => void) | null): void {
    this.#jump = fn;
  }

  /** その POI が見える位置へ視点を移す(視点が無ければ何もしない)。 */
  focus(id: number): void {
    this.#view?.focusPoi(id);
  }

  setHover(id: number | null): void {
    if (id === this.hoverId()) return;
    this.hoverId.set(id);
    this.#syncState();
  }

  #syncState(): void {
    this.#view?.setPoiState(this.selectedId(), this.hoverId());
  }

  /** 表示の木で出す POI の印の列(絵は読み込み済みの最初の候補)と状態をビューへ渡す。 */
  #syncView(): void {
    const view = this.#view;
    if (view === null) return;
    const list = this.#list();
    // 呼び手の反応の文脈に判定を結び付けない。
    const shown = untracked(() => this.#shown());
    const hidden = untracked(() => this.hiddenIds());
    view.setPois(
      list === null
        ? []
        : list.pois.filter((poi) => shown(poi) && !hidden.has(poi.id)).map((poi) => ({ id: poi.id, location: poi.location, importance: poi.importance, occlude: poi.visibilityCheck === true, iconId: chooseIcon(iconCandidates(poi, typeOf(list, poi)), (i) => this.#images.has(i)) })),
    );
    this.#syncState();
  }
}
