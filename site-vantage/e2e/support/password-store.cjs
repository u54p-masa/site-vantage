// 環境 K(機能試験仕様 §2.1)。Playwright の Electron の loader は --password-store=basic を足すので、アプリの読み込みの前に gnome-libsecret へ戻す(試験側だけ。アプリのコードには足さない)。
require('electron').app.commandLine.appendSwitch('password-store', 'gnome-libsecret');
