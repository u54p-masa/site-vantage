// mmview2 `cad/cad-urdf-extract.ts` の写し(詳細設計 §14.1.3)。中の節・要件の参照は移植元 mmview2 の文書を指す。
import { strFromU8, unzipSync } from 'fflate';

/**
 * 可動モデル(URDF 一式を含む `.zip`)から、配置時に POI へ書く補助属性を抜き出す純関数
 * (model3d-cad 詳細設計 §4.21.2。規則は model3d-cad 機能設計 §4.16.2 の表)。
 *
 * 移植元(rvc-app2 の kepco)の配置ダイアログ `processZipFile` を完全に再現する。読む URDF の選び方
 * (`urdf/` 配下の最初の `.urdf`)が表示のローダ(`CadUrdfLoaderService`。ZIP の中の最初の `.urdf`)と
 * 違うので、ローダには同居させない。ファイルの読み取り・取得・通知は持たず、例外も投げない。
 */

/** 抜き出しの結果(3通りの判別共用体。§4.21.2) */
export type CadUrdfExtractResult =
  | {
      readonly kind: 'attributes';
      /** 補助属性(名前 → 文字列)。空でありうる。1つでもあれば `mmviewMovable='True'` を含む */
      readonly attributes: Record<string, string>;
      /** 途中の段で打ち切ったときの例外(それまでに書けた属性は `attributes` に残る)。無ければ undefined */
      readonly truncatedBy?: unknown;
    }
  | { readonly kind: 'noUrdf' }
  | { readonly kind: 'failed'; readonly error: unknown };

/**
 * ZIP のバイト列から補助属性を抜き出す。
 *
 * - ZIP を展開できない・URDF を文字列にできない・関節の段(`JN_` と `mimic_`)で例外が起きたときは「失敗」。
 * - それ以後の段(`rszeScale*_` → `INIT_` と `meta_valuesInMeter` → `INIT_` による上書き → `mnmx_`)の例外は、
 *   移植元と同じくそこで打ち切り、それまでに書けた属性を「属性の組」として返す。
 * - XML として壊れた URDF は `DOMParser` が例外にしないので、拾える要素が無ければ空の「属性の組」になる。
 */
export function extractUrdfAttributes(zipBytes: Uint8Array): CadUrdfExtractResult {
  let urdfText: string;
  try {
    // 中央ディレクトリの順(移植元の JSZip のファイル一覧と同じ)で最初に条件に合う1本だけを展開する
    // (大きなメッシュは展開しない)
    // (絞り込みの関数の中で書き換えるので、制御フローの絞り込みが効かない入れ物に持つ)
    const found: { path: string | null } = { path: null };
    const files = unzipSync(zipBytes, {
      filter: (file) => {
        if (found.path !== null) {
          return false;
        }
        const lower = file.name.toLowerCase();
        if (lower.startsWith('urdf/') && lower.endsWith('.urdf')) {
          found.path = file.name;
          return true;
        }
        return false;
      },
    });
    if (found.path === null) {
      return { kind: 'noUrdf' };
    }
    urdfText = strFromU8(files[found.path]!);
  } catch (error) {
    return { kind: 'failed', error };
  }

  const attributes: Record<string, string> = {};
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(urdfText, 'text/xml');
    collectJoints(doc, attributes);
  } catch (error) {
    return { kind: 'failed', error };
  }

  // 移植元は関節の段を終えた時点の組を結果として確定し、以後の段は同じ組へ書き足す。
  // 例外が起きた段で打ち切り、それまでに書けた属性を残す(model3d-cad 機能設計 §4.16.2 の「例外」の行)
  let truncatedBy: unknown = undefined;
  try {
    collectResizableScales(doc, attributes);
    collectMetadata(doc, attributes);
    overrideJointValuesWithInit(attributes);
    collectMnmx(doc, attributes);
  } catch (error) {
    truncatedBy = error;
  }

  // 移植元の `createPoi` は抜き出した属性が1つでもあれば `mmviewMovable` を書いた
  if (Object.keys(attributes).length > 0) {
    attributes['mmviewMovable'] = 'True';
  }
  return truncatedBy === undefined
    ? { kind: 'attributes', attributes }
    : { kind: 'attributes', attributes, truncatedBy };
}

/**
 * `JN_<関節>` と `mimic_<主>_<従>`。文書全体の `joint` 要素を文書順にすべて見る(`<metadata>`・`<mnmx>` の
 * 中の `joint` 要素も拾う。移植元と同じ結果にするためこの拾い方を変えない)
 */
function collectJoints(doc: Document, attributes: Record<string, string>): void {
  const joints = doc.getElementsByTagName('joint');
  for (let i = 0; i < joints.length; i++) {
    const joint = joints[i]!;
    const jointName = joint.getAttribute('name');
    const jointType = joint.getAttribute('type');
    if (jointType === 'fixed' || !jointName) {
      continue;
    }
    const limitElement = joint.getElementsByTagName('limit')[0];
    let initialValue = '0.0';
    if (limitElement) {
      const lowerLimit = parseFloat(limitElement.getAttribute('lower') || '0.0');
      // 初期値は下限。ただし下限が負なら 0.0(移植元の式のまま。NaN は文字列 'NaN' になる)
      initialValue = lowerLimit < 0 ? '0.0' : lowerLimit.toFixed(1);
    }
    attributes[`JN_${jointName}`] = initialValue;

    const mimicElement = joint.getElementsByTagName('mimic')[0];
    if (mimicElement) {
      const mainJointName = mimicElement.getAttribute('joint');
      const multiplier = mimicElement.getAttribute('multiplier') || '1.0';
      const offset = mimicElement.getAttribute('offset') || '0.0';
      if (mainJointName) {
        attributes[`mimic_${mainJointName}_${jointName}`] = `${multiplier},${offset}`;
      }
    }
  }
}

/**
 * `rszeScaleX/Y/Z_<visual 名>`。`name` が `rsze_` で始まる `visual` の、最初の `geometry` の中の最初の
 * `mesh` の `scale` を半角空白1つで区切って数にする。区切って3つに満たないと、値の無い軸を書く時点で
 * 例外になる(移植元の `scales[n].toString()` と同じ)
 */
function collectResizableScales(doc: Document, attributes: Record<string, string>): void {
  const visuals = doc.getElementsByTagName('visual');
  for (let i = 0; i < visuals.length; i++) {
    const visual = visuals[i]!;
    const visualName = visual.getAttribute('name');
    if (!visualName || !visualName.startsWith('rsze_')) {
      continue;
    }
    const geometry = visual.getElementsByTagName('geometry')[0];
    if (!geometry) {
      continue;
    }
    const mesh = geometry.getElementsByTagName('mesh')[0];
    if (!mesh) {
      continue;
    }
    const scaleAttr = mesh.getAttribute('scale');
    const scales = scaleAttr ? scaleAttr.split(' ').map((s) => parseFloat(s)) : [1, 1, 1];
    attributes[`rszeScaleX_${visualName}`] = axisText(scales, 0, visualName);
    attributes[`rszeScaleY_${visualName}`] = axisText(scales, 1, visualName);
    attributes[`rszeScaleZ_${visualName}`] = axisText(scales, 2, visualName);
  }
}

/** 区切った scale の1軸を文字列にする。値が無ければ例外(移植元の `undefined.toString()` に当たる) */
function axisText(scales: readonly number[], index: number, visualName: string): string {
  if (index >= scales.length) {
    throw new TypeError(`The scale of the resizable visual "${visualName}" has no value for axis ${index}.`);
  }
  return scales[index]!.toString();
}

/**
 * `INIT_<関節>` と `meta_valuesInMeter`。文書の最初の `metadata` 要素だけを見る。`valuesInMeter` は
 * 前後の空白を除いて小文字にし、`true` / `false` のときだけ書く
 */
function collectMetadata(doc: Document, attributes: Record<string, string>): void {
  const metadata = doc.getElementsByTagName('metadata')[0];
  if (!metadata) {
    return;
  }
  const jointInitialValues = metadata.getElementsByTagName('joint_initial_values')[0];
  if (jointInitialValues) {
    const metaJoints = jointInitialValues.getElementsByTagName('joint');
    for (let j = 0; j < metaJoints.length; j++) {
      const metaJoint = metaJoints[j]!;
      const jointName = metaJoint.getAttribute('name');
      const initialValue = metaJoint.getAttribute('initial_value');
      if (jointName && initialValue !== null) {
        attributes[`INIT_${jointName}`] = initialValue;
      }
    }
  }
  const valuesInMeter = metadata.getElementsByTagName('valuesInMeter')[0];
  if (valuesInMeter) {
    const value = valuesInMeter.textContent?.trim().toLowerCase();
    if (value === 'true' || value === 'false') {
      attributes['meta_valuesInMeter'] = value;
    }
  }
}

/** `INIT_<名前>` ごとに `JN_<名前>` を同じ値で上書きする(関節に無い名前でも `JN_` を作る) */
function overrideJointValuesWithInit(attributes: Record<string, string>): void {
  for (const key of Object.keys(attributes)) {
    if (key.startsWith('INIT_')) {
      attributes[`JN_${key.substring('INIT_'.length)}`] = attributes[key]!;
    }
  }
}

/** `mnmx_<関節>_prmin` / `_prmax`。文書の最初の `mnmx` 要素の中の `joint` 要素ごと(属性が無ければ `0.0`) */
function collectMnmx(doc: Document, attributes: Record<string, string>): void {
  const mnmx = doc.getElementsByTagName('mnmx')[0];
  if (!mnmx) {
    return;
  }
  const mnmxJoints = mnmx.getElementsByTagName('joint');
  for (let i = 0; i < mnmxJoints.length; i++) {
    const jointElement = mnmxJoints[i]!;
    const jointName = jointElement.getAttribute('name');
    const prmin = jointElement.getAttribute('prmin') || '0.0';
    const prmax = jointElement.getAttribute('prmax') || '0.0';
    if (jointName) {
      attributes[`mnmx_${jointName}_prmin`] = prmin;
      attributes[`mnmx_${jointName}_prmax`] = prmax;
    }
  }
}
