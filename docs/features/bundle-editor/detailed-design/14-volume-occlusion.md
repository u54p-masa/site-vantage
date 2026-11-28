<!-- detailed-design.md の分割パーツ(点群表示のボリュームの見え方とエッジの強調。1. ファイル構成 1.17. / 4. プログラム 4.43. / 5. 処理フロー 5.38.)。目次: ../detailed-design.md -->

### 1.17. 点群表示のボリュームの見え方で足す・変えるファイル

機能設計 §2.19 の見た目の表(選択中のボリューム・ほかのボリューム)と、その下の「点群の裏に隠れるか」の項、§2.10 のエッジの強調(Eye-Dome Lighting)の項を受け持つ。判定の式は WebGL を持たない純関数に置き、vitest で試す(§1.5 の規則)。シェーダは同じ式を GLSL で書いた原文で、原文の照合で試す。

```
packages/bundle-editor-app/src/renderer/
  view/cloud-depth.ts    純関数(窓の深度 → 奥行き・広げた深度・余裕・裏か・広げる半径、エッジの強調の比べる値・近傍・応答・陰)、判定の GLSL と uniform、フラグメントへの差し込み、写す段の原文(色を写すだけ・陰を掛ける)、CloudDepthPass(描画先と描く順)
```

変えるファイル:

| ファイル | 変えること |
|---|---|
| `edit/edit-look.ts` | ボリュームの見た目の表 `VOLUME_LOOK` と、判定の値 `CLOUD_HIDE` を足す(§4.43) |
| `view/edit-layer.ts` | ボリュームの辺を実線と点線の 2 つの `LineSegments2` に、面を判定つきの `ShaderMaterial` にする。`DepthOverlay` を満たす(§4.43) |
| `view/view-engine.ts` | 透視のシーンを `CloudDepthPass` で描き、`setDepthOverlay` と `setEdl` を足す(§5.38) |
| `view/view-controller.ts` | 編集をつなぐときに透視の `EditLayer` と「点群表示か」の問いを `setDepthOverlay` へ渡し、片付けで外す。`refreshEdl` でエッジの強調の ON / OFF を `ViewEngine.setEdl` へ渡す(§5.38) |
| `services/cloud-settings.service.ts` | エッジの強調の `edl`(signal。既定 `EDL_DEFAULT` = OFF)と `setEdl` を足す(§4.43.1) |
| `app/viewport.ts`・`i18n/ja.json` | 右下の点群の欄の点の色の次に、ON / OFF のチェックボックス(`data-testid="cloud-edl"`、文言 `cloud.edl`)を置き、`edl` の変化で `refreshEdl` を呼ぶ effect を足す |

- `CloudView`(点群の描き方)は変えない。点群の深度は、点群を描いた 1 回の描画の深度バッファから取る(点群を 2 回描かない)。

### 4.43. 点群の裏の判定(cloud-depth.ts・EditLayer)

ボリュームの辺と面が点群の裏かは、画素ごとに次の順で決める。式の正は `cloud-depth.ts` の純関数で、GLSL(`CLOUD_HIDE_GLSL`)は同じ式を写したもの。

1. 点群の深度: §5.38 の描画先の深度テクスチャ(24 ビット、窓の深度 0〜1。点の無い画素は 1)。
2. 広げた深度(`spreadDepth`): 自分の画素を中心に、半径 r の円(dx² + dy² ≤ r²)の中の画素の深度の最小(近いほう)。描画先の外の画素は数えない。r(`spreadRadius`)は `CLOUD_HIDE.spreadPx`(3 px)に画素比を掛けて丸め、`maxSpreadPx`(8)で挟んだ描画先の px。点と点の隙間を近い点の深度で埋め、隙間から裏の辺や面が透けないようにする。
3. 奥行きへ直す(`viewDepth`): パースペクティブは n·f / (f − z(f − n))(ビュー座標の −z)、オルソは n + z(f − n)。n・f は描いたカメラの近い面と遠い面。
4. 比べる(`isBehindCloud`): 広げた深度が 1 以上なら裏でない。そうでなければ、自分の奥行き − 点群の奥行き > 余裕のとき裏とする。余裕(`hideMargin`)は点群の奥行きの絶対値の `marginRel`(1.5%)倍と `marginMinM`(0.02 m)の大きいほう(ちょうどは裏でない)。床や壁の上に置いた辺が自分の面の点で隠れないようにするための余裕で、遠いほど深度の精度が落ちるので相対にし、近くは下限で止める。
5. 深度が無い間(パノラマ表示・正距円筒の表示、`uHideOn` が偽)は、この判定で裏にならない。パノラマ表示は地点の深度で別に決める(§4.72。捨てる行が見る `behindVolume` が振り分ける)。

広げる幅と余裕は `edit-look.ts` の `CLOUD_HIDE` にだけ置き、実物レビューで直す。

`EditLayer` のボリュームの描き方(値は `VOLUME_LOOK`):

| もの | 材質 | 見た目 |
|---|---|---|
| 辺(見える所) | `LineMaterial`(実線)のフラグメントの頭に「裏なら捨てる」を差し込んだもの | 太さは選択中 3 px・ほか 2 px。不透明度は選択中とカーソルを載せたとき 1、ほか 0.7 |
| 辺(裏の所) | `LineMaterial`(点線)のフラグメントの頭に「裏でなければ捨てる」を差し込んだもの | 見える所と同じ色・太さ・不透明度。点線の線 6 px・隙間 4 px |
| 面(選択中だけ) | `ShaderMaterial`(色と不透明度を出し、裏なら捨てる) | 不透明度 0.3、両面 |

- 辺と面の材質は `transparent: true`・`depthTest: false`・`depthWrite: false` にする。隠れるかはハードウェアの深度の比較ではなく判定で決める(§5.38 で層を描く時点の画面の深度バッファには点群の深度が無いため)。
- 判定の uniform(`createCloudHideUniforms`)は層で 1 組を持ち、辺と面の材質の `uniforms` に同じ参照で入れる。`setCloudDepth` は uniform を書くだけで、材質は作り直さない。
- 点線の長さはワールドの単位なので、`setCloudDepth` のたびに、辺の最初の頂点(底面)での画面の 1 px の長さ(`EditSceneState.worldPerPx`)で換算し直す(視点を動かしても px で一定にするため)。1 px の長さが 0 以下なら 1 とみなす。
- 差し込み(`withCloudHide`)は、フラグメントの原文の `void main() {` の前に判定の GLSL を、直後に捨てる行を置く。`void main() {` が 1 つでなければ投げる(three の版を上げて `LineMaterial` の原文が変わったら単体試験で気づくため)。
- 採った作り: `LineMaterial` の `fragmentShader` を構築後に差し替える。`LineMaterial` の頂点のシェーダ(画面の px で太さが一定の四角形と、近い面での切り詰め)と点線の計算をそのまま使え、three はプログラムをシェーダの原文で見分けるので、実線と点線の 2 つの原文が混ざらない。`onBeforeCompile` は同じ材質の型で原文を変えるため `customProgramCacheKey` も合わせて要り、独自の `ShaderMaterial` は太い線の頂点のシェーダを写して持つことになるので採らない。
- 面は三角形に分けた底面・上面と側面で、`LineMaterial` の頂点の工夫が要らないので独自の `ShaderMaterial` にする。

描く順(層の中の `renderOrder`。`ORDER`): ボリュームの面 → 辺の裏の所(点線)→ 辺の見える所(実線)→ 2D マスクの輪郭 → 枠 → 置いている途中の図形・案内の円・ハンドル。置いている途中の図形・ハンドル・案内の円は判定を持たず、これまでどおり隠れずに手前に描く。

#### 4.43.1. エッジの強調(Eye-Dome Lighting)

点群の深度だけで陰を付ける後処理で、Potree 1.8 の EDL の式に合わせる。§5.38 の描画先の深度を使い、色を画面へ写す段で掛ける(点群を 2 回描かない)。式の正は `cloud-depth.ts` の純関数で、写す段の GLSL(`EDL_FRAGMENT_SHADER`)は同じ式を写したもの。

1. 比べる値(`edlDepth`): 窓の深度 z が 1 以上(点の無い画素)なら無し。あれば §4.43 の 3 の `viewDepth` で奥行き d へ直し、パースペクティブは log2(d)、オルソは d ÷ (D × ln 2) とする。D(`edlOrthoRef`)は画面の縦に入る長さ(上下の幅 ÷ zoom)× `orthoDistPerHeight`(縦の画角 75° の透視で同じ縦の長さが入る距離の比 0.6516)。オルソは奥行きが負にもなり(近い面が −10,000 m)log が取れず、透視の距離 D での log2 の差と同じ大きさの差にするため。
2. 近傍(`edlOffsets`): 画素の中心から半径 r の円の上に、角度 0 から 360° ÷ 8 おきに 8 つ。r(`edlRadius`)は `radiusPx`(1.4 px)× 画素比の描画先の px で、丸めない。近傍の画素はずらした位置を切り捨てた画素(GLSL では最近傍で読む)で、r = 1.4 は周りの 8 画素になる。描画先の外は点の無い画素とみなす。
3. 応答(`edlResponse`): 点のある近傍ごとに、自分に点があれば max(0, 自分 − 近傍)(周りより奥にある分)を、自分に点が無ければ `noPoint`(100)を足し、近傍の数(8)で割る。点の無い近傍は足さない。
4. 陰(`edlShade`): shade = exp(−強さ × `scale`(300)× 応答)を色(RGB)に掛ける。不透明度はそのまま。
   - 平らな面と手前側の画素は 1(そのまま)、段差の奥側の画素ほど暗くなる。
   - 点の無い画素は、点のある近傍が 1 つでもあればほぼ 0(黒い縁。輪郭と点の隙間の縁が出る)、無ければ 1(背景のまま)。

値は `cloud-depth.ts` の `CLOUD_EDL`(強さ `strength` 1.0・半径 `radiusPx` 1.4 px・近傍 `neighbours` 8・係数 `scale` 300・点なし `noPoint` 100・`orthoDistPerHeight` 0.6516)の 1 か所に置き、実物レビューで直す。強さと半径は Potree 1.8 の既定、係数・点なしの値・近傍の数は Potree の EDL の式の値。

ON / OFF は `CloudSettings.edl`(signal。既定 `EDL_DEFAULT` = OFF、`setEdl(on)`。保存せず起動ごとに既定へ戻す)が持つ。`ViewController.refreshEdl` は ON なら `CloudView` の根(`root`。シーンの直下の子)を、OFF なら null を `ViewEngine.setEdl` → `CloudDepthPass.setEdl` へ渡す。点の色の選び方・点の大きさには関わらないので、どちらにも重なる。

### 5.38. 点群表示の描き方(CloudDepthPass)

`ViewEngine` の既定の描き方(差し替え口 `setDraw` が null の間)は `CloudDepthPass.render` で、`setDepthOverlay` で受けた層と「点群表示か」の問いで次の 2 通りに分ける。

1. 問いが偽、または層が無い(パノラマ表示。点群表示からのフェードの間を含む): シーンを画面へ 1 回で描く(これまでと同じ)。前の描画で深度を渡していたら、層へ null を渡して描画先を捨てる。
2. 問いが真(点群表示):
   1. 描画先を、描画バッファの大きさ(画面の大きさ × 画素比、`getDrawingBufferSize`)に合わせる。無い・大きさが違うときだけ前を捨てて作り直す。描画先は色(MSAA 4)と深度テクスチャ(`DepthTexture`、24 ビット)を持つ(`createDepthTarget`)。
   2. 層の群を隠し、シーン(背景・点群・マーカー・クロップの箱)を描画先へ描く。点群の深度はこの 1 回の描画の深度で、ほかに深度を書くものは無い(マーカーとクロップの箱は `depthWrite: false`)。
   3. 描画先を外して群の見え方を戻し、描画先の色を全面の四角形で画面へ写す。
   4. 層へ深度(テクスチャ・大きさ・カメラの近い面と遠い面・オルソか・画素比)を渡す(`setCloudDepth`)。
   5. `autoClear` を切って層の群だけを描き、`autoClear` を戻す。
3. 問いが真で、エッジの強調を掛ける点群の根を受けている(`setEdl`)とき: 2 の 2・3 を次に替える。1・4・5 は同じ。
   1. 層の群と、シーンの直下の子のうち点群の根でないもの(マーカー・クロップの箱など)を隠し、点群の根だけ(と背景の色)を描画先へ描く。隠す前に見えていなかった子は隠したまま。
   2. 子の見え方を戻し、全面の四角形の材質を陰を掛ける材質(`EDL_FRAGMENT_SHADER`)にして、描画先の色に §4.43.1 の陰を掛けて画面へ写す。uniform は色と深度のテクスチャ・描画先の大きさ・近傍の半径・強さ・カメラの近い面と遠い面・オルソか・オルソの D。この材質は `depthTest` 真・`depthFunc` Always・`depthWrite` 真で、描画先の深度をそのまま画面の深度へ書く(`gl_FragDepth`)。
   3. 点群の根を隠し、背景を外し、`autoClear` を切って、シーン(マーカー・クロップの箱など)を画面へ重ねて描き、背景・`autoClear`・点群の根の見え方を戻す。マーカーは 2 で書いた点群の深度と比べて隠れる。陰はマーカー・クロップの箱・層に掛からない。

- エッジの強調が OFF の間、写す段の材質は色をそのまま写すもの(`COPY_FRAGMENT_SHADER`。`depthTest`・`depthWrite` 偽)。ON でも、問いが偽か層が無ければ 1 で描くだけで、陰は掛からない(点群表示の間だけ掛かる)。アプリは起動時に必ず編集をつなぐので、点群表示では層がある。
- 正距円筒の表示は差し替え口の描き方のままで、ここを通らない。パノラマ表示と正距円筒の表示の描き方は変わらない。
- 点群表示では、編集の層はクロップの箱とマーカーより後に描く(2 で描いたものの上に 5 で重ねる)。
- WebGL2 の深度テクスチャを使う(three 0.187 は WebGL2 だけで動く)。devcontainer の SwiftShader でも動く。
- `Viewport` は `CloudSettings.edl` が変わるたびに `ViewController.refreshEdl` を呼ぶ(点群の選び直しはしない)。
- `ViewController` は編集をつなぐとき(`attachEdit`)に透視の `EditLayer` と `() => nav.mode() === 'cloud'` を渡し、片付けで null を渡す。表示の切り替えのたびに渡し直さない(問いを描くたびに見るので、点群 → パノラマのフェードの間も、モードが変わった次の描画から 1 に移る)。
