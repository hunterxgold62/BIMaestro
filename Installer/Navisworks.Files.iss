; Shared by the selective installer and standalone packages.
#ifdef SelectNavisworks
#define NavCheck(str Y) "; Check: WantsNavisworks(" + Y + ")"
#else
#define NavCheck(str Y) ""
#endif
Source: "..\Installer\Navisworks.PackageContents.xml"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle"; DestName: "PackageContents.xml"; Flags: ignoreversion{#NavCheck("0")}
Source: "..\BIMaestro.Navisworks\bin\Release\2025\BIMaestro.Navisworks.dll"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2025"; Flags: ignoreversion{#NavCheck("2025")}
Source: "..\BIMaestro.Navisworks\bin\Release\2025\*.png"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2025"; Flags: ignoreversion{#NavCheck("2025")}
Source: "..\BIMaestro.Navisworks\bin\Release\2025\Newtonsoft.Json.dll"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2025"; Flags: ignoreversion{#NavCheck("2025")}
Source: "..\BIMaestro.Navisworks\bin\Release\2025\SharpDX*.dll"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2025"; Flags: ignoreversion{#NavCheck("2025")}
Source: "..\BIMaestro.Navisworks\bin\Release\2025\fr-FR\BIMaestroRibbon.xaml"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2025\fr-FR"; Flags: ignoreversion{#NavCheck("2025")}
Source: "..\BIMaestro.Navisworks\bin\Release\2025\fr-FR\*.png"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2025\fr-FR"; Flags: ignoreversion{#NavCheck("2025")}
Source: "..\BIMaestro.Navisworks\bin\Release\2025\en-US\BIMaestroRibbon.xaml"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2025\en-US"; Flags: ignoreversion{#NavCheck("2025")}
Source: "..\BIMaestro.Navisworks\bin\Release\2025\en-US\*.png"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2025\en-US"; Flags: ignoreversion{#NavCheck("2025")}
Source: "..\BIMaestro.Navisworks\bin\Release\2026\BIMaestro.Navisworks.dll"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2026"; Flags: ignoreversion{#NavCheck("2026")}
Source: "..\BIMaestro.Navisworks\bin\Release\2026\*.png"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2026"; Flags: ignoreversion{#NavCheck("2026")}
Source: "..\BIMaestro.Navisworks\bin\Release\2026\Newtonsoft.Json.dll"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2026"; Flags: ignoreversion{#NavCheck("2026")}
Source: "..\BIMaestro.Navisworks\bin\Release\2026\SharpDX*.dll"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2026"; Flags: ignoreversion{#NavCheck("2026")}
Source: "..\BIMaestro.Navisworks\bin\Release\2026\fr-FR\BIMaestroRibbon.xaml"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2026\fr-FR"; Flags: ignoreversion{#NavCheck("2026")}
Source: "..\BIMaestro.Navisworks\bin\Release\2026\fr-FR\*.png"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2026\fr-FR"; Flags: ignoreversion{#NavCheck("2026")}
Source: "..\BIMaestro.Navisworks\bin\Release\2026\en-US\BIMaestroRibbon.xaml"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2026\en-US"; Flags: ignoreversion{#NavCheck("2026")}
Source: "..\BIMaestro.Navisworks\bin\Release\2026\en-US\*.png"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2026\en-US"; Flags: ignoreversion{#NavCheck("2026")}
Source: "..\BIMaestro.Navisworks\bin\Release\2027\BIMaestro.Navisworks.dll"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2027"; Flags: ignoreversion{#NavCheck("2027")}
Source: "..\BIMaestro.Navisworks\bin\Release\2027\*.png"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2027"; Flags: ignoreversion{#NavCheck("2027")}
Source: "..\BIMaestro.Navisworks\bin\Release\2027\Newtonsoft.Json.dll"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2027"; Flags: ignoreversion{#NavCheck("2027")}
Source: "..\BIMaestro.Navisworks\bin\Release\2027\SharpDX*.dll"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2027"; Flags: ignoreversion{#NavCheck("2027")}
Source: "..\BIMaestro.Navisworks\bin\Release\2027\fr-FR\BIMaestroRibbon.xaml"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2027\fr-FR"; Flags: ignoreversion{#NavCheck("2027")}
Source: "..\BIMaestro.Navisworks\bin\Release\2027\fr-FR\*.png"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2027\fr-FR"; Flags: ignoreversion{#NavCheck("2027")}
Source: "..\BIMaestro.Navisworks\bin\Release\2027\en-US\BIMaestroRibbon.xaml"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2027\en-US"; Flags: ignoreversion{#NavCheck("2027")}
Source: "..\BIMaestro.Navisworks\bin\Release\2027\en-US\*.png"; DestDir: "{userappdata}\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\Contents\2027\en-US"; Flags: ignoreversion{#NavCheck("2027")}
