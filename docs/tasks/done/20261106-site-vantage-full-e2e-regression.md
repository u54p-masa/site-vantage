---
id: 20261106-site-vantage-full-e2e-regression
type: regression
title: SiteVantage — 全 E2E の一括実行(回帰)と、設計の改めに追いついていなかった機能試験の是正
feature: site-vantage
target: site-vantage/e2e/、docs/features/site-vantage/test-functional/、test-functional-results.yml
status: done
created: 2026-11-06
issue: "2026-11-06 のユーザー指示「一旦最後まで E2E 進めて」。多数の機能の統合(衝突・空間の非表示・プロジェクトエクスプローラー・全体を表示・簡易物理ほか)の後に E2E を全部流して回帰を見る"
interactive: false
upstream_model: fable
flow: test-only
---

# SiteVantage — 全 E2E の一括実行(回帰)

## 1. やったこと

- site-vantage 050599293 を detached の worktree でビルドし、e2e の 61 本のうち実 IVION(kke)を使う本を外して一括実行した(1 回目 120 ケースで止めて kke を外し、残り 119 ケース + 環境 K 10 ケースを流した)。
- 落ちた 19 ケースを切り分け、製品の不具合は 1 件(FT-77 b。タスク 20261106-site-vantage-signed-url-double-resign)で、残りは試験側の遅れ・race・環境不足だった。試験側を直して単独で再実施し、台帳を更新した(pass 223 / fail 1 / blocked 3 / untested 2)。

## 2. 試験側の是正(設計が正。設計は変えていない)

- FT-3(§59.3 表示名は /api/user から)、FT-25・samples(承認の URL は `{instance}/?mandate=`。2b590bb29 の取りこぼし)、FT-85(CSP に `'wasm-unsafe-eval'` と `connect-src blob:`)、FT-87(公開の口は preload の原文から数える。104 → 175)。
- FT-36(更新後のトークンも 65 秒にする)、FT-40(drop はオフラインの印)、FT-71(drop はオフライン、sites-reload で戻る)、FT-77 a(1 回だけの 403 を本文の GET に当てる。キャッシュの HEAD が先に送られる)、FT-80(r0 の 503 の前に D1 の版を進める)。
- FT-408(クロップ中も一人称のまま移動のキーを受ける。§45.2 の独立)、FT-411(リセットは視点を動かさないので全体を表示してから読み直しを見る)。
- race: FT-69(リセット直後の箱の読み)、FT-82(ダイアログの表示を待たずに数えていた)、FT-3911(段を隠した直後の高さ)。
- pano-fast の見本(開いているサイトの開くボタンは開き直さない。§57.2。別のサイトを挟む)。

## 3. 実行できなかったもの

- 環境 I(inference/.venv)がこのコンテナに無く、mesh・mesh-tiled・BIM の見本 4 本は実行できない。
- 実 IVION(kke)のパスワードが合わず、ロックアウトを避けて ft-kke・kke・pano-fast の kke の 1 本を外した(FT-44 は blocked)。

## 4. 記録

- 2026-11-06: 実施。台帳の meta.last_run に環境・集計・共通原因を書いた。
