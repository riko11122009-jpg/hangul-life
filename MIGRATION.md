# HANGUL LIFE 移転メモ（2026-12-22 Render帯域停止を受けて）

## 状況
- Render無料枠の帯域5GB/月を使い切り、ワークスペースが停止されサイトが開けない。
- 課金・カード登録はしない（できない）。
- 掲示板・ログイン・ランキング・利用者数・プッシュ購読はすべて Cloudflare D1
  （+KVスナップショット）にあり、サーバーはREST APIで読むだけ。
  **どのホストへ移っても、同じ環境変数を入れるだけでデータはそのまま使える。
  データ移行は不要で、消えるものもない。**

## 移転先候補（2026-12-22調査、無料・カードなし）
| 候補 | 無料枠 | 判定 |
|---|---|---|
| **Railway Free** | $5/月の利用枠（毎月リセット）、カード不要、1プロジェクト3サービス、各1vCPU/0.5GB RAM、アイドル5〜10分でスリープ（アクセスで起床）、egress $0.05/GB、静的サイトは帯域無制限 | **本命（即時復旧）**。server.mjsをそのままDockerで動かせる。新規は30日トライアル$5（常時起動・1GB）も付く |
| Cloudflare Workers + Static Assets | 静的ファイルは帯域・リクエスト無制限、動的は10万リクエスト/日（アカウント全体で共有、既存Workerと合算）、CPU 10ms/リクエスト、カード不要、D1/KVは同一アカウントでネイティブ接続 | **本命（恒久）**。ただしserver.mjsの移植が必要（下記フェーズ2）。静的だけでも先に置けば帯域問題は消える |
| Vercel Hobby | 100GB転送/月、関数100万回/月、Active CPU 4時間/月、カード不要、非商用のみ | 次点。サーバーレス化が必要で、常駐メモリ前提の掲示板キャッシュ・presence・タイマー設計と相性が悪い。CPU 4時間が壁 |
| Back4app Containers | 0.25CPU/256MB、転送100GB/月、カード不要、Docker可 | 予備。256MBはやや狭く、無料コンテナの稼働ルールが公式に明記されていない（60分で止まるという情報もあり） |
| Suga Free | 0.1vCPU/256MiB、カード不要、CDN付き | 予備。帯域は5Mbit/s制限で、同時700人には細い |
| Netlify Free | 300クレジット/月（帯域換算で約15GB） | 不可。Renderの5GBよりはマシだが今の流量では数日で尽きる |
| Koyeb | 新規無料枠は2026-02に終了、カード+$29ホールド必須 | 不可 |
| Fly.io / Northflank | カード必須 | 不可 |
| Deno Deploy | 100万リクエスト/月、egress 20GiB/月、カード不要 | 不可寄り。2027-04終了予定が発表済みで、egressも今の流量では不足 |

流量の目安: 2026-12-22は今日67,700人・同時約700人。Renderの5GBは約1.5日で尽きた
（≒3GB/日）。Railwayで全部入りコンテナのままだとegressだけで約$0.15/日、
RAM常駐（〜0.3GB想定で約$3/月）と合わせて$5枠は2〜3週間程度持つ見込み。
その間にフェーズ2（Cloudflare）へ移すのが安全。

## フェーズ1: Railwayへ即時移転（コード変更なしで動く形にした）
用意済み: `Dockerfile`（スリム化済み）/ `.dockerignore` / `railway.toml`。
サーバー側Whisperフォールバック（@huggingface/transformers）は
optionalDependencies化しDockerイメージに入れない（通常の発音採点は端末内AIで
影響なし。フォールバックボタンは503で優しく失敗する）。

手順（親／ブラウザ担当）:
1. GitHubへ今回の変更（Dockerfile, .dockerignore, railway.toml, package.json,
   server.mjs, public/app.js, public/index.html, MIGRATION.md）をコミット。
   ※歌詞テストプレイは特別リンク限定のまま、ASTROは全体追加のまま。
2. railway.com でGitHubアカウントでサインアップ（カード不要）。
   New Project → Deploy from GitHub repo → riko11122009-jpg/hangul-life。
   railway.tomlによりDockerfileビルドになる。
3. サービスの Variables に、Renderの hangul-life に入っている環境変数を
   そのままコピーする（値はここに書かない）:
   - CLOUDFLARE_ACCOUNT_ID
   - CLOUDFLARE_D1_DATABASE_ID
   - CLOUDFLARE_API_TOKEN
   - CLOUDFLARE_KV_NAMESPACE_ID（Renderにあれば）
   - VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / PUSH_SEND_SECRET（あれば）
   - VAPID_SUBJECT は新しいURL（https://<新ドメイン>）に更新
   - PORT はRailwayが自動注入するので入れない
4. Settings → Networking → Generate Domain で公開URLを発行。
5. 新URLで確認: ホーム表示、掲示板に既存投稿が出る、ランキング、
   ログイン、推しの曲、?preview=lyrics のテストボタン、ASTROが推し一覧に出る。
6. 新URLをりこへ渡し、X等の告知リンク差し替えを案内する。
   （旧Render URLは帯域リセットまで停止のまま。戻す必要はない）

注意:
- Freeプランはアイドルでスリープするが、今の流量ではほぼ起きっぱなし。
  深夜に寝ても次アクセスで起きる（数秒〜数十秒）。
- $5枠の消費はRailwayのUsage画面で確認できる。尽きると翌サイクルまで止まるので、
  フェーズ2をそれまでに終えること。
- プッシュ通知の購読は旧ドメインに紐づくため、新ドメインでは再購読が必要
  （D1の購読データ自体は消さない）。

## フェーズ2: Cloudflareへ恒久移転（帯域無制限）
- 静的ファイル（public/ 67MB・画像407枚）は Workers Static Assets へ。
  帯域もリクエストも無制限・無料なので、今回のような停止は起きない。
- APIはWorkerへ移植し、D1/KVはバインディングで同じDBをそのまま使う。
  壁は動的10万リクエスト/日（アカウント共有。K-POP RANDOM TALKのWorker分も合算）。
  現在のAPI呼び出しはホーム表示だけで visit + board preview 等が走り、
  67,700人/日ではそのままでは超える。移植時に必須の削減:
  - ホーム用APIを1本に統合（visit+stats+board preview+ranking概要）
  - presence pingは今回240秒間隔へ緩和済み。さらに「初回のみ＋行動時」へ
  - TTS・ニュース・翻訳はキャッシュ前提でも回数が読めないため、
    Railway側コンテナに残すか、回数を見て分離する
  - 上限到達時も静的サイト（レッスン等）は開き続ける設計にする
- msedge-tts（選択声）とweb-pushはWorkerでそのまま動かないため、
  Edge TTSプロトコルの直接実装か、声まわりだけ別ホストに残す判断が要る。
- サーバー側WhisperフォールバックはWorkerでは不可（端末内AIが本命なので廃止可）。

## 今回入れた帯域・回数削減（v20261222-66）
- presence ping 90秒→240秒、オンライン判定窓 3分→5分
- 掲示板APIの既定取得 100件→50件（最大も50件）
- ランキング自動更新 30秒→60秒
- Dockerfileスリム化（transformers除外、src類・preview類をイメージ外へ）
