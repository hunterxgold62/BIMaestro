using System;
using Autodesk.Revit.UI;
using Autodesk.Revit.DB;
namespace Autodesk.Revit.Exceptions { class InvalidOperationException : System.Exception { } }
namespace Autodesk.Revit.DB
{
    class ElementId { }
    class Document
    {
        public bool IsModifiable { get; set; }
        public bool IsReadOnly => false;
        public bool IsValidObject => true;
        public View GetElement(ElementId id) => new View { Document = this, Id = id };
    }
    class View
    {
        public ElementId Id { get; set; } = new ElementId();
        public bool IsTemplate => false;
        public Document Document { get; set; }
        public string Name => "Vue de test";
    }
}
namespace Autodesk.Revit.UI
{
    interface IExternalEventHandler { void Execute(UIApplication app); string GetName(); }
    enum ExternalEventRequest { Accepted, Pending }
    class UIApplication
    {
        public UIDocument ActiveUIDocument { get; set; } = new UIDocument();
        public IntPtr MainWindowHandle => IntPtr.Zero;
    }
    class UIDocument
    {
        public Document Document { get; } = new Document();
        public View ActiveView { get; set; } = new View();
        public int Count;
        public View Requested;
        public void RequestViewChange(View view)
        {
            if (++Count == 1) throw new Autodesk.Revit.Exceptions.InvalidOperationException();
            Requested = view;
        }
    }
    class ExternalEvent
    {
        static IExternalEventHandler handler;
        static bool waiting;
        public static ExternalEvent Create(IExternalEventHandler h) { handler = h; return new ExternalEvent(); }
        public ExternalEventRequest Raise() { waiting = true; return ExternalEventRequest.Accepted; }
        public void Dispose() { waiting = false; }
        public static void Flush(UIApplication app)
        {
            if (!waiting) return;
            waiting = false;
            handler.Execute(app);
        }
    }
}
namespace BIMaestro.Tutorials
{
    static class DemoProjectBuilder { public static bool IsLearningDocument(Document doc) => doc != null; }
    static class DemoTourMessage
    {
        public static void Show(IntPtr handle,string title,string message) => throw new Exception(message);
    }
    static class TrainingSwitchTest
    {
        internal static void Run()
        {
            var app = new UIApplication();
            var ui = app.ActiveUIDocument;
            var target = new View { Document = ui.Document };
            int starts = 0;
            void Tick() { TrainingViewSwitch.ProcessIdling(app); ExternalEvent.Flush(app); }
            TrainingViewSwitch.Begin(target, _ => starts++);
            ui.Document.IsModifiable = true;
            Tick();
            if (ui.Count != 0) throw new Exception("View change inside transaction");
            ui.Document.IsModifiable = false;
            Tick();
            if (starts != 0 || ui.Count != 1) throw new Exception("Temporary view lock");
            System.Threading.Thread.Sleep(850);
            Tick();
            if (starts != 0 || ui.Requested?.Id != target.Id) throw new Exception("View retry");
            ui.ActiveView = ui.Requested;
            Tick();
            Tick();
            if (starts != 1) throw new Exception("Unexpected tutorial start count");
            TrainingViewSwitch.Begin(target, _ => starts++);
            TrainingViewSwitch.ProcessIdling(app);
            app.ActiveUIDocument = new UIDocument();
            ExternalEvent.Flush(app);
            if (starts != 1) throw new Exception("Guide leaked into another model");
            TrainingViewSwitch.Shutdown();
            Console.WriteLine("OK blocked view, deferred activation, confirmed view, document switch.");
        }
    }
}