# bundle-editor

NavVis bundle 編集ツール(core ライブラリと CLI、デスクトップアプリ)。設計は [docs/features/bundle-editor](../docs/features/bundle-editor/README.md)。

## 1. 導入・ビルド・試験

Node 22.18.0 以上が要る。

```bash
cd bundle-editor
npm ci                  # 依存の導入(package-lock.json の版で固定)
npm run build           # tsc -b(core → cli)で各パッケージの dist/ へ出す
npm run typecheck       # 型検査(core → cli の tsc -b、試験コード、アプリの 3 つの tsconfig)
npm test                # 単体試験(vitest)
npm run test:coverage   # カバレッジ付き
```

デスクトップアプリ(`packages/app`。Electron + Angular + three.js)は別にビルドして起こす。

```bash
npm run build -w @bundle-editor/app      # 辞書の合成 → esbuild(main・preload・reader)→ ng build(production)
npm start -w @bundle-editor/app          # 開発ビルドの後に electron で起こす
```

devcontainer では `xvfb-run -a` の下で起こす。環境変数 `ELECTRON_RUN_AS_NODE` が立っていると Electron が Node として動くので外す。WebGL はソフトウェア描画になるので、Chromium に `--no-sandbox --enable-unsafe-swiftshader`(必要なら `--use-gl=angle --use-angle=swiftshader --in-process-gpu --disable-gpu-sandbox --disable-accelerated-2d-canvas --disable-gpu-rasterization`)を渡す。それでも大きなテクスチャで WebGL のコンテキストがときどき失われる(見た目と性能は GPU のある実機で確かめる。詳細設計 §5.18)。

## 2. コマンドの使い方

ビルドした bin は `node packages/cli/dist/main.js <コマンド> ...`(パッケージとして入れれば `bundle-editor <コマンド> ...`)で呼ぶ。`--help` で各コマンドの使い方を表示する。仕様の正は機能設計 §2.1〜§2.4 と詳細設計 §3.5・§3.6。

### 2.1. コマンド

| コマンド | 操作 | 書くもの |
|---|---|---|
| `inspect <bundle> [--json]` | bundle の構造と統計(サイト名・serial・データセットごとのパノラマ数・非表示の数・点数・PLY の頂点数、合計)を一覧する。nvr と octree.bin の中身は開かない | なし |
| `roundtrip <bundle> [-o <out>] [--json] [--recompress]` | bundle を読んで作り直して書き出し、元と一致するかを種類ごと(nvr・八分木のノード・PLY・写したエントリ)と出力の zip の開き直しで検証する。`--recompress` は一致した八分木のノードも Brotli で圧縮し直し、解凍した中身で比べる | `-o` があればその bundle。無ければ一時作業領域に書いて検証後に消す |
| `export [<bundle>] --project <mask.json> -o <out> [--json]` | プロジェクトファイルに従って新しい bundle を書き出す(今は加工せず元と同じ中身)。`<bundle>` を省くとプロジェクトファイルの隣から記録のファイル名の bundle を探す | `<out>` |
| `init <bundle> [-o <mask.json>]` | 空のマスクで、元 bundle の識別(ファイル名・大きさ・serial)を入れたプロジェクトファイルを作る | `-o` が無ければ bundle と同じフォルダの `<bundle 名>.mask.json` |

- 書き出しのコマンド(`roundtrip`・`export`)の共通の任意指定: `--jobs <n>`(worker の数。1 以上の整数で、既定は「論理コア数 − 1」と 4 の小さいほう、最小 1。worker 1 本あたりメモリ(RSS)が約 75 MB 増えるため、既定の並列数で最大 RSS 1 GB 以下に抑えている)、`--work-dir <dir>`(一時作業領域の置き場。在るフォルダで、既定は OS の一時フォルダ)、`--force`(出力先に既にあるファイルを置き換える)。`init` も `--force` を受ける。
- 出力先が既にあれば `--force` が無いと何も書かずに止まる。出力先が入力の bundle(`export` ではプロジェクトファイルも)と同じなら `--force` があっても止まる。
- `export` は bundle の serial がプロジェクトファイルの記録と違えばエラー、ファイル名・大きさだけの違いは警告にして続ける。

例:

```bash
node packages/cli/dist/main.js inspect site.bundle
node packages/cli/dist/main.js roundtrip site.bundle -o /tmp/out.bundle --jobs 4
node packages/cli/dist/main.js init site.bundle                       # site.mask.json を作る
node packages/cli/dist/main.js export --project site.mask.json -o out.bundle
```

### 2.2. 表示

- 結果は標準出力へ、進捗・警告・エラーは標準エラーへ出す。`--json` のときは標準出力に JSON 1 つだけを出す(警告も標準エラーへ出る)。
- 進捗は標準エラーが端末のときだけ、1 行を上書きして表示する。
- 表示文言は日本語(辞書は `packages/cli/src/i18n/ja.json`)。引数の誤りも日本語で出す。

### 2.3. 終了コード

| 終了コード | 意味 |
|---|---|
| 0 | 成功(`roundtrip` は全件一致。ヘルプの表示を含む) |
| 1 | `roundtrip` で不一致があった(出力は書き終えている) |
| 2 | 実行エラー(引数の誤り・ファイルが無い・壊れた入力・出力先が元と同じ・プロジェクトファイルの不一致など) |
| 130 | 中断(Ctrl+C)。一時ファイルと作業領域を消してから終わる。後片付けの途中でもう一度 Ctrl+C を押すと、自分の一時ファイルと作業領域を消して直ちに終わる |
