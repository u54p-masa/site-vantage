---
id: 20261110-site-vantage-pano-library-drop
type: feature-modify
title: SiteVantage — パノラマの表示で 3D モデルのライブラリからドラッグ・ドロップで配置できるようにする
feature: site-vantage
target: site-vantage/src/renderer/app/viewport.ts、site-vantage/src/renderer/view/site-view-controller.ts
status: doing
created: 2026-11-10
flow: impl-first
interactive: false
issue: "2026-11-10 ユーザー指示「パノラマ表示で３Dモデルライブラリからのドラッグドロップでの配置ができない」"
---

# SiteVantage — パノラマの表示でライブラリからドロップして配置する

## 1. 要望

- パノラマの表示で、3D モデルのライブラリのアイテムを画面へドラッグ・ドロップして配置できるようにする。

## 2. 決めたこと(推奨で決定)

- 置き場所は、パノラマの表示の間は今のパノラマの奥行きの画像の面(3D モデルの再配置と同じ `groundPickable` の面と法線)で拾う。奥行きの値が無い方向へ落としたときは点群の表示で当たりが無いときと同じ扱い。
- 置いた後の振る舞い(物理の落とし込み・選択・保存)は点群の表示と同じ。

## 3. フェーズ

- [x] 要件・機能設計・詳細設計の更新
- [x] 実装 + 単体試験
- [x] 機能試験(E2E)
- [x] 取り込み・記録(担当の作業ツリーで記録まで。site-vantage への取り込みは調整役)

## 4. 記録

### 4.1. 原因

- ドロップ(`viewport.ts` の `drop`)は置き場所を `controller.pickAt(x, y)` で拾っていた。`pickAt` は点群とメッシュに問うが、パノラマの表示の間の点群は根を隠しているだけで、入る前の視点で選んだ節(LOD と視錐台で選んだもの)を持ったまま選び直さない(`reselectNow` はパノラマの表示の間は点群を選び直さない)。
- そのため、見回した先・移った先・粗い節しか無い所では写真に見えている床に点群の点が無く、`pickAt` が null を返して `noTarget`(点も 3D モデルもありません)を出し、配置ダイアログが開かなかった。点が拾えても、写真に見えている面ではなく隠した点群の点になる。
- ドラッグの事象そのものは届いている(`PanoViewController` が止めるのはポインタ・ホイール・キーだけで、偽 IVION の小さいサイトで実際のマウスのドラッグでも `dragenter`・`dragover`・`drop` が `view-canvas` に届くことを確かめた)。`canPlace()` もパノラマの表示で偽にならない。
- 偽 IVION の地図棟は点群が 1 節で部屋全体を覆うので、そのままでは直す前の版でも通った。点群を部屋の x ≥ 6 の床だけにしたサイトで、パノラマ 1 から −x を向いて点群の無い床へ落とすと、直す前の版は `noTarget` を出してダイアログが開かず落ちた(FT-2240。知らせの文は "There is no point or 3D model there.")。

### 4.2. 対処

- `SiteViewController.groundPickAt(x, y)` を足し、地の源 `groundPickable`(点群の表示は点群、パノラマの表示は今のパノラマの奥行きの画像の面)と 3D モデルのメッシュのうち近いほうを返す(再配置と同じ源)。`pickAt` は変えない。
- `viewport.ts` の `drop` を `groundPickAt` に替えた。手がかり(`#dropHint`)は右クリックのメニューと同じく `pano` の当たりの面の法線を使う。置いた後は点群の表示と同じ。
- 文書: 要件 REQ-132・REQ-316(と仮に置いた値の列)・AC-1630、機能設計 §13.11.2・§13.19.1・§20.3.5、詳細設計 §14.6.3・§21.4.4。試験仕様 UT-1565・UT-1566(model3d-input.yml)、FT-2240(pano-marks.yml、spec は新しい `e2e/pano-library-drop.spec.ts`。並行の作業と spec の衝突を避けるため別のファイルにした)。

### 4.3. 確認

- 単体: UT-1565・UT-1566 は直す前の版で落ち(`groundPickAt is not a function`・原文に無い)、直した後に通った。test/renderer 全体 268 ファイル 3,212 件 pass。tsc(renderer・test・node)通過、本番ビルド(`--test-hooks`)通過。
- E2E: FT-2240 は直す前の版で落ち、直した後に pass(初期位置 (51.497, 64.500, −0.0006)、床の点 (51.5, 64.5, 0))。回帰に pano-occlusion 8・pano-map 7・model3d 12・model-physics-ops 26 件(偽 IVION の spec。1 本ずつ)も pass。
- 本物の kke での確かめはしていない(偽 IVION の点群は小さく 1 節で、点群の選び直しが止まることによる欠けをそのままでは再現できないため、点群を半分にしたサイトで同じ形を作った)。実物レビューで見回した先・移った先へのドロップを見る。
