---
feature: site-vantage
title: SiteVantage — IVION のサイトの点群表示
updated: 2026-11-03
---

# 単体試験仕様書 — SiteVantage — IVION のサイトの点群表示

> V字の下段(詳細設計)に対応する試験。プログラム的に試験する。対象: [`detailed-design.md`](detailed-design.md)。

## 1. テストケース

ケースの正は [`test-unit.yml`](test-unit.yml) の `meta.parts` が指すパーツ([`test-unit/`](test-unit/))で、このファイルには書かない。

- ブラックボックス(`type: blackbox`)とホワイトボックス網羅(`type: whitebox`)を YAML で管理する
- パーツはプロセスとモジュールの境目で分け、ケース ID はパーツごとの帯から採る(帯は `meta.parts` のコメント)
- 実行コマンド・フレームワーク・カバレッジ目標は YAML の `meta:` に、カバレッジ実測は結果ファイルの `meta.coverage_measured` に記録する
- 人間が観点を足すときは該当パーツに `id / title / origin: human / status: draft` の数行を追記するだけでよい
- 実行結果は `test-unit-results.yml`(実行者が書く)。閲覧用 XLSX: `python3 <プラグイン>/scripts/export_tests.py docs/features/site-vantage -o tests.xlsx`

## 2. 前提環境

- devcontainer(Linux)の Node 22。`site-vantage/` で `npm ci` した状態。`ng build lib` は要らない。
- Electron もディスプレイも使わない。`electron` のモジュールは `test/main/fake-electron.ts` と `vi.mock` で差し替える。
- 実 IVION にも AWS にも接続しない。IVION は偽の `fetch` で作り、試験データは試験の中で作る。
- ファイルが要る試験は `os.tmpdir()` の下に試験ごとのフォルダを作り、試験の後で消す。

## 3. 方針

- 網羅基準: 分岐網羅(C1)。目標は `meta.coverage_target`。
- 独立した期待値: Morton の復号は手で決めたビットの固定バイト列で確かめ、座標と色の期待値は本体の式を通さない。階層のレコードも試験の中でバイト単位に組み立てる。
- 秘密の漏れ: 偽の IVION が返すトークンと署名付き URL に目印を入れ、IPC の戻り・`auth:changed`・`console`・保存ファイルの直列化に目印が無いことを見る。
- 保存先の口: どの保存先の実装も共通の試験の束(`test/main/model3d/storage-contract.ts`)を通す。束は偽の保存先(段 A・段 B)と失敗を差し込む包みで、応答の消失・同時の編集・認証の期限切れ・通知の取りこぼし・回収を再現する(詳細設計 §14.11.2)。ローカルの保存先は実際の一時フォルダで試す。
- 3D モデルの形式別の解析: web-ifc と occt-import-js は偽で差し替えて wasm を読まない。three を使う部品は WebGL の無い Node で three のオブジェクトだけを作って試す。
- 層の分担: 単体試験は画面を持たない判定を持つ。実 IVION との接続、OS の暗号化、実際の描画と操作感、部品の見た目、性能は機能試験と総合試験が持つ。

対象から除くモジュールと理由は次のとおり。

| 対象 | 理由 |
|---|---|
| `src/main/main.ts`・`src/renderer/main.ts`・`app.config.ts`・worker の入口 | 配線だけ。結果は機能試験が見る |
| `view/view-engine.ts`・`cloud-material.ts`・`cloud-view.ts` | 描画のクラスで計測から除く。振る舞いを固定するケースは持つが分母に数えない |
| `renderer/app/**` | 画面の部品で計測から除く。見え方は機能試験が見る |
| `scripts/package-win.ts` | 配布物の組み立ての入口で配線だけ。切り出した判定は `scripts/package/` のケースが見る |
| `view/model3d/occt.worker.ts`・`view/model3d/preview-engine.ts` | worker の入口と WebGL の描画で計測から除く。変換の待ち行列は `occt-loader.ts`、プレビューの見え方は機能試験が見る |

## 4. 最新の実施状況

結果の正は [`test-unit-results.yml`](test-unit-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 最終実施: 未実施

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
