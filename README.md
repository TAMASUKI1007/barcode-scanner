# バーコード一覧

スマホのカメラで JAN コード・バーコード・QR を連続で読み取り、Excel（.xlsx）にまとめる Web アプリです。

公開ページ：https://tamasuki1007.github.io/barcode-scanner/

## 使い方

1. 「スキャン開始」を押し、枠の中にバーコードを入れる（音と緑色で確定。同じ商品は一度外してもう一度写すと +1）
2. 一覧で商品名・個数・メモを直す（商品名は次回から自動で入る）
3. 「完了してExcelにする」を押し、共有メニューから送る

読み取ったデータと商品名は端末の中（IndexedDB）だけに保存し、外部には送りません。

## 開発

```
npm ci
npm run dev        # 開発サーバー
npm test           # 読み取り・Excel・CSV のテスト
npm run build
npx playwright install chromium webkit
npm run test:e2e   # ブラウザでのテスト（先に build が必要）
npm run fixtures   # テスト用バーコード画像の作り直し（番号は架空）
```

`main` に push すると、テストを通ったものだけが GitHub Pages に公開されます。
