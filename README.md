# neglegere opendata

日本の行政オープンデータを、登録や API キーなしで取得できる JSON API です。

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
