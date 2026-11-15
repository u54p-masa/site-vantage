---
id: 20261031-bundle-editor-windows-package
type: feature-modify
title: NavVis bundle 編集ツール — Windows 向けの配布物(Node を同梱し、展開して起こすだけで使える)
feature: bundle-editor
target: bundle-editor/packages/app(配布物の作り方と NodeLocator の見つけ方)
status: done
created: 2026-10-31
issue: "2026-10-31 のユーザー指示「Node を別途インストールは厳しいので、同梱できないか？」で起票。要件 §6.1 の「Node を配布物に同梱するかは配布のタスクで決める」の配布のタスク"
interactive: false
upstream_model: opus
flow: spec-first
---

# NavVis bundle 編集ツール — Windows 向けの配布物(改修)

## 1. やりたいこと

利用者の Windows の PC に Node・npm・git を入れずに、配布物を展開して exe を起こすだけで、閲覧・編集・重ね表示・数え上げ・プレビュー・書き出しまで使えるようにする。

- 今は利用者がクローンして `npm ci` からビルドする前提で、Node 22.18 以上が要る(要件 §4 可用性・運用、§6.1)。
- 前提のタスク: [20261029-04-bundle-editor-ui-edit](../done/20261029-04-bundle-editor-ui-edit.md)(Windows の実機の試験はこの配布物で行えるようにする)。

## 2. 補足・制約

### 2.1. 決定事項(2026-10-31。ユーザー指示「可能な限り推奨で続けて」により推奨案で決めた)

1. 配布物は Windows x64 の zip(ポータブル。展開して `bundle-editor.exe` を起こす)。インストーラーとコード署名は作らない(SmartScreen の「詳細情報 → 実行」の案内を添える)。
2. Node は公式の Windows x64 の `node.exe`(22 系の LTS、22.18 以上。版は固定して記録する)を配布物の resources に同梱する。sharp は Electron の外の Node で動かす今の構成(要件 §6.1)を変えない。
3. Electron 自身を Node として使う(`ELECTRON_RUN_AS_NODE`)案は採らない(Linux で sharp と GLib が衝突した構成で、OS によって経路が分かれ、Windows での確かめが実機頼みになるため)。
4. `NodeLocator` の見つけ方を「`BUNDLE_EDITOR_NODE` → 同梱の node → `PATH`」にする(同梱があれば PATH の Node より先に使う)。
5. 配布物には CLI の dist と、Windows x64 用の sharp のバイナリ(`@img/sharp-win32-x64`)を入れる。配布物は devcontainer(Linux)で作れること(Windows の PC でのビルドを要しない)。
6. 配布物の作り方は 1 コマンドのスクリプトにし、出力先・同梱した Node と Electron の版・作った元のコミットを記録する。

### 2.2. 上流で決めること

上流での決定(2026-10-31。`interactive: false` と「可能な限り推奨で続けて」により推奨案で決めた):

- **変更(2026-10-31 ユーザー指示「Node を別途入れずに、単純に exe 1 本の形にしたい」)**: 配布物は zip ではなく自己展開の exe 1 本(ポータブル。起動のたびに一時フォルダへ展開)。組み立ては electron-builder の portable ターゲット(NSIS。開発用の依存として足す)で、wine が要らないよう exe の版の情報・アイコンの書き換えと署名はしない。以下の「zip」「新しい依存を足さない」はこの変更で置き換わる。
- 道具: 新しい依存(electron-builder・@electron/packager)を足さず、自前のスクリプト 1 本で組み立てる。公式の Electron の win32-x64 の zip と Node の win-x64 の zip を取得し、公式の SHASUMS256 で照合してから使う。取得物は gitignore したキャッシュに置いて再利用する。exe の名前は `bundle-editor.exe` に替えるが、アイコンと版の情報は書き換えない(書き換えは wine が要るため。後で要れば別タスク)。
- 置き方: アプリ・CLI・core の dist と本番の依存(Windows x64 用の sharp を含む)を resources の下に asar にせず置き、Node は resources の下の決まった場所に置く。Linux 用の sharp のバイナリは入れない。
- 見つけ方: `NodeLocator` は `BUNDLE_EDITOR_NODE` → 配布物に同梱の Node(パッケージとして起こしたときだけ)→ `PATH` の順。同梱の Node も 22.18 以上の確かめを通す。CLI の入口も配布物の中のものを使う。
- 出力: `bundle-editor/release/` に `bundle-editor-<版>-win-x64.zip` を作り、zip の中に出自(コミット・作業ツリーの汚れ・Electron と Node の版・作った日時)を書いたファイルを入れる。`release/` は gitignore。大きさの目安は zip で 250 MB 以下。
- 確かめの切り分け: devcontainer では zip の構成・照合・版の記録・exe と node.exe が Windows x64 の実行形式であること・sharp が Windows x64 用だけであることを見る。展開して起こし、Node の無い PC で重ね表示・数え上げ・プレビュー・書き出しが動くことは Windows の実機で利用者が見る。
- 要件の書き換え: 「利用者の PC の Node 22.18 以上が要る」を「配布物から起こすときは要らない(同梱の Node を使う)。ソースから起こすときは 22.18 以上が要る」にする。§2.2 の後続タスクの行は Windows を外し、macOS・Linux の配布だけを残す。新しい要件 REQ-36・受入基準 AC-34 を足す。

- 配布物を作る道具(electron-builder の zip ターゲット か、自前のスクリプトでの組み立て)。
- node.exe の取得と検証(公式の SHASUMS256 での照合、取得物の置き場とキャッシュ)。
- 配布物の大きさの目安と、devcontainer で確かめられる範囲(構成・ファイルの有無・版の記録)と Windows の実機でしか確かめられない範囲の切り分け。
- 要件 §4・§6.1 の「利用者の PC の Node 22.18 以上が要る」の書き換え(配布物では不要、ソースから動かすときは要る)。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 要件定義の差分 清書(`requirements.md`)(壁打ちは `interactive: false` のため省き、§2.2 の決定を確定事項として渡す)
- [x] 2. 機能設計の差分 清書(`functional-design.md`)
- [x] 3. 上流レビュー(feature-modify のため Codex に出さない。Codex のレビューゲートは実施しない方針(2026-09-07))
- [x] 4. 詳細設計 + 単体試験仕様の差分 作成(`detailed-design.md` / `test-unit.md`)
- [x] 5. 総合試験仕様の差分 作成(`test-system.yml` + `.md`)
- [x] 6. 機能試験仕様の差分 作成(`test-functional.md`)
- [x] 7. 実装
- [x] 8. 単体試験 実施・デバッグ
- [x] 9. 機能試験 実施・デバッグ(devcontainer で確かめられる範囲)
- [x] 10. 総合試験 実施・デバッグ(Windows の実機で展開して起こす確認は利用者が行う)

> 試験仕様は**このタスク内で必ず書き終える**(実装だけで完了にしない)。

## 4. 記録(進行に応じて追記)

- 試験仕様の順序(`flow`)と選んだ理由: spec-first(配布物の構成は事前に決めきれ、操作感の論点が無い)
- 作成/更新したドキュメント: `requirements.md`(§2.1・§2.2・REQ-36・§4 可用性・運用・AC-34・§6.1)、`functional-design/01-02-architecture-cli.md`(§1.1・§1.4・§1.5・§1.6 新設)・`02-app-ui.md` §2.6・`05-app-edit-ui.md` §2.27・`06-app-edit-flow.md` §4.26・§4.27・`04-05-sequence-mapping.md` §5、`detailed-design/09-package.md`(新設)・`08-app-edit.md` §4.29・`06-07-mapping-constraints.md`、`test-system/package.yml`(新設)・`test-functional/package.yml`(新設)・`test-unit/app-package.yml`(新設)ほか試験仕様の索引。
- 主な実装(ファイル・コミット): c3e4f0c97(組み立ての `scripts/package-win.ts`・`scripts/package/`・NodeLocator の 3 段・appInfo と開く前のビューの版・辞書・README・.angular/cache の追跡外し)、911dde57c(依存を expectedPackages の集合だけ写す。tslib を落とす)、aab7f8fa2・9b24821b5(単体試験の補い)。配布物は `bundle-editor/release/bundle-editor-0.1.0-win-x64.exe`(134,302,160 バイト、911dde57c・dirty false、Electron 44.7.2・Node 22.23.4)。
- **実施記録**
  - 単体 / 機能 / 総合: 単体は全体 493 pass(1158 本)、scripts/package の分岐 97.70%(初回 82.57% で未達 → UT-W215〜W219 で解消)。機能は FT-117〜FT-123 pass・FT-124〜FT-126 blocked(Windows の実機)。総合は ST-51・52・54・S8・O15 pass(ST-51・54 は初回 fail、期待が Electron 同梱の default_app.asar と electron-builder の elevate.exe(x86)を考えていなかったので試験仕様を直して再実施)・ST-53・P18・S9・O16 blocked(Windows の実機)。試験実行者はすべて既定(sonnet)。
  - 実施しなかった範囲とその理由: Windows の実機で利用者が行うケース(FT-124〜FT-126、ST-53・ST-P18・ST-S9・ST-O16)。実施には、Node の入っていない Windows x64 の PC(か Windows サンドボックス)に release/ の exe とサンプル bundle を写すことが要る。未確認の要件は REQ-36・AC-34 の実機での通し・起動時間・オフライン・SmartScreen と展開先の消去。
  - 不具合と対処: 組み立ての実物で 7za の実行権限なし・7z の -slt にフォルダの欄なし・失敗時の終了コード 0・npm ci が入れる tslib の 4 件を見つけて直した(詳細設計 09 へ書き戻し済み)。単体の間欠失敗は負荷の下での打ち切り(UT-307・UT-283 が 5 秒を超える)で、その 2 本にだけ 30 秒を与えた。負荷の下で 4 秒台に達する試験が他に 5 本あり、vitest の testTimeout を全体で上げるかは別途判断。
- 積み残し・派生タスク: Windows の実機の試験(上記)。exe のアイコンと版の情報の書き換え(wine が要る)、macOS・Linux の配布物、vitest の testTimeout の全体の見直しは未起票。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): UT 36 件、FT-117〜123、ST-51・52・54・S8・O15 pass。Windows 実機の FT-124〜126・ST-53・P18・S9・O16 は利用者が exe で OK と報告(2026-11-02・11-03)したが、読み取りと時間の実測が未受領なので blocked のまま。
