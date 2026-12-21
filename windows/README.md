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

## 交付

dist/release 包含 LearnForge-Setup.exe、LearnForge-Portable.zip、Manual.pdf、Quickstart.pdf、SHA256SUMS.txt。下載後用 `Get-FileHash .\LearnForge-Setup.exe -Algorithm SHA256` 比對同一批成品附帶的清單。檔案雜湊不能證明發行者身分。

CI 成品保留 14 天。維護者在版本提交前更新 package.json 和 package-lock.json，確認簽章、第三方授權及 [ROADMAP](../ROADMAP.md) 發布條件。使用已登入的 GitHub CLI 執行 `python windows/release.py`，核對遠端 main、三項工作流程與 CI 成品。加上 `--draft` 才會建立 SanHsien/learnforge 的版本草稿，不自動公開。
