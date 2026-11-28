<!-- detailed-design.md の分割パーツ(道具の行のパノラマへの処理とべた塗りの色。1. ファイル構成 1.16. / 2. データ 2.19. / 4. プログラム 4.41.〜4.42. / 5. 処理フロー 5.37.)。目次: ../detailed-design.md -->

### 1.16. 道具の行のパノラマへの処理で足す・変えるファイル

機能設計 §2.21.1・§2.22・§2.23・§2.26・§3.8.1 の、選択中のマスクのパノラマへの処理を道具の行で変える UI と、処理を訊かない書き出しのダイアログと、前の版のプロジェクトを開いたときの知らせを受け持つ。処理の値を変える属性の欄と共通の強さの入力は §1.21・§4.49。core の側(スキーマ・読み替え・書き出し)は §2.6・§2.21・§4.12〜§4.19・§5.8〜§5.10。判定は DOM を持たない純関数に置き、vitest で試す(§1.5 の規則)。

```
packages/bundle-editor-app/src/renderer/
  edit/blur-settings.ts          純関数: 入力の文字列 → 強さ(度・cm)の確定値か拒否、見本の表、押せるかの判定
  app/pano-blur-settings.ts      PanoBlurSettings(道具の行の方式・強さ・色)
  app/color-swatch-picker.ts     ColorSwatchPicker(色を選ぶ枠。データセットの色とべた塗りの色で共有)
```

変えるファイル:

| ファイル | 変えること |
|---|---|
| core `mask/settings.ts` | 既定値(`fillColor`・`strengthCm`・点群の `fillColor`)、強さ(cm)の範囲の定数、`fillColor` を 8 ビットの色へ直す関数(`average` なら null を返し、`#rrggbb`(16 進 6 桁)以外の書き方なら `RangeError` を投げる)。幾何の入口(§1.9)から出す |
| `app/edit-toolbar.ts` | パノラマ表示で「ぼかしのプレビュー」の右に `PanoBlurSettings` を置く |
| `app/mask-attributes.ts` | ボリューム・2D マスクのパノラマへの処理とボリュームの点群への処理の方式・強さ・色(§4.49.3) |
| `app/export-dialog.ts`・`edit/export-form.ts` | 処理のパラメータを訊かず、出力先だけを受ける(§4.42) |
| `app/dataset-color-picker.ts`(§1.14 で足す) | `ColorSwatchPicker` に見本の表を渡す薄い包みにする(§4.41) |
| `reader/project-ops.ts`・`shared/protocol.ts` | `ProjectState` の `opened` に読み替えの結果を足す(§5.37) |
| `services/project-store.service.ts`・`services/bundle-session.service.ts` | 読み替えの知らせを状態の欄の警告へ出す(§5.37) |
| `edit/mask-list.ts`・`app/mask-list-panel.ts` | 一覧の行に、処理の値と効く範囲の全文のツールチップを出す(§4.49.4) |
| `i18n/ja.json` | `edit`(道具の行の設定)・`maskList`(点群への処理の 4 つ・パノラマへの処理の 4 つ・値の表記)・`maskAttr`・`export`(処理の案内の 1 行・段階名「色の集計」)・`appWarning`(読み替えの知らせ) |

- `mask-list.ts` の「処理」の表記は方式の値で辞書を引くので、辞書の `maskList.pointCloud`・`maskList.panorama` の項が表示名の正になる。
- この機能は `renderer/view/` に触れない。プレビューの作り直しは、値が変わったときに今も呼ばれる `PreviewService.refresh` に任せる(§5.24)。

### 2.19. パノラマへの処理の書き込み

正は `ProjectStore.value` の各マスクの `panorama` で、道具の行と属性の欄の 2 か所が同じ値を読む。状態を別に持たないので、どちらで変えてももう一方の表示は signals で揃う。

| 書き手 | 書く時 | 書く口 |
|---|---|---|
| 道具の行(`PanoBlurSettings`) | 確定した時点(§4.41) | ボリュームは `EditStore.setAttrs`、2D マスクは `EditStore.setMask2dPanorama` |
| 属性の欄(`MaskAttributes`) | 確定した時点(§4.49.3) | 同上 |

- どちらも 1 操作として `EditHistory` に入り(機能設計 §2.24)、値の規則は `mask-ops.ts` の `patchPanorama` だけが守る(§4.49.1)。
- アプリは `export` を書かない。`export.panorama`・`export.pointCloud` は開いた値のまま書き戻す。
- 書き出し中(`EditStore.readOnly`)は道具の行・属性の欄のどちらも押せない。書き出しは保存したプロジェクトで行うので、書き出し中の変更は出力に関わらないため。
- 道具の行の設定の並び(`PanoBlurSettings` の要素)のツールチップに「選択中のマスクのパノラマへの処理(マスクを選ぶと変えられます)」を出す。

### 4.41. 道具の行の設定(PanoBlurSettings)と色を選ぶ枠(ColorSwatchPicker)

`PanoBlurSettings` は `EditToolbar` の子で、パノラマ表示のときだけ置く。プレビューの ON / OFF によらず出す。値は選択中のマスク(`EditStore.selection` を `findMask` で引く)の `panorama` を `resolveVolumePanorama` で埋めた値。何も選んでいなければ `newMaskPanorama()` の値を出し、方式・強さ・色のどれも押せない(`ro`)。点群の道具の行(§4.54)は選択が無いと何も出さないが、この行はプレビューの右の置き場を保つために押せない形で出す。選択中のボリュームの方式が `none` なら押されたボタンは無く、強さも色も出さない。

- 方式: 3 つのボタンの切り替え。選んでいる 1 つを `aria-pressed` と強調色で示す。押した時点で確定する。
- 強さ(`gaussian`・`mosaic`): 共通の強さの入力 `StrengthInput`(§4.49.2。スライダーの幅 120 px、0.1〜5.0・0.1 刻み、入力の読み方は `blur-settings.ts` の `parseStrengthDeg`)。確定した値を書く。
- 色(`fill`): 強さの代わりに 16 px 四方の見本と値の文字(`#rrggbb` か辞書の「平均色」)を出し、押すと `ColorSwatchPicker` を開く。
- 幅が足りないとき: `PanoBlurSettings` は親のビューの要素の幅を `ResizeObserver` で見て、しきい値(道具の行が 1 行に収まる幅。実物で決める定数)を下回れば `StrengthInput` のスライダーを隠す。CSS のコンテナクエリにしないのは、ビューの要素にコンテナの指定を足すと `renderer/view` の配置に触れるため。
- 試験の口: 方式 `blur-method-<gaussian|mosaic|fill>`、強さの `StrengthInput` の `testId` `blur-strength`(スライダー `blur-strength-range`・数値 `blur-strength-input`)、色の見本 `blur-fill-color` の `data-testid`。

`ColorSwatchPicker` は §4.37 の `DatasetColorPicker` の中身(位置の決め方・見本の 2 行 × 5 列・今の色の印・「その他の色…」・「既定に戻す」・Esc と枠の外の押下で閉じる)を、見本の表と書き込み先を入力で受ける部品に一般化したもの。`DatasetColorPicker` はデータセットの色の見本の表を渡す包みになる。

- べた塗りの色の見本の表(機能設計 §2.21.1 の 10 色)は `blur-settings.ts` に置く。`average` の見本は斜線の模様に「平均」の文字を重ねて描き、「その他の色…」の `input type=color` の初期値には `#808080` を渡す(`average` は色の値を持たないため)。
- 開く向き: 見本の上に開く(道具の行はビューの下端にあるため)。上に収まらないときは下に開く。データセットの色の枠は今までどおり下に開く(向きは入力で受ける)。
- 同時に開くのは画面に 1 つ(開いている持ち主を 1 つだけ持つ)。道具の行・属性の欄(パノラマと点群で持ち主を分ける)のどこから開いても同じ部品で、選んだ値は開いた側が書き込む。「既定に戻す」は `#808080` を書く。
- 試験の口: 枠 `fill-color-picker`、見本 `fill-color-swatch-<0〜9>`、「その他の色…」`fill-color-other`、「既定に戻す」`fill-color-reset`。データセットの色の口は §4.37 のまま。

### 4.42. 書き出しのダイアログ

属性の欄(`MaskAttributes`)はボリュームごとの値を書くので §4.49.3 に置く。一覧(`MaskListPanel`)の表記とツールチップは §4.49.4。

書き出しのダイアログ(`ExportDialog`・`export-form.ts`):

- 処理の方式・強さ・色の入力を持たない。入力は出力先だけで、`ExportSession.submit(output)` に渡す。`export` を書かない。
- 注記 `export.volumesNote`「処理はボリューム・2D マスクごとの設定を使います」と、隠れの余裕の読むだけの表示(`occlusionOf`)を出す。隠れの余裕はこれまでも入力ではなく、処理ごとの置き場が無いマスク共通の値なのでプロジェクトファイルの値を表示で残す。
- ボタンの文言は未保存か新規のときだけ「保存して書き出す」(`submitLabelKey`)。
- 試験の口: `export-dialog`・注記 `export-volumes-note`・`export-output`・`export-error`・`export-cancel`・`export-start` の 6 つ。

### 5.37. 前の版のプロジェクトを開く

1. 読み取りプロセスの `projectProbe`・`projectOpen` が `MaskProject.load` で読む。読み替え(§2.6)は core の中で済み、`ProjectState` の `opened` は読み替えた後の値(版 3)と、読み替えの結果(`volumes`・`masks2d`。今の版なら null)を持つ。
2. `ProjectStore` は読み替えた後の値を開いた時点の中身にする。読み替えた値はファイルの中身と違うので、保存した時点の文字列をどの値とも一致しない空の文字列にし、保存するまで未保存の印を立てる(機能設計 §3.8.1)。取り消しの履歴は読み替えた値から始まる。
3. 読み替えの結果があれば、状態の欄の警告にアプリの警告 `PROJECT_MIGRATED`(`volumes`・`masks2d` を差し込む)を足す。文言は辞書の `appWarning` に置き、「保存すると新しい形で書きます」を含める。core の警告(`PROJECT_LEGACY_MIGRATED`)と別のコードにするのは、CLI の文言に保存の案内を入れないためと、`ErrorMessageService` が名前空間をコードで引き分けるため。
4. 開いたのが bundle を開いた直後(`BundleSession` の確認)でも、ファイルダイアログで開いた(`ProjectStore.openFromDialog`)のでも同じ警告を出す。別のプロジェクトを開いたとき・新規作成のときは、前のプロジェクトの読み替えの警告を外す(古い知らせを残さないため)。
5. 保存すると版 3 で書き、未保存の印が下りる(`fromValue` は版 3 をそのまま受ける)。保存しないまま書き出しても、CLI が同じ読み替えで読むので結果は同じになる。
