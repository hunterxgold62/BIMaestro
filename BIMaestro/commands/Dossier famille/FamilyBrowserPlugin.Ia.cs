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
    // création rapide en arrière-plan (Claude Opus, sans fenêtre ni éditeur de famille).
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
            Dispatcher.BeginInvoke(new Action(RefreshAiFamilies));
        }

        private void RefreshAiFamilies()
        {
            if (AiFamiliesList == null) return;
            var items = new List<AiFamilyItem>();
            foreach (string path in QuickFamilyService.ListFamilies())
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
