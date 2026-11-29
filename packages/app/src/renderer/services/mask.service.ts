// マスクの一覧と編集(詳細設計 §73.4、統合の手順 4 の設計 §5.3)。プロジェクトのファイル(core の MaskProjectData)の区画の列を持ち、
// 区画の編集はスペースクリアの編集のセッションを客として借りる(§62.28)。保存はプロジェクトの全体の volumes を mask:save で書く。
// 触っていない区画は読んだ物をそのまま持ち続け、保存した区画も、形・名前・処理のうちセッションで変えた項目だけを置き換える(§73.4.4)。
// 機能の口(capabilities.mask)が偽のサイトでは IPC を 1 つも出さない(§73.4.2)。
import { computed, signal, type Signal, type Type, type WritableSignal } from '@angular/core';
import { defaultStrengthDeg, resolveVolumePanorama, resolveVolumePointCloud, type CloudProcess, type Volume, type VolumePanorama, type VolumePanoramaMethod, type VolumePointCloud, newVolumeProcesses } from '../../shared/be-core.ts';
import type { SiteVantageBridge } from '../../shared/bridge-api.ts';
import type { MaskProjectView } from '../../shared/mask-api.ts';
import { applyMaskShape, maskEditTarget, maskShapeOf, newMaskVolume, sameMaskShape, type MaskShape } from '../../shared/mask-volume.ts';
import type { RightSectionId } from '../../shared/right-sections.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { nextHideName } from '../view/hide-volume.ts';
import { startCreateSession, startEditSession, type HideSession } from '../view/hide-volume-session.ts';
import type { HideGuest, HideGuestText, HideVolumeService } from './hide-volume.service.ts';

export type MaskStatus = 'off' | 'loading' | 'none' | 'ready' | 'mismatch' | 'invalid' | 'error';

/** 一覧の行(§73.4.3)。shape が null は読めない形(一覧に出し、編集は押せない)。 */
export interface MaskRow {
  readonly id: string;
  readonly name: string;
  readonly shape: MaskShape | null;
  readonly panorama: VolumePanoramaMethod;
  readonly pointCloud: CloudProcess;
}

export type MaskNotice = { readonly kind: 'migrated' } | { readonly kind: 'saveFailed'; readonly reason: 'denied' | 'other' } | { readonly kind: 'unreadable'; readonly count: number };

/** 編集中の区画の処理の欄。 */
export interface MaskDraft {
  readonly panorama: VolumePanorama;
  readonly pointCloud: VolumePointCloud;
}

export interface MaskServiceDeps {
  readonly bridge: Pick<SiteVantageBridge, 'maskLoad' | 'maskSave' | 'maskReset'>;
  readonly hide: Pick<HideVolumeService, 'canStart' | 'startGuest' | 'guest' | 'session' | 'viewShape'>;
  /** 既定の名前(N → 名前)。 */
  nameFor(n: number): string;
  /** まとめての削除の確認(count 件。確定で真)。 */
  confirmRemoveMany(count: number): Promise<boolean>;
  /** 「新しく始める」(空のプロジェクトで置き換える)の確認。 */
  confirmReset(): Promise<boolean>;
  newId?(): string;
  /** 属性編集のモードに足す部品(客の attributes。§62.28.1)。無ければ null。 */
  readonly attributes?: Type<unknown> | null;
}

/** 客の文言の鍵(§73.4.5)。5 つとも mask.editor.*。 */
export const MASK_TEXT_KEYS: Readonly<Record<HideGuestText, string>> = {
  titleCreate: 'mask.editor.titleCreate',
  titleEdit: 'mask.editor.titleEdit',
  guideBeforePlace: 'mask.editor.guide.beforePlace',
  pointsInsideOnly: 'mask.editor.pointDisplay.insideOnly',
  pointsHighlight: 'mask.editor.pointDisplay.highlight',
};

/** 操作パネルを埋め込む右の区画(詳細設計 §73.5.1)。 */
const MASK_SECTION: RightSectionId = 'mask';

/** 開いているサイト(follow の引数)。 */
interface MaskSite {
  readonly handle: number;
  readonly mask: boolean;
}

/** 客のセッションで直している区画(追加は id が null)。name・shape・draft は始めたときの値(保存で「触っていない」を見分ける)。 */
interface MaskEdit {
  readonly id: string | null;
  /** セッションを始めたときの名前(前後の空白を除く前の値)。 */
  readonly name: string;
  readonly shape: MaskShape | null;
  readonly draft: MaskDraft;
}

/**
 * パノラマの処理の欄を替えた値(bundle-editor の patchPanorama と同じ規則。§73.4.4)。色は小文字にそろえる。
 * 方式を変えたとき、強さが前の方式の既定のままで、同じ patch で強さを渡していなければ、新しい方式の既定に替える。
 */
export function patchMaskPanorama(current: VolumePanorama, patch: Partial<VolumePanorama>): VolumePanorama {
  const next: { -readonly [K in keyof VolumePanorama]: VolumePanorama[K] } = { ...current, ...patch };
  if (patch.method !== undefined && patch.method !== current.method && patch.strengthDeg === undefined) {
    const strength = current.strengthDeg ?? defaultStrengthDeg(current.method);
    if (strength === defaultStrengthDeg(current.method)) next.strengthDeg = defaultStrengthDeg(patch.method);
  }
  if (patch.fillColor !== undefined) next.fillColor = patch.fillColor.toLowerCase();
  return next;
}

/** 点群の処理の欄を替えた値(bundle-editor の patchPointCloud と同じ規則。色は小文字にそろえる。§73.4.4)。 */
export function patchMaskPointCloud(current: VolumePointCloud, patch: Partial<VolumePointCloud>): VolumePointCloud {
  return patch.fillColor === undefined ? { ...current, ...patch } : { ...current, ...patch, fillColor: patch.fillColor.toLowerCase() };
}

/** start から now で変わった項目だけを orig に当てる(変わらなければ orig のまま)。 */
function patchChanged<T extends object>(orig: T, start: object, now: object): T {
  const before = start as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(now)) if (v !== before[k]) patch[k] = v;
  return Object.keys(patch).length === 0 ? orig : { ...orig, ...patch };
}

/** 処理の欄の値(core の既定・解決の値を、区画の処理の形の写しにする)。 */
function draftOf(p: Pick<VolumePanorama, 'method' | 'strengthDeg' | 'fillColor'>, c: Pick<VolumePointCloud, 'method' | 'strengthCm' | 'fillColor'>): MaskDraft {
  const panorama = resolveVolumePanorama(p);
  const pointCloud = resolveVolumePointCloud(c);
  return {
    panorama: { method: panorama.method, strengthDeg: panorama.strengthDeg, fillColor: panorama.fillColor },
    pointCloud: { method: pointCloud.method, strengthCm: pointCloud.strengthCm, fillColor: pointCloud.fillColor },
  };
}

/** 保存の失敗の理由(読み取りプロセスの denied は main で forbidden になる。§73.2.4)。 */
const saveFailed = (kind: string): MaskNotice => ({ kind: 'saveFailed', reason: kind === 'forbidden' ? 'denied' : 'other' });

export class MaskService {
  readonly #deps: MaskServiceDeps;
  readonly #guest: HideGuest;
  #site: MaskSite | null = null;
  /** 読み直しの世代(follow と reset で進める。古い応えを捨てる)。 */
  #generation = 0;
  #edit: MaskEdit | null = null;
  /** 書き込みの列(mask:save・mask:reset を 1 つずつ順に流す。§73.4.4)。 */
  #queue: Promise<unknown> = Promise.resolve();

  readonly #status = signal<MaskStatus>('off');
  readonly status: Signal<MaskStatus> = this.#status.asReadonly();
  readonly #path = signal<string | null>(null);
  /** 表示のためのプロジェクトのファイルのパス。 */
  readonly path: Signal<string | null> = this.#path.asReadonly();
  readonly #volumes = signal<readonly Volume[]>([]);
  /** プロジェクトの区画(読んだ物をそのまま持つ)。 */
  readonly volumes: Signal<readonly Volume[]> = this.#volumes.asReadonly();
  readonly rows: Signal<readonly MaskRow[]> = computed(() => this.#volumes().map((v) => ({ id: v.id, name: v.name, shape: maskShapeOf(v), panorama: v.panorama.method, pointCloud: v.pointCloud.method })));
  readonly #masks2dCount = signal(0);
  /** 2D のマスクの件数(4a では編集しない)。 */
  readonly masks2dCount: Signal<number> = this.#masks2dCount.asReadonly();
  readonly #mismatch = signal<readonly string[]>([]);
  /** 合わなかった項目(status が mismatch のとき)。 */
  readonly mismatch: Signal<readonly string[]> = this.#mismatch.asReadonly();
  readonly #invalidCode = signal<string | null>(null);
  readonly invalidCode: Signal<string | null> = this.#invalidCode.asReadonly();
  readonly #notice = signal<MaskNotice | null>(null);
  readonly notice: Signal<MaskNotice | null> = this.#notice.asReadonly();
  readonly #outlined = signal<ReadonlySet<string>>(new Set());
  /** 輪郭を出す区画の ID(保存しない)。 */
  readonly outlined: Signal<ReadonlySet<string>> = this.#outlined.asReadonly();
  readonly #hoverId = signal<string | null>(null);
  readonly hoverId: Signal<string | null> = this.#hoverId.asReadonly();
  readonly #draft = signal<MaskDraft | null>(null);
  /** 編集中の区画の処理の欄(客のセッションの間だけ)。 */
  readonly draft: Signal<MaskDraft | null> = this.#draft.asReadonly();
  /** 編集中か(客が自分)。 */
  readonly editing: Signal<boolean>;
  /** 書き出しの間の錠(タスク 6 が使う)。 */
  readonly locked: WritableSignal<boolean> = signal(false);
  /** 追加・編集・削除を始められるか(status が none か ready、hide.canStart() が真、locked が偽)。 */
  readonly canEdit: Signal<boolean>;

  constructor(deps: MaskServiceDeps) {
    this.#deps = deps;
    this.#guest = {
      key: 'mask',
      section: MASK_SECTION,
      textKeys: MASK_TEXT_KEYS,
      attributes: deps.attributes ?? null,
      save: (session) => this.#save(session),
      ended: () => this.#ended(),
    };
    this.editing = computed(() => deps.hide.guest() === this.#guest);
    this.canEdit = computed(() => {
      const s = this.#status();
      return (s === 'none' || s === 'ready') && deps.hide.canStart() && !this.locked();
    });
  }

  /** 開いているサイトが変わった(§73.4.2)。mask が偽か null なら off にして IPC を出さない。同じ handle・mask なら何もしない。 */
  follow(site: MaskSite | null): void {
    const cur = this.#site;
    if (cur === site || (cur !== null && site !== null && cur.handle === site.handle && cur.mask === site.mask)) return;
    this.#site = site;
    this.#outlined.set(new Set());
    this.#hoverId.set(null);
    this.#reload();
  }

  /** 読み直す(世代を進め、前の値を消す)。mask が偽のサイト・閉じている間は off。 */
  #reload(): Promise<void> {
    const generation = ++this.#generation;
    this.#volumes.set([]);
    this.#path.set(null);
    this.#masks2dCount.set(0);
    this.#mismatch.set([]);
    this.#invalidCode.set(null);
    this.#notice.set(null);
    const site = this.#site;
    if (site === null || !site.mask) {
      this.#status.set('off');
      return Promise.resolve();
    }
    this.#status.set('loading');
    // 応えが Result の失敗でも、約束そのものの失敗(bridge の reject)でも error にする(loading のまま残さない)。
    return this.#deps.bridge.maskLoad(site.handle).then(
      (r) => {
        if (generation !== this.#generation) return;
        if (!r.ok) this.#status.set('error');
        else this.#apply(r.value);
      },
      () => {
        if (generation === this.#generation) this.#status.set('error');
      },
    );
  }

  /** 「読み直す」(区画の error の行。§73.5.3)。mask が真のサイトを開いていて、編集中・書き出しの間でなければ、follow と同じく読み直す。 */
  reload(): void {
    const site = this.#site;
    if (site === null || !site.mask || this.editing() || this.locked()) return;
    this.#outlined.set(new Set());
    this.#hoverId.set(null);
    void this.#reload();
  }

  #apply(view: MaskProjectView): void {
    this.#path.set(view.path);
    switch (view.kind) {
      case 'none':
        break;
      case 'ready': {
        this.#volumes.set(view.volumes);
        this.#masks2dCount.set(view.masks2dCount);
        // 読めない形の件数を先に知らせる(編集を押せない行があるため)。無ければ読み替えたこと。
        const unreadable = this.rows().filter((r) => r.shape === null).length;
        this.#notice.set(unreadable > 0 ? { kind: 'unreadable', count: unreadable } : view.migrated ? { kind: 'migrated' } : null);
        break;
      }
      case 'mismatch':
        this.#mismatch.set(view.fields);
        break;
      case 'invalid':
        this.#invalidCode.set(view.code);
        break;
    }
    this.#status.set(view.kind);
  }

  // ---- セッション ----

  /** 追加のセッションを始める(at が null なら置く前。§73.4.4)。名前は今の名前に無い最小の N、処理は core の既定。 */
  startCreate(at: Vec3 | null, normal: Vec3 | null = null): void {
    if (!this.canEdit()) return;
    const name = nextHideName(this.#volumes().map((v) => v.name), this.#deps.nameFor);
    const processes = newVolumeProcesses();
    this.#begin({ id: null, name, shape: null, draft: draftOf(processes.panorama, processes.pointCloud) }, startCreateSession(name, at, normal));
  }

  /** 編集のセッションを始める(読めない形の区画は何もしない)。処理の欄は省いた強さと色を core の既定で埋めた値。 */
  startEdit(id: string): void {
    const v = this.#volumes().find((x) => x.id === id);
    const shape = v === undefined ? null : maskShapeOf(v);
    if (v === undefined || shape === null || !this.canEdit()) return;
    this.#begin({ id, name: v.name, shape, draft: draftOf(v.panorama, v.pointCloud) }, startEditSession(maskEditTarget(id, v.name, shape)));
  }

  #begin(edit: MaskEdit, session: HideSession): void {
    if (!this.#deps.hide.startGuest(this.#guest, session)) return;
    this.#edit = edit;
    this.#draft.set(edit.draft);
  }

  /** パノラマの処理の欄を替える(patchMaskPanorama の規則)。 */
  setPanorama(patch: Partial<VolumePanorama>): void {
    const d = this.#draft();
    if (d !== null) this.#draft.set({ ...d, panorama: patchMaskPanorama(d.panorama, patch) });
  }

  /** 点群の処理の欄を替える(patchMaskPointCloud の規則)。 */
  setPointCloud(patch: Partial<VolumePointCloud>): void {
    const d = this.#draft();
    if (d !== null) this.#draft.set({ ...d, pointCloud: patchMaskPointCloud(d.pointCloud, patch) });
  }

  /** 客の save(§73.4.4)。成功したら volumes を替えて真。失敗は notice に saveFailed を入れて偽(volumes は変えない)。 */
  async #save(session: HideSession): Promise<boolean> {
    const site = this.#site;
    const edit = this.#edit;
    const draft = this.#draft();
    const shape = session.shape;
    const status = this.#status();
    /* v8 ignore next -- 客のセッションは saveBlock が null のときだけ保存へ来る(形がある)。edit と draft は始めたときに入れる */
    if (shape === null || edit === null || draft === null) return false;
    if (site === null || !site.mask || (status !== 'none' && status !== 'ready')) {
      this.#notice.set(saveFailed('other'));
      return false;
    }
    // 名前に触っていなければ(始めたときの名前のまま)、元の名前を残す(前後の空白を持つ名前を書き換えない)。
    const name = session.name === edit.name ? null : session.name.trim();
    const id = edit.id === null ? (this.#deps.newId?.() ?? crypto.randomUUID()) : null;
    // 列は書き始めるときの volumes から作る(前の書き込みの結果に重ねる。§73.4.4)。
    return this.#write(site, (list) => {
      if (id !== null) return [...list, newMaskVolume(id, name ?? edit.name.trim(), shape, draft)];
      const target = list.find((v) => v.id === edit.id);
      if (target === undefined) {
        this.#notice.set(saveFailed('other'));
        return null;
      }
      const updated = this.#updated(target, edit, name, shape, draft);
      return list.map((v) => (v.id === edit.id ? updated : v));
    });
  }

  /** 直した区画: 名前は直したときだけ(name が null は触っていない)、形は始めたときと違うときだけ、処理は変わった項目だけを当てる(§73.4.4)。 */
  #updated(target: Volume, edit: MaskEdit, name: string | null, shape: MaskShape, draft: MaskDraft): Volume {
    let v = name === null || name === target.name ? target : { ...target, name };
    if (edit.shape === null || !sameMaskShape(edit.shape, shape)) v = applyMaskShape(v, shape);
    const panorama = patchChanged(target.panorama, edit.draft.panorama, draft.panorama);
    const pointCloud = patchChanged(target.pointCloud, edit.draft.pointCloud, draft.pointCloud);
    if (panorama !== target.panorama || pointCloud !== target.pointCloud) v = { ...v, panorama, pointCloud };
    return v;
  }

  /**
   * 書き込みを 1 つずつ順に流す(§73.4.4)。前の書き込みの応えを待ってから run を始める。前の失敗は次を止めない。
   * 書き込みが重なったとき、古い写しから作った列で前の書き込みを上書きしないため。
   */
  #enqueue<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(run);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  /**
   * 列を書く(順に流す)。build は書き始めるときの volumes から列を作る(null なら書かずに偽)。
   * 待つ間・書き始める前に読み直し(サイトの切り替え・reset)が走ったら捨てて偽。成功したら volumes を替え(none なら ready にする)、輪郭を残る区画に絞る。
   */
  #write(site: MaskSite, build: (list: readonly Volume[]) => readonly Volume[] | null): Promise<boolean> {
    const generation = this.#generation;
    return this.#enqueue(async () => {
      if (generation !== this.#generation) return false;
      const status = this.#status();
      if (status !== 'none' && status !== 'ready') return false;
      const next = build(this.#volumes());
      if (next === null) return false;
      const r = await this.#deps.bridge.maskSave(site.handle, next);
      if (generation !== this.#generation) return false;
      if (!r.ok) {
        this.#notice.set(saveFailed(r.error.kind));
        return false;
      }
      if (status === 'none') this.#status.set('ready');
      this.#applySaved(next);
      return true;
    });
  }

  /** 書けた列を当てる。 */
  #applySaved(next: readonly Volume[]): void {
    // 保存の失敗の知らせだけを消す(読み替え・読めない形の知らせは残す)。
    if (this.#notice()?.kind === 'saveFailed') this.#notice.set(null);
    this.#volumes.set(next);
    const ids = new Set(next.map((v) => v.id));
    const cur = this.#outlined();
    if ([...cur].some((id) => !ids.has(id))) this.#outlined.set(new Set([...cur].filter((id) => ids.has(id))));
    if (this.#hoverId() !== null && !ids.has(this.#hoverId()!)) this.#hoverId.set(null);
  }

  /** 客の ended: 処理の欄を消す。 */
  #ended(): void {
    this.#edit = null;
    this.#draft.set(null);
  }

  /** 客のセッションで直している区画の ID(追加・セッション無しは null)。 */
  #editingId(): string | null {
    return this.editing() ? (this.#edit?.id ?? null) : null;
  }

  // ---- 一覧 ----

  /** まとめての削除(§73.4.3)。編集中の区画は外す。確認が真なら残りを保存して真。 */
  async removeMany(ids: readonly string[]): Promise<boolean> {
    const site = this.#site;
    const status = this.#status();
    if (site === null || !site.mask || (status !== 'none' && status !== 'ready') || this.locked()) return false;
    const set = new Set(ids);
    const editingId = this.#editingId();
    const targets = this.#volumes().filter((v) => set.has(v.id) && v.id !== editingId);
    if (targets.length === 0) return false;
    const generation = this.#generation;
    if (!(await this.#deps.confirmRemoveMany(targets.length))) return false;
    // 確認を待つ間に読み直した・編集を始めた区画は消さない。
    if (generation !== this.#generation) return false;
    const now = this.#editingId();
    const drop = new Set(targets.map((v) => v.id).filter((id) => id !== now));
    if (drop.size === 0) return false;
    return this.#write(site, (list) => list.filter((v) => !drop.has(v.id)));
  }

  /** 「新しく始める」(§73.4.3): 確認が真なら空のプロジェクトで置き換え、follow と同じく読み直す。編集中・書き出しの間はしない。 */
  async reset(): Promise<void> {
    const site = this.#site;
    if (site === null || !site.mask || this.editing() || this.locked()) return;
    const generation = this.#generation;
    if (!(await this.#deps.confirmReset())) return;
    if (generation !== this.#generation) return;
    const r = await this.#enqueue(() => this.#deps.bridge.maskReset(site.handle));
    if (generation !== this.#generation) return;
    if (!r.ok) {
      this.#notice.set(saveFailed(r.error.kind));
      return;
    }
    await this.#reload();
  }

  /** 輪郭の入切(一覧に無い ID は受けない)。 */
  setOutlined(id: string, on: boolean): void {
    if (this.#volumes().some((v) => v.id === id)) this.#setOutlinedIds([id], on);
  }

  /** まとめての輪郭の入切。 */
  setOutlinedMany(ids: readonly string[], on: boolean): void {
    const known = new Set(this.#volumes().map((v) => v.id));
    const targets = ids.filter((id) => known.has(id));
    if (targets.length > 0) this.#setOutlinedIds(targets, on);
  }

  #setOutlinedIds(ids: readonly string[], on: boolean): void {
    const cur = this.#outlined();
    if (ids.every((id) => cur.has(id) === on)) return;
    const next = new Set(cur);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    this.#outlined.set(next);
  }

  /** ホバーを替える(一覧に無い ID は null と同じ)。 */
  setHover(id: string | null): void {
    const next = id !== null && this.#volumes().some((v) => v.id === id) ? id : null;
    if (this.#hoverId() !== next) this.#hoverId.set(next);
  }

  /** その区画(編集中の区画ならセッションの形)を見る視点へ移す。読めない形なら何もしない(§73.4.3)。 */
  viewVolume(id: string): void {
    const session = this.#deps.hide.session();
    if (this.#editingId() === id && session?.shape != null) {
      this.#deps.hide.viewShape(session.shape);
      return;
    }
    const shape = this.rows().find((r) => r.id === id)?.shape ?? null;
    if (shape !== null) this.#deps.hide.viewShape(shape);
  }
}
