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
/* 壊れかけのモニタ: 止まらず揺れ続ける。文字の横ずれ、色のずれた写し、走る帯、ちらつき。光の明滅は強くしすぎない。 */
main{position:relative;display:flex;flex-direction:column;gap:16px;animation:j .37s steps(1) infinite}
h1{position:relative;animation:w .19s steps(1) infinite}
h1::before,h1::after{content:"IVION Bundle Editor";position:absolute;left:0;top:0;white-space:nowrap}
h1::before{color:#ff3050;mix-blend-mode:screen;animation:r .29s steps(1) infinite}
h1::after{color:#3ca0ff;mix-blend-mode:screen;animation:c .23s steps(1) infinite}
p{animation:w .31s steps(1) infinite reverse}
body{animation:f .11s steps(1) infinite}
body::before{content:"";position:absolute;left:0;right:0;top:-30px;height:30px;pointer-events:none;background:linear-gradient(to bottom,rgba(51,255,102,0),rgba(51,255,102,.28),rgba(51,255,102,0));animation:s .9s linear infinite}
u{position:absolute;left:0;right:0;height:3px;background:rgba(51,255,102,.35);pointer-events:none;animation:n .17s steps(1) infinite}
@keyframes f{0%{background-color:#031006}25%{background-color:#051a0b}50%{background-color:#020c05}75%{background-color:#04140a}}
@keyframes j{0%{transform:translate(0,0);opacity:1}14%{transform:translate(-2px,0) skewX(-2deg);opacity:.86}28%{transform:translate(3px,1px);opacity:1}42%{transform:translate(-1px,-1px) skewX(3deg);opacity:.92}57%{transform:translate(5px,0);opacity:.78}71%{transform:translate(-4px,1px) skewX(-3deg);opacity:1}85%{transform:translate(1px,0);opacity:.9}}
@keyframes w{0%{transform:translateX(0)}20%{transform:translateX(2px)}40%{transform:translateX(-3px)}60%{transform:translateX(1px)}80%{transform:translateX(-1px)}}
@keyframes r{0%{transform:translateX(-3px);clip-path:inset(0 0 62% 0)}20%{transform:translateX(5px);clip-path:inset(40% 0 20% 0)}40%{transform:translateX(-7px);clip-path:inset(70% 0 0 0)}60%{transform:translateX(3px);clip-path:inset(10% 0 55% 0)}80%{transform:translateX(-4px);clip-path:inset(0)}}
@keyframes c{0%{transform:translateX(4px);clip-path:inset(55% 0 0 0)}25%{transform:translateX(-5px);clip-path:inset(0 0 70% 0)}50%{transform:translateX(7px);clip-path:inset(30% 0 35% 0)}75%{transform:translateX(-3px);clip-path:inset(0)}}
@keyframes s{to{top:100%}}
@keyframes n{0%{top:12%}20%{top:71%;height:2px}40%{top:38%;height:5px}60%{top:90%;height:1px}80%{top:55%;height:3px}}
</style></head><body><u></u><main><h1>IVION Bundle Editor</h1><p>&gt; 起動しています…<i></i></p></main></body></html>`;

/** 起動中の窓を出しておく最短の時間(ms)。 */
export const SPLASH_MIN_MS = 3000;

/** 本体を見せる前に、乱れを止めて綺麗に見せる時間(ms)。 */
export const SPLASH_CALM_MS = 1000;

/** 最後に綺麗に見せるための CSS(窓の中にスクリプトを持たないので main から差し込む)。 */
export const SPLASH_CALM_CSS = `*,*::before,*::after{animation:none!important}body::before,body::after,h1::before,h1::after,u{display:none!important}body{background:#031006!important}main,h1,p{transform:none!important;opacity:1!important}`;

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
