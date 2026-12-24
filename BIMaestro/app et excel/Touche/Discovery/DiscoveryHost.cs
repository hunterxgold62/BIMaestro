using System;
using System.Linq;
using System.Windows.Interop;
using Autodesk.Revit.Attributes;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using Autodesk.Revit.UI.Events;
using BIMaestro.Tutorials;
using static BIMaestro.Localization.UiLanguage;

namespace BIMaestro.Discovery
{
    [Transaction(TransactionMode.Manual)]
    public sealed class DiscoveryCommand : IExternalCommand
    {
        public Result Execute(ExternalCommandData data, ref string message, ElementSet elements)
        {
            try { DiscoveryHost.Show(data.Application); return Result.Succeeded; }
            catch (Exception ex) { message = ex.Message; return Result.Failed; }
        }
    }

    public sealed class DiscoveryAvailability : IExternalCommandAvailability
    {
        public bool IsCommandAvailable(UIApplication app, CategorySet categories) => true;
    }

    internal sealed class DiscoveryHost : IExternalEventHandler
    {
        private static DiscoveryWindow window;
        internal static bool Visible => window?.IsVisible == true;
        private static ExternalEvent dispatcher;
        private static readonly DiscoveryHost handler = new DiscoveryHost();
        private static bool firstIdle;
        private static DateTime nextCheck;
        private static bool queued;
        private string key;
        private bool practice;

        internal static void Initialize(UIControlledApplication app)
        {
            dispatcher = ExternalEvent.Create(handler);
            firstIdle = DiscoveryState.Current.ShowHome &&
                Environment.GetEnvironmentVariable("BIMAESTRO_FAMILY_DEDICATED") != "1";
            app.Idling += Idle;
        }

        internal static void Shutdown(UIControlledApplication app)
        {
            app.Idling -= Idle;
            window?.Close();
            dispatcher?.Dispose();
            dispatcher = null;
        }

        private static void Idle(object sender, IdlingEventArgs e)
        {
            if (!(sender is UIApplication app) || (!firstIdle && window == null) || DateTime.UtcNow < nextCheck) return;
            nextCheck = DateTime.UtcNow.AddMilliseconds(600);
            try
            {
                if (firstIdle)
                {
                    if (app.MainWindowHandle == IntPtr.Zero || Welcome.WelcomeManager.HasVisibleBIMaestroWindow()) return;
                    firstIdle = false;
                    if (!DemoProjectBuilder.IsLearningDocument(app.ActiveUIDocument?.Document)) Show(app);
                }
                else if (window != null) Context(app);
            }
            catch (Exception ex) { System.Diagnostics.Debug.WriteLine(ex); }
        }

        private static void Context(UIApplication app)
        {
            var ui = app.ActiveUIDocument;
            var doc = ui?.Document;
            string suggestion = null;
            if (doc != null)
            {
                var ids = ui.Selection.GetElementIds();
                var element = ids.Count == 1 ? doc.GetElement(ids.First()) : null;
                if (doc.IsFamilyDocument) suggestion = "FamilyTools";
                else if (element is FamilyInstance fi && fi.MEPModel != null &&
                    (fi.Category?.Id.Equals(new ElementId(BuiltInCategory.OST_PipeAccessory)) == true ||
                     fi.Category?.Id.Equals(new ElementId(BuiltInCategory.OST_PipeFitting)) == true)) suggestion = "MepBooster";
                else if (ids.Count > 0 && ids.Count <= 50 && ids.All(id => doc.GetElement(id) is Autodesk.Revit.DB.Plumbing.Pipe))
                    suggestion = ids.Count == 1 ? "Bride auto" : "PipeLengthByDiameterV2";
                else if (ui.ActiveView is ViewSheet) suggestion = "ElementRenamerButton";
                else if (ui.ActiveView is ViewSchedule) suggestion = "GestionExcelCmd";
                else if (ui.ActiveView is View3D) suggestion = "PublishMepWebCommand";
            }
            window.SetContext(doc != null, suggestion, DemoProjectBuilder.IsLearningDocument(doc));
        }

        internal static void Show(UIApplication app)
        {
            firstIdle = false;
            if (window != null) { Context(app); window.Activate(); return; }
            dispatcher ??= ExternalEvent.Create(handler);
            var view = new DiscoveryWindow(Request);
            new WindowInteropHelper(view).Owner = app.MainWindowHandle;
            view.Closed += (_, __) => window = null;
            window = view;
            try { Context(app); view.Show(); }
            catch { window = null; throw; }
        }

        private static bool Request(string id, bool training)
        {
            if (queued || dispatcher == null) return false;
            handler.key = id;
            handler.practice = training;
            queued = dispatcher.Raise() == ExternalEventRequest.Accepted;
            return queued;
        }

        public string GetName() => "BIMaestro Discovery";
        public void Execute(UIApplication app)
        {
            queued = false;
            if (window == null) return;
            try
            {
                if (practice)
                {
                    string exercise = Activity.Find(key)?.Exercise;
                    var doc = app.ActiveUIDocument?.Document;
                    bool learning = DemoProjectBuilder.IsLearningDocument(doc);
                    window.Close();
                    string message = null;
                    if (learning)
                    {
                        if (exercise == null) DemoToursCommand.ShowChoice(app, ref message);
                        else DemoToursCommand.RunChoice(app, exercise, ref message);
                    }
                    else
                    {
                        var path = DemoProjectBuilder.Create(app);
                        if (exercise != null && DemoProjectBuilder.IsLearningDocument(app.ActiveUIDocument?.Document) &&
                            string.Equals(path, app.ActiveUIDocument.Document.PathName, StringComparison.OrdinalIgnoreCase))
                            DemoTrainingInvitation.RequestExercise(exercise);
                    }
                    return;
                }
                if (Activity.OpensSettings(key))
                {
                    if (key == "CustomizeRibbon") RibbonLayout.RibbonLayoutCommand.Open(app);
                    else Couleur.CustomizeRibbonColorsCommand.ShowPreferences(app,
                        key == "PropertiesAppearance" ? "properties" : key == "HomeAppearanceTest" ? "home" : null);
                    window?.Close();
                    return;
                }
                var info = AppUI.GetRibbonButtonById(key);
                var command = AppUI.ResolveRibbonCommandId(info);
                if (command == null || !app.CanPostCommand(command))
                {
                    window.Notify(T("Commande indisponible dans cette vue. Vérifiez le document actif et la sélection.",
                        "Command unavailable. Check the active document and selection."));
                    return;
                }
                app.PostCommand(command);
                window.Close();
            }
            catch (Exception ex)
            {
                if (window != null) window.Notify(ex.Message);
                else if (practice) TrainingViewSwitch.Report(app, ex);
                else TaskDialog.Show("BIMaestro", ex.Message);
            }
        }
    }
}
