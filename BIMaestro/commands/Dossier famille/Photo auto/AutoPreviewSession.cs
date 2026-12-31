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
        private readonly Action<AutoPreviewStatus> _report;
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
            _report?.Invoke(new AutoPreviewStatus
            {
                Message = message, PublishedPath = file, Finished = finished, Written = _written, Failed = _failed,
                Completed = _completed, Total = _total
            });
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
            PreviewWorkerClient client = null;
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
                    if (!ready)
                    {
                        _queue.ReturnPending(path);
                        client ??= new PreviewWorkerClient(_families, _images);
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
                            token.ThrowIfCancellationRequested();
                            announced = true;
                            // Le dossier peut avoir changé pendant le compte à rebours.
                            // Réévaluer les photos et la priorité des familles visibles.
                            continue;
                        }
                        if (_paused) continue;
                        Report(UiLanguage.T("Aperçus HD · Laissez la deuxième fenêtre Revit ouverte. Démarrage…",
                            "HD previews · Leave the second Revit window open. Starting…"));
                        await client.StartAsync(token).ConfigureAwait(false);
                        ready = true;
                        // Startup can take a while. Select the next card only after the handshake.
                        continue;
                    }
                    string name = Path.GetFileNameWithoutExtension(path);
                    if (scan.IsCompleted) _total = _completed + _queue.Count + 1;
                    string step = _total > 0 ? $"{_completed + 1}/{_total}" : $"{_completed + 1}";
                    Report(UiLanguage.T($"HD · {step} · Laissez la deuxième fenêtre Revit ouverte · {name}",
                        $"HD · {step} · Leave the second Revit window open · {name}"));
                    string result = await client.RenderAsync(path, token).ConfigureAwait(false);
                    _completed++;
                    if (result == PreviewWorkerFiles.Written)
                    {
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
