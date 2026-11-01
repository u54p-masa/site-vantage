<!-- detailed-design.md の分割パーツ(点群の点の色の選び方。1. ファイル構成 1.20. / 4. プログラム 4.48. / 5. 処理フロー 5.41.)。目次: ../detailed-design.md -->

### 1.20. 点の色の選び方で変えるファイル

機能設計 §2.10(点の色の選び方と右下の欄)・§2.11.1(当てるもの)の、点群の点を「カラー」と「データセットの色」で描き分けることを受け持つ。色の換算と選択肢は DOM・WebGL を持たない形に置き、vitest で試す(§1.5 の規則)。足すファイルは無い。

| ファイル | 変えること |
|---|---|
| `services/cloud-settings.service.ts` | 選択肢 `POINT_COLOR_MODES`・既定 `POINT_COLOR_MODE_DEFAULT`、signal `colorMode` と操作 `setColorMode` を足す(§4.48) |
| `view/cloud-material.ts` | 共有の uniform `uColorMode`、材質ごとの uniform `uDatasetColor`、強調の印の属性 `aHighlight`、純関数 `datasetColorRgb` と `setMaterialDatasetColor` を足し、頂点のシェーダで色を選ぶ(§4.48) |
| `view/cloud-view.ts` | `setColorMode`・`setDatasetColors` を足し、ノードの材質を作るときにデータセットの色を当てる。強調で `aHighlight` を書く(§4.48) |
| `view/view-controller.ts` | 要約の始まりと `refreshStyle` で色の表を、`refreshCloudColor` と点群表示へ入るときに選び方を `CloudView` へ渡す(§5.41) |
| `app/viewport.ts` | 右下の点群の欄に点の色の選び口を置き、選び方の変化で `refreshCloudColor` を呼ぶ(§5.41) |
| `i18n/ja.json` | `cloud.color`(選び口の題)・`cloud.colorRgb`(カラー)・`cloud.colorDataset`(データセットの色) |

- `DatasetStyleService`・`dataset-style.ts`・`MarkerLayer`・`LodSelector`・`NodeCache` は変えない。色の表は §4.36 の `colors` をそのまま読む。

### 4.48. 点の色の選び方(CloudSettings・cloud-material.ts・CloudView)

`CloudSettings`(§4.22 の設定に足す):

- 選択肢 `POINT_COLOR_MODES` は `rgb`(カラー)・`dataset`(データセットの色)の 2 つ、既定 `POINT_COLOR_MODE_DEFAULT` は `rgb`。
- `colorMode`(signal)を持ち、`setColorMode(mode)` は選択肢にある値だけを受け、ほかは無視して今の値を保つ(`setSizeMode` と同じ形)。
- 点の大きさの別の既定 `POINT_SIZE_MODE_DEFAULT` はアダプティブ(機能設計 §2.10。固定の px の既定 2 px は固定へ替えたときの値)。
- 点の大きさと同じく保存せず(点群の品質 §4.63 も同じ)、起動ごとに既定へ戻す。bundle を開き直しても保つ。`ProjectStore`・`EditHistory`・書き出しに渡さない。

材質(`cloud-material.ts`):

- 共有の uniform に `uColorMode`(int。`CLOUD_COLOR_MODE` の表で `rgb` → 0、`dataset` → 1)を足す。既定は 0。§4.23 の共有の値と同じく 1 つの `{ value }` を全材質に同じ参照で入れる。
- 材質ごとの uniform に `uDatasetColor`(three の `Color`。各成分 0〜1)を足す。`createCloudMaterial(shared, spacing, datasetColor)` は第 3 引数の色の成分で作り、`setMaterialDatasetColor(material, rgb)` は成分だけを書き換える(材質は作り直さない)。
- 色の換算は純関数 `datasetColorRgb('#rrggbb')`: 各 2 桁を 255 で割った `[r, g, b]`。three の `Color.set` を通さず成分を直に入れる(three の色の管理が有効なテストの環境でも、切っているアプリと同じ値にするため。§4.23 の「色」)。
- 強調の印の属性 `aHighlight`(1 点 1 成分。1 が強調の点)を頂点のシェーダで受ける。属性の無いノードは 0 として読ませるため、材質の `defaultAttributeValues` に `aHighlight: [0]` を足す(three は属性の無いときにこの値を `vertexAttrib1fv` で入れる)。
- 頂点のシェーダは `vColor` を「`uColorMode == 1` かつ `aHighlight < 0.5` かつ `aPreview < 0.5` なら `uDatasetColor`、そうでなければ頂点の色」で選ぶ(`aPreview` は点群のプレビューの印。§4.53)。陰影は付けない(単色)。切り取りの外へ置く点は今までどおり黒にする。
- 色を uniform で選ぶのは、点の色の配列を作り直さず、ノードを読み直さないため。シェーダの文字列は 1 つのままなので three のプログラムも 1 つのまま。
- 強調の点は、どちらの選び方でも強調色(機能設計 §2.19)で描く。強調は点の色の配列を差し替える形(§4.23)なので、データセットの色で描くときに配列の色だけを見ると強調が消える。印を別の属性で持つのはそのため。

`CloudView`:

- `setColorMode(mode)`: 共有の `uColorMode` を書き換えるだけ。選び直さず、材質も作り直さない。
- `setDatasetColors(colors)`: 色の表(データセットの位置 → `#rrggbb`。§4.36 の `colors`)を写して持つ。読み込み済みのノードのうち、そのデータセットの色(`colorOfDataset`。表に無い位置は既定の色)が前に当てた色と違うものだけ、材質の `uDatasetColor` を `setMaterialDatasetColor` で書き換える。選び直さず、読み込み・GPU へ載せる列・材質・geometry は変えない。
- ノードを読み込んで Points を作るとき(`#pump`)は、そのときの表のデータセットの色で材質を作る。
- `reset`(要約が替わる)は色の表も空にする(位置ごとの色は bundle で変わるため)。
- `highlight`: 強調の結果を当てるとき、点の色の配列の差し替えと一緒に、強調の点を 1・ほかを 0 にした `aHighlight` を geometry に足す。元の色へ戻すときは `aHighlight` を外す。

### 5.41. 点の色の流れ

1. 選び口を替えた: `CloudSettings.setColorMode` が `colorMode` を替え、`Viewport` の effect が `ViewController.refreshCloudColor` を呼ぶ。`CloudView.setColorMode` で共有の uniform を書き換えて描き直しを求める。選び直さない。
2. 一覧で色を替えた: `DatasetStyleService.colors` が替わり、`Viewport` の effect(色と「#」。§5.33)が `ViewController.refreshStyle` を呼ぶ。マーカーと番号に加えて `CloudView.setDatasetColors` で、色の替わったデータセットの材質だけを書き換えて描き直しを求める。
3. bundle が開けた・開き直した: `ViewController.setSummary` は `CloudView.setSummary` の直後に `setDatasetColors(colors())` を呼ぶ(effect の順に依らずに新しい要約の色から始める)。選び方は `CloudSettings` が保つ。
4. 点群表示へ入った: 点の大きさと同じく `CloudView.setColorMode(colorMode())` を当て直す。
5. 右下の欄: `Viewport` は点群表示のとき、表示点数の次に「点の色」の選び口(`data-testid` の `cloud-color-mode`。選択肢の表示は `cloud.colorRgb`・`cloud.colorDataset`)を置き、その後に点の大きさ・上限を並べる。
6. 変えないもの: パノラマ表示・マーカー・番号・2D 地図・一覧は `colorMode` を読まない。プロジェクトファイル・未保存の印・取り消し・書き出しに関わらない。
