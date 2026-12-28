using System;
using System.Collections.Generic;
using Autodesk.Revit.UI;
using Autodesk.Revit.DB;
using Famille;
using Licensing;

class Checks : BaseTrackedCommand
{
    protected override string ButtonId => "Probe";
    int step;
    protected override Result OnExecute(ExternalCommandData data, ref string message, ElementSet elements)
    {
        switch (++step)
        {
            case 1: SetStage(CommandStage.cache_open); throw new UnauthorizedAccessException("secret");
            case 2: return Result.Failed;
            case 3: SetStage(CommandStage.search_roots); return FailException(new NotSupportedException("secret"));
            case 4: throw new Autodesk.Revit.Exceptions.OperationCanceledException();
            default: return Result.Succeeded;
        }
    }

    static readonly HashSet<Guid> Ids = new HashSet<Guid>();
    static void Check(bool ok) { if (!ok) throw new Exception("Check failed at launch " + Telemetry.Count); }

    static void Launch(BaseTrackedCommand command, string kind, string cause = null, string stage = null)
    {
        string message = null;
        var result = command.Execute(new ExternalCommandData(), ref message, null);
        dynamic evt = Telemetry.Context;
        Check(Telemetry.Count == Ids.Count + 1 && Ids.Add(Guid.Parse(evt.usage_id)));
        Check(evt.command_status == result.ToString().ToLowerInvariant());
        Check(evt.diagnostic_kind == kind && evt.cause_code == cause);
        Check(stage == null || evt.stage == stage);
        Check(!evt.ToString().Contains("secret") && evt.view_type == "FloorPlan" && evt.revit_version == "2024");
    }

    static void Main()
    {
        Check(Weight.LocalFolder("") == null && Weight.LocalFolder(null) == null);
        Check(Weight.LocalFolder("RSN://server/model") == null && Weight.LocalFolder("Autodesk Docs://project/model") == null);
        Check(Weight.LocalFolder(@"C:\folder\file.rvt") == @"C:\folder");
        var weight = new Weight();
        Weight.Mode = "missing";
        Launch(weight, "failed", "no_document", "document");
        Weight.Mode = "denied";
        Launch(weight, "exception", "access_denied", "cache_open");
        Weight.Mode = "path";
        Launch(weight, "exception", "unsupported_path", "search_roots");
        Weight.Mode = "";
        Launch(weight, "succeeded", null, "results");
        var probe = new Checks();
        Launch(probe, "exception", "access_denied", "cache_open");
        Launch(probe, "failed", null, "execute");
        Launch(probe, "exception", "unsupported_path", "search_roots");
        Launch(probe, "cancelled");
        Launch(probe, "succeeded");

        var browser = new FamilyBrowserCommand();
        foreach (bool tutorial in new[] { false, true })
        {
            Couleur.AppearanceOnboarding.Tour = tutorial;
            FamilyBrowserWindow.Mode = "cancel";
            Launch(browser, "cancelled");
            Check(FamilyBrowserCommand.MainWindowRef == null);
            FamilyBrowserWindow.Mode = "catalog";
            Launch(browser, "exception", "catalog_load", "catalog");
            FamilyBrowserWindow.Mode = "";
            Launch(browser, "succeeded");
            var first = FamilyBrowserCommand.MainWindowRef;
            first.WindowState = System.Windows.WindowState.Minimized;
            Launch(browser, "succeeded");
            Check(first.WindowState == System.Windows.WindowState.Normal && first == FamilyBrowserCommand.MainWindowRef);
            first.IsVisible = false;
            Launch(browser, "succeeded");
            Check(first.IsVisible);
            if (tutorial)
            {
                first.CatalogFailed = true;
                Launch(browser, "failed", "catalog_load", "catalog");
                first.CatalogError = new Exception("secret");
                Launch(browser, "exception", "catalog_load", "catalog");
            }
            first.Close();
            Launch(browser, "succeeded");
            Check(first != FamilyBrowserCommand.MainWindowRef);
            FamilyBrowserCommand.MainWindowRef.Close();
        }
        Check(BIMaestro.Tutorials.DemoTourService.Starts == 4);
        Console.WriteLine("OK - " + Ids.Count + " launches");
    }
}

// Doubles limited to the synchronous command boundary.
namespace Autodesk.Revit.DB { public class ElementSet {} }
namespace Autodesk.Revit.DB.Events { }
namespace Autodesk.Revit.Exceptions { public class OperationCanceledException : Exception {} }
namespace Autodesk.Revit.Attributes {
    public enum TransactionMode { Manual }
    public class TransactionAttribute : Attribute { public TransactionAttribute(TransactionMode mode) {} }
}
namespace Autodesk.Revit.UI {
    public interface IExternalCommand {}
    public enum Result { Failed, Succeeded, Cancelled }
    public class ExternalCommandData { public UIApplication Application = new UIApplication(); }
    public class UIApplication {
        public UIDocument ActiveUIDocument => new UIDocument();
        public UIApplication ActiveView => this;
        public UIApplication Application => this;
        public string VersionNumber => "2024";
        public string ViewType => "FloorPlan";
        public int MainWindowHandle;
    }
    public class ExternalEvent { public static ExternalEvent Create(object handler) => new ExternalEvent(); }
    public class UIDocument {
        public Document Document => Weight.Mode == "missing" ? null : new Document();
        public UIApplication ActiveView => new UIApplication();
    }
    public enum TaskDialogResult { Yes, No }
    [Flags] public enum TaskDialogCommonButtons { Yes = 1, No = 2 }
    public class TaskDialog {
        public TaskDialog(string title) {}
        public string MainInstruction, MainContent;
        public TaskDialogCommonButtons CommonButtons;
        public TaskDialogResult DefaultButton;
        public TaskDialogResult Show() => TaskDialogResult.Yes;
        public static void Show(string title, string message) {} }
}
namespace Licensing {
    static class Telemetry {
        public static int Count;
        public static object Context;
        public static void TrackButton(string label, bool success, object context) { Count++; Context = context; }
    }
    class CommandChangeMeasurement {
        public CommandChangeMeasurement(UIApplication app) {}
        public Dictionary<string,int> Counts() => new Dictionary<string,int>();
        public void Dispose() {}
    }
    static class IssueReporter { public static void ShowCommandError(params object[] args) {} }
    static class LicenseSession { public static string CurrentJwt => null; }
}
namespace Page {
    class AppUI {
        public string DisplayName => null;
        public static AppUI GetRibbonButtonByCommandClass(string name) => null;
        public static void SetUiApplication(UIApplication app) {}
    }
}
namespace BIMaestro.UI {
    class ButtonUpdateNotesManager { public static void TryShowButtonNotesBeforeLaunch(params object[] args) {} }
    class ButtonRecentManager { public static void RegisterUse(params object[] args) { throw new Exception(); } }
    class SupportPromptManager { public static void RegisterSuccessfulUse(string id) {} }
}
namespace BIMaestro.Welcome { class WelcomeManager { public static void NotifyFirstCommandUsed(params object[] args) {} } }
namespace BIMaestro.Localization { class UiLanguage { public static string Get(string id) => id; } }
namespace BIMaestro.Tutorials {
    class DemoTourService {
        public static int Starts;
        public static bool StartInWindow(string id, FamilyBrowserWindow window) { if (window.CatalogFailed) return false; Starts++; return true; }
    }
    class DemoTourMessage { public static void Show(params object[] args) {} }
}
namespace Couleur { class AppearanceOnboarding {
    public static bool Tour;
    public static bool ConsumeTourClick(string id) => Tour;
} }
namespace System.Windows { public enum WindowState { Normal, Minimized } }
namespace Famille {
    public class Preview3DHandler {}
    public class LoadFamilyHandler {}
    public class ReloadFamilyHandler {}
    public class LoadCollectionHandler {}
    public class GeneratePreviewImagesHandler {}
    public class FamilyBrowserWindow {
        public static string Mode;
        public bool IsVisible, IsClosed, CatalogFailed;
        public Exception CatalogError;
        public System.Windows.WindowState WindowState;
        public FamilyBrowserWindow(bool tutorial, Action catalog) {
            catalog();
            if (Mode == "cancel") Close();
            if (Mode == "catalog") throw new InvalidOperationException("secret");
        }
        public void Activate() {}
        public void Show() { if (IsClosed) throw new InvalidOperationException(); IsVisible = true; }
        public void Close() {
            IsClosed = true;
            if (FamilyBrowserCommand.MainWindowRef == this) FamilyBrowserCommand.MainWindowRef = null;
        }
    }
}

public class Document {}
namespace BIMaestro.Storage {
    static class PreferenceStorage {
        public static string Folder(string name) => AppDomain.CurrentDomain.BaseDirectory;
    }
}
partial class Weight {
    protected override string ButtonId => "CommandAnalysePoids";
    public static string Mode;
    class ElementInfo { public double TailleEnMo => 0; }
    class ResultWindow {
        public ResultWindow(params object[] args) {}
        public void Show() {}
    }
    object LoadCache(string path) {
        if (Mode == "denied") throw new UnauthorizedAccessException("secret");
        return null;
    }
    object GetImportNames(Document doc) => null;
    string GetSearchRoots(Document doc) {
        if (Mode == "path") throw new NotSupportedException("secret");
        return LocalFolder("");
    }
    List<ElementInfo> AnalyseFamilles(params object[] args) => new List<ElementInfo>();
    List<ElementInfo> AnalyseImports(params object[] args) => new List<ElementInfo>();
    object BuildFileIndex(params object[] args) => null;
}
