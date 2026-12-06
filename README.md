# 思考会計 — 時間の通帳

スマホ用WebアプリとChrome拡張で、AIを使った時間を科目別に記帳します。新しい画面が標準表示です。

- ChatGPTの最前面での利用を自動記録。タブを離れると停止し、30秒後にQRでスマホへ案内。
- スマホでGeminiの配分案を確認し、複数科目・割合・コメントを確定して記帳。
- 日付順の通帳、月内累計、記録修正、週の振り返り。保存先は運営側のRedis。
- Geminiキーは運営者がサーバーに設定。利用者は初回の参加コードとPC連携のみ。

本番: https://accounting-of-ai.vercel.app/accounting-of-AI/

操作デモ: https://accounting-of-ai.vercel.app/accounting-of-AI/?demo=1 （架空データ・ブラウザ内保存）

[本番設定・データ形式・旧データ移行](docs/simple-ledger.md) / [Chrome拡張の導入](chrome-extension/README.md)

旧画面は `?legacy=1` で開けます。旧データは削除しません。週次v1の記録は新画面の「設定 → データとAI分析」から確認後にコピーできます。

## 旧画面の構成と既存API

AIとの会話を思考レシートにし、自分とAIの関係を帳簿・決算として振り返るReactアプリです。

本番: https://accounting-of-ai-git-feature-research-mvp-accounting-of-ai.vercel.app/accounting-of-AI/

旧公開版（以前の帳簿）: https://createdesigne.github.io/accounting-of-AI/

公開先が変わるとブラウザ内の帳簿は別になります。以前の帳簿は旧公開版に残ります。

## 全体の構造

```text
ChatGPT / Claude / Gemini の会話ページ
  → Chrome拡張（表示中の会話を取り込む）
  → Reactの画面（レシート候補を確認・修正）
  → レシートを発行 → 帳簿に保存 → 期間別に集計
                            └ 保存先は利用者のブラウザ内 localStorage

文章を整えるときだけ:
  利用者がAI設定に自分のキーを入力
  → 選んだ文章と編集依頼を送信
  → VercelのNode.js Function（中継API） → Google Gemini
  → 生成候補を確認 → 利用者が反映

週次会話を研究用に分析するときだけ:
  Chrome拡張の会話と確定済み実測時間を本人が対応確認
  → 週次活動・思考レシートとして保存（AIAS課題設定は任意）
  → fullで保存した会話ごとに本人が外部送信へ明示同意
  → `/api/ai/analyze-weekly` → Google Gemini
  → 根拠付き構造化候補を確認 → 本人の修正値を別保存
  → 週次仕訳・決算・本人の振り返り
```

画面は `src/App.tsx`、会話取り込みは `chrome-extension/`、キー設定は `src/AiSettings.tsx`、文章編集は `src/AiWritingPanel.tsx`、通信は `src/aiClient.ts` と `server/` が担当します。Viteは開発・ビルドに使い、公開時は生成された `dist/` を配信します。

会話からの最初の候補作成・集計は既存のブラウザ側ロジックです。Geminiの文章編集と週次構造化分析は別エンドポイントです。週次分析はAIASを参考にした研究独自の会話内行動分析で、AIAS公式評価や利用者の一般的な能力評価ではありません。分析候補は利用時間・仕訳・決算へ自動反映しません。Chrome拡張はキーを扱いません。

APIキーを環境変数へ入れる必要はありません。画面上部の歯車「AI設定」で入力します。設定だけではGoogleへ送信せず、文章編集の送信ボタン、または週次活動ごとの同意チェック後に分析ボタンを押したときだけ接続します。

## 動かす

Node.js 22以降とpnpm 9を使います。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

`http://127.0.0.1:8787/accounting-of-AI/` を開き、AI設定で自分のキーと利用可能なモデルを入力します。キーはブラウザのメモリにだけ置き、再読み込み・タブを閉じる操作で消えます。削除ボタンでも消せます。帳簿の保存内容は削除しません。

開発時は別々のターミナルで `pnpm ai:server` と `pnpm dev` を実行します。

研究用worktreeでは、既存の5173番と競合しないよう `pnpm dev -- --port 5174` で起動します。Chrome拡張v0.5.1の送信先「研究用ローカル（5174）」を選び、会話と確定済み利用時間を送った後、週次画面の「拡張連携」で対応を本人が確定します。計測中に会話を送るとセッションIDが候補絞り込みに使われますが、アプリは日付や題名から推測して時間を割り振らず、保存前に本人の確認を必須とします。

週次画面の「研究データ出力」では、選択した週または全期間をCSV・JSONで端末へ保存できます。標準出力はID・日時・秒数・分類・分析状態・研究指標・モデル情報・週次B/S/P/Lを含み、会話本文とAPIキーは含みません。評価根拠、本人の自由記述、週次振り返り本文を含める場合だけ、機微情報を確認する二段階のチェックが必要です。未評価・根拠不足はnull（CSVでは空欄）を維持し、0点へ変換しません。

[キー設定とデプロイの詳細](docs/ai-server-setup.md) / [Chrome拡張の使い方](chrome-extension/README.md)
