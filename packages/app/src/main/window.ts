// ウィンドウと webContents・session の守り(詳細設計 §1.2、機能設計 §1.4)。
import type { BrowserWindowConstructorOptions, Session, WebContents } from 'electron';
import { APP_BASE_URL } from './app-protocol.ts';

/** テーマの --app-bg と同じ値(詳細設計 §5.9)。単体試験が _tokens.scss と突き合わせる。 */
export const APP_BG = { light: '#fff', dark: '#0d1117' } as const;

/** ウィンドウの設定。devTools は開発の条件のときだけ。backgroundColor は起動時に解決したテーマの地の色(機能設計 §2.11)。 */
export function windowOptions(preloadPath: string, devTools: boolean, backgroundColor: string): BrowserWindowConstructorOptions {
  return {
    width: 1600,
    height: 1000,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      spellcheck: false,
      devTools,
    },
  };
}

/** ページの移動・リダイレクト・webview を止め、新しい窓は開かせない。 */
export function hardenWebContents(contents: WebContents): void {
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.on('will-redirect', (event) => event.preventDefault());
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

/**
 * 権限の要求は断り、確認は偽を返す。スペルチェックの辞書の取得先を app://site-vantage/ に向ける。
 * セッションのスペルチェックは設定と関係なく ready の直後に既定の言語の辞書を Google のサーバから取りに行き、その要求は webRequest に掛からない。
 * ready の後、ウィンドウを作る前に同期で呼ぶこと。
 */
export function hardenSession(session: Session): void {
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.setSpellCheckerDictionaryDownloadURL(APP_BASE_URL);
}
