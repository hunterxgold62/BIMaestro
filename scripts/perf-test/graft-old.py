# Greffe le banc d'essai sur une ancienne version (copie de travail git détachée), sans toucher au code des fonctions.
#   python scripts/perf-test/graft-old.py <dossier worktree>
# - Copie PerfJournal.cs / PerfTestRunner.cs, définit BIMAESTRO_PERFTEST.
# - Redirige Mes Documents (et le dossier temporaire du suivi du temps) vers le bac à sable du test.
# - Licence refusée ignorée, télémétrie et fenêtres d'accueil coupées pendant le test.
import pathlib, re, sys

repo = pathlib.Path(__file__).resolve().parents[2]
wt = pathlib.Path(sys.argv[1]) / "BIMaestro"

def rw(path, fn):
    raw = path.read_bytes()
    bom = raw.startswith(b"\xef\xbb\xbf")
    crlf = b"\r\n" in raw
    text = raw.decode("utf-8-sig").replace("\r\n", "\n")
    new = fn(text)
    if new == text:
        return False
    if crlf:
        new = new.replace("\n", "\r\n")
    path.write_bytes(("﻿" if bom else "").encode() + new.encode("utf-8"))
    return True

perf = wt / "app et excel" / "Perf"
perf.mkdir(parents=True, exist_ok=True)
journal = (repo / "BIMaestro/app et excel/Perf/PerfJournal.cs").read_text(encoding="utf-8")
journal = journal.replace('Path.Combine(Storage.UserDataStorage.Root, "journal_lenteurs.txt")',
                          'Path.Combine(PerfPaths.Documents, "journal_lenteurs.txt")')
journal += '''
namespace BIMaestro.Diagnostics
{
    internal static class PerfPaths
    {
        private static string Override => System.Environment.GetEnvironmentVariable("BIMAESTRO_PERFTEST_DOCUMENTS");
        internal static string Documents => string.IsNullOrEmpty(Override)
            ? System.Environment.GetFolderPath(System.Environment.SpecialFolder.MyDocuments) : Override;
        internal static string LocalAppData => string.IsNullOrEmpty(Override)
            ? System.Environment.GetFolderPath(System.Environment.SpecialFolder.LocalApplicationData)
            : System.IO.Path.Combine(Override, "LocalAppData");
    }
}
'''
(perf / "PerfJournal.cs").write_text(journal, encoding="utf-8")
(perf / "PerfTestRunner.cs").write_text((repo / "BIMaestro/app et excel/Perf/PerfTestRunner.cs").read_text(encoding="utf-8"), encoding="utf-8")

def csproj(t):
    if "app et excel\\Perf" in t:
        return t
    t = t.replace("</PropertyGroup>", "  <DefineConstants>$(DefineConstants);BIMAESTRO_PERFTEST</DefineConstants>\n  </PropertyGroup>", 1)
    return t.replace("</Project>", '  <ItemGroup><Compile Include="app et excel\\Perf\\*.cs" /></ItemGroup>\n</Project>')
rw(wt / "BIMaestro.Revit2025.csproj", csproj)

docs = "Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)"
count = 0
for cs in wt.rglob("*.cs"):
    if "\\Perf\\" in str(cs) or "/Perf/" in str(cs) or "\\obj\\" in str(cs) or "\\bin\\" in str(cs):
        continue
    def sub(t):
        t2 = t.replace(docs, "global::BIMaestro.Diagnostics.PerfPaths.Documents")
        if cs.name == "ExcelLogger.cs":
            t2 = t2.replace("Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)",
                            "global::BIMaestro.Diagnostics.PerfPaths.LocalAppData")
        return t2
    if rw(cs, sub):
        count += 1
print("fichiers redirigés :", count)

def app(t):
    if "PerfTestRunner.Initialize" in t:
        return t
    t = t.replace("            UIControlledApp = application;\n",
                  "            UIControlledApp = application;\n            global::BIMaestro.Diagnostics.PerfTestRunner.Initialize(application);\n", 1)
    t, n = re.subn(r"( *)LicenseJwt = LicenseManager\.ValidateOrUseCache\(licenseKey, MachineId, out fromCache, userAgent\);",
                   r"\1try { LicenseJwt = LicenseManager.ValidateOrUseCache(licenseKey, MachineId, out fromCache, userAgent); }\n"
                   r"\1catch (InvalidOperationException ex) when (global::BIMaestro.Diagnostics.PerfTestRunner.IsActive)\n"
                   r'\1{ global::BIMaestro.Diagnostics.PerfJournal.Record("I", global::BIMaestro.Diagnostics.PerfJournal.NowMs, 0, "Licence ignorée : " + ex.Message); fromCache = false; }', t, count=1)
    assert n == 1, "licence"
    t, n = re.subn(r"( *)Telemetry\.Init\(", r'\1if (global::BIMaestro.Diagnostics.PerfTestRunner.IsActive) throw new OperationCanceledException("Télémétrie coupée (banc).");\n\1Telemetry.Init(', t, count=1)
    assert n == 1, "telemetrie"
    t, n = re.subn(r"( *)BIMaestro\.Welcome\.WelcomeManager\.Initialize\(application\);",
                   r'\1if (global::BIMaestro.Diagnostics.PerfTestRunner.IsActive) { global::BIMaestro.Diagnostics.PerfJournal.Record("I", global::BIMaestro.Diagnostics.PerfJournal.NowMs, 0, "BIMaestro démarré"); return Result.Succeeded; }\n\1BIMaestro.Welcome.WelcomeManager.Initialize(application);', t, count=1)
    assert n == 1, "accueil"
    t = t.replace("        catch (InvalidOperationException ex)\n        {\n",
                  '        catch (InvalidOperationException ex)\n        {\n            global::BIMaestro.Diagnostics.PerfJournal.Record("E", global::BIMaestro.Diagnostics.PerfJournal.NowMs, 0, "OnStartup : " + ex.Message);\n', 1)
    return t
rw(wt / "app et excel" / "BIMaestroApp.cs", app)
print("greffe OK :", wt)
