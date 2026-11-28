// mmview2 `cad/cad-load-corrections.ts` の写し(詳細設計 §14.1.3)。中の節・要件の参照は移植元 mmview2 の文書を指す。
/**
 * 読み込み補正3属性(左手系反転 / Up 補正 / 原点補正)の解決規則の単一ソース
 * (model3d-group 詳細設計 §4.6.4、model3d-cad 詳細設計 §5.24。所有は model3d-cad)。
 *
 * 単体表示(`applyLoadCorrections()`)・グループ表示(`loadGroupObject()`)・
 * グループ化(`createGroupManifest()`)・解除(`restorePoiMember()` / `createMemberPoi()`)の
 * 4箇所が同じ関数を呼ぶ。**規則を2箇所に書くと片方だけ直す事故が起きる**(B-4 / B-24 の原因が
 * まさに「表示側だけが独自に center を決め打ちしていた」ことである)。
 *
 * 補正3属性を持たない POI は移植前(rvc-app2 の main・kepco・melco)に作られたものと見なし、
 * 移植前と同じ見え方になるように解く(model3d-cad 要件 §5.11)。移植後の配置は3属性を必ず書くので、
 * 3属性のどれかが無いことが「移植前の POI」の印になる。解き方は属性ごとに次の優先順である。
 * - 上方向: `mmviewUpCorrection` → melco の `mmviewYUpToZUp` → 形式(拡張子)の既定
 * - 原点: `mmviewOriginCorrection` → melco の `mmviewBoundingBoxOriginCorrectionType` → `'none'`
 * - 左手系反転: `mmviewLeftToRight` だけ(移植前にこれにあたる属性は無い)
 * 形式の既定を引くため、**属性に加えてファイル名を入力に取る**(属性だけでは解けない)。
 *
 * 適用(three.js が要る部分)は `CadSceneService.applyResolvedLoadCorrections()` が持ち、
 * 本モジュールは解決だけを持つ。three.js も Angular も @navvis/ivion も import しない
 * (依存ゼロのモジュールスコープ純関数。cad-origin-correction.ts と同じ位置づけ)。
 */
import { type OriginCorrection, normalizeOriginCorrection } from './origin-correction.ts';

/** 読み込み補正3属性のキー(綴りの単一ソース)。 */
export const LOAD_CORRECTION_KEYS = [
  'mmviewLeftToRight',
  'mmviewUpCorrection',
  'mmviewOriginCorrection',
] as const;

export type LoadCorrectionKey = (typeof LOAD_CORRECTION_KEYS)[number];

/** melco が書いた上方向の属性(`'True'` / `'False'`)。移植後は読むだけで書かない。 */
export const LEGACY_UP_CORRECTION_KEY = 'mmviewYUpToZUp';

/** melco が書いた原点補正の属性(`'none'` / `'min'` / `'bottom-center'`)。移植後は読むだけで書かない。 */
export const LEGACY_ORIGIN_CORRECTION_KEY = 'mmviewBoundingBoxOriginCorrectionType';

/**
 * 補正属性を持たない移植前の POI で Y-up→Z-up を掛ける形式(小文字の拡張子)。
 * 移植元の kepco・main はこれらのローダで無条件に X 軸まわり +90° を掛けていた。DAE も kepco の
 * `createColladaModelObject` が常に回していた(`ColladaLoader` は Z_UP の資産も Y-up に直して返すので、
 * 資産の上方向によらず正しい)。移植後のローダは DAE を回さずに Group で包んで返し、この既定で回す。
 * FBX と json(`draw.json`)は移植元が回さなかったので入れない。melco は属性が無いとき
 * glb・obj・ply・json 以外をすべて回したが、規則は IFC・STEP・IGES・BREP の4系統と DAE だけにする
 * (2026-09-29 ユーザー決定。タスク 20260929-model3d-cad-legacy-poi-up-origin-correction §5.3 と
 * 20260929-model3d-library-legacy-fbx-dae-json-load §1.2)。
 */
export const LEGACY_Y_UP_EXTENSIONS: readonly string[] = [
  'ifc',
  'step',
  'stp',
  'iges',
  'igs',
  'brep',
  'brp',
  'dae',
];

/**
 * melco の原点補正の値 → 移植後の4値。melco の `applyBoundingBoxOriginCorrection` は
 * `'min'`(箱の最小点)と `'bottom-center'`(XY は中心・Z は最小)のときだけ寄せ、ほかの値では寄せない。
 * 寄せる座標系と式は移植後の `'smallest-xyz'` / `'bottom-center'` と同じである(箱の取り方の密さだけが違う)。
 * 表に無い値(`'none'` と想定外の値)は `'none'` とする(melco が寄せなかったため)。
 */
const LEGACY_ORIGIN_CORRECTION_MAP: Readonly<Record<string, OriginCorrection>> = {
  min: 'smallest-xyz',
  'bottom-center': 'bottom-center',
};

/** 解決済みの読み込み補正(適用側はこの3つだけを見る)。 */
export interface ResolvedLoadCorrections {
  /** `'True'` のときだけ true(左手系→右手系の反転) */
  leftToRight: boolean;
  /** 上方向の補正(`'y-up'` で X 軸まわり +90°) */
  upCorrection: 'y-up' | 'none';
  /** 原点補正の4値 */
  originCorrection: OriginCorrection;
}

/**
 * 補正3属性のキーかどうか(**完全一致**。接頭辞一致にしない)。
 * `mmviewOriginCorrection2` のような派生キーを巻き込まないため。
 * `as const` のタプルへ `string` を渡すと型エラーになるのでキャストを1つ挟む。
 */
export function isLoadCorrectionKey(key: string): key is LoadCorrectionKey {
  return (LOAD_CORRECTION_KEYS as readonly string[]).includes(key);
}

/**
 * ファイル名の拡張子(最後の `.` より後ろ、小文字)。`.` を持たない・末尾が `.`・
 * ファイル名が無いときは空文字(= どの形式にも当たらない)。
 */
export function fileExtensionOf(fileName: string | undefined | null): string {
  if (!fileName) {
    return '';
  }
  const dot = fileName.lastIndexOf('.');
  return dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase();
}

/**
 * POI 属性 / メンバーの poiAttributes とファイル名 → 解決済みの補正。
 * **キー単位で独立に解決する**(1つ欠けても他のキーは在る値で解決される)。
 *
 * 「属性が在る」は値が `undefined` / `null` でないこと(**空文字は在る扱い**で、今の正規化に掛ける)。
 * - 左手系反転: `mmviewLeftToRight === 'True'` のときだけ true
 * - 上方向: `mmviewUpCorrection` が在れば `'y-up'` のときだけ y-up(ほかは none)。
 *   無ければ `mmviewYUpToZUp` が在れば `'True'` のときだけ y-up(ほかは none)。
 *   どちらも無ければ、拡張子が `LEGACY_Y_UP_EXTENSIONS` に入っていれば y-up、ほかは none
 * - 原点: `mmviewOriginCorrection` が在れば `normalizeOriginCorrection()`(4値以外は center)。
 *   無ければ `mmviewBoundingBoxOriginCorrectionType` が在れば melco の対応表(表に無い値は none)。
 *   どちらも無ければ none(寄せない)
 *
 * `fileName` は**省略できない引数**にしてある(渡し忘れをコンパイルで気づけるように)。
 * 属性マップ・ファイル名が `undefined` / `null` でも動き、**例外を投げない**。
 */
export function resolveLoadCorrections(
  attributes: Readonly<Record<string, string>> | undefined | null,
  fileName: string | undefined | null,
): ResolvedLoadCorrections {
  const up = attributes?.['mmviewUpCorrection'];
  const legacyUp = attributes?.[LEGACY_UP_CORRECTION_KEY];
  const origin = attributes?.['mmviewOriginCorrection'];
  const legacyOrigin = attributes?.[LEGACY_ORIGIN_CORRECTION_KEY];

  let upCorrection: 'y-up' | 'none';
  if (up != null) {
    upCorrection = attributes?.['mmviewUpCorrection'] === 'y-up' ? 'y-up' : 'none';
  } else if (legacyUp != null) {
    upCorrection = legacyUp === 'True' ? 'y-up' : 'none';
  } else {
    upCorrection = LEGACY_Y_UP_EXTENSIONS.includes(fileExtensionOf(fileName)) ? 'y-up' : 'none';
  }

  let originCorrection: OriginCorrection;
  if (origin != null) {
    originCorrection = normalizeOriginCorrection(origin);
  } else if (legacyOrigin != null) {
    originCorrection = LEGACY_ORIGIN_CORRECTION_MAP[legacyOrigin] ?? 'none';
  } else {
    originCorrection = 'none';
  }

  return {
    leftToRight: attributes?.['mmviewLeftToRight'] === 'True',
    upCorrection,
    originCorrection,
  };
}

/**
 * CAD ライブラリの登録済みアイテムの「Y-up→Z-up変換」の初期値(model3d-library 要件 REQ-50、
 * model3d-library 詳細設計 §4.8)。POI ではなくアイテムを読む関数で、形式の表 `LEGACY_Y_UP_EXTENSIONS` を
 * 補正属性の無い POI と共有するためにここへ置く。呼ぶのは配置ダイアログ・編集ダイアログ・
 * 搬入経路の `libraryItemLoadCorrections()` の3か所で、登録済みアイテムを開く入口はこの関数、
 * 新しいファイルを選ぶ入口(追加・差し替え)は `defaultYUpToZUp()` と使い分ける。
 *
 * - 拡張子が `dae` なら値によらず true(移植元は DAE を常に回し、`ColladaLoader` は常に Y-up で返す。
 *   移植元のサーバ既定で `false` が入ったアイテムも回す。POI の規則には無い、アイテムだけの規則)
 * - `yUpToZUp` が在れば(`undefined` / `null` でなければ)その値
 * - 無ければ(`get_items` が null を落とすので移植前のアイテムは属性ごと無い)拡張子が
 *   `LEGACY_Y_UP_EXTENSIONS` に入るか
 *
 * グループを知らない(`group_manifest.json` は表に無い `json` なので、値が在ればその値・無ければ false)。
 * 引数を lib の `CadLibraryItem` でなく構造の型にするのは、このモジュールを依存ゼロに保つためである。
 * 例外を投げず、引数を書き換えない。
 */
export function libraryItemYUpToZUp(item: {
  fileName?: string;
  yUpToZUp?: boolean | null;
}): boolean {
  const extension = fileExtensionOf(item.fileName);
  if (extension === 'dae') {
    return true;
  }
  if (item.yUpToZUp != null) {
    return item.yUpToZUp;
  }
  return LEGACY_Y_UP_EXTENSIONS.includes(extension);
}

/**
 * 解決済みの補正 → POI 属性の3キー(作成時の実体化・解除時の書き戻しに使う)。
 * `resolveLoadCorrections(toLoadCorrectionAttributes(c), fileName)` が**どのファイル名でも** `c` と
 * 等しくなること(往復同一)が契約で、これが「実体化した値を読み直しても解釈が変わらない」ことの保証になる
 * (3キーとも在るので、melco の属性にも形式の既定にも落ちない)。
 */
export function toLoadCorrectionAttributes(
  corrections: ResolvedLoadCorrections,
): Record<LoadCorrectionKey, string> {
  return {
    mmviewLeftToRight: corrections.leftToRight ? 'True' : 'False',
    mmviewUpCorrection: corrections.upCorrection,
    mmviewOriginCorrection: corrections.originCorrection,
  };
}

/**
 * 入力に**在るキーだけ**を正規化して返す(解除の書き戻し用。無いキーは含めない)。
 * 「在るキーは正規化して書く / 無いキーは触らない」をひとまとめにする。
 * 在るキーの解決は melco の属性にもファイル名にも左右されない(優先順の先頭で決まる)ので、
 * ファイル名を渡さずに解いてよい。正規化の規則は上の2関数と同一で、ここに独自の分岐を持たない。
 */
export function pickResolvedLoadCorrectionAttributes(
  attributes: Readonly<Record<string, string>> | undefined | null,
): Partial<Record<LoadCorrectionKey, string>> {
  const resolved = toLoadCorrectionAttributes(resolveLoadCorrections(attributes, undefined));
  const picked: Partial<Record<LoadCorrectionKey, string>> = {};
  for (const key of LOAD_CORRECTION_KEYS) {
    if (attributes?.[key] != null) {
      picked[key] = resolved[key];
    }
  }
  return picked;
}
