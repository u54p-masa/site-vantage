// 起動中の小さな窓(詳細設計 §4.20)。見た目は壊れかけのレトログリーンの画面で、動きは CSS だけで付け、スクリプトは持たない。配布物は展開と Electron の起動に時間がかかるので、本体の窓が描けるまでこれを出す。
import type { BrowserWindowConstructorOptions } from 'electron';

const SPLASH_HTML = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>IVION Bundle Editor</title><style>
html,body{height:100%;margin:0;background:#031006;color:#33ff66;font-family:"Consolas","MS Gothic","Courier New",monospace;user-select:none;cursor:default}
body{position:relative;display:flex;flex-direction:column;justify-content:center;gap:16px;box-sizing:border-box;padding:0 32px;border:1px solid #145c28;box-shadow:inset 0 0 60px rgba(0,0,0,.85);text-shadow:0 0 6px rgba(51,255,102,.75);overflow:hidden}
body::after{content:"";position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(to bottom,rgba(0,0,0,0) 0 2px,rgba(0,0,0,.28) 2px 3px)}
h1{margin:0;font-size:28px;font-weight:700;letter-spacing:1px}
p{margin:0;font-size:15px}
i{display:inline-block;width:.6em;height:1em;margin-left:4px;vertical-align:-2px;background:#33ff66;box-shadow:0 0 6px rgba(51,255,102,.75);animation:b 1s steps(1) infinite}
@keyframes b{50%{opacity:0}}
/* 壊れかけのモニタ: 画面のちらつき・文字の横ずれと色ずれ・流れる帯。光の点滅は強くしすぎない。 */
main{display:flex;flex-direction:column;gap:16px;animation:j 2.3s steps(1) infinite}
h1{animation:g 1.7s steps(1) infinite}
body::before{content:"";position:absolute;left:0;right:0;top:-40px;height:40px;pointer-events:none;background:linear-gradient(to bottom,rgba(51,255,102,0),rgba(51,255,102,.16),rgba(51,255,102,0));animation:s 2.9s linear infinite}
body{animation:f .23s steps(1) infinite}
@keyframes f{0%{background-color:#031006}33%{background-color:#04160a}66%{background-color:#020c05}}
@keyframes j{0%,100%{transform:none;opacity:1}7%{transform:translateX(-3px) skewX(-4deg);opacity:.8}9%{transform:translateX(4px);opacity:1}11%{transform:none}46%{transform:translateX(2px);opacity:.88}48%{transform:translateX(-5px) skewX(5deg)}50%{transform:none;opacity:1}81%{transform:translateY(1px) translateX(-2px);opacity:.75}83%{transform:none;opacity:1}}
@keyframes g{0%,100%{text-shadow:0 0 6px rgba(51,255,102,.75);clip-path:none}12%{text-shadow:-3px 0 rgba(255,40,80,.55),3px 0 rgba(60,160,255,.55);clip-path:polygon(0 0,100% 0,100% 38%,97% 38%,97% 58%,100% 58%,100% 100%,0 100%)}15%{text-shadow:0 0 6px rgba(51,255,102,.75);clip-path:none}58%{text-shadow:4px 0 rgba(255,40,80,.5),-4px 0 rgba(60,160,255,.5)}61%{text-shadow:0 0 6px rgba(51,255,102,.75)}}
@keyframes s{to{top:100%}}
@media (prefers-reduced-motion:reduce){main,h1,body,body::before{animation:none}}
</style></head><body><main><h1>IVION Bundle Editor</h1><p>&gt; 起動しています…<i></i></p></main></body></html>`;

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
