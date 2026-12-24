# LearnForge · 學習工坊

LearnForge 是一套免費分享的 Windows 家庭學習工具，讓孩子自己整理錯題、安排複習，也讓家長看見哪些觀念還需要練習。

- **每天從待複習清單開始。** 同一題連續不看提示答對，複習間隔依序延長為 1、3、7、14 天。同一天重複答對只算一次。答錯或使用提示，隔天再練。
- **每位家人按科目整理教材與錯題。** 學習紀錄預設留在這台電腦。同一個 Windows 帳戶內可切換學習者，彼此仍能查看紀錄。需要隱私時請分開使用 Windows 帳戶。
- **需要時再開 AI 家教。** 不設定也能練習。啟用外部 API 後，送出的問題和選取的內容會交給服務商處理，可能產生費用。

既有 Linux、macOS 相關成果可保留歷史驗收紀錄，停止投入跨平台桌面開發與維護。Linux 私有伺服器與資料庫驗證仍保留。

## 安裝 Windows 桌面測試版 0.1.13

[下載安裝版（建議）](https://github.com/SanHsien/learnforge/releases/download/v0.1.13/LearnForge-Setup.exe) · [下載免安裝版](https://github.com/SanHsien/learnforge/releases/download/v0.1.13/LearnForge-Portable.zip) · [快速入門 PDF](https://github.com/SanHsien/learnforge/releases/download/v0.1.13/Quickstart.pdf) · [圖文手冊 PDF](https://github.com/SanHsien/learnforge/releases/download/v0.1.13/Manual.pdf)

以 Windows 11 x64 為驗收環境；Windows 10 不列入本階段測試與驗收。測試版未簽章。請從[版本下載頁](https://github.com/SanHsien/learnforge/releases/tag/v0.1.13)核對 SHA256SUMS.txt，勿停用 Windows 安全防護。本專案免費分享，不提供個別技術支援。

- **一般安裝**　執行 `LearnForge-Setup.exe`，依序按「下一步」「安裝」「完成」。從舊版更新前請先備份、關閉並解除安裝舊版，避免沿用舊元件。免安裝版請解壓至新目錄。
- **免安裝**　完整解壓 `LearnForge-Portable.zip`，雙擊 `LearnForge.exe`。兩版均內建 Python，需 Microsoft Edge WebView2 Runtime 與 .NET Framework 4.8。
- **第一次使用**　閱讀[第三方條款](windows/notices/RuntimeTerms.txt)，同意後進入程式。選取家人與空白科目，點「載入範例教材」。選單可開啟快速入門與使用手冊，亦可讀取[圖文版原稿](windows/guide.html)。
- **選用功能**　在「模型管理」先下載共用運算元件（NumPy，來自 PyPI），舊版使用者也需要補裝。語意搜尋另需 E5，轉錄另需 Whisper，模型各約 500 MB，來自 Hugging Face。
- **影音轉錄**　除共用元件與 Whisper 外，還要下載「轉錄引擎（PyPI）」。已有的模型與引擎可沿用。下載時會核對 SHA-256，完成後重啟。不下載也能播放影音、手動輸入逐字稿。

安裝包不含模型、NumPy 與轉錄引擎。第三方聲明見安裝目錄的 `notices/ThirdParty.txt`。請勿轉發舊版成品或將下載的元件重新打包。詳見[散布條件](windows/README.md#隨附元件)。

兩版共用 `%LOCALAPPDATA%\LearnForge`，解除安裝會保留資料。原瀏覽器與桌面版使用不同設定檔，請先匯出加密備份、停止舊服務，再用桌面版還原。換機也請使用備份。

家教回覆後，選取看不懂的文字，按「展開選取的步驟」或「為什麼這樣算」，即可編輯提問並預覽。需要完整證明時，可在預覽前勾選「完整證明模式」。需要提示時，可選思考方向、關鍵概念或下一步。若使用外部平台，可將回覆貼回家教區，再選取步驟追問。

## 從原始碼啟動（Windows）

在專案根目錄執行 `python tools/local_server.py`，開啟 [本機學習工坊](http://127.0.0.1:4173)。服務只監聽本機，請勿直接用 `file://` 開啟。

1. 新增並選取學習者與科目。貼上教材或匯入檔案，校對預覽後按「儲存教材」。切換科目會暫時保留未儲存的內容，關閉程式就會遺失。每次儲存都會保留舊版。
2. 建立知識點與題庫，或自由登錄題目。記下作答、提示次數並自評結果，從錯題本和待複習清單重練。
3. 同題連續無提示答對，依序在 1、3、7、14 天後複習。答錯或使用提示就回到 1 天。儀表板依各題最新作答顯示掌握證據，間隔只做過[合成資料評估](docs/REVIEW-INTERVAL-EVALUATION.md)。

**共用瀏覽器的人可以切換查看其他學習者的紀錄。** 本機資料按網站來源存放在 IndexedDB，沒有帳號級隔離。請勿保存敏感資料、啟用 GitHub Pages 或公開部署。P4 伺服器程式只在 CI 以合成資料驗收，不提供也不計畫部署；本機模式不會自動同步。

## 備份與移轉

清除網站資料、使用無痕模式或換裝置可能失去紀錄。定期「匯出加密備份」保存全部學習者和科目（AES-256-GCM，原始資料上限 32 MB）。密碼至少 12 字元，請另行保管，遺失無法還原。完整備份還原時建立獨立副本。未加密完整備份與單科 JSON 都須妥善保管。

舊資料在 `localhost:4173` 時，先停止一般服務，再執行 `python tools/local_server.py --legacy-export`。用原瀏覽器設定檔開啟 [舊來源](http://localhost:4173) 逐科匯出 JSON，到 [新來源](http://127.0.0.1:4173) 匯入並核對，最後停止服務並以一般模式重啟。舊來源只提供靜態頁面，原資料會保留。

## 教材格式

| 格式 | 單檔上限 | 處理方式 |
| --- | --- | --- |
| TXT、Markdown、CSV | 1 MB | 擷取文字，支援 UTF-8、UTF-16 與 Big5，教材最多 10 萬字元 |
| PDF、DOCX | 8 MB | PDF 最多 100 頁，其中最多 20 頁需 OCR。舊版 DOC 請先轉檔 |
| PNG、JPEG、WebP | 8 MB | 本機繁體中文 OCR，原圖不進備份 |
| MP3、WAV、M4A、MP4、WebM | 100 MB | 暫時播放、手動輸入或用[本機 Whisper](docs/TRANSCRIPTION.md) 產生草稿 |

OCR 與轉錄結果都需人工校對。影音轉錄只有部分平台及品質驗收，詳見[驗收清冊](docs/ACCEPTANCE.md)。

## 選用搜尋與家教

**本機語意搜尋**只查目前科目已儲存的教材。安裝 `onnxruntime`、`tokenizers`、`numpy`，備妥含 `tokenizer.json` 和 `model.onnx` 的 multilingual E5 目錄，再用 `python tools/local_server.py --semantic-model-dir <模型目錄>` 啟動。服務不會自動下載模型。見 [P3 評量](docs/P3-EVALUATION.md)。

**AI 家教**可手動複製指令，或由本機服務呼叫 API。預設不含姓名、教材或作答。選擇要分享的教材、作答、診斷或最近四輪問答後，逐次預覽全文並同意。對話暫存於頁面，重新載入即清除。API 指令上限 24,000 字元，第三方可能收費及保留資料，送出後無法撤回。

### Windows 桌面版設定 AI 家教

沒有 API Key 也能手動複製家教指令。使用自動清單和直接問答需要對應平台的 API Key，請勿貼入登入密碼、Cookie 或 OAuth 權杖。

1. 點上方「AI 家教設定」，先選平台，再貼上該平台的 API Key。停止輸入約一秒後會自動向該平台查詢模型，不會傳送教材或作答。
2. 從「模型」下拉選單選一個模型。已有金鑰可留空並按「重新取得」。若平台不允許列出模型，可手動輸入模型 ID。
3. 按「測試連線」並確認。只送出 `Reply only with OK.`，可能收費。測試不會儲存設定。若失敗，檢查網路、金鑰、模型權限及額度。
4. 按「儲存並啟用」。在家教區選同一平台，重新產生預覽、確認內容後送出。無須重啟。只改模型時可留空金鑰，換平台須重填。
5. 「停用並刪除金鑰」會刪除本機設定。已送出的請求無法撤回，若需撤銷金鑰，請到供應商控制台操作。

三個平台的家教回覆每次最多使用 4,096 個生成 token（含推理），連線測試上限為 1,024。較長解答可能增加費用。若達上限而中斷，程式不會保存片段或自動重送，請拆題再問。

清單來自 [OpenAI](https://platform.openai.com/docs/api-reference/models/list)、[Claude](https://platform.claude.com/docs/en/api/models/list) 或 [Gemini](https://ai.google.dev/api/models)。Gemini 只列出支援 `generateContent` 的模型。平台列出的模型未必支援家教對話，建議先測試再儲存。

安裝版與免安裝版共用一組設定。桌面版以 [Windows DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) 加密保管，金鑰不進網頁或學習備份。同一 Windows 帳戶的其他使用者仍能使用或更改設定。解除安裝會保留設定，移交電腦前請先停用並刪除金鑰。

### 自行啟動 Python 服務

僅命令列版使用下列環境變數，桌面版請改用上方設定。在啟動服務前設定 `LEARNFORGE_TUTOR_ENABLED=1` 與一組伺服器環境變數。憑證不得放進前端、Git 或備份。

| 平台 | 金鑰與模型 |
| --- | --- |
| ChatGPT | `OPENAI_API_KEY`、`OPENAI_MODEL` |
| Claude | `ANTHROPIC_API_KEY`、`ANTHROPIC_MODEL` |
| Gemini | `GEMINI_API_KEY`、`GEMINI_MODEL` |

## 開發與驗收

桌面封裝與版本管理見 [Windows 建置說明](windows/README.md)。安裝 Node.js 後執行 `npm ci`、`npm test`。瀏覽器測試另需 Playwright、Pillow 和 Chrome，執行 `python tools/browser_smoke.py`。測試只用合成資料。

[路線圖](ROADMAP.md) · [審查證據](REVIEW.md) · [安全界線](SECURITY.md) · [架構](docs/ARCHITECTURE.md) · [更新紀錄](CHANGELOG.md) · [開發規則](AGENTS.md)

## 授權

目前 main 的 LearnForge 自有程式碼與文件採用 [MIT 授權](LICENSE)。使用、修改與散布時請保留著作權及授權聲明。Windows 版自 v0.1.12 起附上 LICENSE，v0.1.11 以前的成品維持原樣。第三方元件仍依各自條款，見 [Windows 散布說明](windows/README.md#隨附元件)。

---

[![Support me on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/SanHsien) [![台灣贊助（綠界 ECPay）](https://img.shields.io/badge/%E5%8F%B0%E7%81%A3%E8%B4%8A%E5%8A%A9-%E7%B6%A0%E7%95%8C%20ECPay-2EA44F?style=for-the-badge)](https://p.ecpay.com.tw/C93537C)
