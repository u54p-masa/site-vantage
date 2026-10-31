// 前の形のプロジェクトファイルの読み替え(詳細設計 §2.6・機能設計 §3.8.1)。検査の後に毎回当てる純関数。
// 点群への処理が cut / blurColor の 2 つで、blurColor の色を export.pointCloud.color(average・gray)で決めていた形を、
// 見た目を変えずに今の形(cut / blur / mosaic / fill と export.panorama.fillColor)へ読み替える。
// 書き換えは値の置き換えと項目の削除・末尾への追加だけで、ほかの項目のキーの順と知らない項目を保つ。
import type { MaskProjectData, ProjectExport, ReadProjectData, ReadVolume, Volume } from './schema.ts';

/** 読み替えの結果(読み替えたボリュームが 1 つ以上あったとき)。 */
export interface ProjectMigration {
  /** 読み替えたボリューム(前の形の blurColor)の数。 */
  readonly volumes: number;
  /** パノラマの塗りつぶしの色が灰色から平均色に変わったか(前の形の method が fill で、fillColor を average にしたとき)。 */
  readonly panoramaFill: boolean;
}

/**
 * 読む形(zod の出力)を今の形にする。blurColor のボリュームは fill にし、export.pointCloud.color が gray でなければ(average か無い)
 * fillColor が無いときだけ average にする。export.pointCloud.color はいつも消し、export.pointCloud が空になれば枠ごと消す。
 * 読み替えたボリュームが無ければ migration は null(color を消すだけ)。
 */
export function migrateProject(data: ReadProjectData): { readonly data: MaskProjectData; readonly migration: ProjectMigration | null } {
  const legacy = data.volumes.filter((v) => v.pointCloud === 'blurColor').length;
  const color = data.export.pointCloud?.color;
  if (legacy === 0 && (data.export.pointCloud === undefined || !('color' in data.export.pointCloud))) {
    return { data: data as MaskProjectData, migration: null };
  }

  let exportValue: Record<string, unknown> = { ...data.export };
  let panoramaFill = false;
  if (legacy > 0 && color !== 'gray' && data.export.panorama?.fillColor === undefined) {
    // fillColor は export.panorama の末尾に足し、export.panorama が無ければ export の末尾に作る。
    const panorama = { ...(data.export.panorama ?? {}), fillColor: 'average' };
    exportValue = { ...exportValue, panorama };
    panoramaFill = data.export.panorama?.method === 'fill';
  }
  if (data.export.pointCloud !== undefined && 'color' in data.export.pointCloud) {
    const { color: _color, ...rest } = data.export.pointCloud;
    if (Object.keys(rest).length === 0) {
      const { pointCloud: _pointCloud, ...without } = exportValue;
      exportValue = without;
    } else {
      exportValue = { ...exportValue, pointCloud: rest };
    }
  }

  const volumes = data.volumes.map((v: ReadVolume): Volume => (v.pointCloud === 'blurColor' ? ({ ...v, pointCloud: 'fill' } as Volume) : (v as Volume)));
  const migrated: MaskProjectData = { ...data, volumes, export: exportValue as ProjectExport };
  return { data: migrated, migration: legacy === 0 ? null : { volumes: legacy, panoramaFill } };
}
