# P4 過期 epoch 清理與告警

## 安裝

在已備份的目標部署確認 PostgreSQL 用戶端、bash、專用系統帳號與群組 learnforge-maintenance 及最低權限的資料庫維護登入已就緒。以管理員從 repo 根目錄執行，首次安裝才複製範本。

~~~sh
install -d -m 0755 /opt/learnforge/server /etc/learnforge
install -m 0755 server/purge-expired-epochs.sh server/maintenance-connection.sh server/notify-epoch-maintenance.sh /opt/learnforge/server/
install -m 0644 deploy/systemd/learnforge-epoch-cleanup* /etc/systemd/system/
if [ ! -e /etc/learnforge/epoch-maintenance.env ]; then
    install -m 0600 deploy/systemd/epoch-maintenance.env.example /etc/learnforge/epoch-maintenance.env
fi
if [ ! -e /etc/learnforge/epoch-alert.env ]; then
    install -m 0600 deploy/systemd/epoch-alert.env.example /etc/learnforge/epoch-alert.env
fi
~~~

填入實際 PGHOST、PGDATABASE、PGUSER，維持 PGSSLMODE=verify-full。將可信 CA 放在 /etc/learnforge/maintenance-ca.pem，允許維護帳號讀取。由秘密管理服務建立 /etc/learnforge/maintenance.pgpass，擁有者為 learnforge-maintenance，權限 0600。先核對目標及保留政策，手動啟動即會刪除過期資料。

~~~sh
systemd-analyze verify /etc/systemd/system/learnforge-epoch-cleanup*.service /etc/systemd/system/learnforge-epoch-cleanup.timer
systemctl daemon-reload
systemctl start learnforge-epoch-cleanup.service
journalctl -u learnforge-epoch-cleanup.service -n 20 --no-pager
systemctl enable --now learnforge-epoch-cleanup.timer
systemctl list-timers learnforge-epoch-cleanup.timer
~~~

安裝新版腳本前須先套用 `server/031-reinvite-and-session-cleanup.sql`，否則清理會失敗並告警。同一排程也會刪除過期滿七天的登入紀錄。

首次執行成功再啟用計時器。每小時觸發，隨機延遲最多五分鐘，停機錯過的排程會補跑。預設每批 100 筆、最多 10 批。出現 batch limit reached 即使退出碼為零也要追蹤積壓，依資料庫負載調整批次並維持在八分鐘逾時內。

## 告警與復原

1. 在 `/etc/learnforge/epoch-alert.env` 填入值班通道。`LEARNFORGE_ALERT_URL` 在清理失敗時收到 HTTPS POST，`LEARNFORGE_HEARTBEAT_URL` 在每次成功後收到。值班端須設定「超過兩小時沒收到成功訊號就告警」，計時器停止或主機失聯時才查得到。訊息只有固定文字，不含家庭資料。網址可能帶有憑證，檔案權限維持 0600。批次警告仍只寫入 journal，須另行監控。
2. 僅在隔離測試機依 server/test-epoch-systemd.sh 演練。暫停計時器，備份環境檔，將 LEARNFORGE_CLEANUP_MAX_BATCHES 暫設為 0，手動啟動服務應失敗。用下列指令比對事件時間與值班端收件紀錄。清理失敗的紀錄一定會寫入 journal。外部送達失敗時，failure 服務會顯示失敗。

~~~sh
journalctl -u learnforge-epoch-cleanup.service -u learnforge-epoch-cleanup-failure.service --since '10 minutes ago' --no-pager
~~~

3. 還原環境檔。實際事故先查連線、CA、登入權限與逾時，再執行 `systemctl reset-failed learnforge-epoch-cleanup.service`，手動重跑成功後啟動計時器。記錄結果與下次觸發時間。
4. 需要撤回時執行 `systemctl disable --now learnforge-epoch-cleanup.timer`，另確認執行中的服務已結束，還原上一版單元及設定後執行 `systemctl daemon-reload`。停用排程無法復原已刪資料，誤刪須先隔離並依備份程序復原。

## CI 復原演練

僅在一次性 Linux runner 執行 `bash server/test-epoch-systemd.sh`。須先建立 learnforge_ci 測試資料庫及維護角色。腳本用空資料庫名稱觸發告警，再以臨時資料庫、Unix socket 與專用維護登入復原。只縮短測試計時器的排程，讓 systemd 自行啟動原服務。驗收要求過期紀錄刪除、有效紀錄保留且服務成功。另以本機 HTTPS 接收端核對失敗告警與成功訊號均送達，憑證不受信任時拒絕送出且服務顯示失敗。此測試不涵蓋正式排程時間或實際值班服務。
