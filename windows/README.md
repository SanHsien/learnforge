# Windows x64 建置與驗收

一般使用者請看[安裝說明](../README.md)與[圖文手冊](guide.html)。僅使用合成資料驗收。

## 建置

在全新工作樹執行，需 Python 3.14 x64、Git、Inno Setup 6、Edge、WebView2 Runtime、.NET Framework 4.8 與繁體中文字型。不要沿用舊版 dist/app 目錄。

~~~powershell
python -m pip install playwright==1.65.2
python -X utf8 windows/test_models.py
python -X utf8 windows/test_tutor_settings.py
python -X utf8 windows/build.py
python -X utf8 windows/package.py
python -X utf8 windows/accept.py
~~~

建置會下載固定雜湊的 Python 內嵌版、WebView2 SDK 和 requirements.txt 指定的 Windows wheels。執行期間不需要系統 Python。兩種安裝方式都會把資料保存在使用者設定檔，請勿將該目錄打包。新增模型版本時須同時更新 models.json 的來源修訂與逐檔 SHA-256。

驗收使用臨時資料夾及獨立的 AcceptanceWebView 設定檔。測試前先關閉 LearnForge 與舊的 4173 服務。測試安裝停用捷徑與解除安裝登錄，保留實際檔案安裝及解除安裝流程。遇到新版本，另以舊版使用者資料副本測試升級。

## 家教平台實測

只測有對應 API Key 的平台。使用隔離設定檔與合成資料，先確認允許對外請求及可能的費用。不要覆寫日常設定、擷取含憑證的畫面或保存原始請求、回應及標頭。

1. 取得模型清單，確認有可選模型。手動填入 ID 不算清單驗收成功。
2. 選擇支援對話的模型，確認「測試連線」取得非空回應。
3. 啟用後在相同平台預覽合成問題「為什麼高山上的水比較早沸騰？」確認未夾帶其他資料再送出。答案須說明氣壓降低使沸點下降。
4. 逐平台、逐項記錄結果及必要的錯誤類別，刪除隔離設定。缺金鑰、無權限與請求失敗分開記錄，禁止以模擬結果替代。

## 隨附元件

0.1.4 的 `inventory.py` 核對 5 個固定版本的 Python 套件、聲明及 [44 個原生與 WASM 檔案](native.json)，產生 `Python-packages.csv`。此審查限於本版原樣成品。更換版本、鏡像代管、預裝模型或另行打包時，須重新審查後才更新基準。

- 內嵌 Python、WebView2 SDK、ONNX Runtime、Mammoth、PDF.js 與 OCR 的授權位置見 [ThirdParty.txt](notices/ThirdParty.txt)。依 [Apache 2.0 第 4 節](https://www.apache.org/licenses/LICENSE-2.0#redistribution) 標出 Tesseract.js 修改，JSZip 選用 MIT。WebView2 Runtime 由系統提供。
- 舊版 PyAV 的 FFmpeg 回報 LGPL v3+，但組態啟用了 x264、x265，且實際包含相關 DLL。[FFmpeg 授權說明](https://ffmpeg.org/legal.html) 將 libx264 列為 GPL 元件。CTranslate2 另含 NVIDIA cuDNN、Intel OpenMP。未據此推定整包可再散布，已將這些檔案排除於兩種成品。
- [E5](https://huggingface.co/intfloat/multilingual-e5-small) 和 [Whisper](https://huggingface.co/Systran/faster-whisper-small) 模型卡均標示 MIT。由使用者選擇後直接向來源下載，模型見 [models.json](models.json)，18 個轉錄套件見 [engine.json](engine.json)。請勿把使用者下載目錄加入成品。

- [Python 授權](https://docs.python.org/3.14/license.html)及內嵌版 `runtime/LICENSE.txt` 的 Windows 附加條件均隨附。保留原有聲明，首次啟動要求同意[相同限制](notices/RuntimeTerms.txt)，再散布者也需向下游傳達。依 [Microsoft 再散布說明](https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files?view=msvc-170)，不假設具備另行散布 VC++ DLL 的資格。NumPy 連同其改名的 MSVCP DLL 改由使用者直接下載，禁止加入封裝。
- WebView2 SDK 依該版本隨附 BSD 條款保留 LICENSE、NOTICE，不宣稱 Microsoft 背書。ONNX Runtime、protobuf、flatbuffers、packaging、tokenizers 保留各自授權及 ONNX 第三方聲明。Inno Setup 保留原本署名和網址。
- [瀏覽器聲明](notices/Browser.txt)涵蓋依鎖檔解析的 32 個套件，排除 Node 專用下載及安裝腳本。更新後執行 `npm ci`、`node windows/browser-notices.mjs --write`，人工比對合併檔內嵌聲明，CI 會檢查差異。
- 選用元件僅依使用者確認向原站取得，保留原始 wheel 和授權檔。此結論不涵蓋代管、重新轉發、第三方服務使用權或個別地區的編解碼專利。

## 交付

dist/release 包含 LearnForge-Setup.exe、LearnForge-Portable.zip、Manual.pdf、Quickstart.pdf、SHA256SUMS.txt。下載後用 `Get-FileHash .\LearnForge-Setup.exe -Algorithm SHA256` 比對同一批成品附帶的清單。檔案雜湊不能證明發行者身分。

CI 成品保留 14 天。維護者在版本提交前更新 package.json 和 package-lock.json，確認簽章、第三方授權及 [ROADMAP](../ROADMAP.md) 發布條件。使用已登入的 GitHub CLI 執行 `python windows/release.py`，核對遠端 main、三項工作流程與 CI 成品。加上 `--draft` 才會建立 SanHsien/learnforge 的版本草稿，不自動公開。
