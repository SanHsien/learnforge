using System;
using System.Diagnostics;
using System.Drawing;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed class TutorSettings : Form {
    readonly string[] ids = { "openai", "anthropic", "google" };
    readonly ComboBox platform = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList };
    readonly ComboBox model = new ComboBox { DropDownStyle = ComboBoxStyle.DropDown, MaxDropDownItems = 9 };
    readonly Button refresh = new Button();
    int generation;
    readonly TextBox secret = new TextBox { UseSystemPasswordChar = true };
    readonly Label hint = new Label(), status = new Label(), active = new Label();
    readonly Button probe = new Button(), save = new Button(), disable = new Button();
    readonly Func<string, Process> start;
    int stored = -1;
    string savedModel = "";
    bool working;

    public TutorSettings(Func<string, Process> launch) {
        start = launch;
        Text = "AI 家教設定";
        Font = new Font("Microsoft JhengHei UI", 10);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(540, 430);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterParent;
        MaximizeBox = MinimizeBox = false;
        Add(active, "讀取中…", 20, 18, 500, 30);
        platform.Items.AddRange(new string[] { "ChatGPT (OpenAI)", "Claude (Anthropic)", "Gemini (Google)" });
        Row("平台", platform, 58);
        Row("API Key", secret, 102);
        Add(hint, "", 126, 135, 395, 28);
        Row("模型", model, 166);
        model.Width = 278;
        Add(refresh, "重新取得", 412, 163, 108, 34);
        Add(new Label(), "輸入金鑰後會自動向所選平台查詢模型，不傳教材。請下拉選擇或手動輸入。儲存後由同一 Windows 帳戶共用。", 20, 213, 500, 48);
        Add(probe, "測試連線", 20, 270, 132, 38);
        Add(save, "儲存並啟用", 162, 270, 156, 38);
        Add(disable, "停用並刪除金鑰", 328, 270, 192, 38);
        Add(status, "", 20, 323, 500, 55);
        var close = new Button { DialogResult = DialogResult.Cancel };
        Add(close, "關閉", 408, 378, 112, 36);
        CancelButton = close;
        platform.SelectedIndexChanged += delegate {
            generation++;
            model.Items.Clear();
            secret.Clear();
            bool reuse = stored == platform.SelectedIndex;
            model.Text = reuse ? savedModel : "";
            hint.Text = reuse ? "金鑰已保存。按「重新取得」可沿用並查詢。" : "請輸入此平台的 API Key。";
            status.Text = "";
        };
        model.TextChanged += delegate { status.Text = ""; };
        secret.TextChanged += async delegate {
            int version = ++generation;
            model.Items.Clear();
            model.Text = secret.Text.Length == 0 && platform.SelectedIndex == stored ? savedModel : "";
            status.Text = "";
            if (secret.Text.Trim().Length < 8) return;
            await Task.Delay(1000);
            if (!IsDisposed && version == generation && !working) await LoadModels();
        };
        refresh.Click += async delegate { await LoadModels(); };
        probe.Click += async delegate { await Run("test"); };
        save.Click += async delegate { await Run("save"); };
        disable.Click += async delegate { await Run("disable"); };
        Shown += async delegate { await Run("status"); };
        FormClosing += delegate(object sender, FormClosingEventArgs e) { if (working) e.Cancel = true; };
    }

    void Add(Control item, string label, int x, int y, int w, int h) {
        if (label != "") item.Text = label;
        item.SetBounds(x, y, w, h);
        Controls.Add(item);
    }

    void Row(string title, Control input, int y) {
        Add(new Label(), title, 20, y+3, 103, 30);
        input.AccessibleName = title;
        Add(input, "", 126, y, 394, 30);
    }

    void ShowState(int index, string name) {
        stored = index;
        savedModel = name;
        active.Text = index < 0 ? "目前已停用" : "已啟用　" + platform.Items[index] + "  /  " + name;
        platform.SelectedIndex = -1;
        platform.SelectedIndex = Math.Max(0, index);
        disable.Enabled = index >= 0;
    }

    async Task LoadModels() {
        int index = platform.SelectedIndex;
        if (working || index < 0) return;
        string key = secret.Text.Trim();
        if (!(key == "" && index == stored) && !Regex.IsMatch(key, @"\A[!-~]{1,4096}\z")) {
            status.Text = "請先輸入此平台的 API Key。"; return;
        }
        int version = ++generation;
        string selected = model.Text;
        model.Items.Clear();
        model.Text = selected;
        status.Text = "正在向 " + platform.Text + " 取得模型清單…";
        string result;
        try {
            using (var p = start("tutor_settings.py models")) {
                await p.StandardInput.WriteAsync(ids[index] + "\n\n" + key);
                p.StandardInput.Close();
                result = (await p.StandardOutput.ReadToEndAsync()).Trim();
            }
        } catch (Exception) { result = "failed"; }
        if (IsDisposed || version != generation) return;
        if (result.StartsWith("models ", StringComparison.Ordinal)) {
            string[] names = result.Substring(7).Split(' ');
            model.Items.AddRange(names);
            status.Text = "已取得 " + names.Length + " 個模型。請下拉選擇，再測試是否支援家教對話。";
        } else {
            string reason = result == "denied" ? "金鑰無效或缺少模型清單權限。" :
                result == "limited" ? "平台暫時限制查詢次數。" :
                result == "empty" ? "平台沒有列出可選模型。" : "無法取得模型，請檢查網路或稍後重試。";
            status.Text = reason + "也可手動輸入模型 ID。";
        }
    }

    async Task Run(string action) {
        if (working) return;
        string input = "";
        if (action == "test" || action == "save") {
            string name = model.Text.Trim(), key = secret.Text.Trim();
            if (!Regex.IsMatch(name, @"\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\z")) {
                status.Text = "請先下拉選擇模型，或輸入有效的模型 ID。"; return;
            }
            if (!(key == "" && stored == platform.SelectedIndex) && !Regex.IsMatch(key, @"\A[!-~]{1,4096}\z")) {
                status.Text = "請填入有效的 API Key，勿含空白。"; return;
            }
            input = ids[platform.SelectedIndex] + "\n" + name + "\n" + key;
            if (action == "test" && !Confirm("將向 " + platform.Text + " 的 " + name +
                " 送出「Reply only with OK.」，不含教材，可能產生費用。繼續嗎？")) return;
            if (action == "save" && stored >= 0 && (key.Length > 0 || stored != platform.SelectedIndex)
                && !Confirm("要以新設定取代原平台和金鑰嗎？")) return;
        }
        if (action == "disable" && !Confirm("刪除本機保存的設定與金鑰？已送出的請求無法撤回。")) return;
        generation++;
        working = true;
        Enabled = false;
        status.Text = action == "test" ? "正在測試連線…" : "處理中…";
        try {
            string result;
            using (var p = start("tutor_settings.py " + action)) {
                await p.StandardInput.WriteAsync(input);
                p.StandardInput.Close();
                result = (await p.StandardOutput.ReadToEndAsync()).Trim();
            }
            if (result == "saved") {
                ShowState(platform.SelectedIndex, model.Text.Trim());
                status.Text = "設定已生效。請在家教區選擇相同平台，重新產生預覽。";
            } else if (result == "disabled") {
                ShowState(-1, "");
                status.Text = "可繼續使用手動複製功能。";
            } else if (result == "connected") status.Text = "模型已回應。測試不會儲存變更。";
            else if (result == "failed") status.Text = "未取得模型回應。請檢查網路、API Key、模型權限及額度。";
            else {
                string[] parts = result.Split(' ');
                int idx = Array.IndexOf(ids, parts[0]);
                if (action != "status" || parts.Length != 2 || idx < 0) throw new InvalidOperationException();
                ShowState(idx, parts[1]);
            }
        } catch (Exception) {
            if (action == "status") { ShowState(-1, ""); disable.Enabled = true; active.Text = "無法讀取設定"; }
            status.Text = "操作未完成。請檢查帳戶與資料夾權限，或重新輸入金鑰。";
        } finally { Enabled = true; working = false; }
    }

    bool Confirm(string text) {
        return MessageBox.Show(this, text, Text, MessageBoxButtons.YesNo,
            MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
    }
}
