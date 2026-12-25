# Bug 煙火大會 🎆

把今年的 Bug 炸成煙火。寫下一個今年遇到的 Bug，它會升空、爆開、碎成火花，最後和大家一起倒數跨年。

為技術聚會的跨年活動製作。聲音和畫面都由瀏覽器即時產生，單機版和現場掃碼版不需要安裝任何套件。

**線上玩單機版：** https://eartha02-faithe98.github.io/bug-fireworks/

## 三種玩法

| | 單機版 | 線上掃碼版 | 現場掃碼版 |
|---|---|---|---|
| 怎麼玩 | 在大螢幕上直接輸入 Bug | 用手機掃 QR code，寫下 Bug 後往上滑發射 | 同左 |
| 參與者的網路 | 不需要 | 任何網路都可以 | 手機和電腦要在同一個 Wi-Fi |
| 主持人要準備 | 瀏覽器 | 打開部署好的網址 | [Node.js](https://nodejs.org) 18 版以上 |
| 啟動 | 打開 `index.html` | 見下方「部署線上掃碼版」 | Windows 雙擊 `start.bat`；Mac 或 Linux 執行 `node server.js --open` |

GitHub Pages 只能執行單機版，因為它不能接收手機送來的 Bug。

## 部署線上掃碼版

線上版使用 Cloudflare Workers，需要 Cloudflare 帳號和 Node.js 22.19 版以上。

```
npm install
npx wrangler login
npm run deploy
```

完成後會得到一個 `workers.dev` 網址。在大螢幕打開它，就會自動產生專屬的房間和 QR code。

- **換電腦：** 主持人的權限存在瀏覽器裡。要換一台電腦，先到「彩蛋與設定」複製主持人連結。
- **資料：** 還沒升空的 Bug 會暫存在 Cloudflare，升空後就刪除；裝置代號只用來控制發射間隔。房間閒置 30 天後會全部刪除。
- **在自己的電腦測試：** 執行 `npm run dev`，再開另一個視窗執行 `npm test`。Windows 若出現 `SQLITE_CANTOPEN`，請把專案移到路徑較短的資料夾。

## 操作

- `Enter`：發射
- `Ctrl` + `Enter`：開始倒數
- `Esc`：取消倒數
- `Ctrl` + `Backspace`：撤下最新一則

有 24 種 Bug 藏著彩蛋，試試 `git push --force`、`node_modules`、「忘了備份」或「抓不到的 bug」。完整清單在「彩蛋與設定」裡。

活動當天的設定、主持人操作和連線備案，請看[現場說明](現場說明.md)。

## 檔案

| 檔案 | 用途 |
|---|---|
| `index.html` | 大螢幕畫面，也是單機版 |
| `phone.html` | 手機發射頁 |
| `server.js` | 現場掃碼版的伺服器 |
| `cloud/worker.mjs` | 線上掃碼版的伺服器 |
| `cloud/test.mjs` | 線上掃碼版的自動測試 |
| `cloud/load.mjs` | 壓力測試，會用掉免費額度 |
| `open-screen.bat` | Windows 用：全螢幕打開線上版，而且一開始就有聲音 |
| `wrangler.jsonc` | Cloudflare 部署設定 |
| `rules.js` | 兩種掃碼版共用的發射規則 |
| `qr.js` | QR code 產生器 |
| `start.bat` | Windows 啟動檔 |

想換成自己的內容，可以修改 `index.html` 程式開頭的 `SAMPLES`（範例 Bug）、`FINAL_LINE`（結尾文字）、`EGGS`（彩蛋）和 `BLOCKED`（遮蔽字詞）。
