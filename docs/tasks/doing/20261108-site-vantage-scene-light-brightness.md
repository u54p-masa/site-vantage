---
id: 20261108-site-vantage-scene-light-brightness
type: feature-modify
title: SiteVantage — 3D 表示とプレビューの光源の強さを three の今の単位に合わせて上げる(配置した 3D モデルがまだ暗い)
feature: site-vantage
target: site-vantage/src/renderer/view/model3d/model3d-layer.ts、docs/features/site-vantage/functional-design/model3d-3.md、docs/features/site-vantage/detailed-design/model3d-2.md、docs/features/site-vantage/test-unit/model3d-loader.yml
status: doing
created: 2026-11-08
issue: "2026-11-08 ユーザー報告「色は少しマシになりましたが、まだ暗い」(出力の符号化 20261108-site-vantage-model3d-lit-output-encoding の後)。橙 (1, 0.4, 0.05) の箱の光の当たる面が (113, 73, 27) で、橙に見えない"
interactive: false
flow: design-first
---

# SiteVantage — 光源の強さ

## 1. 要望

- 配置した 3D モデルが、出力の符号化を直した後もまだ暗い。橙の箱が橙に見える明るさにする(プレビューと 3D 表示は同じ光源なので両方)。

## 2. 原因(調整役の調べ)

- 光源の値は mmview2(`cad-scene-lights.ts`。環境光 0x404040 × 0.5、平行光 白 × 0.7)の写しで、移植元の `SolidModel.initLight` は旧い three(r155 より前の、π で割らない単位)で決めた値である。three 0.186 の物理的な単位では、環境光の寄与が 0.125 / π ≈ 0.04、平行光が 0.7 × cos θ / π ≈ 0.22 cos θ で、上面(cos θ 0.577)でも元の色の 0.17 倍にしかならない(線形 0.17 → sRGB 0.45 → 113)。mmview2 では IVION のレンダラが自前の光源(か旧い単位)を持つので同じ値でも明るい。

## 3. 方針

- 光源の構成(環境光 + 平行光の 1 組、向き (100, 100, 100) → 原点、シーン直下に 1 組)は変えず、値を three の今の単位で決め直す: **環境光 0xffffff × 1.0、平行光 0xffffff × 2.2**。上面(cos θ 0.577)が元の色の 0.72 倍(sRGB 0.86)、光の当たらない面が 0.32 倍(sRGB 0.60)で、形が読める明るさになる。
- 機能設計 §13.18.2 の「色・強さ・向きは mmview2 の値」を「構成と向きは mmview2 と同じ、強さは three の物理的な単位で決めた値(環境光 1.0・平行光 2.2)」に改め、理由を 1 文(mmview2 の値は旧い単位で、three 0.186 では π 分暗い)。詳細設計 §14.6.1 の「MM `cad-scene-lights.ts` の値」も直す。
- 単体試験の値を見ているケースがあれば直し、無ければ値のケースを 1 件足す(UT-1442 の近く)。機能試験 FT-3505 の判定(最大 > 0x40、R > G > B)はそのまま通る。期待の画素を note に書き直す。
- 金属(glTF の metallicFactor 1)の面は環境光を拡散で受けないので、この変更でも平行光の当たらない面は暗いまま(環境マップは入れない。残した課題に書く)。

## 4. 記録

- 原因: §2 のとおり。光源の値(環境光 0x404040 × 0.5・平行光 白 × 0.7)が mmview2 の写しで、旧い three の単位で決めた値のため、three 0.186 では π 分暗かった。改める前の FT-3505 の実測は 90 パーセンタイル (113, 73, 27)。
- 対処(触ったファイル):
  - `site-vantage/src/renderer/view/model3d/model3d-layer.ts`: 光源の定数を環境光 0xffffff × 1.0・平行光 0xffffff × 2.2 に改め、「mmview2 と同じ値」のコメントを「構成と向きは mmview2 と同じ、強さは three の物理的な単位」に直した(構成・向き・置き方は変えていない。プレビュー・メッシュの比較・描き出しは同じ `createSceneLights` を使うので一緒に変わる)。
  - 機能設計 `functional-design/model3d-3.md` §13.18.2、詳細設計 `detailed-design/model3d-2.md` §14.6.1 の光源の値と理由。
  - 単体試験 `test-unit/model3d-loader.yml` に UT-1450(光源の組の色・強さ・位置・照らす先)を足し、`site-vantage/test/renderer/view/model3d/model3d-layer.test.ts` に受け皿を足した。
  - 機能試験 `test-functional/model3d-clone.yml` の FT-3505 に実測の note を足し、`site-vantage/e2e/model3d.spec.ts` のコメントの期待の色を直した(判定は変えていない)。
- 確認の結果:
  - `npx tsc --noEmit -p tsconfig.renderer.json`: エラー 0。`npx vitest run test/renderer`: 261 ファイル・2,982 件すべて合格。`node scripts/build.ts --production`: 成功。
  - E2E `xvfb-run -a npx playwright test e2e/model3d.spec.ts -g 'FT-3505'`: 合格。面の画素 40,200・90 パーセンタイル (219, 146, 59)(§3 の見積もり、上面 sRGB 0.86 → R 219 と一致)。画は橙に見え、光の当たらない面も形が読める。
  - `check_docs_yaml.py`・`check_unit_test_ids.py`・`check_design_refs.py`・`check_code_doc_refs.py`・`check_i18n_key_refs.py`(いずれも `--feature site-vantage`): exit 0。`lint_docs.py docs/features/site-vantage`: error 13(着手前と同じ。触ったファイルに指摘なし)。

## 5. 残した課題

- 金属(glTF の metallicFactor 1)の面は環境光を拡散で受けないので、平行光の当たらない面は暗いまま。環境マップは入れていない。
- 要件(`requirements/model3d.md` の該当節・AC-217)は「mmview2 と同じ環境光と平行光」「同じ明るさ」と書いており、値は書いていないので今回は改めていない。光源の強さが mmview2 の数値と違うことを要件の文言に合わせるか(「mmview2 と同じ見え方」へ)は要求仕様の担当の判断に残す。
