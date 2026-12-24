using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class Desktop : Form {
    const string Origin = "http://127.0.0.1:4173/";
    readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    readonly string state = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "LearnForge");
    readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
    readonly MenuStrip bar = new MenuStrip();
    readonly bool test;
    Process server;
    bool closing, busy, discard, asking;

    [STAThread]
    static int Main(string[] args) {
        bool first;
        using (var mutex = new Mutex(true, @"Local\LearnForge.Desktop", out first)) {
            if (!first) {
                if (args.Length == 0) MessageBox.Show("LearnForge 已開啟，請從工作列切換到原視窗。");
                return 2;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool smoke = args.Length == 1 && args[0] == "--smoke";
            if (!smoke) {
                string folder = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "LearnForge");
                string receipt = Path.Combine(folder, "runtime-terms-v1.accepted");
                try {
                    if (!File.Exists(receipt)) {
                        string terms = File.ReadAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,
                            "notices", "RuntimeTerms.txt"));
                        if (MessageBox.Show(terms, "LearnForge 第三方條款", MessageBoxButtons.YesNo,
                            MessageBoxIcon.Information, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return 0;
                        Directory.CreateDirectory(folder);
                        File.WriteAllText(receipt, DateTime.UtcNow.ToString("o"));
                    }
                } catch (IOException) { MessageBox.Show("無法讀寫條款，請確認檔案完整及資料夾權限。"); return 1; }
                  catch (UnauthorizedAccessException) { MessageBox.Show("無法存取條款或設定檔。"); return 1; }
            }
            Application.Run(new Desktop(smoke));
            return Environment.ExitCode;
        }
    }

    Desktop(bool smoke) {
        test = smoke;
        Text = "LearnForge 學習工坊 ｜ 啟動中";
        Size = new Size(1150, 820);
        StartPosition = FormStartPosition.CenterScreen;
        if (test) { Opacity = 0; ShowInTaskbar = false; Environment.ExitCode = 1; }
        Controls.Add(view);
        Controls.Add(bar);
        bar.Items.Add("快速入門", null, delegate { Guide("Quickstart"); });
        bar.Items.Add("使用手冊", null, delegate { Guide("Manual"); });
        bar.Items.Add("載入範例教材", null, async delegate {
            string ok = await view.CoreWebView2.ExecuteScriptAsync(
                @"(() => {
                    const field = document.querySelector('#material');
                    if (!field || field.value || document.querySelector('#workspace').hidden) return false;
                    field.value = '水在一大氣壓下約 100°C 沸騰。外界氣壓降低，水的沸點也降低。想一想：在高山煮飯為什麼需要更多時間？';
                    field.dispatchEvent(new Event('input', {bubbles:true}));
                    field.focus();
                    return true;
                })()");
            if (ok != "true") MessageBox.Show("請先選擇一個教材空白的科目。");
        });
        var models = new ToolStripMenuItem("模型管理");
        bar.Items.Add(models);
        bar.Items.Add("AI 家教設定", null, delegate {
            using (var settings = new TutorSettings(args => Python(args, true))) settings.ShowDialog(this);
        });
        RefreshModels(models);
        bar.Enabled = false;
        Shown += async delegate { await Start(); };
    }

    void RefreshModels(ToolStripMenuItem models) {
        models.DropDownItems.Clear();
        foreach (string key in new [] {"numpy", "e5", "whisper", "engine"}) {
            string label = key == "numpy" ? "共用運算元件（NumPy）" : key == "e5" ? "E5 語意搜尋" : key == "engine" ? "轉錄引擎（PyPI）" : "Whisper 模型";
            bool present = Directory.Exists(Path.Combine(state, key));
            models.DropDownItems.Add((present ? "移除 " : "下載 ") + label, null,
                async delegate { await Manage(key, present); if (!closing) RefreshModels(models); });
        }
    }

    void Guide(string name) {
        try { Process.Start(Path.Combine(root, name + ".pdf")); }
        catch { MessageBox.Show("請安裝 PDF 閱讀器，或從安裝目錄開啟手冊。"); }
    }

    Process Python(string args, bool settings = false) {
        return Process.Start(new ProcessStartInfo(Path.Combine(root, @"runtime\python.exe"),
            @"-B tools\" + (settings ? "" : "desktop.py ") + args) {
            WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true
        });
    }

    async Task Manage(string key, bool remove) {
        string prompt = remove ? "移除元件將關閉程式。請先儲存工作。繼續嗎？" :
            key == "numpy" ? "從 PyPI 下載 NumPy 執行元件，供 E5 與轉錄共用。確認校驗後啟用？" :
            key == "engine" ? "從 PyPI 下載並執行第三方轉錄元件（含 PyAV、FFmpeg、CTranslate2）。須另裝 Whisper 模型及共用運算元件。確認下載並校驗後啟用？" :
            "從 Hugging Face 下載約 500 MB，校驗成功後安裝。" +
            (key == "whisper" ? "轉錄還需要另裝轉錄引擎及共用運算元件。" : "E5 還需共用運算元件。") + "繼續嗎？";
        if (MessageBox.Show(prompt, "模型管理", MessageBoxButtons.YesNo) != DialogResult.Yes) return;
        bar.Enabled = false;
        busy = true;
        try {
            if (remove) { view.Dispose(); StopServer(); }
            using (var job = Python((remove ? "remove " : "install ") + key)) {
                string line;
                while ((line = await job.StandardOutput.ReadLineAsync()) != null)
                    Text = "LearnForge ｜ " + line;
                job.WaitForExit();
                MessageBox.Show(job.ExitCode == 0 ? "完成。請重新啟動 LearnForge。" :
                    "操作失敗，請確認網路、磁碟空間及檔案權限後重試。");
            }
        } catch (Exception) { MessageBox.Show("無法管理模型。"); }
        finally {
            busy = false;
            if (remove) Close();
            else { Text = "LearnForge 學習工坊"; bar.Enabled = true; }
        }
    }

    async Task Start() {
        try {
            Directory.CreateDirectory(state);
            server = Python("");
            var ready = server.StandardOutput.ReadLineAsync();
            if (await Task.WhenAny(ready, Task.Delay(60000)) != ready || await ready != "READY")
                throw new IOException();
            if (closing) return;
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(state, test ? "AcceptanceWebView" : "WebView"));
            await view.EnsureCoreWebView2Async(env);
            var web = view.CoreWebView2;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.IsWebMessageEnabled = false;
            web.NavigationStarting += (s,e) => { e.Cancel = !e.Uri.StartsWith(Origin, StringComparison.Ordinal) || server == null || server.HasExited; };
            web.NewWindowRequested += (s,e) => { e.Handled = true; };
            web.NavigationCompleted += Loaded;
            server.Exited += delegate {
                if (!closing && IsHandleCreated) BeginInvoke((Action)delegate { if (!closing) Fail(); });
            };
            server.EnableRaisingEvents = true;
            // Versions before 0.1.13 let the browser reuse their scripts after an upgrade. Learning data is not in this cache.
            await web.CallDevToolsProtocolMethodAsync("Network.clearBrowserCache", "{}");
            if (closing) return;
            web.Navigate(Origin);
        } catch (Exception) { if (!closing) Fail(); }
    }

    async void Loaded(object sender, CoreWebView2NavigationCompletedEventArgs e) {
        if (closing) return;
        if (!e.IsSuccess) { Fail(); return; }
        Text = "LearnForge 學習工坊";
        bar.Enabled = true;
        if (test) {
            try {
                // Only the separate acceptance profile receives synthetic data.
                bool seed = !File.Exists(Path.Combine(state, "acceptance.seeded"));
                if (seed) {
                    await Task.Delay(400);
                    await view.CoreWebView2.ExecuteScriptAsync(
                        "document.querySelector('#learnerName').value='P5 Synthetic';" +
                        "document.querySelector('#addLearner').requestSubmit()");
                }
                for (int i = 0; i < 80; i++) {
                    string result = await view.CoreWebView2.ExecuteScriptAsync(
                        "Array.from(document.querySelectorAll('#learner option')).some(o=>o.textContent==='P5 Synthetic')");
                    if (result == "true") {
                        if (seed) File.WriteAllText(Path.Combine(state, "acceptance.seeded"), "1");
                        Environment.ExitCode = 0;
                        break;
                    }
                    await Task.Delay(150);
                }
            } catch (Exception) { Environment.ExitCode = 1; }
            Close();
        } else if (!File.Exists(Path.Combine(state, "intro.seen"))) {
            MessageBox.Show("① 新增並選取家人與科目。\n② 點上方「載入範例教材」，再按「儲存教材」。\n③ 建立題目並記錄作答。\n\n範例教材：水在一大氣壓下約 100°C 沸騰。\n試問：高山上水的沸點會怎樣改變？\n\n請定期匯出加密備份。上方選單可開啟圖文教學。", "歡迎使用 LearnForge");
            try { File.WriteAllText(Path.Combine(state, "intro.seen"), "1"); }
            catch (IOException) { MessageBox.Show("無法保存導覽狀態。"); }
        }
    }

    void Fail() {
        discard = true;
        Environment.ExitCode = 1;
        if (!test) MessageBox.Show("啟動失敗。請確認 WebView2 已安裝、4173 埠未被使用，且模型檔案完整。");
        Close();
    }

    void StopServer() {
        if (server == null) return;
        server.EnableRaisingEvents = false;
        server.StandardInput.Close();
        if (!server.WaitForExit(25000)) Environment.ExitCode = 1;
        server.Dispose();
        server = null;
    }

    async void ConfirmClose() {
        asking = true;
        bool unsaved = false;
        try {
            var check = view.CoreWebView2.ExecuteScriptAsync("!window.dispatchEvent(new Event('beforeunload', {cancelable: true}))");
            unsaved = await Task.WhenAny(check, Task.Delay(2000)) == check && await check == "true";
        } catch (Exception) { }
        asking = false;
        if (unsaved && MessageBox.Show(this, "教材有尚未儲存的內容，關閉後會遺失。仍要關閉嗎？", "LearnForge",
            MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        discard = true;
        Close();
    }

    protected override void OnFormClosing(FormClosingEventArgs e) {
        if (busy || (asking && !discard)) { e.Cancel = true; return; }
        // Only the user's own close can wait for an answer; Windows shutdown cannot.
        if (!test && !discard && e.CloseReason == CloseReason.UserClosing && server != null && !server.HasExited
            && !view.IsDisposed && view.CoreWebView2 != null) {
            e.Cancel = true;
            ConfirmClose();
            return;
        }
        closing = true;
        view.Dispose();
        StopServer();
        base.OnFormClosing(e);
    }
}
