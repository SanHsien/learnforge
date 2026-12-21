# LearnForge repository review

## 2026-12-21｜Windows 轉錄復原標記

修復提交 `9babdc3`。新增的 [Windows CI](https://github.com/SanHsien/learnforge/actions/runs/50744087930) 發現以預設權限建立的標記無法通過私有檔案檢查。現在建立時明定使用者 SID 與受保護的 ACL，保留原本符合條件的繼承式標記。測試覆蓋拒絕覆寫、硬連結及外部檔案。

## 2026-12-21｜補齊例行回歸

修復提交 `1a59287`。

- Linux 測試探索會略過 Windows 專屬案例。main 與 PR 的 CI 新增 Windows 工作，執行本機伺服器、私有目錄權限與開機清理測試，包含 Job 關閉失敗後仍回收子程序。
- 用等量題組取代光學組，原先總數仍為 134，錯誤直到模型推論才顯現。摘要現在先比對 18 組名稱、唯一性與各組題數。測試涵蓋缺組、重複組及完整清單。完整清單測試使用模擬評分，未重測 E5 準確率。
- 已核對先前的新題與 Linux 回收紀錄。正式家教評分、私有部署及條件式工作依 [ROADMAP](ROADMAP.md) 保留。

## 2026-12-21｜身分、同步與資料庫權限

修復提交 `c96178d`。核對 OIDC 回呼、舊工作階段撤銷、交易失敗回滾、同步身分與操作重送。資料庫成功寫入回傳原版加一，前端卻接受任意非負版本。已拒絕原版與跳號回覆，驗證兩次異常後仍以相同操作內容重試。

- 權限測試在遷移後逐表核對應用、身分、維護三角色的有效權限，含欄位授權。直接讀取限應用角色及啟用列級隔離的指定資料表。另限制身分與維護角色可執行的 SECURITY DEFINER 函式。
- OCR 不再將物件轉成教材字串，異常時仍須回收工作程序。
- 語意搜尋評量在推論前拒絕空題組、空教材清單與無效索引，避免負索引意外指向最後一段。
- 新增內附套件比對。Mammoth 授權文字忽略行尾空白，客製 Tesseract 主程式只確認初始化取消與逾時選項，其餘檔案與安裝套件比對。這不等同第三方原始碼稽核。

## 2026-12-21｜前端切換、媒體回收、模型評量與部署手冊

修復提交 `2b23a13`。本輪核對下列失敗路徑，私有部署與模型品質實測範圍仍依 ROADMAP 及驗收清冊。

- 前端切換學習者時立即隱藏工作區、取消匯入並清空舊科目。學習者、科目及工作區查詢忽略過期結果。Chromium 合成測試涵蓋同一事件內的狀態、Home 鍵切換及家教遲到回覆。
- 核對 DOCX、PDF 與 OCR 結束處理、暫存目錄監看、Linux cgroup 和 macOS 程序群組的回收責任。Windows 恢復程序失敗且 Job 關閉也失敗時，仍嘗試終止並等待子程序，保留清理錯誤。雙重失敗以模擬測試重現。
- 語意搜尋總表在載入模型前核對 134 題，避免缺整組仍按縮小的分母報告成功。另核對家教五題缺件、混用模型版本及轉錄評分測試。本次只驗證評量工具與題數，未重跑模型品質評量。
- 比對部署授權、Vault 隔離復原入口、維護腳本與 systemd 單元。維護手冊重跑安裝時保留既有環境檔，啟動前加入單元檢查。未操作正式環境。

### 轉錄評量修復

2026-12-21 `9098cd3` 修正算式評量把 0.4+5=9 的尾段當作 4+5=9 的問題。固定語料輸出改為只建立新檔，任一檔名已存在就拒絕覆寫，並撤回本次新增的檔案。重跑請指定新的輸出目錄。19 項評量測試通過，未重新執行真實模型推論。

## 2026-12-21｜維護與部署審查

修復提交 `057cd9c`。

- 依賴掃描及推送觸發條件補上 .yaml。解析帶引號的 uses，避免下一行的註解誤停版本檢查。
- PostgreSQL 維護連線拒絕零、負數與非數字逾時，未設定時沿用 10 秒。
- 世代下限相同時使用共享列鎖，避免每次授權都重寫資料列。整合測試比對前後的 PostgreSQL 資料列位置，另保留升版及回滾拒絕測試。既有部署須由管理員單獨更新函式，不能重跑整份建庫腳本。

## 2026-12-20｜跨模組審查

修復提交 `efc7257`，各項均附回歸測試。

- 單科匯出與匯入共用 4 MiB 限制，按 UTF-8 位元組計算。過大時提示改用完整備份，避免下載後無法匯入。
- SRT、WebVTT 除了格式，也檢查分秒範圍及結束時間晚於開始時間。
- 還原前要求資料庫 ID 與服務回傳的指紋為字串，拒絕缺值和可被轉成字串的陣列。
- 家教供應商中斷 HTTP 回覆時，轉成既有錯誤訊息，不顯示部分回覆。

審查範圍包含前端匯入與匯出、OCR 限制、搜尋向量、家教同意與傳輸、後端還原及先前的儲存審查。SQL 權限與工作流程採靜態篩查，平台腳本以語法與可執行測試為主。這些檢查不涵蓋逐行獨立安全稽核或所有平台實機驗收。

本機 Node 139 項通過，Python 130 項通過、27 項跳過。

## 2026-12-20｜資料一致性審查

修復提交 `3d6cfcb`。以合成資料重現前兩項，第三項由交易範圍審查發現。

- 跨時區作答原先按時間字串排序，可能把較早的答案當成最新答案。清單、單科和完整備份、同步匯出均改按實際時間排序，保留原時間字串。
- 教材歷程若含比目前更高的版本，下次儲存可能撞到已存在的版本。匯入及同步拒絕超前版本，也拒絕有內容卻宣告零版的明列歷程。舊式未附歷程的備份仍可遷移。
- 單科匯出原先分次讀取，可能混用不同時點的教材與作答。現在與同步共用單一 IndexedDB 唯讀交易。

本機 Node 測試 136 項通過。Python 工具測試 156 項中 129 項通過、27 項跳過。正式部署及獨立安全審查範圍仍見 [ROADMAP](ROADMAP.md)。

## 2026-12-19｜CodeQL 維護

`06c109a` 將 init 與 analyze 固定至 v4.39.7 的完整 commit SHA。[Dependency freshness](https://github.com/SanHsien/learnforge/actions/runs/50460775128) 與 [CodeQL](https://github.com/SanHsien/learnforge/actions/runs/50460775165) 通過。

## 2026-12-19｜P4 復原與維運

清理演練從 journal 告警延伸至修復設定後由 systemd 計時器觸發實際 PostgreSQL 清理。以專用維護角色核對過期資料與有效資料，外部送達仍待正式環境驗收。

2026-12-19 `ce3cadb` 修正重新加入檢查，從 sys/leader 讀取角色，從本機 status 讀取 Raft 索引。舊主節點沿用原磁碟，必須以本機 Raft 套用索引證明已同步 v3，才能終止接管中的主節點。驗收要求再度選主、解密前三代密文並提交 v4。範圍限單機 Docker 內部網路。

`27b03b7` 補上 Vault 儲存復原。移除來源後，在新節點還原 Raft 快照，兩代 Transit 密文均可解密（[CI 50456391338](https://github.com/SanHsien/learnforge/actions/runs/50456391338)）。[部署授權](docs/P4-DEPLOYMENT-RUNBOOK.md)與[清理告警](docs/P4-EPOCH-MAINTENANCE-RUNBOOK.md)收錄操作與失敗處理。`57f2773` 以第一與第三份解封，還原後擴至三個投票節點，強制終止主節點，新主節點解密 v1/v2 並完成 v3 加解密（[CI 50461443414](https://github.com/SanHsien/learnforge/actions/runs/50461443414)）。正式部署授權、金鑰保管與外部告警送達待實機驗收。

## 2026-12-19｜P3 評量工具

Chrome 已覆蓋 OpenAI、Anthropic、Google 三種請求格式、憑證標頭與回覆解析。測試在送出 HTTP 前攔截，沒有使用真實金鑰。

2026-12-19 `5afdd2d` 修復以 N/A 代替評分者、同意證據等必填文字仍能通過的問題，並依規準限制日期格式。CI 加入逐欄負向測試。格式檢查無法證明評分者身分或回覆真實性。

2026-12-19 修復 `4e64c77`。首次 Chromium CI 因共用工具匯入 PIL 失敗，已在隔離環境固定安裝 Pillow 13.0.0。

Chrome 合成 T1–T5 已驗證教材、作答摘要、歷史選擇與逐次同意，外部請求為零。CI 使用 Chromium 重測。教學品質仍缺真實供應商回覆及人工評分，詳見[評量規準](docs/P3-EVALUATION.md)。

`feb61e7` 新增人工評分彙整。`c41b2a3` 拒絕未評量紀錄，限制結果為家教評分。合成案例驗證通過、未達標、資料不全三種退出碼。搜尋摘要以原版 E5 跑完 18 組 134/134，模擬全錯為 0/134，退出碼 1。

## 2026-12-19｜P3 跨領域答案檢查

`0de8f78` 固定 24 題。原版 E5 以 `--applied` 首測 21/24（圖書館 6/8、紡織 7/8、製圖 8/8）。教材提到相關主題，卻未提供續借次數、申請文件或最早種植地。

`d1d0e1d` 依問句檢查次數、文件與地理起源線索，另以補考、入境和造紙案例測試。新題回歸 24/24，既有四組合計 110/110。獨立成績採首測，詞彙線索仍可能漏掉其他表述。

## 2026-12-18｜P3 跨領域與保留題

`23fd683` 固定題目。天文與烹飪首測 11/16。短成因題多收段落，明確比較題漏掉低於門檻的第二項，日期、溫度與期限題則只匹配主題。`67d9e39` 縮小成因題分差，明確比較雙方均出現在教材時才放寬詞面匹配，並檢查日期、屬性及時間單位。原版 E5 重測 `--cross-domain` 16/16、`--all` 62/62、`--transfer` 24/24。

提交修正後首次執行 `--reserve`，光學 7/8。第 6 題詢問平面鏡製作流程，系統誤收描述成像的段落（0.8711）。2026-12-18 `c66fea4` 修正流程誤配。明確詢問流程、步驟或程序時，檢查順序詞、編號或流程標記。申請、烘焙與備份案例涵蓋正反例。光學回歸 8/8，原題 102/102。光學獨立首測仍記為 7/8。

## 2026-12-18｜P3 跨領域搜尋

`8e88b28` 先固定地質、網路、音樂共 24 題，原版 E5 首測 16/24（5、6、5）。`d63c82c` 修正數值證據、計算目標與短問句分差，重測 20/24（6、7、7），首測答對的題目全數保留。原 62 題仍全對。用 `tools/evaluate_semantic_search.py` 搭配模型目錄分別執行 `--transfer` 和 `--all`。

獨立泛化成績採首測 16/24。2026-12-18 `2cc0eb0` 修正剩餘四題。地質 1、音樂 1 的相近段落分數高於正解，改在候選中優先保留符合岩漿、頻率用語的段落。地質 8、網路 8 的弱匹配缺少指定主題，新增成分與原理問句的主題檢查。原版 E5 重測從 20/24 提高至 24/24，原題維持 62/62。兩組題目都已參與規則調整。

## 2026-12-18｜P3 六題搜尋回歸

- `60471a6` 依教材補充真空、磁極及生產成本用語，找回物理 2、4 與經濟 5，從 56/62 提升至 59/62。
- `e8f59e4` 補充霧形成與活化能用語，數量相等時優先採用同時涵蓋兩方的段落，修正延伸 2、化學 1、經濟 3。原版 E5 以 `--all` 重測九組共 62/62。這六題參與規則調整，另需用獨立新題評估泛化能力。

## 2026-12-18｜P3 無答案誤配

`39af006` 修正延伸 7、金融 6、統計 6。對分數低於 0.87 的候選段落，時事數值題檢查數字，計算題檢查目標詞或公式線索。原版 E5 重測從 53/62 提高至 56/62（90.3%）。仍有延伸 2、化學 1 多收段落，物理 2、4 和經濟 5 漏搜，經濟 3 選錯段落。這批開發題用於調整規則，數字或公式本身無法保證答案正確。

## 2026-12-18｜P3 複合問句漏搜

`64371ff` 修正延伸題 1。複合問句與首段、候選段共用連續兩個中文字時，允許分差至 0.03，最低分仍為 0.85。原版 E5 重測找齊蒸發過程及冷卻效果，延伸組由 4/7 升至 5/7，總計 53/62（85.5%）。其餘 9 題仍未匹配。共用字詞可能引入誤配，需用新題檢查。

## 2026-12-16｜P3 搜尋誤配與漏搜

`ed4d668` 將至少 10 字且符合單一問句規則的中文查詢分差縮至 0.008，短問句與比較題保留 0.015。原版 E5 以 `--all` 重測由 48/62 提高至 52/62（83.9%）。物理 1、生物 2、經濟 4、統計 2 各排除一筆誤配。當時待新題驗證，後續已擴充至 18 組 134 題，見本檔原版 E5 評量紀錄。

- 延伸 1 的第二筆正解落後 0.024。物理 2、4 及經濟 5 的正解均低於 0.85。經濟 3 正解只有 0.842，錯誤段落達 0.851。
- 延伸 2 蒸發排在凝結前，化學 1 催化與電解只差 0.0025，兩題都多收一段。
- 延伸 7、金融 6、統計 6 缺少答案，模型仍把相關主題排到 0.852 至 0.862。直接降低門檻會保留這些誤配。

## 2026-12-16｜P3 語意搜尋

`3258dc5` 修正重複段落占用結果名額及切片末尾重複收錄。5 項單元測試通過，涵蓋 280／281 字邊界與同分排序。原版模型重測為 47/62。2026-12-16 `4a5f03c` 修正上限與下限相反的誤配，經濟組由 4/8 提高至 5/8，總計 48/62。

## 2026-12-16｜P4 Chromium 雙裝置加密同步

修正測試使用未獲 Vault 授權的家庭金鑰，改在授權家庭新增科目，依家庭、學習者與科目 ID 選取（`f2930e7`，[CI 49800833974](https://github.com/SanHsien/learnforge/actions/runs/49800833974) 通過）。

兩個獨立 Chromium 環境經 HTTPS 操作實際 API，驗證同意後上傳、第二台建立本機資料、更新與還原。PostgreSQL TLS 查回第 2 版密文，未含測試明文標記，Vault 解密後與兩端資料一致。測試預置合成登入工作階段，僅對臨時憑證公鑰放行。2026-12-16 因缺少私有部署網址與 OIDC 供應商設定，正式 OIDC 登入與瀏覽器憑證信任本階段不驗收，正式啟用前須補驗。

## 2026-12-14｜P4 清理排程與告警

批次上限警告及未到期資料保留（d22fa69，2026-12-14）已通過 PostgreSQL CI 49138887699；systemd 失敗事件、journal error 與 timer 啟動（415f0db，2026-12-14）已通過隔離 Linux CI 49139255982、CodeQL 49139255950。正式部署登入身分、正常排程執行與外部告警送達仍待驗收。隔離 OIDC HTTPS discovery、token、JWKS、授權碼重放拒絕及 PostgreSQL TLS session 核發／撤銷（46bda29，2026-12-14）已通過 CI 49140804834、CodeQL 49140804874；正式外部供應商、瀏覽器回呼及同步端到端仍待驗收。雙 Session HTTP 加密同步（58b1bea，2026-12-14）已通過實際 Vault 與 PostgreSQL TLS 隔離 CI 49142402982、CodeQL 49142402961，涵蓋雙向版本歷史、錯誤 CSRF、衝突、未登入拒絕與密文儲存；未涵蓋正式部署或真實瀏覽器。獨立 PostgreSQL 防回滾叢集（ff12e09，2026-12-14）已通過 CI 49143413334 與 CodeQL 49143413339，涵蓋不同叢集識別碼、專用 CA/SPKI、持久世代下限及權威回滾拒絕；正式獨立管理及備份回滾仍待驗收。三叢集隔離（34563b2，2026-12-14）已通過 CI 49144889364、CodeQL 49144889282，涵蓋應用／身分、權威及世代下限各自的叢集識別碼、權威與下限專用 TLS 及權威回滾拒絕。

## 2026-12-13｜P4 家庭資料加密

PR #39 (55713dc) merged; CI 49115317673 and CodeQL 49115317574 passed. Fixed a mutable scope during asynchronous key rotation (982fb4c, 2026-12-13); focused regression 3/3 passed. Encrypted persistence (73bb1ac), household migration (f9312ba), and encrypted import (6f547b6) implemented 2026-12-13; PR #41 CI 49128128647 and CodeQL 49128128643 passed at 6f547b6. Vault Transit adapter and startup injection implemented 2026-12-13; synthetic transport tests 3/3 passed. Owner-only migration API implemented in 9f1f4fd (2026-12-13). Migration 029 defaults new households to encrypted scopes and preserves existing migration state; PostgreSQL CI 49130585920 and CodeQL 49130585795 passed at 0db974d. Migration 030 adds membership-scoped encryptionRequired to account discovery; CI 49132081997 and CodeQL 49132081954 passed at 33a45e8. Vault Transit lifecycle response compatibility fixed in ac2a664 (2026-12-14; CI 49134496500, CodeQL 49134496368 passed). Combined isolated Vault lifecycle and PostgreSQL encrypted backup/restore acceptance passed at 66a09b9 (2026-12-14; CI 49135670898, CodeQL 49135670905). Household owner encryption UI (15443f6, 2026-12-14) adds explicit consent, account/session revalidation, failure recovery and policy confirmation; synthetic Chromium account smoke and 19 focused API/sync tests passed. Production KMS and restore acceptance remain pending.

## 2026-12-13｜P4 PostgreSQL 公鑰指紋與執行中部署授權

PR #33（ad280e4）已合併，CI 49105706259 與 CodeQL 49105706312 成功，合成 PostgreSQL TLS／HTTPS 整合包含正確、錯誤及輪替重疊公鑰指紋。執行中授權原先只在啟動檢查；本輪加入每次 HTTP 請求前重新檢查、失敗回傳 503 與程序內最高世代下限。2026-12-13：新增獨立 PostgreSQL 持久世代下限及還原／部署共用檢查，PR #35（4f91c1e），Node 112/112；合成 PostgreSQL／HTTPS 整合 CI 49110368517、CodeQL 49110368494 均成功；正式獨立防回滾、實例隔離與在途請求撤權仍待驗收。 2026-12-13：PR #37（bcb1e25）新增提交前權威與持久世代重新檢查及獨立檢查連線池，Node 116/116、CI 49113191934、CodeQL 49113191935 成功；權威決策與 COMMIT 之間仍有競爭窗口。 2026-12-13：PR #38（33ae49a）已合併，提交前核對實際交易連線的資料庫、叢集、位址、連接埠與角色；Node 117/117、CI 49114090696、CodeQL 49114090734 成功。

## 2026-12-13｜P4 PostgreSQL 維護連線 TLS

PR #32（3adb813）已合併，CI 49104814272 的 PostgreSQL TCP 維護 TLS 整合及連線政策測試成功，CodeQL 49104814267 成功。維護腳本強制 TCP verify-full 與 TLS 1.2，保留明確指定的本機 Unix socket。正式維護連線信任根與實例隔離仍待驗收。

## 2026-12-13｜P4 PostgreSQL TLS 連線驗證

PR #31（fb37058）要求五個正式 Node 資料庫連線池使用角色專用 CA、主機身分驗證及 TLS 1.2 以上，禁止 URL 查詢參數覆寫連線安全設定。合成 PostgreSQL TLS 整合涵蓋正向連線、錯誤主機名、錯誤 CA 及 URL 覆寫拒絕。歷史 CI 49103588132、CodeQL 49103588108 記錄為成功。正式環境的憑證隔離、輪替、實例證明及獨立防回滾仍待驗收；shell 資料庫操作入口尚需另行稽核。

## 2026-12-13｜P4 PostgreSQL 叢集識別權限

CI 49102346456 發現 PostgreSQL 預設允許直接執行 pg_control_system()，修復 39ffe60 於應用資料庫撤銷 PUBLIC EXECUTE，保留受限 SECURITY DEFINER 入口。PR #29（3f92596）已合併，PostgreSQL／HTTPS 整合 CI 49102572887 與 CodeQL 49102572890 成功。

## 2026-12-12｜Linux cgroup 測試競爭

CI 48962325060 的 watchdog 回歸在 PID marker 尚未寫完時讀到空字串；修復 d198113 改為暫存檔寫完後原子替換。Windows 語法檢查通過，後續 [CI 50741590392](https://github.com/SanHsien/learnforge/actions/runs/50741590392) 的 Linux delegated cgroup v2 與轉錄測試通過。

## 2026-12-12｜P4 家庭匯入與授權資料讀取

監護人指派回歸修正（8ad09c3），CI 48957544026、CodeQL 48957543970 通過。家庭匯入（95f8211）驗證 owner 授權、同名隔離、RLS、撤權及交易回滾，CI 48958929580、CodeQL 48958929538 通過。新增指定家庭／學習者／科目的唯讀 API，Node 73/73 通過；此版遠端 CI 待驗證。

## 2026-12-12｜P4 科目建立

新增 009 migration、科目建立 API 與 HTTP／SQL 授權回歸（5c6aaeb）；CI 48955424377、CodeQL 48955424339、freshness 48955424379 通過。

撤權交易在 010 migration 統一帳號鎖順序並於鎖定後重新檢查 actor session；新增雙連線 stale-owner 回歸（3b22331，2026-12-12），CI 48955772297、CodeQL 48955772246 通過。

## 2026-12-12｜P4 家庭成員邀請

撤權修復 2846bd7：PostgreSQL CI 48953091014、CodeQL 48953091028、dependency freshness 48953091053 通過。008 migration 修正邀請帳號鎖順序、阻擋重複有效邀請，新增跨家庭及目標帳號接受測試。Node 66/66 通過；141424a 的 PostgreSQL CI 48954673390、CodeQL 48954673406、dependency freshness 48954673356 均通過。補充資料存取交易、參數綁定與回滾回歸。

## 2026-12-12｜P4 Session 原子輪替

修復 OIDC callback 分開核發及撤銷 session 的交易一致性問題（`f571927`，2026-12-12）。PostgreSQL 單一交易輪替，失敗回滾、已撤銷 token 重放拒絕及最小權限回歸；Node 62/62、CI 48942267244、CodeQL 48942267188、dependency freshness 48942267259 通過。雙連線競爭測試（`e573270`，2026-12-12）CI 48943791314、CodeQL 48943791343、dependency freshness 48943791395 均成功；完整撤權待驗收。失效 cookie 登入復原修復（`58894ca`，2026-12-12），callback 綁定登入開始的 cookie，保留活躍 session 的原子輪替。

## 2026-12-11｜P2 與維護文件

P2 `b27e149` 已交付：知識點、題庫、逐題複習、錯題本與掌握證據。既有紀錄為 Node 42/42、Chrome 合成資料驗收、CI 48803470334 與 CodeQL 48803470348 成功。README 精簡啟動入口，轉錄細節移至 [TRANSCRIPTION](docs/TRANSCRIPTION.md)，新增 [CHANGELOG](CHANGELOG.md)。完整備份已加入；Node 44/44、Chrome 合成資料匯出、還原、跨人隔離、題庫引用與雜湊竄改拒絕通過。2026-12-11 修復舊版教材歷史引用無法再次匯入的問題（`fb49732`）。完整備份 CI 48806884218、CodeQL 48806884303 均成功，耗時分別 40、64 秒。工作流程成本檢視完成：13 個 workflow 中，CI、CodeQL、dependency freshness 已有併發取消機制；其餘 10 個平台或影音專項驗收僅手動觸發。保留既有觸發條件與安全檢查。12 月 9 日 freshness 48295807877 警示 CodeQL Action v4.39.5，已更新至 v4.39.6 的固定 commit；維護提交 `70330fc` 的 CI 48807861537、CodeQL 48807861515 與 dependency freshness 48807861615 均成功。


## 2026-12-06｜目前審查（基準 24aeab0）

| 優先級 | 發現與處置 |
| --- | --- |
| P1 | `package.json` 原預設 npx 靜態服務未明確綁定 loopback，且可能提供 repo 根目錄內容。改採既有 `tools/local_server.py` 的 loopback 與靜態資源白名單，避免臨時下載未固定版本的 http-server；舊 localhost origin 已提供 opt-in 匯出遷移入口，合成資料 Chromium 實測完成（2026-12-06，`d66ab42`）。 |
| P1 | `src/material-import.js` 的 PDF/DOCX 檔案與文字輸出限制不能單獨證明解壓及解析期間資源有界。已加入 PDF 圖像及文字限制（2026-12-06，`6175cc0`）和 DOCX ZIP 展開限制（`91ad4a5`）；DOCX 負向回歸已有證據，PDF 專項 Chromium 3/3（正常、101 頁、十萬字元）及 Node 38/38，取消錯誤修復 `4c46ebd`（2026-12-06）。 |
| P1 | 程序隔離、OCR 壓力與異常退出暫存復原已有代表性實測，詳見驗收清冊；macOS 硬記憶體限制、通用 POSIX 逃逸、長期 OCR 硬上限、OS 永久拒絕及實際斷電維持已知限制。 |
| P2 | dependency freshness workflow 原硬編碼 repo 名稱，改採 GitHub 提供的 `GITHUB_REPOSITORY`。 |
| P2 | 品牌改為 LearnForge，保留舊 IndexedDB、備份 schema 與轉錄目錄識別碼；README、ROADMAP、SECURITY 與架構文件同步。 |

2026-12-06：品牌、啟動入口及相依檢查修正 commit `0d75cc6b60152fcda3f3b4f3f95c5a231c42b8be`。Node 36/36、freshness 19/19、HTTP 33 通過、10 略過，npm audit 0。HTTP 回歸另有受控程序回收未確認警告。

新增發現：`SimpleHTTPRequestHandler` 原繼承的 HEAD 未套用 GET 白名單及 Host 檢查，可能暴露非公開檔案存在與大小。統一 GET/HEAD 存取控制，並禁止 HEAD 取得 session。修復 commit `39d9a5396e96f9bca2575c412ff08d45d9ddfcac`（2026-12-06）；專項 1/1、HTTP 回歸 33 通過及 10 略過。

2026-12-06：修正教材副檔名繼承屬性（`16d68ca`），更新 Mammoth 1.13.1（`915e08d`）。

後續工作以 [ROADMAP](ROADMAP.md) 為準，既有修復紀錄如下。

## 2026-12-06｜LearnForge 名稱查核

公開市場已存在同名教育軟體： [LearnForge Academy](https://learnforge.academy/)（Moodle AI 教材）、[LearnForge.net](https://learnforge.net/)（自適應程式課程）、[GetLearnForge](https://www.getlearnforge.com/)（文件轉訓練）。名稱具實質混淆風險，暫保留為原型代稱，商業發布前須重新評估命名。

官方檢索入口：[台灣 TIPO](https://cloud.tipo.gov.tw/S282/S282WV1/)、[美國 USPTO](https://tmsearch.uspto.gov/search/)、[WIPO](https://www.wipo.int/en/web/global-brand-database)。已查核公開入口及市場使用，尚未取得官方個案檢索結果，不能判定商標權利狀態或註冊可用性。正式發布前須查核相同及近似文字、指定商品服務（尤其第 9、41、42 類）及權利狀態；本紀錄非法律意見。

2026-12-06 補充查核：近似文字 LEARNFORCE 的第三方個案索引包括美國申請序號 [79177627](https://trademarks.justia.com/791/77/learnforce-79177627.html) 及 [97917706](https://uspto.report/TM/97917706)。這些是待核對的線索，不代表現行權利狀態已獲官方確認。直接存取 USPTO TSDR 個案路徑分別回傳 HTTP 404、403；TIPO 入口回傳 HTTP 200，但未取得個案結果。官方檢索限制仍存在，不可據此推論無同名商標。依已記載的同名教育產品，建議商業發布前另選名稱並完成新名稱的正式查核；現階段保留原型代稱。

2026-12-06：以 USPTO TSDR 官方 API 個案端點 `https://tsdrapi.uspto.gov/ts/cd/casestatus/sn{serial}/info.json` 查詢上述兩筆序號，均回傳 HTTP 401，未取得官方個案資料。市場初查已識別同名及近似名稱風險，正式權利狀態仍須於商業發布前另行查核。

## 歷史修復紀錄

2026-12-05：修復 POSIX supervisor 遭遇訊號拒絕時清理執行緒提前退出的問題；修復 commit `a54de05131da9b44757d15369007c5e88dfcdaae`。macOS ARM64 run 47513241851 的暫時性拒絕重試及永久拒絕所有權保留測試均通過；永久拒絕仍需外部清理。

2026-12-04：修復 Windows 登記暫存目錄清理時未重新核對身分及 ACL、深層 junction 隔離，以及最終 rmdir 失敗後的標記復原。修復 commit：4253a775bf53eab12a831075ac47c2592539e23e。Windows boot cleanup 回歸 13 通過、11 POSIX 略過（chunk 4a60c4）；實際斷電及 POSIX 回歸仍待驗收。

2026-12-04：修復 Linux 正常退出及 watchdog 清理順序可能提前移除暫存所有權標記的問題；修復 commit：dbdbac253d970246a7346c80bb11fa9ac812eded。CI 84 通過、15 略過（run 47193400962），新增兩項清理回歸通過；實際斷電仍待驗收。

2026-12-03：修復非 Linux POSIX 部分 HTTP 上傳宿主強制退出後暫存目錄缺乏獨立清理所有者；修復 commit：60aa3545e4f3b78370f35bfb75fe7cf65855a203。macOS ARM64 實測 24 通過、7 略過（run 46952009742），包含部分上傳異常退出與無關目錄保留。活動轉錄子程序群組異常退出已另修復（commit f6eb898412e30c867dc453a365a9c43aa065bf21，2026-12-03），macOS ARM64 run 46954194095 實測 25 通過、7 略過，涵蓋宿主異常退出及父程序先退出後的後代清理。完整 HTTP 活動轉錄異常退出整合測試已通過（2026-12-03，測試 commit a60271347af7687b71a32f5b912ccb7af292154b，run 46955290992，26 通過、7 略過）。

2026-11-29：修復 Windows HTTP 宿主強制退出後暫存教材殘留，修復 commit：91471477e9ce62785d02e92cdd0c40be4f9199b1。合成部分上傳及活動轉錄異常終止回歸；完整本機回歸 120 通過、1 POSIX 跳過。

2026-11-29：修復持續慢速上傳可長期占用工作槽，新增 300 秒總時限及實際 HTTP 回歸，修復 commit：7ccc30586ca582c4f7245fb22a9526b27629024a。完整回歸 118 通過、1 POSIX 跳過。

2026-11-29：修復服務關閉時停滯上傳阻塞清理，修復 commit：27298f309a6409072dd8ec6e5b4ca97b49557c9f。實際 HTTP 部分 WAV 上傳、取消回應及暫存清理回歸通過；完整回歸 116 通過、1 POSIX 跳過。持續慢速傳輸仍待驗收。

2026-11-29：修復正常 HTTP 服務關閉先於活動轉錄清理完成的競態；修復 commit：a2697cf51b65293860c37273a637b962bc96369c。新增真子程序及暫存目錄回歸，完整本機測試 115 通過、1 POSIX 跳過。強制宿主退出與慢速上傳仍待驗收。

2026-11-29：修復獨立教材評測繁簡字等價映射缺漏；修復 commit：f1a05eee3d56d1300cad9f5554da8d68c6b98e86。保留實際誤辨與時間門檻，Turbo 實測 5/6，完整回歸 113 通過、1 POSIX 跳過。


2026-11-29：修復無標點的獨立字幕算式串接誤判；修復 commit：17b63b8ac721b3dea8ac50e23b82def426cb15f9。專項 11/11、完整回歸及 Medium heldout GPU 6/6；原教材矩陣與自然人聲仍待驗收。

2026-11-29：修復兩支 Whisper 評測將部分算式子字串誤判為正確的問題，加入完整數值邊界與負向測試；修復 commit：017fc379e1234a4e881171caa116f379f732c057。專項 10/10、完整回歸通過（1 POSIX 跳過）；真模型須重新評分。

2026-11-29：修復 Whisper 評測語音選取失敗後靜默回退及重複樣本計入問題；修復 commit：d084ceecd9b185216f69fa16531b27da6d0aeaee。無效語音實機負向測試與重複音訊回歸通過，獨立中文聲線品質仍待驗收。

2026-11-29：修復服務關閉時未保留終止失敗的活動程序、並行 communicate 風險與無警告問題；修復 commit：c5d068b823794260c68908e5d5a55523f0ab44b2。受控失敗及回收順序回歸通過，實際 OS 拒絕終止仍待驗收。

2026-11-29：修復轉錄清理失敗時遺失程序識別及未確認終止卻回覆成功的問題；保留失敗程序，關閉時重試，拒絕後續轉錄。另對早期 HTTP 上傳拒絕加入有限 socket drain，緩解偶發 WinError 10053。修復 commit：c0af4f86c297cd080be66fe66bebcee6a525d578。受控失敗回歸已執行；實際 OS 拒絕終止與長期連線穩定性仍待驗收。

2026-11-28：修正批次 Whisper 零長度字幕造成長影音轉錄失敗；保留辨識文字並延伸至模型回傳時間點。60 分鐘正式 worker 與短合成中文品質測試通過，代表性品質及修正版瀏覽器長影音仍待驗收。修復 commit：481db1b6e3aa7935a4652f2bc2f112129e227cbd。

2026-11-28：修復 OCR Bitmap、Canvas 與 PDF 頁面資源未及時釋放的問題，取消時等待 PDF render 結束再清理。Node 36/36、Chromium E2E 及同一 context 三輪 20 頁合成掃描匯入通過；活動峰值與更長期穩定性待驗收。修復 commit：766391d8bfa5625189f772a587ee30c5d6677178。

2026-11-28：OCR Worker 終止時原辨識 Promise 可能懸置；以取消訊號結束等待並於 finally 清理，回歸測試模擬永不結束的辨識 Promise。Node 35/35、Chromium 完整 E2E exit 0。修復 commit：943737924e78593bbb35250333aab7f5ac5ce8e2。

2026-11-28：修正分段字幕重疊及越界時間碼（0ef1fe8），新增毫秒精度負向測試與短 MP4/WebM 真模型驗收。Node 35/35、Python 37 通過及 1 POSIX 跳過；首次一小時 GPU 時間軸驗證失敗，修正後複測尚待結果。

2026-11-28：修復長音訊整段 Whisper 推論的記憶體配置問題，改用 120 秒分段並保留全域字幕時間軸（8607170）。CPU 3600 秒分段後仍逾時，RTX 3060 真模型 30 秒工作程序通過；完整 3600 秒 GPU 結果待確認。Node 35/35、Python 35 通過及 1 跳過、語法及 diff 檢查通過。固定分段可能切斷語句，須人工校對。

2026-11-28：新增 MP3 首個 MPEG Layer III 音框 Xing/Info 宣告位元組數檢查及 ID3 長度檢查。合成 MP3 含 ID3 與無 ID3 的正常檔均可解碼，完整封包邊界截斷於模型建立前拒絕且無 SRT；無 Xing/Info 的正常檔仍可解碼。無宣告總長度或宣告不準確的 MP3 仍可能漏判，未宣稱完整性保證。Node 35 項通過、npm ci 與語法檢查通過；Python 轉錄 15 項通過，HTTP 套件首次全跑有 WinError 10053，獨立重跑 19 項通過、1 項 POSIX 跳過。

2026-11-28：新增 WebM EBML 頂層元素宣告長度檢查，保留合法未知長度 Segment。實測 PyAV 16.1.0 合成 Opus WebM 截半原可回傳 16536 樣本，修正後於模型建立前拒絕且無 SRT。正常 WebM 解碼及未知長度標頭測試通過。MP3 截半原可回傳 15760 樣本，尚待處理；未知長度 Segment 的內部截斷仍可能無法辨識。Python 33 項通過、1 項 POSIX 跳過，Node 35 項通過，npm ci、語法及 diff 檢查通過。前版 69e51bd CI/CodeQL 成功，未解決警示 0 項。

2026-11-28：新增 MP4/M4A ISO BMFF 頂層區塊長度檢查，支援 32-bit、64-bit 延伸及合法延伸至 EOF 的區塊。合成 faststart AAC 於完整封包邊界截斷時，拒絕於模型建立前且不產生 SRT；正常檔案可解碼。Windows Python 31 項通過、1 項 POSIX 跳過，Node 35 項通過，npm ci、語法及 diff 檢查通過。前版 6546794 CI/CodeQL 成功且未解決警示 0 項（前輪查證）。頂層長度一致或 EOF 區塊仍可能存在無法偵測的截斷；MP3/WebM 與完整一小時真模型推論待驗收。

2026-11-28：新增 RIFF/WAVE 宣告長度檢查。合成 PCM WAV 在完整封包邊界截斷時，PyAV 19.0.2 原先無損毀標記且仍回傳部分音訊；修正後於模型建立前拒絕，未產生 SRT。Windows PyAV 16.1.0（與 CI 固定版本相同）Python 29 項通過、1 項 POSIX 跳過；Node 35 項通過、語法檢查通過。前版 c876d59 CI 與 CodeQL 均成功、未解決警示 0 項。其他容器的無標記截斷及完整一小時真模型推論仍待驗收。

2026-11-28: Reject the first audio stream if PyAV flags a corrupt packet or frame before model construction or SRT creation. A truncated synthetic PCM WAV regression and existing compressed audio, multiple audio track, and one-hour decode boundary tests passed. Windows Python 29 passed / 1 POSIX skip; Node 35 passed; JS syntax and diff checks passed. Silent truncation without decoder corruption flags and full-hour real-model inference remain unverified.

2026-11-28: CodeQL #2, #3, #10: request extensions select server-owned literal filenames in a temporary directory. #4, #5: preview uses validated MIME types and browser-generated blob URLs. #6: malformed subtitle markup cannot retain literal angle brackets. Regression: Node 35 passed; Python 29 passed, 1 POSIX skip; both Chromium synthetic browser suites passed. GitHub reports all six original alerts fixed on 2bc8199. Follow-up #11 flagged the subtitle regex; the revised parser splits and filters delimiters before joining, including removal of literal mathematical angle signs. Node 35 passed and Chromium browser smoke passed for the revised parser; GitHub CI and CodeQL succeeded on da692fb; all 11 historical alerts are fixed.

Fix commit: 190127601c137da02b0169a459f1e82a1ee3f7bd; date 2026-11-28. Follow-up #11 fix commit: a574d3e881f260f252b8b917fcfdd9698cf0bd1f; date 2026-11-28.

Corrupt audio rejection fix commit: 332f2669f880b200f46ce299edb7409a8cc3805b; date 2026-11-28.

RIFF truncation fix commit: f7831bb0e9e9177151253669dab804ee4a68353f; date 2026-11-28.

ISO BMFF truncation fix commit: 7bc82b1f714028287a81f62d116e186d6b0b6d95; date 2026-11-28.

WebM truncation fix commit: 26991658df82edd8542a7cac3d8b06a54f17a041; date 2026-11-28.

MP3 truncation fix commit: e2cdbb2afea9558fc65c5d27861aa64811c13872; date 2026-11-28.
2026-11-30：修復批次 Whisper 最後短音訊落在 30 秒 padding 尾段時產生零長度字幕的問題；保留文字並附於前一有效字幕，不延長時間碼，超出 padding 或其他無效時間碼仍拒絕。修復 commit：8a8c448。聚焦測試 23/23；Medium CUDA 批次 3600 秒合成音訊 PASS，194 cues、末段 3599.988 秒。
2026-11-30：修復 Windows GPU CIM 記憶體取樣暫時逾時或命令失敗導致整體長影音 smoke 中止的問題；將取樣失敗獨立計數並允許後續取樣恢復，仍要求至少一筆有效 GPU counter rows。修復 commit：7796df7。專項測試 4/4；3600 秒 Medium CUDA 批次實測 PASS，GPU 170 次取樣、164 次有資料、2 次錯誤。

2026-11-30：Linux Whisper CPU 雙執行緒曾觸及 cgroup PID 限額，改為正式預設單執行緒，修復 commit：cea221e52315c21ce800bde2f0b9d32346ffabdf。3600 秒正式 HTTP 等效設定實測 run 46454486700 成功，pids.events max=0、OOM=0、cgroup 清理成功；未設定旗標的預設分支由單元測試覆蓋。

2026-12-01：Tesseract 語言模型初始化失敗時 Promise 懸置及 Worker 殘留，修復 commit b89a9a7；Chrome HTTP 404 回歸（aa48cc）確認拒絕、零 Worker、零未捕捉頁面錯誤，解除攔截可重新辨識。初始化逾時、取消及長時間資源穩定性仍待驗收。

2026-12-01: OCR initialization cancellation and deadline cleanup fixed in 475258b; Chrome abort, timeout, HTTP 404 and retry passed (829025). Long-duration resource stability remains open.

2026-12-01: ARM64 diagnostic strace without native stack support previously prevented worker startup. Fix commit d1f6599; run 46667740621 completed with failed clone tracing and cgroup cleanup. Native stack attribution remains unavailable.

2026-12-01: OCR Canvas GPU image-cache retention mitigation, fix commit 7f5a4649a34cfe6cf405702a3255b291d129a522. Paired Chrome synthetic diagnostic and focused OCR/browser regressions support the willReadFrequently option; sustained PDF stress and renderer growth remain open. See docs/ACCEPTANCE.md.

2026-12-03: Linux WebKit OCR exit smoke initially targeted the Bash launcher, orphaning MiniBrowser and its two sampled children (run 46931301794). Fixed in efcc83011e894f282661a670b6b8058234b58cc0; run 46931841410 confirmed MiniBrowser termination and 4/4 sampled identities exited in 0.079 s, with all three engine jobs successful. Shell-only termination and exhaustive process-tree coverage remain separate open cases.

2026-12-04：直接 POSIX worker setsid 逃逸清理修復 commit da6d49f；macOS ARM64 run 47148696887 的直接 worker 檔案鎖釋放回歸通過。未受 Sandbox 約束的後代逃逸仍可重現，正式轉錄入口子程序隔離回歸測試（commit d3c655f、run 47150035320）通過；短音訊真實 Whisper 相容性已實測（時間軸浮點數修復 commit def180d，2026-12-04，run 47153083478）；一小時推論及記憶體硬限制尚待驗收。

2026-12-04：修復 vendored OCR Worker 終止時未拒絕待處理工作、未清除原生事件處理器及公開 Worker 引用的問題；修復 commit：aa5e14bbc79b86fd80014e5cb9b464d26040959c。Chrome 真實辨識工作送出後終止、重複終止及終止後呼叫回歸均成功；完整 300 輪仍有 renderer 私有記憶體增長，詳見驗收紀錄。

2026-12-04: Fix commit de030ea6ec99477111424b077838ea7611337226 avoids reverse DNS during numeric loopback server startup. macOS CI run 47200156977/job 144589282694 showed socket.getfqdn blocking HTTPServer.server_bind; focused Windows regression passed (chunk c8a456, 1 test). macOS retest pending.

2026-12-04: macOS ARM64 server-only acceptance run 47201583328/job 144594407878, SHA 630dc64b407df85d4fb6c6acbaead0b7333f6c35, succeeded: server tests 39 (31 passed, 8 skipped, 8.578 s); boot cleanup 11 (10 passed, 1 skipped, 0.645 s), including actual CLI startup with simulated boot identity and concurrent startup recovery. Windows server tests 39 (33 passed, 6 skipped, 16.428 s, chunk e8d18e). The reverse-DNS regression is covered. macOS RLIMIT_AS still returns errno 22; no 4 GiB group memory cap or actual reboot/power-loss evidence. Real Whisper job skipped by server_only.

2026-12-04：工作區非同步載入期間可能顯示舊教材或版本；延後顯示並使 E2E 等待教材與版本一致。修復 commit：6cf4cc290f26d7e0ec75bc3144eb196942429d77。三瀏覽器合成 E2E 詳見驗收紀錄。

2026-12-04：修復 `refreshSubjects()` 非同步回應競態，避免舊學習者科目清單覆寫新選取者；穩定瀏覽器 smoke 的教材保存完成判斷，並修復 Windows PID marker 建立與寫入之間的測試競態。修復 commit：b49df2bc5302b3f3660c589ff77e637082e60e83。

2026-12-05：macOS WebKit MP3 於固定 video 元素時間停滯，改依已驗證 MIME 選擇原生 audio/video 並防止舊元素錯誤事件污染目前預覽。修復 commit `ba01374cd1b6383f05a932b39555028a8931bb3f`。Windows Chromium、Firefox 各 5/5 播放及科目切換清理通過；macOS ARM64 Playwright WebKit 27.2 複驗 run `47470225227` / job `145516739012`（`74971d1`）5/5 實際播放及清理成功；Safari 品牌瀏覽器與 Windows WebKit 解碼仍待驗收。

2026-12-05：修復 macOS OCR workflow 在 full 模式以 `set -u` 展開空 Bash 陣列而於 OCR 啟動前退出（run `47495404654` / job `145597268042`，exit 1）；改用非空 positional parameters，修復 commit `d1fc671`。Git Bash 的 full/preprocess/init 三組參數測試通過；macOS 完整 OCR 複驗仍待執行。

2026-12-05：修復 macOS OCR 崩潰診斷報告未限定取樣 PID 及未處理雙 JSON IPS 格式的問題，修復 commit `cbc4595`。報告讀取限定 PID、時間、大小與欄位；實機崩潰尚未取得可用報告，完整程序覆蓋與 PID 重用限制仍待確認。

2026-12-05：修復 ARM64 固定音訊重建雜湊不符，明確採 float64 stereo mean 與 PCM16 ties-to-even rounding。修復 commit `fad8676`；Linux ARM64 與 macOS ARM64 在 run `47508263166` 以原始固定雜湊取得正式 HTTP 成功。


2026-12-05：修復 macOS 瀏覽器原生程序取樣以模糊路徑比對可能誤計無關程序的問題；修復 commit `5f549f198cb798bbbd8d23087fabaf7f33de0787`。改用版本化安裝根目錄或 .app 邊界、區分後代與安裝輔助程序；聚焦測試 2/2，macOS WebKit run 47511786073 取樣到 3 個非後代輔助程序，5 個取樣身分均退出。完整 OS/XPC 覆蓋仍待驗收。
