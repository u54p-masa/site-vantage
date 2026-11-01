---
id: 20261101-bundle-editor-startup-splash
type: feature-modify
title: NavVis bundle 編集ツール — exe の起動中にスプラッシュ画面を出す
feature: bundle-editor
target: bundle-editor/packages/app(main・scripts/package)
status: doing
created: 2026-11-01
flow: impl-first
---

# exe の起動中にスプラッシュ画面を出す

## 1. やりたいこと

exe をクリックしたあと何も起きないように見えるので、ロード中と分かる画面を先に出す(2026-11-01 ユーザー指示)。

## 2. 補足・制約

- 待ち時間の前半は portable の自己展開で、Electron はまだ動いていない。Electron の窓だけでは足りないので、`portable.splashImage` の画像と起動中の窓の 2 段にする。
- electron-builder の portable のテンプレートは Electron を起こす前に画像を消すので、その間は何も出ない。テンプレートの差し替えは今回しない。

## 3. 影響する層

- [x] 要件(可用性・運用の配布物の行)
- [x] 機能設計(§1.6.1)
- [x] 詳細設計(§3.18・§4.20)
- [x] 単体試験仕様(UT-1620〜UT-1622)
- [x] 機能試験仕様(FT-180)

## 4. フェーズ

- [x] 1. 設計・試験仕様の更新
- [x] 2. 実装
- [x] 3. 単体試験
- [ ] 4. 実物レビューと FT-180(Windows の実機。ユーザー待ち)

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。見え方は実物を見ないと判断できないため。
- 2026-11-01 のユーザー指示で、起動中の窓と展開中の画像(`scripts/package/splash.bmp`)の題を「IVION Bundle Editor」にした。
- 2026-11-01 ユーザー指示: 起動中の窓と展開中の画像をレトロなグリーンディスプレイ風(黒緑の地・緑の等幅の文字・光のにじみ・走査線・点滅するカーソル)にした。
- 2026-11-02 ユーザー指示: 壊れかけのモニタのようにびりびりさせた。起動中の窓は CSS のアニメーション(ちらつき・横ずれ・色ずれ・流れる帯)で、展開中の画像は止まった絵なので横にずれた帯と色ずれを入れた。OS の「動きを減らす」設定では止める。
