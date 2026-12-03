<!-- functional-design.md の分割パーツ(2. フロントエンド・UI 機能設計のうち NVD 2.34.)。入力の形式と書き出しが 1 つの機能なので、層で分けず 1 節にまとめる。アプリの所(上面図 2.34.7.〜2.34.11.・既知の制約 2.34.13.)は手順 5 で消した。 -->

### 2.34. NVD

IVION Processing が生成する NVD(1 データセット分の zip)を、bundle と同じように開いて加工し、NVD へ書き出す(REQ-48 以降)。地図の素材を持たないデータセットに点群から作った上面図を出すのはアプリの側で、SiteVantage の機能設計が持つ。

本節に書いていないことは bundle と同じとする。§2 の各節と §3 の各節が `bundle` と書く操作・表示・レポートは NVD にも当てはまり、本節と違う所は NVD では本節に従う。

複数の NVD の同時編集、bundle と NVD の相互変換、`qualitymap.png` などの加工、`pano_masks` の変更、IVION への自動の取り込みは扱わない。

#### 2.34.1. NVD の判定

- 入力を開くときに中身で判定する。拡張子は見ない。
- 最上位に `bundle_*.json` があれば bundle として今のまま読む。
- 最上位に `bundle_*.json` が無く、最上位のフォルダがちょうど 1 つで、その直下に `dataset.json` があれば NVD として読む。
- どちらでもなければ、今の bundle と同じ構造の欠落のエラー(`bundle_<serial>.json` が無い。§4.4)で開かない。
- core は開いた入力の種類(bundle / NVD)を持ち、CLI(と core を使う画面)は既定の名前と注記(§2.34.4・§2.34.5)をこの種類で切り替える。拡張子で切り替えないので、拡張子を変えた NVD も同じに扱う。

#### 2.34.2. データセット 1 件のサイトへの写像

NVD は bundle の定義のファイルを持たないので、core が開くときに次の値へ写し、以降の処理は bundle と同じ経路を通す。

| サイトの値 | NVD での値 | 無いとき |
|---|---|---|
| サイト名 | `dataset.json` の `dataset.name` | 空(bundle と同じ) |
| serial | `dataset.json` の `dataset.dataset_uuid` | フォルダ名 |
| データセットの一覧 | 最上位のフォルダ 1 件(`<uuid>=<dataset_id>` の名前のまま) | — |
| `site_transform` | 単位変換(回転が単位行列・並進が 0)。サイト座標はデータセット座標と同じ | — |
| 階 | 無し(§2.34.12) | — |

- `alignment.json` は NVD では読まない。bundle で `site_transform` が無いときのエラー(§3.3)は NVD には当てない。
- `panorama_visibility.json` が無いのは正常とし、警告 `VISIBILITY_MISSING` を出さない。全地点の hidden は不明(`null`)のままで、表示は bundle の不明のときと同じになる。
- `pointcloud-pcs.ply` が無いのも正常で、今のとおり PLY の無いデータセットとして扱う(警告なし)。

#### 2.34.3. 型の名前の正規化

- `artifacts.panorama_format` の `equirectangular` を、読むときに `equirect` へ正規化する。nvr の配置(§3.4)は正距円筒タイル型の経路をそのまま使う。
- 正規化は入力の種類によらず core の読み取りで行う。元の値は構造の情報に残し、`inspect` は元の値(`equirectangular`)を出す。
- `dataset.json` は書き換えない。出力の `panorama_format` も `equirectangular` のままになる。

#### 2.34.4. 書き出し

- エントリ: 元のエントリの名前と順番を保ち、定義のファイル(`bundle_*.json` など)を足さない。変えるのはマスクが当たった nvr と八分木だけで、他のエントリは元のバイト列のまま写す(§4.3・§4.6 と同じ)。
- 加工しないファイル: `qualitymap.png`・`maps/qualitymap_small.png`・`mapped_space/*`・`artifacts/trace.csv`・`logs/*` は元のまま写す。`pano/pano_masks/` も同じ。元のデータに入っていたこれらのファイルは必ず入れる。外すと IVION が読めなくなる可能性があるため。
- プロジェクトファイル: 形は bundle と同じ(§3.7)。`source` はファイル名・バイト数・serial(`dataset_uuid`)で、照合も同じ。

既定の名前は、名前の末尾の `.bundle` と同じように `.nvd`(大文字小文字を問わない)を除いて作る。

| もの | NVD での既定の名前 |
|---|---|
| プロジェクトファイル(§2.1 の `init` の隣のファイル) | `<元の名前>.mask.json` |
| レポート(§3.14) | 出力が `<名前>.nvd` なら隣の `<名前>.report.json` |

#### 2.34.5. 注記

切り取った物の形が、元のまま写す上面の図(`qualitymap.png` など)に残りうる。NVD の書き出しでは、これを次の 2 か所で知らせる。bundle の書き出しでは出さない。

- レポート: `warnings`(§3.14)に注記のコードを 1 件載せる。文言は表示側の辞書が持つ。
- CLI の `export`: 結果の表示(§2.5)の末尾に注記の文言を 1 行出す。`--json` ではレポートの `warnings` で読める。終了コードは 0 のまま(§2.4)。

注記は当てたマスクの有無によらず、NVD の書き出しが終わればいつも出す。文言は「`qualitymap.png` などの上面の図は元のまま写しました。切り取った物の形が残っていることがあります」とする。

#### 2.34.6. CLI の入力

- CLI: `inspect`・`roundtrip`・`export`・`init` の `<bundle>` に NVD を渡せる。コマンド・任意指定・`--json` の形は変えない。
- `export` で `<bundle>` を省いたときの探し方(プロジェクトファイルが記録したファイル名)も同じ。

#### 2.34.12. 階の扱い

- NVD は階を持たない。`bundle_<serial>/site_model.json` が無いので、core の階の読み手は階なしを返す(警告なし)。
- サイト地図は無い。NVD の `maps/map.2cm.*` があれば、地図の素材の読み手は bundle と同じく占有図として返す。
