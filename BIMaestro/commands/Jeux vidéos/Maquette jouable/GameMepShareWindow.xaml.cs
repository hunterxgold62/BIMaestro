using BIMaestro.Localization;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Windows.Controls;
using System.Windows.Data;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;

namespace BIMaestro.VideoGames
{
    public partial class GameMepShareWindow : Window
    {
        private readonly GameSceneData _scene;
        private readonly GameMepPublishClient _publishClient = new GameMepPublishClient(() => global::BIMaestroApp.LicenseJwt);
        private GameMepShareState _state;
        private GameSceneData? _lighterScene;
        private GameMepWebPackage.ExportAnalysis? _analysis;
        private bool _useLighter, _busy, _analyzing = true;
        private long _originalSize, _lighterSize;
        private GameSceneData ExportScene => _useLighter && _lighterScene != null ? _lighterScene : _scene;
        private CancellationTokenSource? _cancellation;
        private CancellationTokenSource? _quotaRequest;
        private bool _closed;
        private bool _quotaSupported;
        private readonly CancellationTokenSource _sizeCalculationCancellation =
            new CancellationTokenSource();

        internal GameMepShareWindow(GameSceneData scene)
        {
            InitializeComponent();
            _scene = scene ?? throw new ArgumentNullException(nameof(scene));
            Title = PageHeading.Text = UiLanguage.T("Partager sur le web", "Share on the web");
            SourceViewText.Text = string.Format(UiLanguage.T("Vue 3D active · {0}", "Active 3D view · {0}"),
                string.IsNullOrWhiteSpace(scene.ViewName) ? scene.MepGraph.DocumentTitle : scene.ViewName);
            ExportDetailsHeading.Text = UiLanguage.T("Publication", "Publication");
            QuotaHeading.Text = UiLanguage.T("Espace disponible", "Available storage");
            SharingNotice.Text = UiLanguage.T("Le fichier Revit reste sur votre poste. Toute personne ayant le lien peut le transmettre.",
                "The Revit file stays on your computer. Anyone with the link can forward it.");
            ViewerLinkHeading.Text = UiLanguage.T("Consultation", "Viewing");
            EditorLinkHeading.Text = UiLanguage.T("Édition collaborative", "Collaborative editing");
            OpenViewerButton.Content = OpenEditorButton.Content = UiLanguage.T("Ouvrir", "Open");
            CopyViewerButton.Content = CopyEditorButton.Content = UiLanguage.T("Copier", "Copy");
            System.Windows.Automation.AutomationProperties.SetName(OpenViewerButton, UiLanguage.T("Ouvrir le lien de consultation", "Open viewing link"));
            System.Windows.Automation.AutomationProperties.SetName(OpenEditorButton, UiLanguage.T("Ouvrir le lien d’édition", "Open editing link"));
            System.Windows.Automation.AutomationProperties.SetName(CopyViewerButton, UiLanguage.T("Copier le lien de consultation", "Copy viewing link"));
            System.Windows.Automation.AutomationProperties.SetName(CopyEditorButton, UiLanguage.T("Copier le lien d’édition", "Copy editing link"));
            EditorLinkNotice.Text = UiLanguage.T("Ce lien autorise la modification des données collaboratives.",
                "This link allows changes to collaborative data.");
            ManagePublicationExpander.Header = UiLanguage.T("Gérer la publication", "Manage publication");
            AdvancedOptions.Header = UiLanguage.T("Options avancées", "Advanced options");
            CancelOperationButton.Content = UiLanguage.T("Annuler l’estimation", "Cancel estimate");
            StatusText.Text = scene.MepGraph.ScenarioCanPersist
                ? string.Empty
                : UiLanguage.T("Enregistrez le fichier Revit avant de publier cette vue.", "Save the Revit file before publishing this view.");
            RefreshQuotaButton.Content = UiLanguage.Get("GameMepShareWindow.xaml.RefreshQuota");
            Activated += async (_, __) => await RefreshQuotaAsync();
            PublicationNameTextBox.Text = string.IsNullOrWhiteSpace(scene.ViewName)
                ? scene.MepGraph.DocumentTitle
                : scene.MepGraph.DocumentTitle + " · " + scene.ViewName;
            _defaultName = PublicationNameTextBox.Text.Substring(0, Math.Min(PublicationNameTextBox.MaxLength, PublicationNameTextBox.Text.Length));
            NewPublication.Content = T("Nouvelle publication", "New publication");
            UpdatePublication.Content = T("Mettre à jour", "Update");
            WebComparisonLabel.Text = T("Bêta – Comparateur web — rendre les volumes, noms et identifiants de la version précédente visibles avec le lien de consultation.",
                "Beta – Web comparison — share previous volumes, labels and IDs with anyone with the viewing link.");
            ComparePublication.Content = T("Comparer", "Compare");
            NameHeading.Text = T("Nom de la publication", "Publication name");
            RefreshListButton.Content = T("Actualiser", "Refresh");
            System.Windows.Automation.AutomationProperties.SetName(PublicationList, T("Publication de référence", "Reference publication"));
            _state = GameMepPublishClient.Load(scene.MepGraph);
            string[] names = scene.Elements.SelectMany(item => item.WebProperties.Keys)
                .Distinct(StringComparer.CurrentCultureIgnoreCase).OrderBy(item => item).ToArray();
            AuthorizedParametersText.Text = names.Length == 0
                ? UiLanguage.Get("GameMepShareWindow.xaml.NoBusinessParameters")
                : names.Length + UiLanguage.Get("GameMepShareWindow.xaml.SelectedParameters");
            AuthorizedParametersText.ToolTip = names.Length == 0
                ? UiLanguage.Get("GameMepShareWindow.xaml.OnlyTheMinimumTechnicalGraphInformationWillBe")
                : string.Join(", ", names);
            EstimatedSizeText.Text = UiLanguage.Get("GameMepShareWindow.xaml.CalculatingCompressedSize");
            ShowState();
            SetBusy(false);
            PublishProgressBar.Visibility = Visibility.Visible;
            PublishProgressBar.IsIndeterminate = true;
            AnalyzeAsync();
        }

        private bool Creating => NewPublication.IsChecked == true;
        private bool Updating => UpdatePublication.IsChecked == true;
        private bool Comparing => ComparePublication.IsChecked == true;
        private PublicationChoice Target => PublicationList.SelectedItem as PublicationChoice;
        private CancellationTokenSource? _listRequest;
        private string _defaultName;
        private static string T(string fr, string en) => UiLanguage.T(fr, en);

        private async void ModeChanged(object sender, RoutedEventArgs e)
        {
            StatusText.Text = "";
            if (Creating) PublicationNameTextBox.Text = _defaultName;
            else if (Updating && Target != null) PublicationNameTextBox.Text = Target.Name;
            ShowState();
            SetBusy(false);
            if (!Creating && PublicationList.ItemsSource == null && _listRequest == null) await RefreshListAsync();
        }

        private async void RefreshListButton_Click(object sender, RoutedEventArgs e) => await RefreshListAsync();

        private async Task RefreshListAsync()
        {
            _listRequest?.Cancel();
            using var request = new CancellationTokenSource(TimeSpan.FromSeconds(25));
            _listRequest = request;
            PublicationList.ItemsSource = null;
            RefreshListButton.IsEnabled = false;
            TargetHelp.Text = T("Chargement de vos publications…", "Loading your publications…");
            SetBusy(_busy);
            try
            {
                var choices = await _publishClient.GetChoicesAsync(request.Token);
                if (_closed || _listRequest != request) return;
                var available = choices.Where(x => x?.Usable == true).OrderBy(x => x.Name).ToArray();
                PublicationList.ItemsSource = available;
                TargetHelp.Text = available.Length > 0
                    ? T("Choisissez une publication dans la liste.", "Select a publication from the list.")
                    : choices.Length == 0 ? T("Vous n’avez aucune publication.", "You have no publications.")
                    : T("Aucune révision disponible. Actualisez la liste après la fin des envois.", "No revision available. Refresh after uploads finish.");
            }
            catch (Exception ex)
            {
                if (_closed || _listRequest != request) return;
                TargetHelp.Text = T("Liste indisponible. Actualisez pour réessayer.", "List unavailable. Refresh to try again.");
                Debug.WriteLine(ex.Message);
            }
            finally
            {
                if (_listRequest == request)
                {
                    _listRequest = null;
                    RefreshListButton.IsEnabled = true;
                    SetBusy(_busy);
                }
            }
        }

        private void TargetChanged(object sender, SelectionChangedEventArgs e)
        {
            if (WebComparison != null) WebComparison.IsChecked = false;
            if (Target != null)
            {
                if (Updating) PublicationNameTextBox.Text = Target.Name;
                TargetHelp.Text = Target.Name + "   ·   r" + Target.Revision + "   ·   " + Target.Id;
            }
            else TargetHelp.Text = "";
            ShowState();
            SetBusy(_busy);
        }

        private void ShowModes()
        {
            WebComparison.Visibility = Updating ? Visibility.Visible : Visibility.Collapsed;
            if (!Updating) WebComparison.IsChecked = false;
            TargetPanel.Visibility = Updating || Comparing ? Visibility.Visible : Visibility.Collapsed;
            NamePanel.Visibility = Creating || Updating ? Visibility.Visible : Visibility.Collapsed;
            ModeHelp.Text = Creating
                ? T("Crée de nouveaux liens. Les publications précédentes restent indépendantes.",
                    "Create new links. Existing publications stay independent.")
                : Updating
                ? T("Remplace la version choisie après confirmation, même si le fichier Revit a changé de nom.",
                    "Replace the selected version after confirmation, even if the Revit file was renamed.")
                : Comparing
                ? T("Compare la vue active à la publication. La maquette et les données web restent intactes.",
                    "Compare this view with a publication. The model and online data remain unchanged.")
                : T("Choisissez une action pour cette vue.", "Choose an action for this view.");
            PublishButton.Content = Creating ? T("Publier une nouvelle maquette", "Create publication")
                : Updating ? T("Mettre à jour…", "Update…")
                : Comparing ? T("Comparer en 3D", "Compare in 3D") : T("Continuer", "Continue");
            SharingNotice.Visibility = Comparing ? Visibility.Collapsed : Visibility.Visible;
            CurrentLinkText.Visibility = Visibility.Collapsed;
        }

        private async Task CompareAsync(PublicationChoice choice)
        {
            var token = BeginCancellableOperation();
            var scene = ExportScene;
            StatusText.Text = T("Lecture de la révision publiée…", "Reading the published revision…");
            try
            {
                byte[] index = await _publishClient.ReadIndexAsync(choice, token);
                token.ThrowIfCancellationRequested();
                StatusText.Text = T("Comparaison des éléments visibles…", "Comparing visible elements…");
                var report = await Task.Run(() => MepPublicationDiff.Analyze(index, scene, token), token);
                token.ThrowIfCancellationRequested();
                PublishProgressBar.IsIndeterminate = false;
                PublishProgressBar.Value = 100;
                StatusText.Text = T("Comparaison terminée. Aucune modification publiée.", "Comparison complete. No changes published.");
                CancelOperationButton.IsEnabled = false;
                var viewer = new MepComparisonWindow(report, choice.ToString(), scene.MepGraph.DocumentTitle + " · " + scene.ViewName,
                    owner => ShowReport(choice, report, owner)) { Owner = this };
                viewer.ShowDialog();
            }
            catch (Exception) when (token.IsCancellationRequested)
            {
                StatusText.Text = T("Comparaison annulée.", "Comparison cancelled.");
            }
            catch (Exception ex)
            {
                StatusText.Text = T("Comparaison impossible. ", "Comparison unavailable. ") + ex.Message;
            }
            finally { EndCancellableOperation(); }
        }

        private void ShowReport(PublicationChoice choice, MepPublicationDiff.Report report, Window owner) =>
            MepComparisonTable.Show(choice.ToString(), _scene.ViewName, "BIMaestro-r" + choice.Revision + ".csv", report, owner);

        internal static string CsvCell(string value) => MepComparisonTable.CsvCell(value);

        private async void AnalyzeAsync()
        {
            var token = _sizeCalculationCancellation.Token;
            string name = PublicationNameTextBox.Text.Trim();
            try
            {
                var analysis = await Task.Run(() => GameMepWebPackage.AnalyzeExport(_scene, token), token);
                var sizes = await Task.Run(() => {
                    token.ThrowIfCancellationRequested();
                    var original = GameMepWebPackage.Build(_scene, name, token);
                    var lighter = GameMepWebPackage.Build(analysis.LighterScene, name, token);
                    return new[] { original.Bytes.LongLength + original.Assets.Sum(x => x.Size), lighter.Bytes.LongLength + lighter.Assets.Sum(x => x.Size) };
                }, token);
                token.ThrowIfCancellationRequested();
                _analysis = analysis; _lighterScene = analysis.LighterScene;
                _originalSize = sizes[0]; _lighterSize = sizes[1];
                RefreshAnalysis();
            }
            catch (OperationCanceledException)
            {
                if (!_closed)
                {
                    EstimatedSizeText.Text = UiLanguage.T("Estimation annulée", "Estimate cancelled");
                    OptimizationText.Text = UiLanguage.T("Vous pouvez publier la géométrie d’origine.", "You can publish the original geometry.");
                }
            }
            catch (Exception exception)
            {
                Debug.WriteLine(exception);
                if (!token.IsCancellationRequested) {
                    EstimatedSizeText.Text = UiLanguage.Get("GameMepShareWindow.xaml.AnalysisUnavailable");
                    OptimizationText.Text = UiLanguage.Get("GameMepShareWindow.xaml.TheOriginalExportRemainsAvailable") + exception.Message;
                }
            }
            finally
            {
                _analyzing = false;
                if (!_closed)
                {
                    PublishProgressBar.IsIndeterminate = false;
                    PublishProgressBar.Visibility = Visibility.Collapsed;
                    SetBusy(false);
                }
            }
        }

        private void RefreshAnalysis()
        {
            EstimatedSizeText.Text = UiLanguage.Get("GameMepShareWindow.xaml.CompressedSize") + FormatBytes(_useLighter ? _lighterSize : _originalSize);
            long gain = Math.Max(0, _originalSize - _lighterSize);
            OptimizationText.Text = gain > 0
                ? FormatBytes(_originalSize) + " → " + FormatBytes(_lighterSize) + UiLanguage.Get("GameMepShareWindow.xaml.CalculatedReduction") + FormatBytes(gain) + " (" + (100.0 * gain / _originalSize).ToString("0.0") + " %)"
                : UiLanguage.Get("GameMepShareWindow.xaml.NoUsefulSizeReductionDetectedForDoorsAnd");
            LightenButton.Content = _useLighter ? UiLanguage.Get("GameMepShareWindow.xaml.RestoreOriginalDetails") : UiLanguage.Get("GameMepShareWindow.xaml.SimplifyDetails");
            EstimatedSizeDetailsText.Text = UiLanguage.Get("GameMepShareWindow.xaml.3DGeometry") + FormatBytes(ExportScene.WebTiles.Sum(x => x.Size)) +
                " (" + ExportScene.WebTiles.Count + UiLanguage.Get("GameMepShareWindow.xaml.Files") + BuildGeometryDetails();
        }

        private async void RefreshQuotaButton_Click(object sender, RoutedEventArgs e) =>
            await RefreshQuotaAsync();

        private async Task RefreshQuotaAsync()
        {
            if (_closed) return;
            _quotaRequest?.Cancel();
            using var request = new CancellationTokenSource();
            _quotaRequest = request;
            QuotaText.Text = UiLanguage.Get("GameMepShareWindow.xaml.QuotaLoading");
            QuotaMeter.Visibility = Visibility.Collapsed;
            try
            {
                var quota = await _publishClient.GetStorageQuotaAsync(request.Token);
                if (!request.IsCancellationRequested)
                {
                    _quotaSupported = true;
                    QuotaText.Text = string.Format(UiLanguage.Get("GameMepShareWindow.xaml.QuotaRemaining"),
                        GameMepPublishClient.FormatQuotaRemainingMegabytes(quota.RemainingBytes), quota.LimitGigabytes);
                    QuotaMeter.Value = quota.RemainingFraction;
                    QuotaMeter.Visibility = Visibility.Visible;
                    UpdateRetentionText();
                }
            }
            catch (NotSupportedException) when (!request.IsCancellationRequested)
            {
                _quotaSupported = false;
                QuotaText.Text = UiLanguage.T("Le quota sera affiché après la mise à jour du service web.",
                    "The quota will appear after the web service is updated.");
                UpdateRetentionText();
            }
            catch (Exception exception)
            {
                if (!request.IsCancellationRequested)
                {
                    Debug.WriteLine(exception);
                    QuotaText.Text = UiLanguage.Get("GameMepShareWindow.xaml.QuotaUnavailable");
                }
            }
            finally
            {
                if (_quotaRequest == request) _quotaRequest = null;
            }
        }

        private void LightenButton_Click(object sender, RoutedEventArgs e)
        {
            _useLighter = !_useLighter;
            RefreshAnalysis();
            StatusText.Text = _useLighter ? UiLanguage.Get("GameMepShareWindow.xaml.SimplifiedDetailsForTheNextPublication") : UiLanguage.Get("GameMepShareWindow.xaml.OriginalGeometryForTheNextPublication");
        }

        private string BuildGeometryDetails()
        {
            if (_analysis == null) return string.Empty;
            var bytesByElementIndex = _analysis.EstimatedBytes;
            var elementsByIndex = _scene.Elements
                .Where(element => element.WebElementIndex >= 0)
                .ToDictionary(element => element.WebElementIndex);
            var rankedElements = bytesByElementIndex
                .Where(pair => elementsByIndex.ContainsKey(pair.Key))
                .Select(pair => new
                {
                    Element = elementsByIndex[pair.Key],
                    Bytes = pair.Value,
                    Triangles = _analysis.Triangles.TryGetValue(pair.Key, out long triangles) ? triangles : 0
                })
                .OrderByDescending(item => item.Bytes)
                .ToArray();
            var categories = rankedElements
                .GroupBy(item => string.IsNullOrWhiteSpace(item.Element.Category)
                    ? UiLanguage.Get("GameMepShareWindow.xaml.Uncategorized")
                    : item.Element.Category)
                .Select(group => new { Name = group.Key, Bytes = group.Sum(item => item.Bytes) })
                .OrderByDescending(item => item.Bytes)
                .Take(5);
            string categoryDetails = string.Join("\n", categories.Select((item, index) =>
                (index + 1) + ". " + item.Name + " ≈ " + FormatBytes(item.Bytes)));
            string elementDetails = string.Join("\n", rankedElements.Take(10).Select((item, index) =>
                (index + 1) + ". #" + item.Element.ElementId + " · " +
                (string.IsNullOrWhiteSpace(item.Element.Name) ? item.Element.TypeName : item.Element.Name) +
                " · " + item.Element.DocumentTitle + " ≈ " + FormatBytes(item.Bytes) +
                " · " + item.Triangles.ToString("N0") + " triangles"));
            string typeDetails = string.Join("\n", rankedElements
                .GroupBy(item => item.Element.Category + " · " + item.Element.TypeName)
                .Select(group => new { Name = group.Key, Bytes = group.Sum(item => item.Bytes), Count = group.Count() })
                .OrderByDescending(item => item.Bytes).Take(5)
                .Select(item => item.Name + " (" + item.Count + ") ≈ " + FormatBytes(item.Bytes)));
            return UiLanguage.Get("GameMepShareWindow.xaml.ORIGINALEXPORTDIAGNOSTICSEstimatedSizePerElementMeasure") +
                categoryDetails + UiLanguage.Get("GameMepShareWindow.xaml.LARGESTTYPES") + typeDetails + UiLanguage.Get("GameMepShareWindow.xaml.LARGESTELEMENTS") + elementDetails;
        }

        private static string FormatBytes(long bytes)
        {
            if (bytes >= GameMepPublishClient.Megabyte) return (bytes / (double)GameMepPublishClient.Megabyte).ToString("0.0") + UiLanguage.Get("GameMepShareWindow.xaml.MB");
            return Math.Max(1, bytes / 1000).ToString() + UiLanguage.Get("GameMepShareWindow.xaml.KB");
        }

        private async void LocalExportButton_Click(object sender, RoutedEventArgs e)
        {
            string name = PublicationNameTextBox.Text.Trim();
            if (string.IsNullOrWhiteSpace(name)) name = UiLanguage.Get("GameMepShareWindow.xaml.MEPModel");
            string safeName = new string(name.Select(character =>
                Path.GetInvalidFileNameChars().Contains(character) ? '_' : character).ToArray());
            var dialog = new Microsoft.Win32.SaveFileDialog
            {
                Title = UiLanguage.Get("GameMepShareWindow.xaml.SaveGLBTilesLocally"),
                Filter = "Archive ZIP (*.zip)|*.zip", DefaultExt = ".zip",
                AddExtension = true, FileName = safeName + " - GLB.zip"
            };
            if (dialog.ShowDialog(this) != true) return;
            var scene = ExportScene;
            string temporaryPath = dialog.FileName + "." + Guid.NewGuid().ToString("N") + ".tmp";
            var token = BeginCancellableOperation();
            StatusText.Text = UiLanguage.Get("GameMepShareWindow.xaml.CreatingLocalZIP");
            try
            {
                await Task.Run(() => GameMepWebPackage.WriteLocalTilesZip(scene, temporaryPath, name, token), token);
                token.ThrowIfCancellationRequested();
                if (File.Exists(dialog.FileName)) File.Replace(temporaryPath, dialog.FileName, null);
                else File.Move(temporaryPath, dialog.FileName);
                PublishProgressBar.IsIndeterminate = false;
                PublishProgressBar.Value = 100;
                StatusText.Text = scene.WebTiles.Count + UiLanguage.Get("GameMepShareWindow.xaml.GLBTilesSaved") + dialog.FileName;
            }
            catch (OperationCanceledException) { StatusText.Text = UiLanguage.Get("GameMepShareWindow.xaml.LocalExportCanceled"); }
            catch (Exception exception)
            {
                Debug.WriteLine("Export GLB local impossible : " + exception);
                StatusText.Text = UiLanguage.Get("GameMepShareWindow.xaml.UnableToExportLocally") + exception.Message;
            }
            finally
            {
                try { if (File.Exists(temporaryPath)) File.Delete(temporaryPath); }
                catch (Exception exception) { Debug.WriteLine(exception); }
                EndCancellableOperation();
            }
        }

        private async void PublishButton_Click(object sender, RoutedEventArgs e)
        {
            if (_busy || _analyzing || !(Creating || Updating || Comparing)) return;
            var target = Creating ? null : Target;
            if (!Creating && target?.Usable != true) return;
            if (Comparing) { await CompareAsync(target); return; }
            if (string.IsNullOrWhiteSpace(PublicationNameTextBox.Text))
            {
                StatusText.Text = UiLanguage.Get("GameMepShareWindow.xaml.EnterAPublicationName");
                return;
            }
            string title = Updating ? target.Name : PublicationNameTextBox.Text.Trim();
            if (Updating && MessageBox.Show(this, string.Format(
                T("Remplacer « {0} » (révision {1}) par la vue « {2} » du fichier « {3} » ?\n\nNom après mise à jour : {4}\nIdentifiant : {5}\nLes personnes disposant du lien verront cette nouvelle version.",
                  "Replace “{0}” (revision {1}) with view “{2}” of file “{3}”?\n\nUpdated name: {4}\nID: {5}\nPeople with the link will see the new version."),
                target.Name, target.Revision, _scene.ViewName, _scene.MepGraph.DocumentTitle, title, target.Id),
                T("Confirmer la mise à jour", "Confirm update"), MessageBoxButton.YesNo,
                MessageBoxImage.Warning, MessageBoxResult.No) != MessageBoxResult.Yes) return;
            var token = BeginCancellableOperation();
            var progress = new Progress<GameMepPublishProgress>(value =>
            {
                if (_closed || _cancellation?.Token != token || token.IsCancellationRequested) return;
                StatusText.Text = value.Message;
                PublishProgressBar.IsIndeterminate = value.Percentage < .25;
                PublishProgressBar.Value = value.Percentage * 100;
                CancelOperationButton.IsEnabled = value.Percentage < .9;
            });
            try
            {
                _state = await _publishClient.PublishChoiceAsync(ExportScene, title, progress, token,
                    Updating ? "replace" : "create", target, Updating && WebComparison.IsChecked == true);
                NewPublication.IsChecked = UpdatePublication.IsChecked = ComparePublication.IsChecked = false;
                PublicationList.ItemsSource = null;
                ShowState();
                PublishProgressBar.IsIndeterminate = false;
                PublishProgressBar.Value = 100;
                StatusText.Text = UiLanguage.Get("GameMepShareWindow.xaml.Revision") + _state.Revision +
                    UiLanguage.T(" publiée. La maquette est disponible sur le site.", " published. The model is available on the website.");
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested)
            {
                _state = GameMepPublishClient.Load(_scene.MepGraph);
                ShowState();
                StatusText.Text = UiLanguage.Get("GameMepShareWindow.xaml.PublicationCanceled");
            }
            catch (Exception exception)
            {
                Debug.WriteLine("Publication MEP impossible : " + exception);
                _state = GameMepPublishClient.Load(_scene.MepGraph);
                ShowState();
                StatusText.Text = UiLanguage.Get("GameMepShareWindow.xaml.UnableToPublish") + exception.Message;
            }
            finally { EndCancellableOperation(); }
            await RefreshQuotaAsync();
        }

        private async void ExtendButton_Click(object sender, RoutedEventArgs e)
        {
            SetBusy(true);
            try
            {
                await _publishClient.ExtendAsync(
                    _scene.MepGraph, _state, 30, CancellationToken.None);
                ShowState();
                StatusText.Text = UiLanguage.Get("GameMepShareWindow.xaml.SharingHasBeenExtendedBy30Days");
            }
            catch (Exception exception) { StatusText.Text = exception.Message; }
            finally { SetBusy(false); }
        }

        private async void RevokeButton_Click(object sender, RoutedEventArgs e)
        {
            string scope = (DeletionScopeComboBox.SelectedItem as System.Windows.Controls.ComboBoxItem)?.Tag as string;
            if (string.IsNullOrWhiteSpace(scope)) return;
            string confirmation = scope == "data"
                ? UiLanguage.Get("GameMepShareWindow.xaml.PermanentlyDeleteOpeningsAnnotationsAndBatchesFromThe")
                : scope == "model"
                    ? UiLanguage.Get("GameMepShareWindow.xaml.DeleteThePublished3DModelAndDisableBoth")
                    : UiLanguage.Get("GameMepShareWindow.xaml.PermanentlyDeleteThePublishedModelANDItsOpenings");
            if (MessageBox.Show(this,
                    confirmation,
                    UiLanguage.Get("GameMepShareWindow.xaml.DeleteSharedData"), MessageBoxButton.YesNo,
                    MessageBoxImage.Warning) != MessageBoxResult.Yes) return;
            SetBusy(true);
            try
            {
                await _publishClient.DeleteAsync(
                    _scene.MepGraph, _state, scope, CancellationToken.None);
                ShowState();
                PublishProgressBar.Value = 0;
                StatusText.Text = scope == "data" ? UiLanguage.Get("GameMepShareWindow.xaml.OpeningsAndAnnotationsDeletedThePublishedModelHas")
                    : scope == "model" ? UiLanguage.Get("GameMepShareWindow.xaml.3DModelDeletedOpeningsAndAnnotationsHaveBeen")
                    : UiLanguage.Get("GameMepShareWindow.xaml.PublishedModelOpeningsAndAnnotationsDeleted");
            }
            catch (Exception exception) { StatusText.Text = exception.Message; }
            finally { ShowState(); SetBusy(false); }
            await RefreshQuotaAsync();
        }

        private void ShowState()
        {
            bool hasPublication = !string.IsNullOrWhiteSpace(_state.PublicationId);
            bool active = hasPublication && _state.Revision > 0 && _state.ExpiresAtUtc > DateTime.UtcNow;
            bool viewable = active && !string.IsNullOrWhiteSpace(_state.ViewerUrl);
            bool editable = active && !string.IsNullOrWhiteSpace(_state.EditorUrl);
            LinksPanel.Visibility = hasPublication ? Visibility.Visible : Visibility.Collapsed;
            ActiveLinksPanel.Visibility = viewable || editable ? Visibility.Visible : Visibility.Collapsed;
            ViewerLinkRow.Visibility = viewable ? Visibility.Visible : Visibility.Collapsed;
            EditorLinkRow.Visibility = editable ? Visibility.Visible : Visibility.Collapsed;
            ViewerUrlTextBox.Text = viewable ? _state.ViewerUrl : string.Empty;
            EditorUrlTextBox.Text = editable ? _state.EditorUrl : string.Empty;
            UpdateRetentionText();
            ExtendButton.IsEnabled = active;
            LocalIdentity.Text = T("Dernière publication associée à ce fichier", "Last publication linked to this file") +
                "   ·   r" + _state.Revision + "   ·   " + _state.PublicationId;
            if (Creating || Comparing || Updating && Target?.Id != _state.PublicationId) LinksPanel.Visibility = Visibility.Collapsed;
            ShowModes();
        }

        private void UpdateRetentionText()
        {
            if (Comparing || Updating && Target?.Id != _state.PublicationId)
            {
                RetentionText.Text = string.Empty;
                return;
            }
            if (!Creating && _state.Revision > 0 && _state.ExpiresAtUtc > DateTime.UtcNow)
            {
                RetentionText.Text = string.Format(UiLanguage.T("Lien valide jusqu’au {0:d}", "Link valid until {0:d}"),
                    _state.ExpiresAtUtc.ToLocalTime());
                return;
            }

            RetentionText.Text = _quotaSupported
                ? UiLanguage.T("Accès pendant 90 jours par défaut.", "Access lasts 90 days by default.")
                : UiLanguage.T("La date d’expiration sera confirmée après publication.", "The expiry date will be confirmed after publishing.");
        }

        private CancellationToken BeginCancellableOperation()
        {
            _cancellation = new CancellationTokenSource();
            CancelOperationButton.Content = UiLanguage.T("Annuler", "Cancel");
            PublishProgressBar.Value = 0;
            PublishProgressBar.IsIndeterminate = true;
            PublishProgressBar.Visibility = Visibility.Visible;
            SetBusy(true);
            return _cancellation.Token;
        }

        private void EndCancellableOperation()
        {
            _cancellation?.Dispose();
            _cancellation = null;
            PublishProgressBar.IsIndeterminate = false;
            if (PublishProgressBar.Value < 100) PublishProgressBar.Visibility = Visibility.Collapsed;
            SetBusy(false);
        }

        private void CancelOperationButton_Click(object sender, RoutedEventArgs e)
        {
            var cancellation = _cancellation ?? (_analyzing ? _sizeCalculationCancellation : null);
            if (cancellation == null) return;
            cancellation.Cancel();
            CancelOperationButton.IsEnabled = false;
            string message = UiLanguage.T("Annulation en cours…", "Cancelling…");
            if (_cancellation != null) StatusText.Text = message;
            else EstimatedSizeText.Text = message;
        }

        private void SetBusy(bool busy)
        {
            _busy = busy;
            LinksPanel.IsEnabled = !busy;
            LightenButton.IsEnabled = !busy && !_analyzing && _lighterSize < _originalSize;
            ModePanel.IsEnabled = !busy;
            TargetPanel.IsEnabled = !busy;
            PublishButton.IsEnabled = !busy && !_analyzing && (Comparing && Target?.Usable == true ||
                _scene.MepGraph.ScenarioCanPersist && (Creating || Updating && Target?.Usable == true));
            LocalExportButton.IsEnabled = !busy && !_analyzing;
            bool canCancel = _analyzing || (busy && _cancellation != null);
            CancelOperationButton.Visibility = canCancel ? Visibility.Visible : Visibility.Collapsed;
            CancelOperationButton.IsEnabled = canCancel;
            PublicationNameTextBox.IsEnabled = !busy;
            PublicationNameTextBox.IsReadOnly = Updating;
        }

        private void OpenViewerButton_Click(object sender, RoutedEventArgs e) => OpenPublishedLink(ViewerUrlTextBox.Text);
        private void OpenEditorButton_Click(object sender, RoutedEventArgs e) => OpenPublishedLink(EditorUrlTextBox.Text);

        private void OpenPublishedLink(string url)
        {
            if (string.IsNullOrWhiteSpace(url)) return;
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
            catch (Exception exception)
            {
                Debug.WriteLine(exception);
                StatusText.Text = UiLanguage.T("Impossible d’ouvrir le navigateur. Vous pouvez copier le lien.",
                    "The browser could not be opened. You can copy the link.");
            }
        }

        private void CopyViewerButton_Click(object sender, RoutedEventArgs e) =>
            Copy(_state.ViewerUrl, UiLanguage.Get("GameMepShareWindow.xaml.ViewerLinkCopied"));
        private void CopyEditorButton_Click(object sender, RoutedEventArgs e) =>
            Copy(_state.EditorUrl, UiLanguage.Get("GameMepShareWindow.xaml.EditorLinkCopied"));
        private void Copy(string value, string message)
        {
            if (string.IsNullOrWhiteSpace(value)) return;
            Clipboard.SetText(value); StatusText.Text = message;
        }
        private void CloseButton_Click(object sender, RoutedEventArgs e) => Close();

        protected override void OnClosed(EventArgs e)
        {
            _closed = true;
            _listRequest?.Cancel();
            _quotaRequest?.Cancel();
            _sizeCalculationCancellation.Cancel();
            _sizeCalculationCancellation.Dispose();
            _cancellation?.Cancel();
            base.OnClosed(e);
        }
    }
}
