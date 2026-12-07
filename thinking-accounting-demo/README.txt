思考会計：画面レビュー

単体で開く
thinking-accounting-demo.html をブラウザで開いてください。
CSS・JavaScript・QR画像を内蔵しています。インターネット接続なしでも画面の表示と操作ができます。
データは架空です。実際のAI分析・ブラウザ拡張の記録・端末間の記帳同期は行いません。
QRのリンク先はオンラインプレビューなので、読み取り後のアクセスにはTailscale接続とプレビューサーバーが必要です。
単体HTMLのコメントはそのブラウザに保存します。「全コメントを書き出す」で渡せます。

レビュー
全25画面。画面一覧から各画面と遷移先を辿れます。
帳簿はB案の通帳型です。各行を開くと科目別の配分とコメントを確認・修正できます。
オンラインプレビューのコメントは共有サーバーに保存します。
http://rchujomac-mini.tailb35c8e.ts.net:8798/#/M09

編集
index.html / styles.css / screens.js / app.js / assets を編集してください。
Node.js 24で node preview-server.mjs を実行し、http://127.0.0.1:8798/ を開きます。
単体HTMLとZIPの再生成: python3 build-export.py
Tailscaleで既存の共有を再開する場合: tailscale serve --bg --http=8798 http://127.0.0.1:8798

動作確認
割合編集・未分類への配分・記帳・集計・記録詳細・通帳の展開・コメント保存をブラウザで確認しました。
別端末の実機確認は未実施です。
