// 起動中の小さな窓(詳細設計 §4.20)。配布物は展開と Electron の起動に時間がかかるので、本体の窓が描けるまでこれを出す。
import type { BrowserWindowConstructorOptions } from 'electron';

const SPLASH_HTML = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>IVION Bundle Editor</title><style>
html,body{height:100%;margin:0;background:#1e1f22;color:#ebecf0;font-family:"Segoe UI","Yu Gothic UI","Meiryo",sans-serif;user-select:none;cursor:default}
body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;box-sizing:border-box;border:1px solid #46484e}
h1{margin:0;font-size:26px;font-weight:500}
p{margin:0;font-size:14px;color:#aaacb4}
i{width:22px;height:22px;border:3px solid #46484e;border-top-color:#ebecf0;border-radius:50%;animation:r 1s linear infinite}
@keyframes r{to{transform:rotate(360deg)}}
</style></head><body><h1>IVION Bundle Editor</h1><i></i><p>起動しています…</p></body></html>`;

/** 読み込む URL(通信の守りが通す data:。詳細設計 §4.25)。 */
export const SPLASH_URL = `data:text/html;charset=utf-8,${encodeURIComponent(SPLASH_HTML)}`;

/** 窓の設定。スクリプトを持たないので preload も Node も渡さない。 */
export function splashOptions(): BrowserWindowConstructorOptions {
  return {
    width: 420,
    height: 200,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    show: true,
    backgroundColor: '#1e1f22',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      spellcheck: false,
      devTools: false,
    },
  };
}
