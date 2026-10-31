---
id: 20261031-bundle-editor-windows-package
type: feature-modify
title: NavVis bundle 編集ツール — Windows 向けの配布物(Node を同梱し、展開して起こすだけで使える)
feature: bundle-editor
target: bundle-editor/packages/app(配布物の作り方と NodeLocator の見つけ方)
status: todo
created: 2026-10-31
issue: "2026-10-31 のユーザー指示「Node を別途インストールは厳しいので、同梱できないか？」で起票。要件 §6.1 の「Node を配布物に同梱するかは配布のタスクで決める」の配布のタスク"
interactive: false
upstream_model: opus
flow: spec-first
---

# NavVis bundle 編集ツール — Windows 向けの配布物(改修)

## 1. やりたいこと

利用者の Windows の PC に Node・npm・git を入れずに、配布物を展開して exe を起こすだけで、閲覧・編集・重ね表示・数え上げ・プレビュー・書き出しまで使えるようにする。

- 今は利用者がクローンして `npm ci` からビルドする前提で、Node 22.18 以上が要る(要件 §4 可用性・運用、§6.1)。
- 前提のタスク: [20261029-04-bundle-editor-ui-edit](../doing/20261029-04-bundle-editor-ui-edit.md)(Windows の実機の試験はこの配布物で行えるようにする)。

## 2. 補足・制約

### 2.1. 決定事項(2026-10-31。ユーザー指示「可能な限り推奨で続けて」により推奨案で決めた)

1. 配布物は Windows x64 の zip(ポータブル。展開して `bundle-editor.exe` を起こす)。インストーラーとコード署名は作らない(SmartScreen の「詳細情報 → 実行」の案内を添える)。
2. Node は公式の Windows x64 の `node.exe`(22 系の LTS、22.18 以上。版は固定して記録する)を配布物の resources に同梱する。sharp は Electron の外の Node で動かす今の構成(要件 §6.1)を変えない。
3. Electron 自身を Node として使う(`ELECTRON_RUN_AS_NODE`)案は採らない(Linux で sharp と GLib が衝突した構成で、OS によって経路が分かれ、Windows での確かめが実機頼みになるため)。
4. `NodeLocator` の見つけ方を「`BUNDLE_EDITOR_NODE` → 同梱の node → `PATH`」にする(同梱があれば PATH の Node より先に使う)。
5. 配布物には CLI の dist と、Windows x64 用の sharp のバイナリ(`@img/sharp-win32-x64`)を入れる。配布物は devcontainer(Linux)で作れること(Windows の PC でのビルドを要しない)。
6. 配布物の作り方は 1 コマンドのスクリプトにし、出力先・同梱した Node と Electron の版・作った元のコミットを記録する。

### 2.2. 上流で決めること

- 配布物を作る道具(electron-builder の zip ターゲット か、自前のスクリプトでの組み立て)。
- node.exe の取得と検証(公式の SHASUMS256 での照合、取得物の置き場とキャッシュ)。
- 配布物の大きさの目安と、devcontainer で確かめられる範囲(構成・ファイルの有無・版の記録)と Windows の実機でしか確かめられない範囲の切り分け。
- 要件 §4・§6.1 の「利用者の PC の Node 22.18 以上が要る」の書き換え(配布物では不要、ソースから動かすときは要る)。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 要件定義の差分 清書(`requirements.md`)
- [ ] 2. 機能設計の差分 清書(`functional-design.md`)
- [ ] 3. 上流レビュー(Codex のレビューゲートは実施しない方針(2026-09-07))
- [ ] 4. 詳細設計 + 単体試験仕様の差分 作成(`detailed-design.md` / `test-unit.md`)
- [ ] 5. 総合試験仕様の差分 作成(`test-system.yml` + `.md`)
- [ ] 6. 機能試験仕様の差分 作成(`test-functional.md`)
- [ ] 7. 実装
- [ ] 8. 単体試験 実施・デバッグ
- [ ] 9. 機能試験 実施・デバッグ(devcontainer で確かめられる範囲)
- [ ] 10. 総合試験 実施・デバッグ(Windows の実機で展開して起こす確認は利用者が行う)

> 試験仕様は**このタスク内で必ず書き終える**(実装だけで完了にしない)。

## 4. 記録(進行に応じて追記)

- 試験仕様の順序(`flow`)と選んだ理由: spec-first(配布物の構成は事前に決めきれ、操作感の論点が無い)
- 作成/更新したドキュメント:
- 主な実装(ファイル・コミット):
- **実施記録**
  - 単体 / 機能 / 総合:
  - 実施しなかった範囲とその理由:
  - 不具合と対処:
- 積み残し・派生タスク:
