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

Swagger UI で操作を開き、`Try it out` と `Execute` を選ぶと API にリクエストできます。コードは先頭のゼロを保持する文字列です。都道府県・市区町村とも元の列名 `lg_code` で返される全国地方公共団体コード（6桁）を URL に使います。

一覧 API は、詳細取得に必要な原本キーと主要項目を返します。例えば `/v1/prefectures` は `lg_code` と `pref` を返し、その `lg_code` を `/v1/prefectures/{lg_code}` に指定すると原本の全項目を取得できます。詳細 API がないデータや項目が少ないデータは一覧で全項目を取得できます。各データセットの返却項目と取得例は OpenAPI を参照してください。

変換済みの全件 JSON は、`/v1/{dataset}/metadata` の `jsonFiles` にある `url` から直接ダウンロードできます。各ファイルは全列を含みます。複数ある場合は `offset` 順に JSON 配列を結合すると原本順の全行になります。メタデータに `X-Next-Offset` がある場合は、その値を使って残りのリンクを取得できます。

## 元データの全件取得

元 CSV の列・行・値は省略しません。全件 JSON は列名、配布時の行順、空文字、先頭のゼロ、有効期間にかかわらずすべてのレコードを維持します。原本 CSV は[デジタル庁のデータカタログ](https://dataset.address-br.digital.go.jp/)から取得できます。

| データ | 全件 JSON |
| --- | --- |
| 都道府県 | [JSON](https://opendata.neglegere.com/v1/prefectures) |
| 都道府県マスター位置参照拡張 | [全国の位置参照データ](https://opendata.neglegere.com/v1/prefectures-position) |
| 市区町村 | [JSON](https://opendata.neglegere.com/v1/source/cities) |
| 市区町村マスター位置参照拡張 | [全国の位置参照データ](https://opendata.neglegere.com/v1/cities-position) |
| 町字 | [全国データ](https://opendata.neglegere.com/v1/towns) |
| 町字マスター（フルセット） | [全国データ](https://opendata.neglegere.com/v1/towns-fullset) |
| 町字マスター位置参照拡張 | [全国データ](https://opendata.neglegere.com/v1/towns-position) |
| ABR町字・郵便番号変換表 | [全国データ](https://opendata.neglegere.com/v1/town-postal-codes) |
| 住居表示-街区マスター | [全国データ](https://opendata.neglegere.com/v1/address-blocks) |
| 住居表示-街区マスター位置参照拡張 | [全国データ](https://opendata.neglegere.com/v1/address-blocks-position) |
| 住居表示-住居マスター | [全国データ](https://opendata.neglegere.com/v1/residences) |
| 住居表示-住居マスター位置参照拡張 | [全国データ](https://opendata.neglegere.com/v1/residences-position) |

一覧・詳細 API も元 CSV の列名と値で返します。コード指定では、有効期間にかかわらず一致するすべての行を配列で返します。原本保持のルールは [AGENTS.md](AGENTS.md) に記載しています。

### 一覧から詳細・関連データを取得する

1. `/v1/prefectures` の神奈川県の行から `lg_code` の `140007` を取得します。`/v1/prefectures/140007` で都道府県詳細、`/v1/prefectures/140007/cities` で県内の市区町村一覧を取得できます。
2. 市区町村一覧から横浜市の `lg_code` の `141003` を取得し、そのまま `/v1/cities/141003` に渡します。同じ値で `/v1/cities-position/141003` や `/v1/towns/141003` を取得できます。

町字・街区・郵便番号の関連行は `/v1/{データセット}/related/{lg_code}?machiaza_id=0001000` から取得できます。町字の行にある `lg_code` と `machiaza_id` を指定してください。街区は必要に応じて `blk_id` でも絞り込めます。

郵便番号で逆引きするには `/v1/town-postal-codes/related/post-code?post_code=1000001` を使用します。原本の郵便番号が空欄の行は `post_code=` で取得できます。

都道府県の代表点は、都道府県 API の `lg_code`（6桁）を `/v1/prefectures-position/{lg_code}` に指定して取得できます。元 CSV の座標は `rep_lon`・`rep_lat`、座標参照系は `rep_srid` です。

町字は、市区町村 API の `lg_code`（6桁）を `/v1/towns/{lg_code}` に指定すると、市区町村別の行を取得できます。フルセットの市区町村別データは `/v1/towns-fullset/{lg_code}` です。

町字マスター位置参照拡張の市区町村別データは `/v1/towns-position/{lg_code}` です。全国データは、47都道府県の配布 CSV を都道府県コード順に並べ、ファイル内では元の行順を保持します。町字マスターとは `lg_code` と `machiaza_id` の組で突き合わせられます。データセットの更新時点が異なるため、対応する行が見つからない場合があります。代表点の座標は `rep_lon`・`rep_lat`、座標参照系は `rep_srid` です。

市区町村・行政区の代表点は、市区町村 API の `lg_code`（6桁）を `/v1/cities-position/{lg_code}` に指定して取得できます。

郵便番号変換表の市区町村別データは `/v1/town-postal-codes/{lg_code}` です。郵便番号は `post_code` に入り、町字IDのある行は `lg_code` と `machiaza_id` で町字マスターと照合できます。元の表には多対多の対応や町字IDが空欄の行もあります。[デジタル庁の配布元](https://dataset.address-br.digital.go.jp/datasets/1098a4f61dab4f52997839d04245132a)を参照してください。

住居表示の街区データは `/v1/address-blocks/{lg_code}`、位置参照拡張は `/v1/address-blocks-position/{lg_code}` から、市区町村・行政区別の行を取得できます。全国データは47都道府県の配布CSVを都道府県コード順に並べ、各CSVの行順を保持します。町字とは `lg_code` と `machiaza_id`、街区と位置参照拡張はそれに `blk_id` を加えた組で照合できます。代表点の経度・緯度と座標参照系は `rep_lon`・`rep_lat`・`rep_srid` です。

住居データは、各Workerにある `/v1/residences/{lg_code}` と `/v1/residences-position/{lg_code}` から市区町村別の行を取得できます。街区との共通キーは `lg_code`・`machiaza_id`・`blk_id` です。住居とその位置参照拡張を照合するときは `rsdt_id` と `rsdt2_id` も使用します。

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
- API: http://localhost:8080/v1/prefectures
- 出典・更新情報: http://localhost:8080/v1/metadata

Cloudflare アカウントや API キーは不要です。ビルド時に公式データを取得・変換し、全件照合に成功したファイルを単一のコンテナで配信します。Nginxが公開窓口となり、同じコンテナ内のNode.jsがデータAPIのページ送りを処理します。初回ビルドにはインターネット接続と十分なメモリ・ディスク容量が必要です。住居の2データセットだけで生成物は約16 GiBあり、法人番号の全国版は約4 GiBです。Dockerのビルドレイヤーや作業領域にも追加容量が必要です。ホスト側で Node.js や Python をインストールする必要はありません。ドメインのルートで配信してください。公開する場合は別途 HTTPS を設定してください。

ポートを変更する場合は `PORT=8081 docker compose up -d` を実行します。

### データ更新

```bash
git pull
docker compose build --no-cache
docker compose up -d
```

定期更新する場合はホストの cron 等から、リポジトリのディレクトリで `docker compose build --no-cache && docker compose up -d` を実行します。ビルドが失敗した場合は既存コンテナを置き換えません。フォーク先の GitHub Actions を利用する場合は Actions を有効にしてください。GitHub 上の更新だけではセルフホスト環境は自動更新されません。

### ビルドプロファイル

通常の `npm run build` は Cloudflare 用のポータルを生成します。Docker ビルドと同じ構成をホストで生成する場合は `sh docker/build-static.sh` を実行します。有効なデータセットを `dist/` にまとめ、SwaggerとAPIを同じホストに向けます。原本との全件照合、APIパス、ページ分割仕様は共通です。住居データの出典・更新情報は `/v1/residences/metadata` と `/v1/residences-position/metadata` にあります。

## Cloudflare Workers Builds

静的アセットは Workers Paid の上限（1バージョンあたり10万ファイル、1ファイルあたり25 MiB）で検査します。

Cloudflare ダッシュボードで既存の `neglegere-opendata` Worker を開き、Settings → Builds → Connect からこの GitHub リポジトリを接続します。

| 項目 | 設定 |
| --- | --- |
| リポジトリ | `ikuosaito1989/neglegere-opendata` |
| 本番ブランチ | `main` |
| ルートディレクトリ | `/` |
| ビルドコマンド | `npm run check && npm run build` |
| デプロイコマンド | `npm run deploy` |
| ビルド環境変数 | `NODE_VERSION=24` |

`main` への push で Cloudflare がデジタル庁のデータを取得してビルド・デプロイします。取得・生成・検証が失敗した場合は公開済みのデータを維持します。

GitHub Actions の `Refresh open data` は毎月2日・12日・22日の朝5:23（日本時間）を目安に、デジタル庁のデータの更新日と生成データの内容を確認します。差分がある場合は README の更新情報をコミットして `main` に push します。地番2種類は全件照合後に本番のデータハッシュと比較し、内容が変わったWorkerだけを照合済みの生成物で自動デプロイします。`main` を選んで手動実行することもできます。

### 住居データの専用Worker

公開APIとSwaggerはすべて `https://opendata.neglegere.com` を使用します。ポータルWorkerは、住居・住居位置参照・地番・地番位置参照の既存APIパスをService Bindingsで対応するWorkerに転送します。各データの更新情報は `/v1/{データ名}/metadata` です。

同じリポジトリの `main` を、それぞれの Worker の Builds に接続します。日本全国の2種類を個別に生成し、47都道府県のCSVと全件照合したあとに公開します。

| Worker | ビルドコマンド | デプロイコマンド |
| --- | --- | --- |
| `neglegere-opendata-residences` | `npm run build:residences` | `npm run deploy:residences` |
| `neglegere-opendata-residences-position` | `npm run build:residences-position` | `npm run deploy:residences-position` |

各ビルドのルートは `/` です。Cloudflare Builds に `NODE_VERSION=24` と `RESIDENCE_BUILD_JOBS=4` を設定できます。GitHub Actions はポータル・住居2種類・地番2種類を全件照合し、生成した更新情報からREADMEを更新します。ポータルと住居2種類のデプロイはCloudflare側で行います。

## データの出典と利用条件

デジタル庁の[アドレス・ベース・レジストリ](https://dataset.address-br.digital.go.jp/)の都道府県・市区町村・町字マスター、町字マスター（フルセット）、都道府県・市区町村・町字マスター位置参照拡張、ABR町字・郵便番号変換表、住居表示の街区・住居マスターとその位置参照拡張を neglegere が加工して作成しています。全件 JSON にはすべての行とセルを保持し、コード指定では一致する行を元の順序で返します。[利用規約](https://www.digital.go.jp/policies/base_registry_address_tos)と[出典・更新情報](https://opendata.neglegere.com/v1/metadata)を参照してください。

### ページ容量の計測

公開APIは拡張子なしのURLを使用します。一覧・詳細・絞り込みは初回のリクエストからデータ行を返します。たとえば `/v1/annual-eu-trade?limit=100&offset=0` で先頭の行を取得できます。

Cloudflare版とDocker版の `/v1/*` は `limit`（1〜500、省略時100）と `offset`（0始まり、省略時0）に対応します。JSON応答は非圧縮で最大1 MiBです。続きがある場合は応答ヘッダー `X-Next-Offset` を次の `offset` に指定します。`offset` は取得対象全体での位置です。絞り込んだ場合は、条件に一致する行の先頭から数えます。単一項目が上限に収まらない場合はHTTP 422を返します。 対応クライアントにはCloudflareがgzipまたはBrotli、Docker版のNginxがgzipで配信します。1 MiBの上限は展開後のJSONに適用されます。

GitHub Actions の **Benchmark JSON pages** を手動実行すると、5 Worker の結果が各ジョブの Summary に表示されます。各 Worker は同じ公式CSVを再利用し、生成物を全件照合してから集計します。地番の2 Workerでは6 MiBと1 MiBを比較し、ほかのWorkerでは2 MiB・512 KiB・256 KiBも計測します。ローカルでは `python3 src/benchmark-pages.py build` を実行できます。住居データの計測は引数を `build:residences` または `build:residences-position` に変更します。


地番マスターと地番マスター位置参照拡張は、公式カタログの市区町村別CSVを使用します。全国データは市区町村コード順です。市区町村別データには原本の `lg_code` を指定し、`lg_code`・`machiaza_id`・`prc_id` で両データを突き合わせられます。配布元は市区町村によって異なるため、提供状況は各データのメタデータで確認できます。

| Worker | ビルド | デプロイ |
| --- | --- | --- |
| `neglegere-opendata-parcels` | `npm run build:parcels` | `npm run deploy:parcels` |
| `neglegere-opendata-parcels-position` | `npm run build:parcels-position` | `npm run deploy:parcels-position` |


### 法人番号データ

ポータルのビルドは国税庁の全国版Unicode CSVを取り込みます。法人番号の取り込みを省く場合は `ENABLE_CORPORATIONS=0` を指定します。

全国データは `/v1/corporations` です。取得した行の `corporateNumber` は、`/v1/corporations/1000012160153` のようにそのまま検索に使えます。法人番号CSVにヘッダーがないため、国税庁のデータ定義にある項目名を使用します。

ローカルで公式ZIPを使う場合は `CORPORATIONS_ZIP` にファイルパスを指定できます。

### 学校コード・肥料登録銘柄

| データセット | 全国データ | 原本の識別子 | 出典 |
| --- | --- | --- | --- |
| 学校コード | `/v1/schools` | `学校コード` | [文部科学省](https://www.mext.go.jp/b_menu/toukei/mext_01087.html) |
| 肥料登録銘柄 | `/v1/fertilizers` | `登録番号` | [農林水産省](https://fertilizer-search.maff.go.jp/FertilizerRegistrationSearch) |

全国データから取得した行の識別子を `/v1/schools/lookup/A101110000012` や `/v1/fertilizers/lookup/生第158号` に指定します（日本語はURLエンコード）。同じ登録番号に複数行がある場合は原本順で返します。各データセットの `metadata` で、公式CSVごとの列名、表題行、全国データ内の行範囲を確認できます。

### 医療機関・薬局情報

医療機関・薬局情報の全国データは `/v1/medical` です。厚生労働省の最新版に含まれる施設票、診療科・診療時間票、助産所、薬局のCSVを収録します。取得した行の `ID` を `/v1/medical/lookup/0111010000010` のように指定すると、同じIDを持つ全ての行を取得できます。 `/v1/medical/metadata` には各CSVの列名と行範囲があります。

### 指定緊急避難場所・指定避難所

国土地理院が公開する全国CSVを取り込みます。全国データは `/v1/emergency-evacuation-sites` と `/v1/designated-shelters` です。取得した行の `共通ID` を、それぞれの `/lookup/{共通ID}` にそのまま指定できます。

指定緊急避難場所の `/v1/emergency-evacuation-sites/disasters/1` は、原本で洪水に対応する行のデータです。災害種別は各ページのSwaggerで確認できます。

市町村が登録した情報で、未掲載や更新前の場合があります。最新の状況は市町村に確認してください。利用時は[国土地理院の利用上の注意](https://hinanmap.gsi.go.jp/index.html)を確認してください。

### 介護サービス事業所・通いの場

| データセット | 全国データ | 検索に使う原本の列 | 公式配布元 |
| --- | --- | --- | --- |
| 介護サービス事業所 | `/v1/care-providers` | `No`（介護保険事業所番号） | [厚生労働省](https://www.mhlw.go.jp/stf/kaigo-kouhyou_opendata.html) |
| 通いの場 | `/v1/community-gathering-places` | `市区町村コード` | [厚生労働省](https://www.mhlw.go.jp/stf/kayoinoba_opendata_00002.html) |

取得した行の値は `/v1/care-providers/lookup/0170101950`、`/v1/community-gathering-places/lookup/012033` のようにそのまま指定できます。元CSVごとの配布URLと行範囲は各データセットの `metadata` にあります。出典は厚生労働省「介護サービス情報公表システム」です。

### 教育・保育施設とオープンデータ取組済自治体

- [ここdeサーチの教育・保育施設](https://www.wam.go.jp/kokodesearch/ANN010100E00.do)の全国データは `/v1/childcare-facilities` です。認可・認可外の公式CSVを収録し、一覧に `事業所番号` と施設名などの主要項目を返します。詳細は `/v1/childcare-facilities/lookup?事業所番号=…` で取得でき、各行の `columns` と `values` が原本順に対応します。 `metadata` の `files` でファイル番号を引き、その `schema` と同じIDを `schemas` から探すと、重複も含めて原本順の列名を取得できます。 `事業所番号` による検索と、所在地・施設類型別のデータはSwaggerに記載しています。
- [デジタル庁のオープンデータ取組済自治体一覧](https://www.digital.go.jp/resources/data_local_governments)の全国データは `/v1/municipal-open-data` です。行に含まれる `団体コード` は `/v1/municipal-open-data/lookup/010006` のようにそのまま検索に使えます。

### 施設識別子（ISIL）

[国立国会図書館の施設識別子（ISIL）](https://www.ndl.go.jp/library/isil)は、公共図書館、その他の図書館等、博物館、公文書館、廃止・欠番の5つの公式CSVを収録します。全国データは `/v1/isil` で、行の `ISIL` を `/v1/isil/lookup/JP-1000001` のように指定できます。

### 日本標準職業分類

[e-Statの公式配布元](https://www.e-stat.go.jp/classifications/terms/20)から全分類のCSVを取得します。全国データは `/v1/occupation-classification` です。行の `分類コード` は `/v1/occupation-classification/lookup/011` のようにそのまま使えます。原本の表題は `/v1/occupation-classification/metadata` にあり、CSVの注記行も元の順序で収録しています。

### 日本標準商品分類・家計調査収支項目分類

e-Statの[日本標準商品分類](https://www.e-stat.go.jp/classifications/terms/30)と[家計調査収支項目分類](https://www.e-stat.go.jp/classifications/terms/70)の公開CSVを、neglegere がJSONに変換して提供します。全件データは `/v1/product-classification` と `/v1/household-income-expenditure-classification` です。原本の `分類コード` をそれぞれの `/lookup/{分類コード}` に指定すると、同じコードの行を元の順序で取得できます。CSVの表題はそれぞれの `metadata` にあります。

### 経済センサス産業分類・国民の祝日

[e-Statの経済センサス産業分類](https://www.e-stat.go.jp/classifications/terms/80)と[内閣府の国民の祝日](https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html)の公開CSVを、neglegere がJSONに変換して提供します。全件データは `/v1/economic-census-classification` と `/v1/national-holidays` です。原本の値を使って、`/v1/economic-census-classification/lookup/01` のように分類コードで検索できます。祝日の日付は `/v1/national-holidays/lookup/1955%2F1%2F1` のように指定します。

### 気象庁の全国気温・風速・降水量・積雪

[気象庁「最新の気象データ」のCSV](https://www.data.jma.go.jp/stats/data/mdrr/docs/csv_dl_readme.html)を neglegere がJSONに変換して提供します。全件データは最高気温 `/v1/weather-maximum-temperature`、最低気温 `/v1/weather-minimum-temperature`、最大風速 `/v1/weather-maximum-wind`、最大瞬間風速 `/v1/weather-maximum-wind-gust`、降水量全要素 `/v1/weather-precipitation`、日降水量 `/v1/weather-daily-precipitation`、降水量の詳細（1・3・6・12・24・48・72時間） `/v1/weather-{時間数}-hour-precipitation`、積雪の深さ `/v1/weather-snow-depth`、最深積雪 `/v1/weather-maximum-snow-depth`、降雪量（3・6・12・24・48・72時間） `/v1/weather-{時間数}-hour-snowfall` です。原本の `観測所番号` を各APIの `/lookup/{観測所番号}` に指定できます。各行の現在時刻欄は収録した気象データの時点です。日付を含む列名も原本どおりに収録します。リアルタイムの値は気象庁を参照してください。

### 国債金利情報

[財務省の国債金利情報](https://www.mof.go.jp/jgbs/reference/interest_rate/index.htm)から、1974年以降の公開CSVを neglegere がJSONに変換して提供します。全件データは `/v1/government-bond-interest-rates` です。原本の `基準日` をそのまま使い、`/v1/government-bond-interest-rates/lookup/S49.9.24` のように検索できます。原本の単位はパーセントです。

### 新型コロナウイルス感染症の集計

[厚生労働省の新型コロナウイルス感染症オープンデータ](https://www.mhlw.go.jp/stf/covid-19/open-data.html)の公開CSVを neglegere がJSONに変換して提供します。全件データは新規陽性者数 `/v1/covid-19-confirmed-cases`、累積死亡者数 `/v1/covid-19-cumulative-deaths`、入院治療等を要する者等の推移 `/v1/covid-19-inpatient-care`、重症者数 `/v1/covid-19-severe-cases` です。原本の `Date` は、たとえば `/v1/covid-19-confirmed-cases/lookup/2020%2F1%2F16` に指定できます。公開CSVの収録は2023年5月までです。

PCR検査実施人数の全件データは `/v1/covid-19-pcr-tested-persons`、検査機関の区分別の実施件数は `/v1/covid-19-pcr-test-counts` です。これら2件の原本の列名は `日付` です。たとえば `/v1/covid-19-pcr-tested-persons/lookup/2020%2F2%2F5` で検索できます。

### 雇用調整助成金・緊急小口資金等の特例貸付

[厚生労働省のオープンデータ](https://www.mhlw.go.jp/stf/covid-19/open-data.html)から、雇用調整助成金と緊急小口資金等の特例貸付の公開CSVを neglegere がJSONに変換して提供します。全件データは `/v1/employment-adjustment-subsidy` と `/v1/emergency-small-loans` です。原本の `日付` は期間を示す文字列です。たとえば `/v1/employment-adjustment-subsidy/lookup/4%2F18~4%2F24` で検索できます。

### 国際収支の推移（月次・四半期・暦年・年度）

[財務省「国際収支の推移」](https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpnet.htm)の月次・四半期・暦年・年度CSVを neglegere がJSONに変換して提供します。月次のデータは国際収支総括表 `/v1/monthly-balance-of-payments`、サービス収支 `/v1/monthly-balance-of-services`、第一次所得収支 `/v1/monthly-primary-income-balance`、金融収支 `/v1/monthly-financial-account` です。四半期のデータは国際収支総括表 `/v1/quarterly-balance-of-payments`、サービス収支 `/v1/quarterly-balance-of-services`、第一次所得収支 `/v1/quarterly-primary-income-balance`、金融収支 `/v1/quarterly-financial-account` です。暦年・半期のデータは国際収支総括表 `/v1/annual-balance-of-payments`、サービス収支 `/v1/annual-balance-of-services`、第一次所得収支 `/v1/annual-primary-income-balance`、金融収支 `/v1/annual-financial-account` です。年度・半期のデータは国際収支総括表 `/v1/fiscal-year-balance-of-payments`、サービス収支 `/v1/fiscal-year-balance-of-services`、第一次所得収支 `/v1/fiscal-year-primary-income-balance`、金融収支 `/v1/fiscal-year-financial-account` です。続きの `offset` を順に指定すると、見出しや注記も含めてCSVの全行を復元できます。各行は原本の列順の文字列配列です。

季節調整済みの国際収支推移は、四半期別の `/v1/quarterly-seasonally-adjusted-balance-of-payments` と月次の `/v1/monthly-seasonally-adjusted-balance-of-payments` から取得できます。

### 対外・対内直接投資

[財務省の対外・対内直接投資の時系列データ](https://www.mof.go.jp/policy/international_policy/reference/balance_of_payments/bpfdi.htm)を neglegere がJSONに変換して提供します。月次総括のデータは対外 `/v1/monthly-outward-direct-investment` と対内 `/v1/monthly-inward-direct-investment`、月次地域別のデータは対外 `/v1/monthly-outward-direct-investment-by-region` と対内 `/v1/monthly-inward-direct-investment-by-region` です。各行は、見出し・注記・空欄を含めた原本の列順の文字列配列です。

財務省の直接投資の四半期別データは対外 `/v1/quarterly-outward-direct-investment` と対内 `/v1/quarterly-inward-direct-investment`、暦年別データは対外 `/v1/annual-outward-direct-investment` と対内 `/v1/annual-inward-direct-investment` から取得できます。

年度別データは対外 `/v1/fiscal-year-outward-direct-investment` と対内 `/v1/fiscal-year-inward-direct-investment` から取得できます。

### 平均気温偏差

気象庁の日本・世界の平均気温偏差を、年別（`/v1/japan-annual-temperature-anomaly`、`/v1/global-annual-temperature-anomaly`）と月別（`/v1/japan-monthly-temperature-anomaly`、`/v1/global-monthly-temperature-anomaly`）で公開します。基準値は1991〜2020年の平均です。各データセットの `/lookup/{年}` にCSVの年を指定できます。

季節平均気温偏差は日本 `/v1/japan-seasonal-temperature-anomaly` と世界 `/v1/global-seasonal-temperature-anomaly`、年平均降水量偏差は日本 `/v1/japan-annual-precipitation-anomaly` と世界 `/v1/global-annual-precipitation-anomaly` で取得できます。各データセットの `/lookup/{年}` に原本の年を指定できます。

### 天候の状況と貿易統計

気象庁の地点別集計は次のデータから取得できます。各データセットの `/lookup/{観測所番号}` に原本の観測所番号を指定できます。

- 期間平均気温 `/v1/weather-period-average-temperature`
- 期間合計降水量 `/v1/weather-period-total-precipitation`
- 期間合計日照時間 `/v1/weather-period-total-sunshine`
- 期間合計降雪量 `/v1/weather-period-total-snowfall`

財務省税関の時系列は以下のデータから取得できます。

- 世界向け輸出入額（年別） `/v1/annual-world-trade`
- 世界向け輸出入額（月別） `/v1/monthly-world-trade`
- アジアとの輸出入額（年別） `/v1/annual-asia-trade`
- アジアとの輸出入額（月別） `/v1/monthly-asia-trade`
- 輸出の貿易取引通貨別比率 `/v1/export-currency-share`
- 輸入の貿易取引通貨別比率 `/v1/import-currency-share`

相手地域別の輸出入額は、日本全国の税関で集計した貿易統計です。以下の相手地域の年別・月別データを公開します。 [税関の公式配布元](https://www.customs.go.jp/toukei/suii/html/time.htm)

| 相手地域 | 年別のデータ | 月別のデータ |
|---|---|---|
| 大洋州 | `/v1/annual-oceania-trade` | `/v1/monthly-oceania-trade` |
| 北米 | `/v1/annual-north-america-trade` | `/v1/monthly-north-america-trade` |
| 中南米 | `/v1/annual-latin-america-trade` | `/v1/monthly-latin-america-trade` |
| 西欧 | `/v1/annual-western-europe-trade` | `/v1/monthly-western-europe-trade` |
| アフリカ | `/v1/annual-africa-trade` | `/v1/monthly-africa-trade` |
| 中東欧・ロシア等 | `/v1/annual-central-eastern-europe-russia-trade` | `/v1/monthly-central-eastern-europe-russia-trade` |
| 中東 | `/v1/annual-middle-east-trade` | `/v1/monthly-middle-east-trade` |
| 特殊地域 | `/v1/annual-special-area-trade` | `/v1/monthly-special-area-trade` |
| EU | `/v1/annual-eu-trade` | `/v1/monthly-eu-trade` |
| ASEAN | `/v1/annual-asean-trade` | `/v1/monthly-asean-trade` |


- 国土交通省の手ぶら観光カウンター情報は `/v1/hands-free-travel-counters` で取得できます。詳細は原本の `カウンターID` を使います。[公式CSV配布ページ](https://www.mlit.go.jp/seisakutokatsu/freight/seisakutokatsu_freight_tk1_000141.html)
- 環境省の再生可能エネルギー導入ポテンシャルは `/v1/renewable-energy-potential` で取得できます。一覧の原本キー `市町村CD` を詳細取得に使用します。[公式CSV配布ページ](https://repos.env.go.jp/web/data/mounted_data#anchor-2)
- 環境省の自治体再エネ情報カルテは `/v1/municipal-renewable-energy` で取得できます。詳細は一覧にある原本の5桁の `市町村コード` を使います。[公式CSV配布ページ](https://repos.env.go.jp/web/data/mounted_data#anchor-4)


国税庁「[酒のしおり](https://www.nta.go.jp/taxes/sake/shiori-gaikyo/shiori/01.htm)」から、各版の該当するXLSXで公開されている表を収録します。見出し・注記・空欄も含むセル配列を返し、版ごとの取得位置と原本URLは各APIの `/metadata` に掲載します。

- 酒類課税数量の推移表（国税局・税関合計）: `/v1/liquor-taxable-volumes`
- 特定名称酒のタイプ別課税移出数量の推移表（国税局分）: `/v1/special-designation-sake-taxable-volumes`
- 酒税課税額の推移表（国税局・税関合計）: `/v1/liquor-tax-amounts`

環境省の公害健康被害補償制度の現存被認定者数は `/v1/pollution-compensation-certified-patients` で取得できます。一覧の `全国地方公共団体コード` を詳細取得に指定します。[公式配布元](https://data.e-gov.go.jp/data/dataset/bc543687-e1d5-4461-8776-5dd971cee55b)

環境省の環境放射線モニタリングの日別集計は `/v1/environmental-radiation-daily-summary` で取得できます。直近7日の日別CSVを収録し、日付と列見出しもセル配列に含めます。[公式配布元](https://data.e-gov.go.jp/data/dataset/env_20140904_0079)

追加の全国データは、各APIの `/metadata` から原本と全件JSONを確認できます。

| 出典 | データ | API |
| --- | --- | --- |
| 気象庁 | 日本沿岸の年平均海面水位偏差 | `/v1/japan-sea-level-anomalies` |
| 気象庁 | 沿岸13地点の年平均海面水位偏差（地盤変動補正後） | `/v1/coastal-station-sea-level-anomalies` |
| 総務省（e-Stat） | 疾病分類、死因分類 | `/v1/disease-classification`、`/v1/cause-of-death-classification` |
| 財務省税関 | 主要商品別・年別の世界向け輸出額と世界からの輸入額 | `/v1/annual-world-exports-by-commodity`、`/v1/annual-world-imports-by-commodity` |
| 国税庁 | 国税局分の酒類課税数量と酒税課税額の推移表（公開XLSX版） | `/v1/liquor-domestic-taxable-volumes`、`/v1/liquor-domestic-tax-amounts` |

沿岸13地点の海面水位は `Year`、疾病分類・死因分類は `分類コード` を一覧からそのまま詳細取得に指定できます。その他の表は、見出しや注記を含む元の順序のセル配列を返します。

次の時系列データも、各APIの `/metadata` から原本と全件JSONにアクセスできます。

| 出典 | データ | API |
| --- | --- | --- |
| 内閣府 | 景気動向指数の先行系列・一致系列 | `/v1/leading-business-cycle-series`、`/v1/coincident-business-cycle-series` |
| 財務省 | 外国為替平衡操作の実施状況 | `/v1/foreign-exchange-interventions` |
| 財務省税関 | 主要商品別・月別の世界向け輸出額と世界からの輸入額 | `/v1/monthly-world-exports-by-commodity`、`/v1/monthly-world-imports-by-commodity` |
| 国税庁 | 酒類販売（消費）数量、特定名称酒のタイプ別製成数量（公開XLSX版） | `/v1/liquor-sales-volumes`、`/v1/special-designation-sake-production` |
| 気象庁 | 沿岸13地点の年平均海面水位偏差（補正前）、世界の年平均海面水温偏差 | `/v1/coastal-station-unadjusted-sea-level-anomalies`、`/v1/global-sea-surface-temperature-anomalies` |

補正前の沿岸海面水位は、一覧にある `Year` をそのまま詳細取得に指定できます。世界の海面水温偏差は、公式テキストの各行を1セルの配列として返します。
