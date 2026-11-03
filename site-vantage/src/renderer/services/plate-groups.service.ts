// プレートのグループの一覧と編集(詳細設計 §16.11.3、機能設計 §15.11.6)。状態は signal。
// 編集中の写し(下書き)を持ち、欄の確かめは shared/plate-group.ts の checkGroupField を欄ごとに、保存の可否は parseGroup で決める。
// 保存していない変更があって他のグループを選ぶ・閉じるときは、捨てるかを確かめる。実行の写しに含まれるグループは読みだけにする。
// 読み込みは 2 回: 1 回目の値の duplicates ごとに置き換えるか足すかを選ばせ、答えがそろったら 2 回目を送る。答えの途中で閉じたら送らない。
import { computed, signal } from '@angular/core';
import type { GroupImportChoice, GroupsImportPreview, PlateBridge } from '../../shared/plate-api.ts';
import { GROUP_FIELDS, GROUP_ID_RE, GROUP_LIMITS, checkGroupField, parseGroup, type GroupDef, type GroupField, type GroupIssue, type PlaceRule } from '../../shared/plate-group.ts';
import type { ErrorKind, ResultError } from '../../shared/result.ts';

export type PlateGroupsBridge = Pick<PlateBridge, 'platesGroups' | 'platesGroupsSave' | 'platesGroupsDelete' | 'platesGroupsReset' | 'platesGroupsExport' | 'platesGroupsImport'>;

export interface PlateGroupsDeps {
  readonly bridge: PlateGroupsBridge;
  /** 実行に使っているグループ(PlateService.runGroups)。 */
  runGroups(): ReadonlySet<string>;
  /** 保存していない変更を捨てるか確かめる。 */
  confirmDiscard(): Promise<boolean>;
}

/** 編集中の写し(値は確かめる前のもの)。 */
export type GroupDraft = { readonly [K in GroupField]: unknown };

/** 読み込みの答えの途中(duplicates の index 番目を訊いている)。 */
export interface ImportQuestion {
  readonly preview: GroupsImportPreview;
  readonly index: number;
  readonly choices: Readonly<Record<string, GroupImportChoice>>;
}

/** 足すグループの場所の規則の既定(どこでもよい)。 */
export const DEFAULT_PLACE_RULE: PlaceRule = { facing: 'any', toleranceDeg: 30, floorHeight: null, ceilingMax: null, cylinder: 'any', radius: null, wall: 'any', size: null };

const draftOf = (g: GroupDef): GroupDraft => {
  const out: Record<string, unknown> = {};
  for (const k of GROUP_FIELDS) out[k] = structuredClone(g[k]);
  return out as GroupDraft;
};

const sameDraft = (a: GroupDraft, b: GroupDraft): boolean => GROUP_FIELDS.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

/** 足すグループの ID(group-1 から重ならない番号)。 */
export function newGroupId(existing: readonly string[]): string {
  const taken = new Set(existing);
  for (let n = 1; ; n++) {
    const id = `group-${n}`;
    if (!taken.has(id) && GROUP_ID_RE.test(id)) return id;
  }
}

export class PlateGroupsService {
  readonly #deps: PlateGroupsDeps;
  /** 選んだグループの保存した値の下書き(変更の有無を比べる)。新しいグループは null。 */
  readonly #base = signal<GroupDraft | null>(null);

  readonly groups = signal<readonly GroupDef[]>([]);
  /** 定義のファイルが壊れていて初めのグループで動いている。 */
  readonly loadFailed = signal(false);
  readonly listError = signal<ErrorKind | null>(null);
  readonly dialogOpen = signal(false);
  readonly selectedId = signal<string | null>(null);
  readonly draft = signal<GroupDraft | null>(null);
  /** 新しいグループを足している(まだ保存していない)。 */
  readonly isNew = signal(false);
  readonly actionError = signal<ResultError | null>(null);
  readonly importQuestion = signal<ImportQuestion | null>(null);
  /** 直前の読み込み・書き出しの結果(知らせ)。 */
  readonly lastTransfer = signal<{ readonly kind: 'exported'; readonly written: number } | { readonly kind: 'imported'; readonly added: number; readonly replaced: number } | null>(null);

  readonly selected = computed(() => this.groups().find((g) => g.id === this.selectedId()) ?? null);
  readonly dirty = computed(() => {
    const d = this.draft();
    if (d === null) return false;
    const base = this.#base();
    return base === null || !sameDraft(d, base);
  });
  /** 実行に使っているグループは読みだけ。 */
  readonly readOnly = computed(() => {
    const id = this.selectedId();
    return id !== null && this.#deps.runGroups().has(id);
  });
  /** 欄ごとの理由(通れば null)。 */
  readonly issues = computed<Readonly<Record<GroupField, GroupIssue | null>>>(() => {
    const d = this.draft();
    const out: Record<string, GroupIssue | null> = {};
    for (const k of GROUP_FIELDS) out[k] = d === null ? null : checkGroupField(k, d[k]);
    return out as Record<GroupField, GroupIssue | null>;
  });
  /** 定義の全体の確かめ(欄をまたぐ規則を含む)。 */
  readonly parsed = computed(() => {
    const d = this.draft();
    return d === null ? null : parseGroup({ ...d });
  });
  readonly canSave = computed(() => this.dirty() && !this.readOnly() && this.parsed()?.ok === true);

  constructor(deps: PlateGroupsDeps) {
    this.#deps = deps;
  }

  /** 一覧を読む。 */
  async load(): Promise<void> {
    const r = await this.#deps.bridge.platesGroups();
    if (!r.ok) {
      this.listError.set(r.error.kind);
      return;
    }
    this.listError.set(null);
    this.groups.set(r.value.groups);
    this.loadFailed.set(r.value.loadFailed);
  }

  /** ダイアログを開く(id を選ぶ。無ければ先頭)。 */
  async open(id: string | null = null): Promise<void> {
    this.dialogOpen.set(true);
    this.actionError.set(null);
    this.lastTransfer.set(null);
    await this.load();
    const first = id ?? this.groups()[0]?.id ?? null;
    this.#selectNow(first);
  }

  /** 閉じる。保存していない変更があれば捨てるかを確かめる。閉じたら真。 */
  async close(): Promise<boolean> {
    if (this.dirty() && !(await this.#deps.confirmDiscard())) return false;
    this.importQuestion.set(null);
    this.dialogOpen.set(false);
    this.#selectNow(null);
    return true;
  }

  /** 他のグループを選ぶ。保存していない変更があれば捨てるかを確かめる。選んだら真。 */
  async select(id: string): Promise<boolean> {
    if (id === this.selectedId() && !this.isNew()) return true;
    if (this.dirty() && !(await this.#deps.confirmDiscard())) return false;
    this.#selectNow(id);
    return true;
  }

  #selectNow(id: string | null): void {
    const g = id === null ? undefined : this.groups().find((x) => x.id === id);
    this.isNew.set(false);
    this.selectedId.set(g?.id ?? null);
    const d = g === undefined ? null : draftOf(g);
    this.#base.set(d);
    this.draft.set(d === null ? null : structuredClone(d));
    this.actionError.set(null);
  }

  /** 欄を変える(読みだけなら受けない)。 */
  setField(field: GroupField, value: unknown): void {
    const d = this.draft();
    if (d === null || this.readOnly()) return;
    // 初めのグループの ID は変えない。
    if (field === 'id' && !this.isNew()) return;
    this.draft.set({ ...d, [field]: value });
  }

  /** グループを足す(保存するまで一覧に入らない)。 */
  async add(): Promise<boolean> {
    if (this.groups().length >= GROUP_LIMITS.groupsMax) return false;
    if (this.dirty() && !(await this.#deps.confirmDiscard())) return false;
    const used = new Set(this.groups().map((g) => g.color));
    let color = 0;
    while (used.has(color) && color < GROUP_LIMITS.colorMax) color++;
    const d: GroupDraft = {
      id: newGroupId(this.groups().map((g) => g.id)),
      enabled: true,
      name: '',
      color,
      detect: { prompt: '', samWord: '' },
      place: [{ ...DEFAULT_PLACE_RULE }],
      items: [{ key: 'text', name: '', column: null }],
      hint: { text: '', script: 'mixed', vertical: false },
      direction: 'none',
    };
    this.selectedId.set(null);
    this.isNew.set(true);
    this.#base.set(null);
    this.draft.set(d);
    this.actionError.set(null);
    return true;
  }

  /** 保存する(parseGroup が通るときだけ)。 */
  async save(): Promise<boolean> {
    const d = this.draft();
    const parsed = this.parsed();
    if (d === null || !this.canSave() || parsed === null || !parsed.ok) return false;
    const r = await this.#deps.bridge.platesGroupsSave(parsed.value);
    if (!r.ok) {
      this.actionError.set(r.error);
      return false;
    }
    await this.load();
    this.#selectNow(parsed.value.id);
    return true;
  }

  /** 選んだグループを消す(初めのグループは消せない)。 */
  async remove(): Promise<boolean> {
    const g = this.selected();
    if (g === null || g.builtin || this.readOnly()) return false;
    const r = await this.#deps.bridge.platesGroupsDelete(g.id);
    if (!r.ok) {
      this.actionError.set(r.error);
      return false;
    }
    await this.load();
    this.#selectNow(this.groups()[0]?.id ?? null);
    return true;
  }

  /** 初めのグループを初めの定義に戻す。 */
  async reset(): Promise<boolean> {
    const g = this.selected();
    if (g === null || !g.builtin || this.readOnly()) return false;
    const r = await this.#deps.bridge.platesGroupsReset(g.id);
    if (!r.ok) {
      this.actionError.set(r.error);
      return false;
    }
    await this.load();
    this.#selectNow(g.id);
    return true;
  }

  /** 書き出す(null は全部)。取りやめは知らせない。 */
  async exportGroups(ids: readonly string[] | null): Promise<void> {
    this.actionError.set(null);
    const r = await this.#deps.bridge.platesGroupsExport(ids);
    if (r.ok) this.lastTransfer.set({ kind: 'exported', written: r.value.written });
    else if (r.error.kind !== 'aborted') this.actionError.set(r.error);
  }

  /** 読み込みの 1 回目。重なる ID が無ければそのまま 2 回目を送る。 */
  async startImport(): Promise<void> {
    this.actionError.set(null);
    const r = await this.#deps.bridge.platesGroupsImport();
    if (!r.ok) {
      if (r.error.kind !== 'aborted') this.actionError.set(r.error);
      return;
    }
    if (r.value.duplicates.length === 0) {
      await this.#finishImport(r.value.token, {});
      return;
    }
    this.importQuestion.set({ preview: r.value, index: 0, choices: {} });
  }

  /** 今訊いている重なった ID の答え。全部そろったら 2 回目を送る。 */
  async answerDuplicate(choice: GroupImportChoice): Promise<void> {
    const q = this.importQuestion();
    if (q === null) return;
    const id = q.preview.duplicates[q.index]!;
    const choices = { ...q.choices, [id]: choice };
    if (q.index + 1 < q.preview.duplicates.length) {
      this.importQuestion.set({ ...q, index: q.index + 1, choices });
      return;
    }
    this.importQuestion.set(null);
    await this.#finishImport(q.preview.token, choices);
  }

  /** 答えの途中で閉じた: 2 回目を送らない(控えは main で 10 分で消える)。 */
  abortImport(): void {
    this.importQuestion.set(null);
  }

  async #finishImport(token: string, choices: Readonly<Record<string, GroupImportChoice>>): Promise<void> {
    const r = await this.#deps.bridge.platesGroupsImport({ token, choices });
    if (!r.ok) {
      this.actionError.set(r.error);
      return;
    }
    this.lastTransfer.set({ kind: 'imported', added: r.value.added, replaced: r.value.replaced });
    const keep = this.selectedId();
    await this.load();
    if (!this.dirty()) this.#selectNow(keep ?? this.groups()[0]?.id ?? null);
  }
}
