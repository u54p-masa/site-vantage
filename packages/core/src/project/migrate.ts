// 版 1・2 のプロジェクトファイルの読み替え(詳細設計 §2.6・機能設計 §3.8.1)。検査の後に毎回当てる純関数。版 1 → 2 → 3 の順に当てる。
// 版 1 → 2: ボリュームの panorama(blur / none)と pointCloud(方式の文字列。前の形の blurColor を含む)を、書き出しの見た目を変えない値で
// 版 2 の方式と強さ・色の組へ読み替える。写す元は版 1 の書き出し設定を既定値で埋めた値。
// 版 2 → 3: 各 2D マスクに、書き出し設定の export.panorama を既定値で埋めた値を写す(書き出しの結果を変えない)。export は消さない。
// 書き換えは値の置き換えと項目の削除・末尾への追加だけで、ほかの項目のキーの順と知らない項目を保つ。
import { defaultStrengthDeg, EXPORT_DEFAULTS, resolveExportSettings } from '../mask/settings.ts';
import type { Mask2d, Mask2dPanorama, MaskProjectData, ProjectExport, ReadProjectDataV1, ReadProjectDataV2, ReadVolumeV1, Volume, VolumePanorama, VolumePointCloud } from './schema.ts';

/** 読み替えの結果(版 1・2 のファイルを読んだとき)。 */
export interface ProjectMigration {
  /** 読み替えたボリュームの数(版 1 はファイルのボリュームの全部、版 2 は 0)。 */
  readonly volumes: number;
  /** 処理を写した 2D マスクの数(ファイルの 2D マスクの全部)。 */
  readonly masks2d: number;
}

/**
 * 版 1 の形を版 2 の形にする。
 * - panorama: blur は export.panorama の方式・強さ・色を写し、none は方式を none にして強さ・色は同じく写す。
 *   強さは版 1 の値が無ければ方式ごとの既定(fill は gaussian の既定)。
 * - pointCloud: cut・blur・mosaic・fill は同じ方式、blurColor は fill。strengthCm は export.pointCloud.strengthCm、
 *   fillColor は export.panorama.fillColor(blurColor は export.pointCloud.color が gray なら #808080、average か無ければ average)。
 * - export.pointCloud.color は消し、export.panorama.fillColor があれば export.pointCloud.fillColor に同じ値を入れる
 *   (export.pointCloud が無ければ export の末尾に作り、空になれば枠ごと消す)。version は 2。
 * - orientation: 各ボリュームに horizontal を書く(§2.22)。
 */
function migrateV1ToV2(data: ReadProjectDataV1): ReadProjectDataV2 {
  const settings = resolveExportSettings(data.export as ProjectExport);
  const panoramaMethod = settings.panorama.method;
  const strengthDeg = data.export.panorama?.strengthDeg ?? defaultStrengthDeg(panoramaMethod);
  const panoramaColor = settings.panorama.fillColor;
  const legacyColor = data.export.pointCloud?.color === 'gray' ? EXPORT_DEFAULTS.pointCloud.fillColor : 'average';

  const volumes = data.volumes.map((v: ReadVolumeV1): Volume => {
    const panorama: VolumePanorama = { method: v.panorama === 'none' ? 'none' : panoramaMethod, strengthDeg, fillColor: panoramaColor };
    const pointCloud: VolumePointCloud =
      v.pointCloud === 'blurColor'
        ? { method: 'fill', strengthCm: settings.pointCloud.strengthCm, fillColor: legacyColor }
        : { method: v.pointCloud, strengthCm: settings.pointCloud.strengthCm, fillColor: panoramaColor };
    // 向きは horizontal にする(あれば位置を保って値を置き換え、無ければ末尾に足す)。版 1 の知らない項目の vertical は面の検査を通っていないので
    // 垂直として読ませない。plane は知らない項目として残す(§2.22)。
    return { ...v, pointCloud, panorama, orientation: 'horizontal' } as Volume;
  });

  let exportValue: Record<string, unknown> = { ...data.export };
  const pointCloudIn: Record<string, unknown> | undefined = data.export.pointCloud;
  const pointCloudOut: Record<string, unknown> = { ...(pointCloudIn ?? {}) };
  delete pointCloudOut['color'];
  const panoramaFill = data.export.panorama?.fillColor;
  if (panoramaFill !== undefined && pointCloudOut['fillColor'] === undefined) pointCloudOut['fillColor'] = panoramaFill;
  if (Object.keys(pointCloudOut).length > 0) exportValue = { ...exportValue, pointCloud: pointCloudOut };
  else if (pointCloudIn !== undefined) {
    const { pointCloud: _pointCloud, ...without } = exportValue;
    exportValue = without;
  }

  return { ...data, version: 2, volumes, export: exportValue as ProjectExport };
}

/**
 * 版 2 の形を版 3 の形にする。各 2D マスクの panorama に export.panorama の方式・強さ・色を写す(強さは値が無ければ方式ごとの既定で、fill のときも持つ)。
 * 知らない項目の panorama は置き換える。ほかの項目のキーの順と知らない項目、export は保つ。version は 3。
 */
function migrateV2ToV3(data: ReadProjectDataV2): MaskProjectData {
  const settings = resolveExportSettings(data.export);
  const method = settings.panorama.method;
  const panorama: Mask2dPanorama = { method, strengthDeg: data.export.panorama?.strengthDeg ?? defaultStrengthDeg(method), fillColor: settings.panorama.fillColor };
  const masks2d = data.masks2d.map((m): Mask2d => ({ ...m, panorama: { ...panorama } }));
  return { ...data, version: 3, masks2d };
}

/** 版 1・2 の形(zod の検査を通ったもの)を今の版の形にする。 */
export function migrateProject(data: ReadProjectDataV1 | ReadProjectDataV2): { readonly data: MaskProjectData; readonly migration: ProjectMigration } {
  const v2 = data.version === 1 ? migrateV1ToV2(data) : data;
  return { data: migrateV2ToV3(v2), migration: { volumes: data.version === 1 ? data.volumes.length : 0, masks2d: data.masks2d.length } };
}
