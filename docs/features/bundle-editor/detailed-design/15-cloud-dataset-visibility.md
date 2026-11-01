<!-- detailed-design.md の分割パーツ(データセットごとの点群の表示。1. ファイル構成 1.18. / 4. プログラム 4.44.〜4.45. / 5. 処理フロー 5.39.)。目次: ../detailed-design.md -->

### 1.18. データセットごとの点群の表示で変えるファイル

機能設計 §2.11.3(データセットごとに点群を出す・消す)を受け持つ。出す / 消すの判定は DOM・WebGL を持たない純関数に置き、vitest で試す(§1.5 の規則)。足すファイルは無い。

| ファイル | 変えること |
|---|---|
| `services/dataset-style.ts` | 純関数 `toggledClouds`(目を押した後の消している集合)と `allCloudsHidden`(点群を持つデータセットがすべて消えているか)を足す(§4.44) |
| `services/dataset-style.service.ts` | 要約ごとの状態に消しているデータセットの集合を足し、signals `hiddenClouds`・`cloudsAllHidden` と操作 `toggleCloud` を足す(§4.44) |
| `app/dataset-list.ts` | 上の枠の行の色の見本の左に目のボタンを置き、消しているデータセットの名前を薄くする(§4.45) |
| `view/cloud-view.ts` | `setHidden` を足し、選び直し・データセットの重み・描ける印・床の点の候補・点の強調・点数から消したデータセットを外す(§4.45) |
| `view/view-controller.ts` | `ViewDeps.style` に `hiddenClouds` を足し、要約の始まりと `refreshCloudVisibility` で `CloudView.setHidden` を呼ぶ(§5.39) |
| `app/viewport.ts` | 消している集合の変化で `refreshCloudVisibility` を呼び、すべて消したときのビューの文言を出す(§5.39) |
| `i18n/ja.json` | `list.cloudTitle`(目のボタンの title と aria-label)と `cloud.noVisibleDataset`(ビューの文言) |

- `LodSelector`・`NodeCache`・`app/status-panel.ts` は変えない。LodSelector は渡された木だけを選ぶので、木を渡さないことで対象から外す。状態の欄とビューの右下の表示点数は `CloudSettings.drawn` を読み、`CloudView` がそこへ出す点数が出しているデータセットの分だけになる(§4.45)。

### 4.44. 出す / 消すの状態(dataset-style.ts・DatasetStyleService)

純関数(`dataset-style.ts`):

- `toggledClouds(hidden, position, solo, positions)`: 目を押した後の消している集合を新しい集合で返す。`solo`(Alt を押していた)なら `positions`(要約のデータセットの位置)から `position` を除いた集合。そうでなければ `hidden` の `position` を入れ替えた集合。すべて消えている状態で押したときは、入れ替えでそのデータセットだけが出る形になる(機能設計 §2.11.3)。
- `allCloudsHidden(datasets, hidden)`: 点群を持つ(`points` が null でない)データセットが 1 つ以上あり、そのすべてが `hidden` にあれば真。点群を持たないデータセットは数えない(出していても描くものが無いため)。

`DatasetStyleService`(§4.36 の状態に足す):

- 持つもの: 消しているデータセットの位置の集合 `hiddenClouds`(signal)と、`allCloudsHidden` の結果 `cloudsAllHidden`(computed)。一覧・ビューはこれだけを読む。
- 状態は §4.36 と同じく要約ごとに持ち(`linkedSignal` の初期の値を空の集合にする)、別の bundle や同じ bundle を開き直すとすべて出すへ戻る。表示の切り替えでは要約が替わらないので保つ。
- 操作 `setAllClouds(shown)`: 要約が無いときは何もしない。そうでなければ消している集合を空(`shown` が真)か全データセットの位置(偽)へ差し替える。`DatasetList.toggleAllClouds` は `anyCloudHidden`(集合が空でない)を `shown` に渡す。
- 操作 `toggleCloud(position, solo)`: 要約が無い・位置が要約に無いときは何もしない。そうでなければ `toggledClouds` の結果へ差し替える。
- 消している集合は `localStorage`・`ProjectStore`・`EditHistory`・書き出しに渡さない。未保存の印・取り消し・書き出しの結果に関わらないのは、この経路が無いことで保つ(§4.36 の色と「#」と同じ)。

### 4.45. 目のボタンと点群の外し方(DatasetList・CloudView)

目のボタン(`DatasetList`):

- 上の枠の行の並びは、データセットを選ぶボタン → 目 → 色の見本 → 「#」(§4.46)。目の押下は選ぶデータセットを変えない。押したときの `MouseEvent.altKey` を `solo` として `toggleCloud(position, altKey)` を呼ぶ。
- 印は 14 px の SVG(`currentColor` で塗る目の形)。消しているときは目に斜線を引いた印にし、名前(`.name`)に `.cloud-off` を当てて薄くする(不透明度 0.45。行全体の `.dim` とは別に当て、目と色の見本・「#」は薄くしない)。
- `title`・`aria-label` は `list.cloudTitle`、`aria-pressed` は出しているとき `true`・消しているとき `false`。試験の口は `data-testid` の `dataset-cloud-<位置>`。

点群の外し方(`CloudView`):

- `setHidden(hidden)`: 消している集合を写して持つ。データセットの `Group` の `visible` を集合に合わせ、消したデータセットのノードの `visible` を偽にし、そのデータセットの読み込みを取り消す。データセットの重みを次の選び直しで求め直させ(`#weightsEye` を null)、点数を出し直す。読み込み済みのノード(`NodeCache` の中身)は捨てない。
- 選び直し(`update`): `LodSelector.select` に渡す木から、失敗したデータセットに加えて消したデータセットを外す。点の上限はそのまま渡すので、出しているデータセットだけで上限まで選ぶ。データセットの重みも出しているデータセットの位置だけで求める(和で割るので、消したデータセットに重みを回さない)。
- 選ばれないので、消したデータセットのノードは `visible` が偽のまま、`NodeCache.touch` で時刻が進まない。上限の 2 倍を超えたら §5.14 の LRU の順で、ほかの選ばれていないノードと同じく古いものから捨てる。捨てられずに残ったノードは、出し直した最初の選び直しで選ばれた時点で(描ける印が付いていれば)すぐ描く。
- 読み込み(`#pump`): 消したデータセットのノードは頼まない。消す前の選び直しで選んだノードが次の選び直しまで選択に残り、取り消した読み込みの後始末(`finally` から呼ぶ `#pump`)がそれを頼み直すのを防ぐ。
- 描ける印(`flushUploads`): 消したデータセットのノードには、描ける印を付けても `visible` を真にしない(消す前に届いて載せる列に待っていた場合)。
- 床の点の候補(`pickNodes`)と点の強調(`highlight`): 消したデータセットのノードを、`visible` に加えて集合でも外す。床の点(§4.27)・点群のダブルクリックの移動(§4.35)・置くときの床の高さはどれも `pickNodes` から取るので、ここで外せば見えていない点を拾わない。強調は消したデータセットのノードを元の色へ戻し、出し直して点数が変わったときに Viewport の effect が強調を求め直す。
- 点数(`stats`): `visible` のノードの点を数えるので、出しているデータセットの分だけになる。`setHidden` の時点で出し直すので、状態の欄(§2.14)は選び直しを待たずに減る。

### 5.39. 出す / 消すの流れ

1. 目を押した: `DatasetStyleService.toggleCloud` が集合を差し替える。一覧の印と名前の薄さは signals で替わる。
2. `Viewport` の effect が `hiddenClouds` の変化で `ViewController.refreshCloudVisibility` を呼ぶ。`CloudView.setHidden` で消したデータセットを隠し、点群表示の間はすぐ選び直して(`#onCloudCameraMoved(true)`)描き直しを求める。パノラマ表示の間は隠すだけで、点群表示へ入ったときの選び直しで外れる。
3. bundle が開けた・開き直した: 要約が替わり、`hiddenClouds` は空の集合になる。`ViewController.setSummary` は `CloudView.setSummary` の直後に `setHidden(hiddenClouds())` を呼ぶ(要約の effect と集合の effect の順に依らずに空から始める)。
4. ビューの文言: `Viewport.message` は、点群表示で作業領域の知らせが無く、`cloudsAllHidden` が真のとき `cloud.noVisibleDataset` を出す(作業領域を作れない知らせを先に出す)。
5. 変えないもの: マーカー・番号・2D 地図・一覧のパノラマ・パノラマ表示は `hiddenClouds` を読まない。書き出しは要約と `ProjectStore` から作るので、出す / 消すに関わらず全部のデータセットを処理する。
