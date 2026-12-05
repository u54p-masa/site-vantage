<!-- detailed-design.md の分割パーツ(2. データ詳細設計 / 3. I/F 詳細設計 のうち core の側の 2.9.・3.8.)。デスクトップアプリの所(1.5.〜1.7.・2.8.・2.10.・3.9.〜3.11.)は手順 5 で消した。ファイルの名前は中身に合わせて手順 5 の後に替えた(もとは app の名前)。目次: ../detailed-design.md -->

### 2.9. 地図の素材と site_model.json の読み方

階・サイト地図の諸元・地図の素材の読み手の本体は core の `site/`(`site-model.ts`・`site-map.ts`・`map-assets.ts`・`quadtree.ts`)に置く(統合の手順 3。置き場は §1.37)。core は読めなかったエントリ名だけを返し、警告(`SITE_MODEL_UNREADABLE`・`SITE_MAP_INFO_UNREADABLE`・`MAP_UNREADABLE`)に替えるのは呼び手(SiteVantage)の側。

| 対象 | エントリ名 | 読む値 |
|---|---|---|
| 階 | `bundle_<serial>/site_model.json`(`metadata-backup/` の下は読まない) | 木を深さ優先で辿り、`BUILDING` の名前と識別子、`FLOOR` の識別子・名前・高さの範囲・`scs_polygon` の外周 |
| 占有図 | `<フォルダ>/maps/map.2cm.png` | バイト列のまま(復号は呼び手) |
| 置き方 | `<フォルダ>/maps/map.2cm.yaml` | `resolution`・`origin`(数 3 個) |
| サイト地図の諸元 | `bundle_<serial>/maps/building_<id>/info.xml`(`info.xml.bak` は読まない) | 建物の `id`・`offset` の `x`・`y`・`pixel_size`、最上位の `orientation`(無ければ 0)、`floor` ごとの `depth`・`quadtree`・`tile_size`・`tile_size_px`・`floor_id`・`geometry_hash` |
| サイト地図のタイル | 同じフォルダの `maps-<floor_id>.nvr` | 開くときは有無だけ。中身は呼び手が求めたときに読む(nvr の容れ物の検査は §3.8 の `NvrArchive.parseContainer`) |

- info.xml は依存を足さず、要素ごとに中身を取り出して読む(子の要素の順に頼らない。`.bak` は要素の順が違う)。数は `Number` で読む(`-1.0E-6` の形を含む)。要る値が欠ける・数でない・`quadtree` が四分木として読めない(下)ときは、その info.xml を使わず、そのエントリ名を `unreadable[]` で返す(呼び手が警告 `SITE_MAP_INFO_UNREADABLE`(`entry`)に替える)。
- 階との対応: info.xml の `floor` の `geometry_hash` と同じ値の `geometry_hash` を持つ `FLOOR` を対応させ、そういう `FLOOR` が無ければ `scs_geometry_hash` が同じ値の `FLOOR` を対応させる(M6 のサンプルは前者、VLX のサンプルは `FLOOR` が `geometry_hash` を持たず後者で合う)。候補がちょうど 1 つの階だけに対応させ、同じ階に 2 つの `floor` が当たったら先のものを採る。対応する階が無い `floor` と、`maps-<floor_id>.nvr` が無い `floor` は捨てる(警告なし)。`site_model.json` の `id` と `floor_id` の一致は使わない(M6 では別の番号)。
- yaml は依存を足さず、行頭の `resolution:` と `origin:`(`[a, b, c]`)の 2 行だけを読む。`origin` の 3 つめ(回転)の単位はラジアン。読めなければ地図なし(呼び手が警告 `MAP_UNREADABLE` に替える)。png と yaml の片方でも無ければ警告なしに地図なし。
- site_model.json が無ければ階なし(警告なし)。読めない・形が崩れていれば階なしにして、そのエントリ名を `unreadable` で返す(呼び手が警告 `SITE_MODEL_UNREADABLE` に替える)。
- 階(`SiteFloor`)は、高さの範囲(`scs_z_min`・`scs_z_max`)を 2 つとも数で持つ `FLOOR` だけを、`scs_z_min` の昇順(同じなら `site_model.json` の順)に並べる。`name` は階名だけで、前後の空白を `String.prototype.trim` で除いた値(全角の空白も除く)。`name` が文字列でない `FLOOR` は識別子を名前にする。空文字も 1 つの名前。`building` は建物が 2 つ以上の bundle でだけその階の建物名、ほかは null(建物が 1 つでも持つ `buildingName` は §1.37)。アプリの要約の階(手順 5 で消した)はこの値を写していた。

サイト地図の読み方(四分木は core の `site/quadtree.ts`。タイルの置き方は呼び手の描き方が当てる。SiteVantage の写しは `packages/app/src/shared/tiled-map.ts`):

- 四分木: `quadtree` の 16 進の 1 桁が 1 つのノードの子の有無。根から幅優先の順に、段が `depth` 未満のノードが 1 桁ずつ消費する(子の無いノードも `0` の 1 桁を持つ)。桁の値のビット s(値 2^s、s = 0〜3)が立っていれば、象限 列 = s mod 2・行 = ⌊s / 2⌋ の子がある(列 0 が −x 側、行 0 が +y 側。つまり 1 = 左上・2 = 右上・4 = 左下・8 = 右下)。子は s の小さい順に列の後ろへ足す。桁が足りない・余る・16 進でない文字は読めない扱い。ノード k(幅優先の順の 0 始まり)が nvr のエントリ k。
- 置き方: 根のタイルは `offset` を中心とする一辺 `tile_size` の正方形。段 l・列 c・行 r のタイルは一辺 s = `tile_size` / 2^l で、左上の角が (`offset` の x − `tile_size` / 2 + c·s, `offset` の y + `tile_size` / 2 − r·s)。タイルの画像は上の行を +y 側にして貼り、画素 (u, v)(左上が原点)の角を (左上の x + u·s / `tile_size_px`, 左上の y − v·s / `tile_size_px`) に置く。これを `offset` のまわりに `orientation`(ラジアン、+x から +y へ回る向きを正)だけ回したものがサイト座標。
- 確かめ方: M6 のサンプル(kke-ns-test)で、候補(ビットの読む向きと象限の並べ方の全組・`offset` が中心か角か・画像の y の向き)ごとにタイルをサイト座標に並べ、同じ所に置いた占有図と重なる割合を比べて、上の規則だけが際立って合うことと、`offset` をずらす・回すと合いが下がることを見た。`site_model.json` の階の多角形はタイルの範囲を囲む。`orientation` の単位と向きは、0 でない実物が無く確かめていない。

### 3.8. core の公開 API に足すもの

| 名前 | 変更 | 責務 |
|---|---|---|
| `PanoramaInfo` の `footprint`・`siteFootprint` | 項目を足す | info の JSON の `footprint.position` と、§4.3 の変換で移したサイト座標。無い・数が 3 個でなければ null(エラーにも警告にもしない。閲覧のマーカーにしか使わないため) |
| `MaskProject.fromValue(value, path?)` | 静的メソッドを足す | `validateProject` を通した値でインスタンスを作る(レンダラが持つ値を保存するため) |
| `MaskProject.save(path, options?)` | 任意の引数を足す | `options.inputPath` があり、書き先がそれと同じ(§4.10 と同じ判定)なら書かずに `OUTPUT_SAME_AS_INPUT` |
| `defaultProjectPath(bundlePath)` | 値として公開する | 隣の `<bundle 名>.mask.json`(§5.6 の規則。init と同じ関数) |
| `NvrArchive.parseContainer(bytes, context?)` | 静的メソッドを足す | 型とエントリ数を問わない nvr の容れ物の検査と分解(長さ・印・`RVN`・サイズ表・SHA-256。エラーは `parse` と同じ `NVR_FORMAT`・`NVR_HASH`)。エントリのバイト列(入力の view)の配列を返す。サイト地図の nvr に使う。`parse` の検査の順(型とエントリ数を SHA-256 より先に見る)は変えない |

- 深度の復号・nvr を 1 本だけ開く・エントリを名前で読む口は足さない。`Bundle.openPanoramaNvr`・`NvrArchive.decodeDepth`・`Bundle.reader` の `entries` と `readBuffer` で足りる。点群は `Bundle.openCloud`・`PotreeCloud.readDecompressed`・`decodeNode` を使う。
