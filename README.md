# Bug 煙火大會 🎆

把今年的 Bug 炸成煙火。寫下一個今年遇到的 Bug，它會升空、爆開、碎成火花，最後和大家一起倒數跨年。

為技術聚會的跨年活動製作。沒有任何第三方套件，聲音和畫面都由瀏覽器即時產生。

**線上玩單機版：** https://eartha02-faithe98.github.io/bug-fireworks/

## 兩種玩法

| | 單機版 | 掃碼版 |
|---|---|---|
| 怎麼玩 | 在大螢幕上直接輸入 Bug | 用手機掃 QR code，寫下 Bug 後往上滑發射 |
| 需要 | 瀏覽器 | [Node.js](https://nodejs.org) 18 版以上，手機和電腦在同一個 Wi-Fi |
| 啟動 | 打開 `index.html` | Windows 雙擊 `start.bat`；Mac 或 Linux 執行 `node server.js --open` |

GitHub Pages 只能執行單機版，掃碼版需要在現場電腦上啟動 `server.js`。

## 操作

- `Enter`：發射
- `Ctrl` + `Enter`：開始倒數
- `Esc`：取消倒數

有些 Bug 藏著彩蛋，試試 `404`、`merge conflict` 或「需求變更」。

活動當天的設定、主持人操作和連線備案，請看[現場說明](現場說明.md)。

## 檔案

| 檔案 | 用途 |
|---|---|
| `index.html` | 大螢幕畫面，也是單機版 |
| `phone.html` | 手機發射頁 |
| `server.js` | 連接手機和大螢幕的伺服器 |
| `qr.js` | QR code 產生器 |
| `start.bat` | Windows 啟動檔 |

想換成自己的內容，可以修改 `index.html` 程式開頭的 `SAMPLES`（範例 Bug）、`FINAL_LINE`（結尾文字）、`EGGS`（彩蛋）和 `BLOCKED`（遮蔽字詞）。
