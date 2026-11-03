// mmview2 `cad/cad-urdf-attributes.ts` の写し(詳細設計 §14.1.3)。中の節・要件の参照は移植元 mmview2 の文書を指す。
/**
 * 可動モデル(URDF)の POI 属性の規則(model3d-cad 詳細設計 §4.21.1)。
 *
 * 従関節の判定と列挙、サイズ変更の行の名前と値、`mmviewMovable` / `meta_valuesInMeter` の判定を持つ。
 * 規則はここだけが持ち、サービス・パネル・入口は書き写さない。依存を持たない純関数だけを置く
 * (ZIP と XML を読む抜き出しは `cad-urdf-extract.ts`。読み手と依存が違うので分けている)。
 *
 * 属性の名前は移植元(rvc-app2 の kepco)の配置ダイアログ `processZipFile` が書いたものと同じで、
 * 判定の式も移植元の一覧(`isMimic`・`updateJoint`・`loadResizableMeshesFromPoi`)に合わせる
 * (model3d-cad 機能設計 §4.16.3・§4.16.5)。
 */

/** POI 属性(名前 → 文字列)。IVION の POI の `attributes` をそのまま渡す */
export type UrdfPoiAttributes = Readonly<Record<string, string | undefined>>;

/** `mimic_<主>_<従>` の接頭辞 */
const MIMIC_PREFIX = 'mimic_';
/** サイズ変更の行の名前を取る属性の接頭辞(行は X の属性から作る) */
const RESIZE_X_PREFIX = 'rszeScaleX_';

/** 主関節を動かしたときに追従させる従関節1件(`mimic_<主>_<従>` の値「倍率,オフセット」を数にしたもの) */
export interface UrdfMimicFollower {
  /** 従関節の名前 */
  readonly joint: string;
  readonly multiplier: number;
  readonly offset: number;
}

/** サイズ変更の行の名前と3軸の値(scale = 寸法[m]) */
export interface UrdfResizableRow {
  /** URDF の visual 名(`rsze_` を含む) */
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * 関節が従関節か(移植元の `isMimic`)。POI 属性に `mimic_` で始まり `_<関節名>` で終わる名前があれば従関節。
 * URDF で mimic と定義されていても、この属性が無ければ従関節ではない。
 */
export function isUrdfMimicFollower(
  attributes: UrdfPoiAttributes | null | undefined,
  jointName: string,
): boolean {
  if (!attributes) {
    return false;
  }
  const suffix = `_${jointName}`;
  return Object.keys(attributes).some((key) => key.startsWith(MIMIC_PREFIX) && key.endsWith(suffix));
}

/**
 * 主関節 `jointName` の従関節を属性の順に返す(移植元の `updateJoint`)。名前が `mimic_<関節名>_` で始まる
 * 属性ごとに、残りの部分を従関節の名前とする(正規表現にせず接頭辞の長さで切り出す)。値は `,` で分けた
 * 先頭2つを `parseFloat` し、倍率かオフセットが `NaN` の属性は飛ばす。従関節の従関節へは辿らない。
 */
export function urdfMimicFollowers(
  attributes: UrdfPoiAttributes | null | undefined,
  jointName: string,
): UrdfMimicFollower[] {
  if (!attributes) {
    return [];
  }
  const prefix = `${MIMIC_PREFIX}${jointName}_`;
  const followers: UrdfMimicFollower[] = [];
  for (const [key, value] of Object.entries(attributes)) {
    if (!key.startsWith(prefix)) {
      continue;
    }
    const [multiplierText, offsetText] = (value ?? '').split(',');
    const multiplier = parseFloat(multiplierText ?? '');
    const offset = parseFloat(offsetText ?? '');
    if (Number.isNaN(multiplier) || Number.isNaN(offset)) {
      continue;
    }
    followers.push({ joint: key.substring(prefix.length), multiplier, offset });
  }
  return followers;
}

/**
 * サイズ変更の行を POI 属性から作る(移植元の `loadResizableMeshesFromPoi`)。名前が `rszeScaleX_` で始まる
 * 属性ごとに、残りの部分を名前として1行作る(属性の順)。軸の値は `rszeScaleX/Y/Z_<名前>` を数にしたもので、
 * 属性が無い・空・数として読めない軸は 1 とする(移植元は読めない軸を `NaN` にした。model3d-cad 機能設計 §4.16.5)。
 */
export function urdfResizableRows(attributes: UrdfPoiAttributes | null | undefined): UrdfResizableRow[] {
  if (!attributes) {
    return [];
  }
  const rows: UrdfResizableRow[] = [];
  for (const key of Object.keys(attributes)) {
    if (!key.startsWith(RESIZE_X_PREFIX)) {
      continue;
    }
    const name = key.substring(RESIZE_X_PREFIX.length);
    rows.push({
      name,
      x: readAxis(attributes[`rszeScaleX_${name}`]),
      y: readAxis(attributes[`rszeScaleY_${name}`]),
      z: readAxis(attributes[`rszeScaleZ_${name}`]),
    });
  }
  return rows;
}

/** 可動モデルか(`mmviewMovable` が `'True'`。移植元の「可動」ボタンの条件) */
export function isUrdfMovableModel(attributes: UrdfPoiAttributes | null | undefined): boolean {
  return attributes?.['mmviewMovable'] === 'True';
}

/** 直動の関節を m で表示するか(`meta_valuesInMeter` が `'true'`) */
export function isUrdfPrismaticInMeters(attributes: UrdfPoiAttributes | null | undefined): boolean {
  return attributes?.['meta_valuesInMeter'] === 'true';
}

/** サイズ変更の軸の属性値を数にする。無い・空・有限の数として読めなければ 1 */
function readAxis(value: string | undefined): number {
  const parsed = parseFloat(value || '1');
  return Number.isFinite(parsed) ? parsed : 1;
}
