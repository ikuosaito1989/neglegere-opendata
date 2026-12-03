# neglegere opendata

日本の行政マスターデータを、登録や API キーなしで取得できる静的 JSON API です。

- [プレビューと API 一覧](https://neglegere-opendata.ikuosaito1989.workers.dev/)
- [都道府県 API の Swagger UI](https://neglegere-opendata.ikuosaito1989.workers.dev/apis/prefectures/)
- [市区町村 API の Swagger UI](https://neglegere-opendata.ikuosaito1989.workers.dev/apis/cities/)

Swagger UI で操作を開き、`Try it out` と `Execute` を選ぶと API にリクエストできます。コードは先頭のゼロを保持する文字列です。都道府県は2桁、市区町村はチェックデジットを除く5桁を URL に使い、レスポンスには公式の6桁コードも含まれます。

## 公式データの更新日

<!-- open-data-updates:start -->
- 都道府県マスター — 2024-03-12
- 市区町村マスター — 2024-03-12

<!-- data-sha256: 5d978895a20c0e83658f5bc14a3866dbdd2b3bc16dac9c52bdf159f90424c3af -->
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

デジタル庁の[アドレス・ベース・レジストリ](https://dataset.address-br.digital.go.jp/)の都道府県・市区町村マスターを neglegere が加工して作成しています。有効なレコードを抽出し、コードを文字列に統一して JSON 化しています。[利用規約](https://www.digital.go.jp/policies/base_registry_address_tos)と[出典・更新情報](https://neglegere-opendata.ikuosaito1989.workers.dev/v1/metadata.json)を参照してください。
