---
id: 20261106-site-vantage-splash-logo
type: feature-modify
title: SiteVantage — 配布物の exe が展開している間に出す画像(splash.bmp)を、3D 表示に出しているアプリのロゴにする
feature: site-vantage
target: site-vantage/(scripts/package/make_splash.py と splash.bmp、launcher の単体試験)
status: doing
created: 2026-11-06
issue: "2026-11-06 のユーザー指示「起動時のスプラッシュの絵をいま 3D ビューに出してる SiteVantage のロゴにして」"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — 展開の間の画像をアプリのロゴにする(機能の改修)

## 1. やりたいこと

Windows の配布物の exe は初回と更新のときに自己展開し、その間 NSIS の BgImage で `scripts/package/splash.bmp` を出す(bundle-editor から持ち込んだ緑の端末風の「SiteVantage」「> アップデートしています…」の絵)。これを、サイトを開いていない間に 3D 表示へ出しているアプリのロゴ(`src/renderer/app/app-logo.ts` の `<sv-logo>`。白い板に赤い「SiteVantage」)と同じ絵にする。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- 起動時のスプラッシュの絵を、いま 3D ビューに出している SiteVantage のロゴにする。

オーケストレータが置いた前提:

- 絵の正は `app-logo.ts` の SVG 1 か所にし、`splash.bmp` はそこから作る(ロゴを変えたら作り直す)。作る道具は既存の `scripts/package/make_splash.py` を作り替え、`app-logo.ts` からテンプレートの SVG とスタイルを切り出して HTML に組み、ヘッドレスの Chrome(Chromium)で 420 × 200 に描いた PNG を PIL で 24 ビットの BMP にする。NSIS は字を描かないので、字は作った環境で焼く(従来どおり)。
- 地の色はアプリのダークテーマの窓の地(`APP_BG.dark` = `#0d1117`)にし、ロゴは幅の 80 % を中央に置く。「アップデートしています…」の文は出さない(ロゴだけ)。
- Linux の AppImage は展開の間の画像を出さないので変えない。
- 正常系の基本だけを試す(BMP の形と、ロゴの色の画素があること)。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 機能設計 §1.5・§2.5 と詳細設計 §1.6(`make_splash.py` の行)の改め
- [ ] 2. 単体試験仕様 `test-unit/scripts.yml` の `splash.bmp` のケースの改め
- [ ] 3. `make_splash.py` の作り替えと `splash.bmp` の作り直し → 単体試験
- [ ] 4. 配布物を作り直して起動を確かめる(Windows の実機の確認はユーザー)

## 4. 記録

- 試験仕様の順序(`flow`): design-first。
