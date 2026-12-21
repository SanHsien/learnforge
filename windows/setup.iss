[Setup]
AppId=LearnForge.Desktop
AppName=LearnForge
AppVersion={#Version}
DefaultDirName={localappdata}\Programs\LearnForge
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\dist\release
OutputBaseFilename=LearnForge-Setup
Compression=lzma2/fast
SolidCompression=yes
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\LearnForge.exe
AppMutex=Local\LearnForge.Desktop
UsePreviousAppDir=yes
DisableDirPage=no
CreateUninstallRegKey=not IsTest
[Files]
Source: "..\dist\app\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
[Icons]
Name: "{autoprograms}\LearnForge"; Filename: "{app}\LearnForge.exe"; Check: not IsTest
Name: "{autodesktop}\LearnForge"; Filename: "{app}\LearnForge.exe"; Check: not IsTest
[Code]
function IsTest(): Boolean;
begin
  Result := ExpandConstant('{param:LearnForgeTest|0}') = '1';
end;
[Messages]
SetupAppTitle=安裝程式
SetupWindowTitle=%1 安裝程式
NameAndVersion=%1 版本 %2
ButtonNext=下一步(&N) >
ButtonBack=< 上一步(&B)
ButtonInstall=安裝(&I)
ButtonFinish=完成(&F)
ButtonCancel=取消
ButtonYes=是(&Y)
ButtonNo=否(&N)
ButtonOK=確定
ButtonWizardBrowse=瀏覽(&R)...
ButtonBrowse=瀏覽(&B)...
ButtonNewFolder=建立資料夾(&M)
WizardSelectDir=選擇安裝位置
SelectDirDesc=要將 [name] 安裝在哪裡？
SelectDirLabel3=將在以下資料夾安裝 [name]。
SelectDirBrowseLabel=按「下一步」繼續，或按「瀏覽」選擇其他位置。升級前請先匯出加密備份，關閉程式並保留原安裝位置。
DiskSpaceGBLabel=至少需要 [gb] GB 可用空間。
DiskSpaceMBLabel=至少需要 [mb] MB 可用空間。
DirExistsTitle=資料夾已存在
DirExists=資料夾 %1 已存在。確定要安裝到這個位置嗎？
WizardReady=準備安裝
ReadyLabel1=準備在這台電腦安裝 [name]。
ReadyLabel2a=按「安裝」繼續，或按「上一步」檢查設定。
ReadyLabel2b=按「安裝」繼續。
ReadyMemoDir=安裝位置：
WizardInstalling=正在安裝
InstallingLabel=正在安裝 [name]，請稍候。
StatusCreateDirs=建立資料夾…
StatusExtractFiles=解壓縮程式檔案…
StatusCreateIcons=建立捷徑…
StatusSavingUninstall=儲存解除安裝資訊…
StatusCreateRegistryEntries=建立登錄項目…
StatusRunProgram=完成安裝…
FinishedHeadingLabel=[name] 已安裝完成
FinishedLabel=請從桌面啟動 [name]。首次開啟需要 Microsoft Edge WebView2 Runtime。舊瀏覽器資料請用加密備份還原。
FinishedLabelNoIcons=[name] 已安裝完成。
SetupAppRunningError=請先儲存工作並關閉 %1，再按「確定」繼續安裝。
UninstallAppRunningError=請先儲存工作並關閉 %1，再按「確定」繼續解除安裝。
UninstallAppTitle=解除安裝
UninstallAppFullTitle=解除安裝 %1
UninstallStatusLabel=正在移除 %1，請稍候。
ConfirmUninstall=確定要移除 %1 嗎？學習紀錄及下載的模型會保留在使用者資料夾。
UninstalledAll=%1 已移除。學習紀錄與模型已保留。
