#if BIMAESTRO_PERFTEST
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows.Threading;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Events;
using Autodesk.Revit.UI;
using Autodesk.Revit.UI.Events;

namespace BIMaestro.Diagnostics
{
    /// <summary>
    /// Test build only (-p:BimaestroPerfTest=true). Drives Revit through a scenario file
    /// (BIMAESTRO_PERFTEST=scenario.txt) and records every step, BIMaestro handler and
    /// UI-thread stall on one clock, so the run can be analysed afterwards.
    /// Scenario lines: open|path, views|n, edit, family|path, switch|path, exit.
    /// </summary>
    internal static class PerfTestRunner
    {
        private const int SettleMs = 1500;
        private const int StallThresholdMs = 150;
        private static readonly Queue<Step> Steps = new Queue<Step>();
        private static readonly Dictionary<string, Document> Documents = new Dictionary<string, Document>(StringComparer.OrdinalIgnoreCase);
        private static ExternalEvent _event;
        private static Step _current;
        private static bool _busy;
        private static double _readyAtMs = double.MaxValue;
        private static string _projectPath;
        private static int _editCounter;
        private static bool _finished;

        internal static bool IsActive { get; private set; }
        internal static bool IsBaseline { get; private set; }

        internal static void Initialize(UIControlledApplication application)
        {
            string scenario = Environment.GetEnvironmentVariable("BIMAESTRO_PERFTEST");
            if (string.IsNullOrWhiteSpace(scenario) || !File.Exists(scenario)) return;
            IsActive = true;
            IsBaseline = Environment.GetEnvironmentVariable("BIMAESTRO_PERFTEST_BASELINE") == "1";
            string output = Environment.GetEnvironmentVariable("BIMAESTRO_PERFTEST_OUT")
                            ?? Path.ChangeExtension(scenario, ".tsv");
            if (File.Exists(output)) File.Delete(output);
            PerfJournal.EnableFullRecording(output);
            PerfJournal.Record("I", PerfJournal.NowMs, 0,
                "Revit " + application.ControlledApplication.VersionNumber + " " + application.ControlledApplication.VersionBuild +
                (IsBaseline ? " | BASELINE sans BIMaestro" : " | BIMaestro actif") +
                " | modules : " + string.Join(", ", PerfJournal.ListOtherAddins()));

            foreach (string raw in File.ReadAllLines(scenario))
            {
                string line = raw.Trim();
                if (line.Length == 0 || line.StartsWith("#")) continue;
                string[] parts = line.Split(new[] { '|' }, 2);
                Steps.Enqueue(new Step(parts[0].Trim().ToLowerInvariant(), parts.Length > 1 ? parts[1].Trim() : ""));
            }

            _event = ExternalEvent.Create(new Handler());
            application.Idling += OnIdling;
            application.DialogBoxShowing += OnDialogBoxShowing;
            application.ControlledApplication.FailuresProcessing += OnFailuresProcessing;
            StartStallMonitor(Dispatcher.CurrentDispatcher);
            // Let Revit finish starting (home page, add-ins) before the first step.
            _readyAtMs = PerfJournal.NowMs + 15000;
        }

        private static void OnIdling(object sender, IdlingEventArgs e)
        {
            if (_finished || _busy || PerfJournal.NowMs < _readyAtMs) return;
            if (Steps.Count == 0)
            {
                Finish(sender as UIApplication);
                return;
            }
            _current = Steps.Dequeue();
            _busy = true;
            _event.Raise();
        }

        private static void Finish(UIApplication app)
        {
            _finished = true;
            PerfJournal.Record("S", PerfJournal.NowMs, 0, "END");
            PerfJournal.Flush();
            try
            {
                app?.PostCommand(RevitCommandId.LookupPostableCommandId(PostableCommand.ExitRevit));
            }
            catch (Exception ex)
            {
                PerfJournal.Record("E", PerfJournal.NowMs, 0, "exit: " + ex.Message);
                PerfJournal.Flush();
            }
        }

        private static void Execute(UIApplication app)
        {
            Step step = _current;
            double start = PerfJournal.NowMs;
            string label = step.Kind + " " + Path.GetFileName(step.Argument);
            try
            {
                label = Run(app, step) ?? label;
            }
            catch (Exception ex)
            {
                PerfJournal.Record("E", PerfJournal.NowMs, 0, label + " : " + ex.GetType().Name + " " + ex.Message.Replace('\n', ' '));
            }
            finally
            {
                PerfJournal.Record("S", start, PerfJournal.NowMs - start, label);
                _readyAtMs = PerfJournal.NowMs + SettleMs;
                _busy = false;
            }
        }

        private static string Run(UIApplication app, Step step)
        {
            switch (step.Kind)
            {
                case "open":
                {
                    UIDocument ui;
                    if (BasicFileInfo.Extract(step.Argument).IsWorkshared)
                    {
                        // Workshared sample: detach, as a user opening a local copy would.
                        var options = new OpenOptions { DetachFromCentralOption = DetachFromCentralOption.DetachAndPreserveWorksets };
                        ui = app.OpenAndActivateDocument(ModelPathUtils.ConvertUserVisiblePathToModelPath(step.Argument), options, false);
                    }
                    else ui = app.OpenAndActivateDocument(step.Argument);
                    if (ui == null) return "open échec " + Path.GetFileName(step.Argument);
                    Documents[step.Argument] = ui.Document;
                    if (!ui.Document.IsFamilyDocument) _projectPath = step.Argument;
                    return "open " + ui.Document.Title;
                }
                case "switch":
                {
                    if (Documents.TryGetValue(step.Argument, out Document open) && open.IsValidObject && string.IsNullOrEmpty(open.PathName))
                    {
                        // Detached model has no path: ask Revit to show one of its views (applied on the next idle).
                        View target = ListViews(open).FirstOrDefault(v => v.ViewType == ViewType.FloorPlan) ?? ListViews(open).First();
                        new UIDocument(open).RequestViewChange(target);
                        _projectPath = step.Argument;
                        return "switch " + open.Title;
                    }
                    UIDocument ui = app.OpenAndActivateDocument(step.Argument);
                    if (!ui.Document.IsFamilyDocument) _projectPath = step.Argument;
                    return "switch " + ui.Document.Title;
                }
                case "views":
                {
                    int count = int.TryParse(step.Argument, out int n) ? n : 5;
                    UIDocument ui = app.ActiveUIDocument;
                    var candidates = ListViews(ui.Document).Where(v => v.Id != ui.ActiveView.Id).Take(count).ToList();
                    // One activation per step so each switch gets its own settle window.
                    var front = new List<Step>();
                    foreach (View v in candidates) front.Add(new Step("view", v.Id.ToString()) { Title = v.Name });
                    PushFront(front);
                    return "views x" + candidates.Count + " " + ui.Document.Title;
                }
                case "view":
                {
                    UIDocument ui = app.ActiveUIDocument;
                    var view = ui.Document.GetElement(ParseId(step.Argument)) as View;
                    if (view == null) return "view absente";
                    ui.ActiveView = view;
                    return "view " + view.ViewType + " " + view.Name;
                }
                case "edit":
                {
                    Document doc = app.ActiveUIDocument.Document;
                    using (var t = new Transaction(doc, "BIMaestro perf test"))
                    {
                        t.Start();
                        string what;
                        if (doc.IsFamilyDocument)
                        {
                            doc.FamilyManager.NewType("PerfTest " + (++_editCounter));
                            what = "edit famille (nouveau type)";
                        }
                        else
                        {
                            View active = app.ActiveUIDocument.ActiveView;
                            View source = active.CanViewBeDuplicated(ViewDuplicateOption.Duplicate)
                                ? active
                                : ListViews(doc).FirstOrDefault(v => v.CanViewBeDuplicated(ViewDuplicateOption.Duplicate));
                            if (source == null) { t.RollBack(); return "edit projet impossible"; }
                            source.Duplicate(ViewDuplicateOption.Duplicate);
                            what = "edit projet (vue dupliquée)";
                        }
                        t.Commit();
                        return what + " " + doc.Title;
                    }
                }
                case "family":
                {
                    UIDocument ui = app.OpenAndActivateDocument(step.Argument);
                    Documents[step.Argument] = ui.Document;
                    var follow = new List<Step>();
                    foreach (View v in ListViews(ui.Document).Where(v => v.Id != ui.ActiveView.Id).Take(2))
                        follow.Add(new Step("view", v.Id.ToString()));
                    follow.Add(new Step("edit", ""));
                    if (_projectPath != null) follow.Add(new Step("switch", _projectPath));
                    follow.Add(new Step("close", step.Argument));
                    PushFront(follow);
                    return "family open " + ui.Document.Title;
                }
                case "close":
                {
                    if (!Documents.TryGetValue(step.Argument, out Document doc) || !doc.IsValidObject) return "close déjà fermé";
                    string title = doc.Title;
                    doc.Close(false);
                    Documents.Remove(step.Argument);
                    return "family close " + title;
                }
                case "wait":
                {
                    _readyAtMs = PerfJournal.NowMs + (int.TryParse(step.Argument, out int ms) ? ms : 5000);
                    return "wait " + step.Argument;
                }
                case "exit":
                    Steps.Clear();
                    return "exit";
                default:
                    return "inconnu " + step.Kind;
            }
        }

        private static IEnumerable<View> ListViews(Document doc)
        {
            var wanted = new HashSet<ViewType>
            {
                ViewType.FloorPlan, ViewType.CeilingPlan, ViewType.Elevation, ViewType.Section,
                ViewType.ThreeD, ViewType.DrawingSheet, ViewType.Schedule, ViewType.EngineeringPlan,
            };
            return new FilteredElementCollector(doc).OfClass(typeof(View)).Cast<View>()
                .Where(v => !v.IsTemplate && wanted.Contains(v.ViewType))
                .OrderBy(v => v.ViewType).ThenBy(v => v.Name);
        }

        private static ElementId ParseId(string text)
        {
            // The perf build targets Revit 2025+ only (64-bit element ids).
            return new ElementId(long.Parse(text));
        }

        private static void PushFront(List<Step> front)
        {
            var rest = Steps.ToList();
            Steps.Clear();
            foreach (Step s in front.Concat(rest)) Steps.Enqueue(s);
        }

        private static void OnDialogBoxShowing(object sender, DialogBoxShowingEventArgs e)
        {
            // Unattended run: dismiss every dialog and keep a trace of it.
            string id = e.DialogId ?? "";
            int result = e is TaskDialogShowingEventArgs ? 8 /* IDCLOSE */ : 1 /* IDOK */;
            if (id == "TaskDialog_Unresolved_References") result = 1002; // ignore missing links, keep opening
            else if (id.IndexOf("Save", StringComparison.OrdinalIgnoreCase) >= 0) result = 7; // IDNO
            bool ok = false;
            try { ok = e.OverrideResult(result); } catch { }
            if (!ok) try { e.OverrideResult(2); } catch { }
            string message = (e as TaskDialogShowingEventArgs)?.Message ?? (e as MessageBoxShowingEventArgs)?.Message ?? "";
            PerfJournal.Record("D", PerfJournal.NowMs, 0, "dialogue " + id + " → " + result + " " + message.Replace('\n', ' ').Replace('\r', ' '));
        }

        private static void OnFailuresProcessing(object sender, FailuresProcessingEventArgs e)
        {
            try { e.GetFailuresAccessor().DeleteAllWarnings(); } catch { }
        }

        /// <summary>
        /// Posts a tiny job to the UI thread every 50 ms: a late answer is a freeze,
        /// whoever caused it (Revit, BIMaestro, another add-in, Chromium).
        /// </summary>
        private static void StartStallMonitor(Dispatcher dispatcher)
        {
            var thread = new Thread(() =>
            {
                while (true)
                {
                    double posted = PerfJournal.NowMs;
                    var done = new ManualResetEventSlim(false);
                    double answered = 0;
                    try
                    {
                        dispatcher.BeginInvoke(DispatcherPriority.Send, new Action(() =>
                        {
                            answered = PerfJournal.NowMs;
                            done.Set();
                        }));
                    }
                    catch { return; }
                    if (!done.Wait(TimeSpan.FromMinutes(30))) return;
                    double latency = answered - posted;
                    if (latency >= StallThresholdMs) PerfJournal.Record("F", posted, latency, "UI figée");
                    Thread.Sleep(50);
                }
            })
            { IsBackground = true, Name = "BIMaestro perf stall monitor" };
            thread.Start();
        }

        private sealed class Step
        {
            internal Step(string kind, string argument)
            {
                Kind = kind;
                Argument = argument;
            }

            internal string Kind { get; }
            internal string Argument { get; }
            internal string Title { get; set; }
        }

        private sealed class Handler : IExternalEventHandler
        {
            public void Execute(UIApplication app) => PerfTestRunner.Execute(app);
            public string GetName() => "BIMaestro perf test";
        }
    }
}
#endif
