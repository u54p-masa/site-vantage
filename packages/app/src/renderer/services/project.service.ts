// プロジェクトエクスプローラーのサービス(詳細設計 §63.5、機能設計 §63)。今のサイトの文書の写し・保存の列・取り込み先・各機能からの通知・アイテムを開く。
// 判断は shared/project-tree.ts の純関数に寄せ、ここは「写しを替える → 保存する → 知らせる」だけを持つ。Angular の DI に依らない(試験で直接作る)。
import { computed, signal } from '@angular/core';
import { IVION_CAPABILITIES, type SiteCapabilities, type SiteVantageBridge } from '../../shared/bridge-api.ts';
import { type ProjectDoc, type ProjectItem, type ProjectNode, type RefItemKind, type RelatedLink, type SavedView, normalizeProjectName } from '../../shared/project-api.ts';
import * as tree from '../../shared/project-tree.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';
import { HIDE_VOLUME_LIMITS } from '../../shared/hide-volume.ts';
import { BULK_PROGRESS_KEY, type BulkDirection, type BulkNotice, bulkEndNotice, collectBulkTargets, judgeBulkItem, nextHiddenPois, pruneHiddenPois } from './project-bulk.ts';
import type { ProjectBulkPort, ProjectRowPort } from './project-ports.ts';
import { type ProjectMenuEntry, type ProjectOpId, type ProjectRowOp, type ProjectRowState, projectMenuHead, projectRowOps } from './project-row-ops.ts';

/** 上端の帯の対象。 */
export const NOTICE_PROJECT_SAVE = `${APP_TARGET_PREFIX}project-save`;
export const NOTICE_PROJECT_LOAD = `${APP_TARGET_PREFIX}project-load`;
export const NOTICE_PROJECT_OPEN = `${APP_TARGET_PREFIX}project-open`;

/** アイテムを足すダイアログの候補の種類(関連プロジェクトは別に引く)。 */
export type CandidateKind = 'poi' | 'model3d' | 'hideVolume' | 'viewPreset' | 'measure' | 'volume';
export const CANDIDATE_KINDS: readonly CandidateKind[] = ['poi', 'model3d', 'hideVolume', 'viewPreset', 'measure', 'volume'];
/** 画面から拾う種類。並びは 1 回のクリックで重なったときに採る順(機能設計 §63.6.1・詳細設計 §63.5.2)。 */
export type PickKind = 'poi' | 'measure' | 'model3d';
export const PICK_ORDER: readonly PickKind[] = ['poi', 'measure', 'model3d'];

export interface Candidate {
  readonly ref: string;
  readonly name: string;
}

/** 他の機能の一覧の口(詳細設計 §63.6)。signal を読むので computed から呼べる。 */
export interface ProjectSources {
  candidates(kind: CandidateKind): readonly Candidate[];
  /** 今の実体の名前(無い・分からなければ null)。 */
  nameOf(kind: RefItemKind, ref: string): string | null;
  /** 読み終えた一覧の ID の集合(読み終わる前・判定しない種類は null)。 */
  known(kind: RefItemKind): ReadonlySet<string> | null;
  /** 選択中の 3D モデルの ID(詳細設計 §63.5.1。正は Model3dSceneService.selectedId)。 */
  selectedModel(): string | null;
  /** 開いているサイトの機能の有無(詳細設計 §72.7.6。正は SiteService.capabilities)。無ければ IVION_CAPABILITIES。 */
  capabilities?(): SiteCapabilities;
}

/** 他の機能の操作の口(詳細設計 §63.6)。 */
export interface ProjectActions {
  open(kind: RefItemKind, ref: string): void | Promise<void>;
  /** 今のビューをビュープリセットとして保存する(「今の視点を足す」。機能設計 §63.3.2)。保存できなければ null。 */
  saveView(): Promise<{ readonly id: string; readonly name: string } | null>;
  /** 前の版の視点のアイテムを開く(機能設計 §63.4)。 */
  goToView(view: SavedView): Promise<void>;
  /** そのサイトを開き始める。開けないなら偽。 */
  openSite(link: RelatedLink): Promise<boolean>;
  /** 選択中のインスタンス ID。 */
  instanceId(): string | null;
  /** 3D モデルを選ぶ(null で外す)。一覧の pick と同じ口で、右パネルは出さない(詳細設計 §63.6)。 */
  selectModel(id: string | null): void;
}

export interface ProjectServiceDeps {
  readonly bridge: Pick<SiteVantageBridge, 'projectGet' | 'projectPut' | 'projectPeek'>;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
  readonly sources: ProjectSources;
  readonly actions: ProjectActions;
  /** 行の操作の口(詳細設計 §63.5.3)。無ければどの行も種類ごとの操作を持たない。 */
  readonly rows?: ProjectRowPort;
  /** まとめての表示の切り替えの口(詳細設計 §63.5.4)。無ければ切り替えない。 */
  readonly bulk?: ProjectBulkPort;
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
  /** 直前に見た 3D モデルの選択(選択が外れたときに「外れる前のモデル」を知るため。詳細設計 §63.5.1)。 */
  #model: string | null = null;
  /** 同じクリックで来た拾い(まだ決めていない。詳細設計 §63.5.2)。 */
  #pickBatch: { readonly kind: PickKind; readonly ref: string }[] | null = null;

  readonly doc = signal<ProjectDoc | null>(null);
  readonly state = signal<ProjectState>('closed');
  readonly selectedRow = signal<string | null>(null);
  /** 選んだ行を見える位置へ入れる要求の通し番号(詳細設計 §63.5.1)。選んだ行が同じでも、連動で選ばれるたびに進む。 */
  readonly revealSerial = signal(0);
  /** 直前に自動で入れたアイテム(機能設計 §63.3)。 */
  readonly lastIntake = signal<{ readonly itemId: string; readonly name: string } | null>(null);
  /** 「すでに入っています」の知らせ(区画に出す)。 */
  readonly already = signal<{ readonly name: string; readonly path: string } | null>(null);
  /** 画面から拾うモード(機能設計 §63.6.1)。取り込み先があるあいだだけ真になる。 */
  readonly picking = signal(false);
  /** まとめての表示の切り替えの実行中(入口を押せない。機能設計 §63.3.5)。 */
  readonly bulkRunning = signal(false);
  /** まとめての表示の切り替えの知らせ(処理中・失敗・上限)。 */
  readonly bulkNotice = signal<BulkNotice | null>(null);

  readonly projects = computed(() => {
    const d = this.doc();
    return d === null ? [] : tree.projectsOf(d);
  });
  readonly selectedProject = computed(() => {
    const d = this.doc();
    return d === null || d.selectedProjectId === null ? null : (d.nodes.find((n) => n.id === d.selectedProjectId) ?? null);
  });
  /** 開いているサイトの機能の有無(詳細設計 §72.7.6)。 */
  readonly #capabilities = computed(() => this.#deps.sources.capabilities?.() ?? IVION_CAPABILITIES);
  /** アイテムを足すダイアログの種類のタブ(関連プロジェクトを除く)。開いているサイトが持たない機能の種類は出さない(詳細設計 §72.7.6)。 */
  readonly candidateKinds = computed<readonly CandidateKind[]>(() => {
    const kinds = new Set<string>(tree.refKindsFor(this.#capabilities()));
    return CANDIDATE_KINDS.filter((k) => kinds.has(k));
  });
  readonly rows = computed(() => {
    const d = this.doc();
    return d === null ? [] : tree.treeRows(d, d.selectedProjectId, this.#capabilities());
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
    this.bulkNotice.set(null);
    this.setPicking(false);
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

  /**
   * 写しを替えて保存する(同じ文書なら何もしない)。選んだプロジェクトが変わったら選択中のモデルの行を選び直し、
   * 選んだ行が消えたら表示中の選択中のモデルの行へ移す(詳細設計 §63.5.1)。
   */
  #apply(input: ProjectDoc): void {
    const prev = this.doc();
    if (input === prev) return;
    let next = input;
    let reveal: string | null = null;
    if (prev?.selectedProjectId !== next.selectedProjectId) {
      // 選んだプロジェクトが変わった: 選択中のモデルの行が新しいプロジェクトにあれば、祖先を開いた文書を 1 回で保存してその行を選ぶ。
      this.selectedRow.set(null);
      const model = this.#deps.sources.selectedModel();
      const item = model === null ? undefined : tree.modelItemIn(next, next.selectedProjectId, model);
      if (item !== undefined) {
        next = tree.expandTo(next, item.nodeId);
        reveal = item.id;
      }
    }
    this.doc.set(next);
    if (next.intakeId === null) this.setPicking(false);
    // 隠した POI のうち、どのノードにも入っていないものは外す(隠したまま行が無くなって戻せなくなるのを避ける。詳細設計 §63.5.4)。
    const bulk = this.#deps.bulk;
    if (bulk !== undefined) {
      const hidden = bulk.hiddenPois();
      const pruned = pruneHiddenPois(hidden, next);
      if (pruned !== hidden) bulk.setHiddenPois(pruned);
    }
    const sel = this.selectedRow();
    if (sel !== null && !next.nodes.some((n) => n.id === sel) && !next.items.some((i) => i.id === sel)) {
      // 選んだ行が消えた: 展開を変えず、表示中の選択中のモデルの行があればそれを選ぶ(見せる要求は出さない)。
      const model = this.#deps.sources.selectedModel();
      const row = model === null ? undefined : tree.treeRows(next, next.selectedProjectId).find((r) => r.type === 'item' && r.item.kind === 'model3d' && r.item.ref === model);
      this.selectedRow.set(row?.id ?? null);
    }
    const last = this.lastIntake();
    if (last !== null && !next.items.some((i) => i.id === last.itemId)) this.lastIntake.set(null);
    this.#save(next);
    if (reveal !== null) {
      this.selectedRow.set(reveal);
      this.revealSerial.update((n) => n + 1);
    }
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

  /**
   * 行のクリック(詳細設計 §63.5.1)。参照切れでない 3D モデルの行は選んだ行を先に置いてからそのモデルを選び、
   * それ以外の行はモデルを選んでいれば外してから選んだ行を置く。文書に無い ID は無視する。どちらも見せる要求は出さない。
   */
  select(rowId: string): void {
    const d = this.doc();
    if (d === null) return;
    const item = d.items.find((i) => i.id === rowId);
    if (item === undefined && !d.nodes.some((n) => n.id === rowId)) return;
    if (item !== undefined && item.kind === 'model3d' && !this.isBroken(item)) {
      // 先に置くので、続いて来る modelSelectionChanged が見つける行は今の選んだ行と同じになり、往復が止まる。
      this.selectedRow.set(rowId);
      this.#deps.actions.selectModel(item.ref);
      return;
    }
    if (this.#deps.sources.selectedModel() !== null) this.#deps.actions.selectModel(null);
    this.selectedRow.set(rowId);
  }

  /**
   * 3D モデルの選択が変わった(app.config の effect が Model3dSceneService.selectedId を渡す。詳細設計 §63.5.1)。
   * 選ばれたモデルの行が選んだプロジェクトにあれば祖先を開いてその行を選び、見せる要求を出す。外れたら、選んだ行がそのモデルの行なら外す。
   */
  modelSelectionChanged(id: string | null): void {
    if (id === this.#model) return;
    const before = this.#model;
    // 文書が無い(閉じている・読み込み中)間も直前の値は追う(読み終えた後の「外れた」を正しく判断するため)。
    this.#model = id;
    const d = this.doc();
    if (d === null) return;
    if (id === null) {
      const sel = this.selectedRow();
      const item = sel === null ? undefined : d.items.find((i) => i.id === sel);
      if (item !== undefined && item.kind === 'model3d' && item.ref === before) this.selectedRow.set(null);
      return;
    }
    const item = tree.modelItemIn(d, d.selectedProjectId, id);
    if (item === undefined) return;
    this.#apply(tree.expandTo(d, item.nodeId));
    this.selectedRow.set(item.id);
    this.revealSerial.update((n) => n + 1);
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

  /** 実体の ID で指すアイテムを足す(アイテムを足すダイアログ)。 */
  addRefs(nodeId: string, kind: RefItemKind, refs: readonly Candidate[]): AddOutcome {
    const now = this.#deps.now();
    return this.#items(nodeId, refs.map((c) => ({ id: this.#deps.newId(), nodeId, kind, ref: c.ref, name: this.#name(c.name, kind), createdAt: now })));
  }

  /** 今のビューをビュープリセットとして保存し、そのビュープリセットのアイテムを足す(機能設計 §63.3.2)。保存できない・その間にサイトが替わったら偽。 */
  async addViewpoint(nodeId: string): Promise<boolean> {
    const generation = this.#generation;
    if (this.doc() === null) return false;
    const saved = await this.#deps.actions.saveView();
    if (saved === null || generation !== this.#generation || this.doc() === null) return false;
    return this.addRefs(nodeId, 'viewPreset', [{ ref: saved.id, name: saved.name }]).added > 0;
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

  // ---- 画面から拾う(機能設計 §63.6.1・詳細設計 §63.5.2) ----

  /** 拾うモードに入る・抜ける。取り込み先が無ければ入らない。抜けるとまだ決めていない拾いを捨てる。 */
  setPicking(on: boolean): void {
    const d = this.doc();
    this.picking.set(on && d !== null && d.intakeId !== null);
    if (!this.picking()) this.#pickBatch = null;
  }

  /**
   * 画面のクリックで当たったものを拾う。拾うモードでなければ偽を返し、呼び手は今の動作を続ける。拾うモードなら真を返し(呼び手は選ばない)、
   * 同じクリックで来た拾いをマイクロタスクの後にまとめて、PICK_ORDER の先の 1 件だけを取り込み先へ入れる。
   */
  pickClick(kind: PickKind, ref: string): boolean {
    if (!this.picking()) return false;
    if (this.#pickBatch === null) {
      this.#pickBatch = [];
      queueMicrotask(() => this.#resolvePick());
    }
    this.#pickBatch.push({ kind, ref });
    return true;
  }

  #resolvePick(): void {
    const batch = this.#pickBatch;
    this.#pickBatch = null;
    const d = this.doc();
    if (batch === null || batch.length === 0 || !this.picking() || d === null || d.intakeId === null) return;
    const rank = (k: PickKind): number => PICK_ORDER.indexOf(k);
    const pick = batch.reduce((a, b) => (rank(b.kind) < rank(a.kind) ? b : a));
    const item: ProjectItem = { id: this.#deps.newId(), nodeId: d.intakeId, kind: pick.kind, ref: pick.ref, name: this.#name(this.#deps.sources.nameOf(pick.kind, pick.ref) ?? '', pick.kind), createdAt: this.#deps.now() };
    if (this.#items(d.intakeId, [item]).added > 0) this.lastIntake.set({ itemId: item.id, name: item.name });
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

  // ---- 行の操作(機能設計 §63.3.4、詳細設計 §63.5.3) ----

  /** その行の操作の状態。参照の種類でない・参照切れ・実体が一覧に無ければ null。 */
  rowState(item: ProjectItem): ProjectRowState | null {
    if (item.kind === 'viewpoint' || item.kind === 'related' || this.#deps.rows === undefined || this.isBroken(item)) return null;
    return this.#deps.rows.state(item.kind, item.ref);
  }

  /** 行のボタンの並び。 */
  rowOps(item: ProjectItem): readonly ProjectRowOp[] {
    return projectRowOps(this.rowState(item));
  }

  /** 「⋮」の先頭の項目(3D モデルの属性編集…・領域削除の編集)。 */
  menuHead(item: ProjectItem): ProjectMenuEntry | null {
    return projectMenuHead(this.rowState(item));
  }

  /** 行のボタンか「⋮」の先頭の編集の押下。今の並びに無い・押せない操作は捨てる(選んだ行は変えない)。属性編集…は部品がダイアログを開く。 */
  runOp(item: ProjectItem, op: ProjectOpId): void {
    if (item.kind === 'viewpoint' || item.kind === 'related' || this.#deps.rows === undefined) return;
    const state = this.rowState(item);
    const enabled = op === 'edit' && state?.kind === 'hideVolume' ? projectMenuHead(state)?.enabled === true : projectRowOps(state).some((o) => o.id === op && o.enabled);
    if (enabled) this.#deps.rows.run(item.kind, item.ref, op);
  }

  // ---- まとめての表示の切り替え(機能設計 §63.3.5、詳細設計 §63.5.4) ----

  /**
   * そのノードの下(深さを問わない)を、すべて表示 / すべて非表示にする。実行中・文書が無いときは何もしない。
   * POI は隠した集合を 1 回で置き換え、領域削除と計測はその場で、3D モデルは表示の順に 1 件ずつ読み込みを待って合わせる。
   * 待った後にサイトが替わっていたら残りを捨てて知らせを出さない。
   */
  async runBulk(nodeId: string, direction: BulkDirection): Promise<void> {
    const d = this.doc();
    const bulk = this.#deps.bulk;
    if (this.bulkRunning() || d === null || bulk === undefined || !d.nodes.some((n) => n.id === nodeId)) return;
    const generation = this.#generation;
    const targets = collectBulkTargets(d, nodeId, (item) => this.isBroken(item));
    bulk.setHiddenPois(nextHiddenPois(bulk.hiddenPois(), direction, targets.poiIds));
    if (targets.items.length === 0) return;
    this.bulkRunning.set(true);
    const total = targets.items.length;
    let done = 0;
    let failed = 0;
    let limited = false;
    const progress = (): void => this.bulkNotice.set({ key: BULK_PROGRESS_KEY, params: { n: done, total } });
    try {
      progress();
      // 1 巡目: 領域削除と計測をその場で合わせ、切り替える 3D モデルを控える。領域削除の上限はツリーの順で先のものから数える。
      const hides: string[] = [];
      let enabled = bulk.hideEnabledCount();
      const models: string[] = [];
      for (const item of targets.items) {
        const state = bulk.itemState(item.kind, item.ref);
        if (state === null) {
          // 一覧に無い: 3D モデルと計測は一覧を読み終える前なので失敗、領域削除は参照切れを示さない種類なので飛ばす。
          if (item.kind !== 'hideVolume') failed++;
          done++;
          continue;
        }
        const judgement = judgeBulkItem({ direction, on: state.on, blocked: state.blocked, limitReached: enabled >= HIDE_VOLUME_LIMITS.maxEnabled, kind: item.kind });
        if (judgement === 'switch' && item.kind === 'model3d') {
          models.push(item.ref);
          continue;
        }
        if (judgement === 'blocked') failed++;
        else if (judgement === 'limited') limited = true;
        else if (judgement === 'switch' && item.kind === 'hideVolume') {
          hides.push(item.ref);
          if (direction === 'show') enabled++;
        } else if (judgement === 'switch') bulk.setMeasureVisible(item.ref, direction === 'show');
        done++;
      }
      bulk.setHideEnabled(hides, direction === 'show');
      progress();
      // 2 巡目: 3D モデルを 1 件ずつ(読み込みを重ねない)。
      for (const ref of models) {
        let ok = false;
        try {
          ok = await bulk.setModelVisible(ref, direction === 'show');
        } catch {
          ok = false;
        }
        if (generation !== this.#generation) return;
        if (!ok) failed++;
        done++;
        progress();
      }
      this.bulkNotice.set(bulkEndNotice({ failed, limitReached: limited, maxEnabled: HIDE_VOLUME_LIMITS.maxEnabled }));
    } finally {
      this.bulkRunning.set(false);
    }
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
  candidates(kind: CandidateKind): readonly Candidate[] {
    return this.#deps.sources.candidates(kind);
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
