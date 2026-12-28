using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Autodesk.Navisworks.Api;
using BIMaestro.Navisworks.Services;
using BIMaestro.VideoGames;
using Licensing;
using Point3D = System.Windows.Media.Media3D.Point3D;

namespace BIMaestro.Navisworks.UI
{
    internal sealed class PublishWebWindow : Form
    {
        private readonly Document _document;
        private readonly string _title;
        private readonly Model[] _models;
        private string _tileDirectory;
        private sealed class PreparedModel
        {
            public GameElementData[] Elements;
            public GameMepWebAsset[] Tiles;
            public Point3D Spawn;
            public double SpawnScore;
            public long TriangleCount;
            public long TransferBytes => Tiles.Sum(tile => tile.Size);
        }
        private readonly Dictionary<int, PreparedModel> _prepared = new Dictionary<int, PreparedModel>();
        private GameSceneData _referenceScene;
        private int _nextElementIndex;
        private int _nextTileNumber;
        // Keep the rows live while loading. Only the checkbox column becomes read-only.
        private sealed class ModelGrid : DataGridView
        {
            public ModelGrid()
            {
                DoubleBuffered = true;
                Dock = DockStyle.Fill;
                MinimumSize = new System.Drawing.Size(0, 100);
                AllowUserToAddRows = AllowUserToDeleteRows = AllowUserToResizeRows = false;
                MultiSelect = RowHeadersVisible = false;
                SelectionMode = DataGridViewSelectionMode.FullRowSelect;
                WindowStyle.Grid(this);
                RowTemplate.Height = 27;
                ColumnHeadersHeight = 32;
                Columns.Add(new DataGridViewCheckBoxColumn { Width = 44, HeaderText = "",
                    SortMode = DataGridViewColumnSortMode.NotSortable });
                Columns.Add(new DataGridViewTextBoxColumn { ReadOnly = true, HeaderText = "Maquette",
                    AutoSizeMode = DataGridViewAutoSizeColumnMode.Fill, SortMode = DataGridViewColumnSortMode.NotSortable });
                Columns.Add(new DataGridViewTextBoxColumn { ReadOnly = true, HeaderText = "Poids estimé",
                    Width = 145, SortMode = DataGridViewColumnSortMode.NotSortable });
                Columns[2].DefaultCellStyle.Alignment = DataGridViewContentAlignment.MiddleRight;
                CurrentCellDirtyStateChanged += (_, __) =>
                {
                    if (IsCurrentCellDirty && CurrentCell is DataGridViewCheckBoxCell)
                        CommitEdit(DataGridViewDataErrorContexts.Commit);
                };
            }

            public int[] CheckedIndices => Rows.Cast<DataGridViewRow>()
                .Where(row => Equals(row.Cells[0].Value, true)).Select(row => row.Index).ToArray();
        }

        private readonly ModelGrid _modelList = new ModelGrid();
        private readonly Button _prepare = new Button { Text = "Charger la sélection" };
        private readonly Label _count = new Label { AutoSize = true, Anchor = AnchorStyles.Left, ForeColor = WindowStyle.Accent };
        private readonly Label _size = new Label { AutoSize = true, ForeColor = WindowStyle.Accent, Dock = DockStyle.Top };
        private readonly Label _status = new Label { AutoSize = true, Dock = DockStyle.Top, ForeColor = WindowStyle.Muted };
        private readonly ProgressBar _progress = new ProgressBar { Height = 6, Dock = DockStyle.Top, Visible = false };
        private readonly FlowLayoutPanel _selection;
        private readonly TableLayoutPanel _links;
        private bool _batch;
        private readonly string _licenseUser;
        private readonly Label _quota = new Label { AutoSize = true, Anchor = AnchorStyles.Left };
        private readonly Button _refreshQuota = new Button { Text = "Actualiser le quota", AutoSize = true };
        private CancellationTokenSource _quotaRequest;
        private string _quotaToken;
        private readonly CheckBox _webComparison = new CheckBox { AutoSize = true, Visible = false,
            Text = "Bêta – Comparateur web — partager les volumes, noms et ID de la version précédente avec le lien de consultation" };
        private GameMepShareState _displayedShare;
        private readonly Button _publish = new Button { Text = "Publier", AutoSize = true, Enabled = false };
        private readonly Button _close = new Button { Text = "Fermer", AutoSize = true };
        private readonly TextBox _viewer = new TextBox { ReadOnly = true, Dock = DockStyle.Fill };
        private readonly TextBox _editor = new TextBox { ReadOnly = true, Dock = DockStyle.Fill };
        private GameSceneData _scene;
        private GameMepWebPackageResult _package;
        private CancellationTokenSource _operation;
        private bool _canPublish;

        internal static string ResolveLicenseUser()
        {
            string user = NetSupport.TryReadRevitUsernameFromIni();
            return string.IsNullOrWhiteSpace(user) ? Environment.UserName : user.Trim();
        }

        public PublishWebWindow(Document document)
        {
            _document = document;
            // Match BIMaestroApp's licensing identity even when Revit.ini has no UserInterface username.
            _licenseUser = ResolveLicenseUser();
            _title = Path.GetFileNameWithoutExtension(document.FileName);
            _models = document.Models.ToArray();
            Text = "BIMaestro — Publier sur le web";
            var layout = WindowStyle.Frame(this, "Publier sur le web",
                _title + "   ·   Objets visibles des maquettes cochées, sans les plans de coupe.",
                new System.Drawing.Size(820, 680), new System.Drawing.Size(680, 540));
            var checkAll = new Button { Text = "Tout cocher" };
            var uncheckAll = new Button { Text = "Tout décocher" };
            checkAll.Click += (_, __) => SetAllModels(true);
            uncheckAll.Click += (_, __) => SetAllModels(false);
            _selection = WindowStyle.Row(checkAll, uncheckAll, _count);
            WindowStyle.Add(layout, _selection);
            var fileNames = _models.Select(model => Path.GetFileName(model.FileName)).ToArray();
            for (int i = 0; i < _models.Length; i++)
            {
                string file = fileNames[i];
                if (string.IsNullOrWhiteSpace(file)) file = _models[i].RootItem.DisplayName ?? "Maquette";
                string path = _models[i].FileName;
                string label = fileNames.Count(name => string.Equals(name, file, StringComparison.OrdinalIgnoreCase)) > 1
                    ? $"{i + 1}. {file} — {Path.GetDirectoryName(path)}"
                    : file;
                int index = _modelList.Rows.Add(true, label, "—");
                _modelList.Rows[index].Cells[1].ToolTipText = path;
            }
            WindowStyle.Add(layout, _modelList, true);
            WindowStyle.Add(layout, _size);
            var account = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 2,
                BackColor = WindowStyle.Card, Padding = new Padding(9), Margin = new Padding(3, 10, 3, 8) };
            account.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            account.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            _quota.Text = "Espace partagé entre Revit et Navisworks";
            _quota.ForeColor = WindowStyle.Text;
            account.Controls.Add(_quota, 0, 0);
            account.Controls.Add(_refreshQuota, 1, 0);
            WindowStyle.Add(layout, account);
            WindowStyle.Add(layout, _progress);
            WindowStyle.Add(layout, _status);
            _links = new TableLayoutPanel { ColumnCount = 1, AutoSize = true, Dock = DockStyle.Top,
                Visible = false, BackColor = WindowStyle.Card };
            _links.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            WindowStyle.Add(_links, LinkRow("Consultation", _viewer));
            WindowStyle.Add(_links, LinkRow("Édition", _editor));
            WindowStyle.Add(layout, _links);
            WindowStyle.Add(layout, _webComparison);
            foreach (var button in new[] { checkAll, uncheckAll, _refreshQuota, _close })
                WindowStyle.Style(button);
            WindowStyle.Style(_prepare, true);
            WindowStyle.Style(_publish, true);
            _publish.Visible = false;
            var buttons = WindowStyle.Row(_close, _publish, _prepare);
            buttons.FlowDirection = FlowDirection.RightToLeft;
            WindowStyle.Add(layout, buttons);
            SelectionChanged();
            _modelList.CellValueChanged += (_, e) =>
            {
                if (e.RowIndex >= 0 && e.ColumnIndex == 0 && !_batch && _operation == null)
                    SelectionChanged();
            };
            _prepare.Click += async (_, __) => await RunAsync(PrepareAsync);
            Shown += async (_, __) => await RefreshQuotaAsync();
            _refreshQuota.Click += async (_, __) => await RefreshQuotaAsync();
            _publish.Click += async (_, __) =>
            {
                await RunAsync(PublishAsync);
                if (_quotaToken != null) await RefreshQuotaAsync();
            };
            _close.Click += (_, __) => { if (_operation != null) _operation.Cancel(); else Close(); };
        }

        private void SetAllModels(bool value)
        {
            _batch = true;
            try
            {
                foreach (DataGridViewRow row in _modelList.Rows) row.Cells[0].Value = value;
            }
            finally
            {
                _batch = false;
            }
            SelectionChanged();
        }

        private void SelectionChanged()
        {
            _scene = null;
            _package = null;
            _canPublish = false;
            _publish.Visible = _publish.Enabled = false;
            _prepare.Visible = true;
            int count = _modelList.CheckedIndices.Length;
            _count.Text = $"Sélection   {count} / {_models.Length}";
            _prepare.Text = "Charger la sélection";
            _prepare.Enabled = count > 0;
            _size.Text = string.Empty;
            LoadLinks();
            _status.Text = count == 0 ? "Cochez au moins une maquette."
                : "Chargez la sélection pour vérifier son poids avant l’envoi.";
        }

        private void DeleteTileDirectory()
        {
            if (_tileDirectory == null) return;
            try { Directory.Delete(_tileDirectory, recursive: true); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            _tileDirectory = null;
        }

        private static Control LinkRow(string label, TextBox link)
        {
            var row = new TableLayoutPanel { AutoSize = true, ColumnCount = 4, Dock = DockStyle.Top };
            row.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 115));
            row.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            row.Controls.Add(new Label { Text = label, AutoSize = true, Anchor = AnchorStyles.Left });
            row.Controls.Add(link);
            var copy = new Button { Text = "Copier", AutoSize = true, Enabled = false };
            var open = new Button { Text = "Ouvrir", AutoSize = true, Enabled = false };
            link.TextChanged += (_, __) => copy.Enabled = open.Enabled = link.TextLength > 0;
            copy.Click += (_, __) => Clipboard.SetText(link.Text);
            open.Click += (_, __) => Process.Start(new ProcessStartInfo(link.Text) { UseShellExecute = true });
            WindowStyle.Field(link);
            WindowStyle.Style(copy);
            WindowStyle.Style(open);
            row.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            row.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            row.Controls.Add(copy);
            row.Controls.Add(open);
            return row;
        }

        private async Task PrepareAsync(CancellationToken cancellation)
        {
            var selectedIndices = _modelList.CheckedIndices.Where(index => !_prepared.ContainsKey(index)).ToArray();
            if (selectedIndices.Length == 0)
            {
                await AssembleSelectionAsync(cancellation);
                return;
            }
            var selected = selectedIndices.Select(index => _models[index]).ToArray();
            var scopes = Enumerable.Repeat(WebModelScope.Complete, selected.Length).ToArray();
            _status.Text = "Extraction de la géométrie…";
            await Task.Delay(1, cancellation);
            IProgress<string> extraction = new Progress<string>(message => _status.Text = message);
            var (scene, modelIndexByElement) = await NavisworksWebScene.CaptureAsync(_document, _title, selected, scopes, extraction, cancellation, _referenceScene?.SourceOrigin);
            _status.Text = "Préparation et compression des GLB…";
            IProgress<int> packing = new Progress<int>(tiles => _status.Text = tiles == 0
                ? "Préparation et compression des GLB…" : $"Compression des GLB… {tiles:N0} zones préparées");
            _tileDirectory ??= Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "BIMaestro-Web-" + Guid.NewGuid().ToString("N"))).FullName;
            string batchDirectory = Directory.CreateDirectory(Path.Combine(_tileDirectory, Guid.NewGuid().ToString("N"))).FullName;
            bool stored = false;
            try
            {
                var models = await Task.Run(() =>
                {
                    if (scene.Meshes.Count > 0)
                    {
                        var progressInterval = Stopwatch.StartNew();
                        GameMepWebPackage.PrepareStaticAssets(scene, cancellation, reportTileCount: tiles =>
                        {
                            if (progressInterval.ElapsedMilliseconds < 250) return;
                            packing.Report(tiles);
                            progressInterval.Restart();
                        }, tileDirectory: batchDirectory, modelIndex: mesh => modelIndexByElement[mesh.ElementIndices[0]],
                            elementIndexOffset: _nextElementIndex, firstTileNumber: _nextTileNumber);
                    }
                    var spawns = NavisworksWebScene.FindSpawns(scene, modelIndexByElement, selected.Length, cancellation);
                    var tilesByModel = scene.WebTiles.ToLookup(tile => tile.ModelIndex);
                    var trianglesByModel = scene.Meshes.ToLookup(mesh => modelIndexByElement[mesh.ElementIndices[0]], mesh => mesh.Indices.Count / 3);
                    var elementsByModel = scene.Elements.ToLookup(element => modelIndexByElement[element.WebElementIndex]);
                    foreach (var element in scene.Elements) element.WebElementIndex = checked(element.WebElementIndex + _nextElementIndex);
                    var prepared = Enumerable.Range(0, selected.Length).Select(i => new PreparedModel
                    {
                        Elements = elementsByModel[i].ToArray(),
                        Tiles = tilesByModel[i].ToArray(),
                        Spawn = spawns[i].Point,
                        SpawnScore = spawns[i].Score,
                        TriangleCount = trianglesByModel[i].Sum(count => (long)count)
                    }).ToArray();
                    return prepared;
                }, cancellation);

                cancellation.ThrowIfCancellationRequested();
                scene.Meshes.Clear();
                if (_referenceScene == null && scene.WebTiles.Count > 0)
                {
                    _referenceScene = scene.CopyForWebExport(Array.Empty<GameElementData>());
                    _referenceScene.WebTiles.Clear();
                    _referenceScene.WebOverviewGlb = Array.Empty<byte>();
                    _referenceScene.WebPropertiesJson = "[]";
                }
                _nextElementIndex = checked(_nextElementIndex + scene.Elements.Count);
                _nextTileNumber = checked(_nextTileNumber + scene.WebTiles.Count);
                for (int i = 0; i < selectedIndices.Length; i++)
                {
                    _prepared.Add(selectedIndices[i], models[i]);
                    _modelList.Rows[selectedIndices[i]].Cells[2].Value = FormatEstimate(models[i].TransferBytes);
                }
                stored = true;
                await AssembleSelectionAsync(cancellation);
            }
            finally
            {
                if (!stored)
                {
                    try { Directory.Delete(batchDirectory, recursive: true); }
                    catch (IOException) { }
                    catch (UnauthorizedAccessException) { }
                }
            }
        }

        private async Task AssembleSelectionAsync(CancellationToken cancellation)
        {
            var selected = _modelList.CheckedIndices;
            if (selected.Length == 0 || selected.Any(index => !_prepared.ContainsKey(index))) return;
            var models = selected.Select(index => _prepared[index]).Where(model => model.Tiles.Length > 0).ToArray();
            if (models.Length == 0)
            {
                _status.Text = "Aucune géométrie 3D visible dans les maquettes sélectionnées.";
                return;
            }

            _status.Text = "Mise à jour de l’index et de l’aperçu…";
            var (scene, package) = await Task.Run(() =>
            {
                var subset = _referenceScene.CopyForWebExport(models.SelectMany(model => model.Elements));
                foreach (var tile in models.SelectMany(model => model.Tiles)) subset.WebTiles.Add(tile);
                subset.SpawnFootPosition = models.OrderBy(model => model.SpawnScore).First().Spawn;
                subset.OriginalRenderTriangleCount = checked((int)models.Sum(model => model.TriangleCount));
                subset.VisibleElementCount = subset.Elements.Count;
                cancellation.ThrowIfCancellationRequested();
                GameMepWebPackage.SetWebMetadata(subset);
                cancellation.ThrowIfCancellationRequested();
                return (subset, GameMepWebPackage.Build(subset, _title));
            }, cancellation);

            cancellation.ThrowIfCancellationRequested();
            _scene = scene;
            _package = package;
            long transferBytes = package.Bytes.LongLength + package.Assets.Sum(asset => asset.Size);
            _canPublish = GameMepPublishClient.FitsPublication(package);
            _size.Text = $"Transfert prévu   {transferBytes / (double)GameMepPublishClient.Megabyte:F1} Mo";
            _status.Text = _canPublish
                ? "La sélection est prête à être publiée."
                : package.Bytes.LongLength > GameMepPublishClient.MaxAssetBytes
                    ? "L’index des données dépasse 48 Mio. Décochez des maquettes."
                    : "Limite de publication dépassée. Décochez des maquettes.";
            LoadLinks();
        }

        private static string FormatEstimate(double bytes)
        {
            double megabytes = bytes / GameMepPublishClient.Megabyte;
            return megabytes > 0 && megabytes < 0.05 ? "< 0,1 Mo" : $"≈ {megabytes:F1} Mo";
        }

        private async Task RefreshQuotaAsync()
        {
            string user = _licenseUser;
            if (IsDisposed || _operation != null) return;
            if (user.Length == 0)
            {
                _quota.Text = "Impossible de déterminer le compte Revit ou Windows.";
                return;
            }
            _quotaRequest?.Cancel();
            using var request = new CancellationTokenSource();
            _quotaRequest = request;
            _quota.Text = "Vérification de l’espace disponible…";
            try
            {
                string jwt = _quotaToken ?? await ValidateLicenseAsync(user, request.Token);
                request.Token.ThrowIfCancellationRequested();
                var client = new GameMepPublishClient(() => jwt);
                var quota = await client.GetStorageQuotaAsync(request.Token);
                if (!request.IsCancellationRequested)
                {
                    _quotaToken = jwt;
                    _quota.Text = quota.RemainingBytes == 0
                        ? $"Quota atteint • 0 Mo disponible sur {quota.LimitGigabytes} Go (Revit et Navisworks)"
                        : $"{GameMepPublishClient.FormatQuotaRemainingMegabytes(quota.RemainingBytes)} Mo disponibles sur {quota.LimitGigabytes} Go (Revit et Navisworks)";
                }
            }
            catch (Exception exception)
            {
                if (!request.IsCancellationRequested)
                {
                    _quotaToken = null;
                    Debug.WriteLine(exception);
                    _quota.Text = "Impossible de vérifier l’espace disponible. Vérifiez la licence.";
                }
            }
            finally
            {
                if (_quotaRequest == request) _quotaRequest = null;
            }
        }

        internal static Task<string> ValidateLicenseAsync(string user, CancellationToken cancellation) =>
            Task.Run(() => NetSupport.ValidateLicense(user, NetSupport.ComputeMachineId()), cancellation);

        private async Task PublishAsync(CancellationToken cancellation)
        {
            string user = _licenseUser;
            if (user.Length == 0)
                throw new InvalidOperationException("Impossible de déterminer le compte Revit ou Windows.");
            _status.Text = "Validation de la licence…";
            _quotaRequest?.Cancel();
            string jwt = await ValidateLicenseAsync(user, cancellation);
            cancellation.ThrowIfCancellationRequested();
            _quotaToken = jwt;
            SetPublicationKey(user);
            var client = new GameMepPublishClient(() => jwt);
            var progress = new Progress<GameMepPublishProgress>(value =>
            {
                if (_operation == null || cancellation.IsCancellationRequested) return;
                _progress.Style = ProgressBarStyle.Continuous;
                _progress.Value = Math.Max(0, Math.Min(100, (int)(100 * value.Percentage)));
                _status.Text = $"{value.Message} {value.Percentage:P0}";
            });
            var share = _webComparison.Checked && _webComparison.Visible
                ? await client.PublishChoiceAsync(_scene, _title, progress, cancellation, "replace",
                    new PublicationChoice { Id = _displayedShare.PublicationId, Name = _title, Revision = _displayedShare.Revision }, true)
                : await client.PublishAsync(_scene, _title, progress, cancellation, _package);
            ShowLinks(share);
            _status.Text = $"Révision {share.Revision} publiée.";
        }

        private void SetPublicationKey(string user)
        {
            _scene.MepGraph.ScenarioModelKey = _scene.SourceDocumentId + ":" + NavisworksWebScene.HashKey(user);
        }

        private void LoadLinks()
        {
            if (_scene == null || _licenseUser.Length == 0)
            {
                ShowLinks(new GameMepShareState());
                return;
            }
            SetPublicationKey(_licenseUser);
            ShowLinks(GameMepPublishClient.Load(_scene.MepGraph));
        }

        private void ShowLinks(GameMepShareState share)
        {
            bool available = share.Revision > 0 && share.ExpiresAtUtc > DateTime.UtcNow;
            _displayedShare = share;
            _webComparison.Visible = available;
            _webComparison.Checked = false;
            _links.Visible = available;
            _viewer.Text = available ? share.ViewerUrl : string.Empty;
            _editor.Text = available ? share.EditorUrl : string.Empty;
        }
        private async Task RunAsync(Func<CancellationToken, Task> action)
        {
            if (_operation != null) return;
            _operation = new CancellationTokenSource();
            _modelList.Columns[0].ReadOnly = true;
            _selection.Enabled = _prepare.Enabled = false;
            _webComparison.Enabled = false;
            _publish.Enabled = _refreshQuota.Enabled = false;
            _progress.Style = ProgressBarStyle.Marquee;
            _progress.Visible = true;
            _close.Text = "Annuler";
            try { await action(_operation.Token); }
            catch (OperationCanceledException) { _status.Text = "Opération annulée."; }
            catch (Exception exception) { _status.Text = exception.Message; }
            finally
            {
                _operation.Dispose();
                _operation = null;
                _progress.Visible = false;
                _prepare.Text = _package != null && !_canPublish ? "Recharger" : "Charger la sélection";
                _prepare.Visible = !_canPublish;
                _publish.Visible = _publish.Enabled = _canPublish;
                _refreshQuota.Enabled = true;
                _modelList.Columns[0].ReadOnly = false;
                _webComparison.Enabled = true;
                _selection.Enabled = true;
                _prepare.Enabled = _modelList.CheckedIndices.Length > 0;
                _close.Text = "Fermer";
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (_operation != null)
            {
                _operation.Cancel();
                e.Cancel = true;
            }
            base.OnFormClosing(e);
            if (!e.Cancel)
            {
                _quotaRequest?.Cancel();
                DeleteTileDirectory();
            }
        }
    }
}
