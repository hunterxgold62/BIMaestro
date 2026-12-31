using System;
using System.Collections.Generic;
using System.IO;
using Autodesk.Revit.UI;
using BIMaestro.Localization;

namespace BIMaestro.UI
{
    internal sealed class RadialPlaceFamilyHandler : IExternalEventHandler
    {
        public string FamilyPath { get; set; }
        internal string PreferredType { get; set; }
        public bool SuppressUsageTracking { get; set; }

        public void Execute(UIApplication uiapp)
        {
            try
            {
                var uidoc = uiapp.ActiveUIDocument;
                if (uidoc == null || string.IsNullOrWhiteSpace(FamilyPath)) return;
                if (!File.Exists(FamilyPath))
                {
                    TaskDialog.Show(UiLanguage.Get("RadialPlaceFamilyHandler.BIMaestroRadialMenuError"),
                        UiLanguage.T("Le fichier a été déplacé, renommé ou est inaccessible.",
                            "The file has been moved, renamed or is unavailable.") + Environment.NewLine + FamilyPath);
                    return;
                }

                var doc = uidoc.Document;
                bool tutorialFamily = SuppressUsageTracking || BIMaestro.Tutorials.DemoTourService.IsTutorialFamilyForRosace(FamilyPath);
                if (!Famille.BrowserFamilyLoader.TryLoad(uiapp, FamilyPath, false, true, out var symbol, out var loaded,
                        preferredType: PreferredType, tutorial: tutorialFamily))
                    return;

                Licensing.OperationTelemetry.Track("RadialMenuCommand", "Rosace", "load_family",
                    SuppressUsageTracking || BIMaestro.Tutorials.DemoTourService.IsTutorialFamilyForRosace(FamilyPath),
                    new Dictionary<string, int> { ["families_loaded"] = loaded ? 1 : 0,
                        ["families_reused"] = loaded ? 0 : 1 });

                if (BIMaestro.Tutorials.DemoTourService.IsTutorialChaiseForRosace(FamilyPath))
                    BIMaestro.Tutorials.DemoTourService.WatchTutorialFamilyPlacement(doc, symbol);
                Famille.BrowserFamilyLoader.Place(uidoc, symbol, tutorialFamily ? null : FamilyPath);

                if (!tutorialFamily) Famille.BrowserFamilyLoader.RegisterUse(FamilyPath);
                if (BIMaestro.Tutorials.DemoTourService.IsTutorialChaiseForRosace(FamilyPath))
                    BIMaestro.Tutorials.DemoTourService.ReportExternalAction("radial-tutorial-chaise-used");
                BIMaestro.Tutorials.DemoTourService.ReportExternalAction("radial-family-used");
            }
            catch (Exception ex)
            {
                TaskDialog.Show(UiLanguage.Get("RadialPlaceFamilyHandler.BIMaestroRadialMenuError"), ex.Message);
            }
        }

        public string GetName() => "RadialPlaceFamilyHandler";
    }
}
