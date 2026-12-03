# neglegere opendata

日本の行政マスターデータを、登録や API キーなしで取得できる静的 JSON API です。

- [プレビューと API 一覧](https://neglegere-opendata.ikuosaito1989.workers.dev/)
- [都道府県 API の Swagger UI](https://neglegere-opendata.ikuosaito1989.workers.dev/apis/prefectures/)
- [市区町村 API の Swagger UI](https://neglegere-opendata.ikuosaito1989.workers.dev/apis/cities/)

Swagger UI で操作を開き、`Try it out` と `Execute` を選ぶと API にリクエストできます。コードは先頭のゼロを保持する文字列です。都道府県は2桁、市区町村はチェックデジットを除く5桁を URL に使い、公式の6桁コードは元の列名 `lg_code` で返します。

## 元データの全件取得

元 CSV の列・行・値は省略しません。全件 JSON は列名、配布時の行順、空文字、先頭のゼロ、有効期間にかかわらずすべてのレコードを維持します。CSV は配布元のファイルをそのまま取得できます。

| データ | 全件 JSON | 原本 CSV |
| --- | --- | --- |
| 都道府県 | [JSON](https://neglegere-opendata.ikuosaito1989.workers.dev/v1/source/prefectures.json) | [CSV](https://neglegere-opendata.ikuosaito1989.workers.dev/v1/source/prefectures.csv) |
| 市区町村 | [JSON](https://neglegere-opendata.ikuosaito1989.workers.dev/v1/source/cities.json) | [CSV](https://neglegere-opendata.ikuosaito1989.workers.dev/v1/source/cities.csv) |

一覧・詳細 API も元 CSV の列名と値で返します。コード指定では、有効期間にかかわらず一致するすべての行を配列で返します。原本保持のルールは [AGENTS.md](AGENTS.md) に記載しています。

## 公式データの更新日

<!-- open-data-updates:start -->
- 都道府県マスター — 2024-03-12
- 市区町村マスター — 2024-03-12

<!-- data-sha256: 38c9de2e0bd09746a3b469f1b1d0982789c2b512fe419909a9f80bec2e8fb5c0 -->
<!-- open-data-updates:end -->

上記の日付は、配布元が返すファイルの最終更新日（UTC）です。

## ビルドと更新

Node.js 24 で `npm ci`、`npm run check`、`npm run build` を実行します。生成物は `dist/` にまとまります。`npm exec wrangler -- dev` で確認できます。

GitHub Actions では型チェックと静的ファイルの生成を検証します。

## Cloudflare Workers Builds

Cloudflare ダッシュボードで既存の `neglegere-opendata` Worker を開き、Settings → Builds → Connect からこの GitHub リポジトリを接続します。

| 項目 | 設定 |
| --- | --- |
| リポジトリ | `ikuosaito1989/neglegere-opendata` |
| 本番ブランチ | `main` |
| ルートディレクトリ | `/` |
| ビルドコマンド | `npm run check && npm run build` |
| デプロイコマンド | `npm run deploy` |
| ビルド環境変数 | `NODE_VERSION=24` |

`main` への push で Cloudflare が公式データを取得してビルド・デプロイします。取得・生成・検証が失敗した場合は公開済みのデータを維持します。

GitHub Actions の `Refresh open data` は毎月2日・12日・22日の朝5:23（日本時間）を目安に、公式データの更新日と生成データの内容を確認します。差分がある場合は README の更新情報をコミットして `main` に push します。`main` を選んで手動実行することもできます。

## データの出典と利用条件

デジタル庁の[アドレス・ベース・レジストリ](https://dataset.address-br.digital.go.jp/)の都道府県・市区町村マスターを neglegere が加工して作成しています。全件 JSON にはすべての行とセルを保持し、コード指定では一致する行を元の順序で返します。[利用規約](https://www.digital.go.jp/policies/base_registry_address_tos)と[出典・更新情報](https://neglegere-opendata.ikuosaito1989.workers.dev/v1/metadata.json)を参照してください。
