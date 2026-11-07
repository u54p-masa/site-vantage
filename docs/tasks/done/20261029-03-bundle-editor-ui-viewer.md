---
id: 20261029-03-bundle-editor-ui-viewer
type: feature-modify
title: NavVis bundle 編集ツール — UI の器と閲覧(Electron + Angular + three.js。IVION 同等のウォークスルー・ロケーションマーカー・2D 地図・点群/パノラマ切替)
feature: bundle-editor
target: bundle-editor/packages/app(Electron のメインとレンダラ。Angular + three.js)
status: done
created: 2026-10-29
issue: "2026-10-29 のユーザー指示で起票。20261029-01-bundle-editor-core の後続(読み取りの API に依存)。20261029-02 とは並行できる"
interactive: true
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — UI の器と閲覧(改修)

## 1. やりたいこと

デスクトップアプリの器(Electron)を作り、bundle を開いて**IVION とほぼ同じ見え方・歩き方**で中を見て回れるようにする。編集(マスクの配置)は次タスク。

- 壁打ちの結論と UI 案は [idea-navvis-bundle-editor.md](../../idea-navvis-bundle-editor.md) §6(構成)・§7(UI 案。図 `docs/diagrams/idea-navvis-bundle-editor/ui-pano.png`・`ui-cloud.png`)。
- 前提のタスク: [20261029-01-bundle-editor-core](../done/20261029-01-bundle-editor-core.md)。

## 2. 補足・制約

### 2.1. 決定事項(2026-10-29 ユーザー指示)

1. Electron + Angular + three.js。レンダラは Angular、重い読み取りと加工はメイン側(Node)か Worker で行い、UI は進捗だけを受ける。
2. 中央のビューは IVION 同等にする。IVION のビューアはサーバ無しでは動かないので埋め込めず、同じ操作モデルを three.js で再現する。
   - 各データセットの `alignment.json` の `site_transform` でパノラマの姿勢と点群をサイト座標へ変換し、全データセットを 1 つのシーンに載せる。隣の地点はデータセットを問わず距離で選ぶ。
   - 3D ビューに全パノラマの `footprint` をロケーションマーカー(円盤)で出し、クリックで飛ぶ。パノラマ表示中は近い地点だけを出し、深度で壁の向こうを隠す。点群表示中は全地点を出す。
   - 2D 地図: `maps/map.2cm.png` と yaml をサイト座標へ置いて合成し、`site_model.json` の階で切り替える。地図上のマーカーのクリックでジャンプ。今の地点と向きを扇で出す。
   - 点群とパノラマを切り替える。点群表示のままマーカーをクリックしてパノラマへ入れる。地点間の遷移はクロスフェード(深度を使った IVION の遷移は後段)。
3. パノラマは正距円筒タイル型を球に、キューブ型を 6 面に貼る。1024 px の段を表示し、読み込み中は低い段から差し替える。
4. 点群は mmview2 の `PotreeHierarchyReader` と morton 復号を写し、カメラに近いノードから読む簡単な LOD を自作する(Potree ライブラリは使わない)。表示点数の上限を持つ。
5. 画面構成は UI 案のとおり(上: 開く/保存/書き出し・モード切替、左: データセットとパノラマの一覧、中央: ビュー、右: マスクの一覧と属性(本タスクでは空)、下: 2D 地図と状態)。日本語のみだが辞書の仕組みは持つ。

### 2.2. 上流で決めること

- Electron のプロセス境界(レンダラから core をどう呼ぶか。IPC か Worker か)とファイルダイアログ。
- 球とキューブ面の貼り方、カメラ操作(パノラマ: 見回し、点群: 軌道・パン・ズーム)、マーカーの大きさと距離の閾値。
- 2D 地図の合成(データセットごとの占有図の回転と重なり)と階の判定。
- E2E の流し方(devcontainer の Xvfb で Playwright の Electron ドライバ。`docs/testing/README.md` の方針に沿うか、本機能の `test-functional.md` に前提として書く)。
- コンテナで判断できないものの分担(2026-10-29 合意): devcontainer は `xvfb-run` の仮想ディスプレイと Electron の依存ライブラリがあり、自動試験(起動・操作・スクリーンショット)は回せる。ただし WebGL は GPU 無しのソフトウェア描画になるので、歩き回りの滑らかさ・大きな点群の表示性能・見た目と操作感は測れない。これらは実物レビューと総合試験で、利用者が Windows の実機で確かめる前提にする。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 【対話】要件定義の差分の壁打ち → 清書 → 承認(`requirements.md`)
- [x] 2. 【対話】機能設計の差分の壁打ち → 清書(`functional-design.md`)
- [x] 3. 【対話】上流レビュー(Codex・1 回)→ 人間が指摘ごとに対応を指示 → 修正 → 確定
- [x] 4. 詳細設計 + 単体試験仕様の差分 作成(`detailed-design.md` / `test-unit.md`)
- [x] 5. 実装
- [x] 6. 単体試験 実施・デバッグ
- [x] 7. 【対話】実物レビュー: サンプル bundle を開いて歩き回る様子を人間が確認 → 確定
- [x] 8. 総合試験仕様の差分 作成(`test-system.yml` + `.md`)
- [x] 9. 総合試験仕様レビュー(Codex・1 回)+ 指摘反映
- [x] 10. 機能試験仕様の差分 作成(`test-functional.md`)
- [x] 11. 機能試験(E2E)実施・デバッグ
- [x] 12. 総合試験(受入 + 非機能)実施・デバッグ(640 MB のサンプルで開く時間・地点の切替の体感)

> 試験仕様は**このタスク内で必ず書き終える**(実装だけで完了にしない)。

## 4. 記録(進行に応じて追記)

- 試験仕様の順序(`flow`)と選んだ理由: impl-first(見え方・操作感が論点)
- 壁打ちで合意したこと: 要件(2026-10-29。ユーザー指示「可能な限り推奨で続けて」により、清書の論点と確認点は推奨で決めた): REQ-15〜24・AC-10〜20。プロジェクトファイルは bundle の隣の `<bundle 名>.mask.json` を識別(名前・サイズ・serial)が一致したときだけ自動で開き、不一致は開かずに知らせる。性能は GPU のある Windows 実機で最初の表示 30 秒・地点の切り替え 2 秒以内、どちらも低い段が出た時点で数える。navgraph の歩行グラフの重ね表示は後続へ回す。表示点数の上限の値は機能設計で決め、実物レビューで調整する。UI からの書き出しは 04。
- 機能設計(2026-10-29、推奨で確定。098b519b2): functional-design.md を索引 + パーツ 5 本に分割(節番号は不変)。core は Electron の utilityProcess(読み取りプロセス)に置き、レンダラとは MessagePort でじかにつなぐ(メインに置くと同期の復号でウィンドウ操作が詰まるため、推奨案から変えた)。描画は球 32 区画・キューブ 6 面 × 8 区画、最下段がそろった時点で表示、最上段は視野の区画だけ。点群は octree.bin を一時フォルダへ解凍、表示点数の上限は既定 100 万。マーカーは水平 10 m 以内・同じ階・深度で見える地点、クロスフェード 0.5 秒。2D 地図はデータセットの map.2cm を明るい方を採る合成。E2E は xvfb-run + Playwright の Electron。見た目と性能は Windows 実機で人が確かめる。確認点は推奨で決めた: VLX のサンプルにはデータセットの map.2cm が無く地図はマーカーだけになる(IVION の階の地図 maps-<floor>.nvr を使うのは後続で起票して REQ-23 を改める)、1024 px の段は最上段まで出すと読む、未保存の印の機能試験は 04 に回す。
- 作成/更新したドキュメント:
- **レビュー記録**
  - 上流レビュー(Codex): 実施せず(運用の決まり)。
  - 総合試験仕様レビュー(Codex):
  - 人間の指示による追加の Codex レビュー:
- 実物レビュー:
- 主な実装(ファイル・コミット):
- 詳細設計からの申し送り:
- **実施記録**
  - 単体 / 機能 / 総合:
  - 実施しなかった範囲とその理由:
  - 不具合と対処:
    - UT-531 a〜d が coverage ありの全体実行でまれに落ちる(2026-10-30 デバッグ): 原因は試験の待ち方。止める指示の無い exit(c・d)は実装が作業領域の消去(実物の fs の readdir + rm)を `void` で走らせ、試験はその完了を `setTimeout(0)` 5 回で待ったと見なしていた(a も exit 後に 5 回)。全体試験の実行中に同じ readdir + rm が終わるまでの tick 数を測ると 20,112 回中 25 回が 6〜9 tick かかり(無負荷では最大 3)、そのとき `exists` が true のまま残って落ちる。消去を 30 ms 遅らせると旧版の試験は「expected true to be false」で必ず落ちることも確かめた。対処: `reader-host.test.ts` の `setup` が消去の Promise を控え、a は commit の Promise を、c・d は控えた消去を await してから見る(消去が 1 回呼ばれたことも確かめる)。実装は変えていない。確認: 消去を 30 ms 遅らせても 5 本合格。coverage・`--sequence.shuffle` の全体実行を修正前 12 回(UT-531 の失敗は 0 回、まれな事象のため再現は tick 数の実測と遅延の注入で行った)・修正後 12 回で UT-531 の失敗 0 回。
    - `npm test` のたびに「Closing file descriptor N on garbage collection」(DEP0137)が出る(2026-10-30 デバッグ): 試験ファイル単位で流すと `app/test/reader/cloud-store.test.ts`(6 件)と `reader-service.test.ts`(2 件)だけで出た。原因は実装の漏れ。`CloudStore` は `cloudPrepare` で `Bundle.openCloud` が返す `PotreeCloud`(octree.bin の `FileHandle` を開いたまま持つ)を控えるが、閉じる口が無く、`ReaderService.shutdown` も作業領域を消して bundle を閉じるだけで点群を閉じていなかった(試験の後片付けは `shutdown` を呼んでおり、試験側の漏れではない)。アプリでは開いた点群のデータセットの数だけ記述子が読み取りプロセスの終わりまで残り、Windows では開いたままの octree.bin を作業領域の消去で消せない。対処: `CloudStore.close()` を足し(控えた準備をすべて待って `PotreeCloud.close()`、失敗した準備は飛ばす)、`ReaderService.shutdown` が作業領域を消す前に呼ぶ。詳細設計 §4.21 に 1 行足した。確認: 2 ファイルを単独で流して警告 0 件、`npm test` を 3 回流して 3 回とも警告 0 件・全件合格、app の typecheck 合格。
    - 2D 地図が nvr の無い地点もマーカーに描き、ホバーの吹き出しと当たり判定に掛けていた(2026-10-30 デバッグ、設計との差。設計は c4012462c で「地図にも出さない」に確定): 原因は地図側の判定が hidden だけを見ていたこと。`map-model.ts` の `screenMarkers`(全地点を返し、`hitMarker` は hidden と階だけで絞る)・`floorBounds`・`map-renderer.ts` の描画ループが `p.hidden` だけで外し、3D 側(`markerCandidates`・`#allMarkerPoints`)にある `!hasNvr` の条件が無かった。クリックは `moveTo` が nvr の無い地点で早期 return するため何も起きない。対処: 出す地点の判定 `isMarkerPoint`(hidden でなく nvr のある地点)を `shared/floors.ts` に置き、`markerCandidates`・`#allMarkerPoints`・`screenMarkers`(これで当たり・吹き出しからも外れる)・`floorBounds`・`MapRenderer` の円がすべてこれを使う。詳細設計 §4.24 に 1 行足し、単体試験 UT-511 を足して実装、機能試験 FT-72 に手順 Mm で地図のマーカーに n1 が無いことの手順と期待を 1 つずつ足した。確認: 修正前に UT-511 が「['A', 'H', 'N', 'B'] が ['A', 'B'] でない」で落ちることを確かめ、修正後は app の単体試験 152 件合格・typecheck 合格。`screenMarkers` の絞り込みを外す・`floorBounds` を hidden だけに戻す・`isMarkerPoint` が hasNvr を見ないの 3 通りに壊すとどれも UT-511 が落ちる(最後は UT-429 も落ちる)。app の build と dist は作り直していない(E2E を流す別担当の成果物を守るため)ので、FT-72 の追加分の実機確認は次の配布物で行う。
    - FT-76(fail): 読み取りプロセスを kill した後に一時作業領域が残る(2026-10-30 デバッグ): 原因は `ReaderHost.start` が fork の戻りの `child.pid` を控えていたこと。Electron の `utilityProcess` の `pid` は spawn の後に付き(fork の直後は undefined)、exit の後に消えるので、控えた pid は常に undefined で、異常終了・時間切れの kill の後の `removeWorkDirs(entry.pid)` が呼ばれず、口 H の `readers()` の pid も undefined だった(FT-70・FT-71 の harness が作業領域の名前から pid を取って代えていたのもこのため)。単体試験の偽物 `FakeUtility`・`BareProcess` が pid を最初から持っていて見逃した。対処: `ReaderHost` が `spawn` で `entry.pid` を控える(`ReaderProcess` の口に `spawn` を足した)。偽物を実物どおり「fork の直後は pid が無く `spawn()` で付き、exit の後に消える」形にし(fake-electron の fork は spawn をマイクロタスクで起こす)、UT-531 は spawn させてから作業領域を作り、消えたかは spawn で付いた pid で見る形に直した(旧版は exit の後の `pid` が undefined でも `bundle-editor-app-undefined-x` が無いことで素通りしうる)。再発防止に UT-540 を足した。詳細設計 §4.20 に 1 行足した。
    - FT-58(fail): 開いた直後に全データセットが広がっている(2026-10-30 デバッグ、設計との差): 原因は `dataset-list.ts` が「畳んだ集合」を持ち、空(= 全部広げる)で始めていたこと。設計(機能設計 §2.8)は今の地点を含むデータセットだけを広げる。あわせて、今の地点の effect が畳んだ集合も追っていたため、今の地点のデータセットを見出しで畳むとすぐ広げ直される問題もあった。対処: 開閉の判定を Angular に依存しない `renderer/app/dataset-open.ts` に置き(既定は畳み、今の地点が替わるたびにそのデータセットを広げて他は変えない、要約ごとに持ち別の bundle では畳んだ状態から)、部品は今の地点の変化だけを追って開閉と要約は untracked で読む。詳細設計 §4.22 に 1 行足し(部品は状態を持たないの例外も添えた)、単体試験 UT-512 を足した。
    - FT-75(blocked): TMPDIR を読み取り専用にすると Chromium が起動しない(2026-10-30 デバッグ): 一時作業領域の親フォルダだけを替える試験用の口が無かった。対処: `main/test-hooks.ts` に `workRootOf` を足し、試験用の口が有効(isPackaged 偽かつ `BUNDLE_EDITOR_TEST_HOOKS=1`)なときだけ `BUNDLE_EDITOR_TEST_WORK_ROOT` を読む(空・無効なら OS の一時フォルダ。本番では読まない)。`main.ts` はこの親フォルダを前回の残りの掃除・異常終了の後始末に使い、`ReaderHost` の `init` の `workRoot` で読み取りプロセスへ渡す(`reader-entry.ts` が `WorkDir` の root にする)。詳細設計 §2.10・§5.18 を更新し、単体試験 UT-541 を足した。
    - 上の 3 件の確認: 壊して落ちることを確かめた — spawn で控えない(旧版と同じ)で UT-531・UT-W144・UT-540・UT-527・UT-541 の 5 本、`workRootOf` がフック無効でも読むで UT-541 の 2 本、掃除・後始末のどちらかが OS の一時フォルダを見るで UT-541 b〜d、開閉が要約の替わりで引き継ぐ・今の地点で他を畳む・effect が開閉を追うでそれぞれ UT-512 が落ちる。修正後は `npm test` 856 件合格・app の typecheck 合格・検査(check_unit_test_ids・check_docs_yaml・check_design_refs・check_code_doc_refs・check_spec_source_paths・check_test_results・check_code_refs)はエラー 0 件。機能試験は core と app を build し直して harness(temp/bundle-editor-ft-app の go.sh)で流し直し、FT-76 は w が kill の後に無くなり 4 判定とも合格、FT-58 は開いた直後に最後のデータセットが畳まれ 3 回の押下の後の行数 [4,0,4] で合格、FT-70 は口 H の readers() の pid(570101)が作業領域の名前の pid と一致し合格(結果ファイルへの記録は試験実行者が行う)。INDEX.md(生成物)は機能試験仕様の並行の編集があるので作り直していない。
    - ST-S3(fail): アプリを起こすだけで loopback 以外へ接続する(2026-10-30 デバッグ): 接続元は Electron の子の NetworkService(`--utility-sub-type=network.mojom.NetworkService`)で、Playwright(node)側ではない。NetLog(`--log-net-log`)で見ると外への要求は `https://redirector.gvt1.com/edgedl/chrome/dict/en-us-10-1.bdic`(と転送先 `rr2---sn-*.gvt1.com`)の 1 本だけで、2001:4860:4860::8888:443 はその名前解決に伴う IPv6 の到達確認、127.0.0.11:53 は名前解決、142.251.x・173.194.x・74.125.x はその取得だった。原因はセッションのスペルチェック: `webPreferences.spellcheck: false` はレンダラの判定を切るだけで、既定セッションの SpellcheckService は ready の直後に既定の言語(en-US)の辞書を Google から取りに行き、その要求はブラウザプロセス側の通信なので既定セッションの `webRequest` に掛からない(取り消した数 0 のまま)。最小の Electron アプリで 1 つずつ確かめた結果、`disable-background-networking`(既存)・`setSpellCheckerEnabled(false)` では止まらず、`setSpellCheckerDictionaryDownloadURL('app://bundle-editor/')` だけで外向きが 0 件(IPv6 の到達確認も消える。60 秒待っても再試行なし)。DoH・component update・host-resolver-rules は要らなかった(該当の通信が無い)。対処: `main/window.ts` の `hardenSession` で辞書の取得先を `APP_BASE_URL` に向ける(ready の直後、ウィンドウを作る前に同期で呼ばれる)。詳細設計 §4.25 の Chromium の行と注記を更新、単体試験 UT-542(起動時に Chromium へ渡す設定の列を完全一致で見る。ready 前はスイッチだけ、ready 後は辞書の取得先が足され、ウィンドウより前)を追加。壊して落ちることを確かめた — 取得先の行を消す・ウィンドウを作った後へずらす・取得先を外の URL にするで UT-542 b、スイッチを 1 つ足すで a・b が落ちる。確認: core と app を build し直し、DIAG は無閲覧 30 秒で loopback 以外 0 件(修正前 12 行)、ST-S3 は手順 2(取り消し 0)と閲覧量は合格、手順 1 の記録は 3 行で connect/sendto/bind の外向きは 0 件。残る 1 行は main プロセスの `getaddrinfo NAME 127.0.0.1`(Playwright が付ける `--inspect=0 --remote-debugging-port=0` の待ち受けのためのループバックのリテラルの解決)で、ハーネスの loopback 判定(`isLo`)が `INET 127.` の形しか見ていないための分類漏れ(試験側の直しは試験実行者へ)。`npm test` 858 件合格・app の typecheck 合格・検査(check_unit_test_ids・check_docs_yaml・check_design_refs・check_code_doc_refs・check_spec_source_paths・check_test_results)はエラー 0 件。修正前の記録は temp/bundle-editor-st-shots/ST-S3/shim.before-fix.log に残した(結果ファイルへの記録は試験実行者が行う)。
- ドキュメント量:
- 積み残し・派生タスク:

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): 34 コミット(20261029-03)。ST-23〜35・P7・P8・S3・S5・O9 pass。Windows 実機の ST-36・P5・P6・S4・O8 は利用者の exe での OK(2026-11-02・11-03)で代え、時間の実測は未受領なので blocked のまま。
