// 書き出しの CLI が自分で片付けられなかったとき(kill・異常終了)の後片付け(詳細設計 §73.8。bundle-editor の export-cleanup.ts を移したもの)。
// 規則は CLI の removeLeftoversSync(2 度目の SIGINT の同期の後片付け)と同じで、main は CLI を import しないので値で持つ。
// 食い違いは export-cleanup.test.ts が同じ配置に両方を当てて見る。
import { rmSync, readdirSync, type Dirent } from 'node:fs';
import { dirname, join } from 'node:path';

/** CLI の作業領域の名前の頭(core の WORK_DIR_PREFIX)。 */
export const CLI_WORK_DIR_PREFIX = 'bundle-editor-';
/** 出力の一時ファイルの名前 .<出力名>.<pid>-<乱数>.partial(core の tempSiblingPath の形)から pid を取る(CLI の PARTIAL_NAME と同じ。試験が突き合わせる)。 */
export const PARTIAL_NAME = /^\..+\.([0-9]+)-[^.]+\.partial$/;

/** dirs の直下から、名前に pid を持つ .partial のファイルと bundle-editor-<pid>- で始まるフォルダを消す。消せないものは飛ばす。 */
export function removeExportLeftovers(dirs: readonly string[], pid: number): void {
  const workPrefix = `${CLI_WORK_DIR_PREFIX}${pid}-`;
  for (const dir of new Set(dirs)) {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const isWorkDir = entry.isDirectory() && entry.name.startsWith(workPrefix);
      const isPartial = entry.isFile() && PARTIAL_NAME.exec(entry.name)?.[1] === String(pid);
      if (!isWorkDir && !isPartial) continue;
      try {
        rmSync(join(dir, entry.name), { recursive: true, force: true });
      } catch {
        // 消せないものは残す。
      }
    }
  }
}

export interface ExportCleanupTarget {
  /** 出力の親フォルダ。 */
  readonly outputDir: string;
  /** OS の一時フォルダ(CLI の作業領域の親。アプリは --work-dir を渡さない)。 */
  readonly tmpDir: string;
  /** spawn の時点で控えた CLI の pid。 */
  readonly pid: number;
  /** renamed の行で知らされたパス(改名の後なので、この書き出しが置いたもの)。 */
  readonly renamed: readonly string[];
}

/** 後片付け: 一時ファイルと作業領域を消し、続けて renamed のパスを消す。 */
export function cleanupExport(target: ExportCleanupTarget): void {
  removeExportLeftovers([target.outputDir, target.tmpDir], target.pid);
  for (const path of target.renamed) {
    try {
      rmSync(path, { force: true });
    } catch {
      // 消せないものは残す。
    }
  }
}

/** 出力の親フォルダ。 */
export const outputDirOf = (output: string): string => dirname(output);
