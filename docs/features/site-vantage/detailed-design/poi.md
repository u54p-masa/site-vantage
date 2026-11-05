<!-- detailed-design.md の分割パーツ(9. POI の表示)。目次: ../detailed-design.md -->

## 9. POI の表示

上位は機能設計 §8([functional-design/poi.md](../functional-design/poi.md))と要件 REQ-40〜REQ-47。本体の §1〜§7 の決めごと(結果型・送り手の検査・`handle` による世代・ログの出口)はそのまま当て、ここには POI で足すことだけを書く。

### 9.1. ファイル構成

メインと共有:

| ファイル | 新規・変更 | 責務・変更点 |
|---|---|---|
| `src/main/poi-source.ts` | 新規 | 応答の解釈・アイコンの参照の解決・形式の判定の純関数 |
| `src/main/site-session.ts` | 変更 | `listPois`・`readPoiIcon` とアイコンの表。どちらもセッションの親の取り消しに従う。キャッシュの読みの間は `OfflineStore` から読む(§8.10.4) |
| `src/main/ivion-client.ts` | 変更 | インスタンスと同じオリジンの絶対 URL への認証付きの要求の口(401 の扱いは `authorizedFetch` と共有)。`readTextLimited` の下にバイト列を上限まで読む関数 |
| `src/main/ipc.ts` | 変更 | `IpcHandlers`・`Backend`・`registerIpc` に `poisList`・`poiIcon` |
| `src/main/settings-store.ts` | 変更 | `normalizeSettings` に `showPois` |
| `src/shared/bridge-api.ts` | 変更 | `CHANNELS`・DTO(§9.2.2)・`SiteVantageBridge`・`AppSettings`・`SettingsPatch`・`DEFAULT_SETTINGS`・`parseSettingsPatch` |
| `src/shared/result.ts` | 変更 | `INVALID_REASONS` に `icon` |
| `src/preload/preload.ts` | 変更 | 2 つの口 |
| `src/shared/test-probe.ts` | 変更 | 描いている印の ID と画面の位置を返す口(E2E が印を押すため) |

レンダラ:

| ファイル | 新規・変更 | 責務・変更点 |
|---|---|---|
| `services/poi-text.ts` | 新規 | 言語の選択・HTML の節点から文を作る処理・並べ替え・絞り込み・アイコンの候補・重なりの順の純関数 |
| `services/poi.service.ts` | 新規 | 一覧の状態・世代・表示の入切・アイコンの読み込みの列・選択(§9.4.1) |
| `services/site.service.ts` | 変更 | サイトの開閉の聞き手の口(`InstanceService.setSelectionListener` と同じ形)。`site:open` の成功で `handle`、`#clearSite` で null を渡す |
| `services/settings.service.ts` | 変更 | `mergeSettings` に `showPois` |
| `view/poi-pick.ts` | 新規 | 投影・当たり判定・視点の移動先の純関数 |
| `view/poi-layer.ts` | 新規 | 印の `Points`・アトラス・シェーダ(§9.4.5) |
| `view/poi-icon-image.ts` | 新規 | 画像のバイト列をアトラスの 1 区画の canvas と一覧の行の画像の URL にする(DOM の `Image`) |
| `view/site-view-controller.ts` | 変更 | `PoiLayer` を持ち、ホバーとクリックを当たり判定へつなぎ、遠平面に POI の箱を足す |
| `view/cloud-navigator.ts` | 変更 | ドラッグでないポインタの移動とクリックを知らせる口、視点の移動の動き(§9.4.7) |
| `view/constants.ts` | 変更 | §9.4.9 の定数 |
| `app/poi-list.ts` | 削除(2026-11-05) | 左パネルの POI の節。左パネルの左ツールバー(§24)で除いた。一覧は右パネルの POI ツール(機能設計 §26)が受け持つ |
| `app/poi-detail.ts` | 新規 | 右パネルの POI の詳細の節 |
| `app/settings-panel.ts`・`app/viewport.ts`・`app/app-shell.ts`・`app.config.ts`・`i18n/{ja,en}.json` | 変更 | 「POI を表示」の切り替え、吹き出しとカーソル、節の配置と右パネルを開く処理、サービスの配線、辞書の pois と poiDetail の節 |
| `vitest.config.ts` | 変更 | 計測の除外に `poi-layer.ts`・`poi-icon-image.ts`(判定は純関数のファイルに寄せてある) |

### 9.2. データ

#### 9.2.1. IVION の応答から読む項目

どれも配列の応答を `readJsonArray`(64 MiB まで)で読む。

| 応答 | 読む項目 | 扱い |
|---|---|---|
| `pois` | `id` | 安全な整数でない行は捨てる。重複は先の行を採る |
| | `scs_location` | 3 つの有限の数値の配列(kke の実データの形)。読めない行は捨てる |
| | `titles`・`descriptions` | 言語 → 文字列の辞書。文字列でない値と空文字は捨て、キーの順は応答の順を保つ |
| | `poi_type_id`・`icon`・`importance` | 種別の ID とアイコンの参照(§9.3.1)は無ければ null。`importance` は有限の数値でなければ 0 |
| | `updated_date` | UNIX ミリ秒の数値(kke の実データの形)。読めなければ null |
| `poi_types` | `id`・`name`・`icon`・`poi_type_group_id` | `name` は上と同じ辞書の扱い |
| `poi_type_groups` | `id`・`name` | 同上 |

`pois` が配列でなければ `invalid`(`response`)。`visibility_check` と `attributes` は読まない。

#### 9.2.2. メイン → レンダラの形

| 型 | 項目 |
|---|---|
| `PoiList`(`pois:list` の値) | `pois`・`types`・`groups`・`typesError`(null 可)・`groupsError`(null 可) |
| `PoiView` | `id`・`typeId`・`location`(Vec3)・`titles`・`descriptions`・`iconId`・`importance`・`updatedAt` |
| `PoiTypeView` | `id`・`groupId`・`name`・`iconId` |
| `PoiGroupView` | `id`・`name` |

- 不変条件: アイコンの文字列も URL も載せない。アイコンはメインが振った `iconId` で指し、参照が無い・取得の対象外(§9.3.1)なら null。
- `typesError`・`groupsError` は失敗した一覧の `ResultError` で、そのときの配列は空。
- 一覧に無い種別・グループの ID はレンダラで「無し」と同じに扱う。

#### 9.2.3. 設定 `showPois`

2026-11-05 に除いた(§33.2)。`normalizeSettings` は前の版のファイルの `showPois` を読み捨て、`settings:update` の `showPois` は知らないキーとして拒む。

#### 9.2.4. 持ち方と寿命

| データ | 持ち主 | 捨てる時機 |
|---|---|---|
| アイコンの表(`iconId` → URL) | `SiteSession` | サイトを閉じたとき。番号は同じセッションの中で振り足すだけで、`pois:list` を読み直しても同じ URL は同じ番号のまま |
| アイコンのバイト列 | メインは持たない | IPC で返したら手放す |
| 一覧・区画の canvas・行の画像の URL | `PoiService` | 世代を進めたとき(§9.4.8)。行の画像の URL は `URL.revokeObjectURL` で解く |
| `Points` のバッファとアトラスのテクスチャ | `PoiLayer` | 印の列が空になったときとビューの破棄 |

### 9.3. IPC

| チャネル | 引数 | 成功の値 | 失敗 |
|---|---|---|---|
| `pois:list` | `handle` | `PoiList` | `pois` の失敗の種別。閉じた `handle` は `aborted` |
| `poi:icon` | `handle`・`iconId` | `{mime, bytes}`。`mime` は `image/png`・`image/jpeg`・`image/gif`・`image/webp`・`image/svg+xml` | 表に無い `iconId` は `invalidArgument`。検査に外れたら `invalid`(`icon`)。他は通信の種別 |

- `handle` と `iconId` は `isIntId`。応答の直前に `#current` で `handle` を照合する。
- 3 つの口は並べて読み、`pois` が失敗したら他の結果を待たずに種別を返す。
- 不変条件: レンダラは URL もアイコンの文字列も渡せない。
- キャッシュから開いたサイト(オフライン)では、どちらの口も IVION へ問い合わせず PIN の記録から同じ形で返す。POI を含めない PIN の `pois:list` は 3 つとも空の成功、PIN に無いアイコンの `poi:icon` は `notFound` とする。番号の表(§9.2.4)はオンラインと共通で、解決後の URL が同じなら同じ番号になる(§8.10.4)。

#### 9.3.1. アイコンの取得と検査

参照の解決(`pois:list` の解釈の時点。取得はしない):

1. 空・文字列でないものは null。ただし種別の `icon` が null・空・無いときは、参照を `img/poi_navvis/generic_poi.png`(`GENERIC_POI_ICON`。IVION Web の既定の POI のアイコン)として 2. へ進む(POI の `icon` には当てない。POI は種別のアイコンへ落ちる)。
2. `new URL(参照, インスタンスの URL + '/')` で解決し、オリジンがインスタンスと違えば null(`data:` を含む)。
3. クエリの `x_authorization` を(大小文字を問わず)外す。
4. 解決後の文字列が同じものは同じ `iconId` にする。

`poi:icon` の順序:

1. インスタンスと同じオリジンの認証付きの要求で取る(時間切れは API の 30 秒)。リダイレクトは追うが、応答の最終の URL のオリジンがインスタンスと違えば本文を読まずに `invalid`(`icon`)。
2. 本文は流しながら数え、1 MiB を超えたら受信を切って `invalid`(`icon`)。
3. 形式は先頭のバイトで判定する。PNG・JPEG・GIF・WebP の署名か、UTF-8 として先頭の空白と XML 宣言の後が `<` で始まり先頭 4 KiB に `<svg` があるもの(SVG)。`Content-Type` は見ない。どれでもなければ `invalid`(`icon`)。
4. 同じ `iconId` の実行中の取得は 1 本にまとめる。再試行しない。

認証はヘッダの `X-Authorization` で行い、mmview2 の `normalizeIconUrl` のようにトークンをクエリへ足さない。mmview2 がクエリを使うのは別オリジンの `<img>` がヘッダを付けられないためで、メインが取るならヘッダで足り、トークンがアクセスログの URL に残らない。参照に元から入っている `x_authorization` は他人のトークンや期限切れでありうるので送らない。

レンダラは画像を `blob:` の `<img>` として読む。SVG の中のスクリプトと外部の参照は画像の読み込みでは動かない。

### 9.4. 関数・クラス

#### 9.4.1. 責務と境界

- `poi-source.ts` は解釈と検査だけで、`SiteSession` が通信と表を持つ。表を外へ出す口は持たない。
- `PoiService` は一覧・言語の解決・絞り込み・選択・ホバー中の ID・表示の入切・アイコンの読み込みの列・世代を持ち、three を知らない。ビューへは `PoiViewPort`(`SiteViewController` の POI の口だけの `Pick`)を通して、`SiteService.attachView` と同じ形で渡す。画像の復号と HTML の解析は依存として受ける(試験で偽にする)。
- `PoiLayer` は Angular と IPC を知らない。受けるのは重なりの順に並べた印の列(ID・位置・アトラスの区画・状態)だけで、言語もアイコンの選び方も持たない。
- 判定と計算は純関数のファイル(`poi-text.ts`・`poi-pick.ts`)に置き、描画と DOM の部品には残さない。
- 吹き出しとカーソルは `viewport.ts` が出す。`SiteViewController` は当たった ID と画面の位置を返すだけで、文言は `PoiService` から引く。
- 詳細を出すときに右パネルを開く処理は `app-shell.ts` が持つ(選択の行を見える位置へ送るスクロールは除いた `poi-list.ts` が持っていた)。

#### 9.4.2. 言語・並べ替え・絞り込み

`pickLocalized(dict, lang)` は次の順で最初に当たった値を返す。

1. キーの言語の部分(`_`・`-` の前。大小文字を区別しない)が `lang` と同じ。
2. 同じ規則で `en`。
3. 辞書の最初の値(応答の順)。
4. どれも無ければ空文字。タイトルが空なら辞書の「(タイトルなし)」を出す。

`lang` はアプリの言語(`I18nService.language`)。行の文字は言語の signal からの `computed` で作り、切り替えで並べ直しと絞り込みをやり直す。並びは選んだタイトルの昇順(アプリの言語の `Intl.Collator`、数字は数値として)で、同じなら ID の昇順。絞り込みは選んだタイトル・種別名・グループ名の部分一致(大文字と小文字を区別しない)で、3D の印には効かせない。

#### 9.4.3. HTML を除く処理

説明は `DOMParser` の `text/html` で不活性な文書にしてから文にする。不活性な文書はスクリプトを動かさず、画像も取りに行かない。文にする関数は節点の最小の形(`nodeType`・`nodeName`・`nodeValue`・`childNodes`)だけを読み、DOM の無い単体試験では手で組んだ節点で確かめる。

- `script`・`style`・`template` の節点は中身ごと飛ばす。
- `br` と、`p`・`div`・`li`・`tr`・`h1`〜`h6` の終わりを改行にする。
- 行ごとに空白を 1 つに詰めて前後を落とし、続く空行を 1 つにする。

詳細の節は結果を文字の差し込みで出し(`innerHTML` を使わない)、改行は `white-space: pre-line` で見せる。

#### 9.4.4. アイコンの候補と重なりの順

- 絵: POI の `iconId` → 種別の `iconId` → 既定の印の順で、読み込み済みの最初の候補とする。読み込み中の候補は飛ばして次で描き、届いたら差し替える。失敗した候補(取得の失敗と復号できない画像)は以後も飛ばす。
- 読み込み: 一覧が届いたら印に使う `iconId`(`markerIcons`)を重ねずに集め、その後に印に使わない種別の `iconId` を種別の一覧の順で足して(`iconsToLoad`。左パネルの木の種類の行に出す。§33.5)、4 本まで並べて `poi:icon` を呼ぶ。ビューの `setPoiIcon`(3D の印のアトラス)へ渡すのは印に使う `iconId` だけとし、読み込み済みの絵が後の一覧で印に使われるようになったら、そのときに渡す(木のためだけの絵でアトラスの 256 区画を埋めない)。
- 重なりの順(手前ほど後に描く): 選択中 → ホバー中 → `importance` の大きい順 → カメラに近い順。`sortForDrawing` は位置とカメラの位置から列を返す純関数で、`PoiLayer` は列の順に頂点を並べる。カメラが動いたら、選び直しと同じ間引き(本体 §4.4 の 100 ms)で並べ直す。

#### 9.4.5. 3D の印

2026-11-05 に大きさ・形・隠れ・当たり・吹き出しを IVION Web にそろえて改めた(§33.8 が正。以下の大きさ・縁・台・深度の判定の記述は前の形)。

全 POI を 1 つの `Points` と 1 つの `ShaderMaterial` で 1 回の描画にする。

- 位置: 頂点は POI の箱の最小の角を原点にした相対の座標(Float32)で持ち、`Points.position` に最小の角(倍精度)を置く。本体 §5.6 の段 3〜6 と同じで、サイト座標の大きな値を Float32 に丸めない。
- 大きさ: `gl_PointSize` = 直径(CSS px)× 画素比。直径は通常 28 px、選択中 36 px で、距離で変えない。
- 隠れ: `depthTest`・`depthWrite` を偽にし、`renderOrder` で点群の後に描く。`transparent` を真にする。
- 形はシェーダで描く: 円の外を捨て、縁(ホバー中は強調色の細い線、選択中は強調色の太い線)、白い台、台の中の 20 px の四角にアトラスの区画を描く。区画を持たない印は強調色の丸(既定の印)を描く。
- 頂点の属性: 相対の位置、区画の番号(無しは −1)、状態(通常・ホバー・選択)。状態と絵が変わったら属性だけを書き換える。
- アトラス: 1 区画 64 px の正方形を 16 × 16 並べた 1 枚。画像は縦横比を保って区画に収める。区画は `iconId` ごとに 1 つで、埋まったら以後の画像は既定の印にする。コンテキストを失っても canvas を元に three が載せ直す。
- 出すのは、視点が決まった後(最初のデータセットの準備の後)だけ。どの印を渡すかは `PoiService` が表示の木の入切で絞る(§33.5)。

#### 9.4.6. 当たり判定とクリック

- 投影(`projectPois`): カメラの座標で近平面より手前・後ろ、または遠平面より奥の印は対象外。画面の座標は CSS px。
- 当たり(`pickPoi`): 印の円(半径は通常 14 px、選択中 18 px)の中の印のうち、重なりの順で最も手前のもの。印を出していない間は当たらない。
- ホバー: ドラッグでない `pointermove` のたびに判定する。`pointerleave`・ドラッグ・ホイールの間は外す。
- クリック: 左ボタンの押下から離すまでの移動が 4 px 以内で、押下のときに Shift が無いもの。押下で始まる見回しはそのまま動く(クリックかどうかは離すまで分からないため)。印に当たれば選び、当たらなければ選択を外す。
- Escape: `keyAccepted`(`cloud-gesture.ts`)が受ける条件のときだけ選択を外す。

three の `Raycaster` は使わない。`Points` の光線の判定は世界の距離の閾値で、画面上の円と描く順に合わないためである。

#### 9.4.7. 視点の移動

`poiFocusView(cam, target)` は今の方位・仰角・画角を保ち、POI から視線の向きに 8 m 手前を位置とする(POI が画面の中央に来る)。視点がまだ無いときは移さない(§9.6)。

`CloudNavigator` に、位置だけを 500 ms で移す動き(緩急は 3 次の ease-out)を足す。慣性と同じく `onBeforeRender` の 1 本で進め、押下・ホイール・移動のキーで止まり、その位置から操作に従う。動きの各段は利用者の操作として数え、後からデータセットの準備が届いても視点を当て直さない(本体 §5.6)。

#### 9.4.8. 世代と表示の入切

- メイン: サイトを閉じると `SiteSession` の親の取り消しで取得も切れ、応答は `#current` が `aborted` にする。
- レンダラ: `PoiService` は世代の番号を持ち、`handle` の変化で進める(表示の木の入切では進めない。§33.5)。進めるときに一覧・選択・ホバー・絞り込みの文字・画像・読み込みの列・知らせを捨て、ビューの印を空にする。応答は呼んだときの世代と違えば捨てる。
- 読む条件は「`handle` がある」で、条件が真になった時点で `pois:list` を呼ぶ(`showPois` の条件は 2026-11-05 に除いた。§33.5)。
- 再試行は今の世代のまま `pois:list` から読み直す。読み込み済みの画像は捨てずに使う(`iconId` は同じセッションで変わらないため)。

#### 9.4.9. 定数

| 定数 | 値 | 置き場 |
|---|---|---|
| 印の直径(通常・選択中)・絵の四角・一覧の行の絵 | 28 px・36 px・20 px・16 px | `view/constants.ts` |
| アトラスの区画・並び | 64 px・16 × 16 | `view/constants.ts` |
| クリックの許す移動 | 4 px | `view/constants.ts` |
| 視点の移動の距離・時間 | 8 m・500 ms | `view/constants.ts` |
| アイコンの同時の読み込み | 4 本 | `services/poi.service.ts` |
| アイコンの大きさの上限 | 1 MiB | `shared/bridge-api.ts` |

### 9.5. なぜその構造か

| 判断 | 採らなかった案と理由 |
|---|---|
| アイコンを `iconId` で指す | URL をレンダラへ渡すと、レンダラが URL を指定できる口になり(本体 §3.2 の不変条件)、DB に入っている `x_authorization` のトークンも渡る |
| 印を 1 つの `Points` とアトラスで描く | POI ごとの `Sprite` は印の数だけ描画の呼び出しが増え、機能設計 §8.4.2 の「1 回の描画にまとめる」に合わない |
| 重なりの順を頂点の並びで表す | 深度の判定を切っているので、1 回の描画の中の順は頂点の順で決まる。`renderOrder` は物体の間の順にしか効かない |
| 縁・台・既定の印をシェーダで描く | 状態ごとに区画を作り分けると、選択とホバーのたびにアトラスを描き直すことになる |
| HTML の解析を依存として受ける | `DOMParser` は DOM の無い単体試験に無い。文にする規則は節点の形だけで試験する |
| POI の箱をサイトの箱(初期視点・全体を表示)に入れない | 点群から離れた POI があると、全体を表示で点群が小さく映る。遠平面にだけ入れて印が切れないようにする |

### 9.6. 既知の制約

- アイコンの取得がインスタンスの外(CDN など)へリダイレクトされる環境では、そのアイコンは出ず、種別のアイコンか既定の印になる。
- アトラスの 256 区画を超える種類のアイコンを持つサイトでは、超えた分が既定の印になる。
- 表示できるデータセットが 1 つも準備できないサイトでは視点が決まらないので、3D に印が出ず、一覧で選んでも視点は動かない。一覧と詳細は出る。
- 1 MiB の上限は画素数を抑えないので、圧縮率の高い大きな画像は復号の間だけメモリを使う。

### 9.7. 対応関係

| 機能設計 § | 実装対象 |
|---|---|
| §8.1・§8.2・§8.3 | `poi-source.ts`・`site-session.ts`・`ivion-client.ts`・`ipc.ts`・`bridge-api.ts`・`preload.ts`・`result.ts` |
| §8.4.2 | `poi-layer.ts`・`poi-icon-image.ts`・`poi-text.ts`・`site-view-controller.ts` |
| §8.4.3 | `poi-pick.ts`・`cloud-navigator.ts`・`site-view-controller.ts`・`viewport.ts` |
| §8.4.4 | `poi-detail.ts`・`poi-text.ts`・`app-shell.ts` |
| §8.4.5・§8.4.6 | `poi.service.ts`・`poi-text.ts`・`poi-pick.ts`・`cloud-navigator.ts` |
| §8.4.7 | `settings-store.ts`・`bridge-api.ts`・`settings.service.ts`・`settings-panel.ts`・`poi.service.ts` |
| §8.4.8 | `poi-text.ts`・`poi.service.ts` |
| §8.4.9・§8.5 | `poi.service.ts`・`site.service.ts`・`ipc.ts` |
