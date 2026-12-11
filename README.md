# neglegere opendata

日本の行政マスターデータを、登録や API キーなしで取得できるJSON API です。

- [公開 API 一覧](https://opendata.neglegere.com/)
- [都道府県 API の Swagger UI](https://opendata.neglegere.com/apis/prefectures/)
- [都道府県マスター位置参照拡張 API の Swagger UI](https://opendata.neglegere.com/apis/prefectures-position/)
- [市区町村 API の Swagger UI](https://opendata.neglegere.com/apis/cities/)
- [市区町村マスター位置参照拡張 API の Swagger UI](https://opendata.neglegere.com/apis/cities-position/)
- [町字 API の Swagger UI](https://opendata.neglegere.com/apis/towns/)
- [町字マスター（フルセット） API の Swagger UI](https://opendata.neglegere.com/apis/towns-fullset/)
- [町字マスター位置参照拡張 API の Swagger UI](https://opendata.neglegere.com/apis/towns-position/)
- [ABR町字・郵便番号変換表 API の Swagger UI](https://opendata.neglegere.com/apis/town-postal-codes/)
- [住居表示-街区マスター API の Swagger UI](https://opendata.neglegere.com/apis/address-blocks/)
- [住居表示-街区マスター位置参照拡張 API の Swagger UI](https://opendata.neglegere.com/apis/address-blocks-position/)
- [住居表示-住居マスター API の Swagger UI](https://opendata.neglegere.com/apis/residences/)
- [住居表示-住居マスター位置参照拡張 API の Swagger UI](https://opendata.neglegere.com/apis/residences-position/)

公開 API 一覧は省庁・機関別にまとまっています。トップページにはデータセット数、APIエンドポイント数、ポータルの最終更新日（日本時間）を表示します。

## 元データの全件取得

1. [API一覧](https://opendata.neglegere.com/)からデータセットを選び、メタデータを開きます。例: [都道府県のメタデータ](https://opendata.neglegere.com/v1/prefectures/metadata)。
2. `jsonFiles` に表示される URL を順に取得し、JSON 配列を連結します。各ファイルの `rowCount` で行数を確認できます。

元データの列・値・行順を保持します。全件が25 MiB以下なら1ファイルで配信し、それを超える場合はCloudflareの上限に収まるようビルド時に分割します。メタデータとJSONは静的ファイルとして配信し、`limit`・`offset` や1 MiB制限はありません。旧APIの検索・絞り込み・詳細取得を利用していた場合は、全件JSONを読み込んでアプリ側で処理してください。

財務省税関の主要商品別輸出額（年別）は、米国・EU・アジア・中国・韓国を対象とし、各配布 CSV に含まれる全期間を収録します。メタデータは `/v1/annual-{us,eu,asia,china,south-korea}-exports-by-commodity/metadata` にあります。

気象庁の台風発生数と上陸数は、`/v1/typhoon-formation-counts/metadata` と `/v1/typhoon-landfall-counts/metadata` から取得できます。各 CSV の全期間を収録し、原本の「年」を指定して詳細を取得できます。

## デジタル庁のデータ更新日

<!-- open-data-updates:start -->
- 都道府県マスター — 2024-03-12
- 都道府県マスター位置参照拡張 — 2024-03-12
- 市区町村マスター — 2024-03-12
- 市区町村マスター位置参照拡張 — 2024-03-14
- 町字マスター — 2026-12-03
- 町字マスター（フルセット） — 2026-11-27
- 町字マスター位置参照拡張 — 2025-10-27
- ABR町字・郵便番号変換表 — 2026-11-16
- 住居表示-街区マスター — 2025-10-27
- 住居表示-街区マスター位置参照拡張 — 2025-10-27
- 住居表示-住居マスター — 2025-10-27
- 住居表示-住居マスター位置参照拡張 — 2025-10-27

<!-- data-sha256: bbb34b10edec99766eaf16bf7ed3f87e7d99f6d18e2fafb310d0358c1ddac920 -->
<!-- open-data-updates:end -->

上記の日付は、配布元が返すファイルの最終更新日（UTC）です。町字・街区・住居のうち都道府県分割で配布されるデータセットはそれぞれ47ファイルのうち最新の日付、郵便番号変換表は配布カタログの更新日を表示します。

## ビルドと更新

Node.js 24 と Python 3.10 以上がある環境で `npm ci`、`npm run check`、`npm test`、`npm run build` を実行します。生成物は `dist/` にまとまります。`npm exec wrangler -- dev` で確認できます。

`npm run build` は、同じ実行で取得した CSV と生成 JSON を独立したパーサーで全件照合します。値・列・行順や分割索引に差異があれば失敗し、定期更新のコミットと Cloudflare のデプロイを止めます。`npm test` は、欠落や値の改変を照合処理が検出することを検証します。

## セルフホスティング（Docker）

GitHub の Fork ボタンで自分のリポジトリを作成し、Docker Engine と Docker Compose v2 が利用できる環境で実行します。

```bash
git clone https://github.com/YOUR_USERNAME/neglegere-opendata.git
cd neglegere-opendata
docker compose up -d --build
```

- API 一覧: http://localhost:8080/
- Swagger UI: http://localhost:8080/apis/prefectures/
- API: http://localhost:8080/v1/prefectures/all
- 出典・更新情報: http://localhost:8080/v1/metadata

Cloudflare アカウントや API キーは不要です。ビルド時に公式データを取得・変換し、全件照合に成功したファイルを単一のコンテナで配信します。NginxがJSONとメタデータを静的ファイルとして直接配信します。初回ビルドにはインターネット接続と十分なメモリ・ディスク容量が必要です。住居の2データセットだけで生成物は約16 GiBあり、法人番号の全国版は約4 GiBです。Dockerのビルドレイヤーや作業領域にも追加容量が必要です。ホスト側で Node.js や Python をインストールする必要はありません。ドメインのルートで配信してください。公開する場合は別途 HTTPS を設定してください。

ポートを変更する場合は `PORT=8081 docker compose up -d` を実行します。

### データ更新

```bash
git pull
docker compose build --no-cache
docker compose up -d
```

定期更新する場合はホストの cron 等から、リポジトリのディレクトリで `docker compose build --no-cache && docker compose up -d` を実行します。ビルドが失敗した場合は既存コンテナを置き換えません。フォーク先の GitHub Actions を利用する場合は Actions を有効にしてください。GitHub 上の更新だけではセルフホスト環境は自動更新されません。

### ビルドプロファイル

通常の `npm run build` は Cloudflare 用のポータルを生成します。Docker ビルドと同じ構成をホストで生成する場合は `sh docker/build-static.sh` を実行します。有効なデータセットを `dist/` にまとめ、SwaggerとAPIを同じホストに向けます。原本との全件照合、APIパスとレスポンス形式は共通です。住居データの出典・更新情報は `/v1/residences/metadata` と `/v1/residences-position/metadata` にあります。

## Cloudflare Static Assets への公開

静的アセットは Workers Free でも配信できる上限（1バージョンあたり2万ファイル、1ファイルあたり25 MiB）で検査します。

`main` への push で `Check open data` が実行されます。本番公開は GitHub Actions の `Deploy open data Workers manually` で `main` を選びます。初回移行では `all_workers=true` を指定し、専用配信先4つの公開と検証を終えてからポータルを公開します。以降は `portal_only` または `datasets_only` も利用できます。

専用配信先でアップロードが失敗し、公開されていない場合は、手動実行の `dataset` でその配信先だけを指定できます。4つの専用配信先から新しいメタデータと JSON を取得できることを確認してから `portal_only` を使うと、ポータルだけを公開できます。

GitHub Actions の `Refresh open data` は毎月2日・12日・22日の朝5:23（日本時間）を目安に、デジタル庁のデータの更新日と生成データの内容を確認します。差分がある場合は README の更新情報をコミットして `main` に push します。地番2種類は全件照合後に本番のデータハッシュと比較し、内容が変わったWorkerだけを照合済みの生成物で自動デプロイします。`main` を選んで手動実行することもできます。

### 住居データの専用Worker

住居・住居位置参照・地番・地番位置参照の API は、パス別の Workers Routes で対応する Static Assets 配信先に割り当てます。ポータルの Swagger とメタデータは `https://opendata.neglegere.com` を使います。公開用トークンには `neglegere.com` ゾーンで Workers Routes の編集権限が必要です。初回移行は4つの専用配信先を更新してからポータルを公開してください。GitHub Actions の手動デプロイでは `all_workers=true` を指定します。

住居の2種類は全国分を個別に生成し、47都道府県のCSVと全件照合したあとに公開します。

| Worker | ビルドコマンド | デプロイコマンド |
| --- | --- | --- |
| `neglegere-opendata-residences` | `npm run build:residences` | `npm run deploy:residences` |
| `neglegere-opendata-residences-position` | `npm run build:residences-position` | `npm run deploy:residences-position` |

GitHub Actions は毎月1日・11日・21日（UTC）に原本を取得して全件照合します。列名と列順を本番メタデータと比較し、差分を検知したデータセットの GitHub Issue を作成します。公開は手動デプロイで行います。列見出しを持たない表の列名は比較対象外です。

## データの出典と利用条件

各データセットのメタデータの `columnSchemas` には、原本の列名を列順の `columns` 配列で掲載します。複数の列構成がある場合は、それぞれの原本URLを `files` に掲載します。単一の見出し行を持たない統計表は `columns: null` とし、原本の表をそのまま取得できます。

各データセットのAPIページとメタデータに、公式配布元および利用条件を掲載しています。デジタル庁の住所データは [アドレス・ベース・レジストリ](https://dataset.address-br.digital.go.jp/) を加工して作成しています。[利用規約](https://www.digital.go.jp/policies/base_registry_address_tos)と[出典・更新情報](https://opendata.neglegere.com/v1/metadata)を参照してください。

ポータルのビルドは国税庁の全国版Unicode CSVを取り込みます。法人番号の取り込みを省く場合は `ENABLE_CORPORATIONS=0` を指定します。

| 専用配信先 | ビルド | デプロイ |
| --- | --- | --- |
| `neglegere-opendata-parcels` | `npm run build:parcels` | `npm run deploy:parcels` |
| `neglegere-opendata-parcels-position` | `npm run build:parcels-position` | `npm run deploy:parcels-position` |

全件 JSON が 25 MiB 以下のデータセットは、メタデータの `allRowsUrl`（`/v1/{slug}/all`）をパラメータなしで取得できます。25 MiB を超えるデータセットは、メタデータの `jsonFiles` に記載された URL を順に取得します。

原本キーで取得できるデータセットでは、メタデータの `detail` にキー名と詳細取得先を掲載します。都道府県・市区町村では `urlTemplate` に原本の `lg_code` をそのまま入れます。

`encoding` が `sha256-utf8-hex` の場合は、原本キーを UTF-8 で SHA-256 にかけ、小文字の16進数にします。`shards` から、そのハッシュ以下で最大の `first` を持つ要素を選び、`urlTemplate` の `{shard}` にその要素の `number`、`{sha256}` にハッシュを指定します。旧メタデータのテンプレートに `{shard}` がない場合は、要素の `origin` とテンプレートのパスを組み合わせ、`{sha256}` を置き換えます。セルフホスティングでは `shards` は空配列で、同じオリジンから取得します。詳細が1ファイルの上限を超える場合は `jsonFiles` に同じホスト上の分割パスが並びます。

地番マスターと地番位置参照の詳細 URL には `lg_code` をそのまま指定します。複数ファイルに分かれる自治体では、詳細 URL が返す `jsonFiles` のパスを同じオリジンから順に取得します。全件取得と詳細取得は同じ静的データを使用します。
