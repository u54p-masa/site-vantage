// 配布物の出自の記録 build-info.json の名前・形・読み取り(詳細設計 §2.14)。組み立てのスクリプトとメインが共有する。
// shared は Node を import しない(§1.8)。スクリプトは書いた後にこの関数で読み直して確かめ、メインも同じ関数で読む。

/** resources の下に置く記録のファイル名。 */
export const BUILD_INFO_FILE = 'build-info.json';

/** 出自の記録(8 つのキー)。 */
export interface BuildInfo {
  readonly name: string;
  readonly version: string;
  /** 組み立てたときの git rev-parse HEAD(40 桁の 16 進)。 */
  readonly commit: string;
  /** bundle-editor の 3 つのパッケージと直下の package.json・package-lock.json に未コミットの変更があったか。 */
  readonly dirty: boolean;
  /** 組み立てた時刻(ISO 8601 の UTC)。 */
  readonly builtAt: string;
  readonly electron: string;
  /** 同梱した Node の版(v を付けない)。 */
  readonly node: string;
  readonly target: string;
}

const STRING_KEYS = ['name', 'version', 'commit', 'builtAt', 'electron', 'node', 'target'] as const;

/** 8 つのキーが全部その型で在るときだけ値を返す(知らないキーは無視する)。それ以外は null。 */
export function parseBuildInfo(v: unknown): BuildInfo | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  for (const k of STRING_KEYS) if (typeof o[k] !== 'string') return null;
  if (typeof o['dirty'] !== 'boolean') return null;
  return {
    name: o['name'] as string,
    version: o['version'] as string,
    commit: o['commit'] as string,
    dirty: o['dirty'],
    builtAt: o['builtAt'] as string,
    electron: o['electron'] as string,
    node: o['node'] as string,
    target: o['target'] as string,
  };
}
