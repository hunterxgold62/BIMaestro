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
        private AutoPreviewSession _autoPreviewSession;
        private string _lastPreviewMessage;
        private readonly HashSet<FrameworkElement> _previewCards = new();
        private DispatcherTimer _visiblePreviewTimer;

        private void PrepareAngleMenu(MenuItem menu, FamilyItem item, bool multiple)
        {
            menu.Items.Clear();
            if (item == null || item.IsFolder || item.IsBackNavigation || multiple ||
                _tutorialCatalogActive || !_autoPreviewEnabled || _isGeneratingPreviews)
            {
                menu.Visibility = Visibility.Collapsed;
                return;
            }

            menu.Visibility = Visibility.Visible;
            menu.Header = UiLanguage.T("Angle de l’aperçu HD", "HD preview angle");
            void Choice(PreviewAngle angle, string label)
            {
                var choice = new MenuItem { Header = label };
                choice.Click += (s, e) => ChangePreviewAngle(item.Path, angle);
                menu.Items.Add(choice);
            }
            Choice(PreviewAngle.Auto, UiLanguage.T("Automatique", "Automatic"));
            Choice(PreviewAngle.Saved, UiLanguage.T("Vue 3D du fichier", "Saved 3D view"));
            Choice(PreviewAngle.Standard, UiLanguage.T("Vue standard", "Standard view"));
            Choice(PreviewAngle.Turn90, UiLanguage.T("Standard + 90°", "Standard + 90°"));
            Choice(PreviewAngle.Turn180, UiLanguage.T("Standard + 180°", "Standard + 180°"));
            Choice(PreviewAngle.Turn270, UiLanguage.T("Standard + 270°", "Standard + 270°"));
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
                        "BIMaestro va la réduire pour créer les images. Laissez-la ouverte, elle se fermera à la fin.",
                        "BIMaestro will minimize it to render the images. Leave it open. It will close when finished.");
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

        private void StartAutoPreviews()
        {
            if (IsClosed || !IsLoaded) return;
            StopAutoPreviews();
            AutoPreviewCheckBox.IsChecked = _autoPreviewEnabled;
            AutoPreviewCheckBox.IsEnabled = !_tutorialCatalogActive && !_isGeneratingPreviews;
            AutoPreviewCheckBox.Content = UiLanguage.T(
                "Générer les aperçus HD automatiquement à la connexion de la bibliothèque",
                "Generate HD previews automatically when connecting the library");
            AutoPreviewHint.Text = UiLanguage.T(
                "Si nécessaire, une deuxième fenêtre Revit s’ouvre après un avertissement. Laissez-la ouverte pendant le rendu. Les familles visibles sont prioritaires et vos photos restent protégées.",
                "If needed, a second Revit window opens after a notice. Leave it open during rendering. Visible families are processed first and your photos are protected.");
            if (!_autoPreviewEnabled || _tutorialCatalogActive || _isGeneratingPreviews ||
                FamilyBrowserCommand.uiapp == null || string.IsNullOrWhiteSpace(familiesFolder) ||
                string.IsNullOrWhiteSpace(imagesFolder)) return;

            AutoPreviewPanel.Visibility = Visibility.Visible;
            AutoPreviewPauseButton.Visibility = Visibility.Visible;
            _lastPreviewMessage = UiLanguage.T("Vérification des aperçus HD…", "Checking HD previews…");
            try
            {
                AutoPreviewSession session = null;
                session = new AutoPreviewSession(familiesFolder, imagesFolder, status =>
                {
                    if (Dispatcher.HasShutdownStarted) return;
                    Dispatcher.BeginInvoke(DispatcherPriority.Input, new Action(() =>
                    {
                        if (!IsClosed && ReferenceEquals(session, _autoPreviewSession))
                            ApplyAutoPreviewStatus(status);
                    }));
                });
                session.BeforeLaunch = token => AnnouncePreviewLaunch(session, token);
                _autoPreviewSession = session;
                DisplayAutoPreviewProgress();
                if (_autoPreviewPaused) session.SetPaused(true);
                session.Start();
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
            old?.Dispose();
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
                _autoPreviewPaused = false;
                StartAutoPreviews();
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
