# 開發進度

給接手這個專案的開發者或 agent。需求與決策的完整內容在 `private/portfolio_management_spec.md`（私人文件，不進版本庫；找不到時向專案擁有者索取）。每次完成或變更工作，都要更新這份文件。

最後更新：2026-12-25

## 交接（2026-12-25，給下一個接手的 agent）

- PR #1（選擇權、瀏覽器測試、報價新鮮度、CI）已於 2026-11-16 合併到 `main`。
- 目前任務：UI/UX 改版。擁有者已核准方向並授權實作。**先讀 `docs/design/`**：`DESIGN_PROFILE.md`（方向與設計變數）、`UIUX_REDESIGN_PLAN.md`（逐頁建議與路線圖，含每一步的狀態）、`DESIGN_DECISIONS.md`（已確認的決定）。實作依路線圖 P1 → P7，每完成一步更新該表的狀態欄。
- 工作分支 `claude/epic-goodall-taucwr` 已從合併後的 `main` 重開；改版的變更開新的 PR，不要重用 #1。
- 改版進度：路線圖 P1–P7 與收尾全部完成並合併（PR #1–#5）。之後的小修正：數量不再用損益顏色；持倉表在 1366px 以上的桌面欄位全開也不必捲動（依帳戶分組時自動省略帳戶欄）；頁首報價狀態改為易懂的文字並可點開看哪些未更新。資料隱私：擁有者選擇「公開網站加自己的 GAS 後端」，只有自己用、多裝置，**沒有自訂網域**；GAS 由擁有者之後自行部署（`docs/DEPLOY_GAS.md`，含不花錢的組織隔離做法）。
- 轉倉（`docs/ROLLOVER_PLAN.md`）：擁有者已於 2026-12-22 決定商品、提醒方式與範圍；第一階段（監控加待辦）已合併並上線（PR #7）；第二階段（下單明細、對帳單認月份、確認轉倉、成本統計）已合併（PR #8）。即時價差的程式已寫好，但期交所行情網站自 2026-12-25 起拒絕程式請求，現在改用官方每日資料。兩階段都不送單。之後的事見該文件「下一步」；第三階段（全自動）沒有擁有者明確同意不得開始。
- 擁有者要求：有任何問題先問，不要擅自決定。
- 擁有者的要求：回覆用繁體中文，區分查證事實與推論，時效性資訊附來源；額度可能隨時用完，所以每完成一段就提交、推送並更新本段。
- 雲端環境：沒有 `RESEARCH_PROJECT`／`RESEARCH_TASK`，也沒有 `private/` 規格書；Playwright 用預裝的 Chromium（`@playwright/test` 固定 1.63.0）。環境的網路允許清單已加入設計參考網站。

## GAS 部署前的修正（2026-12-25）

- 擁有者開始部署 GAS。部署前發現建置的頁面設了 `referrer: no-referrer`，Google 登入元件收不到網站來源就會拒絕（「The given origin is not allowed」）。有會員功能的建置改為 `strict-origin`（只送網站來源，不送頁面路徑）；沒有會員功能時維持 `no-referrer`。
- `docs/DEPLOY_GAS.md` 的 Google 選單改成新名稱，並更正測試使用者名單的作用。

## 期交所報價改用官方每日資料、即時價差（2026-12-25）

- **事故**：期交所行情網站開始要求人機驗證，正式網站從 2026-12-25 01:40 UTC 起沒有任何期交所報價。不繞過驗證；`server/quotes.ts` 被拒時改用官方開放資料 `openapi.taifex.com.tw`（每日收盤的買賣價），26 個報價都恢復。查證內容見 `docs/ROLLOVER_PLAN.md`。
- 即時價差（兩段式的第二段）：`gas/Code.gs` 的 `taifexContracts_` 一次取一個商品的所有月份，規則與 `pickContractBooks` 相同（有測試比對兩者輸出）；公開版登入後以 `quotes` 請求的 `live` 向 GAS 查詢，先顯示快照再換成即時價，較舊的快照不會蓋掉即時價。畫面會說明來源與失敗。
- 共用檔案變更：`api.ts`（`quotes` 請求新增選填的 `live`）、`backend.ts`。
- 未驗證：GAS 在真實環境能否取得期交所買賣價（很可能也被拒）。

## 轉倉第二階段：半自動強化（2026-12-24）

- 下單明細（`src/core/rollTicket.ts`、`futures/RollTicket.tsx`）：待辦與試算卡可打開並複製。列出兩個月份的買賣方向、口數、參考價與報價時間，並把年化成本門檻換成點數上限（往不超過門檻的方向取整到最小跳動點）。沒設門檻就寫明沒有上限；報價超過「過舊」時限就不附任何價格。
- 對帳單認月份（`src/core/contractText.ts`、`statementImport.ts`）：認得 `TMF202702`、`TMFB7`、名稱加年月、民國年月、只有月份，以及獨立的「合約月份」欄。認不出、各欄矛盾、週契約、到期日不符或已過期時，由使用者逐筆選月份（`statement/ContractQuestions.tsx`），沒選不匯入。
- 確認轉倉（`src/core/rollMatch.ts`、`futures/RollMatches.tsx`）：同帳戶、同策略桶、同系列、同一天，先前持有的月份被平倉且同方向開了較晚的月份，就列出來問；口數不同、多個月份、同日另有買賣時標示「請核對」。確認才寫入 `RolloverRecord`，交易本身不變。過去的交易也會掃描。
- 轉倉成本（`src/core/rollCosts.ts`、`futures/RolloverHistory.tsx`）：依年度與商品列出價差成本、手續費、稅；可看每次明細並取消標記。
- **行為變更**：對帳單的期貨只寫商品代碼（如 `MTX`）時，以前會自動記到不分月份的商品，現在一定要選月份（擁有者決定）。以前匯入過、記在不分月份商品的同一筆交易仍會被認出是重複。
- 順手修正：匯入的影響預覽沒有套用新增商品的契約乘數；逐列檢視表格在手機上不能用鍵盤捲動。
- 共用檔案變更：`types.ts`（`Settings.ignoredRolls`）。
- 未驗證：上述對帳單寫法是常見格式的推測，沒有用擁有者券商的真實檔案測過。

## 轉倉價差監控與待辦（2026-12-22）

- 引擎（`src/core/`）：`tradingCalendar.ts`（期交所 2026、2027 休市日與交易日計算）、`rollSeries.ts`（各系列掛牌月份、到期日、報價代碼、建立月份合約）、`rollSpread.ts`（可成交價差與年化成本）、`rollTodo.ts`（哪些部位該轉與原因）。到期日與官方行事曆標示的 24 個最後交易日全部一致（`tests/roll.test.ts`）。
- 報價：`QuoteResult` 新增選填的 `book`（同一盤別的買價、賣價、成交價）。`server/quotes.ts` 以期交所 `getQuoteDetail` 一次取一個商品的所有月份；快照（`scripts/fetch-quotes.mts`）加入 23 個期交所月份，不計入 80% 發布門檻。Binance 交割合約由瀏覽器直接查。
- 畫面（期貨與轉倉頁）：轉倉待辦、近遠月價差（含每個系列的提醒條件）、一鍵建立合約月份、到期日或報價代碼不符規則時可更正；試算改用可成交價。總覽的通知也會列出轉倉提醒。
- **行為變更**：上述系列的到期提醒由「7 個日曆天」改為「5 個交易日提醒、3 個交易日警示」（擁有者決定）；其他期貨仍為 7 個日曆天。
- 順手修正：設定頁的提醒門檻儲存時會清掉該表單以外的提醒設定；轉倉試算把要付的價差顯示成綠色；瀏覽器測試「欄位可隱藏」偶爾在表格出現前就計數。
- 共用檔案變更：`types.ts`（`AlertSettings.rollRules`、`RollRule`）。
- 未驗證：Binance 交割合約的買賣價（這個環境與 GitHub 主機都收到 HTTP 451，只能由使用者的瀏覽器查）。

## 選擇權、瀏覽器測試、報價新鮮度（2026-11-03）

- **帳務口徑變更（選擇權）**：權利金照證券入帳（買進為資產、賣出為負債），但曝險改為 Delta × 數量 × 標的價格 × 合約乘數（標的為槓桿 ETF 時再乘其槓桿），歸入標的的指數；原本是以權利金 × 數量計，低估曝險。波動率優先由選擇權報價反推，其次用商品的 `impliedVol`；缺買賣權、履約價、到期日、標的價格或波動率時曝險以 0 計並警示，不猜測。利率與股利取 0。
- 引擎：`src/core/options.ts`（Black-Scholes-Merton 價格與 Greeks、隱含波動率、多腿到期與今日損益、單一到期日策略的精確兩平點與最大損益、獲利機率、11 種範本）、`src/core/optionsBook.ts`（部位 Greeks、把持倉帶入試算）。`Instrument` 新增 `optionRight`、`strike`、`underlyingId`、`impliedVol`（`types.ts` 共用檔案的變更），備份還原與商品表單都會檢查。
- 連動：壓力測試以標的衝擊後的價格重新定價選擇權（市場價加上模型變化，零衝擊時價格不變）；生存模擬逐日重新定價並以 Delta 計曝險；歷史分析因沒有歷史 Delta 不計選擇權曝險（價值仍計）並附註；配置建議、商品替代與基準挑選不會選到選擇權。
- 新頁面「選擇權實驗室」（`/options`，公開版也有）：策略試算（範本輪播、部位腿表格與列選單、新增／編輯對話框、損益圖與評估日滑桿、組合 Greeks）、持倉 Greeks（含帶入試算）、模型與名詞。示範資料加入一口價外臺指賣權，避險不到臺指多頭曝險的一半。
- 報價快照：`src/core/quoteFreshness.ts` 逐筆依來源判斷新鮮度（交易所 100 小時、Binance 1 小時），過舊的標為 `stale` 仍發布；只有失敗（無價格、無時間、時間在未來）計入 80% 門檻，避免單一市場長假卡住全部更新。
- 瀏覽器測試：`npm run test:e2e`（Playwright，桌面與手機兩種視窗，外部網路全部攔截）。涵蓋各頁空白與示範狀態、新資金、借款表單與焦點返回、還款、對帳單五步驟、備份拒絕與往返、選擇權頁，以及 axe 的 WCAG 2.1 A/AA 檢查（全部頁面 × 深淺色，加上對話框與精靈等互動狀態）。axe 找到並已修正：期貨合約月份的輸入欄沒有標籤。
- 其他：金額、數字、百分比格式不再顯示 `-0`；總覽沒有警示或通知時顯示一行精簡的確認列（`Empty` 新增 `clear`，`components/ui.tsx` 共用檔案的變更）。
- 待辦：CI（`.github/workflows/pages.yml`）尚未執行 `test:e2e`，要加需在 runner 安裝 Chromium（`npx playwright install --with-deps chromium`），且推送 workflow 需要有 `workflow` 權限的 token；選擇權沒有自動行情來源（報價手動或對帳單匯入）；美式選擇權的提前履約價值未計；履約、到期結算需手動記錄。

## QA／功能與 UI 整合（2026-10-20）

- 依擁有者指示合併 `qa-incoming` 至 `agent/uidesign`，保留 QA 的計算、日期、驗證、會員生命週期修正，以及備份驗證、對帳單事件、期貨成本與 composite benchmark 功能。
- 保留新版中文導覽、NAV 視覺層級、可及性元件與手機版設計；新資金三階段畫面同時保留無效金額提示與建議清單防護。
- 對話框統一採原生 modal shell，整合 QA 的 Tab 邊界迴圈與表單初始焦點；維持最新關閉回呼、確認預設取消、焦點還原、inert、捲動鎖與佇列處理。會員 Popover 保留 Esc 關閉及焦點返回。
- 合併後 44 個測試檔共 607 項通過（含 7 項新增的 dialog 整合回歸），型別、格式及兩版本 Vite 建置通過；70 組 token 對比與 7 項靜態元件檢查也通過。公開版未下載即時報價。仍需實機確認手機、鍵盤、讀屏與真實後端。

## 公開版 UI／UX 改版（2026-10-20）

- 保留 teal／amber 與深藍主題，以 NAV 主卡、繁體中文導覽、線條圖示、頁面路徑、留白與字級重整全站視覺層級；新資金頁加入三階段流程，訪客總覽提供可略過、重開且只在記憶體保留狀態的入門指南。
- 新增可重用的原生 modal dialog、Popover、SegmentedControl、Tooltip、Banner、Accordion、Toggle、Toast、EmptyState、ProgressBar；確認視窗預設聚焦取消，支援 Escape、背景 inert、捲動鎖定與焦點還原。頁面切換可跳至主內容，頁面 tabs 支援方向鍵與 Home／End。
- 資料表加入可聚焦、具名稱的橫向捲動區；手機固定第一欄，修正固定欄寬 grid 溢出。借款、策略與期貨提供明確的鍵盤選取按鈕；匯入編輯區可用 Shift+Tab 離開。
- 共用圖表 tooltip 與深淺色 token，修正淺色黃線、深色 danger hover 與匯入控制項對比；圖表開啟 accessibilityLayer，JS 動畫與 CSS 都遵循減少動態效果設定。配置條仍保留正負號與零中線，不改成不適用的完成百分比。
- 完成三輪原始碼自評；70 組 token 對比與 7 項元件靜態標記檢查通過，560 項既有測試、型別與格式檢查通過。完整版本及公開版前端可離線建置；建置產物放 task output staging，沒有寫進 repository。
- 待驗收：沒有 Playwright，手機尺寸、實際字型、鍵盤／讀屏及深淺色視覺仍需擁有者檢查；不能據此宣稱已達獎項水準。原始 `build:public` 在 `tsx` IPC 遇到 sandbox `listen EPERM`，且最後下載報價需要網路；`check:privacy` 遇到 `spawnSync git EPERM`。原 UI 階段依 TASK 規則未提交；後續已依擁有者指示整合提交。
- 變更限於 UI lane，另依任務更新本進度；未新增依賴、未改動計算、資料流、會員防護或 CSP。

## QA 稽核修正（2026-10-20）

- 配置引擎修正帶符號曝險建議、跨帳戶相同商品的交易後彙總、帳戶限定賣出款、失效帳戶／貸款與商品選擇，以及無效資金金額；新增回歸測試。
- 日期工具修正西元 0100 年以前的 UTC 年份偏移及月末 rolling window 溢位；統一拒絕無效月日，涵蓋快速輸入、交易／貸款表單及 CSV 匯入。
- 貸款還本超過未償本金時不再產生負債餘額，表單會顯示錯誤；交易表單會拒絕已刪除的來源／轉入帳戶。
- 修正重新連線後的會員狀態清理，以及離開登入頁時取消密碼推導或登入請求；Modal 與確認對話框加入焦點進入、Tab 迴圈、Esc 關閉與焦點恢復，會員選單支援 Esc。
- New Money 無效金額會顯示提示，不再靜默截斷或夾到 0。
- 尚未處理：快速新增倉位表格缺少欄名與鍵盤列選擇；對帳單步驟文字對比原有不足，已由本次合併保留的 UI token 修正；公開版與同帳號 Pages 的 session／資料隔離；公開版 calculator、會員與 legacy data 流程尚未做瀏覽器自動化測試。

## 完整性補強（2026-10-20）

- 備份還原現在逐表驗證必要欄位、列舉值、有限數值與巢狀物件／陣列；損壞備份在寫入資料前會被拒絕。
- 對帳單匯入可辨識證券移轉、貸款應計利息與貸款展延；前兩者需要在逐列檢查明確選擇目的帳戶或所屬貸款，避免猜測資金或債務歸屬。
- New Money 的期貨／永續建議會依機構的合約手續費與交易稅估算，把它們與原始保證金一併列入現金需求；未記錄的逐口保證金不會在建議平倉時虛構可釋出金額。
- Performance 的 Core Passive 與 Total Portfolio 新增固定權重 composite benchmark：核心採目標配置，總組合再按期初核心／策略權益納入有設定基準的主動策略。缺少目標、歷史價格或策略基準時會保留空白，而不猜測。
- `dates.ts` 成為績效與歷史分析共用的日期差異來源；商品目錄加入一致性回歸測試（ID、指數、報價、權重與主要市場實作）。
- 尚餘：真實 GAS／Google／OCR／券商帳戶驗證、逐商品報價新鮮度門檻、完整期貨逐日結算與 Funding 事件模型，以及選擇權與無人值守交易（Future 階段）。

## 公開版改版：試算 + 會員（2026-10-17）

- 公開版不登入＝試算模式：從商品目錄開始，資料只在記憶體（`store.loadScratch`，`scratch`／`scratchEdited`），什麼都不存。取消了強制設定加密密碼的流程；舊版留在瀏覽器的資料可用 `LegacyDataPage` 打開帶進試算或刪除。
- 會員：只用 Google 登入（`GoogleSignIn.tsx`），資料存在共用的 GAS 後端；網址在建置時取自 `VITE_EXFOLIO_GAS_URL`（CI 由 repository variable `EXFOLIO_GAS_URL` 帶入），`src/web/edition.ts` 只接受 `https://script.google.com/macros/s/…/exec`。session 只放記憶體。報價仍走快照與 Binance（`publicBackend`），不經 GAS。
- 登入時試算資料會帶過去：帳號空的直接採用，否則顯示提示讓會員選擇取代或捨棄（`pendingCarry`、`adoptCarry`、`dropCarry`）。
- GAS：預設只接受 Google 登入（`PASSWORD_LOGIN=on` 才開放密碼）；管理員來自指令碼屬性 `ADMIN_EMAILS`（不再是第一個註冊者）；`GOOGLE_CLIENT_ID` 屬性優先於管理頁設定；`MAX_MEMBERS`／`MAX_PENDING` 限制申請量（`registration_full`）。
- 公開版 CSP 在有 GAS 網址時加上 `accounts.google.com/gsi/`、`script.google.com`、`script.googleusercontent.com`。
- Futures & Rollover 頁開放給公開版。
- 商品目錄（`src/core/catalog.ts`）擴充到主要市場：各國市值加權指數、對應 ETF、槓桿／反向 ETF、指數期貨、Binance 永續（含 SPYUSDT 等股票代幣永續，報價來源 `binance_futures`）。Accounts & Positions 的「＋ 新增倉位」（`QuickPosition.tsx`、`src/core/quickEntry.ts`）可直接建立倉位或自訂商品。
- 第三輪資安覆核（PASS WITH FIXES，8 項）已處理：store 以 `generation` 丟棄過時的載入與儲存回應、登出立即清掉記憶體中的會員資料；登入以 `attempt` 丟棄過時回應；Google 登入改用一次性 challenge（`loginChallenge` → GIS `nonce`，GAS 先消耗 challenge 才呼叫 tokeninfo）；`ADMIN_EMAILS` 只接受 Gmail，且只在尚無啟用管理員時生效一次；session 預設 12 小時、每人最多 5 個；公開 `config` 快取 60 秒；登出先 `flush()`，失敗會詢問；會員閒置 30 分鐘自動登出；快速輸入與 GAS 報價拒絕非有限數值；Google-only 模式下管理員不能設定密碼；CSP 只允許那一個 `/exec` 網址。
- 複核（PASS WITH FIXES）後再修：接受新身分時 `newIdentity()` 使舊的載入／儲存作廢、去重不再跨身分；離開登入頁或換 challenge 會作廢進行中的登入；舊請求的 `unauthenticated` 不會登出新的人；登出期間 `setFrozen` 拒絕編輯；請求 45 秒逾時；閒置時先遮住資料，存不進去時提供重試／捨棄；challenge 每 8 分鐘更新並可重試。
- 介面改版（參考擁有者的 NutsReserve：GitHub `Weng-john/NutsBookingSystem-react`）：設計 token（teal 主色、amber 強調、語意色三層 `--x`/`--x-text`/`--x-soft`、字級與圓角陰影、深藍深色模式）、黏性頁首（Logo、同步狀態、報價更新、日／月主題鈕、會員頭像選單）、平板與手機改為側滑選單、`confirmDialog`／`notify`（`src/web/dialog.ts`、`DialogHost`）取代瀏覽器 confirm、整頁載入用 `Spinner`。舊的變數名（`--panel`、`--muted`、`--pos` 等）保留為別名。
- 仍未處理（需擁有者決定）：公開版與同帳號其他 Pages 網站共用來源，同來源頁面可攔截 session 與資料；要隔離須改用獨立來源（自訂網域或獨立帳號／組織）。GAS 沒有入口限流，只適合受邀的小群體。
- 待辦：擁有者部署 GAS、設定 `EXFOLIO_GAS_URL` 與 OAuth 已授權來源；workflow 的變更需要有 `workflow` 權限的 token 推送。

## 帳本擴充（2026-10-09）

- `position_transfer`：同一策略桶的現貨跨帳戶移轉，保留 FIFO 成本與原買入日期，不改現金、NAV、曝險或已實現損益；帳本、交易日誌、CSV 與表單皆支援。
- `loan_accrual` 與 `loan_extension`：未付利息增加負債與融資成本，付款時避免重複認列；展延只記錄條件，不視為新撥款。貸款頁顯示未付利息與展延紀錄。
- 還款資金來源可標記 `unconfirmed`：在交易與貸款頁標示，確認前不計入現金、負債、投入本金或績效。
- 推估的資金流（日期、金額或匯率為估計值）在 Overview、Performance 與交易頁有標示；編輯交易時可標記為已依銀行流水核對。
- 與特定帳戶有關的匯入紀錄、對帳過程與待補事項屬於個人資料，記在 git 忽略的 `private/`，不寫進這份文件。

## 現況

| 階段 | 範圍 | 狀態 |
|---|---|---|
| P0-A | 商品登錄、機構與帳戶、交易、持倉、現金、資金流 | 完成 |
| P0-B | NAV、帶符號指數曝險、Gross/Net 槓桿、每日快照 | 完成 |
| P0-C | 目標配置、新資金分配、信貸與質押帳務 | 完成 |
| 基礎建設 | Node 本機後端、GAS + Sheets 後端、報價代理、隱私檢查 | 完成（GAS 未在真實環境驗證） |
| 介面 | 明亮／黑色模式、中文字型後備、多機構與手續費設定 | 完成 |
| 會員 | 註冊、登入（密碼 + Google）、管理、資料隔離、訪客預覽；公開版只用 Google 登入 | 完成（GAS 版未在真實環境驗證） |
| P1-A | Strategy Registry、Trade Journal、策略資金帳本、輪動週期 | 完成 |
| P1-B | TWR、XIRR、基準比較、主被動四層級 | 完成（核心與整體使用 composite benchmark） |
| P1-C | 兩種風險模擬、期貨轉倉、通知 | 完成 |
| 公開版 | 靜態網站（配置、風險、再投入、期貨）：不登入可試算，會員以 Google 登入存到共用 GAS；GitHub Pages 發布流程 | 完成；Pages 已上線，GAS 待擁有者部署 |
| P2 | 商品替代比較、歷史進階分析、券商唯讀同步 | 商品替代與歷史進階分析已完成；Binance 唯讀同步已實作（真實帳戶未驗證）。其他券商沒有可用的唯讀 API，改以對帳單匯入（CSV 或截圖） |
| Future | 選擇權多腿與 Greeks、半自動與自動轉倉 | 選擇權多腿、Greeks 與 Delta 曝險完成（歐式模型；無自動行情）。轉倉：提醒與半自動（計算＋成交後記錄，不送單）已有，價差監控與轉倉待辦完成；其餘強化與全自動見 `docs/ROLLOVER_PLAN.md`，待擁有者決定 |

## 怎麼開始

```bash
export PATH=$HOME/miniconda3/envs/agent/bin:$PATH   # 這台機器的 Node 不在預設 PATH
npm install
npm run dev              # http://127.0.0.1:5173
npm test && npm run typecheck && npm run build && npm run check:privacy && npm run format:check
npm run test:e2e         # 瀏覽器測試與 axe 無障礙檢查（需 Chromium）
```

五個指令全過才算完成；提交前先跑 `npm run format`。先讀 `SPEC.md`（驗收條件與共用檔案規則）、`README.md`（架構）、`docs/PRIVACY.md`。

## 架構重點

- `src/core/`：純函式計算引擎，每個模組都有 `tests/` 下的對應測試。
  - `types.ts` 資料模型；`ledger.ts` 交易重播成持倉、現金、貸款餘額；`valuation.ts` NAV、曝險、槓桿。
  - `allocation.ts` 目標配置與交易建議；`loans.ts` 攤還、質押、債務現金流；`fees.ts` 手續費估算。
  - `stress.ts` 靜態壓力測試（對衝擊後的資料複本重跑 `computePortfolio`）；`survival.ts` 現金流生存模擬（逐日，`today` 由參數傳入）。
  - `snapshots.ts`、`alerts.ts`、`csv.ts`、`backup.ts`、`accountsView.ts`。
  - `strategies.ts` 四層級摘要、策略資金帳本、輪動週期報告；`journal.ts` 交易日誌、來回交易、統計。
  - `performance.ts` 歷史估值、TWR、MWR、基準、風險統計；`xirr.ts`。
  - `stress.ts` 靜態壓力測試；`survival.ts` 現金流生存模擬。
  - `futures.ts` 期貨部位、保證金、轉倉；`notifications.ts` 通知。
  - `dates.ts` 以 UTC 處理 `YYYY-MM-DD` 的日期運算（`daysBetween`、`addDays` 等），各模組共用，不再各自實作。
  - `demo.ts` 訪客預覽用的虛構資料。
  - `statementImport.ts` 對帳單解析、欄位對應、商品比對、防重複、影響預覽；`ocrTable.ts` 由辨識出的文字方塊重建表格。
  - `exchangeSync.ts` 交易所餘額核對與成交轉交易；`replacement.ts` 商品替代比較；`historyAnalytics.ts` 歷史分析。
  - `positionTransfer.ts` 跨帳戶移轉時搬移 FIFO 批次。
  - `options.ts` 選擇權定價、Greeks、多腿分析；`optionsBook.ts` 持倉 Greeks；`quoteFreshness.ts` 報價快照的逐筆新鮮度。
  - `indexMerge.ts` 把一個標的指數併入另一個（Settings → 標的指數 →「併入其他指數」）。
  - `api.ts` 前後端協定；`seed.ts` 公開商品、指數與常用機構清單。
- `src/web/`：React。頁面只透過 `store.ts`（`useData`、`upsertRow`、`removeRow`、`setTable`）讀寫資料，用 `usePortfolio()` 取得帳本與估值。
- `src/web/auth.ts` 管登入狀態；`App.tsx` 未登入時載入示範資料（`store.loadDemo()`），登入後才讀取會員自己的資料。
- `server/auth.ts`：會員、session、管理員操作與稽核；`server/handler.ts` 依登入狀態分派請求。
- `server/`：Node 後端。`gas/`：GAS 後端。兩者實作同一個協定，改協定時兩邊都要改，`tests/gas.test.ts` 會檢查資料表清單一致。

## 設計決策

- **曝險口徑**：帶符號數量 × 價格 × 契約乘數 × 每日目標槓桿 × 匯率，以目前 NAV 為分母。
- **期貨**：不計市值；未實現損益計入資產，已實現損益結算到現金。保證金是現金，不是曝險，也不是負債。
- **選擇權**：權利金是證券（賣出為負的市值）；曝險是 Delta 調整後的標的曝險。無法計算 Delta 時曝險以 0 計並警示。
- **負債**：貸款餘額加上為負的現金餘額。
- **還款來源**：外部資金還款計入累積投入並提高 NAV；組合內資金還款不改變 NAV。
- **不強制槓桿上限**：門檻只產生提醒。
- **空頭部位**：被動核心的建議不建立空頭；使用者自建的空頭計入 Gross/Net。
- **機構**：不預設任何券商或帳戶；資料表仍叫 `brokers`，以 `kind` 區分券商、銀行、交易所。
- **手續費**：依機構與商品類別的費率、折讓、最低費用與交易稅估算；實際金額以交易記錄為準。
- **GAS 儲存**：每列完整內容存在 `_json` 欄，其餘欄位只是鏡像。
- **價格歷史**：`priceHistory` 表存每日收盤與還原收盤；估值用收盤，基準報酬用還原收盤。
- **貸款剩餘期數**：依日期計算，餘額重新攤到剩餘期數。
- **合併指數**：是使用者自己資料上的一次性操作，不是全域設定：商品、配置目標（權重相加）、策略基準與快照的分指數曝險都改掛到保留的指數，被合併的指數移除，無法自動復原。預設資料仍把加權指數與台灣 50 分開。
- **兩種版本**：`VITE_EXFOLIO_EDITION=public` 建置公開版（`src/web/edition.ts`）。公開版一律使用瀏覽器儲存、不連任何後端、不顯示會員與 `fullOnly` 的頁面；報價來自 `quotes.json` 快照（`scripts/fetch-quotes.mts`，只含預設商品與匯率）與瀏覽器直連 Binance。會員系統與其他頁面的程式碼保留，只是不上線。
- **瀏覽器內的資料**：`src/web/localVault.ts`。所有操作（讀、存、加密、鎖定、清除）排成單一序列，並以 Web Locks 跨分頁互斥；每個操作使用開始時的金鑰；已加密的紀錄絕不會被寫回明文；`save` 會比對版本，另一個分頁先存過就回報衝突。AES-GCM，PBKDF2 60 萬次，金鑰只在分頁記憶體。公開版一律加密：未設定密碼時停在 `pages/auth/SetupPage.tsx`，只能用示範資料預覽；完整版的瀏覽器儲存模式則是可選。閒置 20 分鐘自動鎖定。
- **儲存結果**：`store.flush()` 回傳是否全部存妥，並會等待進行中的儲存。鎖定、變更加密設定前都要先確認成功，失敗就不繼續，以免丟掉未儲存的變更。
- **本機後端的請求來源**：`server/handler.ts` 的 `refusal()` 只接受 Host 為本機名稱（或 `EXFOLIO_ALLOWED_HOSTS`）且來源為同一網站的請求，擋掉其他網站的跨站寫入與 DNS rebinding。
- **CSP**：建置時由 `vite.config.ts` 注入；公開版只允許本站與 Binance 公開價格，完整版另外允許 Google 登入與 HTTPS 後端。開發伺服器不套用。辨識 worker 由 blob 啟動，因此繼承這份政策（直接由網址載入的 worker 在靜態主機上不受任何政策約束）。
- **截圖辨識引擎**：由 `scripts/vendor-ocr.mjs` 從 node_modules 複製到 `public/vendor/ocr/`（被 git 忽略），網站自己提供，不從 CDN 載入。
- **公式注入**：匯出的 CSV 與 GAS 寫入試算表的鏡像欄及欄名，凡以 `= + - @`（含全形、前有空白）或 tab／換行開頭的文字都加上前置單引號。CSV 的規則可逆：只移除自己加上的單引號，使用者原本輸入的會保留。
- **會員**：每位會員一個資料檔（Node：`data/users/<id>.json`）。密碼先在瀏覽器以 PBKDF2 延展，後端再以 scrypt 加鹽雜湊；session token 只存雜湊，30 天有效。第一個帳號是管理員；之後預設需審核，可改為開放註冊。
- **管理員檢視**：由會員自己的 `allowAdminView` 決定（預設開啟），一律唯讀並寫入稽核紀錄。`save` 永遠只寫呼叫者自己的資料。
- **Google 登入**：不會因為名稱相同就併入既有帳號；要綁定必須先登入再綁。
- **訪客預覽**：未登入時顯示 `demoData()` 的虛構組合，可在記憶體中操作但不儲存；報價代理與資料 API 仍需登入。
- **單人模式**：`EXFOLIO_AUTH=off` 關閉登入，使用 `data/exfolio.json`，只適合自己的電腦。
- **策略桶**：桶權益 = 桶現金 + 證券市值 + 衍生品未實現損益；貸款歸屬於動用交易所在的桶；各桶淨權益合計等於 NAV。
- **TWR**：在每個外部資金流日期切段再連乘；日期型資金流視為當日收盤後發生；視窗早於第一筆資金時從第一筆資金起算。
- **歷史估值**：沒有歷史匯率，非本位幣一律用目前匯率；缺價會列出，不以成本或猜測替代。
- **台灣期貨報價**：`taifex` 來源，商品代碼取近月契約，日盤與夜盤取較新的一筆；逐一請求並快取 90 秒。

## 已知限制

- 發布前的資安覆核由另一個模型獨立進行過三輪加一次複核（報告不在版本庫內）。第三輪後仍未處理的：GAS 的申請名額可被陌生人佔滿、配額可被耗用（沒有入口限流）（見 `gas/README.md`；管理員搶註已改由 `ADMIN_EMAILS` 解決）；登入節流可被用來鎖定特定帳號；備份還原只檢查大小與基本格式；公開版與同帳號其他 GitHub Pages 專案共用來源（同來源頁面可攔截 session 與資料，被竊的 session 在後端到期前仍有效；不在瀏覽器存資料只排除事後讀取，見 `docs/PRIVACY.md`）；Google 登入的 nonce 流程只在模擬的 tokeninfo 上測過；公開版的試算／會員流程沒有瀏覽器自動化實測；報價快照以整體成功率把關，沒有逐商品的新鮮度門檻；GAS 的公式防護未在真實的 Google Sheets 上驗證。

- Risk Lab：兩種模擬皆為資訊用途，不限制操作。壓力測試是瞬間衝擊近似；生存模擬的市場路徑為線性或指定日期的單次衝擊，槓桿 ETF 以每日目標槓桿逐日複利（模型，非預測）。期貨／永續合約帳戶的現金只作保證金，不支付生活支出與還款。

- GAS 後端（含會員系統）只在模擬的 Apps Script 服務上測過；`gas/README.md` 有部署後的驗證清單。密碼雜湊輪數、`getUuid()` 的隨機性、Drive 權限範圍都需要在真實環境確認。
- 報價來源是 Yahoo Finance、Binance 與期交所行情資訊網的公開端點，非授權行情，可能延遲或限流。台灣期貨取近月契約，含夜盤。
- 頁面互動的瀏覽器實測涵蓋：全部頁面載入、主題切換、機構表單、會員流程（註冊、審核、登入、唯讀檢視、撤回同意、登出）、歷史價格下載。CSV 匯入、備份還原、貸款與轉倉表單尚未逐一點過。
- 期交所行情資訊網對連續請求很敏感，曾在測試中整站回應 HTTP 520；夜盤報價的選擇邏輯只有單元測試覆蓋。
- 績效：核心被動與整體組合層級使用固定權重 composite benchmark，缺目標或歷史價格時留空；台灣期貨沒有歷史價格來源，相關期間會列為缺價。
- Google 登入需要架設者提供 OAuth 用戶端 ID；綁定既有帳號與多會員情境尚未逐項實測。
- 對帳單匯入精靈已完成：CSV／TSV 與截圖兩種來源，欄位對應、設定檔（`importProfiles`）、逐列檢查、影響預覽、防重複。引擎在 `src/core/statementImport.ts`（表格重建在 `ocrTable.ts`），截圖辨識在 `src/web/ocr.ts`（tesseract.js，瀏覽器內執行）。瀏覽器實測涵蓋一份 CSV 與一張虛構截圖的完整五步流程；截圖辨識會看錯個別字，需人工核對。

## 分工方式

- `main` 由專案擁有者或其授權的 agent 維護。其他工作在 task clone（`research task new exfolio <task>`，分支 `agent/<task>`）進行，完成後合併回 `main`。
- task clone 需要 `private/portfolio_management_spec.md` 時，由建立 task 的人手動複製進去；不可提交。
- 兩種 worker 都用過：本 session 的子 agent（sonnet），以及沙箱啟動器的 codex worker（`agent --provider codex --model gpt-5.6-terra|gpt-5.6-luna --env exfolio exfolio <task>`）。
- 沙箱 worker 沒有網路：啟動前要先在 task clone 裡 `npm ci`，並把任務說明放在 clone 的 `private/TASK.md`（已被 git 忽略）。研究環境 `exfolio`（`~/conda_envs/research-exfolio`，含 Node 與 Python）已登記在控制平面的 `config/environment.conf`。
- 共用檔案（`types.ts`、`store.ts`、`backend.ts`、`api.ts`、`App.tsx`、`components/ui.tsx`、`styles.css`）的修改要先協調，避免平行任務衝突。

## 隱私規則

- 個人財務資料、金鑰、後端網址與 token、規格文件都不進版本庫。
- 測試與範例只用虛構數字，機構名稱用「示範券商甲」這類虛構名稱。
- 提交者信箱使用 GitHub noreply；`npm run check:privacy` 會檢查。
