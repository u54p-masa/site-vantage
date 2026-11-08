---
id: 20261108-site-vantage-marker-hidden-by-solids
type: feature-modify
title: SiteVantage — ロケーションマーカーを、遮蔽 OFF でも置いた物(3D モデル・メッシュ・タイル・部材)には隠れるようにする
feature: site-vantage
target: site-vantage/src/renderer/view/view-engine.ts、site-vantage/src/renderer/view/mark-composite.ts、site-vantage/src/renderer/view/mark-overlay.ts、site-vantage/src/renderer/view/cloud-edl.ts、site-vantage/src/renderer/view/site-view-controller.ts、docs/features/site-vantage/functional-design/pano-map.md、docs/features/site-vantage/detailed-design/pano-map.md
status: doing
created: 2026-11-08
issue: "2026-11-08 ユーザー報告「マーカーが隠れてない」。配置した 3D モデルの箱の手前の面の上に、床のロケーションマーカーの円盤が描かれる(遮蔽 OFF の既定)"
interactive: false
flow: design-first
---

# SiteVantage — 置いた物に隠れるロケーションマーカー

## 1. 要望

- 配置した 3D モデルの後ろ(中)にあるロケーションマーカーの円盤が、モデルの面の上に描かれている。置いた物は手前にある物として、マーカーを隠してほしい。

## 2. 今の設計と原因(調整役の調べ)

- 機能設計 pano-map §20.5.12: ロケーションマーカーの遮蔽は既定 OFF で、OFF は「深度を見ない」(§20.5.9。印の重ねの別 canvas に描くので点群・写真・POI の上に出る)。ON の間だけ、3D 表示が点群とほかの層を画面の外の描画先へ描き、その深度(0.3 m 奥へ寄せ)と比べて印を描く(`MarkComposite`。詳細設計 §21.4.16)。
- そのため OFF では、3D モデル(`Model3dLayer`)・メッシュ・タイル化メッシュ・部材の層の面があっても、円盤はその上に描かれる。ON にすれば描画先に層の面の深度も入るので隠れる(ただし点群にも隠れる)。
- 印の重ねの canvas は別の WebGL コンテキストなので、OFF のままでは 3D 表示の深度と比べられない。

## 3. 方針(調整役が決めた。ユーザー不在のため推奨で進める)

- **遮蔽 OFF でも、置いた物(3D モデル・メッシュ・タイル化メッシュ・部材の層の面)には隠れる。** 点群に隠れるかどうかは今までどおり遮蔽の入切で決める(OFF: 点群には隠れない。ON: 点群にも隠れる)。POI の当たりと遮蔽 ON の振る舞いは変えない。
- 実現: 置いた物の層に見える物が 1 つでもあるとき、OFF でも合成(`MarkComposite`)の経路にし、比べる深度を「置いた物の層だけを深度だけで描いた深度」にする(点群の深度は使わない)。
  - 3D 表示は今までどおり点群とほかの層を描画先へ描き(ON と同じ)、続けて置いた物の層だけを見える状態にして深度だけの描画先(`DepthTexture` 付き。色は書かない。`colorWrite` 偽か色の添付の無い描画先)へ描く。合成の段で、画面へ写す色は描画先の色、書く深度は OFF ならその深度だけの描画先の深度(0.3 m の寄せは同じ式)、ON なら今までどおり描画先の深度。
  - 置いた物の層の見つけ方: 名前(`sv-model3d`・メッシュ・タイル・部材の根の名前)でなく、層が 3D 表示へ「遮蔽の深度に入れる根」として登録する口(`ViewEngine.registerOccluder(root)` のような)を足し、`Model3dLayer`・`MeshLayer`・`TiledLayer`・`BimObjectLayer` が自分の根を登録する(名前で探さない。試験の口は登録の数を読める)。
  - 合成の入切: `MarkOverlay.setComposite` を呼ぶ側(site-view-controller)が「遮蔽 ON」または「登録された根に見える子がある」で入れる。置いた物が無くなれば OFF では今の直接描画へ戻る(性能を今までどおり保つ)。
  - 当たり(`pickMarks`)も同じ深度で判定する(OFF+置いた物: 置いた物の深度、ON: 描画先の深度)。
  - 副ペインも同じ規則(`#drawSubViews` の `marks.occlude`)。
- 設計: 機能設計 pano-map §20.5.12 に「置いた物には設定によらず隠れる」の項と理由(置いた物は手前の実体で、点群の遮蔽の入切とは別)、§20.5.9 の「深度を見ない」に但し書き。詳細設計 §21.4.16 に深度だけの描画先と登録の口。model3d-3 §13.18.2(か適切な節)に「層の面はロケーションマーカーを隠す」を 1 文。
- 試験: 単体(`MarkComposite` の深度の選び方・登録の口・合成の入切の条件)と機能試験(配置した箱の後ろの円盤が OFF で隠れ、ON でも隠れ、箱を消すと出る。`e2e/model3d.spec.ts` か `pano-occlusion.spec.ts` に 1〜2 本)。

## 4. 記録

## 5. 残した課題
