<!-- detailed-design.md の分割パーツ(垂直のボリューム。1. ファイル構成 1.23. / 2. データ 2.22. / 3. I/F 3.20. / 4. プログラム 4.55.。アプリの 4.56.〜4.59.・5.44.〜5.45. は手順 5 で消した)。目次: ../detailed-design.md -->

### 1.23. 垂直のボリュームで足す・変えるファイル

機能設計 §3.7(向きと面)・§3.10(局所座標と判定)・§3.14(レポートの向き)を受け持つ。設計の芯は「どの向きのボリュームも局所座標 (u, v, w) の柱として持ち、サイト座標との行き来は 1 か所の純関数で行う」ことで、水平は恒等の写像(写像を持たない)にする。これにより、判定・置く・直すの式は水平のものをそのまま使い、垂直で変わるのは「どこで局所座標へ直すか」と「どの面の上で動かすか」だけになる。

ボリュームごとの処理の設定(詳細設計 18 番のパーツ)と点群の処理のプレビュー(19 番)の後に実装する前提で書く。プロジェクトの形は、ボリュームに `orientation`・`plane` を持つ。

| パッケージ | ファイル | 変えること |
|---|---|---|
| core | `mask/frame.ts`(新規) | 局所座標の写像 `VolumeFrame` と、`frameOf`・`volumeOrientation`・`toLocal`・`fromLocal`・`dirToLocal`・`volumeCorners`(§4.55) |
| core | `project/schema.ts` | 型 `VolumeOrientation`・`VolumePlane` と `Volume` の `orientation?`・`plane?`、zod の形と検査(§2.22) |
| core | `project/migrate.ts` | 版 1 の読み替えで各ボリュームに `orientation: 'horizontal'` を書く(§2.22) |
| core | `mask/types.ts` | `Prism` に `frame?`・`bounds?`、`PlannedVolume` に `orientation?`(`normalizeVolume` はいつも入れる。手で組む柱は省けて水平とみなす)、`ReportVolume` に `orientation`(§4.55・§3.20) |
| core | `mask/geometry.ts` | `pointInPrism`・`rayEntry` が柱の `frame` で点・視線を局所座標へ直してから今の式で判定する(§4.55) |
| core | `mask/normalize.ts` | `normalizeVolume` が局所座標の多角形・`bounds`・サイト座標の `box`・`sphere`・`frame` を作る(§4.55) |
| core | `mask/report.ts` | `volumes[]` に `orientation` を載せる(§3.20) |
| core | `geometry.ts` | 幾何の入口に `mask/frame.ts` の値を足す(§3.20) |
| cli | `commands/export.ts`・`i18n/ja.json` | ボリュームの表に「向き」の列(§3.20) |

パノラマ表示・正距円筒の表示の投影の重ね表示、数え上げ、ぼかしのプレビュー、点群のプレビュー、点の強調、書き出しは、core の判定(§4.55)を通るので変えるファイルは無い。

### 2.22. ボリュームの向きと面

- 項目: `orientation`(`'horizontal' | 'vertical'`、省けば水平)と `plane`(`origin`: サイト座標の [x, y]、`headingDeg`: 局所座標の u 軸の、サイトの X 軸から反時計回りの角度)。`Volume` の型ではどちらも省ける項目にする(向きを省いたファイルを型のまま扱うため)。
- 形と高さの意味: 水平は今までどおりサイト座標の xy と z。垂直は `shape` が面の上の (u, v)(v はサイト座標の z そのもの)、`zBottom`・`zTop` が面からの距離 w の下端・上端(奥の厚み = −`zBottom`、手前の厚み = `zTop`)。項目の名前は向きで変えない(判定・丸め・下限・履歴・数え上げの鍵を 1 つの形で扱うため。名前と意味がずれるのは属性の欄と札の文言で補う)。
- zod(`volumeSchema`): `orientation` は列挙で省略可、`plane` は `looseObject({ origin: point2, headingDeg: z.number() })` で省略可。`orientation === 'vertical'` で `plane` が無ければ違反(path `plane`、kind `required`。既存の `order`・`duplicate` と同じく refine の `params.kind`)。水平で `plane` があっても受け付けて使わず、書き戻すときはそのまま出す。検査は既定値を入れない(`validateAndMigrate` が返すのは入力の写し)ので、向きを省いたボリュームは省いたまま返り、判定の側(`volumeOrientation`)が水平と読む。
- 版 1 の読み替え: `migrateProject` は各ボリュームに `orientation: 'horizontal'` を書く(あれば値を置き換え、無ければ末尾に足す)。版 1 のファイルに知らない項目として `orientation: 'vertical'` が書かれていても、面の検査を通っていないので垂直として読ませない。`plane` は知らない項目として残す。

### 3.20. I/F に足すもの

- 幾何の入口 `@bundle-editor/core/geometry`: `frameOf`・`volumeOrientation`・`toLocal`・`fromLocal`・`dirToLocal`・`volumeCorners` の値と、型 `VolumeFrame`・`VolumeOrientation`・`VolumePlane`。`mask/frame.ts` は `project/schema.ts` を型だけで読み、入口の不変条件(§1.9。zod などを値で辿らない)を保つ。公開 API(`index.ts`)には足さない。
- レポート(§3.6)の `volumes[]`: `name` の次に `orientation`(`horizontal` / `vertical`。向きを省いたボリュームは `horizontal`)。レポートの形は §3.6。
- CLI の `export` の表(§3.5): 「名前」の次に「向き」の列。辞書は `export.colOrientation`・`export.orientationHorizontal`・`export.orientationVertical`。

### 4.55. 局所座標と柱の判定(core)

- `VolumeFrame`(`mask/frame.ts`): 面の点 `origin` と向きの余弦・正弦 `cos`・`sin` を持つ素のデータ(クラスにしない。点の強調の worker へ構造化複製で渡すため)。水平は写像を持たない(`null`)。
- `frameOf(volume)`: 水平(向きを省いたものを含む)は `null`。垂直は `plane` から作る。`headingDeg` が 90° の倍数のときは余弦・正弦を 0・±1 ちょうどにする(`Math.cos(π/2)` は 0 にならず、サイトの軸に沿った壁で「境界ちょうどは中」が浮動小数の誤差で崩れるため)。垂直で `plane` が無ければ `INTERNAL`(スキーマが通さないので呼び手の誤り。エラーのコードは増やさない)。
- `toLocal`・`fromLocal`・`dirToLocal`: 機能設計 §3.10 の式。`frame` が `null` なら値を写さずに返す。`dirToLocal` は回転だけで、長さを保つ(視線の t の単位が変わらない)。
- `volumeCorners(volume)`: 柱の頂点(多角形の頂点 × 下端・上端)のサイト座標。外接箱・地図・カメラの寄せ方が共有する。自己交差を見ないので、ドラッグの途中の形でも投げない。
- `Prism` の項目: `polygon`・`zBottom`・`zTop` は局所座標、`bounds` は局所座標の外接箱(3 段の判定の 2 段目)、`box`・`sphere` はサイト座標(枝刈り・円錐・ボクセルの格子)、`frame` は写像。`frame`・`bounds` は省ける項目にし、無ければ水平で `bounds` は `box` と同じとみなす。省けるようにしたのは、柱を手で組む既存の試験・合成データと、並行して書き換わる書き出しの側を変えずに済ませるため。`normalizeVolume` はいつも両方を入れる。
- 局所座標へ直す所は `pointInPrism`(点)と `rayEntry`(視線の起点と向き)の 2 つだけにする。呼び手(点群のマスク・平均色の集計・パノラマのマスクとカメラが中か・パノラマのセッション・点群のプレビューの判定・点の強調・ビューのボリュームの当たり)は柱を渡すだけで、向きを知らない。
- 捨てた案: 機能設計 §3.10 の「データセットごとに `site_transform` と局所座標の写像を合成した写像を 1 度だけ作る」は、合成した写像で写すのと、サイト座標へ写してから局所座標へ直すのが同じ結果になる(どちらも回転と平行移動)ので、合成はしない。合成は呼び手ごとにボリュームの数だけ写像を持たせることになり、上の「呼び手は向きを知らない」が崩れる。垂直の点 1 つあたりの差は掛け算 6 回。
- 捨てた案: 垂直の柱をサイト座標の多角形の柱へ変えて判定する。垂直の柱は z 方向の柱でないので、今の 3 段の判定と t_in の式に乗らない。
- 枝刈り(計画の点群のノード・`CloudPreviewJudge.needsCollect`)とボクセルの格子は、サイト座標の `box` を使う(格子は向きによらずサイトに揃える。機能設計 §3.10)。垂直の板は斜めに置くとサイトの外接箱が板より大きく、枝刈りが緩くなるだけで結果は変わらない。
