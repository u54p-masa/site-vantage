// ウィンドウと webContents・session の守り(詳細設計 §4.20・§4.25)と、閉じる前の確認。
import type { BrowserWindowConstructorOptions, Session, WebContents } from 'electron';
import type { ConfirmResult } from '../shared/bridge-api.ts';
import { APP_BASE_URL } from './app-protocol.ts';

/** ウィンドウの設定。devTools は開発の条件のときだけ。 */
export function windowOptions(preloadPath: string, devTools: boolean): BrowserWindowConstructorOptions {
  return {
    width: 1600,
    height: 1000,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#1e1f22',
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
 * 権限の要求は断り、確認は偽を返す。スペルチェックの辞書の取得先を app://bundle-editor/ に向ける(詳細設計 §4.25)。
 * セッションのスペルチェックは webPreferences.spellcheck や setSpellCheckerEnabled(false) と関係なく ready の直後に既定の言語の辞書を
 * Google のサーバから取りに行き、その要求は webRequest に掛からない。取得先を app:// にすると外へ出ずに失敗し、再試行もしない。
 * ready の後、ウィンドウを作る前に同期で呼ぶこと(取得はそれより後の非同期の仕事で始まる)。
 */
export function hardenSession(session: Session): void {
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.setSpellCheckerDictionaryDownloadURL(APP_BASE_URL);
}

/** レンダラが保存に応えるのを待つ時間。 */
export const SAVE_BEFORE_CLOSE_TIMEOUT_MS = 30_000;

/** 書き出しの口(閉じる・アプリの終了で使う。ExportHost が満たす)。 */
export interface ExportControl {
  readonly busy: boolean;
  abort(): void;
  /** 無しに戻る(後片付けまで終える)のを待つ。 */
  whenIdle(): Promise<void>;
}

export interface CloseGuardDeps {
  confirm(): Promise<ConfirmResult>;
  /** レンダラに保存させ、成否を返す(応えなければ偽)。 */
  requestSave(): Promise<boolean>;
  close(): void;
  /** 書き出し(無ければ書き出しを訊かない)。 */
  readonly exporter?: ExportControl;
  /** 「書き出しを中止して閉じますか」(中止して閉じるを選べば真)。 */
  confirmAbortExport?(): Promise<boolean>;
}

/**
 * 閉じる確認: 書き出し中なら先に「書き出しを中止して閉じますか」を訊き、中止を選べば書き出しが無しに戻ってから進む(詳細設計 §4.29)。
 * 未保存の印が立っていれば止めて確認を出す。「保存する」は成功のときだけ閉じる。
 */
export class CloseGuard {
  readonly #deps: CloseGuardDeps;
  dirty = false;
  #allow = false;
  #busy = false;

  constructor(deps: CloseGuardDeps) {
    this.#deps = deps;
  }

  /** close の受け手。閉じてよければ何もしない。 */
  onClose(event: { preventDefault(): void }): void {
    if (this.#allow || (!this.dirty && this.#deps.exporter?.busy !== true)) return;
    event.preventDefault();
    if (this.#busy) return;
    this.#busy = true;
    void this.#ask().finally(() => {
      this.#busy = false;
    });
  }

  async #ask(): Promise<void> {
    const exporter = this.#deps.exporter;
    if (exporter?.busy === true) {
      if (!(await (this.#deps.confirmAbortExport?.() ?? Promise.resolve(false)))) return;
      exporter.abort();
      await exporter.whenIdle();
    }
    if (!this.dirty) {
      this.#allow = true;
      this.#deps.close();
      return;
    }
    const answer = await this.#deps.confirm();
    if (answer === 'cancel') return;
    if (answer === 'save' && !(await this.#deps.requestSave())) return;
    this.#allow = true;
    this.#deps.close();
  }
}

/** 要求の番号で対にした応答を待つ(時間切れは偽)。 */
export class SaveRequests {
  #next = 1;
  readonly #waiting = new Map<number, (ok: boolean) => void>();

  request(send: (requestId: number) => void, timeoutMs = SAVE_BEFORE_CLOSE_TIMEOUT_MS): Promise<boolean> {
    const id = this.#next++;
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        resolve(false);
      }, timeoutMs);
      this.#waiting.set(id, (ok) => {
        clearTimeout(timer);
        resolve(ok);
      });
      send(id);
    });
  }

  settle(id: number, ok: boolean): void {
    const fn = this.#waiting.get(id);
    this.#waiting.delete(id);
    fn?.(ok);
  }
}

export interface QuitGuardDeps {
  /** 書き出し(書き出し中なら中止して後片付けを終えてから進める)。 */
  readonly exporter: ExportControl;
  /** 読み取りプロセスを全部止める。 */
  stopReaders(): Promise<void>;
  quit(): void;
}

/** アプリの終了(before-quit): 書き出しを中止して後片付けを終え、読み取りプロセスを止めてから終了を進める(詳細設計 §4.29)。 */
export class QuitGuard {
  readonly #deps: QuitGuardDeps;
  #quitting = false;

  constructor(deps: QuitGuardDeps) {
    this.#deps = deps;
  }

  onBeforeQuit(event: { preventDefault(): void }): void {
    if (this.#quitting) return;
    event.preventDefault();
    this.#quitting = true;
    void (async () => {
      try {
        if (this.#deps.exporter.busy) {
          this.#deps.exporter.abort();
          await this.#deps.exporter.whenIdle();
        }
        await this.#deps.stopReaders();
      } finally {
        this.#deps.quit();
      }
    })();
  }
}
