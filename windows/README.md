# Windows x64 建置與驗收

一般使用者請看[安裝說明](../README.md)與[圖文手冊](guide.html)。僅使用合成資料驗收。

## 建置

在全新工作樹執行，需 Python 3.14 x64、Git、Inno Setup 6、Edge、WebView2 Runtime、.NET Framework 4.8 與繁體中文字型。不要沿用舊版 dist/app 目錄。

~~~powershell
python -m pip install playwright==1.65.2
python -X utf8 windows/test_models.py
python -X utf8 windows/build.py
python -X utf8 windows/package.py
python -X utf8 windows/accept.py
~~~

建置會下載固定雜湊的 Python 內嵌版、WebView2 SDK 和 requirements.txt 指定的 Windows wheels。執行期間不需要系統 Python。兩種安裝方式都會把資料保存在使用者設定檔，請勿將該目錄打包。新增模型版本時須同時更新 models.json 的來源修訂與逐檔 SHA-256。

驗收使用臨時資料夾及獨立的 AcceptanceWebView 設定檔。測試前先關閉 LearnForge 與舊的 4173 服務。測試安裝停用捷徑與解除安裝登錄，保留實際檔案安裝及解除安裝流程。遇到新版本，另以舊版使用者資料副本測試升級。

## 隨附元件

0.1.3 的 `inventory.py` 比對 6 個固定版本的 Python 套件及其聲明，產生 `Python-packages.csv`。打包與解壓驗收均比對 [native.json](native.json) 的 86 個第三方原生與 WASM 檔案。升級相依項時先查來源、版本與授權，再更新雜湊。禁止直接以建置結果覆蓋基準。

- 內嵌 Python、WebView2 SDK、ONNX Runtime、Mammoth、PDF.js 與 OCR 的授權位置見 [ThirdParty.txt](notices/ThirdParty.txt)。依 [Apache 2.0 第 4 節](https://www.apache.org/licenses/LICENSE-2.0#redistribution) 標出 Tesseract.js 修改，JSZip 選用 MIT。WebView2 Runtime 由系統提供。
- 舊版 PyAV 的 FFmpeg 回報 LGPL v3+，但組態啟用了 x264、x265，且實際包含相關 DLL。[FFmpeg 授權說明](https://ffmpeg.org/legal.html) 將 libx264 列為 GPL 元件。CTranslate2 另含 NVIDIA cuDNN、Intel OpenMP。未據此推定整包可再散布，已將這些檔案排除於兩種成品。
- [E5](https://huggingface.co/intfloat/multilingual-e5-small) 和 [Whisper](https://huggingface.co/Systran/faster-whisper-small) 模型卡均標示 MIT。由使用者選擇後直接向來源下載，模型見 [models.json](models.json)，18 個轉錄套件見 [engine.json](engine.json)。請勿把使用者下載目錄加入成品。

雜湊只用來偵測變更。正式發布前仍需逐項確認 Microsoft 執行階段與原生庫的再散布條款、瀏覽器合併檔所含間接依賴的聲明，以及選用下載流程適用的授權義務。

## 交付

dist/release 包含 LearnForge-Setup.exe、LearnForge-Portable.zip、Manual.pdf、Quickstart.pdf、SHA256SUMS.txt。下載後用 `Get-FileHash .\LearnForge-Setup.exe -Algorithm SHA256` 比對同一批成品附帶的清單。檔案雜湊不能證明發行者身分。

CI 成品保留 14 天。維護者在版本提交前更新 package.json 和 package-lock.json，確認簽章、第三方授權及 [ROADMAP](../ROADMAP.md) 發布條件。使用已登入的 GitHub CLI 執行 `python windows/release.py`，核對遠端 main、三項工作流程與 CI 成品。加上 `--draft` 才會建立 SanHsien/learnforge 的版本草稿，不自動公開。
