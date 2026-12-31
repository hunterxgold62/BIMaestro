using System;
using System.Collections.Generic;
using System.IO;
using Autodesk.Revit.UI;
using BIMaestro.Localization;

namespace Famille
{
    public class LoadFamilyHandler : IExternalEventHandler
    {
        public string FamilyPath { get; set; }

        public void Execute(UIApplication uiapp)
        {
            var uidoc = uiapp?.ActiveUIDocument;
            if (uidoc == null) return;
            string path = FamilyPath;
            try
            {
                bool tutorial = FamilyBrowserCommand.MainWindowRef is System.Windows.Window tutorialWindow &&
                    BIMaestro.Tutorials.DemoTourService.IsActive(tutorialWindow);
                if (!BrowserFamilyLoader.TryLoad(uiapp, path, overwrite: false, forPlacement: true,
                        out var symbol, out bool loaded, tutorial: tutorial))
                    return;

                Licensing.OperationTelemetry.Track("FamilyBrowserCommand", "Navigateur de familles", "load_family",
                    tutorial,
                    new Dictionary<string, int> { ["families_loaded"] = loaded ? 1 : 0,
                        ["families_reused"] = loaded ? 0 : 1 });

                BrowserFamilyLoader.Place(uidoc, symbol, tutorial ? null : path);
                BrowserFamilyLoader.RegisterUse(path);
                if (string.Equals(Path.GetFileName(path), "Bureau commun.rfa", StringComparison.OrdinalIgnoreCase) &&
                    FamilyBrowserCommand.MainWindowRef is FamilyBrowserWindow browser)
                    browser.Dispatcher.BeginInvoke(new Action(() =>
                        BIMaestro.Tutorials.DemoTourService.ReportAction(browser, "load-bureau-commun")));
            }
            catch (Autodesk.Revit.Exceptions.OperationCanceledException) { }
            catch (Exception ex)
            {
                TaskDialog.Show(UiLanguage.Get("FamilyBrowserCommand.Error"), path + Environment.NewLine + ex.Message);
            }
        }

        public string GetName() => "LoadFamilyHandler";
    }
}
