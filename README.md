# neglegere opendata

日本の行政オープンデータと再配布可能な日本向け商品データを、登録や API キーなしで取得できる JSON API です。

[公開 API ポータル](https://opendata.neglegere.com/)

## 画面キャプチャ

![neglegere opendata の公開 API ポータル](docs/portal-screenshot.png)

## Docker

```sh
git clone https://github.com/ikuosaito1989/neglegere-opendata.git
cd neglegere-opendata
docker compose up -d --build
```

[http://localhost:8080/](http://localhost:8080/) で開けます。初回ビルドにはインターネット接続と十分なディスク容量が必要です。

## 構成図

```mermaid
flowchart LR
    Source["公式データ"] --> Build["取得・変換・原本全件照合"]
    Build --> Assets["静的 JSON・OpenAPI・ポータル"]
    Assets --> Cloud["Cloudflare Workers Static Assets"]
    Assets --> Docker["Docker Compose / Nginx"]
    Cloud --> Client["ブラウザー・API クライアント"]
    Docker --> Client
```

### Open Facts 日本JAN商品情報

食品・化粧品・一般商品・ペットフードの公式TSVから、45/49始まりでGS1検査数字が正しい8桁・13桁の日本JANに加え、販売国タグ `countries_tags` に完全一致する `en:japan` がある有効な8桁・12桁・13桁・14桁のGS1コードを抽出します（販売実績・輸入品・原産国を保証しません）。原本のcodeを変換せず、先頭のゼロも保持します。メタデータの `distinctJanCount` は互換性のため残し、拡張後の全バーコード数（`distinctBarcodeCount` と同値）を示します。日本JANと追加対象の内訳は `distinctJapaneseJanCount`・`distinctJapanSalesAdditionalCount` に掲載します。各対象行の全列・順序を保持し、出典ID `_source` を追加します。複数一致行は配列で返します。

- `GET /v1/open-facts-jan/by-key/{code}`：JAN詳細（原本の `code`）
- `GET /v1/open-facts-jan/metadata`：出典、ODbL 1.0、各原本のSHA-256、全件JSONのダウンロード先
- `GET /apis/open-facts-jan/openapi`：仕様

`npm run build:open-facts` が公式TSVを取得し、独立したパーサーで公開用JSONの全行・全列・順序と詳細ファイルを検証します。Cloudflareの専用WorkerはStatic Assetsのみです。`Deploy Open Facts JAN Worker` ワークフローから専用Workerだけを手動または毎日03:17（日本時間）に更新し、公開全件の照合記録は `/v1/open-facts-jan/verification` に配信します。ポータルは独立した公開版を参照するため、商品の日次更新で行政データを再ビルドしません。Dockerセルフホスティングでも同一パスで直接配信されます。出典・ライセンスの詳細はメタデータをご確認ください。画像ファイル自体は配布しません。

### 日本JAN補完データ

各原本の利用条件・原本キー・全件JSONを保持し、専用Static Assets Workerから配信します。MADBゲーム・アニメ、ゲーム保存協会、Datakick、Wikidata、USDA Branded Food、MusicBrainzの45/49日本GS1 JANを抽出します。

- `npm run build:supplemental-jan`: 原本取得・独立全件照合・静的ファイル生成。
- `Deploy supplemental Japanese JAN Workers`: 専用Workerのみをデプロイし、公開データ全件照合後に検証記録を公開します。続いて既存のポータル専用デプロイでAPI案内を反映します。
- `Check supplemental game JAN source updates`: 毎日03:47 JSTにゲーム・アニメの配布元を確認。変更時はIssueを作成し、未照合の自動デプロイは行いません。
