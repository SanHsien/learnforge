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
UsePreviousAppDir=no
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
