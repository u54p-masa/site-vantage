---
id: 20261103-site-vantage-mesh-reconstruction
type: feature-modify
title: SiteVantage — 指定した箱の中の点群をメッシュ化し、パノラマと見比べて空間を塞いだ面と穴を自動で直す
feature: site-vantage
target: site-vantage/(main の処理の実行と保存、renderer のメッシュの表示と見比べの画面)と、処理の部品(AI ラベル付けの推論の部品に CPU だけの処理を足す)
status: doing
created: 2026-11-03
issue: "2026-11-03 のユーザー指示「指定した矩形のメッシュ化を行いたいが、まず Poisson で面を張ったあとにそのメッシュとパノラマ写真を見比べておかしいところを自動でなおさせたい」「SiteVantage の機能として追加したい」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 箱の中の点群のメッシュ化と、パノラマによる自動の修正(機能の修正・改造)

## 1. やりたいこと

利用者が 3D の上で指定した箱(矩形と高さの範囲)の中の点群から面(メッシュ)を張り、張った面を同じ座標系にあるパノラマ写真と突き合わせて、Poisson 法が空間に張ってしまった膜と、点の抜けでできた穴を自動で直す。直し切れなかった怪しい箇所は印を付けて人に見せる。結果はこの PC に保存し、3D モデルライブラリへ登録して配置に使える。作業は `site-vantage-mesh` ブランチ(worktree `.claude/worktrees/sv-mesh`)で行い、後で `site-vantage` へ取り込む。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- 指定した矩形の範囲をメッシュ化する。
- まず Poisson で面を張り、そのメッシュとパノラマ写真を見比べて、おかしいところを自動で直す。

事実(2026-11-03 に調べた。版・ライセンス・コードの公開は設計の中で確かめる):

- パノラマと点群は IVION の同じ座標系にあり、撮影位置と向きが分かる。これにより、各パノラマの位置から見た面の見え方を計算でき、写真と画素ごとに突き合わせられる。
- Poisson 法の面張り(Open3D、MIT)は開いた空間・点の抜けに膜を張る。膜は「パノラマの位置から実際に見えた点までの視線を、手前で遮る面」として幾何だけで見つけられる。
- パノラマ 1 枚から実寸の深度を出すモデルがある(Depth Any Panoramas、CVPR 2026。代わりの候補は DepthMaster・MoGe)。GPU が要る。
- 粗いメッシュを初期値にして画像で形を詰める手法(OMeGa、2DGS 系)は計算が重く、今回は採らない(次の段階の候補として設計に記す)。

オーケストレータが置いた前提(ユーザーが後で変えられる):

- 範囲の指定: クロップ表示(§3.9)の箱をそのまま使う。クロップ中に「この範囲をメッシュ化」を始める。箱は軸にそろった直方体(平面図の矩形 + 高さの範囲)で、新しい指定の UI は作らない。
- 処理の場所: 面張り・修正・切り出しは AI ラベル付け(§3.14)の推論の部品(別配布の Python のプロセス)に足す。**CPU だけで動く処理(面張り・膜の削除・切り落とし・点群との差)は GPU の無い PC でも使えるよう、部品の導入に「CPU のみ」の形を足す**(推論の部品の互換の表と導入の前の点検に、GPU が無くても入れられる形を加える。取り込みのときの申し送り)。GPU が要るのは穴の補完(深度推定)と見比べの指摘(Qwen3-VL)で、GPU の無い PC ではその 2 つを飛ばし、飛ばしたことを結果に残す。
- 面張りの手順:
  1. 箱を各辺 1 m 広げた範囲の点を全解像度で読む(体積の計測 §3.10 の読み取りの経路。IVION で非表示の点は使わない)。
  2. ボクセルで間引く(既定 2 cm)。法線は近傍の主成分で推定し、向きはその点を写した最も近いパノラマの位置の側へそろえる(撮影位置が分かるので、法線の向きの曖昧さが無くなる)。
  3. Poisson で面を張る(深さは既定 10。箱の大きさに応じて 9〜12 を自動で選び、利用者が変えられる)。
  4. 点の密度の低い面を削る(密度の下位 1%。利用者が変えられる)。
  5. 膜の削除: 各パノラマの位置から、見えた点(`.nvr` の奥行きのタイルがあればそれ、無ければ点群から作る奥行き)への視線が手前のメッシュに当たれば、その面は空間を塞いでいるとして削除する。1 つのパノラマでも塞いだと判定した面は削る(保守的に削る)。写り込んだ人・仮置きの物・ガラスはマスク(推論の部品があれば SAM 3.1 の切り出し、無ければ判定しない)で比較から外す。
  6. 穴の補完(GPU があるときだけ・任意): メッシュを各パノラマの位置から描き、写真では面が写るのにメッシュが無い・奥にある画素を見つける。その画素の深度をパノラマの深度推定(実寸。点群の奥行きで尺度と偏りを補正する)から取って点を補い、2〜5 をもう 1 回だけ行う。
  7. 元の箱で切り落とす。切り口は開いたまま(閉じない)。
  8. 色は頂点色(近い点の色)。パノラマから投影するテクスチャは次の段階(対象外)。
- 結果の確認(見比べの画面): 3D にメッシュを点群と切り替え・半透明で重ねる。パノラマを選ぶと、写真とその位置からのメッシュの描画を並べる・重ねる(スライダー)。自動の印は 3 種: 点群との距離が閾値(既定 5 cm)を超える面、補完で足した面、塞いだ疑いが残る面(一部のパノラマだけで塞いだと判定した面)。GPU があれば Qwen3-VL に写真と描画の 2 枚を見せて違う場所を挙げさせ、4 つめの印にする(直すのは人。VLM の指摘は参考の扱い)。人の直しは、面を選んで削る・やり直す(条件を変えて再生成)の 2 つだけ。頂点の編集はしない。
- 保存: 結果(GLB)と条件・統計(点数・面数・削った面の割合・補完した面の割合・印の数・飛ばした段とその理由)を、3D モデルの配置と同じ保存先の口を通してサイトごとに保存し、一覧から開き直せる。3D モデルライブラリ(§13 後半)のアイテムとして登録でき、配置に使える。PLY の書き出しも持つ。
- 進捗と取り消し: 段ごとに進捗を出し、取り消せる。処理中も表示を止めない(処理は別プロセスなので renderer は止まらない)。
- 依存: 推論の部品の起動と口(sv-ai)、パノラマ写真の復号(sv-ai)、全解像度の点群の読み取り(sv-volume)、キャッシュと PIN(sv-cache)、クロップの箱(sv-crop)、保存先の口とライブラリ(sv-model3d)。設計と単体試験仕様は先に進め、実装はこれらを `site-vantage` へ取り込んだ後。
- 番号の帯: REQ-200〜229 / AC-420〜479 / 要件 §3.16・§4.16・§5.16・§6.16(`requirements/mesh.md`)/ 機能設計 §16(`functional-design/mesh.md`)/ 詳細設計 §17(`detailed-design/mesh.md`)/ UT-2000〜2199・UT-W1100〜W1199(`test-unit/mesh*.yml`)。本体の編集は目次への 1 行の追加にとどめる。
- 進め方(ユーザーの方針): 総合試験仕様の作成・Codex レビュー・負荷と異常系の試験は後でまとめて行う。機能試験仕様は正常系の基本の分だけ書く。
- 対象外: パノラマからのテクスチャ、形を画像で詰める最適化(OMeGa 系)、3DGS、複数の箱の結合、頂点の編集、GLB・PLY 以外の形式、建物全体の一括のメッシュ化。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 要件・機能設計・詳細設計(推論の部品の CPU のみの形と、見比べの画面の UI 図を含む)— 要件 `requirements/mesh.md`(REQ-200〜224・AC-420〜467)と機能設計 §16(`functional-design/mesh.md`・`mesh-run.md`、UI 図 `ui/mesh`・`ui/mesh-panel-states`・`ui/mesh-compare`、フロー図 `diagrams/mesh-flow`)、詳細設計 §17(`detailed-design/mesh.md`・`mesh-infer.md`)
- [x] 2. 単体試験仕様(`test-unit/mesh-*.yml` の 9 パーツ 197 件。UT-2000〜2192・UT-W1100〜W1173)
- [x] 3. 実装 → 単体試験(依存するブランチの取り込みの後)
- [x] 4. 正常系の基本の機能試験仕様と E2E の見本
- [ ] 5. 【対話】実物レビュー(Windows の exe。4 機能をまとめて見る。2026-11-04 にセッションを区切ったため未実施)
- [ ] 6. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録

- 試験仕様の順序(`flow`)と理由: impl-first。膜の削除と穴の補完の効き目は実物の点群とパノラマで見て判断するため。
- 試験のデータ: devcontainer からは RTX 2060(6 GB、WSL2 の `/dev/dxg`)が見えるが、SAM 3.1 は 6 GB に収まらない(2026-11-03 の実測。mesh-reconstruction の記録)ので、単体試験は GPU に頼らない。面張り・膜の削除・切り落としは CPU で動くので、箱の部屋(開口が 1 つ、壁の一部に点の抜け)を偽 IVION の点群とパノラマの位置として生成し、膜が消えること・開口が開いたままになること・切り口が箱に一致することを数値で確かめる。深度推定と Qwen3-VL は偽の推論(決まった深度・決まった指摘を返す)で試験し、実モデルの確認は利用者の GPU の PC で行う。
- 取り込みのときの申し送り(sv-ai 側): 推論の部品の互換の表・導入の前の点検・段(機能設計 §14.2)に「CPU のみ」の形を足す。推論の口の通り道(`lanes`、プレートの読み取りの申し送りと同じ)に CPU の面張りの要求を載せる。 → 片付け済み(取り込みの後の設計の合わせ。sv-plate の種類と sv-bim の点の束・`boxFraction` は両者の取り込みまで持ち越し)
- 設計の中で確かめること: Depth Any Panoramas のコードの公開とライセンス(採れなければ DepthMaster・MoGe)。Open3D の Poisson の Windows の wheel と Python の版の互換(推論の部品の Python 3.12 以上と合うか)。
- 要件の清書(2026-11-03、requirements-author を opus で。`upstream_model: opus` に従う)の要確認への決定(推奨案で決定):
  1. 印の 3 種め(§2 の「一部のパノラマだけで塞いだと判定した面」)は、決定事項の「1 つでも塞いだと判定した面は削る」と矛盾するので、「塞いだかを決められなかった面」(奥行きが無い方向・マスクした方向でだけ当たった面)とし、削らずに印を付ける(REQ-207・REQ-214)。
  2. クロップの箱は鉛直の軸の周りに回せる(REQ-51)ので、回した箱もそのまま使う(REQ-203・AC-426)。§2 の「軸にそろった直方体」は「クロップの箱」に読み替える。
  3. 写り込みのマスクが使えない PC では、写り込みを外さずに膜を判定し、外さなかったことを統計に残す(REQ-208)。
  4. 本体 §2.2 の 2 行(パノラマの表示・体積の計測以外の分析機能)を、メッシュ化を含める形にオーケストレータが直した。
  5. 補った値(使うパノラマは撮影位置が広げた範囲の中にあるもの、保存は名前を付けて手で、やり直しは人が削った面を引き継がない、実行は AI のラベル付けと合わせて 1 つずつ、条件の範囲と点の数の上限 5,000 万・下限 1,000)は §6.16.4 に挙げたとおり採る。
  6. 3D モデルの配置・ライブラリの要件は参考の文書で §7(REQ-90〜133)なので、本文もそれに従って §7 と書いた(機能設計は §13)。
- 取り込みのときの申し送り(sv-ai 側、追加): REQ-140(GPU の条件を満たさない PC では実行できない)と REQ-141(導入の前の点検が GPU とドライバを求める)を、CPU のみの形(REQ-201)を許す形に直す。 → 片付け済み(取り込みの後の設計の合わせ)
- 機能設計 §16 の清書(2026-11-03、functional-designer を opus で)の要確認への決定(推奨案で決定):
  1. **取り込みのときの申し送り(sv-model3d・sv-ai 側)**: 保存先の口の配置の置き場に「メッシュ化の結果」の種類を足し、3D モデルのタブの一覧からは外す(§13)。推論の口に「入力を分けて送る」操作(開く・塊を送る・閉じる)と、資源の不足に足りない資源の種類(GPU のメモリ・PC のメモリ・一時ディスク)を足す(§14.16)。メッシュ化は GPU のメモリ不足ではその段階を飛ばし、PC のメモリ不足では止める(§14.11 の「GPU のメモリ不足なら止める」と扱いが違うことを §14 に書く)。`ai:status` にメッシュ化・穴の補完・写り込みのマスク・指摘の判定を足す。 → 片付け済み(取り込みの後の設計の合わせ)
  2. 見比べの画面のために、軸にそろえた正距円筒の写真を `mesh:pano-image` で renderer へ渡す(AI のラベル付けの「パノラマの画像は renderer へ渡さない」の例外。推論に渡す画像は main の外へ出さない)。
  3. 推論の部品が無い PC では、保存した結果を開いて 3D で見る・登録・PLY の書き出し・削除は残し、見比べとやり直しは出さない(§16.8.7)。
  4. やり直しの前の確認は、人が面を削っているときに加えて、保存していない結果を捨てるときにも出す。
  5. CPU のみの形は、導入の前の点検で GPU とドライバの項目だけが満たされないときに出す。GPU のある PC がわざわざ CPU のみを選ぶ道は作らない。
  6. 未解決の事項(§16.13: Depth Any Panoramas のコード・重み・ライセンス、Open3D の Windows x64・Python 3.12 の配布物、Poisson の再現性(AC-428)、`.nvr` の奥行きのタイルの有無、写り込みの語、メモリと時間の上限)は詳細設計と実装の前に確かめる。
- 他ブランチの文書への参照(2026-11-03、オーケストレータの決定): AI のラベル付け(sv-ai、§14/§15)と 3D モデル(sv-model3d、§13/§14)の文書はこのブランチに無い。sv-ai を取り込もうとしたところ、目次と単体試験の yml の 8 ファイルで衝突したので取り込まず(`git merge --abort`。作業ツリーに未コミットの変更は無かった)、設計者には書き出したコピー(読み取り専用)を渡し、本文では節番号と「(site-vantage-ai ブランチで設計中)」の添え書きで指すことにした。取り込みの順は ai → model3d → mesh とし、そのときに参照を確かめる。着手時の機能フォルダの大きさは 6,400 KB。
- 詳細設計 §17 の作成(2026-11-03、detailed-designer を opus で。`detailed-design/mesh.md` 51.1KB(上限の手前で、次に足すときは削るか分ける)・`mesh-infer.md` 31.8KB、図 `diagrams/mesh-detail-build`)。オブジェクト化(§20)が共用する前提 3 つ(切り落としが元の面の番号を返す・`fixed` の点を除く法線・光線の画素の絞り込み)を入れ、名前は §20 の仮置き(`sv_inference/mesh/stages.py`・`mesh/child.py`)に合わせた。GLB と PLY は機能設計 §16.1・§16.5.8 のとおり main の TS が正のメッシュ `mesh.svf` から書く。要確認への決定(推奨案で決定):
  1. `mesh:prepare` に点の数の見積もり、`mesh:save` に指摘の ID から面の番号への対応を足し、機能設計 §16.7 の表にオーケストレータが書き足した。
  2. `.nvr` の奥行きのタイルの形が分からないので `nvr-depth.ts` は常に「無い」を返す(既知の制約。実データで確かめたら直す)。
  3. 代表の点の数の見積もりとメモリの係数は仮置き(§16.11 の測定で決め直す)。
  - **取り込みのときの申し送り**: sv-ai(`REQUEST_KINDS` に `meshBuild`・`panoDepth`・`meshCompare`、`InferenceProvider` に `openInput`・`sendInputPart`・`closeInput`・`resultPart`、`JobEvent` の `stage`・`ratio`・`detail`、`Capabilities.limits` の `meshBuild`・`workFreeBytes`、`FailureKind` の `resource` の `reason`、`AiStatus.mesh`、`pano-protocol.ts` の `meshGrid`・`meshDepth`・`meshFaces`、JPEG の符号化、`inference-record.ts` の `form` と CPU のみの形、`llama_server.py` の結び付けの `childproc.py` への切り出し)、sv-model3d(配置の記録の種類 `model`・`meshResult`、`FileRole` の `marks`、`UnsavedGuardService` の未保存のメッシュ化の結果)、sv-plate(`run-lock.ts` の持ち主 `mesh`)、sv-bim(点の束を §17.3.3 の入力の操作へ寄せる、`/v1/job-progress` の答えの `state`・`result`・`failure`、`boxFraction` を 1 つにまとめる)。 → 片付け済み(取り込みの後の設計の合わせ。sv-plate の種類と sv-bim の点の束・`boxFraction` は両者の取り込みまで持ち越し)

### 4.1. 単体試験仕様(2026-11-03、unit-test-spec-author)

9 パーツ 193 件(UT-2000〜2192・UT-W1100〜W1173。blackbox 165・whitebox 28、priority high 39)。形は sv-bim の単体試験仕様にそろえた。UT-2160 に accepted_constraint(GPU の無い PC では点の抜けが補われない。§6.16.3)。検査は check_docs_yaml・check_unit_test_ids・check_design_refs・lint_docs・check_test_results すべてエラー 0(check_spec_source_paths の 6 件は worktree に `ng-apps/node_modules` が無いためで、`/workspace` では 0 件)。

要確認への決定(推奨案で決定。1〜4・6・7 は実装の前に詳細設計 §17 と機能設計 §16 へ反映し、該当ケースを直す):
1. 0.1 mm の丸めは TS と Python の両側で「0 から遠い側への四捨五入」(`Math.round` と Python の `round` は使わない)。§17.5.3・§17.8 に書き、`mesh-voxel.json` に .5 と負の値の組を入れる。
2. ボクセルの表の上限(2 GiB)は `MeshRun` の構築の引数で差し替えられるようにする(UT-2095)。1 項目の大きさは詳細設計の 36 バイトが正で、機能設計 §16.5.3 の 40 バイトを直す。
3. `trim_density` の閾値は 0 始まりの添字(UT-2139 のまま)。
4. `rays` を渡さないときは「見えた画素と決められない画素」から光線を出す(§17.7.8 が正。決められない画素で当たった面に「塞いだ疑い」を付けるため)。§17 の表を直す。
5. クリックの選択の法線の差は、当たった面と比べる(UT-2110 のまま)。
6. 使うパノラマの並びは、箱の中心からの距離で近い順(UT-2017 のまま)。§17 の文言を「箱の中心から」にそろえる。
7. 理由のコード: `mesh:points` の seq の飛びは `badRange`、`checkBuildInputs` の準備の途中のパノラマ・塊の数の不一致は `inputIncomplete`、`mesh:prepare` で準備のできていないデータセットは `datasetNotReady`。§17.3.2 の表に足し、ケースを足す。
8. Poisson の再現性を固定するケースは作らない(§17.13 の未確認のまま)。
9. `test-unit.yml` の meta の並べ直しと、他ブランチのファイルを指す spec_file は、取り込みのときに直す。
- 決定 1・2・4・6・7 の反映(2026-11-03、detailed-designer を opus で。§16.5.2・§16.5.3・§16.7・§17.3.2・§17.4.1・§17.5.2・§17.5.3・§17.7.1・§17.8・§17.10、約 0.5KB。`mesh.md` は 51,162 バイト)。ケースは UT-2022・2033・2091・2095・2143 を直し、UT-2026・2068・2069・2163 を足した(197 件)。seq の飛び(`badRange`)は飛んだ塊の点を取り戻せないので「実行の失敗」とした作成者の判断を採る。`test-unit.yml` の meta と `test-unit.md` の件数はタイル化の単体試験仕様と一緒に直す。
- 実装の前の待ち(2026-11-03): 設計と単体試験仕様まで済み。3D モデル(sv-model3d)は `site-vantage` に取り込み済みで、最新の `site-vantage` をこのブランチへ取り込んだ。実装は、推論の部品と推論の口を作る AI のラベル付け(sv-ai。別セッション rvc-c15-00 で実装中)が `site-vantage` に入ってから、それを取り込んで始める。取り込んだら、本文の「(site-vantage-model3d ブランチで設計中)」の添え書きを外し、各記録の「取り込みのときの申し送り」を片付ける。 → sv-ai は取り込み済み(4a88a4dfe)。添え書きと申し送りは片付け済み(取り込みの後の設計の合わせ)
- SAM 3.1 の実測(2026-11-03、この PC の RTX 2060 6 GB・WSL2、PyTorch 2.11 cu128、facebookresearch/sam3 f1647e8): `sam3.1_multiplex.pt` の `detector.*` は静止画のモデル `build_sam3_image_model` に読める(欠けは使わない 4 段目の `convs.3` の 4 個だけ。`scalp=1` で捨てる段)。FP32 の重み + BF16 の autocast で、重みは 3.4 GB、ピークは 7.3 GB で 6 GB を超え、WSL2 の共有メモリへあふれて画像 1 枚の特徴づけが 10〜17 秒、語の指示 1 つが約 2 秒。背骨だけ BF16 にするとピーク 6.4 GB で、検出が目に見えて落ちる(pipe 7 → 2)ので使えない。FP16 の重みは型の食い違いで動かない。工場のパノラマ(Poly Haven `industrial_workshop_foundry`、CC0)では pipe・floor・ceiling・window(事務所の窓)は正しく切れ、column(H 形鋼の柱)・door・crane は 0 件。→ AI のラベル付け(sv-ai)へ申し送り: GPU の下限 6 GB では足りず 8 GB 以上を推奨とする要否、柱を拾う語の指示の見直し。本機能への影響: 写り込みのマスク(REQ-208)は person を拾えるかが要で、人の写った画像での確認が残る。

### 4.2. 取り込みの後の設計の合わせ(2026-11-03、detailed-designer を opus で)

sv-ai の取り込み(4a88a4dfe)の後に、§17 と機能設計 §16 を sv-ai・sv-model3d の実装済みの形に合わせた。`detailed-design/mesh.md` を §17〜§17.3(34.8KB)と新しいパーツ `mesh-main.md`(§17.4〜§17.6、23.1KB)に分けた。仕分け(a: 実装済みに合わせた / b: このタスクの実装で sv-ai・sv-model3d のコードに足す / c: こちらを直した / 持ち越し: 取り込んでいないブランチ):

- 互換の表・導入の前の点検・段に CPU のみの形: b。`install-check.ts` の `runInstallCheck`(`CheckInput.variant`・CPU のみの申し出)、`install-job.ts`(段 `askCpu`・操作 `continueCpu`)、`inference-record.ts` の `InstalledVersion.variant`、`manifest.ts` の `variant`、`ai-judge.ts`(理由 `cpuOnly`)、`scripts/package-inference.ts` の `--variant cpu`(§17.1.6・§17.7.12)。機能設計 §14.2.2 に 1 段落を足した。
- 記録の `form`(`gpu`・`cpu`): c。sv-ai の `form` は置き方(`native`・`wsl`)で使われているので、CPU のみの形は `variant` に改めた(§17.3.2・§17.7.12)。
- 通り道 `lanes` に CPU の面張り: c + b。機能設計 §14.16.2・§14.3.3 の「CPU は GPU と並べてよい・GPU は 1 つずつ」と §16.3.3 は矛盾しないので §16 はそのまま。名前は sv-plate の設計の `laneOf(request)`・`Capabilities.lanes`・`lanes.py` にそろえ、メッシュ化の実装が作る(下の決め事 1)。
- REQ-140・REQ-141 を CPU のみの形を許す形に: b(文書)。`requirements/ai-label.md` の 2 つの項目に 1 文ずつ足した。
- 保存先の口の配置の置き場に「メッシュ化の結果」の種類: c。3D モデルの配置の記録 `PlacementRecord` は CAD の配置の形に固定されているので、配置の記録とは別の「結果の置き場」を保存先の口に足す形にした(`listResults`・`getResult`・`putResult`・`removeResult`、`Area` の `results`、`FileRef` の `result`。版・準備と公開・`prepareCopy`・回収は配置の記録と同じ規則。§17.2.4・§17.4.5)。足す先は `storage-provider.ts`・`local-storage.ts`・`local-paths.ts`・`local-staging.ts`・`memory-storage.ts`・`faulty-storage.ts`(b)。機能設計 §16.1・§16.9.1 の置き場の文言を直した。
- `FileRole` の `marks`: b(main の中の型だけ。IPC の `isFileRole` は受けない)。
- 推論の口の入力を分けて送る操作(`openInput`・`sendInputPart`・`closeInput`・`resultPart`): b。`inference-provider.ts` の `InferenceProvider`、`local-provider.ts`、`inference-client.ts` の `InferenceOp`・`OP_TIMEOUT_MS`。機能設計 §14.16.2 に 1 行を足した。
- HTTP の `jobId`: c。sv-ai の HTTP の要求 ID は正の安全な整数なので、`/v1/mesh-*` と `input_job.py` の `jobs/<…>/` は `requestId` に改め、取り消しは既存の `/v1/cancel` にした(§17.3.4・§17.7.2)。
- `REQUEST_KINDS` の `meshBuild`・`panoDepth`・`meshCompare`、`CheckReason` の `meshInput`・`depthSize`: b(`inference-provider.ts`)。機能設計 §14.16.3 に、種類はメッシュ化の章にもあることと、位置と点を載せる例外を足した。
- `JobEvent` の `stage`・`ratio`・`detail`: b。任意の項目として足し、`done`・`total` は 0・1 にした(§17.3.3)。
- `Capabilities.limits` の `meshBuild`・`workFreeBytes`: b(`ProviderLimits` に足す)。
- `FailureKind` の `resource` の `reason`: a。`JobResult` の失敗はもう `reason`(`AiReason`)を持ち、`gpuMemory`・`memory`・`disk` は `AI_STOP_REASONS` にある。`ClientErrorKind` に `memory`・`disk` を足すのだけ b。機能設計 §14.16.3 の資源の不足の行に、メッシュ化は資源ごとに扱いを変える旨を足した(§14.11 との違いの申し送り)。
- `AiStatus.mesh`: b(`shared/ai-api.ts` の `AiStatus`、`ai-service.ts` の `status()`)。`running` は sv-plate が足す項目で、`mesh` を入れる。
- `pano-protocol.ts` の `meshGrid`・`meshDepth`・`meshFaces`: b。`cancel`・`failure`(`panoCorrupt`・`responseShape`)・世代は今の約束のまま使い、`meshGrid` が写り込みのマスク用の 6 面も返して `.nvr` の復号を 1 回にした(§17.4.2)。
- JPEG の符号化: c。libjpeg-turbo ではなく、復号と同じ `@jsquash/jpeg`(mozjpeg)の `mozjpeg_enc.wasm` にした(§17.1.2)。`scripts/build.ts` の写しに足す(b)。
- `llama_server.py` の結び付けの `childproc.py` への切り出し: b。移すのは `_set_parent_death_signal`・`_WindowsJob`。子を長く生きるスレッドから起動する約束(§15.16.1)を添えた(§17.7.1)。
- `CancelToken`: b(オーケストレータの追加の決め事 4)。`segment.py` の `CancelToken`・`Cancelled` を新しい `progress.py` へ移し、`App._current` の 1 つを要求 ID ごとの表にする(sv-bim の設計と同じ形。メッシュ化が先に作る。§17.7.1)。
- データの読み方: a。データセットは `SiteSession.datasetViews()`、`.nvr` は `pano-source.ts` の `fetchNvr`(`PinSource`)、点は `FullResReader` と `sphereFilter`(§17.4.1・§17.5.2)。画像の一覧は `AiService` の控えを出す `siteImages(handle)` を足す(b)。
- IPC: c。`ai-ipc.ts` の `registerAiIpc` にそろえて `mesh/mesh-ipc.ts` の `registerMeshIpc` を `main.ts` から呼ぶ形にした(§17.1.1)。
- `UnsavedGuardService` の未保存のメッシュ化の結果: b(`UnsavedGuardDeps`・`confirm`)。
- 健康確認の null・確かめのコマンド: a。CPU のみの形の `serve` は `tier`・`precision`・`gpuMemoryUsedMiB` を null で返し、確かめは `verify mesh-sample` を足す(§17.7.12)。
- SAM の `samSlow`: c。写り込みのマスクの可否は変えず、節の状態の行に知らせを出す(§17.3.2)。REQ-208 の扱いは変えない。
- E2E の推論の部品: c。偽の推論の部品(`e2e/fake-inference/`)では面張りができないので、`install.ts` が `SITE_VANTAGE_TEST_INFERENCE_COMMAND` を `inference/.venv` の Python と `tests/fakes/run.py`(偽の深度・指摘・マスクを差し込む包み)に向け、記録の `variant` を選べるようにする(§17.8)。pytest は `inference/.venv`(Open3D あり・PyTorch なし)で流す(§17.11)。
- 画像の一覧の位置と向きが kke の実物で未確認: 既知の制約に足した(§17.13)。
- 実行の錠と通り道(オーケストレータの追加の決め事 1): b。`RunLock`(`main/ai/run-lock.ts`。持ち主 `label`・`mesh`・`meshTiled`・`plate`・`bim`・なし)・`AiStatus.running`・`LocalProvider` の通り道ごとの待ち行列・`lanes.py`(`App._gpu_slot` の置き換え)を、sv-plate の詳細設計 §16.1.4・§16.4 の形でメッシュ化の実装が作る(§17 冒頭の表・§17.1.6)。sv-plate は持ち主と種類を足すだけになる。
- CPU の要求とモデルの読み込み(決め事 2): c。`cpu` の要求は `_not_ready` でも受け、`ensureReady(tier)` の段の載せ替えをしない(§17.3.3・§17.1.6・§17.7.2)。
- `/v1/job-progress` の形(決め事 3): c。§17.3.4 の `{state, stage, ratio, detail?, result?, failure?}` を正とし、部材の当てはめが合わせる旨にした。
- sv-bim(点の束・`boxFraction`)と sv-plate の種類(`plateDetect`・`readText`): 持ち越し(両ブランチは未取り込み)。
- 本文の「(site-vantage-ai / site-vantage-model3d ブランチで設計中)」の添え書きを外した(要件・機能設計・詳細設計)。sv-plate・sv-bim の添え書きは残した。
- 単体試験仕様は直していない(影響するケースは成果報告に挙げ、単体試験仕様作成者へ渡す)。

### 4.3. 実装(2026-11-04、implementer を opus で 2 体。推論の部品の側と、アプリの側を 8 体に分けて同時に)

- 結果: pytest 141 件合格(行と分岐のカバレッジ 96%)、vitest 226 ファイル 3,325 件合格、typecheck・build 通過。仕様 197 件すべて `implemented: true`。単体試験の結果ファイルの記録は unit-test-runner の段で行う(未実施)。
- 突き合わせで直したもの: 調べ(probe)の深度推定の重みのキーをアプリの側の `depthModel` から設計どおり `depthWeights` へ。調べに作業の置き場の空き `workFreeBytes` を足した(推論の部品の側が出していなかった)。
- 仕様の直し: UT-2134 のパノラマの座標(P1 のほうが近く c の期待と食い違っていた)。UT-2155 は「境界の辺のすべてが開口か点の抜けの縁」を「開口の縁に境界の辺がある」へ(密度の切り落としが入り隅に小さな穴を開けるため)。UT-2161 は密度の切り落とし 0% で面張りする(既定の 1% では膜の判定の前に開口の膜が消え、マスクで残す面が無い)。作れない入力の言い直し(UT-2163 b・UT-2091 h の ±1.5、UT-2020 c の 1 バイト超え、UT-W1112 c のちょうど 64 MiB)と、UT-2048 a の「同じ画素」を「同じ方向の画素」へ。機能設計 §16.3.4 の `mesh-part` の上限に枠の見出しの分の注記。
- 設計への書き足し(実装者による): 詳細設計 §17.1.6・§17.2.4・§17.3.1〜§17.3.4・§17.4.1・§17.5.2〜§17.5.5・§17.7.1〜§17.7.12・§17.8。AI のラベル付けの実行の錠は終わりの合図が無いため、60 秒の無操作で返す(`LABEL_LOCK_IDLE_MS`)。
- E2E の段で片付けるもの: `e2e/fake-inference/install.ts` が `run.py` へ `--scenario` を渡し、`SV_FAKE_VARIANT`・`SV_FAKE_ROOT` を渡していない。面の隣接は今は main のスレッドで最初のクリックのときに作る(大きなメッシュで止まるなら worker へ移す)。範囲の行のパノラマの枚数・見比べの画面の中の「面を消す」・3D のパノラマの印のクリックで見比べを開く・指摘の文のクリックで箱へ向ける・経過時間の毎秒の描き直しは未実装。
- 配布物を作るときに確かめるもの: Windows の lock は pip で解いた Linux と同じ版を入れてある(uv が無いため。`uv pip compile` で確かめ直す)。Depth Any Panoramas の呼び方(TorchScript の `model.pt` を仮定)と深度推定のモデルの ID。
- 単体試験(2026-11-04、unit-test-runner を sonnet で): 9 パーツ 203 件すべて pass(`test-unit-results.yml`)。カバレッジの目標に届かないもの(試験は全 pass。異常系の試験の段で足す): TS の分岐で純関数の 100% 目標に mesh-api・mesh-box・mesh-plan・mesh-voxel・mesh-pointed・mesh-select、90% 目標に mesh-pano(69.0%)・mesh-service(65.7%)・mesh.service(44.8%)・mesh-run・mesh-glb・mesh-repository・mesh-input・mesh-output。Python は schema.py 93.2%(目標 100%)、measure.py 87.9%・childproc.py 89.6%。

### 4.4. E2E の見本で見つかった不具合の原因と対処(2026-11-04、debugger)

- 推論の部品が main の入力を 400 で拒む(全部のメッシュ化が止まる)の原因: main の `mesh-input.ts` は詳細設計 §17.3.4 どおりパノラマごとに `mask-<n>` を置くが、`schema.py` の `expected_blobs` は見出しの `mask` が真のときだけ `mask-<n>` を数え、`_blob_table` が `blob count` で拒んでいた。試験の部品(`mesh_inputs.header`・`mesh_room.build_input`)も同じ誤りで組んでいたので pytest では見えなかった。
- 対処: `expected_blobs` が `mask-<n>` をいつも数えるようにし(見出しの `mask` は `inputs.load` が中身を使うかだけを決める)、`mesh_room.build_input` は mask が偽でも全 0 の塊を書くようにした(タイル化の写しも)。詳細設計 §17.3.4 にこの決まりを書き足した。タイル化の入力は同じ `parse_header` を通るので同じ直しで直り、`meshLod` の `lod_blobs` は main の `tiled-rebuild.ts` と合っていた。部材の当てはめはこのブランチに無い。単体試験 UT-2195 を足した。
- `serve` の終わりの異常終了の原因: 標準入力の見張りが daemon のスレッドで `sys.stdin.buffer.read` を呼び、読む間 `BufferedReader` の錠を持つ。標準入力を開いたまま `/v1/shutdown` で終わると、インタプリタの終わりの処理が錠を取れず `Fatal Python error: _enter_buffered_busy` で落ちて core を書く(標準入力を閉じた終わりでは起きない。署名した `/v1/shutdown` で 4 回とも再現)。
- 対処: `server.py` の `watch_stdin` が、ファイル記述子のある流れを `os.read` で読むようにした(`BytesIO` などは従来どおり)。詳細設計 §15.1.3 の `__main__.py` の行に書き足した。単体試験 UT-2196 を足した(標準入力を閉じる・開いたまま `/v1/shutdown` の 2 通りで、終わりの値 0・「Fatal Python error」無し・core 無し)。
- 確認: E2E の見本 `e2e/mesh.spec.ts` は 1.0 分で pass。pytest(`test_mesh_room_tiled.py` を除く)・vitest 全体・typecheck・check_unit_test_ids・check_docs_yaml・check_design_refs・check_code_doc_refs・check_i18n_key_refs・check_test_results・lint_docs はエラー 0 で通った(pytest 211 件 pass・5 分 46 秒。vitest は 4,412 件のうち既知の揺らぎの ivion-client UT-18 だけが落ち、単独の再実行で通る)。

### 4.5. 中断時の残件(2026-11-04)

4 機能を `site-vantage` へ統合した時点でセッションを区切った。続きはフェーズ 5 の実物レビューから。実物レビュー用の exe は `site-vantage` の 7fae2ae4f から作った `temp/site-vantage-review/site-vantage-0.1.0-win-x64.exe`(gitignore 済み。作り直すときは `site-vantage/` で `npm run package:win`)。

- 実物レビューで見る点: 実行から結果まで・統計・印の 4 種類・パノラマとの見比べ・面の削除と戻し・保存と開き直し・PLY の書き出し。
- 機能設計にあって未実装: 範囲の行のパノラマの枚数、見比べの画面の中での面の削除、3D のパノラマの印から見比べを開く操作、指摘の文から箱へ向ける操作、経過時間の毎秒の更新。
- 実装で足した決まり(実データで妥当かを見る): 外れ値の除去を自作(ボクセルの 2 倍を下限)、Poisson は 1 スレッドで回す。
- 弱点: 薄い面で、いちばん近いパノラマが面の裏側にあると向きを誤る。
- Windows 向けの依存の固定(`uv pip compile`)がまだ。
- 総合試験仕様(+Codex レビュー 1 回)、異常系と負荷の機能試験仕様と E2E、カバレッジの穴の埋め(異常系の段で)。
- 機能試験仕様の全件の E2E の実行(今は正常系の見本だけが緑)。
