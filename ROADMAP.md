# LearnForge 路線圖

> 本 repo 後續工作的單一真相源。做完一項，就在同一個 commit 刪掉那一列；新工作只加在這裡。已完成的歷史在 [驗收清冊](docs/ACCEPTANCE.md)、[REVIEW](REVIEW.md) 與 git log，不在路線圖。
> 2026-12-21 更新，基準 `9098cd3`。歷史壓縮前的提交編號僅供追溯，最新驗收以 GitHub Actions 為準。

## 現況

單機、local-first 的自適應自修原型（每位學習者、每個科目各自隔離教材、作答、掌握證據與複習日期）。2026-12-06 起 P0 單機原型驗收與 P1 安全補驗收都已**限定範圍**結案，結案範圍、證據與排除項目見 [驗收清冊](docs/ACCEPTANCE.md)，不再列為待辦：

- P0 交付 commit `24aeab0`（CI 47616976221、CodeQL 47616976109 均成功）；P1 代表性補驗收（程序隔離與 OCR、暫存復原、PDF／DOCX 不可信輸入、舊 origin 資料遷移）收在 `3ba2cee`。
- P2 `b27e149`：CI 48803470334 與 CodeQL 48803470348 成功。怎麼查：`gh run list --repo SanHsien/learnforge --limit 5`。
- 已知限制仍成立：macOS 4 GiB 整組硬記憶體限制、通用後代逃逸、永久 OS 終止拒絕、實際斷電、Safari／Windows WebKit 原生媒體、長期 OCR 記憶體成長；寫在 [驗收清冊](docs/ACCEPTANCE.md)「排除項目及已知限制」與 [SECURITY](SECURITY.md)，**不等同通過**。
- 名稱：2026-12-06 查核已有同名教育軟體與近似商標線索，官方個案結果沒取得（USPTO TSDR 回 401／403／404，TIPO 無個案頁），詳見 [REVIEW](REVIEW.md)「LearnForge 名稱查核」。目前只是原型代稱。
- repo 於 2026-11-22 建立，晚於艦隊的一次性歷史壓縮，所以不壓縮；`multi-commit` 已用 `fleet-waiver` 豁免（理由寫在 `.github/dependabot.yml`）。

- P2 已實作知識點、題庫、逐題複習、錯題本及可解釋掌握證據。Chrome 合成資料驗收涵蓋新增、答對、答錯及跨科隔離；完整備份 `fb49732` 已加入，CI 48806884218、CodeQL 48806884303 成功，Node 44/44 與 Chrome 合成資料匯出、還原、拒絕竄改測試通過。

## 近期審查

依 [全庫審查盤點](REVIEW.md) 優先核對身分、同步與資料庫權限的一致性，再處理前端切換、媒體回收、評量及部署。完成後移除此段。

## P3、P4 待外部條件驗收

| 項目 | 已有證據 | 剩餘條件 |
| --- | --- | --- |
| P3 家教品質 | 語意搜尋回歸 134/134。T1–T5 資料界線與三家供應商請求格式採合成測試，見[評量規準](docs/P3-EVALUATION.md)。 | 設定真實供應商，逐案預覽並同意後取得回覆，由真人評分。 |
| P4 部署與金鑰管理 | 隔離環境涵蓋雙裝置同步、[部署授權](docs/P4-DEPLOYMENT-RUNBOOK.md)、[Raft 復原](docs/P4-VAULT-RUNBOOK.md)及[排程告警與復原](docs/P4-EPOCH-MAINTENANCE-RUNBOOK.md)。 | 私有環境驗證同步、實例身分、獨立防回滾、跨主機復原、分人保管及排程告警送達，另需獨立安全與隱私審查。正式 OIDC 與瀏覽器憑證信任本階段不驗收。 |

## 中期：等條件成立再做

| 項目 | 觸發條件 | 驗收方式 | 建議執行者 | 證據 |
| --- | --- | --- | --- | --- |
| 商業發布前重新命名並完成正式商標查核 | 要商業發布、公開部署或對外募集使用者之前 | 新名稱完成 TIPO／USPTO／WIPO 個案檢索（相同與近似文字，第 9、41、42 類）並留下官方結果；README、SECURITY、架構、套件名同步；**IndexedDB、備份 schema、轉錄目錄識別碼要不要跟著換，須先寫舊資料遷移方案**（目前刻意保留舊識別碼） | 維護者 | [REVIEW](REVIEW.md)「LearnForge 名稱查核」 |
| 複習間隔實證校準 | 有合法且適當的真實學習成效資料可供評估 | 已完成[合成敏感度分析](docs/REVIEW-INTERVAL-EVALUATION.md)；真實資料須能支持排程比較及個人化效果才調整預設 | 維護者 | [評估報告](docs/REVIEW-INTERVAL-EVALUATION.md) |
| 補驗 Safari／Windows WebKit 媒體與 macOS 4 GiB 硬限制 | 目標使用者實際用到 Safari 或 macOS 轉錄，或 macOS 出現可行的整組記憶體限制手段 | 對應實機（或 runner）測試留下 run id 與結果；通過才可從「已知限制」移除 | Claude Sonnet | [驗收清冊](docs/ACCEPTANCE.md) |

## 刻意不做

| 不做什麼 | 理由 | 什麼情況下重新考慮 |
| --- | --- | --- |
| 公開部署或啟用 GitHub Pages | `learnerId`／`subjectId` 與 IndexedDB 只是瀏覽器端邏輯隔離，沒有帳號級授權與加密 | 後端授權與隱私審核完成 |
| 把真實家人教材、作答或憑證提交 Git，或用它們測試 | 公開 repo；測試一律用合成資料 | 不會 |
| 宣稱 1／3／7／14 天複習間隔是最佳策略 | 尚無真實學習成效校準 | 見中期「複習間隔實證校準」 |
| 為已知限制（千輪 OCR 記憶體成長、完整 OS 程序覆蓋）繼續追查 | 2026-12-06 維護者調整 P0 範圍時明確排除 | 目標使用情境變更（例如多人共用主機） |

## 維護方式

做完一項，就在同一個 commit 刪那一列並更新「現況」的日期與 SHA；完成前跑 `npm ci`、`npm test` 與所有 `src/*.js`、`tests/*.js` 的 `node --check`（[AGENTS](AGENTS.md)）。艦隊側用 `python -m fleet_ops audit` 檢查本檔有沒有跟上工作。
