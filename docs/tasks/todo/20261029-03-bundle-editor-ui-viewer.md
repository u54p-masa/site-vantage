---
id: 20261029-03-bundle-editor-ui-viewer
type: feature-modify
title: NavVis bundle 編集ツール — UI の器と閲覧(Electron + Angular + three.js。IVION 同等のウォークスルー・ロケーションマーカー・2D 地図・点群/パノラマ切替)
feature: bundle-editor
target: bundle-editor/packages/app(Electron のメインとレンダラ。Angular + three.js)
status: todo
created: 2026-10-29
issue: "2026-10-29 のユーザー指示で起票。20261029-01-bundle-editor-core の後続(読み取りの API に依存)。20261029-02 とは並行できる"
interactive: true
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — UI の器と閲覧(改修)

## 1. やりたいこと

デスクトップアプリの器(Electron)を作り、bundle を開いて**IVION とほぼ同じ見え方・歩き方**で中を見て回れるようにする。編集(マスクの配置)は次タスク。

- 壁打ちの結論と UI 案は [idea-navvis-bundle-editor.md](../../idea-navvis-bundle-editor.md) §6(構成)・§7(UI 案。図 `docs/diagrams/idea-navvis-bundle-editor/ui-pano.png`・`ui-cloud.png`)。
- 前提のタスク: [20261029-01-bundle-editor-core](../doing/20261029-01-bundle-editor-core.md)。

## 2. 補足・制約

### 2.1. 決定事項(2026-10-29 ユーザー指示)

1. Electron + Angular + three.js。レンダラは Angular、重い読み取りと加工はメイン側(Node)か Worker で行い、UI は進捗だけを受ける。
2. 中央のビューは IVION 同等にする。IVION のビューアはサーバ無しでは動かないので埋め込めず、同じ操作モデルを three.js で再現する。
   - 各データセットの `alignment.json` の `site_transform` でパノラマの姿勢と点群をサイト座標へ変換し、全データセットを 1 つのシーンに載せる。隣の地点はデータセットを問わず距離で選ぶ。
   - 3D ビューに全パノラマの `footprint` をロケーションマーカー(円盤)で出し、クリックで飛ぶ。パノラマ表示中は近い地点だけを出し、深度で壁の向こうを隠す。点群表示中は全地点を出す。
   - 2D 地図: `maps/map.2cm.png` と yaml をサイト座標へ置いて合成し、`site_model.json` の階で切り替える。地図上のマーカーのクリックでジャンプ。今の地点と向きを扇で出す。
   - 点群とパノラマを切り替える。点群表示のままマーカーをクリックしてパノラマへ入れる。地点間の遷移はクロスフェード(深度を使った IVION の遷移は後段)。
3. パノラマは正距円筒タイル型を球に、キューブ型を 6 面に貼る。1024 px の段を表示し、読み込み中は低い段から差し替える。
4. 点群は mmview2 の `PotreeHierarchyReader` と morton 復号を写し、カメラに近いノードから読む簡単な LOD を自作する(Potree ライブラリは使わない)。表示点数の上限を持つ。
5. 画面構成は UI 案のとおり(上: 開く/保存/書き出し・モード切替、左: データセットとパノラマの一覧、中央: ビュー、右: マスクの一覧と属性(本タスクでは空)、下: 2D 地図と状態)。日本語のみだが辞書の仕組みは持つ。

### 2.2. 上流で決めること

- Electron のプロセス境界(レンダラから core をどう呼ぶか。IPC か Worker か)とファイルダイアログ。
- 球とキューブ面の貼り方、カメラ操作(パノラマ: 見回し、点群: 軌道・パン・ズーム)、マーカーの大きさと距離の閾値。
- 2D 地図の合成(データセットごとの占有図の回転と重なり)と階の判定。
- E2E の流し方(devcontainer の Xvfb で Playwright の Electron ドライバ。`docs/testing/README.md` の方針に沿うか、本機能の `test-functional.md` に前提として書く)。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 【対話】要件定義の差分の壁打ち → 清書 → 承認(`requirements.md`)
- [ ] 2. 【対話】機能設計の差分の壁打ち → 清書(`functional-design.md`)
- [ ] 3. 【対話】上流レビュー(Codex・1 回)→ 人間が指摘ごとに対応を指示 → 修正 → 確定
- [ ] 4. 詳細設計 + 単体試験仕様の差分 作成(`detailed-design.md` / `test-unit.md`)
- [ ] 5. 実装
- [ ] 6. 単体試験 実施・デバッグ
- [ ] 7. 【対話】実物レビュー: サンプル bundle を開いて歩き回る様子を人間が確認 → 確定
- [ ] 8. 総合試験仕様の差分 作成(`test-system.yml` + `.md`)
- [ ] 9. 総合試験仕様レビュー(Codex・1 回)+ 指摘反映
- [ ] 10. 機能試験仕様の差分 作成(`test-functional.md`)
- [ ] 11. 機能試験(E2E)実施・デバッグ
- [ ] 12. 総合試験(受入 + 非機能)実施・デバッグ(640 MB のサンプルで開く時間・地点の切替の体感)

> 試験仕様は**このタスク内で必ず書き終える**(実装だけで完了にしない)。

## 4. 記録(進行に応じて追記)

- 試験仕様の順序(`flow`)と選んだ理由: impl-first(見え方・操作感が論点)
- 壁打ちで合意したこと:
- 作成/更新したドキュメント:
- **レビュー記録**
  - 上流レビュー(Codex):
  - 総合試験仕様レビュー(Codex):
  - 人間の指示による追加の Codex レビュー:
- 実物レビュー:
- 主な実装(ファイル・コミット):
- 詳細設計からの申し送り:
- **実施記録**
  - 単体 / 機能 / 総合:
  - 実施しなかった範囲とその理由:
  - 不具合と対処:
- ドキュメント量:
- 積み残し・派生タスク:
