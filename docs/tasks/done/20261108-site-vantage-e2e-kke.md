---
id: 20261108-site-vantage-e2e-kke
type: regression
title: SiteVantage — 実 IVION(kke)の E2E を umeda_test の再作成の後に全件流し、2026-11-07 の UI に spec を合わせる
feature: site-vantage
target: site-vantage/e2e/{ft-kke,kke,pano-fast}.spec.ts、docs/features/site-vantage/test-functional/{site-dataset,view,pano-fast}.yml、docs/features/site-vantage/test-functional-results.yml
status: done
created: 2026-11-08
issue: "2026-11-06 からパスワード不一致で流せなかった実 IVION(kke)の spec を、ユーザーが umeda_test を再作成した 2026-11-08 に流した。落ちた 7 件はすべて spec の古さか試験の側の誤りで、製品の不具合は無かった。"
interactive: false
flow: test-only
---

# SiteVantage — 実 IVION(kke)の E2E(2026-11-08)

## 1. 要望

- 「残件は進められる?」→ 実 IVION の spec はパスワードが合わず止まっていた。ユーザーが「umeda_test が削除されていたので再作成した」と知らせたので、`ft-kke`(4 件)・`kke`(12 件)・`pano-fast` の kke の本(1 件)を 1 本ずつ単独で流す。

## 2. 前提・判断

- 資格情報は 1 ケース(FT-44)で先に確かめてから残りを流した(ロックアウトを避けるため)。ログインは 1 回目で通った。
- 落ちた 7 件の原因と直し(UI の今の形が正。コードは触っていない):
  - FT-44: サイト名の並びを試験の側の `localeCompare`(C.utf8 → コードポイントの順)で比べていたが、アプリは JA_ENV で起きるので ja の照合(漢字は JIS の順)。`Intl.Collator('ja')` で比べる形に。
  - FT-50: 左の節は 1 つしか開かず、閉じた節の `innerText` は改行を失うので、`site-info` はサイトの節を開いたまま読む形に。
  - FT-70: 3D の背景は表示の設定の背景(既定は黒)でテーマの `--app-bg` ではなく、11-07 の変更で全画素が「背景でない」と判定されていた。背景は全体を表示した画の最も多い色とし、canvas に重なる帯の行を除く形に。
  - kke のドールハウスの見本・FT-3004: `point-size-mode`・`background-*`・`cloud-edl` などは帯の ▾ のポップオーバーの中。canvas に重なるので値を触るときだけ開いて閉じる(`openDisplayDetail` / `closeDisplaySettings`)。オービットは「視点の操作」のパネル(`chooseViewOp`)。
  - FT-2208: 遮蔽は帯の `pano-markers-occlusion`(11-08 の改名で `box` の参照が残っていた分も直した)。
  - パノラマの速い移動の kke の本: 「開き直す」が同じサイトの `openSite` で、開いているサイトの開く操作は何もしないため開き直しが起きず、ディスクの当たりが 0 のままだった(診断で索引に書き 68 件・同じ段に違うキー 0 件を確かめ、キーの食い違いではないと判断)。偽 IVION の FT-2802 と同じく別のサイト(RVCテストサイト)を開いてから戻る形に。
- e2e は tsconfig の対象外で型検査が無い。`npx tsc --noEmit --skipLibCheck --allowImportingTsExtensions --module nodenext --moduleResolution nodenext --target es2022 --strict --types node e2e/<spec>.spec.ts` で直した spec だけ確かめた。

## 3. 変更内容

- spec: `ft-kke.spec.ts`(FT-44・50・70)、`kke.spec.ts`(ドールハウスの見本・FT-2208・FT-3004)、`pano-fast.spec.ts`(kke の本の開き直しの手順と cacheStats のログ)。
- 機能試験仕様: `site-dataset.yml` FT-44・FT-50、`view.yml` FT-70、`pano-fast.yml` の kke の本の手順。
- 結果: FT-44・50・53・70・2208・2401・3004 を 2026-11-08 の pass に(FT-2208 は結果に無かったので足した)。

## 4. 結果

- `ft-kke` 4 件、`kke` 12 件、`pano-fast` の kke の本 1 件、計 17 件すべて pass(単独、site-vantage e5bf73944 の dist)。
- 計測: 先に読んでいないパノラマへ押してから演出まで 172〜311 ms(しきい値 335)、先に読んだものは 9〜10 ms。開き直しは HEAD 7 本・本文 0 B・ディスクの当たり 17。

## 5. 残した課題

- kke の見本のうち FT の番号を持たない本(ドールハウス・パノラマへ入る・速い移動)は結果ファイルに載らない。
- 実 IVION の spec は並列に流さない(1 本ずつ)。
