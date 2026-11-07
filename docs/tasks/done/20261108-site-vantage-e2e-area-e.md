---
id: 20261108-site-vantage-e2e-area-e
type: regression
title: SiteVantage — E2E の立て直し(領域 E: 3D モデル・干渉チェック・スペースクリア・トップバー・メイン画面)
feature: site-vantage
target: site-vantage/e2e/{model3d,model3d-floating,model-collision,hide-volume,top-bar,ft-shell}.spec.ts、site-vantage/e2e/support/misc.ts、docs/features/site-vantage/test-functional/{model3d-clone,model3d-floating,model-collision,hide-volume,shell}.yml、docs/features/site-vantage/ui/main-window{,-dark}.png、docs/features/site-vantage/functional-design.md
status: done
created: 2026-11-08
issue: "2026-11-08 ユーザー指示「E2E をすすめて」。2026-11-07 の UI の大きな変更の後の全件の実行で、領域 E の spec が落ちた"
interactive: false
flow: test-only
---

# SiteVantage — E2E の立て直し(領域 E)

## 1. 要望

- 2026-11-07 の UI の変更(右クリックのメニューの作り替え、干渉チェックの操作モードへの移動、表示の区画の廃止、スペースクリアの英語名)に、3D モデル・干渉チェック・スペースクリア・トップバー・メイン画面の spec と機能試験仕様を追いつかせる。

## 2. 前提・判断

- UI の今の形を正とし、spec と機能試験仕様を直す。コードの不具合(帯の「視点の操作」の testid の重複)は別のタスク `20261108-site-vantage-view-ops-testid` で直した。
- 右クリックのメニューの「原点を合わせて読込」(`view-menu-load-origin`)は廃止されたので、「3D モデルを追加」(`view-menu-load`)で点群に当たる点を指して配置ダイアログを開き、位置の欄(`place-pos-x`・`-y`・`-z`)を 0 にして原点に置く。補助は `e2e/support/misc.ts` の `setPlacePosition`・`findCloudPixel`(当たりが無いと「3D モデルを追加」は押せない)。
- 置いたモデルはロックされていて、ロック中の操作パネルはモードの入力を描かない(mmview2 と同じ)。切り離しと干渉チェックの見本は先にロックを外す。
- 干渉チェックは操作モード「干渉チェック」(`model3d-mode-collision`。ロック中は並ばない)で開く。要約の行と「干渉した点を表示」が無くなり、方式(簡易 / 高精度)とクラスターの一覧が増えたので、FT-4301 は方式を高精度へ替えて判定の帯を見る形、FT-4302 はモードを離れて(結果を捨てる契機)動かして戻る形に改めた(機能設計 §61.4・§61.6・§61.9)。
- FT-4001 の「言語を選ぶとメニューが閉じる」は設計どおりに実装されている(`TopBar.selectLanguage` が `closeMenu` を呼ぶ)。`<html lang>` は `setLanguage` が DOM へ直に書き、パネルを消すのは次の変更検知なので、数える前に閉じるのを待つ形に直した(コードは変えない)。
- FT-9 の残りの「北側の扉」は偽 IVION の POI 502 の説明(ja しか無い)で、POI の一覧に出る IVION の本文なので、翻訳しない IVION の名前に足した。
- FT-4 の `ui/main-window.png` は配線図(`main-window.drawio`)から実画面の撮影(ライト `main-window.png`・ダーク `main-window-dark.png`。FT-4 の `app.shot`)に差し替え、古くなった配線図は除いた。読む要素は点の上限・大きさ(ポップオーバーの中)とデータセットの行(左ツールバーの別の節)を、帯の `view-kind-cloud`・`view-kind-cloud-settings` と `left-tool-site`・`left-tool-dataset` に替えた。
- `test-functional-results.yml` は触らない(調整役が全件を流し直して書く)。

## 3. 変更

- spec: `model3d.spec.ts`(見本 (a)(b)・属性の編集・FT-3500〜3503 の置き方と FT-3503 のメニューの文言)、`model3d-floating.spec.ts`、`model-collision.spec.ts`、`hide-volume.spec.ts`(既定の名前の英語)、`top-bar.spec.ts`(FT-4001)、`ft-shell.spec.ts`(FT-4・FT-9 の test 関数の中だけ)。
- 補助: `e2e/support/misc.ts`(新規)。
- 機能試験仕様: FT-3500・FT-3503(model3d-clone.yml)、FT-4600(model3d-floating.yml)、FT-4300〜FT-4302(model-collision.yml)、FT-4400 と手順 HV・HM の区画(hide-volume.yml)、FT-4・FT-9(shell.yml)。
- 機能設計 §2.1.1 の画像。

## 4. 確認

- 偽 IVION・xvfb で 1 本ずつ: `model3d.spec.ts` 10 passed、`model3d-floating.spec.ts` 1 passed、`model-collision.spec.ts` 1 passed、`hide-volume.spec.ts` 4 passed、`top-bar.spec.ts` 2 passed、`ft-shell.spec.ts -g 'FT-4 |FT-9 '` 2 passed。
- `npx tsc --noEmit -p tsconfig.renderer.json` エラー無し、`npx vitest run test/renderer` 259 files・2739 件 pass。
- `check_docs_yaml.py`・`check_design_refs.py`・`check_i18n_key_refs.py`・`check_code_doc_refs.py`(`--feature site-vantage`): エラー 0 件。
