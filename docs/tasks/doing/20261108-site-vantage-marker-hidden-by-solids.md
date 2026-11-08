---
id: 20261108-site-vantage-marker-hidden-by-solids
type: bugfix
title: SiteVantage — 遮蔽 ON でもロケーションマーカーが配置した 3D モデルに隠れない
feature: site-vantage
target: site-vantage/src/renderer/view/view-engine.ts、site-vantage/src/renderer/view/mark-composite.ts、site-vantage/src/renderer/view/mark-overlay.ts、site-vantage/src/renderer/view/cloud-edl.ts、site-vantage/src/renderer/view/site-view-controller.ts、docs/features/site-vantage/functional-design/pano-map.md、docs/features/site-vantage/detailed-design/pano-map.md
status: doing
created: 2026-11-08
issue: "2026-11-08 ユーザー報告「マーカーが隠れてない」「遮蔽 ON でこの表示だよ」「遮蔽 OFF はちゃんと前面に見えてるよ」「よく調べて」。遮蔽 ON で、配置した 3D モデルの箱の手前の面の上に、床のロケーションマーカーの円盤(箱の中へ半分入ったもの)がそのまま描かれる"
interactive: false
flow: design-first
---

# SiteVantage — 遮蔽 ON でも置いた物に隠れないロケーションマーカー

## 1. 症状

- 点群の表示で遮蔽(`pano-markers-occlusion`)ON のとき、配置した 3D モデル(箱)の手前の面の上に、床のロケーションマーカーの円盤(箱の中へ半分入ったもの)が欠けずに描かれる。
- 遮蔽 OFF では円盤が前面に出る(設計どおり。これは変えない)。

## 2. 今の設計と仮説(調整役の調べ。2026-11-08)

- 設計(機能設計 pano-map §20.5.12、詳細設計 §21.4.16): ON の間、3D 表示は点群とほかの層を画面の外の描画先(色と深度)へ描き、合成で色を写し、深度は `MARK_OCCLUDE_BIAS_M`(0.3 m。床の円盤が床の点そのものに隠れないための寄せ)だけ奥へ寄せて書き、印を深度の比較付きで描く(`mark-composite.ts`。印の材質は `pano-view-controller.ts` の `setDepthTest(this.#occlusion)` で ON の間 `depthTest` 真)。
- 仮説 H1(有力): 0.3 m の寄せが置いた物にも効いている。円盤は半径 0.4 m で床にあり、箱の手前の面の後ろ 0.3 m(視線の奥行きで)以内の画素は隠れない。箱へ半分入った円盤の、入った部分の大半がこの範囲に入るので、ほぼ欠けずに見える。点群の壁に半分入った円盤も同じ理由で欠け方が小さいはずだが、床の点に隠れないための寄せなので点群では変えにくい。
- 仮説 H2: 置いた物の層の深度が比べる深度に入っていない(描画先へ描く順・MSAA の深度の解決・`depthWrite`・選択中の材質)。コード上は `cloud-edl.ts` の 3 段目で点群を除いたシーン(3D モデルの層を含む)を同じ描画先へ描いているので起きにくいが、実機で否定する。
- 切り分け: 偽 IVION の見本のサイトで、ロケーションマーカーの位置に箱を置き、遮蔽 ON で円盤の画素(箱の手前の面の上)が描かれるかを画で見る。次に `MARK_OCCLUDE_BIAS_M` を一時的に 0 にして同じことを見る(隠れれば H1)。さらに合成の描画先の深度を画素で読んで、箱の面の深度が入っていることを確かめる(H2 の否定)。

## 3. 方針(原因が H1 と確かめられた場合。H2 なら実際の不具合を直す)

- 点群の寄せ(0.3 m)は変えず、**置いた物(3D モデル・メッシュ・タイル化メッシュ・部材の層の面)は寄せ無しの深度で隠す**。
  - 置いた物の層が 3D 表示へ「遮蔽の深度に入れる根」を登録する口(`ViewEngine.registerOccluder(root)` のような。名前で探さない)を足し、`Model3dLayer`・`MeshLayer`・`TiledLayer`・`BimObjectLayer` が自分の根を登録する。
  - ON の間、描画先へ描いた後に、登録された根だけを見える状態にして深度だけの描画先(`DepthTexture` 付き、色は書かない。EDL の 3 段目と同じく `scene.children` の `visible` を一時的に切り替えて戻す)へ描く。登録された根に見える子が無ければ描かない。
  - 合成の写す段のシェーダは、書く深度を「点群の描画先の深度を 0.3 m 寄せたもの」と「置いた物の深度(寄せ無し)」の小さいほうにする。当たり(`pickMarks`。`uPick` の 1 画素)も同じ式なので一致する。副ペイン(`#drawSubViews` の `marks.occlude`)も同じ。
  - 遮蔽 OFF は変えない(印は前面)。パノラマの表示の遮蔽(奥行きの球)も変えない。
- 設計: 機能設計 §20.5.12 の「寄せる距離」に「置いた物は寄せ無し」の 1 文と理由、詳細設計 §21.4.16 に登録の口と深度だけの描画先と式。model3d-3 §13.18.2 に「ON の間、層の面はロケーションマーカーを隠す」を 1 文。
- 試験: 単体(登録の口・深度だけの描画先を描く条件・写す段の式)と機能試験(ON で箱へ半分入った円盤の、箱の面の上の画素が描かれない。OFF では描かれる。`e2e/model3d.spec.ts` か `e2e/pano-occlusion.spec.ts` に 1〜2 本。FT-3505 の箱の置き方と画素の読み方を使う)。

## 4. 記録

### 4.1. 切り分け(2026-11-08、偽 IVION の仕切りの無い地図棟、FT-2210 の手順)

- 置き方: 辺 2 m の橙の箱(metallicFactor 0)の中心を部屋の (7, 4, 1) に置き、手前の面 x = 6 が印 2(部屋の (6, 4)、半径 0.4 m)の円盤の +x の半分を覆う。パノラマ 1(3, 4, 1.5)から +x のやや下を見る。
- 再現(直す前): 遮蔽 ON で、OFF の重ねに円盤が描かれた 7,128 画素のうち地(印を切った画)が箱の面の 3,206 画素で、ON で地のまま(円盤が描かれない)のは 430(13%)。箱の面の画素は地 (56, 34, 6) に対し ON でも (56, 34, 6) は面の上の方だけで、下の方は円盤が重なった色(ユーザー報告と同じ画)。
- H1 の確認: `mark-composite.ts` の寄せ `uBias` だけを一時的に 0 にした本番ビルドで同じ手順を流すと、箱の面の 3,206 画素のうち 2,798(87%)が地のまま(円盤が箱の面で欠ける)。一方で床の点の上の円盤の画素は 527 のうち 505 に減った(寄せ 0 では床の点そのものに隠れ始める)。寄せを戻した。
- H2 の否定: 寄せ 0 で箱の面が円盤を隠したので、合成の描画先の深度には箱の面の深度が入っている(写す段が書く深度は描画先の深度テクスチャだけから作る)。幾何でも、パノラマ 1 から見て箱の手前の面と、その奥の床の円盤の点の視線の上の距離は 0.2 m 前後で、寄せの 0.3 m の中に入る。
- 原因: 床の円盤が床の点に隠れないための 0.3 m の寄せを、合成の描画先の深度(点群と置いた物の両方の深度)に一律に掛けていた。箱へ半分入った円盤の、箱の手前の面から 0.3 m 以内の奥の部分は面より奥なのに隠れない。

### 4.2. 対処

- `site-vantage/src/renderer/view/mark-composite.ts`: 純関数 `compositeDepth`(寄せた深度と置いた物の深度の小さいほう)・`hasVisibleMesh`、深度だけの描画先 `createSolidDepthTarget`、`MarkComposite.drawSolids`(登録された根と光源だけを見える状態にし、`renderer.state.buffers.color` の mask を切って lock し、合成の描画先と同じ大きさの描画先へ描いて戻す。描く根が無ければ捨てる)・`solid`。写す段のシェーダに `tSolid`・`uSolid` を足し、`compose` と当たりの `depthAt` の両方に渡す。
- `site-vantage/src/renderer/view/view-engine.ts`: `registerOccluder(root)` を足し、`#draw` と副ペインの合成(`#drawSubViews` の `marks.occlude`)で描画先を描いた直後に `drawSolids` を呼ぶ。
- `site-vantage/src/renderer/view/model3d/model3d-layer.ts`: 作ったときに根を `registerOccluder` で登録し、`dispose` で外す(口は省ける)。
- `site-vantage/src/renderer/app/viewport.ts`: `MeshLayer`・`TiledLayer`・`BimObjectLayer` の根を登録し、後片付けで外す。
- 設計: 機能設計 pano-map §20.5.9・§20.5.12、model3d-3 §13.18.2(1 文)、center-layout §58 の副ペインの遮蔽の文、詳細設計 pano-map §21.4.16・§21.4.17、center-layout の副ペインの描き方。
- 試験: 単体 UT-4350〜UT-4352(`test-unit/pano-marks.yml`、`test/renderer/view/mark-composite.test.ts`)、機能 FT-2210(`test-functional/pano-marks.yml`、`e2e/pano-occlusion.spec.ts`。`e2e/physics-helpers.ts` の `boxGlb` に材質の引数を足した)。

### 4.3. 確認の結果

- FT-2210(直した後): 箱の面の 3,206 画素のうち ON で地のまま 2,798(87%。寄せ 0 の実験と同じ値)、OFF で地のまま 0、床の点の上の 527 画素は ON で全部描かれる(床の点に隠れない)。箱の面に隠れた画素のホバーは null、円盤が描かれた画素のホバーは 2。残る 13% は、円盤が床の 0.01 m 上にあるため、箱の面の下端のすぐ上に円盤の手前の半分(x < 6、箱の外)が見える細い帯(隠れないのが正しい)。直す前のコードでは 430(13%)で、判定(80% 以上)で落ちる。
- `npx tsc --noEmit -p tsconfig.renderer.json`: エラーなし。`npx vitest run test/renderer`: 261 ファイル・2,984 件すべて通過。`node scripts/build.ts --production`(`--test-hooks` 付き): 成功。
- E2E `e2e/pano-occlusion.spec.ts`(FT-2206・FT-2207・FT-2209・FT-2210)と `e2e/model3d.spec.ts`(FT-3500〜FT-3505 と見本 6 本): 15 件すべて通過。
- 検査: `check_docs_yaml`・`check_unit_test_ids`・`check_design_refs`・`check_code_doc_refs`・`check_i18n_key_refs`(いずれも `--feature site-vantage`)エラー 0、`lint_docs.py` は着手前と同じ 13 件。

## 5. 残した課題

- 副ペインの点群の表示の遮蔽(`marks.occlude`)で置いた物に隠れることは、コードはプライマリと同じ関数を通るが、E2E では確かめていない(副ペインの遮蔽の E2E がまだ無い)。
- 置いた物の層の補助の表示のうち深度を書くもの(`sv-model3d` の根の下のエッジ・枠など)も深度だけの描画先に入る。線は細いので見た目への影響は小さいが、ギズモなどの形が印を隠すと感じられたら、層ごとに描く子を絞る。
