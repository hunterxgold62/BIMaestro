using BIMaestro.Codex;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;

namespace Famille
{
    // Famille de l'onglet IA : demande d'origine et pastille « nouvelle ».
    public class AiFamilyItem : FamilyItem
    {
        public string AiPrompt { get; set; }
        public string AiSummary { get; set; }
        public string AiDateText { get; set; }
        public string AiTooltip =>
            string.IsNullOrWhiteSpace(AiPrompt)
                ? Name + "\nCréée avec Famille IA · double-clic pour charger"
                : "Demande : " + AiPrompt + (string.IsNullOrWhiteSpace(AiSummary) ? "" : "\n\n" + AiSummary) + "\n\nDouble-clic pour charger";

        private bool _isAiUnseen;
        public bool IsAiUnseen
        {
            get => _isAiUnseen;
            set { if (_isAiUnseen != value) { _isAiUnseen = value; OnPropertyChanged(nameof(IsAiUnseen)); } }
        }
    }

    // Onglet IA du navigateur : toutes les familles créées par IA sur ce poste et
    // création rapide en arrière-plan (auto : Claude Opus 5.5, sinon Codex GPT-6.3-Astra ;
    // sans fenêtre ni éditeur de famille).
    public partial class FamilyBrowserWindow
    {
        private List<AiFamilyItem> _aiAllItems = new List<AiFamilyItem>();

        private void InitializeAiTab()
        {
            if (AiJobsList == null) return;
            AiJobsList.ItemsSource = QuickFamilyService.Jobs;
            QuickFamilyService.JobFinished += OnAiJobFinished;
            Closed += (_, __) => QuickFamilyService.JobFinished -= OnAiJobFinished;
            RefreshAiFamilies();
        }

        private void OnAiJobFinished(QuickFamilyJob job)
        {
            Dispatcher.BeginInvoke(new Action(() =>
            {
                RefreshAiFamilies();
                // The job switched to Codex while the chip still says Claude: test again.
                if (job.ModelId != null && job.ModelId != QuickFamilyService.Model && QuickFamilyService.LastStatus?.Chosen == QuickEngine.Claude)
                    _ = ProbeAiEnginesAsync();
            }));
        }

        private void RefreshAiFamilies()
        {
            if (AiFamiliesList == null) return;
            var items = new List<AiFamilyItem>();
            foreach (string path in QuickFamilyService.ListFamilies().Where(FamilyLibraryFiles.IsCandidate))
            {
                var basic = CreateFamilyItemFromPath(path);
                var (prompt, summary) = QuickFamilyService.ReadMetadata(path);
                DateTime created = File.GetCreationTime(path);
                items.Add(new AiFamilyItem
                {
                    Name = basic.Name, Path = basic.Path, NormalizedName = basic.NormalizedName,
                    FileSizeBytes = basic.FileSizeBytes, FileSizeText = basic.FileSizeText,
                    LastModifiedUtc = basic.LastModifiedUtc, HasCatalogImage = basic.HasCatalogImage,
                    DocumentationAvailable = basic.DocumentationAvailable,
                    AiPrompt = prompt, AiSummary = summary, AiDateText = FormatAiDate(created),
                    IsAiUnseen = QuickFamilyService.IsUnseen(path)
                });
            }
            _aiAllItems = items;
            ApplyAiFilter();
            // Families created before catalogue thumbnails existed get theirs from the saved
            // Revit preview, off the UI thread, before the usual thumbnail loading.
            foreach (var item in items)
            {
                var family = item;
                if (File.Exists(BIMaestro.Codex.CodexFamilyThumbnail.PathFor(family.Path))) { LoadThumbnailForFamilyItem(family); continue; }
                System.Threading.Tasks.Task.Run(() => BIMaestro.Codex.CodexFamilyThumbnail.Ensure(family.Path))
                    .ContinueWith(_ => Dispatcher.BeginInvoke(new Action(() => LoadThumbnailForFamilyItem(family))));
            }
            UpdateAiBadge();
        }

        private void ApplyAiFilter()
        {
            string filter = StripDiacritics(AiFilterBox?.Text ?? "").Trim().ToLowerInvariant();
            var visible = string.IsNullOrEmpty(filter)
                ? _aiAllItems
                : _aiAllItems.Where(i => (i.NormalizedName ?? "").Contains(filter) ||
                                         StripDiacritics(i.AiPrompt ?? "").ToLowerInvariant().Contains(filter)).ToList();
            AiFamiliesList.ItemsSource = visible;
            AiCountRun.Text = "· " + _aiAllItems.Count + (_aiAllItems.Count > 1 ? " sur ce PC" : " sur ce PC");
            AiEmptyText.Visibility = _aiAllItems.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        }

        private void UpdateAiBadge()
        {
            int unseen = _aiAllItems.Count(i => i.IsAiUnseen);
            AiBadge.Visibility = unseen > 0 ? Visibility.Visible : Visibility.Collapsed;
            AiBadgeText.Text = unseen > 9 ? "9+" : unseen.ToString();
        }

        private static string FormatAiDate(DateTime created)
        {
            var today = DateTime.Today;
            if (created.Date == today) return "aujourd'hui " + created.ToString("HH:mm");
            if (created.Date == today.AddDays(-1)) return "hier";
            return created.ToString(created.Year == today.Year ? "d MMM" : "d MMM yyyy", new System.Globalization.CultureInfo("fr-FR"));
        }

        // ── Moteur auto : Claude Opus 5.5, sinon Codex GPT-6.3-Astra ───────────────

        private bool _aiProbing;

        // Tested when the tab opens, then again after 5 min, never on every click.
        private void ProbeAiEnginesIfStale()
        {
            var last = QuickFamilyService.LastStatus;
            if (last != null && DateTime.UtcNow - QuickFamilyService.LastStatusUtc < TimeSpan.FromMinutes(5)) { ShowAiEngineStatus(last); return; }
            _ = ProbeAiEnginesAsync();
        }

        private async System.Threading.Tasks.Task ProbeAiEnginesAsync()
        {
            if (_aiProbing || AiModelChip == null) return;
            _aiProbing = true;
            AiTestButton.IsEnabled = false;
            AiModelChip.Text = "⚡ Auto · test de connexion Claude et Codex…";
            try { ShowAiEngineStatus(await QuickFamilyService.ProbeAsync()); }
            catch (Exception ex) { AiModelChip.Text = "⚠ Test de connexion impossible"; AiModelChipBorder.ToolTip = ex.Message; }
            finally { _aiProbing = false; AiTestButton.IsEnabled = true; }
        }

        private void ShowAiEngineStatus(QuickEngineStatus status)
        {
            if (AiModelChip == null || status == null) return;
            switch (status.Chosen)
            {
                case QuickEngine.Claude:
                    AiModelChip.Text = "⚡ Auto · Claude Opus 5.5 · medium · Web autorisé";
                    break;
                case QuickEngine.Codex:
                    AiModelChip.Text = "⚡ Auto · Codex " + (status.CodexLabel ?? "Astra") + " · " + status.CodexEffort + " · Web autorisé";
                    break;
                default:
                    AiModelChip.Text = "⚠ Auto · aucune IA connectée";
                    break;
            }
            AiModelChip.Foreground = status.Chosen == QuickEngine.None
                ? new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(0xB4, 0x23, 0x18))
                : AiModelChip.TryFindResource("Ai.AccentDark") as System.Windows.Media.Brush ?? System.Windows.Media.Brushes.DarkSlateBlue;
            AiModelChipBorder.ToolTip =
                "Auto : Claude Opus 5.5 en priorité, Codex si Claude n'est pas connecté ou indisponible.\n\n" +
                (status.ClaudeReady ? "✔ " : "✖ ") + status.ClaudeDetail + "\n" +
                (status.CodexReady ? "✔ " : "✖ ") + status.CodexDetail;
            AiCodexLoginButton.Visibility = status.CodexSignedIn ? Visibility.Collapsed : Visibility.Visible;
            AiCodexLoginButton.ToolTip = status.CodexInstalled
                ? "Se connecter à Codex avec le compte ChatGPT (aussi utilisé par Famille IA)"
                : "Codex n'est pas installé sur ce poste : installe l'application Codex, puis reviens ici.";
        }

        private void AiTestEngines_Click(object sender, RoutedEventArgs e) => _ = ProbeAiEnginesAsync();

        private async void AiCodexLogin_Click(object sender, RoutedEventArgs e)
        {
            AiCodexLoginButton.IsEnabled = false;
            try
            {
                await QuickFamilyService.StartCodexLoginAsync(succeeded => Dispatcher.BeginInvoke(new Action(() =>
                {
                    AiCodexLoginButton.IsEnabled = true;
                    AiCodexLoginButton.Content = "Connecter Codex";
                    if (succeeded) _ = ProbeAiEnginesAsync();
                    else { AiPromptError.Text = "Connexion Codex non terminée"; AiPromptError.Visibility = Visibility.Visible; }
                })));
                AiCodexLoginButton.Content = "Termine la connexion dans le navigateur…";
            }
            catch (Exception ex)
            {
                AiCodexLoginButton.IsEnabled = true;
                MessageBox.Show(this, ex.Message, "Connecter Codex", MessageBoxButton.OK, MessageBoxImage.Warning);
            }
        }

        // ── Saisie rapide ──────────────────────────────────────────────────────────

        private void AiPromptBox_TextChanged(object sender, TextChangedEventArgs e)
        {
            AiPromptPlaceholder.Visibility = string.IsNullOrEmpty(AiPromptBox.Text) ? Visibility.Visible : Visibility.Collapsed;
            AiPromptError.Visibility = Visibility.Collapsed;
        }

        private void AiPromptBox_PreviewKeyDown(object sender, KeyEventArgs e)
        {
            if (e.Key == Key.Enter && (Keyboard.Modifiers & ModifierKeys.Control) != 0)
            {
                e.Handled = true;
                StartAiCreation();
            }
        }

        private void AiCreate_Click(object sender, RoutedEventArgs e) => StartAiCreation();

        private void StartAiCreation()
        {
            string prompt = AiPromptBox.Text?.Trim();
            if (string.IsNullOrEmpty(prompt))
            {
                AiPromptError.Text = "Écris d'abord ta demande";
                AiPromptError.Visibility = Visibility.Visible;
                AiPromptBox.Focus();
                return;
            }
            try
            {
                QuickFamilyService.Start(prompt);
                AiPromptBox.Clear();
            }
            catch (Exception ex)
            {
                AiPromptError.Text = ex.Message;
                AiPromptError.Visibility = Visibility.Visible;
            }
        }

        // ── Cartes de création ────────────────────────────────────────────────────

        private static QuickFamilyJob JobOf(object sender) => (sender as FrameworkElement)?.DataContext as QuickFamilyJob;

        private void AiJobLoad_Click(object sender, RoutedEventArgs e)
        {
            var job = JobOf(sender);
            if (job?.ResultPath == null) return;
            LoadAiFamily(job.ResultPath);
        }

        private void AiJobRetry_Click(object sender, RoutedEventArgs e)
        {
            var job = JobOf(sender);
            if (job == null) return;
            QuickFamilyService.Dismiss(job);
            try { QuickFamilyService.Start(job.Prompt); }
            catch (Exception ex) { AiPromptError.Text = ex.Message; AiPromptError.Visibility = Visibility.Visible; }
        }

        private void AiJobCancel_Click(object sender, RoutedEventArgs e) => QuickFamilyService.Cancel(JobOf(sender));

        private void AiJobDismiss_Click(object sender, RoutedEventArgs e) => QuickFamilyService.Dismiss(JobOf(sender));

        // ── Bibliothèque IA ───────────────────────────────────────────────────────

        private static AiFamilyItem AiItemOf(object sender) => (sender as FrameworkElement)?.DataContext as AiFamilyItem;

        private void AiFamilyItem_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
        {
            if (e.ClickCount != 2) return;
            var item = AiItemOf(sender);
            if (item != null) { e.Handled = true; LoadAiFamily(item.Path); }
        }

        private void AiFamilyLoad_Click(object sender, RoutedEventArgs e)
        {
            var item = AiItemOf(sender);
            if (item != null) LoadAiFamily(item.Path);
        }

        private void AiFamilyOpen_Click(object sender, RoutedEventArgs e)
        {
            var item = AiItemOf(sender);
            if (item == null) return;
            OpenFamilyFile_Click(sender, e);
            MarkAiSeen(item.Path);
        }

        private void AiFamilyReveal_Click(object sender, RoutedEventArgs e)
        {
            var item = AiItemOf(sender);
            if (item == null || !File.Exists(item.Path)) return;
            try { Process.Start(new ProcessStartInfo("explorer.exe", "/select,\"" + item.Path + "\"") { UseShellExecute = false }); }
            catch (Exception ex) { MessageBox.Show(this, ex.Message, "Onglet IA", MessageBoxButton.OK, MessageBoxImage.Warning); }
        }

        private void AiFamilyAddToCollection_Click(object sender, RoutedEventArgs e) => AddToActiveCollection_Click(sender, e);

        private void AiFamilyCopyPrompt_Click(object sender, RoutedEventArgs e)
        {
            var item = AiItemOf(sender);
            if (item == null) return;
            try { Clipboard.SetText(string.IsNullOrWhiteSpace(item.AiPrompt) ? item.Name : item.AiPrompt); }
            catch (Exception) { /* Presse-papiers occupé : sans conséquence. */ }
        }

        private void AiRefresh_Click(object sender, RoutedEventArgs e) => RefreshAiFamilies();

        private void AiFilterBox_TextChanged(object sender, TextChangedEventArgs e)
        {
            if (AiFilterPlaceholder != null)
                AiFilterPlaceholder.Visibility = string.IsNullOrEmpty(AiFilterBox.Text) ? Visibility.Visible : Visibility.Collapsed;
            if (AiFamiliesList != null) ApplyAiFilter();
        }

        private void LoadAiFamily(string path)
        {
            if (string.IsNullOrEmpty(path) || !File.Exists(path))
            {
                MessageBox.Show(this, "Le fichier de cette famille est introuvable.", "Onglet IA", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }
            var document = FamilyBrowserCommand.uiapp?.ActiveUIDocument?.Document;
            if (document == null || document.IsFamilyDocument)
            {
                MessageBox.Show(this, "Ouvre un projet Revit pour y charger la famille.", "Onglet IA", MessageBoxButton.OK, MessageBoxImage.Information);
                return;
            }
            FamilyBrowserCommand.LoadFamilyHandlerInstance.FamilyPath = path;
            FamilyBrowserCommand.LoadFamilyEventInstance.Raise();
            MarkAiSeen(path);
        }

        private void MarkAiSeen(string path)
        {
            QuickFamilyService.MarkSeen(path);
            var item = _aiAllItems.FirstOrDefault(i => string.Equals(i.Path, path, StringComparison.OrdinalIgnoreCase));
            if (item != null) item.IsAiUnseen = false;
            UpdateAiBadge();
        }
    }
}
