// ファイルダイアログと未保存の確認(詳細設計 §3.9・§4.20)。dialog のメソッドは呼ぶたびにモジュールのオブジェクトから引く
// (機能試験がメインの中で差し替えられるようにするため。§5.18)。
import * as electron from 'electron';
import type { BrowserWindow } from 'electron';
import type { ConfirmKind, ConfirmResult } from '../shared/bridge-api.ts';
import type { MainStrings } from './strings.ts';

export async function openBundleDialog(win: BrowserWindow, strings: MainStrings): Promise<string | null> {
  const result = await electron.dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [
      { name: strings.t('app.bundleFilter'), extensions: ['bundle'] },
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
