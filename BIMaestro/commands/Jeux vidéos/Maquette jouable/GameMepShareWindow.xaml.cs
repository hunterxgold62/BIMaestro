using BIMaestro.Localization;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.IO;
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
                long remaining = await _publishClient.GetRemainingStorageBytesAsync(request.Token);
                if (!request.IsCancellationRequested)
                {
                    _quotaSupported = true;
                    QuotaText.Text = string.Format(UiLanguage.Get("GameMepShareWindow.xaml.QuotaRemaining"),
                        GameMepPublishClient.FormatQuotaRemainingMegabytes(remaining));
                    QuotaMeter.Value = Math.Max(0, Math.Min(1, remaining / (double)(GameMepPublishClient.RevitLimitMb * GameMepPublishClient.Megabyte)));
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
            if (string.IsNullOrWhiteSpace(PublicationNameTextBox.Text))
            {
                StatusText.Text = UiLanguage.Get("GameMepShareWindow.xaml.EnterAPublicationName");
                return;
            }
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
                _state = await _publishClient.PublishAsync(
                    ExportScene, PublicationNameTextBox.Text.Trim(), progress,
                    token);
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
            CurrentLinkText.Visibility = viewable ? Visibility.Visible : Visibility.Collapsed;
            CurrentLinkText.Text = UiLanguage.T("Le lien actuel sera conservé.", "The current link will be kept.");
            PublishButton.Content = active
                ? UiLanguage.T("Mettre à jour la maquette web", "Update the web model")
                : UiLanguage.T("Publier la vue", "Publish the view");
        }

        private void UpdateRetentionText()
        {
            if (_state.Revision > 0 && _state.ExpiresAtUtc > DateTime.UtcNow)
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
            PublishButton.IsEnabled = !busy && !_analyzing && _scene.MepGraph.ScenarioCanPersist;
            LocalExportButton.IsEnabled = !busy && !_analyzing;
            bool canCancel = _analyzing || (busy && _cancellation != null);
            CancelOperationButton.Visibility = canCancel ? Visibility.Visible : Visibility.Collapsed;
            CancelOperationButton.IsEnabled = canCancel;
            PublicationNameTextBox.IsEnabled = !busy;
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
            _quotaRequest?.Cancel();
            _sizeCalculationCancellation.Cancel();
            _sizeCalculationCancellation.Dispose();
            _cancellation?.Cancel();
            base.OnClosed(e);
        }
    }
}
