// ファイルダイアログと未保存の確認(詳細設計 §3.9・§4.20)、書き出しの出力先・上書きの確認・閉じるときの中止の確認(§3.14・§4.29)。dialog のメソッドは呼ぶたびにモジュールのオブジェクトから引く
// (機能試験がメインの中で差し替えられるようにするため。§5.18)。
import * as electron from 'electron';
import type { BrowserWindow } from 'electron';
import type { ConfirmKind, ConfirmResult, OverwriteTargets } from '../shared/bridge-api.ts';
import type { BundleKind } from '../shared/summary.ts';
import type { MainStrings } from './strings.ts';

export async function openBundleDialog(win: BrowserWindow, strings: MainStrings): Promise<string | null> {
  const result = await electron.dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [
      { name: strings.t('app.openFilter'), extensions: ['bundle', 'nvd'] },
      { name: strings.t('app.allFilesFilter'), extensions: ['*'] },
    ],
  });
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

export async function openProjectDialog(win: BrowserWindow, strings: MainStrings): Promise<string | null> {
  const result = await electron.dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: strings.t('app.projectFilter'), extensions: ['json'] }],
  });
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

export async function saveProjectDialog(win: BrowserWindow, strings: MainStrings, defaultPath: string): Promise<string | null> {
  const result = await electron.dialog.showSaveDialog(win, {
    defaultPath,
    filters: [{ name: strings.t('app.projectFilter'), extensions: ['json'] }],
  });
  return result.canceled || result.filePath === undefined || result.filePath === '' ? null : result.filePath;
}

const BUTTONS: readonly ConfirmResult[] = ['save', 'discard', 'cancel'];

/** 「保存する / 保存しない / キャンセル」を訊く。 */
export async function confirmUnsaved(win: BrowserWindow, strings: MainStrings, kind: ConfirmKind): Promise<ConfirmResult> {
  const result = await electron.dialog.showMessageBox(win, {
    type: 'question',
    title: strings.t('confirm.title'),
    message: strings.t(`confirm.${kind}`),
    buttons: BUTTONS.map((b) => strings.t(`confirm.${b}`)),
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  return BUTTONS[result.response] ?? 'cancel';
}

/** 書き出しの出力先(保存のファイルダイアログ)。フィルタは入力の種類で決める(既定のパスの拡張子から決めない。§3.21.4)。パスか null。 */
export async function exportOutputDialog(win: BrowserWindow, strings: MainStrings, defaultPath: string, kind: BundleKind): Promise<string | null> {
  const result = await electron.dialog.showSaveDialog(win, {
    defaultPath,
    filters: [
      kind === 'nvd' ? { name: strings.t('app.nvdFilter'), extensions: ['nvd'] } : { name: strings.t('app.bundleFilter'), extensions: ['bundle'] },
      { name: strings.t('app.allFilesFilter'), extensions: ['*'] },
    ],
  });
  return result.canceled || result.filePath === undefined || result.filePath === '' ? null : result.filePath;
}

/** 上書きの確認(既にあるファイルのパスを示す)。上書きのボタンだけ true。 */
export async function exportConfirmOverwrite(win: BrowserWindow, strings: MainStrings, targets: OverwriteTargets): Promise<boolean> {
  const paths = [targets.bundle, targets.report].filter((p): p is string => typeof p === 'string');
  const result = await electron.dialog.showMessageBox(win, {
    type: 'warning',
    title: strings.t('confirm.exportOverwriteTitle'),
    message: strings.t('confirm.exportOverwrite'),
    detail: paths.join('\n'),
    buttons: [strings.t('confirm.overwrite'), strings.t('confirm.cancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return result.response === 0;
}

/** 書き出し中に閉じるときの確認(「中止して閉じる」だけ true)。 */
export async function confirmAbortExport(win: BrowserWindow, strings: MainStrings): Promise<boolean> {
  const result = await electron.dialog.showMessageBox(win, {
    type: 'question',
    title: strings.t('confirm.exportAbortTitle'),
    message: strings.t('confirm.exportAbort'),
    buttons: [strings.t('confirm.abortAndClose'), strings.t('confirm.cancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return result.response === 0;
}
