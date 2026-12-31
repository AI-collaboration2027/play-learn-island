# 玩學島 測試模式（第二版）使用說明

網址加 `?testMode=true`（例：`money-island/index.html?testMode=true`）才啟動；一般網址不載入 shared/testmode.js、不建立任何測試全域變數。
左上角會有紅色「測試模式」角標（不擋點擊）。

## 隔離
- 開啟時把正式 localStorage 複製到記憶體，所有讀寫只碰這份複本（同分頁另存 sessionStorage 的 `__xxcfd_test_sandbox__`）；真正的 localStorage 完全不寫。
- 對 supabase 的 POST/PUT/PATCH/DELETE/sendBeacon 一律擋下回 503，並把 Cloud.submitRun/lemonSubmit/pushSave/pushPlay/saveSettings 換成空殼。→ 不送成績、不上排行榜、不同步存檔。
- 成就：只會出現在測試複本裡，正式成就不會被動到（reset 後消失）。
- 家長 PIN／salt 不進狀態；指令不碰 PIN，鎖定與家長解鎖畫面由遊戲原邏輯彈出。
- 注意：就寢時段（預設 21:00–06:00）本來就會鎖，自動化測試請在白天或固定時鐘（如 Playwright page.clock.setFixedTime）。

## window.__PLAY_LEARN_STATE__（唯讀、凍結複本，約 0.25 秒內更新）
- schemaVersion(2)、buildVersion{engine}、testMode、seq、updatedAt
- page{path, gameId(platform-lobby|money-island|lemonade-3d), scene, window{width,height,devicePixelRatio}, webglEnabled}
- health{playedMinutesToday, dailyLimitMinutes, remainingSeconds, timeLimitTriggered, bedtimeLockTriggered, guardStatus, lockPopup{visible,kind(limit|bed|break|other),parentUnlockScreen}}
- account{mode(guest|nickname), nickname}
- progress{islandBadges[], lemonadeMeta{fame,shopLevel,upgrades,runs,days,bestProfit}}
- game：
  - 大廳 games[], todayProgress{playedMinutes}, saves
  - 檸檬水攤 inRun, seed, day, phase, wave, weather, cash, price, stock, stockNamed, recipe, recipeRatio, cupsSoldToday, revenueToday, costToday, ledgerToday, fame, hygiene, totalCupsSold, totalRevenue, lastDay, meta
  - 小小財富島 month, level, actionPoints, cash, deposit, principal, monthlyRate, interest{nextMonthInterest,lastSettled,totalEarned}, reserveFund, netWorth, loan, investValue, shops[], farm{open,level,plots,cows,hasHand,stock,sold,spent,made,used,care}, lastSettlement, lastSettlementFarm, score{basis,value,gameOver}
- sceneDiagnostics{webgl, rendererCaptured, camera{position,direction,fov,aspect}, objects[], markers[]}：每項含 id、visible、screen{x,y}、displaySize{w,h}、offScreen、occluded/occludedBy、distance。小島＝各建築錨點（3D）＋ DOM 地標 pin；檸檬水攤＝攤位/老闆/看板/顧客與其表情點、序號標記。
- test{sandboxedStorage, officialStorageWritesBlocked, cloudWritesBlocked, cloudBlockLog, seed, playtimeOffsetSeconds}

## 指令
- `__TEST_SET_PLAYTIME__(分鐘)` → 設測試的今日遊玩分鐘；39→40 約 1 秒內彈出鎖定，點「家長解鎖」出現輸入密碼畫面。
- `__TEST_FAST_FORWARD_DAY__()`（Promise）→ 小島走「結束這個月→結算」（含田園谷結算）；檸檬水攤走完一天；回傳 {before, after}。
- `__TEST_RESET_STATE__()` → 清掉測試存檔、重新載入頁面（再從正式存檔複製）。
- `__TEST_SET_SEED__(seed)` → 數字或字串；玩家操作當下的亂數（天氣、顧客、事件、開局種子）可重現。

## 2026-12-19 新增
- `__TEST_SET_PROGRESS__({level, cash, simulateLogin})`（小島）：只改隔離中的遊戲狀態。例：`{level:4, cash:800, simulateLogin:true}` 就能直接開拓田園谷。用它改過的進度，成績不會被真伺服器接受（本來就不送）。`simulateLogin` 只讓畫面把你當成「暱稱帳號」（顯示「測試帳號」），狀態 `account.simulated=true`。
- `__TEST_SUBMIT_RUN__()`：呼叫（已被替換成模擬版的）`Cloud.submitRun`，回傳 `{ok:true, simulated:true, record:{test:true,…}}`；遊戲結局畫面自己送成績時也走同一個模擬版。紀錄存在測試存檔，可在 `state.test.simulatedSubmissions` 看到。
- `__TEST_CLEAR_SUBMISSIONS__()`：清掉模擬送出紀錄（`__TEST_RESET_STATE__` 也會清）。
- 場景診斷新增：小島的 `boat`、`boat-sail`、`farm-island`、`cloud:0~5`（含不透明度）、`rock:0~11`；檸檬水攤的 `markers`（每位客人的編號 `mark:customer-N`、心情點 `emotion:customer-N`）與 `fx:react:*`（反應表情，含所屬客人編號）。每筆有 visible／screen／displaySize／offScreen／occluded。

## 2026-12-21 第三輪：點擊式測試面板（不需要 console）
- 只在網址加 `?testMode=true` 才會出現；右上角 🧪 小按鈕，點開展開面板（再點收合）。一般網址沒有面板、沒有 `__TEST_*`。
- 按鈕：遊玩 39 分／40 分、快速結算一天、重置測試狀態、Lv4＋$800＋模擬登入（僅小小財富島）、模擬送出成績、清除模擬紀錄、種子輸入＋套用。每次操作的回傳值/錯誤顯示在面板「最後一次結果」。
- 面板另有即時狀態摘要，以及「標記／物件診斷」清單（檸檬水攤：每位客人的數字、心情圖示的螢幕座標、像素大小、是否可見／在畫面外）。
- 全部操作只在隔離沙盒；不會顯示或繞過家長密碼，不寫正式存檔、不送 Supabase。
- 新診斷欄位：`spritePx`（標記像素大小）、`head:customer-N`（頭頂點）、`fx:*`。

## 2026-12-22 第四輪
- 診斷空白的根因：three.js r128 的 `render` 是建構子裡的「實例屬性」，不在 prototype，舊版改 prototype 永遠抓不到相機。現在：包裝 `THREE.WebGLRenderer` 建構子＋直接讀遊戲公開的 `diagHandles()`（相機/場景/畫布），面板顯示「取得來源」；WebGL 欄位與診斷清單同一來源，不會互相矛盾。
- 每位客人現在永遠有編號徽章（灰底＝站位編號；被點選後變綠色「先1、先2…」＝服務順序）。診斷清單逐位列出 `number:`／`emotion:`／`ratio:` 標記、螢幕座標、像素大小（`spritePx`）、可見狀態與 `head:customer-N` 頭頂點；離場客人以「N·離場」標示。
- 狀態新增 `health.lockPopup.pinInputShown`／`noPinNotice`；檸檬水攤 `game.price` 在進貨～訂價階段＝草稿價格，另有 `enginePrice`。
- 沒設家長密碼時鎖定畫面沒有輸入框是預期行為（避免小朋友自己解鎖），畫面會明確說明；設好密碼後才出現輸入框。
- 首頁（沒有 Guard）：`__TEST_SET_PLAYTIME__` 會寫入測試沙盒的今日遊玩時間；首頁到上限會跳「今天玩夠了」提示（遊戲內才真的鎖）。

## 2026-12-22 第五輪
- 診斷清單現在每位客人固定列三行：`number:`／`emotion:`／`ratio:`（沒有比率需求會明寫「沒有」），每行都寫「可見／隱藏」；`⚠被蓋住:` 表示這個標記被別的精靈（renderOrder 不低於它、畫面矩形重疊）或網頁元素（面板、選單）蓋住。
- 首頁診斷：沒有 3D 的頁面會寫「這個頁面沒有 3D 場景（正常，不是錯誤）」，不再誤報。
- 首頁：`__TEST_SET_PLAYTIME__` 會立即通知首頁，首頁上方「今天玩了 X / Y 分」同步，到上限立刻跳提示（有 ✕ 與「我知道了」）。
- 遊戲內鎖定畫面新增「回到玩學島首頁」按鈕（鎖定本身不能關閉）。

## 第六輪新增（QA6）
- **首頁進遊戲保留測試模式**：從 `index.html?testMode=true` 點任何遊戲連結，網址都會自動帶 `?testMode=true`。正常網址完全不動。
- **入口直接鎖定**：到達每日上限／就寢時間時，兩款遊戲的入口畫面一載入就顯示鎖定畫面（不用先按「繼續」）。測試：`__TEST_SET_PLAYTIME__(40)` 後從首頁點進遊戲。
- **診斷「被蓋住」**：被測試面板蓋住的標記不再算 `covered`，改成 `underTestPanel: true`（面板收合時應為 0 筆）。
- **檸檬水攤**：`Scene3D._testSpawn(list)`（僅除錯，直接排一波客人）、`Scene3D.qk()`（目前自動拉遠倍率）。

## 第七輪新增（QA7）
- **浮字**：客人結帳後的反應改成「只換臉」，不再生成漂浮圖示與「+$」浮字；結算畫面不再飛金幣。診斷 `floatText.count` 在每波開始與結算第一幀應為 0。攤位上的現金標籤與衛生臉是固定物件，不算浮字。
- **入場／離場**：客人直接出現在自己那一欄的走道上（小跳出現），走直線到站位；離場走直線到走道後縮小消失。鏡頭在客人出現前約 1 秒就依「最終站位」拉遠到位，沒到位最多等 1.8 秒。
- **回首頁**：測試模式下，所有站內「回首頁／進遊戲」連結（含鎖定畫面）自動帶 `?testMode=true`（`shared/testmode.js`，只在測試模式載入）。
- **長椅／盆栽**：會被切、或擋到價目牌／客人身體時自動往攤位方向挪，挪不開就收起來；狀態 `markState().edgeVisible` 可看。
- **標記圖層**：編號、比率、心情標記的繪製順序高於場景小圖示，不會被攤位罐子圖示蓋住。
- **調配方階段小圖示**：飛行食材、水花、罐子圖示一律限制在 40px 以內。

## 第八輪新增（檸檬水攤）
- 面板最上方固定摘要列（`#__tm_summary__`，sticky，不隨列表捲動）：浮字數｜身體被遮數｜標記被蓋數｜本波人數。診斷文字只在內容改變時更新，捲動位置保留。
- 按鈕「大波次 16 人」（需在服務階段）＝一鍵排 16 位客人入場；「讓他們離場」＝結算離場。程式入口：`__TEST_BIG_WAVE__(n)`、`__TEST_BIG_WAVE_LEAVE__()`。
- 診斷新增 `summary` 欄位（floatText / markerCovered / underTestPanel / bodyOccluded / boardHidden / wave / bodyList）；精靈圖示高度改用畫面方框公式量測，與肉眼一致。
- 站位依鏡頭透視錯開；面板收合有客人時沿用同一支廣角鏡頭；離場客人於下一波生成前強制清除；事件泡泡避開測試面板。

---

## 第九輪補充（大船入港、客人入場時間、鳥、診斷）

### 為什麼替代環境 12 秒、線上 26～57 秒？
根因是遊戲主迴圈把「每一幀最多往前走 0.05 秒」。畫面順暢（60 幀）時沒差；線上用軟體繪圖，常只有 6～10 幀，模擬就被拖慢 2～5 倍。已改成依真實時間前進（單幀上限 0.35 秒）。替代環境我用「把 requestAnimationFrame 改成 6 幀/秒」模擬低幀率，16 人 12～13 秒站定。線上真機幀率更低（<3 幀）時仍可能超過，請回報當時幀率。

### 客人怎麼走（檸檬水攤）
- 從碼頭那一側（左後方）沿走道進場；最外側站位的人先出發，後面的人在自己的位置轉彎，不橫穿別人。
- 速度固定（遠段 9.5、近段 7），出發間隔 0.2 秒，三條平行縱隊，兩條橫走道相隔 1.0。
- 等待期間「開始服務」按鈕顯示「客人走過來 n/總數（可先點客人預選順序）」。
- 離場走回碼頭；下一波生成時，上一波還在畫面內的人會被清掉（正常情況下等待最多 6 秒讓他們走遠）。
- 前景路燈移到左右兩側並縮小 30%。

### 診斷（測試面板）
- 摘要的「身體被遮」現在包含：站定被擋、走動中兩人在畫面上重疊超過 40%、被測試面板蓋住超過 20%。另有 bodyOverlap、bodyUnderPanel 欄位。
- 價目牌：27 個取樣點中 ≥7 點被擋才算被遮；原始點數在 boardBlockedPoints。
- 浮字數＝畫面上看得到的浮字（total＝場景全部）。診斷每次先同步相機矩陣，位置與當下畫面同一幀；但診斷結果最多快取 0.4 秒，截圖請等 0.5 秒再比對。
- 展開測試面板時，鏡頭會自動拉遠，讓站位不跑到面板底下。

### 大船入港鏡頭
- 檸檬水攤：每天開始（進貨、配方、訂價階段）船進港與遊客下船時，鏡頭抬高拉到碼頭，最多 20 秒；按「開始服務」或拖曳立刻回到攤位。
- 財富島：每次開啟遊戲的第一批船，鏡頭拉到碼頭，最多 20 秒；點畫面、點建築圖示或底部按鈕立刻回到小島。
- 觀察方式：重新整理頁面（財富島登入後），或檸檬水攤開新的一天，等 3～20 秒。

### 小鳥
- 檸檬水攤：4 隻鳥沿畫面上方一條直線由一側飛到另一側，頭朝飛行方向，約每 10 秒有一隻飛過；高度會跟著鏡頭自動調整，永遠在畫面上方。（船入港鏡頭那 20 秒不會看到。）
- 財富島：新增 3 隻海鷗，從島的上空橫向飛過。
- 觀察方式：在檸檬水攤選好天氣後，等船入港鏡頭結束（約 20 秒），看畫面上方；以前看不到是因為鳥飛在畫面外。

### 價格
重載「繼續上次那一局」後，畫面上的價格改成與引擎一致（以前會被重設成 28，下一波悄悄改價，造成同一天混有兩種價格）。

---

## 第十輪補充

### 田園谷入口與解鎖條件
- 入口：財富島主畫面上，島上的「田園谷」圖示（地圖釘），在遠處的農場島。
- 還沒解鎖時圖示寫「田園谷・Lv4 解鎖」（灰色）；達到等級後圖示變成可以點，點開後按「開拓」。
- 條件：玩家等級 Lv4 以上，並且付開拓費 500 金幣（會隨通膨調整）。開拓成功後圖示變成「田園谷 前往／管理」。
- 測試面板的「設 Lv4＋800＋模擬登入」可以直接跳過條件（只在 testMode）。

### 展開面板、鏡頭
- 鏡頭現在用「畫布真正看得到的範圍」（扣掉被視窗切掉、被下方面板蓋住的部分）來決定拉遠多少，展開測試面板時也一樣，不需要捲動。
- 大船入港鏡頭同樣避開下方面板，把船和 5 位遊客放在面板上方。拖曳、點畫面、滾輪或開始服務都會立刻取消，回到攤位／小島，之後不再回到船鏡頭（直到下一次進港）。
- 財富島主畫面稍微往前看，島的下緣不被底部按鈕切到。

### 價格
- 開始畫面的價目牌直接顯示存檔的價格（以前要按「繼續」才變）。

### 海鷗（財富島）
- 3 隻海鷗同向（往左）飛過島的上空，頭朝飛行方向，可同時看到 3 隻。

---

## 第十一輪補充

### 如何驗證測試遊玩不影響正式進度（隔離）
測試面板有「正式存檔指紋」按鈕（或在 console 呼叫 `__TEST_OFFICIAL_SNAPSHOT__()`）。它直接讀「真正的」localStorage，回傳 `{keys, hash, bytes}`。
1. 加 `?testMode=true` 開遊戲，先按一次「正式存檔指紋」，記下 hash。
2. 隨便玩（大波次、快速結算、設 Lv4、模擬送出成績……）。
3. 再按一次，hash 與 keys 一樣＝正式存檔完全沒被動到。
4. 想跟一般模式對照：在「不加 testMode」的同一個網站分頁，開 console 貼上這段，得到的 keys、hash 與上面一樣：
```
(()=>{let s='';const ks=Object.keys(localStorage).sort();ks.forEach(k=>s+=k+'='+localStorage.getItem(k)+'\n');let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))|0;return {keys:ks.length,hash:h,bytes:s.length}})()
```
5. 首頁「今日 n/40 分鐘」也是讀正式存檔，測試前後不變。

### 摘要為什麼不再跳動
診斷加了「遲滯」：一個人要連續 2 次診斷（約 1 秒）都被遮／重疊／在面板底下才算，連續 2 次都沒事才解除。檢查「診斷抓得到」：人為讓兩個客人疊在一起，3 秒內摘要會變成 ≥1。摘要新增 `panelRect`（診斷用的測試面板範圍），線上若數字和眼睛不一致，請把這個一起回報。

### 測試面板按鈕
收合按鈕固定在「看得到的畫面」右上角（會跟著頁面縮放、捲動修正位置），滑鼠可點。

### 大船入港鏡頭（改版）
- 鏡頭固定從碼頭左前方看，並用船、碼頭、遊客的範圍自動算距離與位置，讓整艘船和碼頭都在「看得到的範圍」內（扣掉下方面板）。以前遊客走出來時被船身擋住，現在碼頭在船的前方，遊客不被船擋。
- 檸檬水攤：遊客走到碼頭盡頭再消失，整段約 14 秒；鏡頭最多 34 秒。
- 財富島：船要進到遊戲畫面（不是登入／標題畫面）之後才開始進港，所以「繼續上次那一局」也一定看得到。點畫面、建築圖示或底部按鈕就取消。
- 財富島展開測試面板時，島會往左挪一些，右緣建築與標籤不被面板蓋住。

---

## 第十二輪補充

### 檸檬水攤：遊客「碼頭是空的」的真正原因
- 遊客下船時，走路動畫讀的計時值沒有先設定 → 變成「不是數字」→ 整個人物的矩陣壞掉 → 3D 引擎不畫（人在場景裡、數量也對，就是看不到）。客人與店長有先設定所以正常，只有遊客漏了。已在生成時設定，並在走路動畫裡加保護（沒有計時值就當 0）。
- 船原本要 12 秒才靠岸，遊客靠岸後才出現；你只等 6～8 秒就會看到空碼頭。現在：船鏡頭一開始就進港，約 3.5 秒靠岸，遊客每 0.6 秒下一位，約 5～8 秒內 5 位全部在碼頭上；遊客放大（約 1.35 倍），整段約 14 秒才走完。
- 財富島同樣縮短：船約 3.5 秒靠岸，遊客每 0.6 秒一位、走慢一點，5 位會「同時」在碼頭上約 8 秒。

### 測試面板展開時（兩款）
- 檸檬水：3D 畫面會「變窄」，讓出右邊那欄給測試面板，鏡頭自動把攤位與客人全排進變窄後的畫面 → 人不可能跑到面板底下（診斷也不會再報「面板底下」）。收起面板就恢復全寬。
- 財富島：右緣的標籤（例如「椰風灣・Lv6 解鎖」）會停在測試面板的左邊，不被蓋住。

### 「看全鎮」與「收起面板看全景」按鈕
改放在畫面左上（日期膠囊下方），不再貼畫面下緣，也不會被右側的測試面板蓋住；視窗被切、面板展開時都在畫面內、滑鼠點得到。

### 這一輪我是怎麼驗證的（重要）
這一輪的容器裡，瀏覽器可以跑軟體 WebGL（SwiftShader）並載入真正的 three.js r128，所以下列項目是「真實渲染 + 截圖」驗證，不是替代環境：遊客可見、船鏡頭、16 人摘要、財富島標籤位置。但仍不是你的雲端桌面瀏覽器／手機，幀率與視窗大小不同，請線上再確認。
