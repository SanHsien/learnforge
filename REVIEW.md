# LearnForge 審查與驗收證據

## 2026-12-21｜Windows AI 家教設定 0.1.5

- `9e5134b` 新增原生設定與 DPAPI 保管，修正桌面版沿用環境變數、手冊仍要求手動設定及覆蓋安裝的問題。Windows 11 隔離設定檔實際操作空欄提示、遮罩輸入、儲存、重開視窗、沿用金鑰更換模型、切換三平台、取消測試及停用刪除。核對本機服務平台清單即時生效，停用後未採用測試環境變數。
- 隔離副本以模擬傳輸驗證測試成功與失敗提示，確認固定短句、不寫入未儲存設定。Chrome 合成測試通過三平台格式、教材範圍、逐次同意及對話隔離。未向真實供應商發送請求。
- Node 143 項、DPAPI 設定 4 項、供應商 4 項通過；本機服務 37 項通過、10 項略過。免安裝啟動、安裝、重裝、移除後讀回合成資料通過。更新四頁手冊及快速入門。

## 2026-12-21｜P5 第三方散布審查

- `46e9e3d` 完成 [0.1.4 原樣成品審查](windows/README.md#隨附元件)。移出含 MSVCP DLL 的 NumPy，改由使用者另行下載。內附 5 個 Python 套件、44 個第三方原生及 WASM 檔案，補入 32 個瀏覽器相依套件的聲明與 Python Windows 附加條件。實測點「否」會退出，未寫入同意紀錄。自動化啟動測試使用隔離設定檔，略過互動條款。
- Windows 11 x64 免安裝、安裝、同版重裝、移除後讀回合成資料通過。實際下載 NumPy 後，經封裝的本機服務查到合成沸點教材、產出兩段字幕並正常退出。0.1.3 原目錄覆蓋更新未驗收，建議先移除舊版。Windows 10 與簽章保留。

- `ad588ea` 修正舊版僅依套件版本及授權檔判斷散布內容的缺口。0.1.3 改用 6 個內附 Python 套件、86 個原生與 WASM 檔案雜湊，補齊 OCR 修改標示及第三方聲明。[審查依據與限制](windows/README.md)。
- Windows 11 x64 隔離測試通過免安裝啟動、安裝、重裝及解除安裝後讀回學習者。另由內嵌 Python 實際下載 18 個選用套件，經桌面服務轉錄 8 秒合成 WAV，產出兩段字幕且服務正常退出。「攝氏」仍誤辨為「設施」。
- 本機 JavaScript 143 項、模型與封裝防護 4 項、相依檢查 20 項通過。本機服務測試 37 項通過、10 項略過。

## 2026-12-21｜Windows 11 x64 互動驗收

修復提交 `b13eb7f`。本機 Windows 11 組建 26300，使用一般安裝精靈、桌面捷徑目標與隔離的合成 WebView2 設定檔。

- 0.1.0 首次啟動、範例教材、題庫、作答與錯題本、家教預覽、加密備份及錯誤密碼拒絕。依序升級至 0.1.1、0.1.2，核對原學習者、教材、作答、版本與錯題。兩份 PDF 可由選單開啟，手冊四頁、指南一頁。
- 補上繁中安裝引導，移除桌面離線模式無效的帳戶入口，說明未安裝模型時的操作。驗證 Markdown、PDF、DOCX 與掃描 PDF OCR；從選單下載 E5 與 Whisper，重新啟動後能搜尋與轉錄。
- 修復轉錄子程序繼承桌面生命週期管線造成的阻塞。相同 8 秒合成語音原先等待 90 秒仍未完成，修後安裝版與免安裝版均產生逐字稿。「攝氏」誤辨為「設施」，仍需人工校對。新增 Windows 管線回歸測試。Node 測試範圍限定於專案 tests，避免掃入建置目錄。
- 本機 Node 143 項通過，Python 工具 166 項中 139 項通過、27 項略過。Windows 10 及正式發布條件見[路線圖](ROADMAP.md)。

## 2026-12-21｜P5 Windows 桌面測試版

- `c68959a` 加入 WebView2 與內嵌 Python。隔離目錄實際下載並校驗 E5、Whisper。E5 以內嵌環境重跑 134/134，Whisper 靜音 VAD 輸出 0 段，只驗證載入及推論。家教加入縮小問題、連錯後解釋及反例追問，未變更自評與複習排程。
- `a6d4120` 的 [Windows CI](https://github.com/SanHsien/learnforge/actions/runs/50795306478)、[CodeQL](https://github.com/SanHsien/learnforge/actions/runs/50795306609) 和 [依賴檢查](https://github.com/SanHsien/learnforge/actions/runs/50795307067) 通過。交付安裝版、免安裝版、四頁手冊、一頁指南與 SHA-256 清單。
- `bd5158a` 加強驗收。本機在獨立 WebView2 設定檔新增合成學習者，安裝、同版重裝、解除安裝後由免安裝版讀回。另以 Chrome 驗證加密匯出、錯誤密碼拒絕及還原。後續跨版本升級見上節。未驗證實體換機。

## 驗收範圍

2026-12-21 起桌面端只維護 Windows x64。過往 macOS、Linux 媒體與程序測試僅供追溯。伺服器端 Linux 驗收獨立保留。

| 階段 | 已驗證 | 證據與限制 |
| --- | --- | --- |
| P0、P1 | 單機學習流程、文件匯入、OCR、暫存復原、舊來源移轉及程序隔離 | [驗收清冊](docs/ACCEPTANCE.md)與[轉錄說明](docs/TRANSCRIPTION.md)。影音品質只部分驗收，須人工校對 |
| P2 | Chrome 合成資料涵蓋題庫作答、跨科隔離、完整備份還原及拒絕竄改 | [備份 CI](https://github.com/SanHsien/learnforge/actions/runs/48806884218)。掌握證據來自使用者自評 |
| P3 搜尋 | 原版 E5 在 18 組中文合成回歸題完整匹配 134/134 | [評量方法](docs/P3-EVALUATION.md)。部分題組曾用於調整規則，分數不能代表未知教材的正確率 |
| P3 家教 | Chromium 驗證 T1–T5 資料選取、逐次同意、切換與遲到回覆。三家供應商以模擬傳輸驗證請求格式 | 未取得真實回覆或人工品質分數 |
| P4 同步 | [Chromium 雙裝置加密同步](https://github.com/SanHsien/learnforge/actions/runs/49800833974)、PostgreSQL 角色權限與重送控制 | 隔離環境與合成資料，見[安全設計](docs/P4-SECURITY-DESIGN.md) |
| P4 維運 | [Raft 快照復原與主節點故障](https://github.com/SanHsien/learnforge/actions/runs/50461443414)、[systemd 排程及失敗事件](https://github.com/SanHsien/learnforge/actions/runs/49139255982) | 單機 Docker 與隔離 Linux。見[部署授權](docs/P4-DEPLOYMENT-RUNBOOK.md)、[金鑰復原](docs/P4-VAULT-RUNBOOK.md)、[清理告警](docs/P4-EPOCH-MAINTENANCE-RUNBOOK.md) |

## 修復與回歸

| 日期 | 提交 | 修復或新增檢查 |
| --- | --- | --- |
| 2026-12-21 | `9babdc3`、`1a59287` | 新增 Windows CI，修復轉錄標記擁有者與 ACL，拒絕覆寫及硬連結。搜尋摘要在載入模型前檢查缺組、重複組與題數 |
| 2026-12-21 | `2b23a13` | 切換學習者立即清空舊科目並忽略過期查詢。Chromium 驗證鍵盤切換。模擬 Windows Job 關閉失敗後仍回收子程序，維護手冊保留既有設定 |
| 2026-12-21 | `c96178d` | 同步只接受下一版回覆，異常時保留原操作重試。核對資料表、欄位及特權函式授權，拒絕無效 OCR 輸出和評量索引。內附套件比對未涵蓋完整第三方原始碼審計 |
| 2026-12-21 | `9098cd3`、`057cd9c` | 修正 Whisper 算式誤判與語料覆寫、維護連線逾時、部署世代更新與 Action 版本檢查 |
| 2026-12-20 | `efc7257`、`3d6cfcb` | 核對備份大小、還原資料與字幕範圍，統一匯出快照及跨時區作答排序，處理家教回覆中斷 |
| 2026-12-19 | `5afdd2d`、`8ac4e15` | 拒絕未評量占位文字與錯誤日期，測試供應商請求及清理排程失敗後復原 |
| 2026-12-19 | `056de98`、`ce3cadb` | 分別核對 Vault 主節點與本機 Raft 進度，演練舊節點重新加入、兩次選主及金鑰延續 |

[歷史審查全文](https://github.com/SanHsien/learnforge/blob/b6d4f762b1406d74be4bd7ee0de7a324d51f43bf/REVIEW.md)保留早期修復編號、失敗案例與逐輪評量。尚待驗收及排除項目統一見[路線圖](ROADMAP.md)。

## LearnForge 名稱查核

2026-12-06 發現同名教育軟體及近似商標線索。LearnForge 暫作原型代稱，未取得正式個案結果。發布前需在 [TIPO](https://cloud.tipo.gov.tw/S282/S282WV1/)、[USPTO](https://tmsearch.uspto.gov/) 及 [WIPO](https://www.wipo.int/en/web/global-brand-database) 核對相同與近似名稱、權利狀態及第 9、41、42 類商品服務。
