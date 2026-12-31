using BIMaestro.Localization;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;

namespace Famille
{
    public partial class FamilyBrowserWindow
    {
        private const string AutoPreviewKey = "AutoPreviewHD=";
        private bool _autoPreviewEnabled = true;
        private bool _autoPreviewPaused;
        private bool _resumeAutoAfterManual;
        // One interactive browser per Revit process. The session can outlive that
        // window, but must never keep it alive via a delegate during background work.
        private static AutoPreviewSession _runningPreviews;
        private AutoPreviewSession _autoPreviewSession;

        internal static void ShutdownPreviews()
        {
            Interlocked.Exchange(ref _runningPreviews, null)?.Dispose();
        }

        private void ClosePreviewWindow()
        {
            var session = _autoPreviewSession;
            if (session != null && session.Launched && !_autoPreviewPaused)
            {
                _autoPreviewSession = null;
                session.SetReporter(null);
                session.SetVisible(Array.Empty<string>());
            }
            StopAutoPreviews();
        }
        private string _lastPreviewMessage;
        private readonly HashSet<FrameworkElement> _previewCards = new();
        private DispatcherTimer _visiblePreviewTimer;

        private async void PrepareAngleMenu(ContextMenu parent, MenuItem menu, FamilyItem item)
        {
            if (_tutorialCatalogActive || !_autoPreviewEnabled || _isGeneratingPreviews || !item.HasCatalogImage) return;
            string source = familiesFolder, target = imagesFolder;
            PreviewAngle? current;
            try
            {
                current = await Task.Run<PreviewAngle?>(() =>
                {
                    var relative = PreviewWorkerFiles.Relative(PreviewWorkerFiles.RootPath(source), item.Path);
                    if (relative == null) return null;
                    string png = Path.Combine(target, Path.ChangeExtension(relative, ".png"));
                    if (PreviewRefresh.Assess(item.Path, png, source, target) != PreviewState.Current) return null;
                    return PreviewRefresh.ReadAngle(item.Path, png);
                });
            }
            catch (Exception ex) { Debug.WriteLine(ex); return; }

            // Une carte peut être réutilisée pendant la lecture du dossier réseau.
            if (IsClosed || !current.HasValue || source != familiesFolder || target != imagesFolder ||
                !parent.Items.Contains(menu) || _isGeneratingPreviews || !_autoPreviewEnabled) return;
            AddCardDivider(menu);
            void Choice(PreviewAngle angle, string label, string icon)
            {
                var choice = AddCardAction(menu, item, label, icon, (s, e) =>
                {
                    if (current != angle) ChangePreviewAngle(item.Path, angle);
                });
                choice.IsChecked = current == angle;
            }

            Choice(PreviewAngle.Auto, UiLanguage.T("Angle automatique", "Automatic angle"),
                "M2,15 L12,5 M10,3 L14,7 M4,2 V6 M2,4 H6 M13,11 V15 M11,13 H15");
            Choice(PreviewAngle.Saved, UiLanguage.T("Vue 3D du fichier", "Saved 3D view"),
                "M2,5 L9,1.5 L16,5 V13 L9,16.5 L2,13 Z M2,5 L9,9 L16,5 M9,9 V16");
            Choice(PreviewAngle.Standard, UiLanguage.T("Vue standard", "Standard view"),
                "M2,5 H16 V15 H2 Z M6,5 L7,3 H11 L12,5 M12,10 A3,3 0 1 1 6,10 A3,3 0 1 1 12,10");
            const string rotate = "M3,7 A6.4,6.4 0 1 1 3,12 M3,2 V7 H8";
            Choice(PreviewAngle.Turn90, UiLanguage.T("Standard + 90°", "Standard + 90°"), rotate);
            Choice(PreviewAngle.Turn180, UiLanguage.T("Standard + 180°", "Standard + 180°"), rotate);
            Choice(PreviewAngle.Turn270, UiLanguage.T("Standard + 270°", "Standard + 270°"), rotate);
        }

        private async void ChangePreviewAngle(string file, PreviewAngle angle)
        {
            string source = familiesFolder, target = imagesFolder;
            try
            {
                var relative = PreviewWorkerFiles.Relative(PreviewWorkerFiles.RootPath(source), file);
                if (relative == null) return;
                var png = Path.Combine(target, Path.ChangeExtension(relative, ".png"));
                bool queued = await System.Threading.Tasks.Task.Run(() =>
                    PreviewRefresh.RequestAngle(file, png, source, target, angle));
                if (IsClosed || source != familiesFolder || target != imagesFolder) return;
                if (!queued)
                {
                    MessageBox.Show(this, UiLanguage.T(
                        "L’angle s’applique aux aperçus HD déjà générés et à jour. Les photos personnalisées restent protégées.",
                        "Angles apply to current generated HD previews. Custom images are protected."));
                    return;
                }
                if (_autoPreviewSession?.TryRequest(file) != true) StartAutoPreviews();
            }
            catch (Exception ex)
            {
                if (!IsClosed) MessageBox.Show(this, ex.Message, "BIMaestro HD");
            }
        }

        private DispatcherTimer _launchTimer;
        private TaskCompletionSource<bool> _launchDecision;

        // Attendre que le navigateur ait réellement présenté le bandeau. Aucun
        // appel à Revit depuis la tâche d'indexation, aucune boîte de dialogue.
        private async Task AnnouncePreviewLaunch(AutoPreviewSession session, CancellationToken token)
        {
            var decision = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            using (token.Register(() => decision.TrySetCanceled()))
            {
                await Dispatcher.InvokeAsync(() =>
                {
                    if (token.IsCancellationRequested || IsClosed || session != _autoPreviewSession)
                    {
                        decision.TrySetCanceled();
                        return;
                    }
                    _launchDecision = decision;
                    int seconds = 10;
                    void DisplayCountdown() => PreviewLaunchTitle.Text = UiLanguage.T(
                        $"Aperçus HD · Une deuxième fenêtre Revit va s’ouvrir dans {seconds} s",
                        $"HD previews · A second Revit window will open in {seconds} s");
                    DisplayCountdown();
                    PreviewLaunchHelp.Text = UiLanguage.T(
                        "Laissez Revit HD ouvert. Le rendu continue si vous fermez le navigateur. En cas de plantage, une relance est possible.",
                        "Leave Revit HD open. Rendering continues when you close the browser. The worker may restart once after a crash.");
                    PreviewLaunchNow.Content = UiLanguage.T("Démarrer", "Start now");
                    PreviewLaunchLater.Content = UiLanguage.T("Plus tard", "Later");
                    AutoPreviewPanel.Visibility = Visibility.Collapsed;
                    PreviewLaunchBanner.Visibility = Visibility.Visible;
                    var elapsed = Stopwatch.StartNew();
                    _launchTimer = new DispatcherTimer(DispatcherPriority.Input) { Interval = TimeSpan.FromMilliseconds(250) };
                    _launchTimer.Tick += (s, e) =>
                    {
                        if (_launchDecision != decision) return;
                        if (!IsVisible || WindowState == WindowState.Minimized) { elapsed.Stop(); return; }
                        elapsed.Start();
                        int remaining = 10 - (int)elapsed.Elapsed.TotalSeconds;
                        if (remaining <= 0) StartPreviewWorker();
                        else if (remaining != seconds) { seconds = remaining; DisplayCountdown(); }
                    };
                    _launchTimer.Start();
                }, DispatcherPriority.Background, token);
                await decision.Task.ConfigureAwait(false);
            }
        }

        private void HideLaunchNotice()
        {
            _launchTimer?.Stop();
            _launchTimer = null;
            _launchDecision = null;
            PreviewLaunchBanner.Visibility = Visibility.Collapsed;
        }

        private void PreviewLaunchNow_Click(object sender, RoutedEventArgs e) => StartPreviewWorker();

        private void StartPreviewWorker()
        {
            var decision = _launchDecision;
            if (decision == null) return;
            HideLaunchNotice();
            AutoPreviewPanel.Visibility = Visibility.Visible;
            _lastPreviewMessage = UiLanguage.T("Ouverture de la deuxième fenêtre Revit…", "Opening the second Revit window…");
            DisplayAutoPreviewProgress();
            decision.TrySetResult(true);
        }

        private void PreviewLaunchLater_Click(object sender, RoutedEventArgs e)
        {
            if (_launchDecision == null) return;
            StopAutoPreviews();
            _autoPreviewPaused = true;
            AutoPreviewPanel.Visibility = Visibility.Visible;
            AutoPreviewPauseButton.Visibility = Visibility.Visible;
            AutoPreviewPauseButton.Content = UiLanguage.T("Reprendre", "Resume");
            AutoPreviewMessage.Text = UiLanguage.T("Aperçus HD reportés. Aucune fenêtre ouverte.",
                "HD previews postponed. No window opened.");
        }

        private void StartAutoPreviews() => ConnectAutoPreviews(false);

        private void ConnectAutoPreviews(bool retryFailures)
        {
            if (IsClosed || !IsLoaded) return;
            StopAutoPreviews();
            AutoPreviewCheckBox.IsChecked = _autoPreviewEnabled;
            AutoPreviewCheckBox.IsEnabled = !_tutorialCatalogActive && !_isGeneratingPreviews;
            AutoPreviewCheckBox.Content = UiLanguage.T(
                "Générer les aperçus HD automatiquement",
                "Generate HD previews automatically");
            AutoPreviewHint.Text = UiLanguage.T(
                "Une seconde fenêtre Revit traite les familles visibles en priorité et préserve vos photos. Vous pouvez fermer le navigateur pendant le rendu. Laissez les deux fenêtres Revit ouvertes.",
                "A second Revit window prioritizes visible families and preserves your photos. You can close the browser during rendering. Keep both Revit windows open.");
            if (!_autoPreviewEnabled || _tutorialCatalogActive || _isGeneratingPreviews ||
                FamilyBrowserCommand.uiapp == null || string.IsNullOrWhiteSpace(familiesFolder) ||
                string.IsNullOrWhiteSpace(imagesFolder)) return;

            AutoPreviewPanel.Visibility = Visibility.Visible;
            AutoPreviewPauseButton.Visibility = Visibility.Visible;
            _lastPreviewMessage = UiLanguage.T("Vérification des aperçus HD…", "Checking HD previews…");
            try
            {
                var session = Volatile.Read(ref _runningPreviews);
                if (session != null && (session.Completion.IsCompleted || !session.Matches(familiesFolder, imagesFolder)))
                {
                    ShutdownPreviews();
                    session = null;
                }
                bool resume = session != null;
                if (!resume)
                {
                    session = new AutoPreviewSession(familiesFolder, imagesFolder, null) { RetryFailures = retryFailures };
                    session.BeforeLaunch = token => AnnouncePreviewLaunch(session, token);
                }
                _autoPreviewSession = session;
                session.SetReporter(status =>
                {
                    if (Dispatcher.HasShutdownStarted) return;
                    Dispatcher.BeginInvoke(DispatcherPriority.Input, new Action(() =>
                    {
                        if (!IsClosed && ReferenceEquals(session, _autoPreviewSession))
                            ApplyAutoPreviewStatus(status);
                    }));
                });
                DisplayAutoPreviewProgress();
                if (_autoPreviewPaused) session.SetPaused(true);
                if (!resume)
                {
                    Volatile.Write(ref _runningPreviews, session);
                    session.Start();
                    _ = session.Completion.ContinueWith(static (_, owner) =>
                        Interlocked.CompareExchange(ref _runningPreviews, null, (AutoPreviewSession)owner),
                        session, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
                }
                QueueVisiblePreviews();
            }
            catch (Exception ex)
            {
                StopAutoPreviews();
                ShowAutoPreviewIssue(ex.Message);
            }
        }

        private void StopAutoPreviews()
        {
            _visiblePreviewTimer?.Stop();
            var old = _autoPreviewSession;
            _autoPreviewSession = null;
            if (old != null)
            {
                Interlocked.CompareExchange(ref _runningPreviews, null, old);
                old.SetReporter(null);
                old.Dispose();
            }
            HideLaunchNotice();
            AutoPreviewActivity.Value = 0;
            AutoPreviewActivity.Visibility = Visibility.Collapsed;
            AutoPreviewPanel.Visibility = Visibility.Collapsed;
        }

        private void ApplyAutoPreviewStatus(AutoPreviewStatus status)
        {
            if (!string.IsNullOrWhiteSpace(status.PublishedPath))
                RefreshPublishedPreview(status.PublishedPath);
            if (!string.IsNullOrWhiteSpace(status.Message)) _lastPreviewMessage = status.Message;
            if (!status.Finished)
            {
                if (status.Total > 0)
                {
                    AutoPreviewActivity.Maximum = status.Total;
                    AutoPreviewActivity.Value = status.Completed;
                    AutoPreviewActivity.Visibility = Visibility.Visible;
                }
                DisplayAutoPreviewProgress();
                return;
            }

            StopAutoPreviews();
            _autoPreviewPaused = false;
            if (status.Failed > 0)
                ShowAutoPreviewIssue(_lastPreviewMessage);
            else
            {
                AutoPreviewPanel.Visibility = Visibility.Visible;
                AutoPreviewMessage.Text = _lastPreviewMessage;
                AutoPreviewPauseButton.Visibility = Visibility.Collapsed;
            }
        }

        private void ShowAutoPreviewIssue(string message)
        {
            AutoPreviewPanel.Visibility = Visibility.Visible;
            AutoPreviewPauseButton.Visibility = Visibility.Visible;
            AutoPreviewPauseButton.Content = UiLanguage.T("Réessayer", "Retry");
            AutoPreviewMessage.Text = message;
        }

        private void DisplayAutoPreviewProgress()
        {
            AutoPreviewPauseButton.Content = _autoPreviewPaused
                ? UiLanguage.T("Reprendre", "Resume")
                : UiLanguage.T("Pause", "Pause");
            AutoPreviewMessage.Text = _autoPreviewPaused
                ? UiLanguage.T("En pause après la famille en cours.", "Paused after the current family.")
                : _lastPreviewMessage;
        }

        private void AutoPreviewPause_Click(object sender, RoutedEventArgs e)
        {
            if (_autoPreviewSession == null)
            {
                bool retry = !_autoPreviewPaused;
                _autoPreviewPaused = false;
                ConnectAutoPreviews(retry);
                return;
            }
            _autoPreviewPaused = !_autoPreviewPaused;
            if (!_autoPreviewPaused) _autoPreviewSession.SetVisible(CaptureVisiblePreviewPaths());
            _autoPreviewSession.SetPaused(_autoPreviewPaused);
            DisplayAutoPreviewProgress();
        }

        private void AutoPreviewCheckBox_Click(object sender, RoutedEventArgs e)
        {
            if (_tutorialCatalogActive || _isGeneratingPreviews) return;
            _autoPreviewEnabled = AutoPreviewCheckBox.IsChecked == true;
            _autoPreviewPaused = false;
            StartAutoPreviews();
            try
            {
                // This switch takes effect immediately without saving unrelated edits.
                var existing = File.Exists(configFile) ? File.ReadAllLines(configFile) : Array.Empty<string>();
                File.WriteAllLines(configFile, existing.Where(line =>
                    !line.StartsWith(AutoPreviewKey, StringComparison.OrdinalIgnoreCase))
                    .Concat(new[] { AutoPreviewKey + _autoPreviewEnabled }));
            }
            catch (Exception ex)
            {
                Debug.WriteLine(ex);
                AutoPreviewHint.Text = UiLanguage.T(
                    "Réglage appliqué pour cette fenêtre. Impossible d’enregistrer la préférence.",
                    "Applied to this window. The preference could not be saved.");
            }
        }

        // A loaded tile can be far below the fold. Use its rendered rectangle, even
        // for nested groups, and throttle geometry checks during continuous scrolling.
        private void PreviewCard_Loaded(object sender, RoutedEventArgs e)
        {
            if (sender is FrameworkElement card && _previewCards.Add(card)) QueueVisiblePreviews();
        }

        private void PreviewCard_Unloaded(object sender, RoutedEventArgs e)
        {
            if (sender is FrameworkElement card && _previewCards.Remove(card)) QueueVisiblePreviews();
        }

        private void PreviewViewport_ScrollChanged(object sender, ScrollChangedEventArgs e) => QueueVisiblePreviews();

        private void QueueVisiblePreviews()
        {
            if (_autoPreviewSession == null || _visiblePreviewTimer?.IsEnabled == true) return;
            if (_visiblePreviewTimer == null)
            {
                _visiblePreviewTimer = new DispatcherTimer(DispatcherPriority.Input, Dispatcher)
                {
                    Interval = TimeSpan.FromMilliseconds(120)
                };
                _visiblePreviewTimer.Tick += (s, e) =>
                {
                    _visiblePreviewTimer.Stop();
                    _autoPreviewSession?.SetVisible(CaptureVisiblePreviewPaths());
                };
            }
            _visiblePreviewTimer.Start();
        }

        private string[] CaptureVisiblePreviewPaths()
        {
            var scroll = FoldersTabItem.IsSelected ? ItemsScroll :
                FavoritesTabItem.IsSelected ? CollectionScroll : AiTabItem.IsSelected ? AiPreviewScroll : null;
            if (scroll?.IsVisible != true || WindowState == WindowState.Minimized)
                return Array.Empty<string>();
            var viewport = scroll.Template?.FindName("PART_ScrollContentPresenter", scroll) as FrameworkElement ?? scroll;
            var bounds = new Rect(viewport.RenderSize);
            var visible = new List<(FamilyItem Item, Rect Rect)>();
            foreach (var card in _previewCards)
            {
                if (!card.IsVisible || card.DataContext is not FamilyItem item ||
                    item.IsBackNavigation || item.IsScrollTopNavigation || !viewport.IsAncestorOf(card)) continue;
                var box = card.TransformToAncestor(viewport).TransformBounds(new Rect(card.RenderSize));
                box.Intersect(bounds);
                if (box.Width > 0 && box.Height > 0) visible.Add((item, box));
            }

            return visible.OrderBy(v => v.Item.IsFolder).ThenBy(v => v.Rect.Top).ThenBy(v => v.Rect.Left)
                .SelectMany(v => v.Item.IsFolder ? GetFolderPreviewFamilyPaths(v.Item, 4) : new[] { v.Item.Path })
                .Where(path => !string.IsNullOrWhiteSpace(path))
                .Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        }

        private void RefreshPublishedPreview(string familyPath)
        {
            _index?.MarkPreviewPublished(familyPath);
            var items = displayedFamilies.Concat(allFamilies).Concat(CollectionListView.Items.OfType<FamilyItem>())
                .Concat(_aiAllItems);
            foreach (var item in items.Where(i => i.LoadingIcon || i.Icon != null || i.HasFolderPreview).Distinct())
            {
                if (item.IsBackNavigation || item.IsScrollTopNavigation) continue;
                if (!item.IsFolder)
                {
                    if (string.Equals(item.Path, familyPath, StringComparison.OrdinalIgnoreCase))
                        LoadThumbnailForFamilyItem(item, refresh: true);
                }
                else if (GetFolderPreviewFamilyPaths(item, 4).Contains(familyPath, StringComparer.OrdinalIgnoreCase))
                    LoadFolderPreviewForItem(item, refresh: true);
            }
        }

        private void CompletePreviewLoad(FamilyItem item, int version)
        {
            if (version != _visualVersion || IsClosed) return;
            item.LoadingIcon = false;
            // A publication can arrive while a native thumbnail is still decoding.
            if (!item.ReloadIconPending) return;
            item.ReloadIconPending = false;
            if (item.IsFolder) LoadFolderPreviewForItem(item, refresh: true);
            else LoadThumbnailForFamilyItem(item, refresh: true);
        }
    }
}
