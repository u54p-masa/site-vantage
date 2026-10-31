---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-11-01
---

# 機能試験仕様書(E2E)— NavVis bundle 編集ツール

> V字の中段(機能設計)に対応する試験。対象: [`functional-design.md`](functional-design.md)。CLI(FT-1〜FT-51)は、ビルドした CLI を devcontainer で実サンプルに当て、終了コード・標準出力・標準エラー・書き出したファイルで判定する。デスクトップアプリ(FT-52 以降)は、ビルドしたアプリを Playwright の Electron ドライバで起こして操作し、画面の状態・スクリーンショット・ファイルで判定する(§2.11〜§2.16)。どちらもブラウザ + CloudFront の手順([docs/testing/README.md](../../testing/README.md))は当てず、IVION・AWS・ネットワークは使わない。

## 1. テストケース

**ケースの正は [`test-functional.yml`](test-functional.yml) と、その `meta.parts` のパーツ [`test-functional/mask-apply.yml`](test-functional/mask-apply.yml)(マスクの適用。FT-33〜FT-51)・[`test-functional/app-viewer.yml`](test-functional/app-viewer.yml)(アプリの閲覧の画面と操作。FT-52〜FT-65)・[`test-functional/app-viewer-guard.yml`](test-functional/app-viewer-guard.yml)(アプリのプロジェクトファイル・異常系・非破壊・辞書。FT-66〜FT-79)・[`test-functional/app-edit.yml`](test-functional/app-edit.yml)(アプリの編集。FT-80〜FT-92)・[`test-functional/app-edit-export.yml`](test-functional/app-edit-export.yml)(アプリからの書き出し。FT-93〜FT-103)・[`test-functional/app-edit-guard.yml`](test-functional/app-edit-guard.yml)(重ね表示・プレビュー・数え上げ・Node・ヘルパー・非破壊・Windows の実機・重ね表示の失敗。FT-104〜FT-116)・[`test-functional/package.yml`](test-functional/package.yml)(Windows x64 の配布物。FT-117〜FT-126)・[`test-functional/app-cloud.yml`](test-functional/app-cloud.yml)(点群表示の操作と表示・フロアセレクタ・サイト地図・番号と色・データセットごとの点群。FT-127〜FT-138)・[`test-functional/app-pano-list.yml`](test-functional/app-pano-list.yml)(正距円筒の表示・左の一覧の上下 2 枠・マスクの一覧。FT-139〜FT-144)・[`test-functional/app-edit-volume.yml`](test-functional/app-edit-volume.yml)(ぼかしの設定・プレビューの札・ボリュームの見え方とごとの処理・点群のプレビュー・垂直のボリューム・前の版の読み替え。FT-145〜FT-155)・[`test-functional/mask-per-volume.yml`](test-functional/mask-per-volume.yml)(CLI のボリュームごとの処理・垂直・前の版の読み替え。FT-156〜FT-159)**(このファイルには書かない)。

- 人間が観点を足すときは YAML に `id / title / origin: human / status: draft` の数行を追記するだけでよい(手順・期待結果は試験仕様作成者エージェントが肉付けする)。
- 実行結果は `test-functional-results.yml`(実行者が書く)。閲覧用 XLSX: `python3 <プラグイン>/scripts/export_tests.py docs/features/bundle-editor -o tests.xlsx`
- ケース中の「§n」はこのファイルの節、`design_ref` は機能設計書の節を指す。

## 2. 前提環境

### 2.1. 実行環境

- devcontainer(Linux)の Node 22 で、`bundle-editor/` を詳細設計の手順でビルドした CLI を使う。ケースでは CLI を `bundle-editor <コマンド>` と書く(起動の形は詳細設計に従う)。
- 各実行で、終了コード・標準出力・標準エラーを別々に採る。標準エラーは、進捗を見るケース(FT-12)以外はファイルへ向ける(端末にしない)。
- 独立の確かめには Python 3 の `zipfile`・`json`・`hashlib` と、Brotli の解凍に Node の標準 `zlib`(`brotliDecompressSync`)を使う。試験対象の CLI・core のコードは使わない。
- 実装は本タスクのフェーズ 8 で行うため、全ケースは実装後に実施する(個々の `precondition` には書かない)。FT-33〜FT-51 はタスク 20261029-02、FT-52〜FT-79 はタスク 20261029-03、FT-80〜FT-116 はタスク 20261029-04、FT-127〜FT-159 は 2026-10-31 の改修タスク(20261031-bundle-editor-*)の実装後に実施する。
- 画素の比べ(§2.10)には、Python の Pillow か、`bundle-editor/node_modules` の sharp を試験の script から直接使う(core・cli のコードは使わない)。

### 2.2. 試験データと作業フォルダ

- 実サンプル(gitignore 済み。読むだけで、変更・移動・削除しない):
  - M6 型: `temp/kke-ns-test_2026-06-02.bundle`(8 データセット・97 パノラマ・PLY あり)
  - VLX 型: `temp/level-scan_2026-10-29.bundle`(1 データセット・51 パノラマ・キューブ型・PLY なし)
- 各ケースは作業フォルダ `temp/bundle-editor-ft/<ケース ID>/` を作り、サンプルを**同じファイル名で**そこへコピーしてから、コピーと、コピーから作った加工品に対して CLI を実行する。
- ケースで「作業フォルダ内の `<名前>`」と書いたものは、すべてそのケースの作業フォルダの下に作る。

### 2.3. エントリ照合

- 照合 A(中身)・照合 B(圧縮後のバイト列)は総合試験仕様 [test-system.md](test-system.md) §2.3 の定義に従う。ケースで「全エントリで照合 B」と書いたときは、全エントリについて圧縮方式・圧縮後サイズ・CRC-32 を比べる。
- 照合 C(ヘッダの項目): 2 つの bundle の各エントリについて、`zipfile` の `ZipInfo` の `date_time`・`external_attr`・`flag_bits`(ビット 3 を除く)・`extra`(ZIP64 の拡張フィールド 0x0001 を除く)が一致し、出力側の `flag_bits` のビット 3(データディスクリプタ)が 0 であること。

### 2.4. 壊れた入力の作り方

- エントリの差し替え(E1): Python の `zipfile` で、元の zip の全エントリを元の順に新しい zip へ写し、指定したエントリだけ中身を差し替える・除く・足す(deflate で書く)。出来上がりを作業フォルダ内の別の名前で置く。
- nvr のバイト位置: 先頭 4 バイトが印 `NVR\x01`、末尾 42 バイトがフッタ(本体の SHA-256 32 バイト・エントリ数 4 バイト big-endian・版 3 バイト・`RVN`)、フッタの直前 4 × エントリ数 バイトがサイズ表(各 4 バイト big-endian)、本体は先頭 4 バイトの後からサイズ表の手前まで(機能設計書 §3.4)。
- `hierarchy.bin` のバイト位置: 先頭から 22 バイトずつの記録で、1 記録は type(u8)・childMask(u8)・pointCount(u32)・offset(u64)・size(u64)の little-endian。先頭の記録がルートノード `r`。type 2 の記録はプロキシで、その offset・size は `hierarchy.bin` の中を指す。それ以外の記録の offset・size は `octree.bin` の中を指す。

### 2.5. 異常系の共通判定(判定 J)

異常系のケースは、各実行の前にコピーと加工品の SHA-256 と作業フォルダのファイル一覧を記録し、書き出すコマンドには `-o <作業フォルダ>/out-<手順番号>.bundle` と `--work-dir <作業フォルダ>/work`(空のフォルダを先に作る)を付ける。「判定 J を満たす」は次のすべてが成り立つことをいう(機能設計書 §2.4・§4.3・§4.4)。

- 終了コードが 2。
- 標準エラーに、原因と、ケースが指定する対象(エントリ名・ノード名・項目など)を含む日本語のメッセージが出る。標準出力には何も出ない。
- `-o` に指定した出力先が存在せず、作業フォルダのファイル一覧が実行前と同じ(一時ファイルが残らない)。`work` が空。
- 入力に渡したファイルの SHA-256 が実行前と同じ。

### 2.6. 後片付け

- 消してよいのは各ケースが作った `temp/bundle-editor-ft/<ケース ID>/` だけ。`temp/` 直下のサンプルと他のファイルには触れない。
- 実行者がケースの途中で止めたときも、その作業フォルダを消す。

### 2.7. マスクの書き方と書き出し(FT-33 以降)

- プロジェクトファイル(手順 P): コピーに `bundle-editor init` を実行し、できたファイルを Python の `json` で読んで `volumes`・`masks2d`・`export` を書き足し、2 字下げで書き戻す。項目名は詳細設計 §2.6 と機能設計書 §3.8 に従う。ケースでは次の略記を使う。
  - プロジェクトファイルの形は版 2(機能設計書 §3.7)。`version` は init が書いた値(2)のままにする。
  - 「柱 V(中心 c, w × d, z0〜z1, 点群 X, パノラマ Y)」: `id`・`name` が V、`orientation` が `horizontal`、`shape` が `rect`(`center` c・`width` w・`depth` d・`rotationDeg` 0)、`zBottom` z0・`zTop` z1、`pointCloud` が `{method: X}`(X は `cut` / `blur` / `mosaic` / `fill`)、`panorama` が `{method: Y}`(Y は `gaussian` / `mosaic` / `fill` / `none`)。「多角形の柱」は `shape` が `polygon` で、頂点を `points` に書く。
  - 値の添え方: 「fill(average)」「fill(#ff0000)」は `fillColor` を、「blur 10 cm」は `strengthCm` を、「gaussian 2.0°」は `strengthDeg` を足す。書かない強さ・色は省く(省いたときの値。機能設計書 §3.7)。
  - 「垂直の柱 V(面の点 (x, y), 向き h, 中心 (u, v), w × d, 奥 w0〜手前 w1, 点群 X, パノラマ Y)」: 柱 V と同じで、`orientation` が `vertical`、`plane` が `{origin: [x, y], headingDeg: h}`、`center` が (u, v)、`zBottom` w0・`zTop` w1(機能設計書 §3.7・§3.10)。
  - 「版 1 の柱」: 版 1 の形(`version` 1、`pointCloud` が `cut` / `blurColor` の文字列、`panorama` が `blur` / `none` の文字列、`export.pointCloud.color`)で書いたもの(機能設計書 §3.8.1)。版 1 のファイルは init の出力の `version` を 1 にして作る。
  - 「2D 矩形 M(対象 (D, n), 緯度 a〜b, 経度 c〜d)」: `id` が M、`target` が `dataset` D・`index` n、`shape` が `rect`(`latMin` a・`latMax` b・`lonMin` c・`lonMax` d)。「2D 多角形」は `shape` が `polygon` で、頂点 `[緯度, 経度]` を `points` に書く。
  - 「設定 {…}」: `export` に書く項目(例 `panorama.method: fill` は `{"panorama": {"method": "fill"}}`)。書かない項目は空の枠のまま。
- 位置: パノラマの位置(サイト座標)はコピーへの `bundle-editor inspect --json` の値を使い、パノラマ A の位置を (A.x, A.y, A.z) と書く。D は A のデータセットのフォルダ名、番号は `info.list` の値。点群の箱(サイト座標)は、`cloud/metadata.json` の `boundingBox` の 8 頂点を `alignment.json` の `site_transform`(機能設計書 §3.3)で写した外接箱。
- 書き出し(手順 X): 実行の前に入力・プロジェクトファイルの SHA-256 を控え、`bundle-editor export <入力> --project <プロジェクトファイル> -o <作業フォルダ>/<名前>.bundle` を実行する。レポートは隣の `<名前>.report.json`(機能設計書 §3.14)。

### 2.8. nvr の加工(E2・E3)

- エントリの番号(機能設計書 §3.4): 正距円筒は段 l(0 が最も小さい段)のタイル k(行 × 8 + 列)の画像が l × 32 + k、深度が 128〜159。キューブは段 l・面 f(前 0・後 1・左 2・右 3・上 4・下 5)・面の中の k(行 × 2 + 列)の画像が l × 48 + f × 8 + k、深度が 192〜239。
- E2(エントリの差し替え): nvr を §2.4 のバイト位置で分け、指定した番号のエントリのバイト列を差し替え、サイズ表・本体の SHA-256・エントリ数を計算し直してフッタを作り直す(版バイトは元のまま)。できた nvr は E1 で bundle へ入れる。
- E3(深度を一定にする): 入力の全 nvr の全深度エントリを、元の png と同じ幅・高さで、全画素が m mm(R = m mod 256、G = ⌊m / 256⌋ mod 256、B = ⌊m / 65536⌋)の 8 ビット RGB の png(Python の `zlib`・`struct` で組む)へ E2 で差し替える。ケースでは「深度 m mm の加工品」と書く。

### 2.9. 判定 R(書き出しの結果とレポートの一致)

手順 X の後に「判定 R を満たす」は次のすべてが成り立つことをいう(機能設計書 §2.4・§3.11〜§3.14・§4.6)。

1. 終了コード 0。出力の bundle とレポートがあり、作業フォルダに一時ファイルが残らない。入力・プロジェクトファイルの SHA-256 が控えた値と同じ。
2. レポートの `source`・`project`・`output` が、入力のファイル名・バイト数・serial、プロジェクトファイルの名前・SHA-256、出力のファイル名・バイト数と一致する。
3. 出力と入力のエントリ名の列(順序込み)が一致し、nvr・`cloud/` の 3 エントリ・`pointcloud-pcs.ply` 以外の全エントリが照合 B で一致する。
4. nvr: `panoramas[]` に無い nvr は照合 B で一致する。載った nvr は、出力と入力で違うエントリの集合が、載った変えたタイル(段・面・行・列を §2.8 の番号に直したもの)の集合と一致し、深度のエントリとフッタの版バイトが一致する。
5. 点群: `pointClouds[]` に無いデータセットは `cloud/` の 3 エントリと PLY が照合 B で一致する。載ったデータセットは、`hierarchy.bin` をノード名で対応づけたとき、`octree.bin` の中のバイト列が違うノードの集合が、載った変えたノードから `keptOne` で前後の点の数がともに 1 のノードを除いた集合と一致し(除いたノードは元の 1 点を残すのでバイト列が入力と同じ。機能設計書 §3.14)、前後の点の数が入力・出力の pointCount と一致する。`metadata.json` は `points` の数値の文字列以外が一致し(`hash` を含む)、`points` が出力の実ノードの pointCount の和。PLY は前後の頂点の数がヘッダの値と一致する(null なら照合 B で一致)。
6. `volumes[]` の各ボリュームの変えたパノラマの数が、`panoramas[]` でその id を含む件数と一致する。
7. 標準エラーの警告と `warnings[]` が、種類と対象(ボリュームやマスクの id)で一致する。ケースが警告を挙げないときは `warnings[]` が空。

### 2.10. 画素と点の読み方

- 段の画像: 正距円筒は段のタイル 32 枚を 8 列 × 4 行に並べた W × H の画像、キューブは面ごとに 8 枚を 2 列 × 4 行に並べた N × N の画像として読む。画素の方向は機能設計書 §3.9 の式で求める。
- 2D マスクの内側・外側: 内側は画素の中心が形の縁から 1° 以上内にある画素、外側は変えたタイルの中で形の縁から 1° 以上外にある画素(角度は緯度・経度の差で測る)。
- 塗りの判定: 内側の画素の各チャネルの 128 との差の絶対値の平均が 4 以下で、外側の画素の各チャネルの入力との差の絶対値の平均が 3 以下。
- なめらかさ S: 領域の中で横に隣り合う画素の差の絶対値の平均(各チャネルの平均)。
- 参照のぼかし G: 入力の最上段の段の画像に、σ = 1.0°(機能設計書 §3.12 の既定。画素への直し方も §3.12)、半径 ⌈3σ⌉ の正規化した分離型の正規分布の核(方式 `gaussian`「ぼかす」の σ)を掛けた画像。試験側の独立実装(Python の numpy)で作り、core・cli のコードを使わない。正距円筒は横を周期(x = W − 1 の右に x = 0)にして段の画像全体をぼかし、キューブは左の面の右に前の面を同じ b の行で並べた(左の面の a = N − 1 の右に前の面の a = 0 が続く)2N × N の画像をぼかす。
- 継ぎ目の誤差 E_near・E_far: 2D マスクの内側の画素のうち、継ぎ目(正距円筒は経度 ±180°、キューブは前の面と左の面の境)から 1° 以内を近傍、4° 以上を遠方とし、それぞれで出力と G の差の絶対値の平均(各チャネルの平均、8 ビットの値)をとる。ぼかしが継ぎ目をまたいで続いていれば、近傍も遠方も G との差は再符号化の誤差だけになる。
- 継ぎ目の判定: E_near ≤ E_far + 1.0。余裕 1.0 は、再符号化による G との差の実測(2026-10-30。近傍 0.7〜0.8・遠方 0.7〜0.9)と同じ程度の大きさにとった。なめらかさ S との比では見ない(ぼかした後の S が 0.07〜0.20 と小さく、量子化の段差だけで比が崩れるため)。
- 点: `hierarchy.bin` を §2.4 のとおり辿り、ノードごとに `octree.bin` の範囲を Node の `zlib` で解凍して、位置・色を機能設計書 §3.5 のとおり復号し、`scale`・`offset` で実数に、`site_transform` でサイト座標にする。色は rgb 属性の `max` が 255 を超えれば 256 で割って 8 ビットにする。PLY は頂点の xyz・rgb を読み、`site_transform` で写す。柱の内外は機能設計書 §3.10 の判定(境界は中)。

### 2.11. アプリの起動(手順 L。FT-52 以降)

- ビルド: `bundle-editor/packages/app` の `build` スクリプト(production。詳細設計 §1.6)で作った成果物を使う。試験の script は `packages/app/e2e/` に置き、`@playwright/test` で書く(ブラウザの取得は要らない)。
- 仮想ディスプレイ: devcontainer には画面が無いので、試験は `xvfb-run -a` の下で流す(`test:e2e` スクリプトの形。詳細設計 §1.6)。
- 起動: `@playwright/test` の `_electron.launch` で、`args` に `packages/app` のパスと、ソフトウェアの WebGL(SwiftShader)を使うための `--enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader`、Chromium の共有メモリを `/dev/shm` でなく一時フォルダ(`TMPDIR`)に作る `--disable-dev-shm-usage` を渡す。OS の sandbox が使えないホスト(devcontainer)では `--no-sandbox` も渡す。どれもアプリのコードには無く、起動の引数でだけ渡す(詳細設計 §5.18)。
  - devcontainer の `/dev/shm` は 64 MB で、`--use-gl=angle --use-angle=swiftshader --disable-dev-shm-usage` が無いと WebGL の文脈が null になるか、描画のたびに文脈の喪失が続く。
  - この引数での実効のレンダラは ANGLE の SwiftShader(Vulkan のソフトウェア実装)で、GPU には届かない。見え方の判定は §2.12 の画素の差に限る。
  - GPU で回すとき(devcontainer の RTX 4090): SwiftShader の 2 つの引数の代わりに `--use-angle=vulkan --enable-features=Vulkan --disable-dev-shm-usage` を渡す(足場の起動では環境変数 `FT_EXTRA='--use-angle=vulkan --enable-features=Vulkan --disable-dev-shm-usage'`)。起動ごとに、確認 W の文脈で `WEBGL_debug_renderer_info` の `UNMASKED_RENDERER_WEBGL` を読み、「ANGLE (NVIDIA, Vulkan」で始まり RTX 4090 を含むことを確かめる(含まなければ GPU のケースとして判定しない)。
  - 描画の速さ・点の上限・エッジの強調に関わるケース(note に「GPU で流す」と書いたもの)は GPU で流す。それ以外はどちらで流してもよく、結果の note に描画元の文字列を書く。
- 環境変数: `process.env` を写し、次を変えて `env` に渡す。
  - `ELECTRON_RUN_AS_NODE` を消す(devcontainer では VS Code の拡張機能のホストなどから引き継いで立っていることがあり、立っていると Electron が素の Node として動いて窓が開かない)。
  - `BUNDLE_EDITOR_TEST_HOOKS=1` を足す(試験用の口。§2.12)。`BUNDLE_EDITOR_DEVTOOLS` は足さない。
  - `TMPDIR` をケースの作業フォルダの `tmp`(空のフォルダを先に作る)にする。アプリの一時作業領域と Chromium の共有メモリはこの下にでき、他の実行のものに触れない。
  - `BUNDLE_EDITOR_TEST_WORK_ROOT` は、ケースが示すとき(FT-75)だけ足す(口 R。§2.12)。
- 窓: `firstWindow` で窓を取り、メインの evaluate で窓の内側を 1600 × 1000 にそろえる(画面の座標をケースのあいだでそろえるため)。
- 確認 W(WebGL): ビューの canvas が現れたら、その canvas で `getContext('webgl2')` を呼び(three が作ったものと同じ文脈が返る)、null でなく `isContextLost()` が偽であることを確かめ、canvas に `webglcontextlost` の受け手を付けて失われたら印を立てる。ケースの判定の前にも印と `isContextLost()` を見る。
  - SwiftShader の下では WebGL の文脈がまれに失われるため、起動ごとに確かめる。失われていたらアプリを閉じ、そのケースを手順 1 からやり直す(2 回まで)。3 回とも失われたら判定せず、実施不能として記録する(アプリの不合格にしない)。
- 待ち: 画面の状態を待つときの上限は、ケースが別に示さなければ 120 秒(ソフトウェア描画は遅いため)。上限を超えたら不合格。
- 終え方: `electronApp.close()` で閉じ、プロセスの終了を待つ。10 秒で終わらなければ kill し、その旨を結果の note に書く。

### 2.12. ダイアログ・試験用の口・画面の読み方

- 手順 D(ダイアログの差し替え): メインの evaluate で、`dialog` の `showOpenDialog` を、指定のパスを選んだ形の値(取り消しを指定したら `canceled: true`)を返す関数に差し替える。`showSaveDialog` も同じ。差し替えた関数は呼ばれた回数と渡された `options` を `globalThis` に控える(詳細設計 §4.20・§5.18)。
- 手順 O(bundle を開く): 手順 D で開くダイアログにパスを返させ、上のバーの「開く ▾」→「bundle を開く」を押す。一覧の上の枠にデータセットの行が出て、状態の欄の表示の行に地点が出る(最初の地点の最下段が出た)まで待つ。
- 口 H(試験用の口。詳細設計 §5.18): メインの evaluate で `globalThis` の試験用の口から、取り消した要求の数と最後の 20 件の URL、読み取りプロセスの世代・pid・一時作業領域のパスを読む。今の読み取りプロセスを kill する口もある。名前は実装の `main/test-hooks.ts` に従う。
- 口 R(一時作業領域の親。詳細設計 §5.18): 環境変数 `BUNDLE_EDITOR_TEST_WORK_ROOT` にフォルダを渡すと、`BUNDLE_EDITOR_TEST_HOOKS=1` のときだけ、アプリの一時作業領域を `TMPDIR` でなくそのフォルダの下に作る。Chromium の共有メモリは `TMPDIR` のままなので、一時作業領域だけを作れなくできる。
- 画面の状態: 領域・行・ボタン・吹き出しは部品の `data-testid` で引き、表示は DOM の文字(`innerText`)で読む。押せないことは `disabled` か `aria-disabled` で見る。
- スクリーンショット: 領域ごとに要素のスクリーンショットを採り、`temp/bundle-editor-ft-shots/<ケース ID>/` に名前を付けて残す。
  - 比べ方: 2 枚の RGB の画素の差の絶対値の平均を D とし、「変わる」は D ≥ 2、「変わらない」は D ≤ 0.5。「空でない」は画素の値の標準偏差が 5 以上(一色の塗りでない)。
  - 局所の比べ方(小さな要素): 2D 地図の扇(半径 40 px)や地点の円のような小さな要素の変化は、全面の D が 1 にも届かない(実測 0.08〜0.22)ため、ケースが示す矩形 R を 2 枚の同じ位置から切り出して比べる。R は canvas の中に切り詰める。RGB のいずれかのチャネルの差の絶対値が 16 以上の画素を変化画素とし、「R で変わる」は R の中の変化画素が 100 以上をいう(扇・円の移動の実測は 450〜1400 画素)。

### 2.13. 要約の控え(手順 S)

アプリの表示の期待値は、試験対象のコードを使わず Python の `zipfile`・`json` でコピーから読み出して控える(機能設計書 §2.8・§2.13・§2.14・§4.9)。

- bundle: ファイル名・大きさ(MB。小数点以下の桁はアプリの表示に合わせて丸めて比べる)・データセット数・パノラマ数(info.list の行数の和。hidden を含む)。
- データセット: `bundle_<serial>.json` の順に、表示名(`dataset.json`。無ければフォルダ名)・パノラマの番号の列(info.list の順)・点群(`cloud/metadata.json`)の有無と `points`・地図(`maps/map.2cm.png` と `.yaml` の両方)の有無。
- 地点: hidden(`panorama_visibility.json`)・nvr の有無・`footprint`(無ければ `cam_head`)のサイト座標(機能設計書 §3.3 の変換)。
- 階: `site_model.json` の `FLOOR` のうち `scs_z_min`・`scs_z_max` を両方数で持つものを `scs_z_min` の昇順に並べ、フロアセレクタの選択肢の名前(建物が 2 つ以上なら「建物名 / 階名」)と、各地点の階(機能設計書 §2.7.1 の判定)を求める。
- 最初の地点: 一覧の順で最初の、hidden でなく nvr のある地点。
- 候補 K(p): 地点 p から水平の距離が 10 m 以内で、hidden でなく nvr のある、p 以外の地点の集合(階は問わない。機能設計書 §2.7.1・§2.11)。

### 2.14. マーカーの走査(手順 M・手順 Mm)

- 手順 M(ビューのマーカー): パノラマ表示では、ビューを下向きに約 30° 向ける(上へ、ビューの高さ × 30 / 75 px ドラッグ)。続けて、ビューの幅の半分ずつ横へドラッグして向きを 12 回変え、向きごとにビューの下 2/3 を 8 px おきの格子でカーソルを載せ、出た吹き出しの(表示名, 番号)と、出た位置を 1 つ控える。点群表示では向きを変えずに、ビュー全体を同じ格子で走査する。控える位置は、その位置で最前面の要素(`document.elementFromPoint`)がビューの canvas である所に限る(ビューに重なる編集の道具の列・点群の設定などの下は、カーソルやクリックが canvas に届かないので控えない)。走査は見落としがありうるので、集合の一致ではなく、出たものが条件の中にあること(包含)で判定する。
- 手順 Mm(地図のマーカー): 2D 地図の canvas の全体を 2 px おきの格子でカーソルを載せ(地点が密な階では 8 px おきだと隣の地点に当たりを取られて出ない地点がある。M6 の 10FL で実測)、出た吹き出しの(表示名, 番号)と出た位置を 1 つ控える(当たりは円から 8 px 以内。機能設計書 §2.13)。
- 番号は表示名と組にして、手順 S の地点に対応づける。

### 2.15. 判定 N(閲覧の非破壊とオフライン)

アプリを起こす前に、コピーの SHA-256 と、コピーのあるフォルダのファイル一覧を控える。「判定 N を満たす」は次のすべてが成り立つことをいう(機能設計書 §4.15・§4.16)。

1. アプリを閉じる直前に口 H で読んだ取り消した要求の数が 0。
2. アプリを閉じた後、コピーの SHA-256 が控えた値と同じで、フォルダのファイル一覧が控えた一覧に、ケースが保存したプロジェクトファイルを足したものと同じ。
3. アプリを閉じた後、`TMPDIR` の下に `bundle-editor-app-` で始まるものが残っていない。

### 2.16. アプリのケースの準備と後片付け

- 準備(手順 C): 作業フォルダ `temp/bundle-editor-ft/<ケース ID>/` と、その下の空の `tmp` を作り、ケースが示すサンプルを同じファイル名でコピーして、手順 S で控える(加工品を作るケースは加工品にも手順 S を当てる)。加工品は §2.4 の E1 で作業フォルダ内に別の名前で作る。
- サンプルは `temp/` 直下のものをじかに開かない。開くと隣の `.mask.json` を読み、保存すると `temp/` 直下へ書くため。
- 後片付け: アプリを閉じ(残っていれば kill)、作業フォルダをフォルダごと消す。`temp/bundle-editor-ft-shots/<ケース ID>/` は実施の証跡として残し、同じケースを流し直すときに中身を消してから採り直す。Electron の `userData`(OS のアプリのデータのフォルダ)は判定に使わず、消さない。

### 2.17. 編集のケースの記号と準備(FT-80 以降)

- p: 最初の地点(§2.13)。D_p・n_p はそのデータセットのフォルダ名と番号、(p.x, p.y, p.z) はコピーへの `inspect --json` の位置(§2.7 と同じ)。q: 一覧の順で p の次の、hidden でなく nvr のある地点(D_q・n_q も同じ)。
- 手順 Q: §2.7 の手順 P で作ったファイルを、コピーの隣の `<bundle 名>.mask.json` として置く。
- 柱 Vc: 柱 Vc(中心 (p.x, p.y), 0.4 × 0.4, p.z − 0.2〜p.z + 0.2, 点群 cut, パノラマ gaussian)。p の全方向が当たる(FT-39)。
- 2D 全面 Mf: 2D 矩形 Mf(対象 (D_p, n_p), 緯度 −60〜60, 経度 −179〜179)。
- 深度を壊した加工品 zd.bundle: コピーから、p の nvr の深度のエントリ(キューブは 192〜239、正距円筒は 128〜159。§2.8)をすべて、先頭 8 バイト(PNG の印)を 0 にしたものへ E2 で差し替えて作る。画像のエントリと nvr の検査(印・サイズ表・SHA-256)は通るので地点は表示でき、深度の復号だけが失敗する。プロジェクトファイルは zd.bundle に手順 P を当てて作り、隣に `zd.mask.json` として置く。
- 全地点の全面 Ma: 手順 S で控えた全データセットの全地点(hidden を含む)のそれぞれを対象とする 2D 矩形(緯度 −80〜80, 経度 −179〜179)。書き出しを長引かせるために使う(M6 + 2D 矩形 1 件の書き出しは数十秒で終わり、書き出し中の操作が間に合わない)。
- c: ビューの中心の画面座標。R_c: ビューの中央の、幅・高さとも半分の矩形。位置 c + (a, b) は c から右へ a、下へ b の px。
- 灰の判定: R_c の画素のうち、3 チャネルとも 128 ± 6 に入る画素が 90% 以上で、各チャネルの平均が 128 ± 6(べた塗りの既定の色 #808080 と再符号化の誤差。機能設計書 §3.12)。標準偏差では見ない(灰の中に床の地点のマーカーが入ると 5 を超えるため)。灰の判定を満たさないとは、このどちらかが成り立たないことをいう。
- 手順 J(保存して読む): Ctrl+S を押し、プロジェクト名の後ろの ● が消えるまで待って、開いているプロジェクトファイルを JSON として読む。

### 2.18. 編集の操作(手順 V・手順 G・手順 K)

- ドラッグ: 押して 10 px おきに動かし(各 16 ms 以上空ける)、離す。クリックは動かさずに押して離す。
- 手順 E(選択を外す): Esc は 1 回で 1 段だけ戻る(置いている途中 → 置く道具 → 「選ぶ」→ 選択なし。機能設計書 §2.17 の状態遷移とキー)。今の状態に応じて、置いている途中なら 3 回、置く道具を選んでいて置いている途中でないなら 2 回、「選ぶ」でマスクを選んでいるなら 1 回、「選ぶ」で何も選んでいないなら 0 回押す。押した後、選ばれた道具が「選ぶ」で、属性の欄に「マスクを選ぶと属性が出ます」が出ていることを確かめる。選択中のマスクが残ったまま置く道具でその上をクリックしないこと(置く操作にならない)。
- 手順 V(点群表示で置く): 点群を押し、読み込みの行から準備の進みが消えるまで待つ。手順 E で選択を外してから道具の列で道具を選ぶ。矩形は s で押して s + (160, 80) までドラッグする。多角形はケースが示す位置を順にクリックする。
  - s は、ケースで最初に手順 V を行う前に、置く形(矩形・多角形)ごとに 1 度だけ決め、以後は同じ位置を使う。候補は c と c のまわりの格子の点で、c に近い順(同じ距離なら c の真上から時計回りの順)に試す。試しに置いたものは Ctrl+Z で消してから手順に入る(試し置きはケースの操作に数えない)。
  - 矩形の s: 40 px おきの格子の候補で押して候補 + (160, 80) までドラッグし、一覧に項目が足された最初の候補。押せても値へ入らない位置がある(VLX の c)。
  - 多角形の s: 20 px おきの格子の候補のうち、候補 + (0, 200) と候補 + (200, 200) がビューの中にあり、道具の列と右下の解像度の表示の要素の矩形から 10 px 以上離れているもの。そのうち、「多角形のボリューム」で候補・候補 + (200, 0)・候補 + (200, 200)・候補 + (0, 200) をクリックしてから候補をクリックして閉じると一覧に項目が足される(床の点に当たる)最初の候補。梁などの高い位置の点に当たる候補では下側の頂点が値へ入らず、矩形の s(VLX の c + (0, −40)、z ≈ 1.49 の梁)はこれに当たる。
- 手順 G(パノラマ表示で置く): 段を待ち、手順 E で選択を外してから「矩形の 2D マスク」を選び、c + (−120, −80) で押して c + (120, 80) までドラッグする。多角形はケースが示す位置を順にクリックする。
- 手順 K(ハンドルの候補): 選択中でカメラを動かしていない状態でビューのスクリーンショット A を採る。A の画素のうち 3 チャネルとも強調色(実装の値 #ff9a2e。R 255・G 154・B 46)から ±6 以内のものを 1、ほかを 0 とした二値の画像に 9 × 9 の opening を掛け、面積 80〜700 画素の連結成分の重心を候補とする(opening で強調色の細い実線が落ち、ハンドルの四角が残る。面の塗りは不透明度 0.3 の半透明で強調色の純色にならず、点群の裏の辺の点線も opening で落ちる。機能設計書 §2.19)。頂点 v のハンドルは、v を置いたときにクリックした位置から 20 px 以内の候補(複数なら最も近いもの)。上面の高さのハンドルは、頂点のハンドルとどの辺の中点からも 20 px 以上離れた候補のうち最も上のもの。

### 2.19. 確認の差し替え(手順 D2)と口 H の追加

- 手順 D2: メインの evaluate で `dialog.showMessageBox` を、渡された `options.buttons` のうちケースが積んだ文字を含むボタンの番号を `response` に返す関数に差し替え、呼ばれた回数と `options`(message・buttons)を `globalThis` に控える。積んだ指定は呼ばれるたびに先頭から使い、指定が無いまま呼ばれたら「キャンセル」を含むボタンを返して印を立てる(印が立ったら不合格)。
- 口 H の追加(詳細設計 §5.27): 書き出しの CLI の pid(`exportPid`)と kill(`killExport`)、マスクのヘルパーの pid(`maskServicePid`)と kill(`killMaskService`)、最後の書き出しの最大 RSS(`lastExportMaxRss`)。
- プロセスの有無: `kill(pid, 0)` が ESRCH なら無い。`/proc/<pid>/cmdline`・`/proc/<pid>/environ` は NUL 区切りで読む。
- 窓を閉じる: メインの evaluate で `BrowserWindow.getAllWindows()[0].close()` を呼ぶ(閉じる前の確認を経るため)。

### 2.20. 書き出しの待ちと判定 E

- 書き出しを待つ: 状態の欄の書き出しの行が「書き出しました」「書き出しを中止しました」「書き出しに失敗しました」のどれかで始まるまで待つ(上限 600 秒)。
- 進み始めを待つ: 書き出しの行に件数 n / m が出て n ≥ 1 になるまで待つ。
- 手順 T(書き出しの行を記録する): 書き出しを押す前に、レンダラの evaluate で状態の欄の要素に `MutationObserver`(childList・subtree・characterData・attributes)を付け、変化のたびに、時刻・書き出しの行の `innerText`・進み具合の棒の有無・「中止」のボタンの文字と押せる状態を配列へ控える。ケースが「控えから読む」と示す値は、その配列から読む(書き出しの行は読みに行く間に進むため)。
- 手順 X2(CLI と比べる): アプリが書き出しに使ったプロジェクトファイルで、§2.7 の手順 X を作業フォルダの cli.bundle へ行う。
- 判定 E(書き出しの後片付け): 書き出し中に口 H で読んだ pid を e として、次のすべてが成り立つ。(1) e のプロセスが無い。(2) 出力先のフォルダに、名前に `.partial` を含むファイルが無い。(3) `TMPDIR` の下に `bundle-editor-<e>-` で始まるものが無い。(4) ケースが「出力なし」と示すときは、出力の bundle とレポートが無い。

### 2.21. Node の状態の作り方

- 前提: devcontainer の `PATH` の `node` が 22.18 以上(`node --version`)で、`packages/cli/dist/main.js` がある(アプリのビルドで作られる)。
- 無いパス: `BUNDLE_EDITOR_NODE=<作業フォルダ>/no-such-node`(ファイルを作らない)。
- 古い版: 作業フォルダの `old-node` に、`v22.17.0` を出して 0 で終わる sh のスクリプトを置き、chmod 755 にする。
- 起こせない: `old-node` と同じ中身の `noexec-node` を chmod 644 で置く。
- `PATH` に無い: `BUNDLE_EDITOR_NODE` を消し、`PATH` を作業フォルダの空のフォルダ `empty-bin` だけにする(手順 L で渡す `env` だけを変える)。

### 2.22. Windows の実機で流すケース

- note に「Windows の実機でだけ流す」と書いたケース(FT-112〜FT-114)は、Windows 11 の実機で、`PATH` に Node 22.18 以上を入れ、`bundle-editor/` をビルドして流す。devcontainer で流すときは実施不能として記録する。
- 手順 L は、`xvfb-run`・SwiftShader の引数・`--disable-dev-shm-usage`・`--no-sandbox` を付けずに行い、`TMPDIR` の代わりに `TEMP`・`TMP` をケースの作業フォルダの `tmp` にする。判定 E の (3) は `TEMP` の下で見る。
- プロセスの有無は PowerShell の `Get-Process -Id <pid>` で見る(見つからなければ無い)。

### 2.23. 配布物(手順 B・手順 U・手順 W。FT-117 以降)

- 手順 B(組み立て): `bundle-editor/` で `npm run package:win -w @bundle-editor/app`(詳細設計 §3.17)を 1 コマンドで実行し、終了コード・標準出力・標準エラーを採る。実行の直前に `git rev-parse HEAD` と `git status --porcelain -- bundle-editor` の出力を控える。`BUNDLE_EDITOR_PACKAGE_MAX_MB` はケースが示すときだけ立てる。「手順 B(残す)」は末尾に `-- --keep-work` を付ける。
- 出力 `bundle-editor/release/` とキャッシュ `bundle-editor/.package/cache/` は gitignore の生成物で、後のケースと Windows の実機のケースが使うので消さない(キャッシュを加工したケースは自分で元へ戻す)。手順 B(残す)で残った `bundle-editor/.package/work/` はそのケースの後片付けで消す。
- 手順 U(中身を見る): devcontainer に 7z が無いので exe は開かず、手順 B(残す)の展開済みフォルダと exe に詰めた書庫の写しを app の `7zip-bin` の 7za で見る(詳細設計 §2.15・§5.28。置き場と判定 U は test-functional/package.yml の冒頭)。展開済みフォルダを展開先の最上位とし、詳細設計 §2.13 の置き場として読む。試験対象のスクリプトのコードは使わない。
- 実行形式の判定: 先頭が `MZ` で PE ヘッダの Machine が 0x8664 のものを Windows x64(外側の exe は 0x14c の x86 も可)、先頭が `\x7fELF` のものを Linux、`\xcf\xfa\xed\xfe`・`\xca\xfe\xba\xbe` のものを macOS の実行形式とする(Python の `struct` で読む)。
- 手順 W(Windows の実機): Windows 11 の実機に、手順 B の exe と、ケースが示す devcontainer の作業フォルダ(コピーと隣の `.mask.json`)を作業フォルダとして写し、空の `tmp` を作る。PowerShell で `BUNDLE_EDITOR_NODE` を消し、`PATH` を `C:\Windows\System32;C:\Windows` だけ、`TEMP`・`TMP` を作業フォルダの `tmp` にして、`Get-Command node` が見つからないことを確かめてから、その PowerShell から exe を起こす。操作は人が画面で行い(Playwright・口 H は使わない)、判定は画面の文字と PowerShell で読む。プロセスは `Get-CimInstance Win32_Process` の Name・ProcessId・ParentProcessId・ExecutablePath で読む。
- 後片付け(Windows): アプリを × で閉じ(残っていれば `Stop-Process`)、PC の作業フォルダをフォルダごと消す。
- パッケージとして起こした判定(機能設計書 §4.27)は Windows の配布物でしか作れないため、同梱の Node の見つけ方は Windows の実機のケース(FT-126)に置く。

### 2.24. 点群表示・一覧・ボリュームのケースの記号(FT-127 以降)

- 要素の指し方(data-testid): データセットの位置 k は上の枠の並び(`bundle_<serial>.json` の順)の 0 始まり。上の枠の行は `dataset-<k>`(選ぶのは `dataset-pick-<k>`、今いる印は `dataset-here-<k>`、点群の目は `dataset-cloud-<k>`、色の見本は `dataset-color-<k>`(属性 `data-color` が今の色)、「#」は `dataset-numbers-<k>`)。下の枠の行は `pano-<k>/<番号>`、見出しは `pano-list-title`、境目は `left-splitter`。押している状態は `aria-pressed`、薄くしている状態は `getComputedStyle` の `opacity` が 1 未満であることで見る。
- 点群表示の右下: 点数の表示は `cloud-counts`(「表示 n / 上限 m 点」。n・m は桁の区切りを除いて読む)、点の色 `cloud-color-mode`、エッジの強調 `cloud-edl`、点の大きさ `cloud-point-size-mode`・`cloud-point-size`、上限 `cloud-budget`。視点の欄は `cloud-view-bar`(`cloud-crop`・`cloud-perspective`・`cloud-ortho`・`cloud-orient-top|bottom|side|bird`)、回り込みの行は `cloud-orbit-row`(`cloud-orbit-slider`・`cloud-orbit-angle`・`cloud-orbit-ok`)。
- 準備を待つ: 点群を押し、`status-loading` から準備の進みが消えるまで待ち、続けて落ち着くのを待つ(上限 180 秒)。
- 落ち着くのを待つ: 視点を変えた後、n が 2 秒変わらず、2 秒おきに採るビューのスクリーンショットが「変わらない」になるまで待つ(上限 60 秒)。点群表示のスクリーンショットは、ケースが別に示さなければ落ち着いてから採る。ドラッグは動かし終えてから 200 ms 置いて離す(慣性を付けない。機能設計書 §2.10.1)。
- 手順 U2(覚えた設定を分ける): 手順 L の `args` に `--user-data-dir=<作業フォルダ>/ud` を足す。比率・データセットの色など、アプリが覚える値が前の実行から独立する。同じケースで起動し直すときも同じフォルダを渡す。
- 垂直の 2 点 a・b: a は手順 V の矩形の s。b は a + (dx, −dy) を dx が 160・0・−160、dy が 120・200・280 の順の組で試し、「垂直のボリューム」で a から b までドラッグして一覧に項目が足された最初の組(試し置きは Ctrl+Z で消す)。
- 色の画素数 N(S, c): スクリーンショット S のうち、3 チャネルとも色 c から ±16 に入る画素の数。
- 道具の行: 道具は `tool-<道具>`(`select`・`volumeRect`・`volumePolygon`・`maskRect`・`maskPolygon`。垂直のボリュームは表示名「垂直のボリューム」で引く)、知らせの行は `edit-notice`。ぼかしの設定は `blur-method-gaussian|mosaic|fill`・`blur-strength-range`・`blur-strength-input`・`blur-fill-color`、点群の処理は `cloud-process-cut|blur|mosaic|fill`・`cloud-process-strength-range`・`cloud-process-strength-input`・`cloud-process-fill-color`。色を選ぶ枠は `<接頭辞>-picker` で、見本 `<接頭辞>-swatch-<i>`(属性 `data-color` が色)・「その他の色…」`<接頭辞>-other`・「既定に戻す」`<接頭辞>-reset`。
- 属性の欄: 処理は `attr-panorama`・`attr-point-cloud`(選択欄)、強さは `attr-pano-strength-range|input`・`attr-cloud-strength-range|input`、色は `attr-pano-fill-color`・`attr-cloud-fill-color`。マスクの一覧の項目は `mask-<id>`、削除のボタンは `mask-remove-<id>`。
- プレビューの札: `preview-busy`(パノラマ)・`cloud-preview-busy`(点群)、道具の列の回る印は `preview-busy-spin`・`cloud-preview-busy-spin`。

## 3. 方針

- **層の分担**: 機能試験は CLI の外から見える振る舞い(各コマンドの表示・`--json`・出力先の扱い・終了コード 0/1/2・非破壊・§4.4 の異常系の表の各行)を見る。nvr のタイルへの段・面・行・列の割り当て、深度の mm への換算、morton の復号、PLY の頂点ごとの値、プロジェクトファイルの知らない項目の書き戻し、ZIP64・同名エントリの扱いは CLI からは観測できないため、合成データの単体試験([test-unit.md](test-unit.md))が持つ。
- **総合試験との棲み分け**: 受入基準(両サンプルの全エントリ一致・件数・座標変換の数値・IVION への取り込み・`hash` の据え置き・性能・メモリ・ネットワーク・他 OS・辞書)は総合試験([test-system.md](test-system.md))が持つ。機能試験は同じ入力を使っても、表示の項目・出力のヘッダ・コマンドの選択肢・異常系で判定する。
- **マスクの適用の分担**: 機能試験は、範囲が式から決まる 2D マスクのタイルと画素、深度を一定にした加工品での隠れ(全部見える・全部隠れる・許容 τ の境目)、点の内外と色、レポートと実際の差分の一致を見る。実物の深度での隠れの縁・余裕の幅・継ぎ目の画素の値・ぼかしの値そのもの・再符号化の品質は、合成の nvr を使う単体試験が持つ(機能設計書 §4.5)。実物の見た目は実物レビューと総合試験が持つ。
- 大文字小文字を区別しない同一パスの判定(Windows・macOS)は devcontainer(Linux)で観測できないため、機能試験では扱わない。
- アプリの分担(機能設計書 §4.16): 機能試験は、画面の構成と押せる状態・一覧と状態の欄の値・地点の移動の 4 つの入口と途中の取り消し・段の上がり方・表示の切り替え・マーカーの出る / 出ないとクリック・2D 地図の階とマーカー・プロジェクトファイルの開く / 保存・§4.14 の異常系・非破壊とオフライン・辞書の引き方を見る。マーカーの距離・階・隠れの判定の境目、ノードの選び方、地図の置き方の数値、タイルの区画と方向の対応は単体試験が持つ。見た目・滑らかさ・クロスフェードの見え方・30 秒と 2 秒の目安・キューブの面の向きは、GPU のある Windows の実機で実物レビューと総合試験が持つ(devcontainer はソフトウェア描画のため、表示の速さは判定しない)。
- 未保存の印と、閉じる・切り替える前の確認は、編集の操作で中身を変えて確かめる(FT-90〜FT-92)。
- 編集の分担(機能設計書 §4.26): 機能試験は操作の結果を一覧・属性・窓の題・保存したファイルで、書き出しを CLI の結果との一致・後片付け・CLI の引数と環境変数で見る。重ね表示とプレビューは画素の変化だけを見て、範囲の一致は総合試験、ハンドルの式・丸め・上限は単体試験、追従の速さは実機が持つ。
- 点群表示の操作(機能設計書 §2.10.1〜§2.10.9)は、操作の後のビュー・2D 地図・点数の表示・状態の欄の変化と、元へ戻す操作で元の画に戻ることで見る。回る角度・動く量・慣性の時間・向きのボタンの角度・クロップの箱の大きさとハンドルの動きの値は単体試験が持ち、操作感は実物レビューと総合試験が持つ(機能設計書 §4.16)。
- 色・太さ・点線・塗りの見え方(マーカー・番号・ボリューム・クロップのハンドル・正距円筒の枠)は、決まった色の画素の数え(§2.24 の N)で、その色の物が出る・消える・増える・減ることだけを見る。
- Windows でしか起きないことは FT-112〜FT-114(§2.22)と FT-124〜FT-126(§2.23)に分ける。配布物の組み立て・照合・中身・出自は devcontainer で見る(FT-117〜FT-123。機能設計書 §1.6.5)。CLI の入口が無いときは共有のビルド成果を動かさずに作れないため単体試験が持つ。

## 4. 最新の実施状況

結果の正は [`test-functional-results.yml`](test-functional-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 最終実施: 2026-10-31(配布物 FT-117〜FT-123: 合格 7。FT-124〜FT-126 は Windows の実機が要り実施不能。通算は合格 120 / 不合格 0 / 実施不能 6)
- 実施したタスク: [20261031-bundle-editor-windows-package](../../tasks/doing/20261031-bundle-editor-windows-package.md)(実施記録は結果ファイルの meta.last_run)

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
