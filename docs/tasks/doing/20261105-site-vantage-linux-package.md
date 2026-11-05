---
id: 20261105-site-vantage-linux-package
type: feature-modify
title: SiteVantage — Windows の exe に加えて Ubuntu(x64)で動く実行形式(AppImage と .deb)を作る仕組みを足す
feature: site-vantage
target: site-vantage/(scripts の配布物の組み立て、main の推論の部品の置き場の Linux の既定)と、推論の部品の配布物(site-vantage/inference/ のガイドとインストールスクリプト)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「Windows だけでなく Ubuntu 上で動作する実行形式も作れますか？」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — Ubuntu(x64)向けの実行形式(機能の修正・改造)

## 1. やりたいこと

`npm run package:win` で作る Windows の exe に加えて、Ubuntu 22.04 / 24.04(x64)で動く実行形式を `npm run package:linux` で作れるようにする。主は AppImage(1 ファイルで配れる)、あわせて `.deb` も作る。推論の部品の配布物とガイドは Windows と同じく同梱する。

## 2. 決定事項

オーケストレータが置いた前提(推奨案):

- 形式は AppImage を主に、`.deb` を併せて作る。対象は Ubuntu 22.04 / 24.04 の x64。
- 推論の部品の同梱は Windows と同じ考え方(プログラムの配布物とガイドだけ。実行の環境とモデルの重みは導入の時に公式の配布元から取る)。
- Ubuntu 24.04 の起動の失敗(chrome-sandbox / unprivileged userns の制限、libfuse2 が無い)を避ける形を設計で決め、ガイドに書く。
- Windows の exe の作りを壊さない。
- 番号の帯: 並行の作業(左ツールバー §3.23・POI ツール §3.26 など)と重ならないよう、節は要件 §3.28・機能設計 §28・詳細設計 §29、番号は要件 REQ-480〜REQ-489・受入基準 AC-900〜AC-909・機能試験 FT-1980〜FT-1989・単体試験 UT-3900〜UT-3949・UT-W2900〜UT-W2919 を使う。
- 進め方(ユーザーの方針): 総合試験仕様・Codex レビュー・負荷と異常系の E2E は後でまとめて行う。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 要件・機能設計・詳細設計の改め
- [ ] 2. 機能試験・単体試験の仕様
- [ ] 3. 実装(組み立て・起動の包み・置き場・ガイド)
- [ ] 4. 単体試験・型チェック・ビルド・文書の検査
- [ ] 5. `npm run package:linux` で AppImage と .deb を作り、展開して起動を確かめる・`npm run package:win` が壊れていないことを確かめる
- [ ] 6. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録
