# 右パネルの「スペースクリア」を単独の区画にし、mmview2 と同じにする

- 種別: feature-modify
- 機能: site-vantage(§62 スペースクリア、§21 / §22 右ツールバー)
- 状態: done(2026-11-07)

## 1. 要望

2026-11-07 ユーザー指示: 「右パネルのスペースクリアは単独のパネルにして。mmview2 とまったく同じにして」

## 2. 前提・判断

### 2.1. 前提

- これまでスペースクリアは右パネルの断面の区画(`clip-panel.ts`)の、階の切り取りの下の小区画(`hide-volume-section.ts`)だった。
- mmview2 の正は右パネル「スペースクリア」(`ng-apps/projects/mmview2/src/app/pc-hide-volume/pc-hide-volume-panel.html`・`.scss`、共有の `right-panel/poi-list-panel.scss`)、右ツールの定義(`features/pointcloud-hide-volume.gate.ts` の `rightTools`)、作成・編集の操作パネル(`pc-hide-volume-op-body.html`・`.scss`、埋め込みの宿 `right-panel/panel-embed-split.ts`)、辞書(`pc-hide-volume/i18n/{ja,en}.json`)。
- データの持ち方(`HideVolumeService`・設定・保存)は変えず、UI を写す。状態の追加は最小にする(部品にチェック・名前の絞り込み・並べ替えだけを持たせ、サービスにまとめての入切 `setEnabled` とまとめての削除 `removeMany` と、入切を変えない `focus(id, false)` を足した)。

### 2.2. 判断

- 区画の ID は `hideVolume`(辞書の名前空間と同じ)。右ツールバーでは上段 4 のまとまりの「ライブラリ」の後(mmview2 で錨を「3Dモデルライブラリ」にして置くのにならう)。絵柄は mmview2 の右ツールの絵の座標を 2/3 にして 16 × 16 に写した。名前は mmview2 の `rightTool.pcHideVolume`(スペースクリア / Clear Space)。
- 保存された区画の値の落とし方は既存の規則のまま(`isRightSection` に通らない値は既定の区画)。`hideVolume` は新しい値なので、前の版の設定に影響しない。
- 断面の区画の名前・アイコン・中身(クロップと階の切り取り)は変えない。
- プロジェクトエクスプローラーの「領域削除」を開くと、断面ではなくスペースクリアの区画を出す。
- mmview2 の「追加」(点群のクリックで 2 m の矩形を置く)は、SiteVantage の「矩形を置く」(平面図の中央に正方形)に当てた。SiteVantage だけの「多角形を描く」は、mmview2 の五角形の絵のコマンドボタンとして追加の左に残した(E2E の見本と体積の計測と同じ描き方を失わないため)。
- 「すべて」のスイッチと行の削除のボタンは mmview2 の右パネルに無いので除き、すべて選択と「選択した除去を ON / OFF」「選択したスペースクリアを削除」に置き換えた。
- 2D フロアマップ・プロジェクトエクスプローラーで選んだ立体の行は、mmview2 の `.selected`(チェック)と見分けるため、左端のアクセント色の帯(class `current`)で示す。行の名前のクリックで選ぶ操作は、mmview2 にならって行のダブルクリック(視点を寄せる。入切は変えない)に替えた。
- en の文言は mmview2 にそろえて「Clear Space」にした(既定の名前 `Clear Space N` と削除の確認の題も)。

### 2.3. mmview2 との意図的な差

| mmview2 | SiteVantage | 理由 |
|---|---|---|
| 見出しの更新・i アイコン(説明文) | 持たない | 一覧はこの PC の設定で読み直しが要らない。説明文の「開き直すと、すべて OFF に戻ります」が当てはまらない(入切も保存する) |
| 絞り込みの区画(エリア・グループ・状態) | 持たない(見出しの名前の絞り込みだけ) | 立体が POI の属性(エリア・グループ)を持たない |
| まとめての形状の表示 / 非表示、行の形状の表示、塗る範囲のトグル | 持たない | 枠線はいつも描き(機能設計 §62.14)、縞の塗りを持たない |
| 行の POI アイコン(1 秒で拡大)・2 行目の POI タイプとエリア・メモ | 代わりの四角・2 行目に頂点の数 | 立体がアイコン・POI タイプ・メモを持たない |
| 行の「取り込み先へ」 | 持たない | プロジェクトエクスプローラーの取り込みは保存の時に自動で入る(§62.13) |
| 行にマウスを載せると枠線をマゼンタで強調 | 持たない | 選んだ立体の見た目(§62.14)と 2D フロアマップの選択を使う |
| 使えないときの帯・読み込み中の帯・知らせの行 | 持たない | 自前の材質で使えない状態が無く、一覧の読み込みが無い。保存の失敗は既存の帯 |
| ツールチップ(lib の `libTooltip`) | `title` | SiteVantage の他の区画と同じ |
| 作成・編集の操作パネル(フローティング / 埋め込みの 2 つの姿、移動・回転・再配置・形状編集・属性編集のモード、座標系、属性の欄) | 一覧の下の埋め込みの欄だけ。見出し(題・閉じる)と下段([キャンセル][保存])の見た目を写し、中身は平面図の操作の案内・名前・底面と上面の数値・頂点の数 | 立体を平面図で直す(機能設計 §62.4)。姿の切り替えと操作のモードは §4 の残した課題 |

### 2.4. 後回し

- E2E の実行、UI 画像(`docs/features/site-vantage/ui/hide-volume.png`)の撮り直し、機能試験仕様・総合試験仕様の更新はユーザー指示で後回し。E2E の見本(`e2e/hide-volume.spec.ts`・`e2e/project-explorer.spec.ts`・`e2e/right-toolbar.spec.ts`)は区画と要素の変更に合わせて書き換えたが、流していない。

## 3. 変更

- 要件 `requirements/hide-volume.md`: REQ-990・REQ-993・REQ-995 と AC-1411・AC-1416・AC-1458 を単独の区画とまとめての操作に合わせた。
- 機能設計 `functional-design/hide-volume.md` §62.2・§62.3(書き直し)・§62.4・§62.7・§62.8・§62.10(移植元との対応に右パネルと操作パネルの行)・§62.13・§62.14.5、`functional-design/right-toolbar.md` §21.3、`functional-design/project-explorer.md`。
- 詳細設計 `detailed-design/hide-volume.md` §62.1・§62.7(`setEnabled`・`removeMany`・`focus(id, enable)`・`confirmRemoveMany`)・§62.10(書き直し)・§62.11・§62.13、`detailed-design/right-toolbar.md` §22.2・§22.3・§22.5、`detailed-design/project-explorer.md`。
- 単体試験仕様 `test-unit/hide-volume.yml`(UT-6864 を改め、UT-6883・UT-6884 を足した)、`test-unit/right-toolbar.yml`(UT-3000・UT-3012〜UT-3014・UT-3016・UT-3022・UT-3031)、`test-unit/project-explorer.yml`(UT-6945)。
- コード: `site-vantage/src/renderer/app/hide-volume-panel.ts`(新規。`hide-volume-section.ts` を置き換え)、`hide-volume-ui.ts`(新規)、`clip-panel.ts`・`right-panel.ts`・`right-toolbar-layout.ts`・`src/shared/right-sections.ts`・`services/hide-volume.service.ts`・`services/project-ports.ts`・`app.config.ts`、辞書 `i18n/{ja,en}.json`。
- テスト: `test/renderer/app/hide-volume-sources.test.ts`(mmview2 の辞書・CSS の値との照合を含む)・`hide-volume-ui.test.ts`(新規)・`test/renderer/services/hide-volume.service.test.ts`・`right-toolbar-layout.test.ts`・`right-toolbar-sources.test.ts`・`right-split-sources.test.ts`・`project-ports.test.ts`・`test/shared/right-sections.test.ts`。E2E の見本(§2.4)。

## 4. 確認

- `npx tsc --noEmit -p tsconfig.renderer.json`・`-p tsconfig.node.json`・`-p tsconfig.test.json`、`node scripts/build.ts`、`npx vitest run test/renderer test/shared` が通る。
- `check_docs_yaml`・`check_design_refs`・`check_code_doc_refs`・`check_i18n_key_refs`・`check_unit_test_ids`(`--feature site-vantage`)が exit 0。
- 残した課題: 作成・編集の操作パネルのフローティング / 埋め込みの 2 つの姿と、3D モデルの操作パネルと同じ操作のモードの欄(移動・回転・再配置・形状編集・属性編集)。行ごとの形状の表示 / 非表示と、マウスを載せた行の枠線の強調。E2E の実行と UI 画像の撮り直し。
