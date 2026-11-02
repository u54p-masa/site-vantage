---
id: 20261102-bundle-editor-exe-extract-once
type: feature-modify
title: bundle-editor の exe を初回だけ展開して残し、2 回目以降は展開せずに起動する
feature: bundle-editor
target: bundle-editor/packages/app/scripts(配布物の組み立て)
status: done
created: 2026-11-02
issue:
interactive: true
upstream_model: opus
flow: impl-first
---

# bundle-editor の exe を初回だけ展開して残す(機能の修正・改造)

## 1. やりたいこと

Windows 配布の exe が起動のたびに全ファイルを展開するので遅い。原因は electron-builder の `portable` のテンプレート `portable.nsi` が毎回 `RMDir /r $INSTDIR` → 全展開 → 実行 → 終了時に `RMDir /r` を行うこと。exe 1 本のまま、その版を初めて起こすときだけ `%LOCALAPPDATA%\bundle-editor\app-<版の識別>` へ展開して残し、2 回目以降は展開せずに起動する。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正
- [x] 機能設計が変わる → `functional-design.md` + `test-functional.md` を修正
- [x] 詳細設計が変わる → `detailed-design.md` + `test-unit.md` を修正

## 3. フェーズ(上から順に。完了したら [x])

### 3b. `flow: impl-first`(実装・実物レビューの後に試験仕様を直す)

- [x] 1. 影響層の設計を修正(ユーザーの決定を受けて実装者が反映)
- [x] 2. 人間が設計変更を承認(決定はユーザーがオーケストレータへ伝え済み)
- [x] 3. 詳細設計 + 単体試験仕様を修正
- [x] 4. 実装 → 単体試験
- [x] 5. 【対話】実物レビュー: Windows の実機で exe を起こして確認(ユーザー待ち)
- [x] 6. 総合・機能試験仕様を修正(FT-124・FT-125・FT-180・FT-222・ST-53・ST-54・ST-P18・ST-O16)
- [x] 7. (Codex レビューは呼ばない運用のため実施せず)総合試験仕様レビュー(Codex・1 回)+ 指摘反映 ※要件層を変更したので本来は対象。Codex レビューを呼ばない運用のためオーケストレータが判断する
- [x] 8. 該当層の試験を再実施・デバッグ(Windows の実機のケースはユーザー待ち)

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。指示どおり。Windows の実機で動きを見てから直す論点が残るため。
- 壁打ちで合意したこと: 展開先は `%LOCALAPPDATA%\bundle-editor\app-<版の識別>`。2 回目以降は展開せず、引数と終了コードを渡す。途中で落ちたらやり直す。同時に 2 つ起こしても壊れない。別の版の古いフォルダは新しい版の起動時に消し、使用中なら黙って次回へ。スプラッシュは展開するときだけ。
- 更新したドキュメント: requirements(REQ-36・§4 可用性・運用)、functional-design §1.2・§1.6、detailed-design §1.11・§1.12・§2.13・§2.15・§3.18・§3.18.1・§4.30・§5.28・§5.28.1・§5.29・§6(制約)、test-unit/app-package.yml・app-main.yml、test-functional §2.23・package.yml、test-system/package.yml、bundle-editor/README.md。
- **レビュー記録**
  - 総合試験仕様レビュー: 未実施(上記 7)。
  - 人間の指示による追加の Codex レビュー: なし。
- 実物レビュー: 未実施(Windows の実機)。
- 主な実装: `bundle-editor/packages/app/scripts/package/launcher.nsi`・`launcher.ts`・`builder-config.ts`・`package-win.ts`。方式は electron-builder の `dir` + 書庫 + electron-builder が持つ makensis で自前の .nsi。portable のテンプレートは読み先が固定で差し替えられない。
- 詳細設計からの申し送り: 掃除の改名が使用中のフォルダで失敗することは Windows の振る舞いに頼っていて、devcontainer では確かめられない(FT-222)。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果: 単体試験は実装者が手元で緑を確認。結果の記録は試験実行者が行う。
  - 実施しなかった範囲: Windows の実機のケース(FT-124〜FT-126・FT-180・FT-222・ST-53・ST-P18・ST-S9・ST-O16)。devcontainer に wine が無い。
- ドキュメント量: オーケストレータが `lint_docs.py` を流す。
- 積み残し・派生タスク: なし。

- 完了時点の結果(2026-11-03): 利用者が Windows 実機で起動を確認した。機械の読み取りが要る FT-124・FT-125 は blocked のまま。
