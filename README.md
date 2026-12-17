# Hacker news Hot Trends (`hnmc`)

**Hacker News API × Gemini API × microCMS × Astro × Cloudflare** で構築した、完全無料で運用できる半自動テックニュース・キュレーションメディア基盤です。

毎朝 Hacker News の注目記事からスコア上位 3 件を厳選して日本語要約を生成し、microCMS に「下書き」として自動入稿します。同時に Discord Bot からボタン付き通知を飛ばすことで、Discord アプリ内のモーダル入力だけで「ひとこと」を添えて即公開＆サイト再ビルドまで完結します。

* **公開サイト**: https://hnmc.blacpans.net

---

## システム構成

```mermaid
flowchart TD
    CronWorker["⏰ Cloudflare Workers<br/>(Cron Triggers: 毎朝8:00 JST)"] -->|workflow_dispatch| GHA["⚡ GitHub Actions<br/>(batch/ 実行)"]
    GHA -->|1. 上位記事取得| HN["🔥 Hacker News API"]
    GHA -->|2. OGP/概要取得| Web["🌐 元記事 Webサイト"]
    GHA -->|3. 翻訳 & 3行要約| Gemini["🤖 Gemini API<br/>(Structured Outputs)"]
    GHA -->|4. 重複排除 & draft入稿| MicroCMS[("📦 microCMS<br/>[news API]")]
    GHA -->|5. ボタン付き通知| Discord["💬 Discord Bot<br/>(ボタン + モーダル入力)"]
    Discord -->|ひとこと送信| CFInteraction["⚡ Cloudflare Workers<br/>(Interactions + Ed25519検証)"]
    CFInteraction -->|PATCH コメント & 公開| MicroCMS
    CFInteraction -->|Deploy Hook 発火| CF["🚀 Cloudflare Pages<br/>(Astro SSG)"]
```

---

## ディレクトリ構成

| ディレクトリ | 役割 | 主な技術スタック |
|---|---|---|
| [`batch/`](./batch) | 記事収集・AI要約・microCMS入稿・Discord通知 | TypeScript (`tsx`), `neverthrow`, `Zod`, Vitest |
| [`web/`](./web) | 公開用 Web サイト（ダークモードUI / 日付別 / 10日ページネーション） | Astro (SSG), `microcms-js-sdk`, `neverthrow`, `Zod` |
| [`worker/`](./worker) | 毎朝 8:00 JST の Cron トリガー ＆ Discord Interactions エンドポイント | Cloudflare Workers, Wrangler, `neverthrow`, `Zod` |
| [`docs/`](./docs) | アーキテクチャ設計書・開発ロードマップ | Mermaid |

---

## セットアップ手順（本番環境構築ガイド）

このリポジトリをフォーク・クローンして自分の環境で動かすための詳細手順です。すべてのサービスを無料枠で構築できます。

### 前提条件
* Node.js v24 以上 / npm
* 各種アカウント：microCMS、Google AI Studio、Discord（管理可能なサーバー）、GitHub、Cloudflare

---

### Step 1: microCMS のセットアップ

1. microCMS で新規サービス（Hobby プラン）を作成し、サービスドメイン（`https://〇〇.microcms.io` の `〇〇` 部分）を控えます。
2. リスト形式の API（エンドポイント名：`news`）を作成し、以下のフィールドを設定します。

| フィールドID | 表示名 | 種類 | 必須 | 備考 |
|---|---|---|:---:|---|
| `hnId` | Hacker News ID | テキストフィールド | ○ | 重複入稿防止キー |
| `title` | 原題タイトル | テキストフィールド | ○ | 英語原文タイトル |
| `jaTitle` | 日本語タイトル | テキストフィールド | ○ | Gemini による翻訳タイトル |
| `aiSummary` | AI要約 | テキストエリア | ○ | Gemini による3行要約 |
| `url` | 記事URL | テキストフィールド | ○ | 元記事 URL |
| `score` | スコア | 数字 | ○ | 取得時点のポイント |
| `comment` | ひとこと | テキストエリア | × | 公開前に管理人が書き込むコメント |

3. **サービス設定 > APIキー** から、用途別に 2 つの API キーを用意します（Hobby プランの上限 2 個を活用）。
   * **1個目（フロントエンド用）**: コンテンツ API の **`GET`** のみ許可
   * **2個目（バッチ & Worker 共用）**: コンテンツ API の **`GET` / `POST` / `PATCH`** ＋ マネジメント API タブの **「コンテンツの公開状態を変更」** を許可

---

### Step 2: Google Gemini API キーの発行

1. [Google AI Studio](https://aistudio.google.com/) にアクセスし、**「Get API key」** ➔ **「Create API key」** をクリックします。
2. 無料枠（Free Tier）で利用するため、**請求先（Billing）が紐づいていない新規プロジェクト** を選択してキーを発行します（`GEMINI_API_KEY`）。

---

### Step 3: Discord Bot & 通知チャンネルの準備

1. [Discord Developer Portal](https://discord.com/developers/applications) で **New Application** を作成します。
2. **General Information** にある **Public Key** を控えます（`DISCORD_PUBLIC_KEY`）。
3. **Bot** メニューの **Reset Token** から Bot トークンを発行して控えます（`DISCORD_BOT_TOKEN`）。
4. **OAuth2 > URL Generator** で以下の設定を行い、生成された URL をブラウザで開いて自分のサーバーに招待します。
   * **Scopes**: `bot`
   * **Integration Type**: **サーバーインストール（Guild Install）**（※ユーザーインストールでは動作しません）
   * **Bot Permissions**: `チャンネルを表示（View Channels）`、`メッセージを送信（Send Messages）`、`リンクを埋め込み（Embed Links）`
5. 通知を受け取りたいチャンネルを用意します（プライベートチャンネルの場合はチャンネル権限に Bot を追加）。
   * チャンネルのリンク URL（`https://discord.com/channels/{serverId}/{channelId}`）の末尾の数字を控えます（`DISCORD_CHANNEL_ID`）。
   * チャンネル設定 > **連携サービス > ウェブフック** からエラー通知用の Webhook URL を発行して控えます（`DISCORD_WEBHOOK_URL`）。

---

### Step 4: GitHub Actions & Secrets 設定

1. GitHub リポジトリの **Settings > Environments** から **`PROD`** 環境を作成し、以下の **Environment secrets** を登録します。
   * `MICROCMS_SERVICE_DOMAIN`: microCMS のサービスドメイン
   * `MICROCMS_API_KEY`: Step 1 で作成した **2個目** の API キー
   * `GEMINI_API_KEY`: Step 2 で発行した Gemini API キー
   * `DISCORD_WEBHOOK_URL`: Step 3 で発行した Webhook URL
   * `DISCORD_BOT_TOKEN`: Step 3 で発行した Bot トークン
   * `DISCORD_CHANNEL_ID`: Step 3 で控えたチャンネル ID
   * `GEMINI_MODEL`（任意）: 使用するモデル名（未設定時は `gemini-flash-lite-latest`）
2. Cron Worker から GitHub Actions を期限切れゼロで起動するため、個人用の **GitHub App** を作成します。
   * GitHub の **Settings > Developer settings > GitHub Apps > New GitHub App** を開きます。
   * **GitHub App name**: 任意の一意な名前（例：`hnmc-cron-dispatcher`）
   * **Homepage URL**: 公開サイト URL（例：`https://hnmc.blacpans.net`）
   * **Webhook**: `Active` のチェックを外します。
   * **Repository permissions > Actions**: **`Read and write`** を選択し、**Where can this GitHub App be installed?** は **`Only on this account`** にして作成します。
   * 作成後、画面上の **App ID** を控え（`GITHUB_APP_ID`）、**Private keys > Generate a private key** から `.pem` ファイルをダウンロードします（`GITHUB_APP_PRIVATE_KEY`）。
   * 左メニュー **Install App** から `Only select repositories` ➔ 対象リポジトリのみ選択してインストールし、遷移先 URL（`.../installations/数字`）末尾の数字を控えます（`GITHUB_APP_INSTALLATION_ID`）。

---

### Step 5: Cloudflare Pages のデプロイ & Deploy Hook 作成

1. Cloudflare ダッシュボードで **Workers & Pages > Create > Pages > Connect to Git** からリポジトリを接続します。
2. ビルド設定を以下のように入力します。
   * **Root directory**: `web`
   * **Build command**: `npm run build`
   * **Build output directory**: `dist`
3. **Environment variables（Production）** に以下を設定してデプロイします。
   * `MICROCMS_SERVICE_DOMAIN`: microCMS のサービスドメイン
   * `MICROCMS_API_KEY`: Step 1 で作成した **1個目（`GET` 専用）** の API キー
4. デプロイ完了後、**Settings > Builds & deployments > Deploy hooks** から Deploy Hook（対象ブランチ：`main`）を作成し、URL を控えます（`CLOUDFLARE_DEPLOY_HOOK_URL`）。
   * （任意）microCMS 管理画面の「API設定 > Webhook」にも同じ URL を登録（「コンテンツの公開」のみチェック）しておくと、管理画面からの手動公開時にも自動ビルドが走ります。

---

### Step 6: Cloudflare Workers のデプロイ & Endpoint 登録

1. [`worker/wrangler.toml`](./worker/wrangler.toml) の `GITHUB_OWNER` と `GITHUB_REPO` を自分のアカウント・リポジトリ名に書き換えます。
2. `worker/` ディレクトリで依存関係をインストールし、ログイン＆デプロイを実行します。
   ```bash
   cd worker
   npm install
   npx wrangler login
   npx wrangler deploy
   ```
3. Worker 用の Secrets を順番に登録します。
   ```bash
   npx wrangler secret put GITHUB_APP_ID
   npx wrangler secret put GITHUB_APP_INSTALLATION_ID
   npx wrangler secret put GITHUB_APP_PRIVATE_KEY < ~/Downloads/ダウンロードしたファイル名.pem
   npx wrangler secret put DISCORD_WEBHOOK_URL
   npx wrangler secret put DISCORD_PUBLIC_KEY
   npx wrangler secret put MICROCMS_SERVICE_DOMAIN
   npx wrangler secret put MICROCMS_API_KEY             # Step 1 の 2個目のキー
   npx wrangler secret put MICROCMS_MANAGEMENT_API_KEY  # Step 1 の 2個目のキーと同じ値
   npx wrangler secret put CLOUDFLARE_DEPLOY_HOOK_URL   # Step 5 の Deploy Hook URL
   ```
4. `npx wrangler deploy` 実行時に出力された Worker の URL（例：`https://hnmc-cron-trigger.〇〇.workers.dev`）をコピーし、Discord Developer Portal の **General Information > Interactions Endpoint URL** に貼り付けて **Save Changes** をクリックします（Ed25519 署名検証が通れば保存完了です）。

これでセットアップ完了です！GitHub Actions タブから **Sync Hacker News to microCMS** を手動実行すると、Discord にボタン付きの記事通知が届くようになります。

---

## ローカル開発 & テスト

### 1. バッチ処理 (`batch/`)
```bash
cd batch
cp .env.example .env  # 各 API キーを設定
npm install
npm run typecheck
npm test
npm run dev
```

### 2. フロントエンド (`web/`)
```bash
cd web
cp .env.example .env  # microCMS の GET 専用 API キーを設定
npm install
npm run typecheck
npm test
npm run dev
```

### 3. Cron & Interaction Worker (`worker/`)
```bash
cd worker
cp .dev.vars.example .dev.vars  # 各種キーを設定
npm install
npm run typecheck
npm test
npm run dev
```

---

## 関連ドキュメント
* [システム全体アーキテクチャ設計書](./docs/architecture.md)
* [開発ロードマップ](./docs/roadmap.md)
