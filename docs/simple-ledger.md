# 時間の通帳

スマホでは、未記帳の利用を選び、科目・割合・任意コメントを確認して記帳します。帳簿は日付順の通帳型で、各行を開くと配分とコメントを表示します。配分は利用目的についての本人確認済みの仮説であり、科目別時間の実測ではありません。

Chrome拡張 v0.6.0 は ChatGPT を対象にします。初回にスマホで参加コードを入力し、PCのQRを承認すると自動記録を開始します。最前面で表示中の時間を計測し、フォーカスを失うと停止、30秒以内の復帰なら再開します。30秒以上の離席・明示的な区切りで記録を確定し、別ウィンドウにQRを表示します。5分間無操作でも停止します。Chromeの省電力・アラーム遅延により案内表示は遅れる場合があります。会話はDOM上で確認できた最大20発言の部分取得で、取得できない場合も時間を保持します。

## 本番設定

公開先は rintaro-chujos-projects/accounting-of-ai。秘密はVercelのProject Settings → Environment Variablesで設定します。

- `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`: 専用RedisのREST接続情報。
- `RESEARCH_PARTICIPANT_CODES_SHA256`: `{"participant01":"参加コードのSHA256値"}` というJSON。参加コードは20文字以上のランダム値。本人へ安全に渡し、リポジトリへ保存しない。
- `RESEARCH_QUOTA_NAMESPACE`: `thought-ledger-202612` など、研究ごとに固定した名前。
- `RESEARCH_GEMINI_API_KEY`: 運営者のGeminiキー。
- `RESEARCH_GEMINI_MODEL`: キーで利用可能なモデル名。
- `RESEARCH_GEMINI_API_METHOD`: `generate-content` または `interactions`。
- `RESEARCH_PARTICIPANT_LIMIT` / `RESEARCH_GLOBAL_LIMIT`: 正の整数。累積分析回数の上限（例: 200 / 2000）。失敗後の再試行も1回として計上します。名前空間を変えるまで自動リセットしません。

Redisと参加コードがあれば手動記帳が利用可能です。Gemini設定が揃うとAI配分案が利用できます。いずれも未設定の場合は設定待ちを表示し、実保存に見せかけたメモリ保存には切り替えません。`?demo=1` は架空データだけを使う操作デモです。

Vercel MarketplaceのRedisが `KV_REST_API_URL` / `KV_REST_API_TOKEN` という名前を生成する場合は、アプリはその変数名も自動的に使用します。研究の本文保存用として専用DBを使用してください。

## 保存形式と旧データ

Redis内に `{ledger-v2:<namespace>}` の独立名前空間を追加します。既存の研究用クォータやブラウザの帳簿は変更しません。新規DBなのでSQL DDLは不要です。参加者ごとの記録集合はschemaVersion=2で保存し、CASにより同時更新を検出・再試行します。記録更新はversion一致を必須にします。

1記録は元イベントID、実測秒数、日時、会話の部分取得、配分案と根拠、確定配分、本人コメント、更新versionを保持します。時間は整数秒のまま保存し、配分の端数は最大剰余法で調整して合計秒数を保持します。記録の削除では集計から除外し、会話・本人コメント・AI提案を削除します。再送の重複防止用ID・指紋と時間等の最小メタデータは残ります。

設定→データとAI分析→旧記録を移す、から同じブラウザにある週次v1データを本人確認後にサーバーへコピーできます。1科目の記録は100%として移し、本文非保存だった記録から本文を復元・送信しません。再実行は同じIDで重複を防ぎます。別オリジンのlocalStorageにはアクセスできません。旧月次帳簿は `?legacy=1` で引き続き開けます。

セッションは90日、初回連携QRは10分、受取QRは15分です。受取QRに会話やログイントークンは含めず、連携した参加者のログインを要求します。拡張の認証ではその端末から取得した記録だけを参照できます。ブラウザ用セッションは端末のlocalStorageに保存します。

1参加者につき最大2000記録、JSON合計8MB。上限到達時はエラーとし既存記録を上書きしません。記録の保存・再試行失敗は拡張内に保持します。

## 開発・検証

`pnpm build` / `pnpm start`。APIは `/api/ledger/rpc`。開発サーバーはViteから同APIへプロキシします。

`LEDGER_DEVELOPMENT_MEMORY=true` を非本番・非Vercel環境だけで指定すると、テスト用メモリストアを使えます。サーバー再起動で消えます。実際の個人データを入れないでください。

拡張の配布ZIPは `python3 scripts/package-extension.py` で生成します。QRライブラリはqrcode 1.5.4 (MIT)のブラウザバンドルです。以前のpopup/tracker/bridgeは旧画面向け互換コードとして残りますが、現行manifestの記録経路はsimpleBackground/simpleContentです。

本番デプロイ前に、単体テスト（Tokyo/Los Angeles）、型検査、本番ビルド、拡張ZIP検査を行います。実際のChatGPTページのDOM・拡張のChrome実機・Gemini実接続は別途検証が必要です。
