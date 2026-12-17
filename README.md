# 台灣味旅行

美食分享＋台灣境內旅遊行程規劃網站。純 HTML/CSS/JavaScript、無 build step，可直接部署到 **GitHub Pages**。

## 功能

- 探索儀表板：24 筆台灣美食景點、真實照片、KPI，以及區域／縣市／類型／預算／評分／關鍵字／標籤交叉篩選；圖表與景點列表同步更新。
- 行程規劃：設定天數與每日建議上限、加入／移除景點、上下排序、分配天數、每日時間軸、總停留時間、美食預算級距與區域分布。
- 行程分享：行程會編碼在 `#plan=...` URL hash 中；複製分享連結後，朋友開啟即可直接在網頁查看行程，不需要下載檔案，也不需要登入。
- 美食分享牆：登入本機帳號後可新增分享；本機貼文與示範資料會分開標示。
- 本機帳號：註冊、登入、登出與 session 還原；新註冊使用者預設為 `user`。
- 後台儀表板：僅 `admin` 可進入，顯示本機用戶、分享與行程統計、近 7 日註冊／活躍趨勢、內容分布，並可搜尋／篩選用戶、調整角色、啟用／停用及刪除本機用戶。

## Demo 帳號

第一次開啟網站時，瀏覽器會自動建立以下本機 demo 帳號：

- 管理員：`admin@demo.local` / `admin123`
- 一般使用者：`user@demo.local` / `user123`

這些帳號只存在目前瀏覽器。刪除 demo 使用者後不會自動重建；若要完全重置，請清除此網站的瀏覽器網站資料後重新開啟。

## 本機後台限制（重要）

GitHub Pages 是靜態網站主機，不能執行伺服器程式或集中式資料庫。因此本版的登入與後台是 **localStorage 本機示範**：

- 帳號、分享貼文、已儲存行程與後台統計只存在目前瀏覽器。
- 這不是真實多人後台；不同使用者、不同瀏覽器或不同裝置之間不會同步。
- 清除瀏覽器網站資料、換瀏覽器或換裝置後，本機帳號與資料可能消失。
- 後台權限只由前端介面控制，不能作為真正的資安邊界。
- 密碼不會以明文保存，而是以 Web Crypto `SHA-256 + 隨機 salt` 雜湊後存入 localStorage；但本機雜湊不能取代真正的伺服器驗證，請勿使用重要密碼或與其他服務相同的密碼。
- 停用帳號後，該帳號無法再登入；系統會保護目前登入者與最後一位啟用中的管理員，避免被刪除、停用或降級。

若未來需要真正的多人註冊、跨裝置同步與集中管理，必須另外加入伺服器後端與資料庫；本版刻意不依賴外部登入或資料庫服務。

## 本機預覽

```bash
cd taiwan-food-trip
python3 -m http.server 8000
# 開啟 http://localhost:8000/
```

建議透過本機伺服器或 GitHub Pages 的 HTTPS 網址預覽，以確保 Web Crypto 密碼雜湊功能可用。

## 部署到 GitHub Pages

1. 在 GitHub 建立 repository。
2. 將本資料夾的內容推到 repository 根目錄，確認 `index.html` 位於根目錄。
3. 開啟 GitHub repository 的 **Settings → Pages**。
4. 在 **Build and deployment** 的 Source 選擇 **Deploy from a branch**。
5. Branch 選擇 `main`、資料夾選擇 `/ (root)`，然後儲存。
6. 等待 GitHub Pages 發布完成，取得類似 `https://<github-username>.github.io/<repo>/` 的網址。
7. 開啟正式網址，測試儀表板篩選、行程分享連結、demo 帳號登入／登出與後台管理。

網站不需要填寫任何 API 設定，也不需要 build step。

## 資料保存方式

瀏覽器 localStorage 主要使用以下 key：

- `tft_local_users_v2`：本機用戶與密碼雜湊資料
- `tft_local_session`：目前登入的本機用戶 ID
- `tft_local_posts`：本機美食分享
- `tft_saved_trips`：已儲存行程
- `tft_trip`：目前編輯中的行程

分享連結中的行程資料位於 URL hash，不會寫入伺服器。

## 檔案結構

```text
index.html
css/styles.css
js/data.js
js/app.js
assets/images/*.jpg
SOURCES.md
README.md
```

## 注意事項

- 景點評分、預算與停留時間為行程規劃參考級距，不是即時價格、營業時間或即時評分；出發前請再確認店家資訊。
- 真實照片來源與授權見 `SOURCES.md`。
- 分享貼文圖片 URL 目前只接受 `https://` 外部連結；請只使用自己有權分享的圖片。
