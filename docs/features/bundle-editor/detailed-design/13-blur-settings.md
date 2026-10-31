<!-- detailed-design.md の分割パーツ(ぼかしの設定と塗りつぶしの色。1. ファイル構成 1.16. / 2. データ 2.19. / 4. プログラム 4.41.〜4.42. / 5. 処理フロー 5.37.)。目次: ../detailed-design.md -->

### 1.16. ぼかしの設定で足す・変えるファイル

機能設計 §2.21.1・§2.22・§2.23・§2.26・§3.8.1 の、編集中の画面でぼかしの方式・強さ・塗りつぶしの色・点群のぼかしの強さを変える UI と、前の形のプロジェクトを開いたときの知らせを受け持つ。core の側(スキーマ・読み替え・書き出し)は §2.6・§4.12〜§4.19・§5.8〜§5.10。判定は DOM を持たない純関数に置き、vitest で試す(§1.5 の規則)。

```
packages/app/src/renderer/
  edit/blur-settings.ts          純関数: 入力の文字列 → 強さ(度・cm)の確定値か拒否、書き出し設定への書き込み、見本の表、押せるかの判定
  app/pano-blur-settings.ts      PanoBlurSettings(道具の行の方式・強さ・色)
  app/color-swatch-picker.ts     ColorSwatchPicker(色を選ぶ枠。データセットの色と塗りつぶしの色で共有)
```

変えるファイル:

| ファイル | 変えること |
|---|---|
| core `mask/settings.ts` | 既定値に `fillColor`・`strengthCm`、強さ(cm)の範囲の定数、`fillColor` を 8 ビットの色へ直す関数(`average` なら null を返し、`#rrggbb`(16 進 6 桁)以外の書き方なら `RangeError` を投げる)。幾何の入口(§1.9)から出す |
| `app/edit-toolbar.ts` | パノラマ表示で「ぼかしのプレビュー」の右に `PanoBlurSettings` を置く |
| `app/mask-attributes.ts` | 点群への処理を 4 つにし、右に強さ(cm)か色の見本を出す(§4.42) |
| `app/export-dialog.ts`・`edit/export-form.ts` | 点群の色の選択をやめ、塗りつぶしの色と点群のぼかしの強さを足す(§4.42) |
| `app/dataset-color-picker.ts`(§1.14 で足す) | `ColorSwatchPicker` に見本の表を渡す薄い包みにする(§4.41) |
| `reader/project-ops.ts`・`shared/protocol.ts` | `ProjectState` の `opened` に読み替えの結果を足す(§5.37) |
| `services/project-store.service.ts`・`services/bundle-session.service.ts` | 読み替えの知らせを状態の欄の警告へ出す(§5.37) |
| `edit/mask-list.ts`・`app/mask-list-panel.ts` | 一覧の行に、効く範囲の全文のツールチップを出す(§4.42) |
| `i18n/ja.json` | `edit`(道具の行の設定)・`maskList`(点群への処理の 4 つ)・`maskAttr`・`export`(塗りつぶしの色・点群のぼかしの強さ・段階名「色の集計」)・`appWarning`(読み替えの知らせ) |

- `mask-list.ts` の「処理」の表記は点群への処理の値で辞書を引くので、辞書の `maskList` の項を 4 つにすれば表記は揃う。
- この機能は `renderer/view/` に触れない。プレビューの作り直しは、値が変わったときに今も呼ばれる `PreviewService.refresh` に任せる(§5.24)。

### 2.19. 書き出し設定の書き込み

正は `ProjectStore.value` の `export` で、道具の行・属性の欄・書き出しのダイアログの 3 か所が同じ値を読む。状態を別に持たないので、どこで変えてもほかの 2 か所の表示は signals で揃う。

| 書き手 | 書く時 | 書く項目 |
|---|---|---|
| 道具の行(`PanoBlurSettings`) | 確定した時点(§4.41) | `export.panorama` の `method`・`strengthDeg`・`fillColor` |
| 属性の欄(`MaskAttributes`) | 確定した時点 | `export.pointCloud.strengthCm`、`export.panorama.fillColor` |
| 書き出しのダイアログ | 「書き出す」を押した時点(§5.25) | 上の 4 つ。開いている間はダイアログの中の値だけを変える |

- どれも `ProjectStore.setValue` を直に呼び、`EditHistory` を通さない(取り消しの対象にしない。機能設計 §2.24)。未保存の印は保存した時点の文字列との比較(§4.22)なので、書き戻した文字列が保存した時点と同じになったときだけ下りる。
- 書き込みは `blur-settings.ts` の関数 1 つに寄せ、規則をそこだけが守る。
  - 項目ごとに、解決した値(`resolveExportSettings`)が変わるときだけ書く。既定値と同じ値を新しく書いて印を立てないため。ほかの項目と知らない項目は同じ参照のまま渡し、キーの順を保つ(無かった項目は末尾に足す)。
  - 「既定に戻す」は `fillColor` を消す(省いた状態。塗るのは既定の灰色)。消して `export.panorama` が空になったら枠ごと消す。`init` とアプリは空の枠を書かないので、色を選んでから既定に戻すと保存した時点の文字列に戻り、印が下りる。
  - 方式・強さは消さずに値で書くので、省いていた項目を一度書いた後に元の値へ戻しても、項目が明示して残り印は下りない。印が元の値で下りるのは、`fillColor` を「既定に戻す」で消して元と同じ中身になったときだけ。
  - 方式を変えたとき、強さが前の方式の既定値のままなら新しい方式の既定値に替える(`export-form.ts` の `switchMethod` と同じ規則を共有する)。`fill` へ変えても `strengthDeg` は消さない(戻したときに前の強さを使うため)。
  - 色は小文字の `#rrggbb` か `average` で書く。
- 書き出し中(`EditStore.readOnly`)は 3 か所とも押せない。書き出しは保存したプロジェクトで行うので、書き出し中の変更は出力に効かないため。

### 4.41. 道具の行の設定(PanoBlurSettings)と色を選ぶ枠(ColorSwatchPicker)

`PanoBlurSettings` は `EditToolbar` の子で、パノラマ表示のときだけ置く。プレビューの ON / OFF によらず出す。

- 方式: 3 つのボタンの切り替え。選んでいる 1 つを `aria-pressed` と強調色で示す。押した時点で確定する。
- 強さ(`gaussian`・`mosaic`): スライダー(`input type=range`、0.1〜5.0・0.1 刻み)と数値の入力。スライダーは `input` の事象で数値の表示だけを追い、`change`(離した時点)で確定する。数値の入力は Enter と `blur` で確定し、`blur-settings.ts` が 0.1 に丸めて範囲を見る。範囲の外・数でない値は書かずに表示を今の値へ戻す。
- 色(`fill`): 強さの代わりに 16 px 四方の見本と値の文字(`#rrggbb` か辞書の「平均色」)を出し、押すと `ColorSwatchPicker` を開く。
- 幅が足りないとき: `PanoBlurSettings` は親のビューの要素の幅を `ResizeObserver` で見て、しきい値(道具の行が 1 行に収まる幅。実物で決める定数)を下回ればスライダーを隠す。CSS のコンテナクエリにしないのは、ビューの要素にコンテナの指定を足すと `renderer/view` の配置に触れるため。
- 試験の口: 方式 `blur-method-<gaussian|mosaic|fill>`、スライダー `blur-strength-range`、数値 `blur-strength-input`、色の見本 `blur-fill-color` の `data-testid`。

`ColorSwatchPicker` は §4.37 の `DatasetColorPicker` の中身(位置の決め方・見本の 2 行 × 5 列・今の色の印・「その他の色…」・「既定に戻す」・Esc と枠の外の押下で閉じる)を、見本の表と書き込み先を入力で受ける部品に一般化したもの。`DatasetColorPicker` はデータセットの色の見本の表を渡す包みになる。

- 塗りつぶしの色の見本の表(機能設計 §2.21.1 の 10 色)は `blur-settings.ts` に置く。`average` の見本は斜線の模様に「平均」の文字を重ねて描き、「その他の色…」の `input type=color` の初期値には `#808080` を渡す(`average` は色の値を持たないため)。
- 開く向き: 見本の上に開く(道具の行はビューの下端にあるため)。上に収まらないときは下に開く。データセットの色の枠は今までどおり下に開く(向きは入力で受ける)。
- 同時に開くのは画面に 1 つ。道具の行・属性の欄・ダイアログのどれから開いても同じ部品で、選んだ値は開いた側が書き込む(ダイアログはダイアログの中の値へ)。
- 試験の口: 枠 `fill-color-picker`、見本 `fill-color-swatch-<0〜9>`、「その他の色…」`fill-color-other`、「既定に戻す」`fill-color-reset`。データセットの色の口は §4.37 のまま。

### 4.42. 属性の欄と書き出しのダイアログ

属性の欄(`MaskAttributes`):

- 点群への処理は切り取り / ぼかす / モザイク / べた塗り の選択で、変えると `EditStore.setAttrs` で履歴に入る(今のまま)。
- ぼかす・モザイクのときは右に点群のぼかしの強さ(cm の数値の入力。Enter と `blur` で確定。1〜30 の整数でなければ書かずに戻す)、べた塗りのときは右に色の見本を出す。どちらも書き出し設定なので、書き込みは §2.19 の規則で履歴に入れない。ツールチップで、プロジェクトで 1 つの設定でありほかのボリュームとパノラマの塗りつぶしにも効く旨を出す。
- 一覧(`MaskListPanel`)の行のツールチップは、点群とパノラマへの処理を「点群: 〜」「パノラマ: 〜」の 2 行で全文出す。文言は `mask-list.ts` の純関数が `MaskListItem` の `tooltip` に作り、部品は行の `title` に当てるだけにする(表記の略し方と全文を同じ所で決めるため)。
- 試験の口: `attr-cloud-strength`・`attr-fill-color`。点群への処理の選択は今の `attr-point-cloud` のまま。

書き出しのダイアログ(`ExportDialog`・`export-form.ts`):

- フォームは方式・強さ(度)・塗りつぶしの色(省いた状態を区別して持つ)・点群のぼかしの強さの 4 つ。初期値はプロジェクトの値(省いた項目は既定値)。
- 塗りつぶしの色は、方式が塗りつぶしでなく、べた塗りのボリュームも無いときは押せない。点群のぼかしの強さは、ぼかす・モザイクのボリュームが無いときは押せない。押せない項目もフォームの値は保ち、書き込みでは §2.19 の規則で変わらなければ書かない。
- 「設定を変えたか」(ボタンの文言)は 4 つの解決した値で比べる。
- 試験の口: 色の見本 `export-fill-color`、点群の強さ `export-cloud-strength`。点群の色の選択 `export-color` は無くなる。

### 5.37. 前の形のプロジェクトを開く

1. 読み取りプロセスの `projectProbe`・`projectOpen` が `MaskProject.load` で読む。読み替え(§2.6)は core の中で済み、`ProjectState` の `opened` は読み替えた後の値と、読み替えの結果(読み替えたボリュームの数とパノラマの塗りつぶしの色が変わったか。無ければ null)を持つ。
2. `ProjectStore` は読み替えた後の値を開いた時点の中身にする。保存した時点の文字列もこの値から作るので、未保存の印は立たない(機能設計 §3.8.1)。
3. 読み替えの結果があれば、状態の欄の警告にアプリの警告 `PROJECT_MIGRATED`(パノラマの塗りつぶしの色が変わったときは `PROJECT_MIGRATED_PANO_FILL`。`volumes` を差し込む)を足す。文言は辞書の `appWarning` に置き、「保存すると新しい形で書きます」を含める。core の警告(`PROJECT_LEGACY_MIGRATED`)と別のコードにするのは、CLI の文言に保存の案内を入れないためと、`ErrorMessageService` が名前空間をコードで引き分けるため。
4. 開いたのが bundle を開いた直後(`BundleSession` の確認)でも、ファイルダイアログで開いた(`ProjectStore.openFromDialog`)のでも同じ警告を出す。別のプロジェクトを開いたとき・新規作成のときは、前のプロジェクトの読み替えの警告を外す(古い知らせを残さないため)。
5. 保存すると今の形で書く(`fromValue` は今の形をそのまま受ける)。保存しないまま書き出しても、CLI が同じ読み替えで読むので結果は同じになる。
