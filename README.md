# 台灣味旅行

美食分享＋台灣境內旅遊行程規劃網站。

架構：**GitHub Pages 前端 + Supabase Auth/Postgres 真實雲端後台**。純 HTML/CSS/JavaScript、無 build step；帳號、美食分享與行程保存於 Supabase，可跨裝置同步。

正式網站：<https://geanhan.github.io/taiwan-food-trip/>

## 功能

- 探索儀表板：24 筆台灣美食景點、真實照片、KPI，以及區域／縣市／類型／預算／評分／關鍵字／標籤交叉篩選；圖表與景點列表同步更新。
- 帳號：Supabase Auth Email＋密碼註冊、登入、登出與 session 還原；註冊顯示名稱會寫入 user metadata 並建立 `profiles`。被停用的 profile 登入後會立即登出。
- 美食分享牆：未登入可閱讀公開分享；登入後發布內容寫入 Supabase `food_posts`。
- 行程規劃：天數、每日建議上限、加入／移除景點、上下排序、分配天數、每日時間軸、總停留時間、美食預算級距與區域分布。
- 雲端行程：登入後可儲存／載入／刪除自己的行程；公開分享使用 `?trip=<share_slug>`，未登入者開啟即可直接查看。另保留 `#plan=...` URL hash 離線備援連結。
- 後台儀表板：僅 `profiles.role = 'admin'` 可進入；讀取真實 `profiles`、`food_posts`、`itineraries`，顯示 KPI、近 7 日註冊／活躍趨勢與內容分布，可搜尋／篩選用戶、調整角色、啟用／停用帳號，並刪除貼文與行程。
- 本機只保存編輯中的行程草稿（`tft_trip_draft`），正式帳號與已儲存資料都在 Supabase。

## Supabase 設定（部署前必做）

1. 在 [Supabase Dashboard](https://supabase.com/dashboard) 建立專案，區域建議選 Singapore 或 Tokyo。
2. 開啟專案的 **SQL Editor**，貼上並執行 [`supabase/schema.sql`](supabase/schema.sql)。此檔案可重複執行，會建立：
   - `profiles`、`food_posts`、`itineraries` 資料表與索引
   - 新使用者自動建立 profile 的 trigger
   - RLS policies、Data API grants、`is_admin()` / `is_active_user()` helper
   - 防止一般使用者自行改 role/status、保護最後一位 admin 的 trigger
3. 到 **Project Settings → API** 複製：
   - **Project URL**
   - **anon / publishable key**
4. 填入 [`js/config.js`](js/config.js)：

   ```js
   window.TFT_CONFIG = {
     SUPABASE_URL: 'https://<project-ref>.supabase.co',
     SUPABASE_ANON_KEY: '<anon-or-publishable-key>'
   };
   ```

   anon/publishable key 可公開於前端，實際權限由 RLS 控制。**絕對不要**把 `service_role` key 放進 `config.js`、GitHub repo 或任何前端程式碼。
5. 到 **Authentication → URL Configuration** 設定：
   - **Site URL**：`https://geanhan.github.io/taiwan-food-trip/`
   - **Redirect URLs** 至少加入：
     - `https://geanhan.github.io/taiwan-food-trip/`
     - 本機測試時另加 `http://localhost:8000/`
6. 到 **Authentication → Providers → Email** 確認 Email 登入已啟用。

### Email confirmation 的影響

- **開啟 Confirm email**（正式網站建議）：使用者註冊後必須先點信箱確認連結，才能登入；網站會提示去收信。請務必先設定好 Site URL 與 Redirect URLs，否則確認信連結可能導回錯誤網址。
- **關閉 Confirm email**：註冊後通常可直接取得 session 並自動登入，流程較順，但任何人都能用未驗證的 Email 註冊，較容易被濫用。公開營運時建議開啟，並視需求再加 CAPTCHA／速率限制。

### 建立第一位管理員

1. 先在正式網站用你的 Email 註冊並完成驗證／登入，確認 `profiles` 已自動建立一筆資料。
2. 回到 Supabase SQL Editor，把 email 改成你的，執行：

   ```sql
   update public.profiles
   set role = 'admin', status = 'active'
   where email = 'your-email@example.com';
   ```

3. 重新整理網站或重新登入，即可進入後台管理。

後台的「停用帳號」會讓該 profile 無法繼續使用本站功能；若要永久刪除 Supabase Auth 帳號本身，必須在 Supabase Dashboard 的 Authentication 使用者管理，或受信任的伺服器環境使用 service role 處理，前端不持有該權限。

## GitHub Pages 更新部署

1. 完成上述 Supabase 設定並填好 `js/config.js` 後，將本資料夾內容推到 GitHub repository 根目錄，確認 `index.html` 位於根目錄，`supabase/schema.sql` 一併保留供日後重建。
2. 開啟 GitHub repository 的 **Settings → Pages**。
3. **Build and deployment → Source** 選擇 **Deploy from a branch**。
4. Branch 選擇 `main`、資料夾選擇 `/ (root)`，儲存。
5. 等待發布完成後開啟 <https://geanhan.github.io/taiwan-food-trip/>，依序測試：註冊／Email 驗證／登入／登出、發布分享、儲存雲端行程、複製 `?trip=...` 公開連結以無痕視窗開啟、admin 後台用戶與內容管理。

若 `config.js` 尚未填入，網站會顯示「後台尚未連線」，仍可瀏覽景點與編輯行程草稿，但登入、雲端分享與後台不會啟用。

## 本機預覽

```bash
cd taiwan-food-trip
python3 -m http.server 8000
# 開啟 http://localhost:8000/
```

本機測試註冊信連結時，記得把 `http://localhost:8000/` 加入 Supabase Redirect URLs。

## 檔案結構

```text
index.html
css/styles.css
js/config.js        # Supabase Project URL + anon key（待填）
js/data.js          # 24 筆景點資料
js/app.js
assets/images/*.jpg # 真實照片
supabase/schema.sql # 資料表、RLS、trigger
SOURCES.md
README.md
```

## 注意事項

- 景點評分、預算與停留時間為行程規劃參考級距，不是即時價格、營業時間或即時評分；出發前請再確認店家資訊。
- 真實照片來源與授權見 `SOURCES.md`。
- 分享貼文圖片 URL 目前只接受 `https://` 外部連結；請只使用自己有權分享的圖片。未來若要上傳圖片，應接 Supabase Storage 並設定 bucket RLS 與審核機制。
