// ラベルの一覧・読み込み・表示の入切・名前の変更・削除と、CloudView への色の当てはめ(詳細設計 §15.10.1・§15.10.3、機能設計 §14.5.4・§14.5.5)。
// サイトごとに持ち、閉じると捨てる。表示の入切は保存せず、サイトを開くと全部を表示にする。
// 版の合うデータセットの分だけを塗る(版の合わない・確かめられないデータセットの分は塗らない。機能設計 §14.10)。
import { computed, signal } from '@angular/core';
import { AI_LIMITS, type AiBridge, type CloudVersion, type LabelRow } from '../../shared/ai-api.ts';
import { decodeLabelPoints, type LabelPoints, type LabelZip } from '../../shared/label-codec.ts';
import type { ErrorKind } from '../../shared/result.ts';
import { labelColorRgb } from '../ai/label-colors.ts';
import { paintNode, type PaintLayer } from '../ai/label-paint.ts';
import type { CloudView } from '../view/cloud-view.ts';

export type LabelBridge = Pick<AiBridge, 'labelsList' | 'labelsLoad' | 'labelsRename' | 'labelsDelete' | 'aiCloudVersion'>;
export type LabelViewPort = Pick<CloudView, 'setPaint' | 'repaint'>;

export interface LabelServiceDeps {
  readonly bridge: LabelBridge;
  readonly zip: LabelZip;
}

/**
 * 行の色分けの状態: ok(全部の分を塗る)・partial(一部のデータセットの点群が変わった・確かめられない。残りを塗る)・
 * stale(全部の分がそう)・unreadable(記録を読めない)・loading(点の指しを読んでいる)。
 */
export type LabelPaintState = 'ok' | 'partial' | 'stale' | 'unreadable' | 'loading';

export interface LabelItem {
  readonly row: LabelRow;
  readonly visible: boolean;
  readonly state: LabelPaintState;
}

const sameVersion = (a: CloudVersion | null | undefined, b: CloudVersion | null | undefined): boolean =>
  a != null && b != null && a.metadataSha256 === b.metadataSha256 && a.hierarchySha256 === b.hierarchySha256 && a.octreeLength === b.octreeLength;

/** 新しい順(作った日時の降順。同じなら ID の昇順)。 */
export function sortLabels(rows: readonly LabelRow[]): LabelRow[] {
  return [...rows].sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.createdAt < b.createdAt ? 1 : -1));
}

/** ラベルのデータセットのうち、作ったときの版と今の版が合うもの。 */
export function matchingDatasets(row: LabelRow, current: Readonly<Record<string, CloudVersion | null>>): Set<number> {
  const out = new Set<number>();
  for (const [id, version] of Object.entries(row.datasets)) if (sameVersion(version, current[id])) out.add(Number(id));
  return out;
}

/** 行の色分けの状態。 */
export function paintState(row: LabelRow, current: Readonly<Record<string, CloudVersion | null>>, loaded: boolean): LabelPaintState {
  if (!row.readable) return 'unreadable';
  const total = Object.keys(row.datasets).length;
  const matched = matchingDatasets(row, current).size;
  if (total === 0 || matched === 0) return 'stale';
  if (!loaded) return 'loading';
  return matched === total ? 'ok' : 'partial';
}

export class LabelService {
  readonly #deps: LabelServiceDeps;
  #view: LabelViewPort | null = null;
  #handle: number | null = null;
  /** 読み込みの世代(サイトを替えると進め、古い応答を捨てる)。 */
  #generation = 0;
  readonly #rows = signal<readonly LabelRow[]>([]);
  readonly #hidden = signal<ReadonlySet<string>>(new Set());
  readonly #points = signal<ReadonlyMap<string, LabelPoints>>(new Map());
  readonly #versions = signal<Readonly<Record<string, CloudVersion | null>>>({});
  /** (データセット/ノード)→ 一覧の上のラベルが先の色の層。 */
  #layers = new Map<string, PaintLayer[]>();
  #overlay: ((dataset: number, name: string, colors: Uint8Array) => Uint8Array | null) | null = null;

  readonly loading = signal(false);
  readonly listError = signal<ErrorKind | null>(null);
  readonly items = computed<LabelItem[]>(() => {
    const hidden = this.#hidden();
    const points = this.#points();
    const versions = this.#versions();
    return this.#rows().map((row) => ({ row, visible: !hidden.has(row.id), state: paintState(row, versions, points.has(row.id)) }));
  });
  /** サイトの記録の色の番号(新しいラベルの色の割り当て)。 */
  readonly usedColors = computed(() => this.#rows().map((r) => r.color));

  constructor(deps: LabelServiceDeps) {
    this.#deps = deps;
  }

  /** ビューができた: 色の受け手を渡す。 */
  attachView(view: LabelViewPort): void {
    this.#view = view;
    view.setPaint((dataset, name, indices, colors) => this.paint(dataset, name, indices, colors));
  }

  detachView(): void {
    this.#view?.setPaint(null);
    this.#view = null;
  }

  /** 開いているサイトが変わった(閉じたら null)。全部を捨て、開いたら読む。 */
  async siteChanged(handle: number | null): Promise<void> {
    this.#generation++;
    this.#handle = handle;
    this.#rows.set([]);
    this.#hidden.set(new Set());
    this.#points.set(new Map());
    this.#versions.set({});
    this.listError.set(null);
    this.#rebuild();
    if (handle !== null) await this.reload();
  }

  /** 一覧を読み直す(作った・消した・名前を変えた後)。表示の入切は残す。 */
  async reload(): Promise<void> {
    const handle = this.#handle;
    if (handle === null) return;
    const generation = this.#generation;
    this.loading.set(true);
    const listed = await this.#deps.bridge.labelsList(handle);
    if (generation !== this.#generation) return;
    this.loading.set(false);
    if (!listed.ok) {
      this.listError.set(listed.error.kind);
      return;
    }
    this.listError.set(null);
    const rows = sortLabels(listed.value);
    // 今の点群の版を先に求めてから一覧を出す(版の照合の前に「変わった」と出さない)。
    const ids = [...new Set(rows.flatMap((r) => Object.keys(r.datasets).map(Number)))].slice(0, AI_LIMITS.cloudVersionMax);
    let versions: Readonly<Record<string, CloudVersion | null>> = {};
    if (ids.length > 0) {
      const found = await this.#deps.bridge.aiCloudVersion(handle, ids);
      if (generation !== this.#generation) return;
      if (found.ok) versions = found.value;
    }
    this.#versions.set(versions);
    this.#rows.set(rows);
    // 読み込み済みの点は残し、消えたラベルの分を捨てる。
    const kept = new Map([...this.#points()].filter(([id]) => rows.some((r) => r.id === id)));
    this.#points.set(kept);
    this.#rebuild();
    for (const row of rows) {
      if (kept.has(row.id) || paintState(row, this.#versions(), false) === 'stale' || !row.readable) continue;
      const loaded = await this.#deps.bridge.labelsLoad(handle, row.id);
      if (generation !== this.#generation) return;
      if (!loaded.ok) continue;
      const decoded = await decodeLabelPoints(loaded.value, this.#deps.zip, row.pointCount);
      if (generation !== this.#generation) return;
      if (!decoded.ok) continue;
      this.#points.set(new Map([...this.#points(), [row.id, decoded.points]]));
      this.#rebuild();
    }
  }

  setVisible(id: string, visible: boolean): void {
    const next = new Set(this.#hidden());
    if (visible) next.delete(id);
    else next.add(id);
    this.#hidden.set(next);
    this.#rebuild();
  }

  /** 名前を変える。前後の空白を除いて 1〜64 字で、同じサイトに同じ名前が無いこと。成功なら null。 */
  async rename(id: string, name: string): Promise<'empty' | 'tooLong' | 'duplicate' | ErrorKind | null> {
    const handle = this.#handle;
    if (handle === null) return 'aborted';
    const trimmed = name.trim();
    if (trimmed === '') return 'empty';
    if (trimmed.length > AI_LIMITS.labelNameMax) return 'tooLong';
    if (this.#rows().some((r) => r.id !== id && r.name === trimmed)) return 'duplicate';
    const result = await this.#deps.bridge.labelsRename(handle, id, trimmed);
    if (!result.ok) return result.error.kind;
    await this.reload();
    return null;
  }

  async remove(id: string): Promise<ErrorKind | null> {
    const handle = this.#handle;
    if (handle === null) return 'aborted';
    const result = await this.#deps.bridge.labelsDelete(handle, id);
    if (!result.ok) return result.error.kind;
    await this.reload();
    return null;
  }

  /** 同じ名前のラベルの ID(無ければ null)。 */
  idByName(name: string): string | null {
    return this.#rows().find((r) => r.name === name.trim())?.id ?? null;
  }

  /** CloudView の色の受け手。当たる層が無ければ元の色をそのまま返す。ラベルの色の後に重ねの色(部材の残差。詳細設計 §18.5.5)を当てる。 */
  paint(dataset: number, name: string, indices: Uint32Array | null, colors: Uint8Array): Uint8Array {
    const layers = this.#layers.get(`${dataset}/${name}`);
    const labelled = layers === undefined ? colors : paintNode(colors, indices, layers);
    return this.#overlay?.(dataset, name, labelled) ?? labelled;
  }

  /** ラベルの色の後に重ねる色(null で外す)。受け手は重ねない点の色を変えない写しか null(重ねなし)を返す。載っているノードを塗り直す。 */
  setOverlay(overlay: ((dataset: number, name: string, colors: Uint8Array) => Uint8Array | null) | null): void {
    this.#overlay = overlay;
    this.#view?.repaint();
  }

  /** 色の層を作り直して、載っているノードを塗り直す。 */
  #rebuild(): void {
    const layers = new Map<string, PaintLayer[]>();
    const points = this.#points();
    const versions = this.#versions();
    for (const item of this.items()) {
      if (!item.visible || !item.row.readable) continue;
      const p = points.get(item.row.id);
      if (p === undefined) continue;
      const ok = matchingDatasets(item.row, versions);
      const rgb = labelColorRgb(item.row.color);
      for (const d of p) {
        if (!ok.has(d.dataset)) continue;
        for (const n of d.nodes) {
          const k = `${d.dataset}/${n.name}`;
          const list = layers.get(k);
          if (list === undefined) layers.set(k, [{ rgb, indices: n.indices }]);
          else list.push({ rgb, indices: n.indices });
        }
      }
    }
    this.#layers = layers;
    this.#view?.repaint();
  }
}
