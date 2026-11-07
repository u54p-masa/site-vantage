---
id: 20261107-site-vantage-splash-alpha
type: bugfix
title: SiteVantage — スプラッシュの抜きを黒の色キーからピクセルごとのアルファ(UpdateLayeredWindow)に替え、縁と影のにじみを無くす
feature: site-vantage
target: site-vantage/scripts/package/{launcher.nsi,make_splash.py,splash.bmp,splash.bgra,launcher.ts}、scripts/package-win.ts、test/scripts/package/launcher.test.ts、docs/features/site-vantage/{functional-design,detailed-design}.md §1.5・§1.6、test-unit/scripts.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「スプラッシュ画面の背景の抜きが汚い」。黒の色キーの透過では、ロゴの縁のアンチエイリアスと板の影(黒 18 %)が黒に混ざった画素になり、抜けたり黒く残ったりしてにじんで見えた"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — スプラッシュの抜きをピクセルごとのアルファにする

## 1. 原因

- 色キーは 1 色だけを透過するため、ロゴの縁(白・赤と黒の中間色)と板の影(半透明の黒)が黒い縁取りとして残り、ロゴの中の黒に近い画素は抜けた。

## 2. やったこと

- `make_splash.py` は Chrome に `--default-background-color=00000000` で地を透明に描かせ、RGBA を `RGBa`(premultiplied)に変換して `splash.bgra`(BGRA・上の行から 336,000 バイト)を書き、`splash.bmp` は同じ絵を黒に合成した予備にした。両方をコミット。
- `launcher.nsi` に `ShowAlphaSplash` を足した: 背景の窓を 420 × 200 にして画面の中央へ置き、32 ビットの DIB に `splash.bgra` を読んで `UpdateLayeredWindow(ULW_ALPHA)` で出す。失敗したら従来の黒の色キーに落とす。`launcher.ts` / `package-win.ts` は `-DSPLASH_ALPHA` を渡す。
- 機能設計 §1.5・詳細設計 §1.6・単体試験 UT-340 を改めた。

## 3. 確認

- 開発のコンテナでは makensis を動かせないため、NSIS の文法と System::Call の引数は原文の試験で見ている。Windows の実機での見え方はユーザーが確かめる(exe をビルドしてスプラッシュの縁と影がなめらかに抜けること)。
