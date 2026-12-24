using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using BIMaestro.Localization;
using System;

namespace BIMaestro.Tutorials
{
    // Request the view in its own Revit API event, after opening and preparing the model.
    // Wait for a later idle cycle to confirm the new view before starting a guide.
    internal sealed class TrainingViewSwitch : IExternalEventHandler
    {
        private static readonly TrainingViewSwitch Handler = new TrainingViewSwitch();
        private static ExternalEvent dispatcher;
        private static Document document;
        private static ElementId target;
        private static string name;
        private static Action<UIApplication> continuation;
        private static DateTime nextAttempt, deadline;
        private static bool raised;
        private static int attempts;

        internal static void Initialize() => dispatcher ??= ExternalEvent.Create(Handler);
        internal static void Shutdown()
        {
            Clear();
            dispatcher?.Dispose();
            dispatcher = null;
        }

        private static void Clear()
        {
            document = null;
            target = null;
            continuation = null;
            raised = false;
        }

        internal static void Begin(View view, Action<UIApplication> ready)
        {
            if (!DemoProjectBuilder.IsLearningDocument(view.Document) || view.IsTemplate)
                throw new InvalidOperationException(UiLanguage.T("Choisissez une vue de la maquette d’essai.", "Choose a practice model view."));
            Initialize();
            document = view.Document;
            name = view.Name;
            target = view.Id;
            continuation = ready;
            attempts = 0;
            nextAttempt = DateTime.UtcNow;
            deadline = nextAttempt.AddSeconds(25);
        }

        private static bool Active(UIApplication app) => document != null && document.IsValidObject &&
            document.Equals(app.ActiveUIDocument?.Document) && DemoProjectBuilder.IsLearningDocument(document);

        internal static bool ProcessIdling(UIApplication app)
        {
            if (continuation == null) return false;
            if (!Active(app)) { Clear(); return false; }
            var now = DateTime.UtcNow;
            if (now >= deadline)
            {
                Clear();
                DemoTourMessage.Show(app.MainWindowHandle, UiLanguage.Get("DemoTourService.BulbasaurIsWaitingForTheView"),
                    UiLanguage.T("Revit ne peut pas ouvrir la vue « ", "Revit could not open “") + name +
                    UiLanguage.T(" ». Terminez la commande en cours, ouvrez cette vue puis relancez l’exercice depuis Accueil.", "”. Finish the current command, open this view and restart the exercise from Home."));
                return true;
            }
            if (!raised && !document.IsModifiable && !document.IsReadOnly &&
                (now >= nextAttempt || target.Equals(app.ActiveUIDocument.ActiveView?.Id)))
            {
                var result = dispatcher.Raise();
                raised = result == ExternalEventRequest.Accepted || result == ExternalEventRequest.Pending;
                nextAttempt = now.AddMilliseconds(450);
            }
            return true;
        }

        public string GetName() => "BIMaestro • Vue de formation";
        public void Execute(UIApplication app)
        {
            raised = false;
            if (continuation == null || !Active(app)) { Clear(); return; }
            if (document.IsReadOnly || document.IsModifiable) return;
            var ui = app.ActiveUIDocument;
            if (target.Equals(ui.ActiveView?.Id))
            {
                var ready = continuation;
                Clear();
                try { ready(app); }
                catch (Exception ex) { Report(app, ex); }
                return;
            }
            try
            {
                var view = document.GetElement(target) as View;
                if (view == null) { deadline = DateTime.MinValue; return; }
                if (++attempts <= 2) ui.RequestViewChange(view);
                else ui.ActiveView = view;
                nextAttempt = DateTime.UtcNow.AddSeconds(2);
            }
            catch (Exception ex) when (ex is Autodesk.Revit.Exceptions.InvalidOperationException ||
                                       ex is System.InvalidOperationException)
            {
                System.Diagnostics.Trace.WriteLine(ex);
                nextAttempt = DateTime.UtcNow.AddMilliseconds(750);
            }
            catch (Exception ex) { Clear(); Report(app, ex); }
        }

        internal static void Report(UIApplication app, Exception error)
        {
            System.Diagnostics.Trace.WriteLine(error);
            DemoTourMessage.Show(app.MainWindowHandle, UiLanguage.T("Exercice interrompu", "Exercise interrupted"),
                UiLanguage.T("Revit n’a pas pu préparer cet exercice. Terminez les commandes en cours, puis relancez le parcours depuis Accueil.",
                    "Revit could not prepare this exercise. Finish any active commands and restart the exercise from Home."));
        }
    }
}
