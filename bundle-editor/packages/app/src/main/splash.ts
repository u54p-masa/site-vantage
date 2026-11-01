// 起動中の小さな窓(詳細設計 §4.20)。見た目はレトログリーンの画面で、スクリプトは持たない。配布物は展開と Electron の起動に時間がかかるので、本体の窓が描けるまでこれを出す。
import type { BrowserWindowConstructorOptions } from 'electron';

const SPLASH_HTML = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>IVION Bundle Editor</title><style>
html,body{height:100%;margin:0;background:#031006;color:#33ff66;font-family:"Consolas","MS Gothic","Courier New",monospace;user-select:none;cursor:default}
body{position:relative;display:flex;flex-direction:column;justify-content:center;gap:16px;box-sizing:border-box;padding:0 32px;border:1px solid #145c28;box-shadow:inset 0 0 60px rgba(0,0,0,.85);text-shadow:0 0 6px rgba(51,255,102,.75);overflow:hidden}
body::after{content:"";position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(to bottom,rgba(0,0,0,0) 0 2px,rgba(0,0,0,.28) 2px 3px)}
h1{margin:0;font-size:28px;font-weight:700;letter-spacing:1px}
p{margin:0;font-size:15px}
i{display:inline-block;width:.6em;height:1em;margin-left:4px;vertical-align:-2px;background:#33ff66;box-shadow:0 0 6px rgba(51,255,102,.75);animation:b 1s steps(1) infinite}
@keyframes b{50%{opacity:0}}
</style></head><body><h1>IVION Bundle Editor</h1><p>&gt; 起動しています…<i></i></p></body></html>`;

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
    backgroundColor: '#031006',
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
