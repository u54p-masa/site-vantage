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

## 5. 残した課題
