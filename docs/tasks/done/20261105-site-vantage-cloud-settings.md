---
id: 20261105-site-vantage-cloud-settings
type: feature-modify
title: SiteVantage — 点群の表示の設定の項目を bundle-editor と同じにする
feature: site-vantage
target: site-vantage/(右パネルの区画「表示」・点の材質・描画・設定の保存)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「点群表示で設定できる項目は bundle-editorと同じにしてもらえる」"
interactive: false
upstream_model: opus
---

# SiteVantage — 点群の表示の設定の項目を bundle-editor と同じにする(機能の修正・改造)

## 1. やりたいこと

bundle-editor の点群表示の表示設定(点の色・エッジの強調・点の大きさ・点の透明度・背景色・表示クオリティ・上限・その他の設定)と同じ項目・同じ並び・同じ既定を、SiteVantage の右パネルの区画「表示」に置き、描画の効き方も bundle-editor の実装を移植する。設定はローカル(settings.json)に保存し、古い設定も読めるようにする。作業は `site-vantage-cloud-settings` ブランチ(worktree `.claude/worktrees/sv-cloudset`)で行う。

## 2. 決定事項

- 推奨案で進める(オーケストレータの指示)。正常系の主なケースだけを試す。総合試験仕様・Codex のレビュー・負荷・異常系は後回し。
- ロケーションマーカーの遮蔽(site-vantage-marker-occlusion)は区画の末尾に別ブロックで入る前提にする。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. bundle-editor の項目の一覧と kke の点群の属性の確認 — bundle-editor の cloud-settings.service.ts と歯車のパネル(viewport.ts)を読み、10 項目を機能設計 §47.1 の表にした。kke の RVCテスト２ の 8 データセットの属性は position・rgb・normal_oct16(2026-11-04 の確認。§11.10)で、bundle-editor の項目は強度・分類を使わないので無効にする項目は無い
- [x] 2. 要件・機能設計・詳細設計 — 要件 §3.47〜§6.47(REQ-840〜REQ-846・AC-1280〜AC-1284)、機能設計 §47(UI イメージ ui/cloud-settings.drawio)、詳細設計 §47
- [x] 3. 単体試験仕様と正常系の機能試験仕様 — UT-5900〜UT-5916(test-unit/cloud-settings.yml)、FT-3000〜FT-3004(test-functional/cloud-settings.yml)
- [x] 4. 実装と単体試験 — shared/cloud-display.ts、設定の 4 項目(pointColorMode・edl・pointTransparency・cloudQuality)の保存と読み直し、点の材質(点の色・不透明度・範囲)、view/cloud-edl.ts(エッジの強調の 3 段の描き方)、LodSelector の段・最小ノードサイズ・距離、区画「表示」の並びの作り直し、データセットの色の見本
- [x] 5. 機能試験(主なケース) — e2e/cloud-settings.spec.ts(FT-3000〜FT-3003、偽 IVION のドールハウス棟)合格、e2e/kke.spec.ts の FT-3004(実 kke、読み取りのみ)合格。既存の dollhouse・right-toolbar・pano-occlusion の spec も合格

## 4. 結果と残り

- 置いた項目と並び: 点の色・エッジの強調・点の大きさ(方式と値)・点の透明度・背景色・表示クオリティ・上限・その他の設定(範囲・詳細度・最小ノードサイズ)。末尾にロケーションマーカーの遮蔽(site-vantage-marker-occlusion の取り込み分)を別ブロックで残した。
- bundle-editor と違えた点(機能設計 §47.2・§47.4 の表): 重なりの整理は置かない、データセットの色は位置の 10 色で変える口なし、固定の px はスライダのまま、減衰の大きさ(IVION の 0.7)を残す、背景の既定は黒、設定は保存する(bundle-editor は起動ごとに既定)、範囲は遠い面でなく点群だけに当て、一人称の間だけ「サイトの箱までの距離 + 範囲」で切る(オービット・平面図・クロップのオービットには当てない)。
- 残り: 異常系・負荷・総合試験仕様・Codex のレビューは後回し。データセットの色の間は AI のラベル付けで塗った色も 1 色になる。
