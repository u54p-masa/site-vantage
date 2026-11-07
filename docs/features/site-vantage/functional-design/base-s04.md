<!-- functional-design.md の分割パーツ(4. 主要な処理の処理方式・シーケンス)。節番号(§)は通し番号。目次: ../functional-design.md -->

## 4. 主要な処理の処理方式・シーケンス

### 4.1. 方式の選択

| 論点 | 採る方式 | 理由 | 採らない方式 |
|---|---|---|---|
| 通信の場所 | main | IVION の CORS が `app://` を許可せず、トークンをレンダラへ渡さない | レンダラの `fetch`(CORS で通らない)、`webSecurity` の無効化(守りを失う) |
| データの渡し方 | IPC の invoke でバイト列を返す | 口を決まった操作に絞れ、任意の URL の口を作らない | レンダラ向けの独自スキームの配信(口が URL の形になり検証の面が広がる)、MessagePort で worker へ直送(経路が増える) |
| ログイン | 公式の mandate | SSO を含めて既定のブラウザで通り、パスワードを扱わない | パスワードのログイン、アプリ内の webview(外部ページを読まない守りに反する) |
| 解凍 | main の非同期 zlib | libuv のスレッドで動き UI を止めない。Node の Brotli をそのまま使える | レンダラの wasm(配布物とメモリが増える) |
| Morton の復号 | worker | CPU を使う処理で主スレッドを止めない | main(通信とトークン更新を止める) |
| 取得の範囲 | レンダラが階層の木から求めて渡し、メインは形式・上限・データセットの範囲だけを検証する | 階層の持ち主をレンダラの 1 か所にする。上限と `206` の検証で量を抑えられる | メインでも階層を解析して範囲を結び付ける(階層を 2 か所で持つ) |
| 範囲を無視する配信先 | `206` だけを受け、それ以外は受信を打ち切る | ファイル全体を手元へ落とさず、メモリの上限を守る | `200` の全体から切り出す(上限なしの受信になる) |
| 点の取得元 | 署名付き URL のみ | 利用ガイドの正の手順 | `X-Authorization` の直 URL への退避(トークンの露出先を増やす) |
| 変換が取れないとき | そのデータセットを失敗にする | 単位行列で描くと誤った位置に重なる | 単位行列への退避 |

### 4.2. ログイン

```mermaid
sequenceDiagram
    actor U as 利用者
    participant R as renderer
    participant M as main
    participant B as 既定のブラウザ
    participant I as IVION
    U->>R: ブラウザでログイン
    R->>M: auth:start
    M->>I: POST mandate/request
    I-->>M: authorization_token, exchange_token, expiration
    M->>B: 承認画面を開く
    M-->>R: auth:changed(承認待ち、残り秒)
    loop 3 秒ごと
        M->>I: GET mandate/validate
        I-->>M: authorized, exchanged, expired
    end
    U->>B: 承認
    M->>I: POST mandate/exchange(exchange_token)
    I-->>M: access_token, refresh_token, principal
    M->>M: refresh token を暗号化して保存
    M-->>R: auth:changed(ログイン済み、ユーザー名)
    R->>M: sites:list
    M->>I: GET /api/user(アクセストークン付き。§59.2)
    I-->>M: username, first_name, last_name, email
    M-->>R: auth:changed(ログイン済み、ユーザー名、利用者の情報)
```

確認の応答は次のように扱う。

| 応答 | 扱い |
|---|---|
| 3 つとも偽 | 確認を続ける。mandate の期限を過ぎたら期限切れで未ログインへ戻す |
| `authorized` が真で他が偽 | 交換へ進む |
| 拒否を表す値がある | 拒否として未ログインへ戻す |
| `expired` が真、または 4xx | 期限切れとして未ログインへ戻す |
| `exchanged` が真 | 応答が不正として未ログインへ戻す |
| 通信の失敗・5xx | 確認を続け、節にその旨を出す |

アプリで取り消したときは確認を止めて未ログインへ戻す。「もう一度開く」は同じ mandate の承認画面を開き直す。

### 4.3. トークンの更新

```mermaid
sequenceDiagram
    participant R as renderer
    participant M as main
    participant I as IVION
    Note over M: 期限の前、401 の応答、復元のいずれか
    M->>I: POST refresh_access_token
    alt 成功
        I-->>M: access_token, principal
        M->>M: 次の更新の時刻を置く、待っていた要求を流す
        M-->>R: auth:changed(有効)
        opt このログインの利用者の情報をまだ読めていない(復元の直後など。§59.2)
            M->>I: GET /api/user
            I-->>M: username, first_name, last_name, email
            M-->>R: auth:changed(有効、利用者の情報)
        end
        opt refresh token の残りが発行時の半分以下で、更新を拒否されていない
            M->>I: POST update_refresh_token
            alt 成功
                I-->>M: refresh_token
                M->>M: 置き換えて保存
            else 400 / 401 / 403
                I-->>M: 拒否
                M->>M: 拒否を覚え、今の refresh token を使い続ける
            else 通信の失敗・5xx
                M->>M: 間隔を空けてやり直す
            end
        end
    else 400 / 401 / 403
        I-->>M: 拒否
        M->>M: トークンを消す
        M-->>R: auth:changed(未ログイン、更新の拒否)
    else 通信の失敗・5xx
        M-->>R: auth:changed(更新待ち)
        Note over M,R: 次の要求または再試行で更新をやり直す
    end
```

- 更新は 1 インスタンスにつき同時に 1 本とし、更新の間に出た要求はその結果を待つ。401 を受けた要求は更新の後に 1 回だけやり直す。
- refresh token の期限は JWT の `exp` で読む。読めないときはアクセストークンの更新のたびに試みる。
- refresh token の更新の拒否の記憶は、そのトークンを置き換えるまでメインのメモリに持つ。期限を過ぎたら未ログインへ戻す。

### 4.4. サイトを開く

```mermaid
sequenceDiagram
    participant R as renderer
    participant M as main
    participant I as IVION
    participant C as CDN
    R->>M: site:open(サイト ID)
    M->>M: 前のサイトの取得を取り消し、世代を進める
    M->>I: GET version.json(未取得のとき)
    I-->>M: 版 または 失敗
    M->>I: GET datasets
    I-->>M: データセットの一覧
    M-->>R: 取り回し番号、一覧(表示の可否と理由)
    par 表示できるデータセットごと
        R->>M: dataset:open
        M->>I: POST 署名付き URL(storage_prefix)
        I-->>M: url, expires_at_millis
        M->>I: GET affine_ref_sys(site_transform)
        I-->>M: 変換
        M->>C: GET cloud/metadata.json
        C-->>M: metadata
        M->>M: encoding と必須の属性を検査
        M->>C: GET visibility/metadata.json
        C-->>M: metadata または 404
        M-->>R: metadata、可視性の有無、変換
        R->>M: cloud:read-hierarchy(根)
        M->>C: Range hierarchy.bin
        C-->>M: 塊
        M-->>R: バイト列
        R->>R: worker で解析して木に入れる
        R->>R: 最初のデータセットなら初期視点を当てて LOD の選択を始める
    end
```

表示できるかどうかは次の順に判定し、当てはまれば行に理由を出す。

| 判定 | 不適合の理由 | いつ |
|---|---|---|
| IVION の版が 11.9.5 以降である | インスタンスの版が古い | `site:open` |
| `point_cloud_type` が `POTREE2` である | ストリーミングの点群を持たない | `site:open` |
| `reference_system_id` を持つ | サイトの座標へ変換できない | `site:open` |
| `encoding` が `BROTLI` で、`position`(`int32` × 3)と `rgb`(`uint16` × 3)の属性を持つ | 点群の形式が非対応 | `dataset:open` |

版を読めないとき(`version.json` は利用ガイドに無い口)は版の判定を飛ばし、以降の判定で決める。可視性の metadata の `encoding` が `BROTLI` でないときも形式が非対応とする(非表示の点を誤って描かないため)。

署名付き URL は `storage_prefix` ごとに 1 つをメインで持ち、同じ prefix の同時の発行は 1 本にまとめ、期限の前に取り直す。点群のノード・metadata・キャッシュの ETag の HEAD・パノラマなど、どの読みも同じ 1 つの口から署名付き URL を受ける。「期限の前」は、期限までの残りが 60 秒と、受け取った時点の有効な長さの半分の、短いほうを切ったときとする(有効な長さが 2 分に満たない URL でも、受け取ってから半分の間は使い回す。60 秒の一律では、有効な長さが 70 秒なら受け取って 10 秒で次を発行し、60 秒以下なら読みのたびに発行してしまうため)。サイトを閉じると署名付き URL と、通信専用セッションの許可のうちそのサイトだけのものを捨てる。

### 4.5. ノードの取得

![ノードの読み込みの流れ](../diagrams/node-pipeline.png)

```mermaid
sequenceDiagram
    participant S as renderer(LOD)
    participant W as worker
    participant M as main
    participant C as CDN
    S->>S: 読み込み途中の予算を予約
    S->>M: cloud:read-node(層、offset、size、expectedBytes、要求 ID)
    M->>M: 範囲の形式と上限を検証
    M->>C: GET octree.bin(Range)
    alt 206 で範囲と長さが要求どおり
        C-->>M: 圧縮のバイト列
    else 403
        C-->>M: 拒否
        M->>M: 署名付き URL を取り直す
        M->>C: もう一度だけ GET
    else 通信の失敗・429・5xx
        M->>C: 間隔を広げて再試行
    else 200、その他の応答
        M->>M: 受信を打ち切り、ノードの失敗にする
    end
    M->>M: 非同期 zlib で解凍し、世代を照合
    M-->>S: 解凍済みのバイト列
    S->>S: 世代を照合
    S->>W: バイト列を transfer
    W->>W: Morton を復号、座標の変換、可視性を適用
    W-->>S: 位置と色を transfer
    S->>S: 世代を照合し、GPU へ載せる
```

- 範囲の検証: 点の取得と階層の塊の取得は `206` で、`Content-Range` の開始と終了が要求に一致し、本文の長さが size に一致するときだけ受ける。`200` を含むそれ以外は本文の受信を打ち切り、「応答が不正」のノードの失敗として自動で再試行しない。受信の途中で size を超えたときも同じとする。
- 階層: 根の塊を読み、選択が proxy のノードに当たったらその塊を読んで木を広げる。proxy は本物のノードへの指し示しとして扱い、点数に数えない。可視性を持つデータセットでは、可視性の階層の同じ名前の塊も読み、両方そろってから木に入れる。
- 可視性: metadata の取得が 404 なら全点を描く。それ以外の失敗はデータセットの失敗とする。階層の種別のバイトの上位 4 ビットで、すべて見えるノードは点だけを取り、すべて見えないノードは取らず点数にも数えず子の探索だけを続け、一部だけ見えるノードは点とマスクを別の要求で同時に取り、マスクが 0 の点だけを残す。可視性の木に同じ名前のノードが無いとき、長さが合わないとき、マスクを読めないときは描かず、ノードの失敗に数える。
- 属性: 属性ブロックを metadata の順に辿り、1 点の大きさは `position` 16 バイト、`rgb` 8 バイト、他は `size` とする。使わない属性は読み飛ばす。色は metadata の最大値が 255 を超えるときだけ 16 ビットを 8 ビットへ落とす。
- 失敗: メインの再試行で読めないノードは失敗に数え、その中身を描かず、一定の時間は選ばれても読み直さない。状態行の再試行は失敗の記録を消して選び直す。読み直しに成功すると件数から消える。

#### 4.5.1. 座標

点の座標は次の順に求める。

| 段階 | 式 | 型 | 計算する場所 |
|---|---|---|---|
| 整数 | Morton を復号した `position` の整数 `i` | 整数 | worker |
| データセット座標 | `d = i × metadata.scale + metadata.offset` | 倍精度 | worker |
| ノード基準の座標 | `n = d − ノードの箱の最小の角` | この時点で 32 ビット浮動小数へ丸める | worker |
| サイト座標 | `s = S × (n + ノードの箱の最小の角)` | 倍精度の行列 | レンダラ |
| カメラ基準 | `v = V × s` | 合成した行列だけを GPU へ渡す | レンダラ |

- `S` は `site_transform` を次の行優先の並びに置いた行列とする。`[r11 r12 r13 tx; r21 r22 r23 ty; r31 r32 r33 tz; 0 0 0 1]`。
- 点の配列が持つのは `n` だけで、丸めはここでの 1 回とする。`S` と箱の最小の角の平行移動と `V` は倍精度のまま合成してから 32 ビットで GPU へ渡すので、サイトの原点から離れた座標でも桁を落とさない。
- `metadata.scale` と `metadata.offset` は metadata の最上位の値を使い、`position` の属性の中の値を重ねて当てない。ノードの箱は metadata の `boundingBox` を根として、ノード名に従って 2 等分して求める。

### 4.6. LOD と保持

#### 4.6.1. LOD

bundle-editor の `LodSelector` / `NodeCache` の方式を採る。IVION の点群表示と結果の一致は求めない。

- 選び直し: カメラの変化、点の上限の変更、データセットの切り替え、ノードの到着で行う。
- 重み: 画面上の半径 + 1 ÷ 距離。画面上の半径と距離はノードの箱の外接球で求める。カメラがノードの箱の中にあれば最優先とする。視錐台の判定は外接球で行い、外のノードを選ばない。
- 打ち切り: 重みの大きい順に取り出し、足すと点の上限を超えるノードでそこで選ぶのをやめる。
- 子の候補: 画面上の半径が 50 px 未満の子は候補に入れない。根は必ず入れる。
- クロップ(§9.6)と天井の除去(§11.6)の条件に合わないノードを選ばない。

#### 4.6.2. メモリの予算

点の上限とは別に、2 つの予算を置く(要件 §4.1)。

| 予算 | 上限 | 数えるもの |
|---|---|---|
| 読み込み途中 | 1 GiB | 要求を出してから GPU へ載せる列を抜けるまでの見積もり。ノードは 圧縮の `size` + `expectedBytes` + 点数 × 15 バイト、階層の塊は `size` × 2 |
| 保持 | 4 GiB | 載せたノードの 点数 × 30 バイト(CPU の配列と GPU の写しで 15 バイトずつ)と、階層の木 |

読み込み途中の見積もりは、圧縮の応答・解凍・IPC・worker の待ちと復号・GPU の登録待ちの全段階を通して 1 つの予約で数える。

- レンダラは要求の前に予約し、取り消し・失敗・世代違いの破棄・GPU へ載せた時点で返す。予約できなければ要求を出さずに待つ。メインも `size` + `expectedBytes` を同じ上限で数え、超える要求を待ち行列に留める。
- ノードの保持は、点の合計が点の上限の 2 倍まで(800 万点で約 480 MB)とし、4 GiB を超えない。
- 解放の順: 選択から外れた読み込みを取り消す。次に選択していないノードを最も古く描いたものから子孫ごと捨てる。それでも 4 GiB を超えるなら新しいノードの読み込みを止めて描いている分を保ち、解放が進むか上限が下がれば再開する。
- メインは読み込んだデータを持ち続けず、IPC で返したら手放す。

### 4.7. 古い結果の破棄

サイトの世代(取り回し番号)と、データセットの世代(表示を消すたびに進める番号)を要求に付け、取得から描画までの各段階で照合する。世代の違う結果は次へ渡さず、その場で捨てて予算を返す。

| 段階 | 照合する場所 |
|---|---|
| 取得を始める前、取得の後、解凍の後 | main |
| IPC の応答を受けたとき、worker へ渡すとき | レンダラの主スレッド |
| worker の処理を始めるとき | worker |
| worker の結果を受けたとき、GPU へ載せる直前 | レンダラの主スレッド |

サイトの切り替え、インスタンスの切り替えと削除、ログアウト、更新の拒否では、サイトの世代を進め、メインの待ち行列を捨てて進行中の取得を取り消し、レンダラの待ち行列と GPU の登録待ちを捨てて、載せたノードを解放する。データセットを消すときはデータセットの世代を進め、そのデータセットの待ち行列と登録待ちを捨てる。選択から外れただけのノードは世代を変えず、待ち行列から外し、進行中で点がまだ返っていない要求を `cloud:cancel` で止める。
