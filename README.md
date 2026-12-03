# neglegere opendata

日本の行政マスターデータを、登録や API キーなしで取得できる静的 JSON API です。

- [プレビューと API 一覧](https://neglegere-opendata.ikuosaito1989.workers.dev/)
- [都道府県 API の Swagger UI](https://neglegere-opendata.ikuosaito1989.workers.dev/apis/prefectures/)
- [市区町村 API の Swagger UI](https://neglegere-opendata.ikuosaito1989.workers.dev/apis/cities/)

Swagger UI で操作を開き、`Try it out` と `Execute` を選ぶと API にリクエストできます。コードは先頭のゼロを保持する文字列です。都道府県は2桁、市区町村はチェックデジットを除く5桁を URL に使い、レスポンスには公式の6桁コードも含まれます。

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

`main` への push で Cloudflare が公式データを取得してビルド・デプロイします。取得・生成・検証が失敗した場合は公開済みのデータを維持します。GitHub Actions は毎月1日・11日・21日の 20:23 UTC に公式データを取得し、生成結果を公開済みの内容と比較します。差分があるときだけ Cloudflare の Deploy Hook に再ビルドを依頼します。Actions の手動実行でも、`main` を選ぶと同じ確認ができます。

定期更新を有効にするには、リポジトリ接続後に Cloudflare の Settings → Builds → Deploy Hooks で `main` 用のフックを作り、URL を GitHub Actions Secret `CLOUDFLARE_DEPLOY_HOOK_URL` に登録します。

## データの出典と利用条件

デジタル庁の[アドレス・ベース・レジストリ](https://dataset.address-br.digital.go.jp/)の都道府県・市区町村マスターを neglegere が加工して作成しています。有効なレコードを抽出し、コードを文字列に統一して JSON 化しています。[利用規約](https://www.digital.go.jp/policies/base_registry_address_tos)と[出典・更新情報](https://neglegere-opendata.ikuosaito1989.workers.dev/v1/metadata.json)を参照してください。
