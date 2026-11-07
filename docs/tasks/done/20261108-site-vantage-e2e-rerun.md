---
id: 20261108-site-vantage-e2e-rerun
type: regression
title: SiteVantage — 2026-11-07 の UI の変更の後の E2E の全件の流し直し(spec と機能試験仕様の立て直し)
feature: site-vantage
target: site-vantage/e2e/*.spec.ts、site-vantage/e2e/support/{crop,display,misc}.ts、docs/features/site-vantage/test-functional/*.yml、docs/features/site-vantage/test-functional.md、docs/features/site-vantage/test-functional-results.yml
status: done
created: 2026-11-08
issue: "2026-11-08 ユーザー指示「E2E をすすめて」。2026-11-07 の UI の大きな変更(表示・断面の区画の廃止、クロップの独立トグル、視点の操作のメニュー、キャッシュの左への移動、右クリックのメニューの改名、干渉チェックの操作モード化、2D マップの回転)の後、E2E を一度も流していなかった。"
interactive: false
flow: test-only
---

# SiteVantage — E2E の全件の流し直し(2026-11-08)

## 1. 要望

- 2026-11-07 に UI を大きく変えた後、E2E(偽 IVION・xvfb・SwiftShader)を一度も流していなかった(ユーザー指示で後回し)。「E2E をすすめて」の指示で全件を流し、落ちた spec と機能試験仕様を今の UI に合わせて直し、結果を記録する。

## 2. 前提・判断

- 1 回目の全件(49 本、A/B の 2 本並列・各 1 worker)は 149 件通過 / 100 件失敗。失敗は (a) 右パネルの断面の区画の廃止(`right-tool-clip`)に伴うクロップ・視点の spec の古さ(約 60 件)、(b) 表示の区画の廃止(`right-tool-display`・`point-budget` など)とキャッシュの左への移動(約 30 件)、(c) その他(帯の「視点の操作」のボタンの `data-testid` が右クリックのメニューの `view-menu` と重複するコードの不具合、干渉チェックの操作モード化、スペースクリアの英語名、言語の切替後に残る IVION の文、ユーザーメニューの計り方の競り合い、メイン画面の画像)に集約された。
- **UI の今の形を正**とし、spec と機能試験仕様を直す。コードを直したのは `view-menu` の重複(`view-ops` / `view-ops-panel` へ改名。`20261108-site-vantage-view-ops-testid.md`)だけ。
- 3 領域(C: クロップ・視点、D: 表示の設定・キャッシュ・遮蔽・左右ツールバー、E: 3D モデル・干渉チェック・スペースクリア・トップバー・メイン画面)を並列のサブエージェントで直した(E は `20261108-site-vantage-e2e-area-e.md`)。補助は領域ごとに新しいファイル(`e2e/support/{crop,display,misc}.ts`)に置き、`e2e/support/app.ts` と結果ファイルは触らない取り決めにした。
- 領域 C と D が同じ名前の補助(`chooseViewOp`・`closeDisplaySettings`)を別のファイルに作り、`dollhouse.spec.ts` で import が重複して流し直しが起動時に落ちたので、クロップの補助の側に寄せた。
- 偽 IVION の見本の drop の手順は、壊れた JSON の後に閉じられた keep-alive のソケットへ次の要求を送るとサーバへ届く前にクライアント側で失敗して記録が残らないことがある(負荷で揺れる)ので、届くまで送り直す形に改めた。
- 機能設計 `crop-view.md` §45.4 に残っていた古い記述「パノラマの表示へ入って戻ったときはクロップ中で続ける」を §45.2(入ると切る)に合わせた。
- 流さないもの: 実 IVION(kke)にログインする `ft-kke`・`kke`・`pano-fast` の kke の本(パスワード不一致でロックアウトの危険)、`mesh`・`mesh-tiled`・`bim`・`bim-residual`(環境 I 無し)、`ft-envk`(環境 K は別に流す)、`package-linux`、`python-env`(FT-4710・4711 は Windows 専用)。FT-4719 は `tools/uv/` を退かす包みで単独で流した。
- UI 画像の撮り直しは `ui/main-window.png`(ライト・ダーク)だけ行った(FT-4 の比較の対象)。他の UI 画像と機能 / 総合試験の仕様の見直しは後回しのまま。

## 3. 変更内容

- spec: `ft-crop`・`crop`・`crop-edit`・`crop-view`・`map-crop`・`projection`・`view-lock`・`model-physics`・`ft-view`・`dollhouse`・`center-layout`(領域 C)、`cloud-settings`・`ft-shell`・`ft-failure`・`ft-instance`・`pano-occlusion`・`right-toolbar`・`project-explorer`・`cache`・`cache-download`・`cache-delete`・`left-toolbar`(領域 D)、`model3d`・`model3d-floating`・`model-collision`・`hide-volume`・`top-bar`・`ft-shell`(領域 E)、`fake-ivion`(drop の送り直し)。
- 機能試験仕様: 上の spec に対応する `test-functional/*.yml` の該当ケース(`note` に 2026-11-08 の改めの理由)と `test-functional.md` §2.7・§2.8・§2.14。
- 結果: `test-functional-results.yml` の 218 件を 2026-11-08 の pass に更新。`meta.last_run` を書き換え、`common_causes` に並列の負荷と偽 IVION の drop の項を足した。

## 4. 結果

- 流し直し(site-vantage e7e1c5f51): A は 113 件中 108 件通過(落ちた 5 件のうち FT-77 は 2026-11-06 と同じ fail、FT-88 は blocked のまま、FT-10 とパノラマの速い移動の見本は単独で pass、偽 IVION の見本の drop は手順を直して pass)、B は 133 件すべて通過。FT-4719 は包みで単独 pass。
- 単体テスト(vitest)と文書の検査(`check_docs_yaml`・`check_design_refs`・`check_code_doc_refs`・`check_i18n_key_refs`・`check_doc_links`・`check_test_results`)は exit 0。

## 5. 残した課題

- A/B 2 本並列の実行では負荷で時間切れになるケースがある(FT-10・パノラマの速い移動の見本)。並列の本数は 2 までにする。
- 実 IVION(kke)の spec はパスワードが合うまで流さない。mesh・BIM の見本は環境 I、python-env は Windows の PC が要る。
- FT-77(署名付き URL の b の取り直しの数)は 2026-11-06 から fail のまま(別件)。
- UI 画像の撮り直し(`main-window.png` 以外)と機能 / 総合試験の仕様の見直しは後回しのまま。
