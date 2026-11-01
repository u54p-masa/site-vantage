<!-- detailed-design.md の分割パーツ(点群の品質。1. ファイル構成 1.25. / 2. データ 2.24. / 4. プログラム 4.63. / 5. 処理フロー 5.47.)。04-05-app.md が上限に近いため分けた。目次: ../detailed-design.md -->

### 1.25. 点群の品質で変えるファイル

機能設計 §2.10.10・§4.11 を受け持つ。設計の芯は「値の持ち主は `CloudSettings` だけで、`ViewController` が値を `CloudView` とカメラへ配る」こと。LOD の規則そのものは §5.14。

| 層 | ファイル | 役割 |
|---|---|---|
| renderer | `services/cloud-settings.service.ts` | preset の表・値の範囲・丸め・preset の状態(§2.24・§4.63) |
| renderer | `view/lod-selector.ts` | `LodLimits`(`maxDepth`・`minNodePixels`)・打ち切りの順・`datasetWeights` の半径 |
| renderer | `view/cloud-view.ts` | `setQuality` で受けた値を `select` と `datasetWeights` へ渡す |
| renderer | `view/view-controller.ts`・`view/constants.ts` | `refreshCloudSettings` で値を配り、透視カメラの `far` を書く |
| renderer | `view/marker-layer.ts` | `pick` が遠平面の外の地点を返さず、オルソではカメラの後ろの描かれた地点にも当たる |
| renderer | `app/viewport.ts`・`app/strength-input.ts`・`i18n/ja.json` | preset の選び口と調整の欄 |

### 2.24. 点群の品質の値

`CloudSettings` の値(レンダラの状態。`ProjectStore`・`EditHistory`・書き出しに渡さず、起動ごとに既定へ戻す。bundle を開き直しても保つ):

| signal | 既定 | 書く口 |
|---|---|---|
| `qualityPreset` | `balanced` | `setPreset` と各値の口(値が変わると `custom`) |
| `range`(m) | 150 | `setRange`・`setPreset` |
| `maxDepth` | 8 | `setMaxDepth`・`setPreset` |
| `minNodePixels`(px) | 50 | `setMinNodePixels` だけ(preset では変わらない) |
| `budget` | 8,000,000 | `setBudget`・`setPreset`・`lowerForGpu` |

- `CLOUD_QUALITY_PRESETS` の値の正は機能設計 §2.10.10 の表。`custom` は表に無く、`setPreset('custom')` は無視する。
- 不変条件: `qualityPreset` が `custom` でなければ、`range`・`maxDepth`・`budget` はその preset の値と一致する。`minNodePixels` はこの条件に入らない。
- preset を値の一致から求めず状態で持つのは、最小ノードサイズの変更も「カスタム」にし(preset の値に無い)、値を元へ戻しても「カスタム」のままにするため。

### 4.63. CloudSettings の品質の口と LodSelector の引数

`CloudSettings`(§4.22・§4.48 の設定に足す):

- 値の範囲は `CLOUD_RANGE`・`CLOUD_DEPTH`・`CLOUD_MIN_NODE_PIXELS`(`{ min, max, step }`)。機能設計 §2.10.10 の表のとおり。
- `normalizeQualityValue(value, range)`: 数でなければ null、範囲の外は端へ、刻みに合わなければ近い刻みへ丸める。`setRange`・`setMaxDepth`・`setMinNodePixels` はこれを通し、null は無視する。
- `parseQualityValue(text, range)`: `be-strength-input` の `parse` に渡す口。前後の空白を除いて空か数でなければ null(表示を今の値へ戻す。`Number('')` の 0 を受けないため)、ほかは丸めた値。
- 値の口は、丸めた値が今と同じなら何も書かない(スライダーと数値の入力は同じ値でも確定を渡すので、blur だけで「カスタム」にしないため)。
- `setBudget` は選び口に無い値を無視する。今と別の値なら `qualityPreset` を `custom` にする。`gpuLowered` はどちらでも null に戻す。
- `setPreset(id)` は `range`・`maxDepth`・`budget`・`qualityPreset` を書き、`gpuLowered` を null に戻す。
- `lowerForGpu` は下げたときだけ `qualityPreset` を `custom` にする(下げられなければ何も変えない)。

`LodSelector.select` の第 6 引数 `limits: LodLimits`(`{ maxDepth, minNodePixels }`。省略時は既定の値):

- 段はノード名の長さ − 1(`r` が 0。子の番号は 1 文字)。
- `minNodePixels` が 0 なら `pixels >= 0` がいつも真になり、実ノードの子はすべて候補に入る。

`CloudView`:

- `setQuality({ range, maxDepth, minNodePixels })`: 値を控え、範囲が変わったら重みを次の選び直しで求め直す(`#weightsEye` を null に)。ここでは選び直さない(`setBudget` と同じ)。
- `update` は `maxDepth`・`minNodePixels` を `select` へ、`range` を `datasetWeights` の半径へ渡す。

`ViewController`:

- `refreshCloudSettings` は `setBudget`・`setQuality` を呼び、点群表示の間だけ透視カメラの `far` を `min(範囲, CLOUD_FAR_MAX_M)` に書いて `updateProjectionMatrix` を呼び、選び直す。パノラマ表示の間は `far` に触らない。
- 点群表示に入るときも同じ値を書く(`near` は `CLOUD_NEAR`)。パノラマ表示の `far` は `#applyCamera` が `PANO_NEAR_FAR` へ戻す。パノラマ表示へ入る流れは必ず `#enter` から `#applyCamera` を通る。
- オルソのカメラ(`ViewCameras.ortho`)の `far` には書かない。`far` を毎フレーム書き直さないのは、書き換える経路が上の 2 か所だけで、`writeCloudCamera`(`cloud-navigator.ts`)の `updateProjectionMatrix` が値を保つため。

`Viewport`:

- `be-strength-input` を範囲(`cloud-quality-range`)・詳細度(`cloud-quality-depth`)・最小ノードサイズ(`cloud-quality-min-node`)に使い、`parse` に `parseQualityValue` を渡す。確定は `settings` の値の口へ渡すだけで、履歴に積まない。
- `settings.range`・`maxDepth`・`minNodePixels` を `budget` と同じ effect で見て `refreshCloudSettings` を呼ぶ。
- 調整の欄の開閉は `Viewport` の signal で持つ(保存しない)。
- preset の選び口の「カスタム」は `disabled` の選択肢で、`custom` のときだけ出す。

`MarkerLayer.pick`:

- `Raycaster` は遠平面を見ないので、当たった点を `Vector3.project` で画面の奥行きへ移し、1 を超える当たりを捨てる。描かれていない地点を押して飛ばないようにするため。オルソの当たりは遠平面の内側なので変わらない。
- オルソは `Raycaster.setFromCamera` の起点がカメラの面にあるので、起点を視線に沿って近い面まで戻してから当たりを取る。オルソはカメラの後ろの点も描く(§2.16 の近い面・遠い面)ため、起点をカメラの面のままにすると、カメラより手前にある描かれた地点に当たらず、重なると奥の地点を返す。透視はカメラの後ろを描かないので起点を動かさない。
- パノラマの番号(`projectLabel`)とハンドル(`ViewController` の `#project`)は奥行きが 1 を超えると null を返すので、手を入れない。

### 5.47. 打ち切りの順と遠平面の流れ

- 取り出したノードの判定の順: 上限 → 段 → 視野 → クロップの箱。上限を先に見るのは IVION 12.1.6 の本体と同じにするため。段を超えたノード・視野の外のノードでも、足すと上限を超えるならそこで選ぶのをやめる。
- 視野はカメラの `projectionMatrix` から作るので、`far` を書いて `updateProjectionMatrix` を呼ぶだけで範囲がノードの選び方にも当たる(距離の判定を別に持たない)。
- 深度の描画先と陰の計算(§4.43)はカメラの `near`・`far` をそのたびに読むので、`far` を変えても手を入れない。
