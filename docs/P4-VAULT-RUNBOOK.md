# P4 Vault Transit 部署與復原操作手冊

本手冊適用隔離驗收環境及經核准的正式部署。現行隔離 CI 證據見 [P4 安全設計](P4-SECURITY-DESIGN.md)；正式環境須另行記錄驗收結果。禁止使用實際家庭資料做演練。

## 1. 信任與角色配置

- Vault 使用受信任 HTTPS origin、獨立儲存及管理權限。先完成 TLS 主機名稱與 CA 驗證；私有 CA 可於 Node 啟動前設定 `NODE_EXTRA_CA_CERTS`，不可關閉憑證驗證。
- 金鑰管理者負責建立、輪替與復原。應用服務只取得指定家庭金鑰的 encrypt/decrypt 權限。備份管理者可操作經授權的備份，但不取得應用憑證或 Vault 管理權限。
- Vault 的管理、服務及備份角色各自管理。限制服務憑證有效期限與使用範圍，記錄核發、更新及撤銷的非秘密識別資訊；禁止記錄 token、DEK、明文內容或復原金鑰。Vault 稽核應啟用並限制存取，敏感欄位不可設定為明文稽核。

## 2. 家庭金鑰配置

由管理者從可信帳號資料取得家庭 UUID。每個家庭配置獨立 Transit 金鑰。以下命令以 Bash 執行，先由管理者確認連線為指定的隔離或核准環境，並使用受控登入取得 Vault CLI 身分。

```bash
# household_id 為已確認的家庭 UUID，且須為小寫標準格式。
[[ "$household_id" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || exit 1
key="learnforge-$household_id"
vault write "transit/keys/$key" type=aes256-gcm96 derived=true exportable=false allow_plaintext_backup=false
vault read "transit/keys/$key"
```

確認金鑰類型、derived、exportable、allow_plaintext_backup 及版本；保持 deletion_allowed=false。應用政策由管理者依已授權家庭產生，每把金鑰僅包含下列精確路徑（以真實家庭 UUID 替換範例）。禁止使用 wildcard 或授予管理端點。

```hcl
path "transit/encrypt/learnforge-00000000-0000-0000-0000-000000000001" {
  capabilities = ["update"]
}
path "transit/decrypt/learnforge-00000000-0000-0000-0000-000000000001" {
  capabilities = ["update"]
}
```

從可信憑證管理機制將 `LEARNFORGE_VAULT_URL` 與 `LEARNFORGE_VAULT_TOKEN` 注入應用程序。服務以啟動時讀入的 token 建立 KMS adapter，核發新 token 後須更新注入來源並重啟服務，使新程序採用新值。不要將 token 寫入 repo、shell history 或命令列參數。

## 3. 憑證與金鑰輪替

1. 設定憑證到期告警，提前續期（如憑證可續期且另有管理流程）或核發同等最小權限的替代 token。確認新 token 能完成合成資料 encrypt/decrypt，重新啟動應用並確認服務，再撤銷舊 token；以隔離驗收證明舊 token 已被拒絕。失敗時停止加密寫入並恢復有效憑證，不得回退為明文。
2. 由管理者執行 `vault write -f "transit/keys/$key/rotate"`，確認最新版本增加；使用應用加密合成資料，確認新的包裝金鑰使用新版本，既有密文仍能解密。
3. 輪替不等同資料重新加密。保留所有現存資料及核准保留期內備份所需金鑰版本，不提高 min_decryption_version 或銷毀金鑰，直到獨立盤點證明不再需要且取得核准。

## 4. 還原與驗收證據

使用專用隔離 Vault、PostgreSQL 及合成家庭。現有 CI 入口 `server/test-vault-lifecycle.sh` 與 `server/vault-lifecycle-check.mjs` 會建立臨時金鑰、政策、憑證，並透過 `server/vault-restore-check.mjs` 驗證隔離 PostgreSQL 備份。該腳本包含刪除測試金鑰與資料庫的清理，僅可在指定的 disposable CI 環境執行。

正式部署驗收應使用相同的行為判準，在隔離的部署等效環境執行：

- 有效服務 token 能使用自己的家庭金鑰；跨家庭、建立、輪替、匯出、備份、刪除金鑰與管理端點均拒絕。錯誤 CA 或主機名稱連線拒絕。
- 建立含唯一合成標記的加密科目，備份後輪替 Transit 金鑰。從備份還原至隔離資料庫，確認標記未出現在資料備份明文中；以舊金鑰版本解密得到原內容。不同家庭、科目或 revision 解密失敗。
- Vault 憑證失效、缺金鑰或 TLS 失敗時，服務拒絕相關加密操作且資料庫無部分提交。憑證替換後恢復，撤銷舊憑證後確認拒絕。
- 服務資料庫還原前依 P4 安全設計驗證目前撤權／刪除資訊、權威世代及隔離條件；不得直接把舊資料庫接回服務。Vault 儲存復原另依所選 Vault 部署方式，由獨立管理者驗證能取得仍需使用的 Transit 金鑰版本。
- 盤點歷史明文備份、WAL、複本及外部儲存，依核准保留期與法規義務處理，留下銷毀或到期證據。學習者與科目名稱仍屬明文中繼資料，須納入隱私審查。

每次驗收記錄日期、部署版本、隔離環境識別、非秘密金鑰版本、政策審查、各項成功／失敗及清理結果。若部署方式、正式環境或獨立審查尚未確定，該部分維持待驗收。

## Vault Raft 隔離復原演練

在安裝 Docker、jq、OpenSSL 的 Linux 測試機，從 repo 根目錄執行 `timeout 300 bash server/test-vault-storage-restore.sh`。腳本使用 Docker 內部網路，沒有發布連接埠，只使用合成資料。

1. 來源與還原目標各產生三份解封金鑰。只提交第一份時，要求退出碼 2、仍封存且進度為 1/2，再提交第二份。於來源節點建立 Transit 金鑰，以 v1、v2 各加密一筆隨機值。保存 Raft 快照並移除來源節點。
2. 確認新節點尚無 Transit，再強制匯入快照。等待封存後用來源第一份與第三份解封，再次檢查單份無法解封。
3. 核對兩筆解密結果與原值一致。逐一加入兩個空白節點，以來源第一、第三份解封，每次等待 Autopilot 升為投票節點。確認三個投票節點及目前主節點。
4. 強制終止主節點，等待剩餘兩台選出新主節點。確認新主節點解密 v1、v2，輪替至 v3，再加密、解密並核對原值。
5. 記錄 v3 輪替後的 Raft 提交索引。用原容器與原磁碟重新啟動第一台主節點，以來源兩份分片解封。等待該節點成為待命節點，且本機套用索引達到上述提交索引。僅靠轉送給主節點的讀取無法證明同步完成。
6. 追上後才終止第二台主節點。剩餘兩台必須重新選主，解密並核對 v1、v2、v3，再確認可輪替至 v4。退出碼須為 0。失敗時檢查容器是否已清除，勿上傳含解封資料的暫存目錄。

演練在同一暫存目錄保存所有合成分片，模擬一份不可用。強制匯入僅供隔離測試。測試從單節點快照重建三節點，依序模擬兩次主節點故障，未模擬同時失去多數節點。跨主機復原見下節。服務重新接流量前依[部署授權手冊](P4-DEPLOYMENT-RUNBOOK.md)核對世代。

## 跨主機復原演練

GitHub Actions 的 `Vault cross-host recovery` 使用兩台獨立的一次性 Linux 主機，只含合成資料。修改腳本時自動執行，也可手動啟動。

1. A 主機建立 Transit 金鑰，以 v1、v2 各加密一筆隨機值，輸出快照與三份解封金鑰。第二份不離開 A 主機。不輸出 root token，也不輸出明文，只附明文的 SHA-256。
2. B 主機確認開機識別碼與 A 不同，在全新 Vault 匯入快照。單獨第一份無法解封，加上第三份後解封。B 主機原有的 token 必須失效。
3. 由第一、第三份共同產生新的 root token，解密 v1、v2 並核對雜湊，再輪替至 v3，最後撤銷該 token。

正式復原採用相同步驟。演練未涵蓋真人分開保管金鑰、自有主機、正式網路或 TLS 設定。
