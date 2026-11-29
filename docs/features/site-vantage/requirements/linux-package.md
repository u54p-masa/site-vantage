<!-- requirements.md のパーツ(§3.28 機能要件、§4.28 非機能要件、§5.28 受入基準、§6.28 制約・前提。いずれも Ubuntu 向けの実行形式)。節番号(§)は通し番号。目次: ../requirements.md -->

### 3.28. Ubuntu 向けの実行形式

開発者は、Windows の exe(§4.3)に加えて、Ubuntu(x64)の PC で動く実行形式を同じリポジトリから作れる。利用者は、受け取った実行形式を Ubuntu の PC に置いて起動し、本書の機能を Windows と同じように使える。

用語:

- AppImage: 1 つのファイルにアプリの全部を詰めた Linux の実行形式。実行の権限を付けてそのまま起動する。
- .deb: Ubuntu のパッケージの形式。`apt` で入れ、アプリのメニューと `site-vantage` のコマンドから起動する。
- サンドボックス: Chromium がレンダラを OS の機能で閉じ込める仕組み。Linux では利用者の名前空間(user namespace)か、管理者の権限を持つ補助のプログラム `chrome-sandbox` を使う。

**REQ-480 AppImage を作る**
開発者は、`npm run package:linux` で Ubuntu 22.04 / 24.04(x64)向けの AppImage を 1 ファイル作れる。
- 作れるのは Linux(x64)の開発の PC(devcontainer)の上だけとし、他の OS で流したら何も作らずに止める。
- 取得するもの(Electron と AppImage・.deb を作る道具)は版を固定し、ハッシュで照合してから使う(Windows の exe と同じ考え方)。
- 作った後に中身を確かめ(§4.28)、外れがあれば `release/` を変えずに止める。
- 対応する総合試験: 未定

**REQ-481 .deb を作る**
開発者は、同じ手順で、同じ中身の .deb も作れる。
- .deb は Ubuntu のパッケージの決まり(依存の宣言・アプリのメニューへの登録・`/opt/site-vantage/` への配置)に従う。
- 対応する総合試験: 未定

**REQ-482 両方の OS の分をまとめて作る**
開発者は、`npm run package:all` で Windows の exe と Ubuntu の AppImage・.deb を続けて作れる。
- 片方が失敗したら止め、終了コードで知らせる。`npm run package:win` の手順と成果物は変えない。
- 対応する総合試験: 未定

**REQ-483 FUSE の無い PC でも起動できる**
利用者は、FUSE 2(Ubuntu の `libfuse2`)を入れていない PC でも、AppImage を起動できる。
- AppImage は FUSE 2 に頼らない起動の部品(静的にリンクした runtime)で作る。
- FUSE が使えない環境(コンテナなど)では、`--appimage-extract-and-run` を付けると一時フォルダへ展開して起動できる。ガイドにこの使い方を書く。
- 対応する総合試験: 未定

**REQ-484 サンドボックスが使えない PC でも起動できる**
利用者は、Ubuntu 24.04 のように利用者の名前空間が制限された PC でも、AppImage を起動できる。
- 起動の前に、サンドボックスを使えるかを確かめ、使えるときは使う。使えないときだけサンドボックスを外して起動し、その旨を標準エラーに出す。
- 利用者が `--no-sandbox` を自分で付けたときはそれに従う。
- .deb は入れるときに Ubuntu の決まり(AppArmor のプロファイルか `chrome-sandbox` の権限)でサンドボックスを使えるようにし、起動の時に外さない。
- 対応する総合試験: 未定

**REQ-485 推論の部品の同梱と導入**
利用者は、Ubuntu の実行形式でも、推論の部品の配布物とガイドを手元に持てる。
- Windows の exe と同じ配布物 `site-vantage-inference-<版>.zip` とガイド `SETUP.md` を同梱する(実行の環境とモデルの重みは同梱しない。REQ-159)。
- Ubuntu では、推論の部品をアプリの外のインストールスクリプト `install.sh` で入れる。アプリの画面からの導入は Windows だけとし、Ubuntu では「この OS では導入できません」を出す。
- ガイドに、Ubuntu での同梱の配布物の取り出し方・要るもの・導入先を書く。
- 対応する総合試験: 未定

**REQ-486 Ubuntu の置き場の決まり**
利用者は、Ubuntu でもその OS の決まりの場所にアプリのデータを持つ。
- 推論の部品の導入先の既定は `${XDG_DATA_HOME:-~/.local/share}/SiteVantage/inference` とする(Windows は今までどおり `%LOCALAPPDATA%\SiteVantage\inference`)。アプリと `install.sh` は同じ既定を使う。
- 設定・キャッシュなどのアプリのデータは Electron の既定(`~/.config/site-vantage/`)に置く。
- 対応する総合試験: 未定

### 4.28. Ubuntu 向けの実行形式の非機能要件

- 大きさ: AppImage と .deb は、それぞれ Windows の exe と同じ上限(既定 250 MiB。`SITE_VANTAGE_PACKAGE_MAX_MB` で替えられる)以下とする。
- 確かめ: 組み立ての後に、Windows の exe と同じ項目(実行ファイルが x64 で照合した Electron と一致・app の置き場・依存を置かない・試験の口が無い・出自の記録・推論の部品)を確かめる。AppImage と .deb の中身が確かめた展開済みフォルダと一致することも確かめる。
- 出自の記録: `build-info.json` の `target` を `linux-x64` にする。
- 署名: AppImage と .deb に署名しない(Windows の exe と同じく未署名)。
- 守り: §4.2 の Electron の守り(コンテキストの分離・レンダラのサンドボックス・CSP・通信先の遮断)は Ubuntu でも同じとする。OS のサンドボックスを外して起動したときも、アプリの側の守りは変えない。

### 5.28. Ubuntu 向けの実行形式の受入基準

| ID | 基準 | 対応する総合試験 |
|---|---|---|
| AC-900 | Linux(x64)の devcontainer で `npm run package:linux` が終了コード 0 で終わり、`release/` に AppImage と .deb が 1 つずつできること。 | 未定 |
| AC-901 | AppImage と .deb がそれぞれ 250 MiB 以下で、確かめの外れが 0 件であること。 | 未定 |
| AC-902 | FUSE の無い環境で、AppImage に `--appimage-extract-and-run` を付けると起動し、窓を開くこと。 | 未定 |
| AC-903 | サンドボックスを使えない環境では、起動の包みが `--no-sandbox` を足してその旨を出し、使える環境では足さないこと。 | 未定 |
| AC-904 | AppImage の中に推論の部品の配布物と `SETUP.md` があり、配布物の中身が manifest のハッシュと一致すること。 | 未定 |
| AC-905 | .deb の制御情報が `site-vantage`・`package.json` の版・`amd64` で、中身が展開済みフォルダと一致すること。 | 未定 |
| AC-906 | Ubuntu で `XDG_DATA_HOME` も `LOCALAPPDATA` も無いとき、推論の部品の導入先が `~/.local/share/SiteVantage/inference` になること。 | 未定 |
| AC-907 | `npm run package:linux` の後でも `npm run package:win` が今までどおり exe を作り、確かめの外れが 0 件であること。 | 未定 |

### 6.28. Ubuntu 向けの実行形式の制約・前提

#### 6.28.1. 前提

- 対象は Ubuntu 22.04 / 24.04 の x64 とする。他の配布(Debian・Fedora など)と arm64 は対象外とする。
- 組み立ては Linux(x64)の上で行う(AppImage と .deb を作る道具は Linux で動く)。Windows の exe は今までどおり同じ devcontainer で作る。
- 開発用のコンテナには FUSE と GPU が無い。起動の確認は展開した形と `--appimage-extract-and-run` で xvfb の上で行い、Ubuntu の実機(FUSE・GPU・AppArmor の制限のある 24.04)での起動は利用者が確かめる。
- 推論の部品の Ubuntu での導入には、NVIDIA のドライバ(GPU を使う形のとき)と `python3-venv`・`curl` が要る。SAM 3.1 の箱からの切り出しの穴埋めには `gcc`・`libc6-dev` も要る(無いときは穴埋めだけが省かれる。機能設計 §14.2.3 の実行時のコンパイル)。

#### 6.28.2. 対象外

- アプリの画面からの推論の部品の導入を Ubuntu で行うこと(後で行う。今は `install.sh`)。
- 自動更新・署名・Snap・Flatpak・rpm の形式。
- 起動の包みで OS の設定(AppArmor のプロファイル・sysctl)を変えること。
