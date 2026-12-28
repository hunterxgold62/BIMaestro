using Autodesk.Revit.Attributes;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using BIMaestro.Localization;
using Licensing;
using System;
using static Famille.FamilyBrowserWindow;

namespace Famille
{
    [Transaction(TransactionMode.Manual)]
    public class FamilyBrowserCommand : BaseTrackedCommand
    {
        protected override string ButtonId => "FamilyBrowserCommand";

        public static readonly Preview3DHandler Preview3DHandlerInstance = new Preview3DHandler();
        public static readonly ExternalEvent Preview3DEventInstance = ExternalEvent.Create(Preview3DHandlerInstance);

        public static UIApplication uiapp;
        public static FamilyBrowserWindow MainWindowRef;

        public static LoadFamilyHandler LoadFamilyHandlerInstance;
        public static ExternalEvent LoadFamilyEventInstance;

        public static ReloadFamilyHandler ReloadFamilyHandlerInstance;
        public static ExternalEvent ReloadFamilyEventInstance;

        public static LoadCollectionHandler LoadCollectionHandlerInstance;
        public static ExternalEvent LoadCollectionEventInstance;

        public static GeneratePreviewImagesHandler GeneratePreviewHandlerInstance;
        public static ExternalEvent GeneratePreviewEventInstance;

        protected override Result OnExecute(ExternalCommandData data, ref string message, ElementSet elements)
        {
            uiapp = data.Application;
            bool startTutorial = Couleur.AppearanceOnboarding.ConsumeTourClick("family-browser");

            var window = MainWindowRef;
            bool creating = window == null || window.IsClosed;
            bool loadingCatalog = false;
            try
            {
                if (creating)
                {
                    SetStage(CommandStage.window_create);
                    LoadFamilyHandlerInstance = new LoadFamilyHandler();
                    LoadFamilyEventInstance = ExternalEvent.Create(LoadFamilyHandlerInstance);

                    ReloadFamilyHandlerInstance = new ReloadFamilyHandler();
                    ReloadFamilyEventInstance = ExternalEvent.Create(ReloadFamilyHandlerInstance);

                    LoadCollectionHandlerInstance = new LoadCollectionHandler();
                    LoadCollectionEventInstance = ExternalEvent.Create(LoadCollectionHandlerInstance);

                    GeneratePreviewHandlerInstance = new GeneratePreviewImagesHandler();
                    GeneratePreviewEventInstance = ExternalEvent.Create(GeneratePreviewHandlerInstance);

                    window = new FamilyBrowserWindow(startTutorial, () =>
                    {
                        loadingCatalog = true;
                        SetStage(CommandStage.catalog);
                    });
                    loadingCatalog = false;
                    // Le choix des dossiers peut fermer la fenêtre dans son constructeur.
                    if (window.IsClosed) return Result.Cancelled;
                    MainWindowRef = window;
                }

                SetStage(creating ? CommandStage.window_show : CommandStage.window_restore);
                if (window.WindowState == System.Windows.WindowState.Minimized)
                    window.WindowState = System.Windows.WindowState.Normal;
                if (!window.IsVisible) window.Show();
                if (window.IsClosed) return Result.Cancelled;
                window.Activate();
                if (startTutorial)
                {
                    SetStage(CommandStage.tutorial);
                    if (!BIMaestro.Tutorials.DemoTourService.StartInWindow("family-browser", window))
                    {
                        if (!window.CatalogFailed)
                            return Fail(CommandStage.tutorial, FailureCause.tutorial_start);
                        SetStage(CommandStage.catalog);
                        return window.CatalogError == null
                            ? Fail(CommandStage.catalog, FailureCause.catalog_load)
                            : FailException(window.CatalogError, FailureCause.catalog_load);
                    }
                }
                return Result.Succeeded;
            }
            catch (Exception ex)
            {
                var result = FailException(ex, loadingCatalog ? FailureCause.catalog_load :
                    window?.IsClosed == true ? FailureCause.window_closed : (FailureCause?)null);
                if (creating && window != null && !window.IsVisible && !window.IsClosed)
                {
                    if (ReferenceEquals(MainWindowRef, window)) MainWindowRef = null;
                    try { window.Close(); } catch { }
                }
                if (result == Result.Cancelled) return result;
                if (startTutorial)
                    BIMaestro.Tutorials.DemoTourMessage.Show(uiapp.MainWindowHandle,
                        "Bulbizarre a besoin d’aide", ex.Message, "Fermer");
                else
                    TaskDialog.Show(UiLanguage.Get("FamilyBrowserCommand.Error"), ex.Message);
                return result;
            }
        }
    }
}
