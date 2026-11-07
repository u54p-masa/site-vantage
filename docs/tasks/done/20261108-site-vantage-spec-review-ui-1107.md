---
id: 20261108-site-vantage-spec-review-ui-1107
type: regression
title: SiteVantage — 機能試験仕様・総合試験仕様を 2026-11-07 の UI の変更に合わせて見直す(文書のみ)
feature: site-vantage
target: docs/features/site-vantage/test-functional.md、docs/features/site-vantage/test-functional/{mesh,mesh-tiled,bim,pano-marks,cloud-settings}.yml、docs/features/site-vantage/test-system/{crop,crop-real-nonfunctional,cache,ui,failure}.yml、docs/features/site-vantage/detailed-design/{pano-map,crop,cache}.md
status: done
created: 2026-11-08
issue: "2026-11-08 の E2E の立て直し(20261108-site-vantage-e2e-rerun)では、落ちた spec に対応するケースだけ機能試験仕様を直した。落ちなかったが古い記述が残るケース、E2E の無いケース、総合試験仕様は見ていなかった。"
interactive: false
flow: test-only
---

# SiteVantage — 機能試験仕様・総合試験仕様の 2026-11-07 の UI への見直し(2026-11-08)

## 1. 要望

- 2026-11-07 の UI の変更(右パネルの表示・断面の区画の廃止、クロップの帯の独立トグルとポップオーバー、視点の操作のメニュー `view-ops`、キャッシュの左への移動、右クリックのメニューの改名、干渉チェックの操作モード化、2D マップの回転、パノラマの画像の調整のポップオーバー、副ペインのクロップの 2 択)に、機能試験仕様と総合試験仕様の全ケースを合わせる。E2E は流さない(文書だけ)。
- 要件に旧 UI を前提にした文が残っていれば報告だけする。古くなった UI 画像を一覧にする(撮り直し・描き直しは別の人が行う)。

## 2. 前提・判断

- 機能試験仕様(`test-functional.md`・`test-functional/*.yml`)と総合試験仕様(`test-system.md`・`test-system/*.yml`)を、旧 UI の語(`right-tool-display` / `-clip` / `-cache`、`right-section-*`、`crop-toggle`・`crop-reset`、`floor-cut-*`、`marker-occlusion`、`pane-menu-crop-*`、「原点を合わせて読込」「パノラマで見る」「箱をリセット」「右パネルの表示 / 断面 / キャッシュ」など)で grep し、加えて文書の kebab-case の語のうち `site-vantage/src` に現れないものを洗い出して 1 件ずつ見た。`note:` の行(過去の改めの記録)は除いて見た。
- 当たりの多く(`right-toolbar.yml`・`poi-tools.yml`・`cloud-settings.yml` FT-3000・`model3d-clone.yml` など)は、旧い部品が「無い」ことを確かめる否定の期待か、2026-11-08 にすでに直した手順だったので触らなかった。`model3d-clone.yml` の配置ダイアログの題「CADモデル読込」は今の辞書(`model3d` の配置ダイアログの `title`)の値のままで正しい。
- FT-401 は `status: obsolete` なので `crop-toggle` の手順を残した。
- UI の今の形は機能設計とコードで確かめた。指示書には「`view-orbit`・`view-projection` は帯の独立のボタン」とあったが、コード(`view-toolbar.ts`・`viewport.ts` の `viewOps`)と機能設計 §58.15 ではオービット・平行投影も「視点の操作」のパネル `view-ops-panel` の選択肢なので、そちらに合わせた。
- 矩形の「リセット」: 機能設計 `crop.md` §9.14.3(と §9.14.6)は 2026-11-07 にリセットのボタンを除いたとし、コードにも無い。一方で要件 REQ-54・AC-111・AC-1504・REQ-1051 と機能設計 §9.3・§9.4 にはリセットが残っている。要件を勝手に変えないため、リセットを受入で確かめる ST-402・ST-412・ST-414 はリセットの手順を「クロップの設定の矩形のモードの「リセット」」の形に改めて残し、食い違いを解くまで行えない旨を note に書いた。ST-400 の「表示の設定にクロップのスイッチと「箱をリセット」がある」は付随の確認なので、帯の主ボタンと ▾ の確認に替えた。
- `spec_file`・`implemented`・`test-functional-results.yml`・`test-system-results.yml`・`meta.parts` は触らない。
- 設計書は明らかに古い記述だけ直した(詳細設計の 3 か所)。機能設計の当たり(crop・pano-map・center-layout・project-explorer・pano-adjust・model3d-2・right-toolbar・left-select・cloud-settings)は、どれも廃止や移動を日付つきで説明する記述だったので触らなかった(`crop.md` §9.3・§9.4 のリセットは上の食い違いとして §5 に挙げる)。

## 3. 変更

### 3.1. 機能試験仕様(7 ケース・5 yml と共通の手順)

- `test-functional/mesh.yml` FT-1100・FT-1101・FT-1109: `crop-toggle` の入切を 3D 表示の帯の `view-crop`(`aria-pressed`)に改めた。
- `test-functional/mesh-tiled.yml` FT-1306: 前提の `crop-toggle` を切る操作を `view-crop` に改めた。
- `test-functional/bim.yml` FT-1200: `crop-toggle` を入れる操作を `view-crop` に改めた。
- `test-functional/pano-marks.yml` FT-2208(実 IVION): 右パネルの「表示」の `marker-occlusion` を、帯の `pano-markers-occlusion` に改めた。
- `test-functional/cloud-settings.yml` FT-3004(実 IVION): 「display を開き」を、帯の点群の ▾ `view-kind-cloud-settings` のポップオーバーと詳細(`display-more`)の操作に改めた。
- 各ケースの `note` に「2026-11-08: 2026-11-07 の UI の変更(…)に合わせて…を改めた。」を足した。
- `test-functional.md` §2.14: 区画を機能ごとに分けた項の、今は無い区画 `display`・`clip` への振り分けを直し、「断面の設定の読み替え(2026-11-08)」の項を足した(`crop-toggle` → `view-crop`、クロップの設定のポップオーバー、`floor-cut-*` → フロアのモード、`crop-reset` の廃止、オービット・平行投影・固定・向きは `view-ops-panel`、ドールハウスは表示設定、副ペインのクロップの 2 択)。

### 3.2. 総合試験仕様(10 ケース・5 yml)

- `test-system/crop.yml` ST-400: 右パネルの表示の設定を読む手順と「スイッチと「箱をリセット」がある」の期待を、帯のクロップの主ボタン `view-crop` と ▾ `view-crop-settings` に改めた。
- `test-system/crop.yml` ST-402・ST-412、`test-system/crop-real-nonfunctional.yml` ST-414: クロップのスイッチを帯の主ボタンに、「箱をリセット」をクロップの設定のポップオーバーの矩形のモードの「リセット」に改め、リセットの食い違い(§2)を note に書いた。
- `test-system/crop.yml` ST-409・ST-410・ST-413: 「スイッチが入 / 切」を帯の主ボタンの押した見た目(`aria-pressed`)に改めた。
- `test-system/cache.yml` ST-205: 「右パネルのキャッシュの節」を左ツールバーの節 `cache` に改めた。
- `test-system/ui.yml` ST-35: 「右パネルに点の上限・点の大きさがある」を、帯の点群の ▾ で開く表示設定のポップオーバーに改めた。
- `test-system/failure.yml` ST-49: 「右パネルの点の大きさを変え」を表示設定のポップオーバーでの操作に改めた。

### 3.3. 詳細設計(明らかに古い記述だけ)

- `detailed-design/pano-map.md` §21.4.16 の設定の項: `DisplayPanel` のチェックボックス `marker-occlusion` を、帯のボタン `pano-markers-occlusion`(`viewport.ts`・`view-toolbar.ts`)に改めた。
- `detailed-design/crop.md` の帯の項: 「E2E のクロップの spec は後で直す」を、2026-11-08 に直した旨に改めた。
- `detailed-design/cache.md` のファイル構成の表: `cache-panel.ts` の置き場を右パネルから左パネルの節 `cache`(`left-panel.ts`)に改めた。

### 3.4. 判定が変わるケース

- ST-400: 期待の 1 項目が「クロップのスイッチと「箱をリセット」がある」から「帯に主ボタンと ▾ があり、▾ はクロップを入れるまで押せない」に変わった。
- ST-35: 点の上限・点の大きさの在りかの期待が右パネルから表示設定のポップオーバーに変わった。
- ST-402・ST-412・ST-414: リセットの手順はリセットのボタンが無いので、食い違いを解くまで行えない(実施すると blocked か fail)。
- 機能試験仕様の 7 ケースは操作の在りかの読み替えだけで、合否の基準は変わらない(FT-2208・FT-3004 は実 IVION のケース)。

## 4. 確認

- `python3 tests/check_docs_yaml.py --feature site-vantage`: エラー 0 件・警告 0 件(exit 0)。
- `python3 tests/check_design_refs.py --feature site-vantage`: エラー 0 件(exit 0)。
- `python3 tests/check_i18n_key_refs.py --feature site-vantage`: 辞書に無い 0 件・エラー 0 件(exit 0)。
- `python3 tests/check_code_refs.py --feature site-vantage`: エラー 0 件・警告 0 件(exit 0)。
- `python3 tests/check_doc_links.py`: 切れ 0 件(exit 0)。
- E2E は流していない(文書だけ)。

## 5. 残した課題

### 5.1. 要件と機能設計の食い違い(報告だけ。要件は直していない)

- 矩形の「リセット」: 要件 REQ-54(s03-features §3.9)・REQ-1051・AC-111・AC-1504 はリセットを求めるが、機能設計 `crop.md` §9.14.3・§9.14.6 とコードは 2026-11-07 に除いた。同じ機能設計の §9.3(右パネルから移した名前の対応)・§9.4(リセットの振る舞い)にはリセットが残る。どちらに寄せるかを決める必要がある(ST-402・ST-412・ST-414 はそれまで行えない)。
- 原点に合わせた読込: 要件 `model3d-2.md` §7.12 の AC-193 に「「原点を合わせて 3D モデル読込」ではサイトの原点に置かれること」が残るが、`model3d.md` §7.4(配置)の入口の項と機能設計 `model3d-2.md` §13.11 は 2026-11-07 に除いた。
- キャッシュの節の在りか: 要件 `s03-features.md` §3.7 のキャッシュの上限の項に「右パネルのキャッシュの節に」が残る(今は左パネルの節 `cache`)。
- 遮蔽の在りか: 要件 `cloud-settings.md` §6.47 の「マーカー(遮蔽)は … 区画の末尾に足す」が残る(機能設計 `cloud-settings.md` §47 は帯のボタンへ移したとする)。
- 要件 `pano-map.md` §3.20 の奥行きの画像の項は「置き場は右パネルの「表示」の区画とし」と書いた後に括弧で帯へ移したと添えていて、1 文の中で食い違う。
- 廃止した階の切り取りを今ある機能として書く文: `hide-volume.md`(クロップ・階の切り取りと同時に使ったとき)、`model-physics.md`(階の切り取りだけでは入れない・階の切り取りで描かない点)、`cache-download.md`(対象の表示の「階の切り取りの階」)。`bim.md`・`mesh-tiled.md`・`s03-features.md` §3.7 の「階の切り取りの階の読み方」は REQ-73 の階の読み方が残るので意味は通るが、名前が古い。

### 5.2. その他の気づき

- `site-vantage/e2e/kke.spec.ts` の FT-2208 は今も `testId('marker-occlusion')` を押している(実 IVION の spec で流していないので気づかれていない)。機能試験仕様は帯の `pano-markers-occlusion` に改めたので、spec も合わせる必要がある。
- en の辞書 `project.kind.hideVolume` は今も "Space clear"(`hideVolume.defaultName` などは "Clear Space")。機能設計 `project-explorer.md` の文言の表も "Space clear" のまま。呼び名をそろえるかの判断が要る。

### 5.3. 古い UI 画像の一覧(撮り直し・描き直しの入力)

2026-11-07 の変更で古くなった画像と、参照している設計書の節。`.drawio` があるものは作図ソースも直す。

| 画像 | 種類 | 参照している節 | 古い所 |
|---|---|---|---|
| `ui/crop.png`・`crop.drawio` | 作図 | 機能設計 `crop.md` §9.2 | 右パネルの断面の区画(クロップのスイッチ・箱をリセット)。題に「旧い画像」と書いてある |
| `ui/dollhouse.png`・`dollhouse.drawio` | 作図 | `dollhouse.md` §11.2 | 帯の道具の組(ドールハウス・オービット・オルソ・クロップ)と右パネルの階の切り取り。題に「旧い画像」と書いてある |
| `ui/projection.png` | 撮影 | `projection.md` §53.4 | 帯の 通常 / ドールハウス・オービット・オルソ・クロップ・向きのボタンと、右パネルの断面の区画 |
| `ui/view-lock.png`・`view-lock.drawio` | 作図 | `view-lock.md` §60.2 | 帯に並ぶ固定の組(今は「視点の操作」のパネルの中) |
| `ui/crop-view.png`・`crop-view.drawio` | 作図 | `crop-view.md` §45.5 | 帯に並ぶ向きのボタンとオービットのボタン |
| `ui/center-layout.png`・`center-layout.drawio` | 作図 | `center-layout.md` §58.2 | ペインのメニューのクロップの項目と、ペインの帯の旧い道具の組 |
| `ui/cloud-settings.png`・`cloud-settings.drawio` | 作図 | `cloud-settings.md` §47 | 右パネルの「表示」の区画として描いた並び(題に「2026-11-07 より前」と書いてある) |
| `ui/hide-volume.png`・`hide-volume.drawio` | 作図 | `hide-volume.md` §62.2 | 「A. 右パネル「断面」」の中のスペースクリアの小区画・クロップのスイッチ・箱をリセット・階の切り取り |
| `ui/cache-section.png`・`cache-section.drawio` | 作図 | `cache.md` §7.10.1 | 右パネルのキャッシュの節(今は左パネルの節 `cache`) |
| `ui/cache-section-errors.png`・`cache-section-errors.drawio` | 作図 | `cache.md` §7.10.2 | 同上 |
| `ui/offline-view.png`・`offline-view.drawio` | 作図 | `cache.md` §7.15.6 | 右パネルの表示の設定とキャッシュの節 |
| `ui/right-toolbar.png`・`right-toolbar.drawio` | 作図 | `right-toolbar.md` §21.1 | 右ツールバーの下段(表示の設定・キャッシュ)。2026-11-05 の区画の分割の前の形 |
| `ui/model3d-shot-view-menu.png` | 撮影 | `model3d-2.md` §13.8 | 右クリックのメニューが旧い 3 項目(Load CAD model・Load CAD model at origin・Add from CAD model library)、帯も旧い |
| `ui/model3d-shot-panel.png` | 撮影 | `model3d-2.md` §13.8 | 帯(通常 / ドールハウス・オービット・クロップ・向き)と右ツールバー(表示の区画)が旧い |
| `ui/model-collision.png`・`model-collision.drawio` | 作図 | `model-collision.md` §61.3 | 操作パネルの下の独立の「干渉チェック」の枠(今は操作パネルの操作モード「干渉チェック」。簡易 / 高精度の選択も無い) |
| `ui/model3d-floating.png`・`model3d-floating.drawio` | 作図 | `model3d-floating.md` §64.3 | 切り離した操作パネルの中の「干渉チェック ▶ 実行」の描き方(操作モード化の前) |
| `ui/model-physics.png`・`model-physics.drawio` | 作図 | `model-physics.md` §65.3 | 区画の並びの「操作パネル・干渉チェック」の描き方(操作モード化の前) |
| `ui/pano-map.png`・`pano-map.drawio` | 作図 | `pano-map.md` §20.2 | 2D フロアマップの `map-north`・`map-site-up` と回転、パノラマの ▾ `view-kind-pano-settings` が無い |
| `ui/crop-map.png` | 撮影 | `crop.md` §9.11 | 2D フロアマップの `map-north`・`map-site-up` が無い(軽微) |
| `ui/mesh-panel-states.png`・`mesh-panel-states.drawio` | 作図 | `mesh-run.md` §16.8.1 | 右パネルの「表示」のタブとして描いた(2026-11-05 より前から古い) |
| `ui/mesh-tiled.png`・`mesh-tiled.drawio` | 作図 | `mesh-tiled-run.md` §18.8.1 | 同上 |
| `ui/poi-states.png`・`poi-states.drawio` | 作図 | `poi.md` §8.4.1 | 文言「右パネルの表示の設定で切り替えます」 |
| `ui/poi-view.png`・`measure.png`・`volume-edit.png`・`volume-result.png`(と各 `.drawio`) | 作図 | `poi.md` §8.4.1、`measure.md` §12.2、`volume.md` §10.4.1 | 右パネルに「表示の設定」の節が描かれている(旧いタブの形) |
| `ui/left-select-site.png`・`left-select-site-dark.png`・`left-select-instance.png` | 撮影 | `left-select.md` §57.1 | 左ツールバーの節が 3 つ(今は site・dataset・poi・project・cache の 5 つ。軽微) |

- `ui/main-window.png`・`main-window-dark.png` は 2026-11-08 に撮り直し済み。`cad-convert-dialog.png`(2026-11-07)・`top-bar-menu.png` は変更の影響を受けない。
