// プロジェクトエクスプローラーのサービス(詳細設計 §63.5、機能設計 §63)。今のサイトの文書の写し・保存の列・取り込み先・各機能からの通知・アイテムを開く。
// 判断は shared/project-tree.ts の純関数に寄せ、ここは「写しを替える → 保存する → 知らせる」だけを持つ。Angular の DI に依らない(試験で直接作る)。
import { computed, signal } from '@angular/core';
import type { SiteVantageBridge } from '../../shared/bridge-api.ts';
import { type ProjectDoc, type ProjectItem, type ProjectNode, type RefItemKind, type RelatedLink, type SavedView, normalizeProjectName } from '../../shared/project-api.ts';
import * as tree from '../../shared/project-tree.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';

/** 上端の帯の対象。 */
export const NOTICE_PROJECT_SAVE = `${APP_TARGET_PREFIX}project-save`;
export const NOTICE_PROJECT_LOAD = `${APP_TARGET_PREFIX}project-load`;
export const NOTICE_PROJECT_OPEN = `${APP_TARGET_PREFIX}project-open`;

/** アイテムを足すダイアログの候補の種類(関連プロジェクトは別に引く)。 */
export type CandidateKind = 'poi' | 'model3d' | 'measure' | 'volume';
export const CANDIDATE_KINDS: readonly CandidateKind[] = ['poi', 'model3d', 'measure', 'volume'];
/** 画面から拾うの候補の種類(機能設計 §63.6)。 */
export const PICK_KINDS: readonly CandidateKind[] = ['poi', 'model3d', 'measure'];

export interface Candidate {
  readonly ref: string;
  readonly name: string;
}

/** 他の機能の一覧の口(詳細設計 §63.6)。signal を読むので computed から呼べる。 */
export interface ProjectSources {
  candidates(kind: CandidateKind, shownOnly: boolean): readonly Candidate[];
  /** 今の実体の名前(無い・分からなければ null)。 */
  nameOf(kind: RefItemKind, ref: string): string | null;
  /** 読み終えた一覧の ID の集合(読み終わる前・判定しない種類は null)。 */
  known(kind: RefItemKind): ReadonlySet<string> | null;
}

/** 他の機能の操作の口(詳細設計 §63.6)。 */
export interface ProjectActions {
  open(kind: Exclude<RefItemKind, 'hideVolume'>, ref: string): void | Promise<void>;
  currentView(): SavedView | null;
  goToView(view: SavedView): Promise<void>;
  /** そのサイトを開き始める。開けないなら偽。 */
  openSite(link: RelatedLink): Promise<boolean>;
  /** 選択中のインスタンス ID。 */
  instanceId(): string | null;
}

export interface ProjectServiceDeps {
  readonly bridge: Pick<SiteVantageBridge, 'projectGet' | 'projectPut' | 'projectPeek'>;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
  readonly sources: ProjectSources;
  readonly actions: ProjectActions;
  newId(): string;
  now(): number;
  t(key: string, params?: Readonly<Record<string, string | number>>): string;
}

export type ProjectState = 'closed' | 'loading' | 'ready';

/** addRefs の結果。already は入らなかった最初の 1 件(名前と入っている道筋)。 */
export interface AddOutcome {
  readonly added: number;
  readonly already: { readonly name: string; readonly path: string } | null;
}

export class ProjectService {
  readonly #deps: ProjectServiceDeps;
  #generation = 0;
  #handle: number | null = null;
  #siteId: number | null = null;
  #sending = false;
  #queued: ProjectDoc | null = null;
  /** 関連プロジェクトから開いた先で選ぶプロジェクト。 */
  #pending: RelatedLink | null = null;
  /** POI の一覧の基準(世代の最初の一覧で置く)。 */
  #poiBase: Set<number> | null = null;

  readonly doc = signal<ProjectDoc | null>(null);
  readonly state = signal<ProjectState>('closed');
  readonly selectedRow = signal<string | null>(null);
  /** 直前に自動で入れたアイテム(機能設計 §63.3)。 */
  readonly lastIntake = signal<{ readonly itemId: string; readonly name: string } | null>(null);
  /** 「すでに入っています」の知らせ(区画に出す)。 */
  readonly already = signal<{ readonly name: string; readonly path: string } | null>(null);

  readonly projects = computed(() => {
    const d = this.doc();
    return d === null ? [] : tree.projectsOf(d);
  });
  readonly selectedProject = computed(() => {
    const d = this.doc();
    return d === null || d.selectedProjectId === null ? null : (d.nodes.find((n) => n.id === d.selectedProjectId) ?? null);
  });
  readonly rows = computed(() => {
    const d = this.doc();
    return d === null ? [] : tree.treeRows(d, d.selectedProjectId);
  });
  readonly intakePath = computed(() => {
    const d = this.doc();
    return d === null || d.intakeId === null ? null : tree.nodePath(d, d.intakeId).join(' / ');
  });

  constructor(deps: ProjectServiceDeps) {
    this.#deps = deps;
  }

  /** 開いているサイトが変わった: 写しと控えを捨てて読み直す(handle が null なら閉じる)。 */
  async siteChanged(handle: number | null, siteId: number | null): Promise<void> {
    const generation = ++this.#generation;
    this.#handle = handle;
    this.#siteId = siteId;
    this.#queued = null;
    this.#poiBase = null;
    this.doc.set(null);
    this.selectedRow.set(null);
    this.lastIntake.set(null);
    this.already.set(null);
    if (handle === null) {
      this.state.set('closed');
      return;
    }
    this.state.set('loading');
    const result = await this.#deps.bridge.projectGet(handle);
    if (generation !== this.#generation) return;
    if (!result.ok) {
      // 読めなかった: 空で始める(保存は次の変更で行う)。
      this.doc.set({ nodes: [], items: [], selectedProjectId: null, intakeId: null, expanded: [] });
      this.state.set('ready');
      if (result.error.kind !== 'aborted') this.#deps.notices.report(NOTICE_PROJECT_LOAD, 'projectLoadFailed');
      return;
    }
    this.doc.set(result.value.doc);
    this.state.set('ready');
    if (result.value.loadFailed) this.#deps.notices.report(NOTICE_PROJECT_LOAD, 'projectLoadFailed');
    const pending = this.#pending;
    if (pending !== null && pending.siteId === siteId) {
      this.#pending = null;
      this.#selectRelated(pending);
    }
  }

  #selectRelated(link: RelatedLink): void {
    const d = this.doc();
    if (d !== null && d.nodes.some((n) => n.id === link.projectId && n.parentId === null)) this.#apply(tree.selectProject(d, link.projectId));
    else this.#deps.notices.report(NOTICE_PROJECT_OPEN, 'projectRelatedMissing');
  }

  // ---- 書き ----

  /** 写しを替えて保存する(同じ文書なら何もしない)。 */
  #apply(next: ProjectDoc): void {
    if (next === this.doc()) return;
    this.doc.set(next);
    const sel = this.selectedRow();
    if (sel !== null && !next.nodes.some((n) => n.id === sel) && !next.items.some((i) => i.id === sel)) this.selectedRow.set(null);
    const last = this.lastIntake();
    if (last !== null && !next.items.some((i) => i.id === last.itemId)) this.lastIntake.set(null);
    this.#save(next);
  }

  #save(doc: ProjectDoc): void {
    if (this.#sending) {
      this.#queued = doc;
      return;
    }
    void this.#send(doc);
  }

  async #send(doc: ProjectDoc): Promise<void> {
    const handle = this.#handle;
    if (handle === null) return;
    const generation = this.#generation;
    this.#sending = true;
    const result = await this.#deps.bridge.projectPut(handle, doc);
    this.#sending = false;
    if (generation !== this.#generation) return;
    if (result.ok && result.value.saved) this.#deps.notices.clear(NOTICE_PROJECT_SAVE);
    else if (result.ok || result.error.kind !== 'aborted') this.#deps.notices.report(NOTICE_PROJECT_SAVE, 'projectSaveFailed');
    const next = this.#queued;
    this.#queued = null;
    if (next !== null) void this.#send(next);
  }

  // ---- 操作(詳細設計 §63.5) ----

  #node(parentId: string | null, name: string): ProjectNode {
    return { id: this.#deps.newId(), parentId, name, createdAt: this.#deps.now() };
  }

  /** 既定の名前(同じ親の中の数 + 1)。 */
  defaultNodeName(parentId: string | null): string {
    const d = this.doc();
    const count = d === null ? 0 : d.nodes.filter((n) => n.parentId === parentId).length;
    return tree.defaultName(this.#deps.t(parentId === null ? 'project.defaultProject' : 'project.defaultFolder'), count);
  }

  /** フォルダを作れるか(16 段まで)。 */
  canAddFolder(parentId: string): boolean {
    const d = this.doc();
    return d !== null && tree.depthOf(d, parentId) > 0 && tree.depthOf(d, parentId) < 16;
  }

  createProject(input: string): string | null {
    return this.#create(null, input);
  }

  createFolder(parentId: string, input: string): string | null {
    return this.#create(parentId, input);
  }

  #create(parentId: string | null, input: string): string | null {
    const d = this.doc();
    const name = normalizeProjectName(input);
    if (d === null || name === null) return null;
    const node = this.#node(parentId, name);
    const r = tree.addNode(d, node);
    if (!r.ok) return null;
    this.#apply(r.value);
    return node.id;
  }

  rename(id: string, input: string): void {
    const d = this.doc();
    if (d === null) return;
    this.#apply(d.nodes.some((n) => n.id === id) ? tree.renameNode(d, id, input) : tree.renameItem(d, id, input));
  }

  removeNode(id: string): void {
    const d = this.doc();
    if (d !== null) this.#apply(tree.removeNode(d, id));
  }

  removeItem(id: string): void {
    const d = this.doc();
    if (d !== null) this.#apply(tree.removeItem(d, id));
  }

  canMove(id: string, dir: -1 | 1): boolean {
    const d = this.doc();
    return d !== null && tree.canMoveSibling(d, id, dir);
  }

  move(id: string, dir: -1 | 1): void {
    const d = this.doc();
    if (d !== null) this.#apply(tree.moveSibling(d, id, dir));
  }

  setIntake(id: string | null): void {
    const d = this.doc();
    if (d !== null) this.#apply(tree.setIntake(d, id));
  }

  selectProject(id: string): void {
    const d = this.doc();
    if (d !== null) this.#apply(tree.selectProject(d, id));
  }

  toggle(id: string): void {
    const d = this.doc();
    if (d !== null) this.#apply(tree.toggleExpanded(d, id));
  }

  select(rowId: string | null): void {
    this.selectedRow.set(rowId);
  }

  /** ノードの道筋の文字(プロジェクト / フォルダ / …)。 */
  pathOf(nodeId: string): string {
    const d = this.doc();
    return d === null ? '' : tree.nodePath(d, nodeId).join(' / ');
  }

  /** その鍵が入っているノードの道筋(入っていなければ null)。 */
  placeOf(key: string): string | null {
    const d = this.doc();
    const item = d === null ? undefined : tree.findItemByKey(d, key);
    return item === undefined ? null : this.pathOf(item.nodeId);
  }

  #items(nodeId: string, items: readonly ProjectItem[]): AddOutcome {
    const d = this.doc();
    if (d === null) return { added: 0, already: null };
    const r = tree.addItems(d, nodeId, items);
    this.#apply(r.added.length === 0 ? r.doc : tree.expandTo(r.doc, nodeId));
    const first = r.skipped.find((s) => s.existing !== null);
    const already = first === undefined ? null : { name: first.item.name, path: this.pathOf(first.existing!.nodeId) };
    this.already.set(already);
    return { added: r.added.length, already };
  }

  /** 実体の ID で指すアイテムを足す(アイテムを足すダイアログ・画面から拾う)。 */
  addRefs(nodeId: string, kind: RefItemKind, refs: readonly Candidate[]): AddOutcome {
    const now = this.#deps.now();
    return this.#items(nodeId, refs.map((c) => ({ id: this.#deps.newId(), nodeId, kind, ref: c.ref, name: this.#name(c.name, kind), createdAt: now })));
  }

  /** 今の視点を「視点 N」で足す(視点が無ければ何もしない)。 */
  addViewpoint(nodeId: string): boolean {
    const d = this.doc();
    const view = this.#deps.actions.currentView();
    if (d === null || view === null) return false;
    const name = tree.defaultName(this.#deps.t('project.defaultView'), d.items.filter((i) => i.kind === 'viewpoint').length);
    return this.#items(nodeId, [{ id: this.#deps.newId(), nodeId, kind: 'viewpoint', name, view, createdAt: this.#deps.now() }]).added > 0;
  }

  addRelated(nodeId: string, link: RelatedLink, name: string): AddOutcome {
    return this.#items(nodeId, [{ id: this.#deps.newId(), nodeId, kind: 'related', link, name: this.#name(name, 'related'), createdAt: this.#deps.now() }]);
  }

  /** 空の名前の代わり(種類の名前)。100 字で切る。 */
  #name(input: string, kind: string): string {
    return normalizeProjectName(Array.from(input.trim()).slice(0, 100).join('')) ?? this.#deps.t(`project.kind.${kind}`);
  }

  // ---- 自動の取り込み(機能設計 §63.5) ----

  /** 作った実体を取り込み先へ入れる(取り込み先が無い・どこかに入っていれば何もしない)。 */
  notifyCreated(kind: RefItemKind, ref: string, name: string): void {
    const d = this.doc();
    if (d === null || d.intakeId === null || tree.findItemByKey(d, tree.refKey(kind, ref)) !== undefined) return;
    const item: ProjectItem = { id: this.#deps.newId(), nodeId: d.intakeId, kind, ref, name: this.#name(name, kind), createdAt: this.#deps.now() };
    const r = tree.addItems(d, d.intakeId, [item]);
    if (r.added.length === 0) return;
    this.#apply(tree.expandTo(r.doc, d.intakeId));
    this.lastIntake.set({ itemId: item.id, name: item.name });
  }

  /** POI の一覧の写し: 世代の最初は基準にするだけ、後は増えた ID を取り込む。 */
  poisChanged(pois: readonly { readonly id: number; readonly title: string }[] | null): void {
    if (pois === null || this.#handle === null) return;
    const base = this.#poiBase;
    this.#poiBase = new Set(pois.map((p) => p.id));
    if (base === null || this.doc() === null) return;
    for (const p of pois) if (!base.has(p.id)) this.notifyCreated('poi', String(p.id), p.title);
  }

  undoIntake(): void {
    const last = this.lastIntake();
    this.lastIntake.set(null);
    if (last !== null) this.removeItem(last.itemId);
  }

  // ---- 表示 ----

  displayName(item: ProjectItem): string {
    if (item.kind === 'viewpoint' || item.kind === 'related') return item.name;
    return this.#deps.sources.nameOf(item.kind, item.ref) ?? item.name;
  }

  isBroken(item: ProjectItem): boolean {
    if (item.kind === 'viewpoint' || item.kind === 'related') return false;
    const known = this.#deps.sources.known(item.kind);
    return known !== null && !known.has(item.ref);
  }

  // ---- 開く(機能設計 §63.4) ----

  async open(itemId: string): Promise<void> {
    const item = this.doc()?.items.find((i) => i.id === itemId);
    if (item === undefined) return;
    this.selectedRow.set(itemId);
    switch (item.kind) {
      case 'viewpoint':
        await this.#deps.actions.goToView(item.view);
        return;
      case 'related':
        await this.#openRelated(item.link);
        return;
      case 'hideVolume':
        this.#deps.notices.report(NOTICE_PROJECT_OPEN, 'projectHideVolumeUnsupported');
        return;
      default:
        await this.#deps.actions.open(item.kind, item.ref);
    }
  }

  async #openRelated(link: RelatedLink): Promise<void> {
    if (link.instanceId === this.#deps.actions.instanceId() && link.siteId === this.#siteId) {
      this.#selectRelated(link);
      return;
    }
    this.#pending = link;
    if (!(await this.#deps.actions.openSite(link))) {
      this.#pending = null;
      this.#deps.notices.report(NOTICE_PROJECT_OPEN, 'projectSiteUnavailable');
    }
  }

  /** 関連プロジェクトの候補(他のサイトのプロジェクト。機能設計 §63.7)。 */
  async peek(siteId: number): Promise<readonly { readonly id: string; readonly name: string }[]> {
    const r = await this.#deps.bridge.projectPeek(siteId);
    return r.ok ? r.value : [];
  }

  /** アイテムを足すダイアログの候補(機能設計 §63.6)。 */
  candidates(kind: CandidateKind, shownOnly: boolean): readonly Candidate[] {
    return this.#deps.sources.candidates(kind, shownOnly);
  }

  /** 選択中のインスタンス ID(関連プロジェクトのリンクに使う)。 */
  instanceId(): string | null {
    return this.#deps.actions.instanceId();
  }

  /** 開いているサイトの ID。 */
  get siteId(): number | null {
    return this.#siteId;
  }
}
