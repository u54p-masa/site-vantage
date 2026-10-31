// データセットの色とパノラマの番号の判定(詳細設計 §4.36・§2.17・機能設計 §2.11.1・§2.11.2)。
// 既定の色・色の値の検査と正規化・覚えた色の読み書きの形・データセットの色の解決・番号を出す地点の集合と描く順。
// DOM・WebGL・localStorage を持たない(vitest で試すため)。

/** 既定の色(機能設計 §2.11.1 の 10 色。その順で、小文字で持つ)。 */
export const DEFAULT_DATASET_COLORS: readonly string[] = [
  '#56b4e9',
  '#d55e00',
  '#009e73',
  '#ffaabb',
  '#0072b2',
  '#f0e442',
  '#cc79a7',
  '#e69f00',
  '#44bb99',
  '#dddddd',
];

/** データセットの位置の既定の色(位置を 10 で割った余りの色)。 */
export function defaultColorOf(position: number): string {
  const n = DEFAULT_DATASET_COLORS.length;
  return DEFAULT_DATASET_COLORS[((position % n) + n) % n]!;
}

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** `#` と 16 進 6 桁だけを受けて小文字にする。形に合わなければ null。 */
export function normalizeColor(value: unknown): string | null {
  return typeof value === 'string' && COLOR_RE.test(value) ? value.toLowerCase() : null;
}

/** 覚えた色(データセットのフォルダ名 → 色)。 */
export type StoredColors = ReadonlyMap<string, string>;

/** localStorage のキー(bundle の serial ごとに 1 つ)。 */
export function colorsKey(serial: string): string {
  return `bundle-editor:dataset-colors:${serial}`;
}

/**
 * 覚えた色を読む(§2.17 の形)。JSON として読めない・version が 1 でない・colors がオブジェクトでないときは空。
 * 項ごとに、色の値の形に合わないものは捨てる。例外を投げない。
 */
export function parseStoredColors(text: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (text === null) return out;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return out;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  const record = value as { version?: unknown; colors?: unknown };
  if (record.version !== 1) return out;
  const colors = record.colors;
  if (typeof colors !== 'object' || colors === null || Array.isArray(colors)) return out;
  for (const [folder, color] of Object.entries(colors as Record<string, unknown>)) {
    const c = normalizeColor(color);
    if (c !== null) out.set(folder, c);
  }
  return out;
}

/** 覚えた色を書く形(version 1)。 */
export function storedColorsText(colors: StoredColors): string {
  return JSON.stringify({ version: 1, colors: Object.fromEntries(colors) });
}

/** データセットの位置 → 色の表。フォルダ名で覚えた色があればそれ、無ければ位置の既定の色。 */
export function resolveDatasetColors(
  datasets: readonly { readonly position: number; readonly folder: string }[],
  stored: StoredColors,
): Map<number, string> {
  return new Map(datasets.map((d) => [d.position, stored.get(d.folder) ?? defaultColorOf(d.position)]));
}

/** 色の表のデータセットの色(表に無い位置は既定の色)。 */
export function colorOfDataset(colors: ReadonlyMap<number, string>, position: number): string {
  return colors.get(position) ?? defaultColorOf(position);
}

/** 番号を出す地点の判定に使う地点の値。 */
export interface LabelPoint {
  readonly key: string;
  readonly dataset: number;
  readonly index: number;
}

/**
 * 番号を出す地点と描く順: マーカーとして今出している地点 shown のうち「#」が ON のデータセットの地点だけを、
 * データセットの位置 → 番号(index)の順に並べ、カーソルを載せた地点があれば末尾へ移す(後に描くものが上に来る)。
 * 階とクロップの絞り込みはここで繰り返さない(shown が絞った後の地点)。
 */
export function numberedLabels<T extends LabelPoint>(shown: readonly T[], numbered: ReadonlySet<number>, hover: string | null): T[] {
  const picked = shown.filter((p) => numbered.has(p.dataset)).sort((a, b) => a.dataset - b.dataset || a.index - b.index);
  const at = hover === null ? -1 : picked.findIndex((p) => p.key === hover);
  if (at < 0) return picked;
  const [h] = picked.splice(at, 1);
  picked.push(h!);
  return picked;
}

/**
 * 目を押した後の、点群を消しているデータセットの集合(詳細設計 §4.44): solo(Alt を押していた)なら positions から position を除いた集合、
 * そうでなければ hidden の position を入れ替えた集合。すべて消えているときの入れ替えは、そのデータセットだけを出す形になる。
 */
export function toggledClouds(hidden: ReadonlySet<number>, position: number, solo: boolean, positions: readonly number[]): Set<number> {
  if (solo) return new Set(positions.filter((p) => p !== position));
  const next = new Set(hidden);
  if (next.has(position)) next.delete(position);
  else next.add(position);
  return next;
}

/** 点群を持つ(points が null でない)データセットが 1 つ以上あり、そのすべてを消しているか(点群を持たないデータセットは数えない)。 */
export function allCloudsHidden(datasets: readonly { readonly position: number; readonly points: number | null }[], hidden: ReadonlySet<number>): boolean {
  const withCloud = datasets.filter((d) => d.points !== null);
  return withCloud.length > 0 && withCloud.every((d) => hidden.has(d.position));
}
