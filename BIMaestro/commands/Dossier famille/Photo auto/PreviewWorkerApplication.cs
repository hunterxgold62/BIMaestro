using Autodesk.Revit.UI;
using Autodesk.Revit.UI.Events;
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Threading;

namespace Famille
{
    // Registered only beside the child journal. No connection to the user's active project.
    public sealed class PreviewWorkerApplication : IExternalApplication, IExternalEventHandler
    {
        private string _dir, _source, _target, _scratch;
        private Process _parent;
        private UIControlledApplication _application;
        private ExternalEvent _event;
        private DispatcherTimer _timer;
        private GeneratePreviewImagesHandler _handler;
        private bool _ready, _busy, _closing;
        private string _lastLog;
        private int _exitTicks;

        public Result OnStartup(UIControlledApplication app)
        {
            _dir = PreviewWorkerFiles.WorkerDirectory;
            if (_dir == null) return Result.Succeeded;
            try
            {
                try { _parent = Process.GetProcessById(int.Parse(Environment.GetEnvironmentVariable(PreviewWorkerFiles.Parent))); }
                catch (ArgumentException) { /* Parent closed during Revit startup. */ }
                if (_parent != null && !_parent.HasExited &&
                    !_parent.ProcessName.Equals("Revit", StringComparison.OrdinalIgnoreCase))
                    return Result.Failed;
                _source = PreviewWorkerFiles.RootPath(Environment.GetEnvironmentVariable(PreviewWorkerFiles.Source));
                _target = PreviewWorkerFiles.RootPath(Environment.GetEnvironmentVariable(PreviewWorkerFiles.Target));
                _scratch = Path.Combine(_dir, "BIMaestro-HD.rfa");
                _event = ExternalEvent.Create(this);
                _application = app;
                app.Idling += Begin;
                return Result.Succeeded;
            }
            catch (Exception ex)
            {
                NotifyError(ex.Message);
                return Result.Failed;
            }
        }

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr handle, out uint processId);

        [DllImport("user32.dll")]
        private static extern bool ShowWindowAsync(IntPtr handle, int command);

        // Seulement la fenêtre de notre processus, après validation du document
        // temporaire. Ne jamais masquer une alerte ni réduire une fenêtre restaurée.
        private static void MinimizeWorker(UIApplication ui)
        {
            try
            {
                const int SW_SHOWMINNOACTIVE = 7;
                var handle = ui.MainWindowHandle;
                using var process = Process.GetCurrentProcess();
                if (handle != IntPtr.Zero && GetWindowThreadProcessId(handle, out uint pid) != 0 &&
                    pid == process.Id) ShowWindowAsync(handle, SW_SHOWMINNOACTIVE);
            }
            catch (Exception ex) { Debug.WriteLine(ex); }
        }

        private void Begin(object sender, IdlingEventArgs e)
        {
            _application.Idling -= Begin;
            _timer = new DispatcherTimer(DispatcherPriority.Input) { Interval = TimeSpan.FromMilliseconds(180) };
            _timer.Tick += Tick;
            _timer.Start();
            _event.Raise();
        }

        private bool Stopping() => _parent == null || _parent.HasExited || File.Exists(Path.Combine(_dir, "stop"));

        private void Tick(object sender, EventArgs e)
        {
            if (_closing)
            {
                // PostCommand runs on the next Revit idle cycle. The render session
                // has no mouse input to trigger it. Wake the dispatcher briefly.
                if (++_exitTicks > 25) _timer.Stop();
                else _event.Raise();
                return;
            }
            if (_busy) return;
            if (!_ready || Stopping() || File.Exists(Path.Combine(_dir, "request")))
                _event.Raise();
        }

        private bool OwnDocument(UIApplication ui)
        {
            var doc = ui.ActiveUIDocument?.Document;
            return doc != null && doc.IsValidObject && !doc.IsModified && ui.Application.Documents.Size == 1 &&
                   string.Equals(doc.PathName, _scratch, StringComparison.OrdinalIgnoreCase);
        }

        public void Execute(UIApplication ui)
        {
            if (_closing || _busy) return;
            try
            {
                if (Stopping()) { CloseWorker(ui); return; }
                if (!_ready && ui.Application.Documents.Size == 0)
                {
                    _busy = true;
                    try { ui.OpenAndActivateDocument(_scratch); }
                    finally { _busy = false; }
                    return;
                }
                if (!OwnDocument(ui)) throw new InvalidOperationException("Revit HD — document actif inattendu.");
                if (!_ready)
                {
                    MinimizeWorker(ui);
                    _ready = true;
                    PreviewWorkerFiles.Send(_dir, "ready", "ok");
                    return;
                }

                string relative = PreviewWorkerFiles.Receive(_dir, "request");
                if (relative == null) return;
                string family = Path.GetFullPath(Path.Combine(_source, relative));
                if (!string.Equals(relative, PreviewWorkerFiles.Relative(_source, family), StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Revit HD — chemin de famille invalide.");

                _busy = true;
                _lastLog = null;
                _handler = new GeneratePreviewImagesHandler
                {
                    Request = new PreviewGenerationRequest
                    {
                        FamiliesRoot = _source, TargetRoot = _target, SmartRefresh = true,
                        Entries = new[] { new PreviewEntry { FamilyPath = family, RelativePath = relative } },
                        CanPublish = () => !Stopping() && OwnDocumentDuringRender(ui),
                        LogCallback = line => _lastLog = line,
                        ProgressCallback = FinishItem
                    }
                };
                _handler.Execute(ui);
            }
            catch (Exception ex)
            {
                _busy = false;
                NotifyError(ex.Message);
                CloseWorker(ui);
            }
        }

        private bool OwnDocumentDuringRender(UIApplication ui)
        {
            // The background family is still open until after publication.
            var doc = ui.ActiveUIDocument?.Document;
            return doc != null && !doc.IsModified && string.Equals(doc.PathName, _scratch, StringComparison.OrdinalIgnoreCase);
        }

        private void FinishItem(PreviewGenerationProgress progress)
        {
            if (!progress.IsCompleted) return;
            _busy = false;
            _handler = null;
            if (Stopping()) return;
            try
            {
                string result = progress.IsCanceled || progress.Failed > 0
                    ? progress.StopReason ?? _lastLog ?? "Échec de l’export Revit"
                    : progress.Written > 0 ? PreviewWorkerFiles.Written : PreviewWorkerFiles.Skipped;
                PreviewWorkerFiles.Send(_dir, "result", result);
            }
            catch (Exception ex) { NotifyError(ex.Message); }
        }

        private void NotifyError(string message)
        {
            try { PreviewWorkerFiles.Send(_dir, "error", message); }
            catch (Exception ex) { Debug.WriteLine(ex); }
        }

        private void CloseWorker(UIApplication ui)
        {
            _closing = true;
            if (ui.Application.Documents.Size == 0 || OwnDocument(ui))
                ui.PostCommand(RevitCommandId.LookupPostableCommandId(PostableCommand.ExitRevit));
            else _timer?.Stop();
        }

        public string GetName() => "BIMaestro HD";
        public Result OnShutdown(UIControlledApplication app)
        {
            // An orderly shutdown, including a user closing the child, must never trigger a restart.
            if (_dir != null)
            {
                try { File.WriteAllText(Path.Combine(_dir, "closed"), ""); }
                catch (Exception ex) { Debug.WriteLine(ex); }
            }
            if (_timer != null) { _timer.Stop(); _timer.Tick -= Tick; }
            _event?.Dispose();
            _parent?.Dispose();
            return Result.Succeeded;
        }
    }
}
