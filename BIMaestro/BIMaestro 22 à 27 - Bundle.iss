; ---------------------------------------------------------------------------
; BIMaestro - installateur Bundle Autodesk/Revit, par utilisateur et sans UAC
;
; Installation :
;   %AppData%\Autodesk\ApplicationPlugins\BIMaestro.bundle
;
; Structure créée :
;   BIMaestro.bundle\
;     PackageContents.xml
;     Contents\
;       Revit2023\BIMaestro.addin et BIMaestro.dll (Revit 2022 et 2023)
;       Revit2024\BIMaestro.addin et BIMaestro.dll
;       Revit2025\BIMaestro.addin et BIMaestro.dll
;       Revit2026\BIMaestro.addin et BIMaestro.dll
;       Revit2027\BIMaestro.addin et BIMaestro.dll
;       BIMaestro.png et BIMaestroHelp.html
;
; Aucun manifeste "shim" n'est installé dans Revit\Addins : Revit charge
; directement le manifeste du bundle via PackageContents.xml.
; ---------------------------------------------------------------------------

#define AppVersion "1.0.6.5"
#define Branding "..\Installer\branding"
#define AddInId "{E3B0C442-98FC-1C14-9AF7-7D7CE11B9A09}"
#define ProductCode "{61D3E380-DC30-49B3-BC8E-B7AD886F29A0}"
#define UpgradeCode "{49998F77-82A0-4D32-BF80-FFA6542040F6}"

[Setup]
AppId={{E3B0C442-98FC-1C14-9AF7-7D7CE11B9A09}
AppName=BIMaestro
AppVersion={#AppVersion}
AppPublisher=Paul Lemert
AppPublisherURL=https://www.bimaestro.fr/
AppSupportURL=https://www.bimaestro.fr/
AppUpdatesURL=https://www.bimaestro.fr/telechargement
LicenseFile=Marketplace\ConditionsUtilisation.txt
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=yes
DefaultDirName={userappdata}\Autodesk\ApplicationPlugins\BIMaestro.bundle
OutputDir=Output
OutputBaseFilename=BIMaestroInstaller-Bundle-{#AppVersion}
Compression=lzma2/ultra64
SolidCompression=yes
SetupIconFile={#Branding}\BIMaestro.ico
UninstallDisplayIcon={app}\BIMaestro.ico
UninstallDisplayName=BIMaestro
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "french"; MessagesFile: "compiler:Languages\French.isl"

[Files]
; Icône conservée sur le poste pour l’entrée Applications installées de Windows.
Source: "{#Branding}\BIMaestro.ico"; DestDir: "{app}"; Flags: ignoreversion
#if !FileExists("bin\Release\BIMaestro.dll")
  #error Compilez BIMaestro.csproj en Release avant de creer le bundle.
#endif
; La base de formation accompagne chaque DLL (elle est cherchée à côté de la DLL).
#define TrainingBin "bin\Release"
#include "..\Installer\TrainingResources.Checks.iss"
#undef TrainingBin
#define TrainingBin "bin\Release2024"
#include "..\Installer\TrainingResources.Checks.iss"
#undef TrainingBin
#define TrainingBin "bin\Revit2025\Release"
#include "..\Installer\TrainingResources.Checks.iss"
#undef TrainingBin
#define TrainingBin "bin\Revit2026\Release"
#include "..\Installer\TrainingResources.Checks.iss"
#undef TrainingBin
#define TrainingBin "bin\Revit2027\Release"
#include "..\Installer\TrainingResources.Checks.iss"
#undef TrainingBin

#include "..\Installer\Navisworks.Files.iss"
Source: "bin\Release\*.*"; DestDir: "{app}\Contents\Revit2023"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "*.pdb,BIMaestro - Copie.dll,BIMaestro.Updater.*"
#define RevitPayloadRoot "{app}\Contents"
#include "..\Installer\RevitVersioned.Files.iss"
#undef RevitPayloadRoot

; Ressources publiques du paquet Autodesk.
Source: "Resources\OLD\BIMaestro.png"; DestDir: "{app}\Contents"; \
  DestName: "BIMaestro.png"; Flags: ignoreversion
Source: "Marketplace\BIMaestroHelp.html"; DestDir: "{app}\Contents"; \
  DestName: "BIMaestroHelp.html"; Flags: ignoreversion
Source: "Marketplace\ConditionsUtilisation.txt"; DestDir: "{app}\Contents"; \
  DestName: "ConditionsUtilisation.txt"; Flags: ignoreversion
Source: "Marketplace\PolitiqueConfidentialite.html"; DestDir: "{app}\Contents"; \
  DestName: "PolitiqueConfidentialite.html"; Flags: ignoreversion
Source: "..\LICENSE.txt"; DestDir: "{app}\Contents"; \
  DestName: "LICENSE.txt"; Flags: ignoreversion

; Les options du ruban cherchent ces documents à côté de la DLL chargée.
#sub BundleLegalFiles
Source: "Marketplace\ConditionsUtilisation.txt"; DestDir: "{app}\Contents\Revit{#BundleYear}"; Flags: ignoreversion
Source: "Marketplace\PolitiqueConfidentialite.html"; DestDir: "{app}\Contents\Revit{#BundleYear}"; Flags: ignoreversion
#endsub
#define BundleYear
#for {BundleYear = 2023; BundleYear <= 2027; BundleYear++} BundleLegalFiles

[InstallDelete]
; Retirer le manifeste et la DLL de l'ancien bundle à binaire unique.
Type: files; Name: "{app}\Contents\BIMaestro.addin"
Type: files; Name: "{app}\Contents\BIMaestro.dll"
; Retirer l'ancien assistant lors d'une mise a jour manuelle du bundle.
Type: files; Name: "{app}\Contents\BIMaestro.Updater.exe"
Type: files; Name: "{app}\Contents\BIMaestro.Updater.exe.config"
Type: files; Name: "{app}\Contents\BIMaestro.Updater.pdb"

[Code]
const
  VENDOR_ID = 'BIMA';
  FULL_CLASS_NAME = 'BIMaestroApp';

function BuildBundleAddinXml(): String;
begin
  Result :=
    '<?xml version="1.0" encoding="utf-8"?>' + #13#10 +
    '<RevitAddIns>' + #13#10 +
    '  <AddIn Type="Application">' + #13#10 +
    '    <Name>BIMaestro</Name>' + #13#10 +
    '    <Assembly>.\BIMaestro.dll</Assembly>' + #13#10 +
    '    <AddInId>{#AddInId}</AddInId>' + #13#10 +
    '    <FullClassName>' + FULL_CLASS_NAME + '</FullClassName>' + #13#10 +
    '    <VendorId>' + VENDOR_ID + '</VendorId>' + #13#10 +
    '    <VendorDescription>BIMaestro - Paul Lemert</VendorDescription>' + #13#10 +
    '  </AddIn>' + #13#10 +
    '</RevitAddIns>';
end;

function BuildRevitComponentXml(const MinYear, MaxYear, BuildYear: String): String;
begin
  Result :=
    '  <Components>' + #13#10 +
    '    <RuntimeRequirements OS="Win64" Platform="Revit" SeriesMin="R' +
      MinYear + '" SeriesMax="R' + MaxYear + '" />' + #13#10 +
    '    <ComponentEntry AppName="BIMaestro"' + #13#10 +
    '      Version="{#AppVersion}"' + #13#10 +
    '      ModuleName="./Contents/Revit' + BuildYear + '/BIMaestro.addin"' + #13#10 +
    '      AppDescription="Suite d''outils BIMaestro pour Revit" />' + #13#10 +
    '  </Components>' + #13#10;
end;

function BuildPackageContentsXml(): String;
begin
  Result :=
    '<?xml version="1.0" encoding="utf-8"?>' + #13#10 +
    '<ApplicationPackage SchemaVersion="1.0" AutodeskProduct="Revit" ProductType="Application"' + #13#10 +
    '  Name="BIMaestro"' + #13#10 +
    '  AppVersion="{#AppVersion}"' + #13#10 +
    '  FriendlyVersion="{#AppVersion}"' + #13#10 +
    '  Description="Suite gratuite d''outils métier pour Autodesk Revit"' + #13#10 +
    '  Author="Paul Lemert"' + #13#10 +
    '  ProductCode="{#ProductCode}"' + #13#10 +
    '  UpgradeCode="{#UpgradeCode}"' + #13#10 +
    '  Icon="./Contents/BIMaestro.png"' + #13#10 +
    '  HelpFile="./Contents/BIMaestroHelp.html"' + #13#10 +
    '  OnlineDocumentation="https://www.bimaestro.fr/"' + #13#10 +
    '  SupportedLocales="Fra"' + #13#10 +
    '  AppNameSpace="com.bimaestro.revit">' + #13#10 +
    '  <CompanyDetails Name="Paul Lemert"' + #13#10 +
    '    Url="https://www.bimaestro.fr/"' + #13#10 +
    '    Email="bimaestro.plugin@gmail.com"' + #13#10 +
    '    Phone="" />' + #13#10 +
    BuildRevitComponentXml('2022', '2023', '2023') +
    BuildRevitComponentXml('2024', '2024', '2024') +
    BuildRevitComponentXml('2025', '2025', '2025') +
    BuildRevitComponentXml('2026', '2026', '2026') +
    BuildRevitComponentXml('2027', '2027', '2027') +
    '</ApplicationPackage>';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Year: Integer;
  BuildPath, AddinPath, PackagePath: String;
begin
  if CurStep <> ssPostInstall then
    exit;

  for Year := 2023 to 2027 do
  begin
    BuildPath := ExpandConstant('{app}\Contents\Revit') + IntToStr(Year);
    if not FileExists(BuildPath + '\BIMaestro.dll') then
      RaiseException('BIMaestro.dll est introuvable dans ' + BuildPath + '.');

    AddinPath := BuildPath + '\BIMaestro.addin';
    if not SaveStringToFile(AddinPath, Utf8Encode(BuildBundleAddinXml()), False) then
      RaiseException('Impossible de créer ' + AddinPath + '.');
  end;

  // Publier le catalogue après la création de tous les manifestes.
  PackagePath := ExpandConstant('{app}\PackageContents.xml');
  if not SaveStringToFile(PackagePath, Utf8Encode(BuildPackageContentsXml()), False) then
    RaiseException('Impossible de créer PackageContents.xml.');
end;

[UninstallDelete]
; L'intégralité du bundle est supprimée. Aucun fichier n'est créé ailleurs.
Type: filesandordirs; Name: "{app}"
