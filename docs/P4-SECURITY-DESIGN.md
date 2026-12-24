# P4 帳號、同步與加密備份安全設計

狀態：2026-12-12 實作中，待獨立審查。現行單機版維持 local-first，不啟用公開部署或自動同步。

## 信任邊界與權限

- 使用標準 OIDC 身分供應商與伺服器端 session，Secure、HttpOnly、SameSite cookie；寫入須驗證 CSRF token 及 Origin。伺服器驗證 issuer、audience、expiry、nonce，使用不可變的 issuer/sub 識別帳號。登入、登出、撤權須撤銷對應 session。
- 帳號、家庭與學習者分離。家庭擁有者可邀請及撤銷成員；監護人管理明確指派的學習者；學習者僅存取自己的科目。監護關係不能透過自填角色或 learnerId 建立；須經已授權管理者確認。
- 每項 API 都由 session 推導 accountId，查詢當前 membership、learner 歸屬、subject 歸屬及操作權限；缺任一條件預設拒絕。不可相信客戶端提交的 accountId、角色、scope 或匯入資料中的所有權。
- 資料庫以 householdId、learnerId、subjectId 複合外鍵維持資料一致性，並以列級政策防止跨家庭讀寫。API 的服務角色不得繞過政策；批次匯出、同步及背景任務同樣適用。
- 管理權限、匯出、刪除、邀請與撤權應留下事件時間、actorId、操作與結果；不記錄教材、作答、token、提示詞或密碼。存取紀錄也受家庭權限及保留期限約束。

## 同步與資料生命週期

瀏覽器仍可離線使用；登入後由使用者明確選擇將既有資料匯入指定家庭。禁止依名稱自動合併。先驗證現有 full-v1 備份格式、大小、內容雜湊及參照完整性，再於單一交易建立伺服器識別碼對照；匯入失敗完整回滾，來源 IndexedDB 保留。

每筆同步操作含唯一 operationId、資料 ID 與 baseRevision。伺服器在權限檢查後以交易更新 revision 並記錄冪等結果；重送相同操作不重複建立作答，不同內容使用同一 operationId 則拒絕。追加作答使用穩定唯一 ID；教材、題庫修改採 optimistic concurrency，衝突時伺服器回傳目前授權快照，客戶端保留提案供使用者選擇。刪除以 tombstone 防止舊裝置復活資料；超出保留期的 cursor 必須重新取得授權範圍的快照。伺服器不得信任客戶端時鐘決定衝突勝負。

撤權後阻止所有後續讀寫、同步及匯出，清除該裝置可控的本機快取；不能保證追回已下載的離線副本，必須清楚告知。刪除採明確授權、可追蹤的請求與有期限的備份淘汰；提案為 tombstone 90 天、服務備份 30 天，實際期限與司法管轄區義務須在部署前確認。恢復舊備份不得復活已刪除或已撤權資料。

## 加密備份

先完成可獨立於雲端使用的加密備份。既有 JSON 格式仍可明示匯出；加密格式另有版本識別，不改寫既有備份。採標準 Web Crypto AES-256-GCM、每次隨機 96-bit nonce，以及至少 128-bit 隨機 salt。密碼以 PBKDF2-HMAC-SHA-256 派生金鑰（本機實作固定 600,000 iterations，低階裝置效能仍待評量）；不儲存明文密碼或金鑰。將版本、KDF、參數、salt、nonce、內容類型的規範化標頭納入 AAD，拒絕未知版本及超出固定範圍的參數，先限制檔案與解碼長度再進行派生。解密與 GCM 驗證成功後仍須沿用 full-v1 完整格式及雜湊驗證；任何失敗不得寫入資料庫或輸出部分明文。遺失密碼無法還原；不得聲稱能安全抹除 JavaScript 記憶體。

雲端同步使用 TLS 與服務端 KMS 信封加密，每家庭分離金鑰，金鑰權限與資料權限分離；備份服務角色使用最小權限，金鑰輪替及還原須驗證。此架構允許受控伺服器處理明文，不是端對端加密；若日後要求 E2EE，需另行設計裝置金鑰分發、撤銷及復原。第三方家教傳輸仍須完整預覽及逐次同意，登入或同步授權不得替代該同意。

### 家庭級信封格式（核心階段）

`server/family-envelope.js` 對每筆科目資料生成獨立 256-bit DEK 與 96-bit nonce，以 AES-256-GCM 加密，AAD 綁定家庭、學習者、科目 UUID 與 revision；KMS adapter 必須依可信家庭金鑰配置包裝及解包 DEK，驗證相同 context 並限制金鑰歸屬。輪替先驗證舊密文，再生成新 DEK 與 nonce、以目前家庭金鑰重新加密。舊備份需要保留其對應金鑰版本。核心測試使用合成 KMS。遷移 026–028 已加入加密同步、家庭級強制加密、既有明文遷移及加密匯入；PR #41 的 commit 6f547b6 已通過 PostgreSQL／CI（49128128647）與 CodeQL（49128128643）。已接入 Vault Transit KMS，既有家庭擁有者可透過 POST /api/households/{householdId}/encryption 啟用加密，須有效 session、同源 Origin 與 CSRF，成功或已啟用回傳 204（9f1f4fd）。029 遷移使新家庭預設強制加密，保留既有家庭狀態；CI 49130585920 與 CodeQL 49130585795 已通過。030 透過帳號查詢提供有效家庭成員的 encryptionRequired 政策狀態，CI 49132081997 與 CodeQL 49132081954 已通過。隔離 CI 已使用真實 Vault Transit、合成家庭資料及 PostgreSQL 驗證金鑰輪替、舊密文備份還原與跨範圍拒絕（66a09b9，CI 49135670898、CodeQL 49135670905）；正式部署服務及正式還原驗收仍待完成；學習者及科目名稱等識別中繼資料仍以明文保存。 家庭擁有者可從帳戶工作區獨立於科目選擇家庭並明確同意啟用加密；送出前重新核對帳戶、session 及家庭政策，成功後重新查詢確認；失敗時清除過期選擇並要求重新讀取。合成 Chromium 回歸已涵蓋擁有者／監護人限制、同意、CSRF、503 與成功確認（15443f6）；正式服務瀏覽器驗收仍待完成。

Vault Transit 部署需設定 `LEARNFORGE_VAULT_URL`（HTTPS origin）與 `LEARNFORGE_VAULT_TOKEN`（由受控服務憑證機制注入，禁止寫入 repo）。由獨立金鑰管理人預先建立每家庭一把 `learnforge-<household-uuid>` 金鑰，使用 AES-256-GCM96、derived=true、exportable=false；應用憑證只授予已配置金鑰的 encrypt/decrypt update 權限，禁止建立、匯出、刪除或輪替金鑰。保留仍供舊備份使用的金鑰版本；建立家庭取得 UUID 後，由獨立金鑰管理人配置對應金鑰，再開放加密科目寫入，缺失金鑰或服務拒絕時交易失敗。正式 Vault 的憑證生命週期、TLS 信任、金鑰配置及輪替/還原仍須實機驗收。 部署、憑證輪替及復原的操作與驗收判準見 [Vault 操作手冊](P4-VAULT-RUNBOOK.md)。

後續整合須將授權及 revision 鎖定與密文更新納入同一交易，將歷史不可變驗證移至受控明文處理邊界；遷移既有明文資料後才可停用原本儲存入口。還原指紋需涵蓋密文與金鑰版本，還原前驗證目前撤權／刪除狀態及權威世代；既有明文備份與 WAL 須依核准保留期限淘汰。

## 實作順序與驗收

1. 本機加密備份：舊格式匯入、正確密碼完整還原、錯誤密碼、竄改標頭／密文、截斷、超大檔、極端 KDF 參數、失敗交易無部分寫入；實際瀏覽器驗證。
2. 伺服器帳號與資料模型：先使用合成資料驗證未登入拒絕、越權角色、跨家庭／學習者／科目 ID、批次匯出、已撤權 session；資料庫政策需獨立測試。
3. 同步：離線重送、並行修改、重複 operationId、刪除與舊裝置重連、過期 cursor、匯入失敗回滾，以及撤權後拒絕同步。
4. 資料生命週期與備份：金鑰輪替、還原、刪除後備份淘汰與不復活、稽核最小化；獨立安全審查與隱私審核完成才評估公開部署。

審查需涵蓋 XSS、CSRF、session fixation、IDOR、跨租戶資料庫政策、密碼猜測、參數資源耗盡、重放及刪除衝突。第三方服務、司法管轄區及正式保留期限尚未選定；以上不代表已實作、通過審查或可部署。

2026-12-12 本機加密備份階段：Chrome 合成資料實測涵蓋取消、密碼確認不符、加密下載、錯誤密碼無新增資料、正確密碼還原獨立副本。可重現入口 `python tools/encrypted_backup_browser_smoke.py`。此紀錄不涵蓋雲端帳號授權或獨立安全審查。

2026-12-12：`server/001-identity.sql` 至 `server/003-sessions.sql` 建立帳號／家庭／成員／學習者／科目／session 模型、session-bound RLS 讀取政策及 32-byte token digest 核發／撤銷函式，session 有效期暫定 8 小時。`server/004-roles.sql` 將應用角色限制為學習者／科目唯讀，並將 session 管理函式只授權給獨立身分後端角色；兩者均為 NOLOGIN、NOSUPERUSER、NOBYPASSRLS，實際服務登入角色須另行佈署及授予角色成員資格。SQL 測試涵蓋跨家庭、角色、撤權、無效／重複 digest 回滾、非可信角色拒絕及角色最小權限。OIDC 登入、授權寫入與同步 API 尚未完成。

### OIDC HTTP 開發入口

`npm run serve:auth` 啟動獨立的 loopback 服務，需設定 `LEARNFORGE_ORIGIN`（HTTPS origin）、`LEARNFORGE_OIDC_ISSUER`、`LEARNFORGE_OIDC_CLIENT_ID`、`LEARNFORGE_OIDC_CLIENT_SECRET`、`LEARNFORGE_IDENTITY_DATABASE_URL`（只授予身分管理角色）、`LEARNFORGE_APP_DATABASE_URL`（獨立低權限應用角色）及 `LEARNFORGE_CSRF_SECRET`（32 隨機 bytes 的十六進位）；可用 `LEARNFORGE_AUTH_PORT` 調整預設 8788。HTTPS 同源代理須將 `/auth/*` 與 `/api/learning-scope` 導向此服務。一次性 PKCE/state/nonce 交易五分鐘有效。重用紀錄只存於單一程序，未支援多實例。登入交易以 AES-256-GCM 加密後存於瀏覽器 cookie，金鑰由 CSRF secret 衍生，伺服器不保存未完成的登入。已使用的交易會在有效期內拒絕重用。代理仍應限制每個來源對 `/auth/login` 的請求頻率，例如每分鐘 10 次。單一請求須在 120 秒內傳完，32 MiB 備份約需 2.3 Mbit/s 上傳速度。登出需 Origin 與 Session-bound CSRF token。現有 HTTP 測試使用模擬身分服務；真實 OIDC、TLS 瀏覽器流程、完整資料授權及獨立審查仍待完成。禁止公開部署。

`server/005-session-access.sql` 加入僅應用角色可執行的 session 有效性檢查。`GET /api/learning-scope` 在唯讀交易中切換至 `learnforge_app`，以 cookie 衍生的 digest 設定交易區域參數，同一查詢取得有效性及 RLS 篩選後的學習者、科目；有效但無授權資料回傳空陣列，無效 session 回傳 401，資料庫異常回傳 503。CSRF token 核發亦須通過有效性檢查。SQL 實機驗證由 CI 執行。

2026-12-12 OIDC 合成供應商回歸：`tests/identity.test.js` 以注入 fetcher 模擬 discovery、token 與 JWKS 端點，使用 RSA-2048／RS256 簽署 ID token，驗證 issuer、audience、expiry、nonce、簽章、S256 PKCE、state 與 callback origin；有效登入只將隨機 session token 的 SHA-256 digest 傳給 `issue_session`，拒絕情境不呼叫資料庫。`node --test tests/identity.test.js` 3/3 通過。此測試不連接真實 OIDC 供應商，也不驗證真實 TLS、瀏覽器 cookie、部署代理或多實例交易；正式啟動入口未注入測試 fetcher。session 原子輪替及完整撤權流程仍待驗收。

2026-12-14：隔離 CI 49140804834（46bda29）使用本機 HTTPS 合成 OIDC 供應商、獨立測試 CA 與真實 PostgreSQL TCP TLS 連線，經正式 `createIdentityService`（未注入 fetcher）執行 discovery、token exchange、JWKS、S256 PKCE、RS256 簽章、授權碼重放拒絕及 session 核發／撤銷；CI 日誌確認成功，CodeQL 49140804874 成功。正式外部供應商、瀏覽器回呼、部署代理及同步端到端仍待驗收。隔離 CI 49142402982（58b1bea）以兩個獨立合成 Session、loopback HTTP、正式授權與資料存取 handler、CA/SPKI 驗證的 PostgreSQL TLS 及真實 Vault，驗證雙向同步、教材版本保留、錯誤 CSRF、409 衝突、401 未登入拒絕與資料庫密文；CI 日誌確認成功，CodeQL 49142402961 成功。此測試未驗證瀏覽器或正式 HTTPS 代理。

2026-12-12：006 migration 以單一資料庫交易撤銷舊 session 並核發新 session，核發失敗回滾舊 session 的撤銷，拒絕已撤銷 token 的重放。OIDC callback 呼叫 rotate_session；身分角色僅可透過輪替函式核發。JavaScript 全套 62/62 通過，PostgreSQL 回滾、重放及角色測試CI 48942267244 通過；雙連線競爭實測 CI 48943791314 成功；完整撤權仍待驗證。失效 cookie 登入復原：登入開始查核現有 session，callback 綁定原始 cookie，活躍 predecessor 仍須原子輪替；資料庫錯誤時回傳 503。

2026-12-12：007 migration 新增 owner 限定撤權及最小稽核，原子撤銷目標帳號現有 session、移除該家庭指派並標記 membership。POST /api/households/:household/members/:account/revoke 要求有效 cookie、Origin 及 CSRF，應用角色僅能執行指定函式。輪替與撤權採帳號優先鎖定；Node 65/65 通過，PostgreSQL 撤權與並行回歸 CI 48953091014 通過（2846bd7）。

2026-12-12：008 migration 新增家庭、學習者與目標帳號限定邀請；接受時原子建立 membership 及 learner assignment，拒絕過期、重複、跨家庭及越權邀請。帳號依 UUID 順序鎖定，應用角色無邀請表直接存取權。Node HTTP 回歸已加入；PostgreSQL CI 48954673390、CodeQL 48954673406 及 dependency freshness 48954673356 已通過（141424a）。完整同步仍待開發。011 migration 新增 session 限定帳號查詢（含 owner roster）、待處理邀請及 owner／受邀者取消，取消與接受以家庭鎖序列化，取消後可重新邀請。PostgreSQL CI 48956569129 與 CodeQL 48956569107 通過（981d423）。

009 migration 新增 session-bound 科目建立：家庭 owner、受指派監護人與學習者可於其授權學習者範圍建立科目；直接資料表寫入禁止，跨家庭、跨學習者及撤權後寫入均納入 SQL 回歸。PostgreSQL CI 48955424377 通過。

010 migration 將撤權操作統一為家庭鎖、依 UUID 排序的帳號鎖及 actor session 鎖；取得鎖後重新驗證，雙連線測試涵蓋 owner session 輪替中舊憑證撤權，確認原成員及其 session 未被異動。CI 48955772297、CodeQL 48955772246 通過（3b22331）。

2026-12-12：012 migration 新增 owner 限定監護人指派與撤權、帳號查詢內的指派範圍及異動稽核；撤銷指派會失效該帳號所有既有 session。API 要求 CSRF、Origin 及 UUID。Node 69/69 通過；修正回歸測試敘述執行順序後，CI 48957544026、CodeQL 48957543970 通過（8ad09c3）。

2026-12-12：013 migration 與家庭匯入 API（95f8211）採 owner 限定、32 MB 上限、備份內容雜湊及引用驗證、重新映射 UUID、原子交易與 RLS。CI 48958929580、CodeQL 48958929538 通過。新增 GET /api/households/:household/learners/:learner/subjects/:subject/data，單一唯讀交易依 RLS 與三個 UUID 查詢，失效 session 回 401、不可見科目回 404、合法空科目回 payload: null；禁止快取。Node 73/73 通過，遠端 CI 待驗證。

2026-12-12：014 migration 建立私有版本與重送交易；4d8cf66 的 CI 48960184337、CodeQL 48960184293 與 dependency freshness 48960184242 通過。科目 GET 回傳同一讀取快照的 payload 與 revision（空科目為 0），Node 73/73 通過。同步寫入仍須完成穩定 ID 驗證、作答保護與刪除生命週期，私有函式暫不授權應用角色。

2026-12-12：015–019 migrations 加入不可變作答與教材歷史、穩定識別碼與舊資料正規化、owner 限定科目刪除及防復活標記，重送紀錄僅保存 SHA-256 摘要與結果中繼資料。93a7626 的 CI 48966730043、CodeQL 48966730256、dependency freshness 48966730171 成功。1879ea9 新增 DELETE 科目資料入口；020 將刪除交易的執行權授予應用角色，加入越權、版本衝突、重複刪除與撤權後拒絕的角色回歸。020 已通過 CI；021 新增伺服器簽發的 90 天同步 Epoch、原子輪替與重送紀錄清理；僅授權應用角色執行具 Epoch 的快照與寫入交易，舊寫入入口維持私有。021 已通過 CI 48969497053、CodeQL 48969497052（PR #3）。022 新增僅資料庫維護者可執行的到期清理函式，預設每批 100 個家庭、上限 1000，略過持鎖家庭並重新檢查期限。部署時由受限維護工作定期執行 SELECT learnforge.purge_expired_sync_epochs(100)，每批獨立交易；022 PostgreSQL CI 48970784233、CodeQL 48970784194 通過（PR #4）；實際部署排程待驗證。客戶端已具備同源同步交易、明確準備與提交、固定操作內容重送、Epoch 失效處理及本機一致性範圍快照匯出；操作介面已實作：先取得與 Session 綁定的授權家庭，確認目的範圍及完整資料後手動送出；同科目重新整理保留已送出但結果未確認的操作，切換學習者則清除舊預覽。既有本機科目的快照還原已實作：獨立同意後重新取得同一 Session 的遠端快照，確認版本及內容一致，於本機交易內比對預覽基準並拒絕移除或改寫既有歷史。新裝置初始化已實作：授權範圍使用完整家庭、學習者與科目識別碼；確認本機名稱及完整快照後，以同一 Session 重新核對快照並以單一本機交易建立資料。拒絕不同家庭或未綁定的既有學習者識別碼衝突及重複科目；已綁定學習者的同步目的家庭受限於其綁定。空雲端快照不支援初始化。Chromium 合成雙裝置快照初始化驗收通過（`python tools/cloud_sync_browser_smoke.py`）：明確同意、Session 改變及版本改變拒絕且無本機資料寫入、成功還原後識別碼與教材歷史完整一致。同一測試涵蓋首次與後續手動送出、CSRF header、基準版本、同意前未送出，以及既有科目更新後完整教材歷史相符。HTTP 回應由測試攔截；真實服務驗收仍待完成。後續完成備份復原防復活。90 天為暫定期限，部署前確認。

2026-12-12：帳號工作區使用 ?mode=cloud（登入後導向），確認帳號 UUID 與 Session 後才開啟獨立 IndexedDB。舊離線資料留在原資料庫，離線入口停用雲端同步及還原，沒有自動搬移。跨分頁登出／登入通知、前景重新檢查、同步前檢查及前景 15 秒輪詢在偵測 Session 失效時鎖定並清除工作區 DOM。Node 91/91 與合成 Chromium 帳號隔離、雙裝置同步測試通過。此為同源瀏覽器邏輯分區，不能抵抗同源惡意程式、開發者工具或本機使用者存取；共享電腦應使用不同瀏覽器設定檔。背景分頁及網路中斷的撤權偵測存在延遲；真實服務驗收仍待完成。

## 服務端備份還原安全檢查

023 migration 提供僅資料庫維護者可執行的 restore_security_fingerprint() 與 prepare_restored_database(text)。維護者應停止來源資料庫的所有寫入，從權威現行資料庫取得檢查點，並將其存入獨立、受存取控制且具防回滾能力的儲存空間。不可使用備份內附的檢查點證明備份新鮮度。 可用 `LEARNFORGE_SOURCE_QUIESCED=yes bash server/export-restore-checkpoint.sh` 從指定 PGDATABASE 擷取檢查點，將 stdout 直接交給獨立受控儲存；此入口僅接受操作人員停寫聲明、驗證輸出格式並限制查詢時間，無法自行證明停寫或儲存防回滾。

還原至隔離資料庫並完成 migrations 後，在服務仍停止且禁止其他連線寫入的情況下，以維護者身分設定 PGDATABASE 與外部 libpq 連線設定，再執行 LEARNFORGE_RESTORE_ISOLATED=yes bash server/prepare-restored-database.sh < trusted-checkpoint.txt。入口從標準輸入讀取獨立檢查點，限制格式與 SQL 執行時間；隔離確認是操作人員聲明，仍須由部署環境確保。僅在交易成功提交後才可開放流量。缺失或不符時保持服務隔離；不得從還原資料庫重新計算檢查點以繞過拒絕。成功時撤銷全部舊 Session、使未接受邀請失效、清除重送紀錄並輪替同步 Epoch。舊裝置須重新登入並取得新快照。

此為開發版資料庫防護程序；外部檢查點的可靠儲存與更新、部署流程強制執行仍待完成。PR #13（de19437）已通過隔離合成資料庫 pg_dump/pg_restore 演練（CI 48988385380、CodeQL 48988385389），涵蓋舊備份拒絕、拒絕後 Session 未變更、現行備份成功還原及 Session 撤銷與 Epoch 輪替。PR #15（79cce1d）已通過操作入口整合演練（CI 48989506977、CodeQL 48989506980），涵蓋無效輸入拒絕及原有還原案例。PR #17（fce344b）已通過權威檢查點擷取入口整合演練（CI 48990518880、CodeQL 48990518846）。PR #18（dd65fe1）已通過獨立科目刪除演練（CI 48991308392、CodeQL 48991308467），涵蓋刪除前備份拒絕、拒絕後 Session 與 Epoch 不變，以及刪除後備份還原仍保留 Tombstone。若無法取得權威現行檢查點，不得開放還原資料庫服務。定期但可能落後的檢查點不足以證明刪除後不復活。

## 同步 Epoch 維護入口

部署維護排程可透過 bash server/purge-expired-epochs.sh 執行。以獨立維護身分及 libpq 外部連線設定執行，明確指定 PGDATABASE；預設每批 100、最多 10 批，每批獨立交易，連線與 SQL 執行具逾時，失敗回傳非零狀態。排程應限制併發並監控失敗。024 migration 建立 NOLOGIN 的 learnforge_epoch_maintenance 角色，只授予 schema USAGE 與清理函式 EXECUTE；031 migration 另授予過期 session 的清理函式，只刪除過期滿七天的紀錄；部署時另建受限登入身分並授予該角色，不與應用或身分服務共用。Linux systemd 部署範本位於 `deploy/systemd/`。預先建立專用 OS 帳號 `learnforge-maintenance`（無登入 shell），並為該帳號配置獨立 PostgreSQL 登入角色。以 root 擁有、服務帳號不可修改的方式安裝程式與 unit；將環境範本置於 `/etc/learnforge/epoch-maintenance.env`，使用服務帳號擁有、權限 0600 的 `maintenance.pgpass` 保存憑證，CA 檔案由 root 管理且服務帳號可讀。確認實際目標與登入權限後執行 `systemctl daemon-reload`、`systemctl start learnforge-epoch-cleanup.service`，查閱 `journalctl -u learnforge-epoch-cleanup.service` 的結果，再執行 `systemctl enable --now learnforge-epoch-cleanup.timer`。每小時執行一次、開機補跑錯過的排程，同一 service 不重疊啟動；預設單次上限八分鐘。批次達上限且最後一批已滿時，stderr 會輸出 `WARNING: cleanup batch limit reached;` 開頭的警告。同時安裝 `learnforge-epoch-cleanup-failure.service`；清理失敗時由 OnFailure 產生 `learnforge-epoch-cleanup-alert` 的 journal error 事件。部署方須轉送該事件及批次上限警告至監控系統，並監控超過排程週期、隨機延遲與八分鐘執行上限仍未成功的情況。於隔離環境以無效測試連線觸發失敗，查閱 `journalctl -t learnforge-epoch-cleanup-alert`，還原測試連線後手動執行確認正常。2026-12-14：d22fa69 的 PostgreSQL 批次上限及未到期保留測試已通過 CI 49138887699，CodeQL 49138887711 成功。415f0db 的隔離 Linux systemd unit 失敗、journal 告警與 timer 啟動測試已通過 CI 49139255982，CodeQL 49139255950 成功。正式排程、登入身分與外部告警送達仍待部署驗證。

外部權威檢查點讀取入口：設定 LEARNFORGE_CHECKPOINT_AUTHORITY_URL（HTTPS）、LEARNFORGE_CHECKPOINT_DATABASE_ID、LEARNFORGE_CHECKPOINT_AUTHORITY_TOKEN，以及由獨立可信部署設定提供的 LEARNFORGE_CHECKPOINT_MINIMUM_GENERATION（正安全整數），再執行 bash server/prepare-restored-database-from-authority.sh。入口以隨機 nonce 綁定請求與回應，並驗證資料庫識別、SHA-256 與 generation；權威服務異常時停止還原。缺失或不合法的最低版本會在網路請求前拒絕，權威回應低於最低版本也會拒絕；最低版本不得取自還原資料庫或備份，仍須由獨立權威來源維護並隨安全狀態更新。generation 另由下述獨立單調儲存與部署啟動閘門共同限制；正式使用仍須確保來源停寫、還原隔離及權威服務的防回滾能力。

## Independent checkpoint storage

`server/checkpoint-authority.sql` is installed only in a separately administered PostgreSQL authority database, never in a LearnForge application or restored database. `server/checkpoint-postgres.js` connects separate reader and writer identities to this schema. The writer can advance generations only through atomic compare-and-set; it cannot directly update or delete rows. Provision dedicated login identities outside Git. Database administrators, snapshots and failover can still roll back PostgreSQL itself: production requires an independently protected monotonic generation floor, restricted administration and tested failover/restore policy. This adapter alone is not a production anti-rollback guarantee.

### 權威檢查點讀取服務

以獨立唯讀登入角色設定 LEARNFORGE_CHECKPOINT_READER_DATABASE_URL，並設定 LEARNFORGE_CHECKPOINT_DATABASE_ID、LEARNFORGE_CHECKPOINT_AUTHORITY_TOKEN（至少 43 字元的 base64url 隨機憑證；建議使用 32 隨機 bytes）後執行 node server/start-checkpoint-authority.js。預設綁定 127.0.0.1:8789，可用 LEARNFORGE_CHECKPOINT_PORT 調整。每個服務實例僅授權一個 databaseId，POST /checkpoint 驗證 Bearer token、請求大小、資料庫識別及 nonce。資料庫錯誤回傳 503，回應禁止快取。可成對設定 LEARNFORGE_CHECKPOINT_TLS_CERT_PATH 與 LEARNFORGE_CHECKPOINT_TLS_KEY_PATH 啟用原生 HTTPS（最低 TLS 1.2）；兩者皆未設定時保留 loopback HTTP，僅能置於受信任且禁止記錄 Authorization header 的 HTTPS 反向代理後使用。設定不完整或憑證無效時啟動失敗。不要直接公開 loopback 服務。代理須限制請求速率、逾時與並行量。寫入憑證不得配置於讀取服務。PR #23（0e637fd）已加入真實 PostgreSQL 與 loopback HTTP 整合驗收（CI 49095752071、CodeQL 49095752060）；正式 TLS 代理及獨立防回滾 floor 維護仍待驗收。

PR #21（32d7a8a）已完成獨立 PostgreSQL 儲存及原子版本競爭、角色權限回歸，CI 49094103289 與 CodeQL 49094103268 成功。HTTP 入口新增合成 loopback 回歸，使用模擬 PostgreSQL adapter。

## 受控檢查點發布

部署維護者在所有來源寫入停止後，使用獨立 writer 登入角色設定 `LEARNFORGE_CHECKPOINT_WRITER_DATABASE_URL`，並以可信部署配置指定 `PGDATABASE`、`LEARNFORGE_CHECKPOINT_SOURCE_DATABASE`、`LEARNFORGE_CHECKPOINT_DATABASE_ID` 與 `LEARNFORGE_CHECKPOINT_EXPECTED_GENERATION`（首次發布為 0）。執行 `LEARNFORGE_SOURCE_QUIESCED=yes bash server/publish-restore-checkpoint.sh`，成功時只輸出新世代。來源擷取成功後才進行 CAS；世代衝突或擷取錯誤均中止。來源主機、資料庫名稱及 ID 的映射須由維護者保護；停寫聲明須由部署流程保證。發布成功後須更新獨立可信世代下限；正式環境仍須驗證防回滾與 TLS 整合。聚焦 Node 測試涵蓋合法輸入、格式拒絕與 CAS 衝突。
### 部署啟動授權

身分服務啟動前必須設定 `LEARNFORGE_DEPLOYMENT_AUTHORITY_URL`（HTTPS）、`LEARNFORGE_DEPLOYMENT_AUTHORITY_TOKEN`（獨立的至少 43 字元 base64url 憑證）、`LEARNFORGE_DEPLOYMENT_INSTANCE_ID`、`LEARNFORGE_CHECKPOINT_DATABASE_ID` 與 `LEARNFORGE_CHECKPOINT_MINIMUM_GENERATION`。兩個 PostgreSQL 連線必須回報相同資料庫名稱、伺服器位址、連接埠與 PostgreSQL 叢集識別碼，使用不同且分離的服務角色。啟動入口以 POST 向部署權威送出 databaseId、instanceId、隨機 nonce 與 target（database、address、port、clusterId）；只有 admitted=true、相同識別及 nonce、相同 target、且 generation 為不低於可信下限的正安全整數時才開始 OIDC 初始化與監聽。缺設定、連線錯誤、拒絕或權威不可用均停止啟動。

部署權威須由獨立可信控制面管理，並能獨立驗證實際資料庫實例、還原程序與來源隔離；單純比對名稱、位址或回傳請求欄位無法識別同位址的舊快照。服務在啟動時及每次新 HTTP 請求進入身分／資料處理器前重新檢查兩個資料庫角色、目標及權威決策；並行請求僅共用進行中的檢查，不快取已完成的授權。權威拒絕、資料庫或網路故障均回傳 503，程序內最高已接受世代作為後續最低值。身分寫入與應用資料交易在 COMMIT 前以獨立檢查連線池重新驗證權威及持久世代下限；不沿用提交檢查開始前已進行的授權，拒絕時回滾並回傳 503。權威決策與資料庫 COMMIT 並非原子操作，檢查後仍有短暫競爭窗口，提交前另由實際交易連線讀取資料庫名稱、位址、連接埠、叢集識別碼、登入角色與有效角色，並與同次權威決策使用的連線資料比對；不符即拒絕提交。應用交易須保有 SET LOCAL ROLE learnforge_app，身分交易須保有其登入角色。仍須倚賴 TLS、公鑰指紋與部署路由隔離；正式部署須有不可回滾的世代來源、固定連線路由、可信實例識別和流量隔離，並在還原前停止舊服務。已提供開發版部署權威服務，正式實例證明與 TLS 驗收仍待完成，不得因此開放公開服務。合成 Node 回歸涵蓋匹配決策、角色／目標不符、舊世代、nonce 不符與權威故障。
開發版權威：先在獨立 authority DB 套用 server/deployment-authority.sql。管理者在確認來源隔離、實例識別與 checkpoint 世代後，登錄唯一 databaseId 的 instanceId、generation、資料庫名稱、位址、連接埠與叢集識別碼；移除登錄即拒絕後續授權檢查，checkpoint 世代更新也會使舊登錄失效。讀取角色僅能查詢與目前世代相符的 view。設定 LEARNFORGE_DEPLOYMENT_READER_DATABASE_URL（獨立唯讀登入）、LEARNFORGE_CHECKPOINT_DATABASE_ID、LEARNFORGE_DEPLOYMENT_INSTANCE_ID、LEARNFORGE_DEPLOYMENT_AUTHORITY_TOKEN，執行 node server/start-deployment-authority.js（預設 loopback 8790；成對設定 LEARNFORGE_DEPLOYMENT_TLS_CERT_PATH 與 LEARNFORGE_DEPLOYMENT_TLS_KEY_PATH 可啟用原生 HTTPS，否則需受信任 HTTPS 代理）。登錄由控制面管理；此實作仍仰賴操作方證明實例和隔離，可拒絕同位址但不同叢集識別碼的資料庫；實體快照、複製叢集仍可能共用識別碼，無法防止資料庫管理者偽造或回滾。禁止公開部署。

PR #25（da63c80）已通過 PostgreSQL 整合 CI 49098144687 與 CodeQL 49098144654。啟動檢查另要求登入角色與 session_user 一致、排除可達高權限角色及跨服務成員資格。合成 PostgreSQL 回歸已加入，待 CI 執行；正式環境仍須限制資料庫物件所有權與直接授權。


2026-12-13：PR #26（cc0e70c）登入角色強化已合併，CI 49098897427 與 CodeQL 49098897435 成功。兩個權威服務新增原生 HTTPS 入口，合成 PostgreSQL 整合測試改用臨時憑證與原生 fetch，涵蓋可信憑證、錯誤主機名、不可信憑證及世代拒絕。PR #27（5de9a4b）已合併，PostgreSQL HTTPS 整合 CI 49100363833 與 CodeQL 49100363874 成功；正式部署憑證、代理、來源隔離與獨立世代下限仍待驗收。

部署叢集識別：在應用資料庫套用 server/025-deployment-cluster-id.sql，由固定 search_path 的 SECURITY DEFINER 函式讀取 PostgreSQL system_identifier，回傳十進位字串，避免 JavaScript 整數精度損失。控制面應從可信管理連線獨立讀取並登錄該值，不接受服務請求自行登錄。既有權威資料庫先套用 server/deployment-authority-cluster-upgrade.sql，原有未登錄叢集識別碼的紀錄會從授權 view 排除，待獨立查核並更新後才恢復授權。新安裝直接套用 server/deployment-authority.sql。PR #29（3f92596）已合併，PostgreSQL／HTTPS 整合 CI 49102572887 驗證叢集識別、直接函式權限拒絕及舊登錄升級失效，CodeQL 49102572890 成功。正式實例證明與防回滾仍待完成。


### PostgreSQL TCP 連線身分驗證

身分、應用、部署權威讀取、檢查點讀取與發布各使用對應的 `LEARNFORGE_IDENTITY_DATABASE_CA_PATH`、`LEARNFORGE_APP_DATABASE_CA_PATH`、`LEARNFORGE_DEPLOYMENT_READER_DATABASE_CA_PATH`、`LEARNFORGE_CHECKPOINT_READER_DATABASE_CA_PATH`、`LEARNFORGE_CHECKPOINT_WRITER_DATABASE_CA_PATH` 指定受信任 CA PEM 檔案。資料庫 URL 必須明列 TCP 主機、帳號、密碼與資料庫，禁止附加查詢參數；每次連線均驗證 CA、主機身分及最低 TLS 1.2，拒絕無 TLS 或驗證失敗。請依部署角色配置獨立信任根，限制 CA 檔案修改權限；實例憑證與私鑰不可存入 Git。正式憑證核發、隔離與輪替，以及獨立防回滾控制仍待實機驗收。

PR #31（fb37058）的合成 PostgreSQL TLS 整合覆蓋五個 Node 連線池的共用安全設定，以及錯誤主機名、錯誤 CA 和 URL 參數覆寫拒絕。歷史 CI 49103588132、CodeQL 49103588108 記錄為成功。此證據不涵蓋 shell 資料庫工具、正式實例身分證明或實際憑證輪替。

維護腳本（檢查點匯出、隔離還原、Epoch 清理）須明確設定單一 PGHOST 與純資料庫名稱 PGDATABASE；本機 Unix socket 必須明確指定絕對目錄，TCP 須提供 PGSSLROOTCERT，固定 verify-full、最低 TLS 1.2 並停用 GSS 加密協商。禁止 PGSERVICE、PGHOSTADDR、多主機和連線字串覆寫；仍須由部署環境管理 socket 權限、可信 CA 與實例身分。

Node 服務的資料庫連線另須設定各角色對應的 `LEARNFORGE_*_DATABASE_SPKI_PINS`（與 `*_DATABASE_CA_PATH` 同前綴）。值為受信任伺服器公鑰 SPKI DER 的 SHA-256 小寫十六進位指紋；允許兩個以逗號分隔的指紋供受控金鑰輪替。由可信部署管理者透過 `openssl x509 -in server.pem -pubkey -noout | openssl pkey -pubin -outform DER | openssl dgst -sha256 -r` 取得指紋，禁止從未驗證的遠端連線直接採信。輪替時先配置新舊指紋並重啟連線池，再部署新金鑰、確認連線，最後移除舊指紋並重啟。指紋驗證適用每次新建 TLS 連線，仍需 CA 與主機名稱驗證。若實例共用或複製私鑰，仍無法區分實例；正式私鑰隔離及獨立防回滾待實機驗收。

### 持久化世代下限

在獨立管理的 PostgreSQL 實例安裝 `server/generation-floor.sql`，由可信管理者預先登錄每個 databaseId 及其目前可信世代；禁止以還原備份或未驗證回應初始化。專用登入僅加入 `learnforge_generation_floor_client`，可呼叫原子單調更新函式，不能直接讀寫下限資料表。身分服務與還原權威讀取入口均須設定 `LEARNFORGE_GENERATION_FLOOR_DATABASE_URL`、`LEARNFORGE_GENERATION_FLOOR_DATABASE_CA_PATH`、`LEARNFORGE_GENERATION_FLOOR_DATABASE_SPKI_PINS`，使用同一可信下限；拒絕較舊世代、未登錄 ID 或儲存故障。管理者須保護此儲存的備份、管理權限與復原流程，避免和其他資料庫一起回滾。CI 合成測試使用三個獨立 PostgreSQL 叢集；正式獨立實例與管理邊界仍須實機驗收。

PR #35（4f91c1e，2026-12-13）已合併；Node 112/112、CI 49110368517 的 PostgreSQL／HTTPS 整合及 CodeQL 49110368494 成功。2026-12-14：ff12e09 使用獨立 PostgreSQL 叢集、不同 system_identifier、專用 CA/SPKI 與登入角色，驗證持久世代下限及權威回滾拒絕；CI 49143413334 日誌確認部署授權 PostgreSQL／HTTPS 整合成功，CodeQL 49143413339 成功。34563b2 進一步隔離權威叢集，與應用／身分及世代下限叢集具有不同 system_identifier；權威與下限均使用專用 CA/SPKI。CI 49144889364 日誌確認部署授權 PostgreSQL／HTTPS 整合成功，CodeQL 49144889282 成功。正式獨立管理與防備份回滾仍待實機驗收。
