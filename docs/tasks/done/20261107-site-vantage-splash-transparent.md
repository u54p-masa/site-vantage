---
id: 20261107-site-vantage-splash-transparent
type: feature-modify
title: SiteVantage — 起動時のスプラッシュ(展開の間の画像)の黒い地を透過させ、ロゴの形だけを画面に出す
feature: site-vantage
target: site-vantage/scripts/package/{launcher.nsi,make_splash.py,splash.bmp}、test/scripts/package/launcher.test.ts、docs/features/site-vantage/{functional-design,detailed-design}.md §1.5・§1.6、test-unit/scripts.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「起動時のスプラッシュ画面でロゴの形に抜ける? 黒い部分は背景透過したい」。NSIS の BgImage は全画面の黒い窓の中央に画像を出すため、ロゴの周りが黒く見えていた"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — スプラッシュの地の透過

## 1. やったこと

- 機能設計 §1.5・詳細設計 §1.6 を改めた: 画像の地を黒にし、ランチャーの `.onGUIInit` が BgImage の全画面の窓(クラス `NSISBGImage`。プラグインの DLL の文字列で確かめた)に `WS_EX_LAYERED` と `SetLayeredWindowAttributes(黒, LWA_COLORKEY)` を当てて黒を透過させる(透過した所はクリックも通す。窓が見つからなければ従来どおり黒の地)。
- `make_splash.py` の地を `#000000` にして `splash.bmp` を作り直した(四隅は黒、ロゴの赤・白は保つ)。単体試験 UT-340 を直した。

## 2. 確認

- Windows の実機での見え方(ロゴの縁の黒いにじみを含む)はユーザーが確かめる。開発のコンテナでは makensis を動かせないため、NSIS の文法は原文の試験だけで見ている。
