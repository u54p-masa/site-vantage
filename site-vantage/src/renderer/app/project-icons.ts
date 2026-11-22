// プロジェクトエクスプローラーの行のボタンと「⋮」のメニューの絵(詳細設計 §63.7.3、機能設計 §63.3.2・§63.3.4)。24 × 24 の線画で、各要素が 1 本の path の d。
// 各機能の一覧と同じ絵(目・斜線の目・除去 ON / OFF・鉛筆・ごみ箱)はスペースクリアの区画の表(HIDE_VOLUME_ICONS)から同じ値を使い、ロック / アンロックは
// 3D モデルの区画の絵(model3d-ui.ts)と同じ形を写す。本機能だけの絵(ジャンプの標的・再現・開く・フォルダを作る・今の視点を足す・取り込み先にする・
// 上へ・下へ・外す)は mmview2 の project-explorer-icons.ts の図形データを写す(円は circlePath で path にする)。
import type { ProjectIconName } from '../services/project-row-ops.ts';
import { HIDE_VOLUME_ICONS } from './hide-volume-ui.ts';
import { circlePath, rectPath } from './model3d/model3d-ui.ts';

const FOLDER = 'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18Z';
const LOCK_BODY = rectPath(5, 11, 14, 9, 1.5);

export const PROJECT_ICONS: Readonly<Record<ProjectIconName, readonly string[]>> = {
  eye: HIDE_VOLUME_ICONS.eye,
  eyeOff: HIDE_VOLUME_ICONS.eyeOff,
  hideOn: HIDE_VOLUME_ICONS.hideOn,
  hideOff: HIDE_VOLUME_ICONS.hideOff,
  edit: HIDE_VOLUME_ICONS.edit,
  remove: HIDE_VOLUME_ICONS.trash,
  addItems: HIDE_VOLUME_ICONS.add,
  // 3D モデルの区画の行のロック / アンロック(model3d-ui.ts の lock・unlock と同じ形)
  lock: [LOCK_BODY, 'M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11'],
  unlock: [LOCK_BODY, 'M8.5 11V7.5a3.5 3.5 0 0 1 6.8-1.2'],
  // mmview2 PEXP_GO_TO_ICON(標的)
  jump: [circlePath(12, 12, 6.5), circlePath(12, 12, 1.6), 'M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4'],
  // mmview2 PEXP_RESTORE_ICON(再生の三角)
  restore: ['M8 5.5v13l10-6.5Z'],
  // mmview2 PEXP_OPEN_POI_ICON(枠から外へ向かう矢印)
  open: ['M14 4h6v6M20 4l-8.5 8.5M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  // mmview2 PEXP_ADD_FOLDER_ICON(フォルダに +)
  addFolder: [FOLDER, 'M12 11v6M9 14h6'],
  // ビュープリセットのしおり(mmview2 PEXP_KIND_VIEW_PRESET_ICON の手前の 1 枚)に +
  addView: ['M6 7h8a1 1 0 0 1 1 1v13l-5-3.5L5 21V8a1 1 0 0 1 1-1Z', 'M17 3v6M14 6h6'],
  // mmview2 PEXP_SET_TARGET_ICON(受け取り箱)
  setIntake: ['M4 13.5V19a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5.5', 'M4 13.5h4.5l1.5 2.5h4l1.5-2.5H20', 'M12 3.5v8M8.5 8 12 11.5 15.5 8'],
  up: ['M12 19V5M6 11l6-6 6 6'],
  down: ['M12 5v14M6 13l6 6 6-6'],
  // mmview2 PEXP_UNLINK_ICON(鎖を切った形)
  unlink: ['M17.5 12.5l2-2a3.9 3.9 0 0 0-5.5-5.5l-2 2', 'M6.5 11.5l-2 2a3.9 3.9 0 0 0 5.5 5.5l2-2', 'M8 3v3M3 8h3M16 21v-3M21 16h-3'],
};
