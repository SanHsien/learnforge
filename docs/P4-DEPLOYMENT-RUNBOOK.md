# P4 部署授權與防回滾

切換或還原前先停寫、排空請求，保留最近核准的世代與各叢集識別資料。以下假設已完成 [P4 安全設計](P4-SECURITY-DESIGN.md) 的身分庫、應用庫及 TLS 設定。

## 初次登記

1. 在獨立管理的授權庫依序套用 server/checkpoint-authority.sql、server/deployment-authority.sql。已有 checkpoint 的環境只套用缺少的遷移。另在獨立管理的下限庫套用 server/generation-floor.sql。下限庫不得隨業務備份一起回復。
2. 管理員透過實際 TCP 連線在目標資料庫查詢下列資訊，對照核准的部署清冊。確認服務帳號及角色，勿授予應用程式管理權限。

~~~sql
SELECT current_database(), current_user, inet_server_addr(), inet_server_port(),
       system_identifier::text FROM pg_control_system();
~~~

3. 由授權庫管理員在同一交易登記 checkpoint 與 checkpoint_authority.deployments。兩者 database_id、generation 必須相同。後者另填 instance_id、database_name、server_address、server_port、cluster_id（system_identifier）。查詢 checkpoint_authority.current_deployments，該 ID 應恰有一筆。首次由下限庫管理員為 generation_floor.floors 建立同 ID 和核准世代的紀錄。切換時不得重設既有下限。
4. 授權服務登入只繼承 learnforge_deployment_reader。下限庫用戶端只繼承 learnforge_generation_floor_client。分別以秘密管理服務注入連線參數，勿將憑證寫入日誌。

## 啟動與切換

- 兩端設定相同的 LEARNFORGE_CHECKPOINT_DATABASE_ID、LEARNFORGE_DEPLOYMENT_INSTANCE_ID 與專用 LEARNFORGE_DEPLOYMENT_AUTHORITY_TOKEN。
- 授權端設定 LEARNFORGE_DEPLOYMENT_READER_DATABASE_URL、LEARNFORGE_DEPLOYMENT_READER_DATABASE_CA_PATH、LEARNFORGE_DEPLOYMENT_READER_DATABASE_SPKI_PINS 及 LEARNFORGE_DEPLOYMENT_TLS_CERT_PATH、LEARNFORGE_DEPLOYMENT_TLS_KEY_PATH。從專案根目錄執行 `node server/start-deployment-authority.js`，預設監聽 127.0.0.1:8790。
- 認證端設定 LEARNFORGE_DEPLOYMENT_AUTHORITY_URL（使用可信 HTTPS 端點，路徑 /admission）、LEARNFORGE_CHECKPOINT_MINIMUM_GENERATION、LEARNFORGE_GENERATION_FLOOR_DATABASE_URL、LEARNFORGE_GENERATION_FLOOR_DATABASE_CA_PATH、LEARNFORGE_GENERATION_FLOOR_DATABASE_SPKI_PINS。執行 `npm run serve:auth`，確認准入成功後再開放流量。輪替 token 時先停流量，同步更新兩端並重啟，確認舊 token 失效。

## 拒絕與復原

在隔離環境依 server/test-deployment-authority.sh 驗證。過期世代、叢集錯置、授權服務或下限庫離線都應拒絕准入。若仍可寫入，立即停止切換。

拒絕時保留停寫，核對 TLS、授權檢視表、實例及獨立下限。若需回切，由管理員核准較高世代，重新登記已核實的目標並重啟驗證。不可降下限或略過檢查。記錄時間、世代與結果。提交前重驗仍可能與外部變更競爭，切換期間須維持單一寫入端。
