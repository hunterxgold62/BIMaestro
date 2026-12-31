using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using BIMaestro.Localization;

namespace Famille
{
    internal sealed class AutoPreviewStatus
    {
        internal string Message { get; set; }
        internal string PublishedPath { get; set; }
        internal bool Finished { get; set; }
        internal int Written { get; set; }
        internal int Failed { get; set; }
        internal int Completed { get; set; }
        internal int Total { get; set; }
    }

    // Only paths and status cross the process boundary. Never call Revit from these tasks.
    internal sealed class AutoPreviewSession : IDisposable
    {
        private readonly string _families;
        private readonly string _images;
        private Action<AutoPreviewStatus> _report;
        private AutoPreviewStatus _latest;
        private readonly object _reportGate = new();
        private readonly PreviewTiming _timing = new();
        internal Func<IPreviewWorker> CreateWorker { get; set; }
        internal Func<bool, PreviewPressure> Pressure { get; set; }
        internal PreviewFailures Failures { get; set; }
        internal bool RetryFailures { get; set; }
        internal volatile bool Launched;
        private int _deferred;
        private string _lastDeferred;

        internal bool Matches(string families, string images) =>
            string.Equals(_families, PreviewWorkerFiles.RootPath(families), StringComparison.OrdinalIgnoreCase) &&
            string.Equals(_images, PreviewWorkerFiles.RootPath(images), StringComparison.OrdinalIgnoreCase);

        internal void SetReporter(Action<AutoPreviewStatus> report)
        {
            lock (_reportGate)
            {
                _report = report;
                if (_latest != null) report?.Invoke(_latest);
            }
        }
        private readonly CancellationTokenSource _stop = new();
        private readonly AutoPreviewQueue _queue = new();
        private string[] _priority;
        private volatile bool _paused;
        private int _started, _written, _failed, _skippedFolders, _completed, _total;
        private string _lastError;
        private readonly object _requestGate = new();
        private bool _finishing;

        // Un choix de caméra peut arriver après publication ou pendant le dernier
        // passage de la boucle. Réutiliser la session tant qu’elle accepte du travail.
        internal bool TryRequest(string file)
        {
            lock (_requestGate)
            {
                if (_finishing || _stop.IsCancellationRequested) return false;
                if (!_queue.Enqueue(file)) _queue.ReturnPending(file);
                return true;
            }
        }

        internal AutoPreviewSession(string familiesRoot, string imagesRoot, Action<AutoPreviewStatus> report)
        {
            _families = PreviewWorkerFiles.RootPath(familiesRoot);
            _images = PreviewWorkerFiles.RootPath(imagesRoot);
            _report = report;
            CreateWorker = () => new PreviewWorkerClient(_families, _images);
            Pressure = new PreviewResources().Sample;
            Failures = new PreviewFailures(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "BIMaestro", "PreviewFailures"), _images, PreviewRefresh.Renderer + "/" + AppDomain.CurrentDomain.BaseDirectory);
        }

        internal Func<CancellationToken, Task> BeforeLaunch { get; set; }
        internal Task Completion { get; private set; } = Task.CompletedTask;

        internal void Start()
        {
            if (Interlocked.Exchange(ref _started, 1) == 0)
                Completion = Task.Run(RunAsync);
        }

        internal void SetVisible(IEnumerable<string> absoluteFamilyPaths)
        {
            var paths = absoluteFamilyPaths?.ToArray() ?? Array.Empty<string>();
            _queue.SetVisible(paths);
            // Also check a newly visible subfolder before scanning the rest of a network share.
            Interlocked.Exchange(ref _priority, paths);
        }

        internal void SetPaused(bool paused) => _paused = paused;
        public void Dispose() => _stop.Cancel();

        private void Report(string message, string file = null, bool finished = false)
        {
            if (_stop.IsCancellationRequested) return;
            var status = new AutoPreviewStatus
            {
                Message = message, PublishedPath = file, Finished = finished, Written = _written, Failed = _failed,
                Completed = _completed, Total = _total
            };
            lock (_reportGate)
            {
                if (message != null) _latest = status;
                _report?.Invoke(status);
            }
        }

        private PreviewState Assess(string file)
        {
            string relative = PreviewWorkerFiles.Relative(_families, file);
            return relative == null ? PreviewState.Protected : PreviewRefresh.Assess(file,
                Path.Combine(_images, Path.ChangeExtension(relative, ".png")), _families, _images);
        }

        private bool NeedsRender(string file) => Assess(file) is PreviewState.Missing or PreviewState.Stale;

        // A PNG can appear before its companion file or be supplied manually.
        // Refresh its card in both cases without taking ownership of the image.
        private bool Available(string file, PreviewState state) =>
            state == PreviewState.Current || (state == PreviewState.Protected &&
                ImageResolver.Resolve(_families, _images, file) != null);

        private void Scan(CancellationToken token)
        {
            foreach (string file in FamilyLibraryFiles.Enumerate(_families, cancellationToken: token,
                onError: _ => _skippedFolders++))
            {
                token.ThrowIfCancellationRequested();
                if (NeedsRender(file)) _queue.Enqueue(file);
            }
        }

        private void Prioritize(CancellationToken token)
        {
            var snapshot = Interlocked.Exchange(ref _priority, null);
            if (snapshot == null) return;
            foreach (string file in snapshot)
            {
                token.ThrowIfCancellationRequested();
                if (_priority != null) break;
                if (NeedsRender(file)) _queue.Enqueue(file);
            }
        }

        private async Task RunAsync()
        {
            string final = null;
            var token = _stop.Token;
            using var scanStop = CancellationTokenSource.CreateLinkedTokenSource(token);
            Task scan = Task.CompletedTask;
            IPreviewWorker client = null;
            bool restarted = false;
            var pressure = PreviewPressure.Normal;
            bool ready = false, waiting = false, announced = false;
            try
            {
                Report(UiLanguage.T("Vérification des aperçus HD…", "Checking HD previews…"));
                if (!Directory.Exists(_families))
                    throw new IOException(UiLanguage.T("Bibliothèque inaccessible.", "Library unavailable."));

                scan = Task.Run(() => Scan(scanStop.Token), scanStop.Token);
                while (true)
                {
                    token.ThrowIfCancellationRequested();
                    if (_paused)
                    {
                        await Task.Delay(250, token).ConfigureAwait(false);
                        continue;
                    }
                    Prioritize(token);
                    if (scan.IsCompleted) await scan.ConfigureAwait(false);
                    if (_queue.Count == 0)
                    {
                        if (scan.IsCompleted)
                        {
                            await scan.ConfigureAwait(false);
                            lock (_requestGate)
                            {
                                if (_queue.Count == 0)
                                {
                                    _finishing = true;
                                    break;
                                }
                            }
                            continue;
                        }
                        await Task.Delay(150, token).ConfigureAwait(false);
                        continue;
                    }

                    if (!_queue.TryTake(out string path)) continue;
                    var state = Assess(path);
                    if (state == PreviewState.Current || state == PreviewState.Protected)
                    {
                        // A colleague or a manual export may have published while we waited.
                        if (Available(path, state)) Report(null, path);
                        continue;
                    }

                    // A share can be slow. Re-evaluate the viewport if it changed while
                    // checking the file, including scrolling during a pause.
                    if (_paused || Volatile.Read(ref _priority) != null)
                    {
                        _queue.ReturnPending(path);
                        continue;
                    }
                    if (!RetryFailures && Failures.Deferred(path, DateTime.UtcNow))
                    {
                        _deferred++;
                        _lastDeferred = Path.GetFileNameWithoutExtension(path);
                        continue;
                    }
                    var load = Pressure(!ready);
                    if (load != PreviewPressure.Normal)
                    {
                        _queue.ReturnPending(path);
                        if (pressure != load)
                            Report(load == PreviewPressure.Memory
                                ? UiLanguage.T("HD en attente de mémoire disponible. Reprise automatique.", "HD waiting for free memory. Resumes automatically.")
                                : UiLanguage.T("HD en attente du processeur. Reprise automatique.", "HD waiting for CPU capacity. Resumes automatically."));
                        pressure = load;
                        await Task.Delay(2500, token).ConfigureAwait(false);
                        continue;
                    }
                    pressure = load;
                    if (!ready)
                    {
                        _queue.ReturnPending(path);
                        client ??= CreateWorker();
                        if (!client.TryAcquire())
                        {
                            if (!waiting)
                            {
                                waiting = true;
                                Report(UiLanguage.T("Dossier d’images occupé. Suivi des aperçus disponibles…",
                                    "Image folder in use. Watching for new previews…"));
                            }
                            await Task.Delay(1500, token).ConfigureAwait(false);
                            // The other session may use a different priority order.
                            // Refresh visible cards even when our first one is still pending.
                            foreach (string visible in _queue.VisiblePending())
                            {
                                token.ThrowIfCancellationRequested();
                                if (_paused || Volatile.Read(ref _priority) != null) break;
                                if (Available(visible, Assess(visible)) && _queue.RemovePending(visible))
                                    Report(null, visible);
                            }
                            continue;
                        }
                        // Recheck after acquiring the folder. The other writer may
                        // have completed the last outstanding job just before exit.
                        if (waiting && !NeedsRender(path)) continue;
                        if (!announced && BeforeLaunch != null)
                        {
                            await BeforeLaunch(token).ConfigureAwait(false);
                            BeforeLaunch = null;
                            token.ThrowIfCancellationRequested();
                            announced = true;
                            // Le dossier peut avoir changé pendant le compte à rebours.
                            // Réévaluer les photos et la priorité des familles visibles.
                            continue;
                        }
                        if (_paused) continue;
                        Report(UiLanguage.T("Aperçus HD · Laissez la deuxième fenêtre Revit ouverte. Démarrage…",
                            "HD previews · Leave the second Revit window open. Starting…"));
                        Launched = true;
                        await client.StartAsync(token).ConfigureAwait(false);
                        ready = true;
                        // Startup can take a while. Select the next card only after the handshake.
                        continue;
                    }
                    string name = Path.GetFileNameWithoutExtension(path);
                    if (scan.IsCompleted) _total = _completed + _queue.Count + 1;
                    string step = _total > 0 ? $"{_completed + 1}/{_total}" : $"{_completed + 1}";
                    int minutes = _timing.Minutes(_total - _completed);
                    string eta = minutes == 1 ? UiLanguage.T(" · ≈ 1 min restante", " · ≈ 1 min left")
                        : minutes > 1 ? UiLanguage.T($" · ≈ {minutes} min restantes", $" · ≈ {minutes} min left") : "";
                    Report(UiLanguage.T($"HD · {step}{eta} · {name} · Laissez Revit HD ouvert",
                        $"HD · {step}{eta} · {name} · Leave Revit HD open"));
                    string stamp = null;
                    try { stamp = PreviewRefresh.Stamp(path); }
                    catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
                    {
                        _failed++;
                        _completed++;
                        _lastError = name + " — " + ex.Message;
                        continue;
                    }

                    var elapsed = Stopwatch.StartNew();
                    string result;
                    try
                    {
                        result = await client.RenderAsync(path, token).ConfigureAwait(false);
                    }
                    catch (PreviewInterruption ex)
                    {
                        token.ThrowIfCancellationRequested();
                        if (ex.InFlight)
                        {
                            Failures.Remember(path, stamp, DateTime.UtcNow);
                            _lastError = name + " — " + ex.Message;
                            _completed++;
                        }
                        else _queue.ReturnPending(path);
                        if (!ex.Exited || restarted)
                            throw new InvalidOperationException(name + " — " + ex.Message, ex);
                        if (ex.InFlight) _failed++;
                        client.Dispose();
                        client = null;
                        ready = false;
                        restarted = true;
                        if (_queue.Count != 0 || !scan.IsCompleted)
                        {
                            Report(UiLanguage.T($"HD interrompu sur {name}. Nouvelle session dans 10 s.",
                                $"HD interrupted on {name}. Restarting in 10 s."));
                            await Task.Delay(10000, token).ConfigureAwait(false);
                        }
                        continue;
                    }
                    _completed++;
                    if (result == PreviewWorkerFiles.Written)
                    {
                        _timing.Add(elapsed.Elapsed);
                        Failures.Clear(path);
                        _written++;
                        Report(null, path);
                    }
                    else if (result == PreviewWorkerFiles.Skipped)
                    {
                        if (Available(path, Assess(path))) Report(null, path);
                    }
                    else
                    {
                        _failed++;
                        Failures.Remember(path, stamp, DateTime.UtcNow);
                        _lastError = name + " — " + result;
                        Debug.WriteLine(_lastError);
                    }
                }
                final = _written switch
                {
                    0 when _failed == 0 => UiLanguage.T("Aucun aperçu HD à générer.", "No HD previews needed."),
                    0 => UiLanguage.T("Aucun aperçu HD créé.", "No HD previews created."),
                    1 => UiLanguage.T("1 aperçu HD créé.", "1 HD preview created."),
                    _ => UiLanguage.T($"{_written} aperçus HD créés.", $"{_written} HD previews created.")
                };
                if (_failed > 0) final += UiLanguage.T($" {_failed} en échec. ", $" {_failed} failed. ") + _lastError;
                if (_deferred > 0)
                {
                    _failed += _deferred;
                    final += UiLanguage.T($" {_deferred} en attente après échec (24 h maximum). Dernier échec sur {_lastDeferred}.",
                        $" {_deferred} deferred after failure (up to 24 h). Last failure on {_lastDeferred}.");
                }
                if (_skippedFolders > 0)
                {
                    _failed += _skippedFolders;
                    final += UiLanguage.T(" Certains dossiers sont inaccessibles.", " Some folders are unavailable.");
                }
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { }
            catch (Exception ex)
            {
                _failed++;
                final = UiLanguage.T("Aperçus HD interrompus. ", "HD previews stopped. ") + ex.Message;
            }
            finally
            {
                lock (_requestGate) _finishing = true;
                scanStop.Cancel();
                client?.Dispose();
                if (final != null) Report(final, finished: true);
                try { await scan.ConfigureAwait(false); }
                catch (Exception ex) { Debug.WriteLine(ex); }
            }
        }
    }
}
