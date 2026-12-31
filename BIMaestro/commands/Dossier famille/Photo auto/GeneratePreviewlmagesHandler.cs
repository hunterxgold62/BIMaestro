using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using BIMaestro.Localization;

using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Interop;
using Color = System.Windows.Media.Color;
using Grid = System.Windows.Controls.Grid;

namespace Famille
{
    public enum PreviewOverwriteMode
    {
        AskUser = 0,
        OverwriteAll = 1,
        SkipExisting = 2
    }

    internal enum VariantChoice
    {
        A = 0, // Vue existante
        B = 1  // Vue perso normalisée
    }

    public sealed class PreviewGenerationRequest : PreviewImageOptions
    {
        public IReadOnlyList<PreviewEntry> Entries { get; set; } = Array.Empty<PreviewEntry>();
        public string TargetRoot { get; set; }
        public string FamiliesRoot { get; set; }
        public bool SmartRefresh { get; set; }
        internal Func<bool> CanPublish { get; set; }
        internal string RejectedType { get; set; }
        public CancellationToken CancellationToken { get; set; }
        public Action<PreviewGenerationProgress> ProgressCallback { get; set; }
        public Action<string> LogCallback { get; set; }

        public PreviewOverwriteMode OverwriteMode { get; set; } = PreviewOverwriteMode.AskUser;

        public int RevitExportPixelSize { get; set; } = 2400;
        public ImageResolution RevitImageResolution { get; set; } = ImageResolution.DPI_150;

        public bool TryImproveViewIfPossible { get; set; } = true;

        public bool HideAllAnnotationCategories { get; set; } = true;
        public bool HideReferenceCategories { get; set; } = true;
        public bool HideConnectorsByElement { get; set; } = true;

        public bool UseEdges { get; set; } = true;

        public bool TryForceThinLinesToggle { get; set; } = false;

        // Compare A/B
        public bool EnableABCompareChoice { get; set; }
        public int ABCompareBatchSize { get; set; } = 10;
        internal int Failed { get; set; }
        internal int Written { get; set; }

        // The guided family-browser exercise explains the A/B choice in the dialog itself.
        public bool IsTutorial { get; set; }
    }

    public sealed class PreviewEntry
    {
        public string FamilyPath { get; set; }
        public string RelativePath { get; set; }
        internal string SourceStamp { get; set; }
        internal PreviewAngle Angle { get; set; }

        internal string GetTargetPath(string targetRoot)
        {
            var relative = string.IsNullOrWhiteSpace(RelativePath)
                ? Path.GetFileName(FamilyPath) ?? "preview.png"
                : RelativePath;

            var root = Path.GetFullPath(targetRoot).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            var target = Path.GetFullPath(Path.ChangeExtension(Path.Combine(root, relative), ".png"));
            if (Path.IsPathRooted(relative) || !target.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Chemin d'aperçu hors du dossier de destination.");
            return target;
        }
    }

    public sealed class PreviewGenerationProgress
    {
        public int Completed { get; set; }
        public int Failed { get; set; }
        public int Written { get; set; }
        public int Total { get; set; }
        public string CurrentFile { get; set; }
        public bool IsCompleted { get; set; }
        public bool IsCanceled { get; set; }
        public string StopReason { get; set; }
    }

    internal sealed class CompareItem
    {
        public PreviewEntry Entry;
        public string FinalTargetPng;
        public string TempA;
        public string TempB;
        public VariantChoice Choice = VariantChoice.A;
    }

    // ==========================================================
    // WPF : fenêtre de choix A/B (batch)
    // ==========================================================
    internal sealed class CompareChoiceWindow : Window
    {
        private readonly List<CompareItem> _items;
        private readonly Action<string> _log;
        private readonly bool _isTutorial;
        public bool WasCanceled { get; private set; } = false;

        public CompareChoiceWindow(List<CompareItem> items, IntPtr ownerHwnd, Action<string> log, bool isTutorial)
        {
            _items = items ?? new List<CompareItem>();
            _log = log;
            _isTutorial = isTutorial;

            Title = UiLanguage.Get("GeneratePreviewlmagesHandler.BIMaestroPreviewSelectionAB");
            Width = 980;
            Height = 720;
            ResizeMode = ResizeMode.CanResize;
            WindowStartupLocation = WindowStartupLocation.CenterOwner;
            Background = new SolidColorBrush(Color.FromRgb(245, 245, 245));

            Content = BuildUi();
            // Assign ownership before ShowDialog creates the native window.
            if (ownerHwnd != IntPtr.Zero)
                new WindowInteropHelper(this).Owner = ownerHwnd;
        }

        private UIElement BuildUi()
        {
            var root = new DockPanel();

            var header = new Border
            {
                Background = new SolidColorBrush(Color.FromRgb(35, 35, 35)),
                Padding = new Thickness(14),
                Child = new TextBlock
                {
                    Text = UiLanguage.Get("GeneratePreviewlmagesHandler.ForEachFamilyChooseTheImageToKeep"),
                    Foreground = Brushes.White,
                    FontSize = 14,
                    FontWeight = FontWeights.SemiBold
                }
            };
            DockPanel.SetDock(header, Dock.Top);
            root.Children.Add(header);

            if (_isTutorial)
            {
                var tutorialHint = BuildTutorialHint();
                DockPanel.SetDock(tutorialHint, Dock.Top);
                root.Children.Add(tutorialHint);
            }

            var footer = BuildFooter();
            DockPanel.SetDock(footer, Dock.Bottom);
            root.Children.Add(footer);

            var scroll = new ScrollViewer
            {
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
                Margin = new Thickness(12)
            };

            var stack = new StackPanel { Orientation = Orientation.Vertical };
            scroll.Content = stack;

            for (int i = 0; i < _items.Count; i++)
            {
                stack.Children.Add(BuildRow(_items[i], i));
            }

            root.Children.Add(scroll);
            return root;
        }

        private static UIElement BuildTutorialHint()
        {
            var card = new Border
            {
                Background = new SolidColorBrush(Color.FromRgb(255, 243, 180)),
                BorderBrush = Brushes.DarkOrange,
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(8),
                Margin = new Thickness(12, 10, 12, 0),
                Padding = new Thickness(10)
            };
            var layout = new Grid();
            layout.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            layout.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            card.Child = layout;

            var mascot = new Image
            {
                Source = Couleur.RibbonPanelColorScheme.CreateCompanionImage(),
                Width = 42,
                Height = 42,
                Margin = new Thickness(0, 0, 12, 0),
                VerticalAlignment = VerticalAlignment.Top
            };
            Grid.SetColumn(mascot, 0);
            layout.Children.Add(mascot);

            var words = new StackPanel();
            Grid.SetColumn(words, 1);
            layout.Children.Add(words);
            words.Children.Add(new TextBlock
            {
                Text = UiLanguage.Get("GeneratePreviewlmagesHandler.BulbizarreChooseThePreviews"),
                FontSize = 14,
                FontWeight = FontWeights.SemiBold,
                Foreground = Brushes.Black
            });
            words.Children.Add(new TextBlock
            {
                Text = UiLanguage.Get("GeneratePreviewlmagesHandler.CompareEachFamilyAKeepsItsExistingView"),
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 4, 0, 0),
                Foreground = Brushes.Black
            });
            return card;
        }

        private UIElement BuildFooter()
        {
            var panel = new DockPanel
            {
                LastChildFill = false,
                Background = new SolidColorBrush(Color.FromRgb(250, 250, 250)),
            };

            var left = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Left };
            DockPanel.SetDock(left, Dock.Left);

            var btnAllA = new Button { Content = UiLanguage.Get("GeneratePreviewlmagesHandler.AllA"), Margin = new Thickness(0, 0, 8, 0), Padding = new Thickness(12, 6, 12, 6) };
            btnAllA.Click += (_, __) => SetAllChoices(VariantChoice.A);

            var btnAllB = new Button { Content = UiLanguage.Get("GeneratePreviewlmagesHandler.AllB"), Margin = new Thickness(0, 0, 8, 0), Padding = new Thickness(12, 6, 12, 6) };
            btnAllB.Click += (_, __) => SetAllChoices(VariantChoice.B);

            left.Children.Add(btnAllA);
            left.Children.Add(btnAllB);
            panel.Children.Add(left);

            var right = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
            DockPanel.SetDock(right, Dock.Right);

            var btnCancel = new Button { Content = UiLanguage.Get("GeneratePreviewlmagesHandler.Cancel"), Margin = new Thickness(0, 0, 8, 0), Padding = new Thickness(14, 6, 14, 6) };
            btnCancel.Click += (_, __) =>
            {
                WasCanceled = true;
                try { DialogResult = false; } catch { Close(); }
            };

            var btnOk = new Button
            {
                Content = UiLanguage.Get("GeneratePreviewlmagesHandler.ConfirmKeepSelections"),
                Padding = new Thickness(16, 6, 16, 6),
                Background = new SolidColorBrush(Color.FromRgb(40, 120, 255)),
                Foreground = Brushes.White
            };
            btnOk.Click += (_, __) =>
            {
                WasCanceled = false;
                try { DialogResult = true; } catch { Close(); }
            };

            right.Children.Add(btnCancel);
            right.Children.Add(btnOk);
            panel.Children.Add(right);

            // ✅ Padding déplacé ici
            return new Border
            {
                Background = new SolidColorBrush(Color.FromRgb(250, 250, 250)),
                Padding = new Thickness(12),
                Child = panel
            };
        }

        private UIElement BuildRow(CompareItem item, int index)
        {
            string famName = "";
            try { famName = Path.GetFileNameWithoutExtension(item?.Entry?.FamilyPath ?? "") ?? ""; } catch { famName = ""; }
            if (string.IsNullOrWhiteSpace(famName)) famName = item?.Entry?.FamilyPath ?? UiLanguage.Get("GeneratePreviewlmagesHandler.Family");

            var border = new Border
            {
                Background = Brushes.White,
                BorderBrush = new SolidColorBrush(Color.FromRgb(220, 220, 220)),
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(8),
                Padding = new Thickness(10),
                Margin = new Thickness(0, 0, 0, 12)
            };

            var outer = new StackPanel { Orientation = Orientation.Vertical };
            border.Child = outer;

            outer.Children.Add(new TextBlock
            {
                Text = famName,
                FontSize = 14,
                FontWeight = FontWeights.SemiBold,
                Margin = new Thickness(0, 0, 0, 8),
                Foreground = new SolidColorBrush(Color.FromRgb(30, 30, 30))
            });

            var grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var panelA = BuildVariantPanel(item, index, VariantChoice.A, UiLanguage.Get("GeneratePreviewlmagesHandler.AExistingView"), item.TempA);
            var panelB = BuildVariantPanel(item, index, VariantChoice.B, UiLanguage.Get("GeneratePreviewlmagesHandler.BNormalizedView"), item.TempB);

            Grid.SetColumn(panelA, 0);
            Grid.SetColumn(panelB, 1);
            grid.Children.Add(panelA);
            grid.Children.Add(panelB);

            outer.Children.Add(grid);

            return border;
        }

        private UIElement BuildVariantPanel(CompareItem item, int index, VariantChoice v, string title, string imagePath)
        {
            var wrap = new Border
            {
                BorderBrush = new SolidColorBrush(Color.FromRgb(235, 235, 235)),
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(8),
                Margin = new Thickness(v == VariantChoice.A ? 0 : 8, 0, v == VariantChoice.A ? 8 : 0, 0),
                Padding = new Thickness(8)
            };

            var stack = new StackPanel { Orientation = Orientation.Vertical };
            wrap.Child = stack;

            stack.Children.Add(new TextBlock
            {
                Text = title,
                FontWeight = FontWeights.SemiBold,
                Margin = new Thickness(0, 0, 0, 4),
                Foreground = new SolidColorBrush(Color.FromRgb(60, 60, 60))
            });

            // ✅ DIAG : existence + taille + chemin visible
            string diag = BuildFileDiag(imagePath);
            var diagTxt = new TextBlock
            {
                Text = diag,
                FontSize = 11,
                Foreground = Brushes.Gray,
                Margin = new Thickness(0, 0, 0, 6),
                TextTrimming = TextTrimming.CharacterEllipsis
            };
            diagTxt.ToolTip = imagePath ?? "";
            stack.Children.Add(diagTxt);

            var img = new Image
            {
                Width = 420,
                Height = 320,
                Stretch = Stretch.Uniform,
                SnapsToDevicePixels = true
            };

            string failReason;
            var bmp = TryLoadBitmapRobust(imagePath, decodePixelWidth: 700, _log, out failReason);

            if (bmp != null)
            {
                img.Source = bmp;
            }
            else
            {
                stack.Children.Add(new TextBlock
                {
                    Text = UiLanguage.Get("GeneratePreviewlmagesHandler.ImageNotLoaded"),
                    Foreground = Brushes.Gray,
                    Margin = new Thickness(0, 0, 0, 6),
                    ToolTip = (failReason ?? "") + "\n" + (imagePath ?? "")
                });

                try { _log?.Invoke($"ℹ️ WPF load fail: {failReason} | {imagePath}"); } catch { }
            }

            stack.Children.Add(img);

            var rb = new RadioButton
            {
                Content = (v == VariantChoice.A) ? UiLanguage.Get("GeneratePreviewlmagesHandler.ChooseA") : UiLanguage.Get("GeneratePreviewlmagesHandler.ChooseB"),
                GroupName = "choice_" + index,
                Margin = new Thickness(0, 8, 0, 0),
                FontSize = 13
            };

            rb.IsChecked = (item.Choice == v);
            rb.Checked += (_, __) => item.Choice = v;

            stack.Children.Add(rb);

            return wrap;
        }

        private void SetAllChoices(VariantChoice choice)
        {
            foreach (var it in _items)
                it.Choice = choice;

            try { Content = BuildUi(); } catch { }
        }

        private static string BuildFileDiag(string path)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(path))
                    return "Path: (null)";

                bool exists = File.Exists(path);
                if (!exists)
                    return "EXISTE: NON";

                var fi = new FileInfo(path);
                return $"EXISTE: OUI | Taille: {fi.Length} octets";
            }
            catch
            {
                return "DIAG: erreur";
            }
        }

        // ✅ La méthode importante : on arrête de “cacher” l’erreur.
        private static BitmapSource TryLoadBitmapRobust(string path, int decodePixelWidth, Action<string> log, out string failReason)
        {
            failReason = null;

            try
            {
                if (string.IsNullOrWhiteSpace(path))
                {
                    failReason = "Path null/empty";
                    return null;
                }

                if (!File.Exists(path))
                {
                    failReason = "File.Exists = false";
                    return null;
                }

                Exception last = null;

                for (int attempt = 0; attempt < 15; attempt++)
                {
                    try
                    {
                        // IMPORTANT: ReadWrite pour tolérer un lock “soft”
                        using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                        {
                            if (fs.Length <= 0)
                                throw new IOException("File length = 0");

                            var decoder = BitmapDecoder.Create(
                                fs,
                                BitmapCreateOptions.PreservePixelFormat,
                                BitmapCacheOption.OnLoad);

                            var frame = decoder.Frames[0];

                            BitmapSource src = frame;

                            // downscale affichage (pas obligatoire, mais évite de charger trop gros)
                            if (decodePixelWidth > 0 && frame.PixelWidth > decodePixelWidth)
                            {
                                double s = (double)decodePixelWidth / frame.PixelWidth;
                                var tb = new TransformedBitmap(frame, new ScaleTransform(s, s));
                                tb.Freeze();
                                src = tb;
                            }

                            // conversion sûre
                            var conv = new FormatConvertedBitmap(src, PixelFormats.Bgra32, null, 0);
                            conv.Freeze();
                            return conv;
                        }
                    }
                    catch (Exception ex)
                    {
                        last = ex;
                        Thread.Sleep(80);
                    }
                }

                // Après retries : on expose l’erreur
                try
                {
                    var fi = new FileInfo(path);
                    failReason = $"{last?.GetType().Name}: {last?.Message} | size={fi.Length}";
                }
                catch
                {
                    failReason = $"{last?.GetType().Name}: {last?.Message}";
                }

                return null;
            }
            catch (Exception ex)
            {
                failReason = $"{ex.GetType().Name}: {ex.Message}";
                try { log?.Invoke($"ℹ️ TryLoadBitmapRobust fatal: {failReason} | {path}"); } catch { }
                return null;
            }
        }
    }


    // ==========================================================
    // Handler
    // ==========================================================
    public class GeneratePreviewImagesHandler : IExternalEventHandler
    {
        public PreviewGenerationRequest Request { get; set; }

        private PreviewOverwriteMode? _resolvedOverwriteMode = null;
        private bool _stopRequested = false;
        private UIApplication _activeApplication;
        private PreviewGenerationRequest _activeRequest;
        private string _tempRoot;
        private List<CompareItem> _pending;
        private int _completed;
        private bool _processing;

        public void Execute(UIApplication uiapp)
        {
            var req = Request;
            if (uiapp == null || req == null || req.Entries == null || req.Entries.Count == 0)
                return;

            if (_activeRequest != null)
                return;

            _stopRequested = false;
            _resolvedOverwriteMode = null;
            _activeRequest = req;
            _completed = 0;
            _pending = new List<CompareItem>();
            _tempRoot = null;

            try
            {
                if (StopIfNoDocument(uiapp)) return;
                if (req.TryForceThinLinesToggle)
                    TryToggleThinLines(uiapp, req.LogCallback);

                if (string.IsNullOrWhiteSpace(req.TargetRoot))
                    throw new InvalidOperationException("Dossier d'export non défini.");

                // Chaque session possède son répertoire. Revit peut ajouter un suffixe à ses PNG.
                // N'explorer que ce répertoire, jamais le contenu d'un dossier de l'utilisateur.
                _tempRoot = Path.Combine(req.TargetRoot, ".bim-preview-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(_tempRoot);

                // One family per Revit idle event lets WPF render progress and accept Cancel.
                uiapp.Idling += ProcessNextPreviewOnIdle;
                _activeApplication = uiapp;
            }
            catch (Exception ex)
            {
                _stopRequested = true;
                SafeLog(req.LogCallback, $"⚠️ Export interrompu : {ex.Message}");
                FinishActiveRequest();
            }
        }

        private void ProcessNextPreviewOnIdle(object sender, Autodesk.Revit.UI.Events.IdlingEventArgs e)
        {
            if (_processing || _activeRequest == null)
                return;

            _processing = true;
            try
            {
                var req = _activeRequest;
                int total = req.Entries.Count;
                if (_stopRequested || req.CancellationToken.IsCancellationRequested)
                {
                    FinishActiveRequest();
                    return;
                }

                // The user can close the last project between two idle events.
                if (StopIfNoDocument(_activeApplication)) return;

                var entry = req.Entries[_completed];
                PublishProgress(req, _completed, total, entry?.FamilyPath);
                if (!TryProcessEntry(_activeApplication, entry, req, _tempRoot, out CompareItem compareItem, out string error))
                {
                    req.Failed++;
                    if (!string.IsNullOrWhiteSpace(error))
                        SafeLog(req.LogCallback, $"⚠️ {Path.GetFileName(entry?.FamilyPath ?? "")} : {error}");
                }
                else if (req.EnableABCompareChoice && compareItem != null)
                {
                    _pending.Add(compareItem);
                    if (_pending.Count >= Math.Max(1, req.ABCompareBatchSize))
                    {
                        if (!ResolvePendingChoices(_activeApplication, req, _pending))
                            _stopRequested = true;
                        _pending.Clear();
                    }
                }

                _completed++;
                PublishProgress(req, _completed, total, entry?.FamilyPath);
                if (!_stopRequested && !req.CancellationToken.IsCancellationRequested && _completed < total)
                {
                    // Without this, Revit can wait for mouse movement between two files.
                    // Only ask for a further idle event while the batch still has work.
                    e.SetRaiseWithoutDelay();
                    return;
                }

                if (!_stopRequested && !req.CancellationToken.IsCancellationRequested &&
                    req.EnableABCompareChoice && _pending.Count > 0 &&
                    !ResolvePendingChoices(_activeApplication, req, _pending))
                    _stopRequested = true;
                FinishActiveRequest();
            }
            catch (Exception ex)
            {
                SafeLog(_activeRequest?.LogCallback, $"⚠️ Export interrompu : {ex.Message}");
                _stopRequested = true;
                FinishActiveRequest();
            }
            finally
            {
                _processing = false;
            }
        }

        private bool StopIfNoDocument(UIApplication app)
        {
            // In Revit 2024, ProjectBrowser throws from DocumentChanged during
            // transactions in a background RFA when no UI document is active.
            if (app.ActiveUIDocument?.Document?.IsValidObject == true) return false;

            _stopRequested = true;
            FinishActiveRequest(UiLanguage.T(
                "Ouvrez un document Revit puis relancez l’export des aperçus.",
                "Open a Revit document and restart the preview export."));
            return true;
        }

        private void FinishActiveRequest(string stopReason = null)
        {
            var req = _activeRequest;
            if (req == null)
                return;

            if (_activeApplication != null)
                _activeApplication.Idling -= ProcessNextPreviewOnIdle;
            if (!string.IsNullOrWhiteSpace(_tempRoot))
                TryDeleteDirectory(_tempRoot);

            if (req.RejectedType != null)
            {
                stopReason = req.RejectedType;
                req.Failed = Math.Max(1, req.Failed);
            }
            bool canceled = _stopRequested || req.CancellationToken.IsCancellationRequested;
            _activeRequest = null;
            _activeApplication = null;
            _pending = null;
            _tempRoot = null;
            Request = null;
            PublishProgress(req, _completed, req.Entries.Count, null, isCompleted: true, isCanceled: canceled, stopReason: stopReason);
        }

        public string GetName() => nameof(GeneratePreviewImagesHandler);

        // ==========================================================
        // Entry processing
        // ==========================================================
        private bool TryProcessEntry(UIApplication uiapp, PreviewEntry entry, PreviewGenerationRequest req, string tempRoot, out CompareItem compareItem, out string error)
        {
            compareItem = null;
            error = null;

            if (entry == null || string.IsNullOrWhiteSpace(entry.FamilyPath))
            {
                error = "Entrée invalide.";
                return false;
            }

            if (string.IsNullOrWhiteSpace(req.TargetRoot))
            {
                error = "Dossier miroir non défini.";
                return false;
            }

            if (!File.Exists(entry.FamilyPath))
            {
                error = "Fichier introuvable.";
                return false;
            }

            string finalTarget;
            try
            {
                finalTarget = entry.GetTargetPath(req.TargetRoot);
                if (!ShouldWriteTarget(finalTarget, entry, req, uiapp)) return true;
                if (FamilyThumbnailProvider.AlreadyOpen(uiapp.Application, entry.FamilyPath))
                {
                    error = "Famille ouverte dans Revit. Fermez-la avant de relancer l'export.";
                    return false;
                }
                entry.SourceStamp = PreviewRefresh.Stamp(entry.FamilyPath);
                entry.Angle = PreviewRefresh.ReadAngle(entry.FamilyPath, finalTarget);
                Directory.CreateDirectory(Path.GetDirectoryName(finalTarget));
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }

            try
            {
                if (IsSavedInNewerRevitVersion(uiapp.Application, entry.FamilyPath))
                {
                    error = "Famille enregistrée dans une version Revit plus récente (impossible à ouvrir).";
                    return false;
                }
            }
            catch (Exception ex)
            {
                SafeLog(req.LogCallback, $"ℹ️ Info version ignorée : {ex.Message}");
            }

            using var guard = req.CanPublish != null && PreviewWorkerFiles.WorkerDirectory != null
                ? new TypeFailureGuard(uiapp, req) : null;
            Document famDoc = null;
            TransactionGroup previewChanges = null;

            try
            {
                famDoc = uiapp.Application.OpenDocumentFile(entry.FamilyPath);
                if (req.RejectedType != null) { error = req.RejectedType; return false; }
                if (famDoc == null || !famDoc.IsFamilyDocument)
                {
                    error = "Fichier non reconnu comme famille.";
                    return false;
                }

                if (req.TryImproveViewIfPossible && req.HideConnectorsByElement)
                {
                    previewChanges = new TransactionGroup(famDoc, "Aperçu temporaire BIMaestro");
                    if (previewChanges.Start() != TransactionStatus.Started)
                        throw new InvalidOperationException("Impossible de préparer la vue temporaire.");
                    RemovePreviewConnectors(famDoc, req.LogCallback);
                }

                // Une vue par défaut, un second essai seulement si le contrôle échoue.
                string output = Path.Combine(tempRoot, _completed.ToString());
                if (!req.EnableABCompareChoice &&
                    famDoc.OwnerFamily?.FamilyCategory?.Id == new ElementId(BuiltInCategory.OST_ProfileFamilies))
                {
                    var profile = Path.Combine(output, "profile.png");
                    if (!RenderProfile(famDoc, profile, req))
                    {
                        error = UiLanguage.T("Section de profil vide.", "Empty profile section.");
                        return false;
                    }
                    PublishImage(profile, finalTarget, req, entry);
                    return true;
                }
                if (!req.EnableABCompareChoice)
                {
                    var view = entry.Angle == PreviewAngle.Saved ? GetExisting3DView(famDoc, out _) : null;
                    bool useSaved = view != null && !view.IsPerspective;
                    if (!useSaved) view = GetOrCreatePreview3DView(famDoc, req.LogCallback, out error);
                    if (view == null) return false;
                    ElementId hiddenHost = null;
                    if (req.TryImproveViewIfPossible)
                    {
                        PrepareViewForExport(famDoc, view, req, !useSaved, req.LogCallback);
                        hiddenHost = CleanViewForThumbnailIfPossible(famDoc, view, req, req.LogCallback);
                        if (!useSaved) ConfigurePreviewOrientation(famDoc, view, false, 0, req.LogCallback, entry.Angle);
                    }

                    string staged = Path.Combine(output, "family.png");
                    if (!RenderChecked(famDoc, view, staged, req, entry.Angle, hiddenHost, out error)) return false;
                    if (req.CancellationToken.IsCancellationRequested) return true;
                    PublishImage(staged, finalTarget, req, entry);
                    return true;
                }

                string outA = Path.Combine(output, "A", "family.png");
                string outB = Path.Combine(output, "B", "family.png");

                var viewExisting = GetExisting3DView(famDoc, out var viewErrA2);
                if (viewExisting == null)
                {
                    error = viewErrA2 ?? "Aucune vue 3D existante exportable (A).";
                    return false;
                }

                var viewCustom = GetOrCreatePreview3DView(famDoc, req.LogCallback, out var viewErrB2);
                if (viewCustom == null)
                {
                    error = viewErrB2 ?? "Impossible de créer/obtenir une vue 3D (B).";
                    return false;
                }

                if (req.TryImproveViewIfPossible)
                {
                    PrepareViewForExport(famDoc, viewExisting, req, forceDisplayOptions: false, req.LogCallback);
                    CleanViewForThumbnailIfPossible(famDoc, viewExisting, req, req.LogCallback);

                    PrepareViewForExport(famDoc, viewCustom, req, forceDisplayOptions: true, req.LogCallback);
                    CleanViewForThumbnailIfPossible(famDoc, viewCustom, req, req.LogCallback);
                    ConfigurePreviewOrientation(famDoc, viewCustom, useSectionBox: true, sectionPadFactor: 0.35, req.LogCallback);

                }

                if (!ExportPreview(famDoc, viewExisting, outA, req))
                {
                    error = "Export A impossible.";
                    return false;
                }
                ProcessExport(famDoc, viewExisting, outA, req);
                WaitForFileReady(outA, 5000);

                if (!ExportPreview(famDoc, viewCustom, outB, req))
                {
                    error = "Export B impossible.";
                    return false;
                }
                ProcessExport(famDoc, viewCustom, outB, req);
                WaitForFileReady(outB, 5000);

                compareItem = new CompareItem
                {
                    Entry = entry,
                    FinalTargetPng = finalTarget,
                    TempA = outA,
                    TempB = outB,
                    Choice = VariantChoice.A
                };

                return true;
            }
            catch (Autodesk.Revit.Exceptions.InvalidOperationException ex)
            {
                error = $"API Revit : {ex.Message}";
                return false;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }
            finally
            {
                try
                {
                    if (previewChanges?.GetStatus() == TransactionStatus.Started)
                        previewChanges.RollBack();
                }
                catch (Exception ex) { SafeLog(req.LogCallback, "Annulation de la vue temporaire : " + ex.Message); }
                finally
                {
                    try { previewChanges?.Dispose(); } catch { }
                    try { famDoc?.Close(false); }
                    catch (Exception ex) { SafeLog(req.LogCallback, "Fermeture de la famille : " + ex.Message); }
                }
            }
        }

        // ==========================================================
        // Resolve choices
        // ==========================================================
        private bool ResolvePendingChoices(UIApplication uiapp, PreviewGenerationRequest req, List<CompareItem> pending)
        {
            try
            {
                if (pending == null || pending.Count == 0) return true;

                // ✅ double sécurité : s'assurer que les fichiers existent et sont lisibles AVANT d'afficher
                foreach (var it in pending)
                {
                    WaitForFileReady(it.TempA, 4000);
                    WaitForFileReady(it.TempB, 4000);
                }

                var browser = FamilyBrowserCommand.MainWindowRef;
                var ownerHwnd = browser?.IsVisible == true
                    ? new WindowInteropHelper(browser).Handle
                    : uiapp.MainWindowHandle;
                var wnd = new CompareChoiceWindow(pending, ownerHwnd, req.LogCallback, req.IsTutorial);
                bool? ok = null;
                try { ok = wnd.ShowDialog(); } catch { ok = false; }

                if (ok != true || wnd.WasCanceled)
                {
                    SafeLog(req.LogCallback, "⛔ Choix annulé : arrêt de l’export.");
                    return false;
                }

                foreach (var it in pending)
                {
                    try
                    {
                        string chosen = (it.Choice == VariantChoice.A) ? it.TempA : it.TempB;

                        Directory.CreateDirectory(Path.GetDirectoryName(it.FinalTargetPng) ?? req.TargetRoot);
                        it.Entry.Angle = it.Choice == VariantChoice.A ? PreviewAngle.Saved : PreviewAngle.Standard;
                        PublishImage(chosen, it.FinalTargetPng, req, it.Entry);

                        TryDeleteFile(it.TempA);
                        TryDeleteFile(it.TempB);

                        SafeLog(req.LogCallback, $"✅ Choix {(it.Choice == VariantChoice.A ? "A" : "B")} : {Path.GetFileName(it.FinalTargetPng)}");
                    }
                    catch (Exception ex)
                    {
                        req.Failed++;
                        SafeLog(req.LogCallback, $"⚠️ Choix non appliqué : {ex.Message}");
                    }
                }

                return true;
            }
            catch (Exception ex)
            {
                SafeLog(req.LogCallback, $"⚠️ Fenêtre de choix : {ex.Message}");
                return false;
            }
        }

        // Seulement pendant l'ouverture et le traitement d'une famille dans
        // le processus HD. Ne jamais valider la suppression d'un type.
        private static bool IsTypeDeletion(FailureMessageAccessor failure)
        {
            var id = failure.GetFailureDefinitionId();
            return id.Equals(BuiltInFailures.FamilyFailures.DeletingBadFamType) ||
                   id.Equals(BuiltInFailures.FamilyFailures.DeletingBadFamTypeDumped);
        }

        private sealed class TypeFailureGuard : IDisposable
        {
            private readonly UIApplication _ui;
            private readonly PreviewGenerationRequest _request;

            internal TypeFailureGuard(UIApplication ui, PreviewGenerationRequest request)
            {
                _ui = ui;
                _request = request;
                _ui.Application.FailuresProcessing += OnFailure;
                _ui.DialogBoxShowing += OnDialog;
            }

            private void OnFailure(object sender, Autodesk.Revit.DB.Events.FailuresProcessingEventArgs args)
            {
                var accessor = args.GetFailuresAccessor();
                var messages = accessor.GetFailureMessages();
                var failure = messages.FirstOrDefault(IsTypeDeletion);
                if (failure == null)
                {
                    // In the isolated preview worker, acknowledge only duplicate-instance
                    // warnings from the family. Leave the geometry and all other failures alone.
                    foreach (var warning in messages)
                    {
                        if (warning.GetSeverity() != FailureSeverity.Warning ||
                            !warning.GetFailureDefinitionId().Equals(BuiltInFailures.OverlapFailures.DuplicateInstances))
                            continue;
                        SafeLog(_request.LogCallback, warning.GetDescriptionText());
                        accessor.DeleteWarning(warning);
                    }
                    return;
                }
                _request.RejectedType = failure.GetDescriptionText();
                var options = accessor.GetFailureHandlingOptions();
                options.SetClearAfterRollback(true);
                accessor.SetFailureHandlingOptions(options);
                args.SetProcessingResult(FailureProcessingResult.ProceedWithRollBack);
            }

            private void OnDialog(object sender, Autodesk.Revit.UI.Events.DialogBoxShowingEventArgs args)
            {
                string message = (args as Autodesk.Revit.UI.Events.TaskDialogShowingEventArgs)?.Message ??
                    (args as Autodesk.Revit.UI.Events.MessageBoxShowingEventArgs)?.Message;
                if (string.IsNullOrEmpty(message)) return;
                if (!(message.IndexOf("Impossible de créer le type", StringComparison.OrdinalIgnoreCase) >= 0 &&
                      (message.IndexOf("va être supprimé", StringComparison.OrdinalIgnoreCase) >= 0 ||
                       message.IndexOf("sera supprimé", StringComparison.OrdinalIgnoreCase) >= 0)) &&
                    !(message.IndexOf("can't make type", StringComparison.OrdinalIgnoreCase) >= 0 &&
                      message.IndexOf("will be deleted", StringComparison.OrdinalIgnoreCase) >= 0)) return;
                _request.RejectedType = message;
                args.OverrideResult((int)TaskDialogResult.Cancel);
            }

            public void Dispose()
            {
                _ui.DialogBoxShowing -= OnDialog;
                _ui.Application.FailuresProcessing -= OnFailure;
            }
        }

        // Les avertissements ne sont traités que pour nos propres transactions
        // temporaires dans le RFA de rendu. Aucun gestionnaire global dans Revit.
        private sealed class PreviewFailures : IFailuresPreprocessor
        {
            private readonly Action<string> _log;
            internal PreviewFailures(Action<string> log) => _log = log;
            public FailureProcessingResult PreprocessFailures(FailuresAccessor accessor)
            {
                foreach (var failure in accessor.GetFailureMessages())
                {
                    SafeLog(_log, failure.GetDescriptionText());
                    if (IsTypeDeletion(failure) || failure.GetSeverity() != FailureSeverity.Warning)
                        return FailureProcessingResult.ProceedWithRollBack;
                    accessor.DeleteWarning(failure);
                }
                return FailureProcessingResult.Continue;
            }
        }

        private static TransactionStatus CommitPreview(Transaction tx, Action<string> log)
        {
            var options = tx.GetFailureHandlingOptions();
            options.SetClearAfterRollback(true);
            options.SetFailuresPreprocessor(new PreviewFailures(log));
            return tx.Commit(options);
        }

        private static bool RenderChecked(Document doc, View3D view, string path,
            PreviewGenerationRequest req, PreviewAngle angle, ElementId hiddenHost, out string error)
        {
            error = null;
            for (int attempt = 0; attempt < 2; attempt++)
            {
                if (req.CancellationToken.IsCancellationRequested || req.CanPublish?.Invoke() == false)
                    return false;
                if (attempt == 0 && angle == PreviewAngle.Auto && hiddenHost == null &&
                    req.TryImproveViewIfPossible && req.HideReferenceCategories &&
                    doc.OwnerFamily?.FamilyPlacementType == FamilyPlacementType.OneLevelBasedHosted &&
                    TryRenderHostedDetail(doc, view, path, req)) return true;

                if (attempt != 0)
                {
                    SafeLog(req.LogCallback, "HD · " + error + " · " + UiLanguage.T("second essai", "retry"));
                    using var tx = new Transaction(doc, "Autre rendu temporaire");
                    tx.Start();
                    if ((error == "empty" || error == "white") && hiddenHost != null)
                        RestoreHost(doc, view, hiddenHost);
                    else
                        view.DisplayStyle = DisplayStyle.Shading;
                    if (CommitPreview(tx, req.LogCallback) != TransactionStatus.Committed)
                        return false;
                    if (angle == PreviewAngle.Auto)
                        ConfigurePreviewOrientation(doc, view, false, 0, req.LogCallback, PreviewAngle.Turn180);
                    TryDeleteFile(path);
                }

                if (!ExportPreview(doc, view, path, req))
                {
                    if (attempt == 0 && hiddenHost != null)
                    {
                        error = "empty";
                        continue;
                    }
                    error = "Export PNG impossible.";
                    return false;
                }
                try { error = ProcessExport(doc, view, path, req); }
                catch (InvalidDataException) when (req.TryImproveViewIfPossible && req.MakeBackgroundTransparent) { error = "empty"; }
                if (error == null || !req.TryImproveViewIfPossible || !req.MakeBackgroundTransparent) return true;
            }
            error = UiLanguage.T("Aperçu incertain après deux essais. Image existante conservée.",
                "Preview rejected after two attempts. Existing image kept.") + " (" + error + ")";
            return false;
        }

        // Seul le support physique unique d'une famille hébergée est éligible.
        // Un nom "mural" ou une famille sur plan de travail ne suffit pas.
        private static ElementId FindHostCategory(Document doc, View3D view)
        {
            var owner = doc.OwnerFamily;
            if (owner?.FamilyPlacementType != FamilyPlacementType.OneLevelBasedHosted) return null;
            var hosts = new FilteredElementCollector(doc).WhereElementIsNotElementType()
                .OfType<HostObject>().Take(2).ToList();
            if (hosts.Count != 1) return null;
            var host = hosts[0];
            if (!(host is Wall || host is Floor || host is RoofBase || host is Ceiling)) return null;
            var id = host.Category?.Id;
            if (id == null || id == owner.FamilyCategory?.Id || host.IsHidden(view) ||
                !view.CanCategoryBeHidden(id) || view.GetCategoryHidden(id)) return null;

            return id;
        }

        // Dans le gabarit Revit basé sur une face, l'hôte de démonstration
        // est une extrusion de 8 × 8 × 1 pieds sous le plan de référence.
        // Limiter la reconnaissance à cette empreinte et à un seul candidat.
        private static ElementId HideFaceTemplate(Document doc)
        {
            var owner = doc.OwnerFamily;
            if (owner?.FamilyPlacementType != FamilyPlacementType.WorkPlaneBased ||
                owner.get_Parameter(BuiltInParameter.FAMILY_HOSTING_BEHAVIOR)?.AsInteger() != 5)
                return null;
            var forms = new FilteredElementCollector(doc).WhereElementIsNotElementType()
                .Where(e => e is FamilyInstance || e is ImportInstance ||
                    (e is GenericForm form && form.IsSolid)).ToList();
            if (forms.Count < 2) return null;
            var candidates = forms.OfType<Extrusion>().Where(e =>
            {
                if (e.Category != null || e.Subcategory != null || !e.Visible || e.Pinned) return false;
                var box = e.get_BoundingBox(null);
                return box != null && box.Min.DistanceTo(new XYZ(-4, -4, -1)) < .001 &&
                       box.Max.DistanceTo(new XYZ(4, 4, 0)) < .001;
            }).Take(2).ToList();
            if (candidates.Count != 1) return null;
            var host = candidates[0];
            var visible = host.get_Parameter(BuiltInParameter.IS_VISIBLE_PARAM);
            if (visible == null || visible.IsReadOnly || visible.AsInteger() != 1 ||
                doc.FamilyManager.GetAssociatedFamilyParameter(visible) != null) return null;
            // HideElements est ignoré lors de l'export en aperçu de visibilité.
            return visible.Set(0) ? host.Id : null;
        }

        private static void RestoreHost(Document doc, View3D view, ElementId id)
        {
            if (doc.GetElement(id) is Extrusion form)
                form.get_Parameter(BuiltInParameter.IS_VISIBLE_PARAM).Set(1);
            else
                view.SetCategoryHidden(id, false);
        }

        private static void UseFinePipeEdges(Document doc, View3D view)
        {
            var id = doc.OwnerFamily?.FamilyCategory?.Id;
            if (id != new ElementId(BuiltInCategory.OST_PipeAccessory) &&
                id != new ElementId(BuiltInCategory.OST_PipeFitting)) return;

            // Les réglages de projection des sous-catégories peuvent primer
            // sur ceux de la famille. Seule la vue temporaire est modifiée.
            using var fine = new OverrideGraphicSettings();
            fine.SetProjectionLineWeight(1);
            void FineCategory(Category category)
            {
                try { view.SetCategoryOverrides(category.Id, fine); }
                catch (Autodesk.Revit.Exceptions.ArgumentException) { }
                catch (Autodesk.Revit.Exceptions.InvalidOperationException) { }
            }
            foreach (Category category in doc.Settings.Categories)
            {
                if (category.CategoryType != CategoryType.Model) continue;
                FineCategory(category);
                foreach (Category child in category.SubCategories) FineCategory(child);
            }
            // Certaines versions refusent les réglages par élément en mode
            // famille. Dans ce cas les réglages par catégorie suffisent.
            foreach (var e in new FilteredElementCollector(doc).WhereElementIsNotElementType()
                .Where(e => e is GenericForm || e is FamilyInstance).ToList())
            {
                try { view.SetElementOverrides(e.Id, fine); }
                catch (Autodesk.Revit.Exceptions.ArgumentException) { }
                catch (Autodesk.Revit.Exceptions.InvalidOperationException) { break; }
            }
        }

        // Les familles de profils interdisent la création d'une vue 3D. Leurs
        // courbes de détail natives définissent la section, hors plans de référence.
        private static bool RenderProfile(Document doc, string path, PreviewGenerationRequest req)
        {
            var contours = new FilteredElementCollector(doc).OfClass(typeof(CurveElement))
                .OfType<DetailCurve>().Select(c => c.GeometryCurve)
                .Where(c => c != null && c.IsBound).Select(c => c.Tessellate()).ToList();
            var points = contours.SelectMany(c => c).ToList();
            if (points.Count < 2) return false;
            double minX = points.Min(pt => pt.X), maxX = points.Max(pt => pt.X);
            double minY = points.Min(pt => pt.Y), maxY = points.Max(pt => pt.Y);
            double span = Math.Max(maxX - minX, maxY - minY);
            if (span < 1e-8) return false;

            const int size = 1536;
            double scale = size * .88 / span;
            System.Windows.Point Project(XYZ pt) => new System.Windows.Point(
                size * .5 + (pt.X - (minX + maxX) * .5) * scale,
                size * .5 - (pt.Y - (minY + maxY) * .5) * scale);
            var visual = new DrawingVisual();
            using (var dc = visual.RenderOpen())
            {
                if (!req.MakeBackgroundTransparent && !req.TransparentBackground)
                    dc.DrawRectangle(Brushes.White, null, new Rect(0, 0, size, size));
                var pen = new System.Windows.Media.Pen(new SolidColorBrush(Color.FromRgb(47, 62, 78)), 9)
                    { StartLineCap = PenLineCap.Round, EndLineCap = PenLineCap.Round };
                foreach (var line in contours)
                    for (int i = 1; i < line.Count; i++)
                        dc.DrawLine(pen, Project(line[i - 1]), Project(line[i]));
            }
            var bitmap = new RenderTargetBitmap(size, size, 96, 96, PixelFormats.Pbgra32);
            bitmap.Render(visual);
            var png = new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(bitmap));
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            using (var stream = File.Create(path)) png.Save(stream);
            return PreviewImageProcessor.ProcessChecked(path, req) == null;
        }

        private static bool HasModelComponents(Document doc)
        {
            var detail = new ElementId(BuiltInCategory.OST_DetailComponents);
            return new FilteredElementCollector(doc).WhereElementIsNotElementType()
                .Any(e => e.Category?.CategoryType == CategoryType.Model && e.Category.Id != detail &&
                    (e is FamilyInstance || e is ImportInstance || e is DirectShape ||
                        (e is GenericForm form && form.IsSolid)));
        }

        // Les réservations peuvent n'avoir qu'une découpe 3D et un symbole de détail.
        // Préférer alors une vue orthogonale au support. En cas de doute, la vue
        // 3D d'origine reste disponible avec son support et sa découpe.
        private static bool TryRenderHostedDetail(Document doc, View3D model, string path, PreviewGenerationRequest req)
        {
            try
            {
                var id = FindHostCategory(doc, model);
                if (id == null || HasModelComponents(doc)) return false;
                var symbols = new FilteredElementCollector(doc).OfClass(typeof(FamilyInstance))
                    .OfCategory(BuiltInCategory.OST_DetailComponents).ToElements();
                if (symbols.Count == 0) return false;

                bool wall = id == new ElementId(BuiltInCategory.OST_Walls);
                var normal = wall ? new FilteredElementCollector(doc).OfClass(typeof(Wall))
                    .Cast<Wall>().First().Orientation : XYZ.BasisZ;
                // Un symbole imbriqué peut être commun à plusieurs vues (OwnerViewId = -1).
                var plane = new FilteredElementCollector(doc).OfClass(typeof(View)).Cast<View>()
                    .Where(v => !v.IsTemplate && v.ViewType == (wall ? ViewType.Elevation : ViewType.FloorPlan)
                        && Math.Abs(v.ViewDirection.DotProduct(normal)) > .99
                        && symbols.Any(s => s.OwnerViewId == v.Id || s.OwnerViewId == ElementId.InvalidElementId))
                    .OrderBy(v => v.ViewDirection.Y).FirstOrDefault();
                if (plane == null) return false;

                using (var tx = new Transaction(doc, "Symbole temporaire"))
                {
                    if (tx.Start() != TransactionStatus.Started) return false;
                    plane.ViewTemplateId = ElementId.InvalidElementId;
                    plane.Scale = 1;
                    EnableFamilyPreview(plane);
                    plane.SetCategoryHidden(id, true);
                    if (req.HideAllAnnotationCategories)
                        foreach (Category c in doc.Settings.Categories)
                            if (c.CategoryType == CategoryType.Annotation && plane.CanCategoryBeHidden(c.Id))
                                plane.SetCategoryHidden(c.Id, true);
                    if (CommitPreview(tx, req.LogCallback) != TransactionStatus.Committed) return false;
                }
                var symbol = Path.Combine(Path.GetDirectoryName(path), "detail", "symbol.png");
                if (!ExportPreview(doc, plane, symbol, req) ||
                    PreviewImageProcessor.ProcessDetailChecked(symbol, req) != null) return false;
                File.Move(symbol, path);
                SafeLog(req.LogCallback, UiLanguage.T("Symbole de détail", "Detail symbol") + " · " + plane.Name);
                return true;
            }
            catch (Exception ex)
            {
                SafeLog(req.LogCallback, "HD · 2D · " + ex.Message);
                return false;
            }
        }

        private static View3D GetExisting3DView(Document famDoc, out string error)
        {
            error = null;

            var views = new FilteredElementCollector(famDoc)
                .OfClass(typeof(View3D))
                .Cast<View3D>()
                .Where(v => !v.IsTemplate)
                .ToList();

            if (views.Count == 0)
            {
                error = "Aucune vue 3D existante dans la famille.";
                return null;
            }

            var default3d = views.FirstOrDefault(v =>
            {
                try { return string.Equals(v.Name, "{3D}", StringComparison.OrdinalIgnoreCase); }
                catch { return false; }
            });

            return default3d ?? views[0];
        }

        private static View3D GetOrCreatePreview3DView(Document famDoc, Action<string> log, out string error)
        {
            error = null;

            var existing = new FilteredElementCollector(famDoc)
                .OfClass(typeof(View3D))
                .Cast<View3D>()
                .FirstOrDefault(v =>
                {
                    try { return !v.IsTemplate && string.Equals(v.Name, "__BIMaestroPreview3D", StringComparison.OrdinalIgnoreCase); }
                    catch { return false; }
                });

            if (existing != null) return existing;

            View3D created = null;

            try
            {
                using (var tx = new Transaction(famDoc, "Créer vue 3D preview"))
                {
                    if (tx.Start() == TransactionStatus.Started)
                    {
                        var vft = new FilteredElementCollector(famDoc)
                            .OfClass(typeof(ViewFamilyType))
                            .Cast<ViewFamilyType>()
                            .FirstOrDefault(v => v.ViewFamily == ViewFamily.ThreeDimensional);

                        if (vft != null)
                        {
                            created = View3D.CreateIsometric(famDoc, vft.Id);
                            if (created != null)
                            {
                                try { created.Name = "__BIMaestroPreview3D"; } catch { }
                            }
                        }
                        CommitPreview(tx, log);
                    }
                }
            }
            catch (Exception ex)
            {
                SafeLog(log, $"ℹ️ Création vue 3D : {ex.Message}");
            }

            if (created != null) return created;

            var any = new FilteredElementCollector(famDoc)
                .OfClass(typeof(View3D))
                .Cast<View3D>()
                .FirstOrDefault(v => !v.IsTemplate);

            if (any != null) return any;

            error = "Aucune vue 3D disponible.";
            return null;
        }

        // ==========================================================
        // Prepare view
        // ==========================================================
        // Le détail et la visibilité de famille sont deux réglages indépendants.
        // Limiter le mode temporaire à cette vue, sans toucher aux préférences Revit.
        private static void EnableFamilyPreview(View view)
        {
            view.DetailLevel = ViewDetailLevel.Fine;
            var modes = view.TemporaryViewModes;
            if (modes == null || !modes.IsModeAvailable(TemporaryViewMode.PreviewFamilyVisibility) ||
                !modes.IsModeEnabled(TemporaryViewMode.PreviewFamilyVisibility) ||
                !modes.IsValidState(PreviewFamilyVisibilityMode.On))
                throw new InvalidOperationException(UiLanguage.T(
                    "Aperçu de la visibilité indisponible sur cette vue. Image existante conservée.",
                    "Family visibility preview is unavailable in this view. Existing image kept."));

            modes.PreviewFamilyVisibility = PreviewFamilyVisibilityMode.On;
        }

        private static void PrepareViewForExport(Document famDoc, View3D view, PreviewGenerationRequest req, bool forceDisplayOptions, Action<string> log)
        {
            try
            {
                using (var tx = new Transaction(famDoc, "Préparer vue export"))
                {
                    if (tx.Start() != TransactionStatus.Started)
                        return;

                    // La variante A garde son angle et son cadrage, pas un gabarit imposant le niveau Faible.
                    if (view.ViewTemplateId != ElementId.InvalidElementId)
                        view.ViewTemplateId = ElementId.InvalidElementId;
                    view.DisplayStyle = req.UseEdges ? DisplayStyle.ShadingWithEdges : DisplayStyle.Shading;

                    // L'épaisseur imprimée au 1:100 noircit les ailettes et les brides.
                    if (!view.IsPerspective) view.Scale = 1;
                    EnableFamilyPreview(view);
                    if (req.UseEdges) UseFinePipeEdges(famDoc, view);
                    if (req.MakeBackgroundTransparent)
                    {
                        try { SetSolidBackground(view, 255); }
                        catch (Exception ex) { SafeLog(log, "HD · " + ex.Message); }
                    }
                    try { view.CropBoxVisible = false; } catch { }
                    if (forceDisplayOptions)
                    {
                        try { view.CropBoxActive = false; } catch { }
                        try { view.IsSectionBoxActive = false; } catch { }
                    }

                    // Éclairage orienté vers les deux faces visibles de la vue normalisée.
                    if (forceDisplayOptions) ApplyPreviewLighting(view, log);
                    TryForceGraphicDisplayOptionsForThumbnail(view, log);
                    if (CommitPreview(tx, log) != TransactionStatus.Committed)
                        throw new InvalidOperationException("Revit n’a pas appliqué le style d’affichage.");
                }
            }
            catch (Exception ex)
            {
                if (forceDisplayOptions) throw;
                SafeLog(log, "Vue existante : " + ex.Message);
            }
        }

        private static void ApplyPreviewLighting(View3D view, Action<string> log)
        {
            try
            {
                var sun = view.SunAndShadowSettings;
                sun.SunAndShadowType = SunAndShadowType.Lighting;
                sun.RelativeToView = false;
                sun.Azimuth = 153 * Math.PI / 180;
                sun.Altitude = 47 * Math.PI / 180;
                view.SunlightIntensity = 62;
                view.ShadowIntensity = 15;
            }
            catch (Exception ex) { SafeLog(log, "Éclairage : " + ex.Message); }
        }

        private static void TryForceGraphicDisplayOptionsForThumbnail(View view, Action<string> log)
        {
            try
            {
                var dm = view.GetViewDisplayModel();
                if (dm == null || !dm.IsValidObject) return;

                dm.EnableSilhouettes = false;
                dm.SmoothEdges = true;
                dm.ShowHiddenLines = ShowHiddenLinesValues.None;
                view.SetViewDisplayModel(dm);
            }
            catch (Exception ex)
            {
                SafeLog(log, $"ℹ️ Options d'affichage : {ex.Message}");
            }
        }

        // ==========================================================
        // Clean view
        // ==========================================================
        // Les glyphes colorés des connecteurs peuvent rester imprimés par ExportImage,
        // même si IsHidden est vrai. Travailler uniquement sur le document de famille
        // ouvert par cet export. Le groupe est annulé avant la fermeture sans sauvegarde.
        private static void RemovePreviewConnectors(Document doc, Action<string> log)
        {
            var connectors = new FilteredElementCollector(doc).WhereElementIsNotElementType()
                .OfType<ConnectorElement>().Select(c => c.Id).ToList();
            if (connectors.Count == 0) return;

            var model = new HashSet<ElementId>(new FilteredElementCollector(doc)
                .WhereElementIsNotElementType()
                .Where(e => !(e is ConnectorElement) && (e is GenericForm || e is FamilyInstance ||
                    e.Category?.CategoryType == CategoryType.Model)).Select(e => e.Id));
            using var tx = new Transaction(doc, "Aperçu sans symboles MEP");
            if (tx.Start() != TransactionStatus.Started)
                throw new InvalidOperationException("Impossible de préparer les connecteurs.");
            try
            {
                var removed = doc.Delete(connectors);
                if (removed.Any(model.Contains))
                {
                    tx.RollBack();
                    SafeLog(log, "Connecteurs conservés pour préserver la géométrie.");
                    return;
                }
                if (CommitPreview(tx, log) != TransactionStatus.Committed)
                    throw new InvalidOperationException("Nettoyage des connecteurs refusé.");
                SafeLog(log, $"Connecteurs retirés temporairement : {connectors.Count}.");
            }
            catch (Exception ex)
            {
                if (tx.GetStatus() == TransactionStatus.Started) tx.RollBack();
                SafeLog(log, "Masquage par vue uniquement : " + ex.Message);
            }
        }

        private static ElementId CleanViewForThumbnailIfPossible(Document doc, View3D view, PreviewGenerationRequest req, Action<string> log)
        {
            try
            {
                using (var tx = new Transaction(doc, "Nettoyage vue thumbnail"))
                {
                    if (tx.Start() != TransactionStatus.Started)
                        return null;

                    ElementId hiddenHost = null;
                    int hiddenCats = 0;

                    if (req.HideAllAnnotationCategories)
                    {
                        foreach (Category cat in doc.Settings.Categories)
                        {
                            if (cat == null) continue;
                            if (cat.CategoryType != CategoryType.Annotation) continue;

                            try
                            {
                                if (!view.CanCategoryBeHidden(cat.Id)) continue;
                                if (!view.GetCategoryHidden(cat.Id))
                                {
                                    view.SetCategoryHidden(cat.Id, true);
                                    hiddenCats++;
                                }
                            }
                            catch { }
                        }
                    }

                    // Les noms de catégories sont traduits. Un test par sous-chaîne ("plan",
                    // "ref", "connexion"…) pouvait aussi masquer de véritables composants.
                    void HideCategory(BuiltInCategory category)
                    {
                        try
                        {
                            var id = new ElementId(category);
                            if (!view.CanCategoryBeHidden(id) || view.GetCategoryHidden(id)) return;
                            view.SetCategoryHidden(id, true);
                            hiddenCats++;
                        }
                        catch { /* Certaines catégories ne sont pas présentes dans tous les gabarits. */ }
                    }

                    if (req.HideReferenceCategories)
                    {
                        HideCategory(BuiltInCategory.OST_CLines);
                        HideCategory(BuiltInCategory.OST_ReferenceLines);
                        HideCategory(BuiltInCategory.OST_Levels);
                        HideCategory(BuiltInCategory.OST_Grids);
                        HideCategory(BuiltInCategory.OST_SectionBox);
                        try
                        {
                            var id = FindHostCategory(doc, view);
                            if (id != null && HasModelComponents(doc))
                            {
                                view.SetCategoryHidden(id, true);
                                hiddenHost = id;
                                hiddenCats++;
                            }
                            else if (id == null) hiddenHost = HideFaceTemplate(doc);
                        }
                        catch (Exception ex) { SafeLog(log, "HD · " + ex.Message); }
                    }

                    int hiddenElems = 0;
                    if (req.HideConnectorsByElement)
                    {
                        HideCategory(BuiltInCategory.OST_ConnectorElemXAxis);
                        HideCategory(BuiltInCategory.OST_ConnectorElemYAxis);
                        HideCategory(BuiltInCategory.OST_ConnectorElemZAxis);
                        HideCategory(BuiltInCategory.OST_ConnectorElem);
                        foreach (var connector in new FilteredElementCollector(doc).WhereElementIsNotElementType().OfType<ConnectorElement>())
                        {
                            try
                            {
                                if (connector.IsHidden(view) || !connector.CanBeHidden(view)) continue;
                                view.HideElements(new[] { connector.Id });
                                hiddenElems++;
                            }
                            catch { }
                        }
                    }

                    if (CommitPreview(tx, log) != TransactionStatus.Committed) return null;
                    if (hiddenHost != null)
                        SafeLog(log, UiLanguage.T("Hôte masqué", "Hidden host") + " · " + hiddenHost);

                    if (hiddenCats > 0)
                        SafeLog(log, $"✅ Nettoyage : {hiddenCats} catégories masquées.");
                    if (hiddenElems > 0)
                        SafeLog(log, $"✅ Connecteurs : {hiddenElems} éléments masqués.");
                    return hiddenHost;
                }
            }
            catch (Exception ex)
            {
                SafeLog(log, $"ℹ️ Nettoyage : {ex.Message}");
                return null;
            }
        }

        private static void ConfigurePreviewOrientation(Document famDoc, View3D view, bool useSectionBox, double sectionPadFactor, Action<string> log, PreviewAngle angle = PreviewAngle.Standard)
        {
            try
            {
                using (var tx = new Transaction(famDoc, "Orientation preview"))
                {
                    if (tx.Start() != TransactionStatus.Started)
                        return;

                    var bbox = GetModelBoundingBox(famDoc, view);
                    if (bbox == null)
                    {
                        tx.RollBack();
                        return;
                    }

                    TryUnlock3DView(view);

                    var center = (bbox.Min + bbox.Max) * 0.5;
                    var ext = (bbox.Max - bbox.Min);

                    double ax = Math.Abs(ext.X), ay = Math.Abs(ext.Y), az = Math.Abs(ext.Z);
                    double radius = Math.Max(Math.Max(ax, ay), az);
                    if (radius < 1e-6) radius = 10;

                    XYZ dir;
                    if (ax >= ay && ax >= az) dir = new XYZ(0.7, -1.0, 0.65);
                    else if (ay >= ax && ay >= az) dir = new XYZ(1.0, -0.7, 0.65);
                    else dir = new XYZ(1.0, -1.0, 0.6);

                    // Une caméra déterministe, sans exporter les quatre faces.
                    if (angle == PreviewAngle.Auto)
                    {
                        var category = famDoc.OwnerFamily?.FamilyCategory?.Id;
                        if (category == new ElementId(BuiltInCategory.OST_Windows) ||
                            category == new ElementId(BuiltInCategory.OST_Doors) ||
                            category == new ElementId(BuiltInCategory.OST_DuctTerminal))
                            dir = new XYZ(1, -1, 0.9);
                        else if (category == new ElementId(BuiltInCategory.OST_ElectricalEquipment))
                            dir = new XYZ(-1, -1, 1);
                        else if (category == new ElementId(BuiltInCategory.OST_PipeAccessory) && az >= Math.Max(ax, ay))
                            dir = new XYZ(-0.56, -1, 0.31);
                    }
                    else if (angle == PreviewAngle.Turn90) dir = new XYZ(-dir.Y, dir.X, dir.Z);
                    else if (angle == PreviewAngle.Turn180) dir = new XYZ(-dir.X, -dir.Y, dir.Z);
                    else if (angle == PreviewAngle.Turn270) dir = new XYZ(dir.Y, -dir.X, dir.Z);
                    dir = dir.Normalize();

                    var eye = center + dir.Multiply(radius * 2.6);
                    var forward = (center - eye);
                    if (forward.GetLength() < 1e-6) forward = dir.Negate();
                    forward = forward.Normalize();

                    // Revit exige deux vecteurs orthogonaux pour cette orientation en plongée.
                    var right = forward.CrossProduct(XYZ.BasisZ).Normalize();
                    var up = right.CrossProduct(forward).Normalize();
                    view.SetOrientation(new ViewOrientation3D(eye, up, forward));

                    if (useSectionBox)
                    {
                        try
                        {
                            var padded = ExpandBoundingBox(bbox, Math.Max(0.10, sectionPadFactor));
                            view.SetSectionBox(padded);
                            view.IsSectionBoxActive = true;
                        }
                        catch { }
                    }

                    try { view.SaveOrientationAndLock(); } catch { }

                    CommitPreview(tx, log);
                }
            }
            catch (Exception ex)
            {
                SafeLog(log, $"ℹ️ Orientation : {ex.Message}");
            }
        }

        private static void TryUnlock3DView(View3D view)
        {
            try
            {
                var isLockedProp = view.GetType().GetProperty("IsLocked");
                if (isLockedProp == null || isLockedProp.PropertyType != typeof(bool)) return;

                bool locked = (bool)isLockedProp.GetValue(view, null);
                if (!locked) return;

                var unlock = view.GetType().GetMethod("Unlock", BindingFlags.Instance | BindingFlags.Public);
                if (unlock != null) unlock.Invoke(view, null);
            }
            catch { }
        }

        private static BoundingBoxXYZ GetModelBoundingBox(Document doc, View3D view)
        {
            BoundingBoxXYZ acc = null;

            // Les volumes simplifiés masqués ne doivent plus décider de l’angle de la photo.
            var elems = new FilteredElementCollector(doc, view.Id)
                .WhereElementIsNotElementType()
                .ToElements();

            foreach (var e in elems)
            {
                if (e is ConnectorElement || e is DatumPlane || e is View || e is CurveByPoints ||
                    e.Category?.CategoryType != CategoryType.Model) continue;
                BoundingBoxXYZ bb = null;
                try { bb = e.get_BoundingBox(view); } catch { }

                if (bb == null || bb.Min == null || bb.Max == null) continue;

                if (acc == null)
                {
                    acc = new BoundingBoxXYZ { Min = bb.Min, Max = bb.Max };
                }
                else
                {
                    acc.Min = new XYZ(
                        Math.Min(acc.Min.X, bb.Min.X),
                        Math.Min(acc.Min.Y, bb.Min.Y),
                        Math.Min(acc.Min.Z, bb.Min.Z));

                    acc.Max = new XYZ(
                        Math.Max(acc.Max.X, bb.Max.X),
                        Math.Max(acc.Max.Y, bb.Max.Y),
                        Math.Max(acc.Max.Z, bb.Max.Z));
                }
            }

            return acc;
        }

        private static BoundingBoxXYZ ExpandBoundingBox(BoundingBoxXYZ bbox, double padFactor)
        {
            if (bbox == null) return null;

            var min = bbox.Min;
            var max = bbox.Max;
            var ext = max - min;

            double padX = Math.Max(Math.Abs(ext.X) * padFactor, 0.1);
            double padY = Math.Max(Math.Abs(ext.Y) * padFactor, 0.1);
            double padZ = Math.Max(Math.Abs(ext.Z) * padFactor, 0.1);

            return new BoundingBoxXYZ
            {
                Min = new XYZ(min.X - padX, min.Y - padY, min.Z - padZ),
                Max = new XYZ(max.X + padX, max.Y + padY, max.Z + padZ)
            };
        }

        // ==========================================================
        // Export image (✅ attente de création + attente de lisibilité)
        // ==========================================================
        private static void SetSolidBackground(View3D view, byte level)
        {
            var color = new Autodesk.Revit.DB.Color(level, level, level);
            using var background = ViewDisplayBackground.CreateGradient(color, color, color);
            view.SetBackground(background);
        }

        // Exporter le second fond dans la famille encore ouverte. Aucun nouvel
        // angle, changement de type ou second chargement du RFA. Le groupe
        // restaure le fond clair, y compris pour un nouvel essai ou le mode A/B.
        private static string ProcessExport(Document doc, View3D view, string path, PreviewGenerationRequest req)
        {
            if (!req.MakeBackgroundTransparent || !req.TryImproveViewIfPossible)
                return PreviewImageProcessor.ProcessChecked(path, req);

            string dark = Path.Combine(Path.GetDirectoryName(path), "matte", "dark.png");
            bool exported = false;
            try
            {
                req.CancellationToken.ThrowIfCancellationRequested();
                if (req.CanPublish?.Invoke() == false) return "cancelled";
                using (var group = new TransactionGroup(doc, "Opacité de l’aperçu"))
                {
                    if (group.Start() == TransactionStatus.Started)
                    {
                        try
                        {
                            using var tx = new Transaction(doc, "Fond noir temporaire");
                            if (tx.Start() == TransactionStatus.Started)
                            {
                                SetSolidBackground(view, 0);
                                if (CommitPreview(tx, req.LogCallback) == TransactionStatus.Committed)
                                    exported = ExportPreview(doc, view, dark, req);
                            }
                        }
                        finally { group.RollBack(); }
                    }
                }
                req.CancellationToken.ThrowIfCancellationRequested();
                return exported ? PreviewImageProcessor.ProcessPairChecked(path, dark, req)
                    : PreviewImageProcessor.ProcessChecked(path, req);
            }
            finally { TryDeleteFile(dark); }
        }

        private static bool ExportPreview(Document doc, View view, string path, PreviewGenerationRequest req)
        {
            // Le nettoyage ou un gabarit peut avoir rétabli les réglages de la vue.
            // Ne jamais publier un rendu de l’éditeur avec toutes les variantes superposées.
            if (req.TryImproveViewIfPossible)
            {
                if (view.DetailLevel != ViewDetailLevel.Fine ||
                    view.TemporaryViewModes?.PreviewFamilyVisibility != PreviewFamilyVisibilityMode.On)
                    throw new InvalidOperationException(UiLanguage.T(
                        "Revit n’a pas appliqué le niveau Détaillé et l’aperçu de la visibilité. Image existante conservée.",
                        "Revit did not apply Fine detail and family visibility preview. Existing image kept."));
                SafeLog(req.LogCallback, UiLanguage.T("Détaillé · Aperçu de la visibilité activé",
                    "Fine detail · Family visibility preview on"));
            }
            return ExportViewToPngRobust(doc, view, path, req.RevitExportPixelSize, req.RevitImageResolution, req.LogCallback);
        }

        private static bool ExportViewToPngRobust(Document famDoc, View view, string targetPng, int pixelSize, ImageResolution resolution, Action<string> log)
        {
            var outDir = Path.GetDirectoryName(targetPng) ?? string.Empty;
            if (string.IsNullOrWhiteSpace(outDir))
                return false;

            Directory.CreateDirectory(outDir);

            var baseName = Path.GetFileNameWithoutExtension(targetPng);
            var basePath = Path.Combine(outDir, baseName);

            var before = new HashSet<string>(Directory.EnumerateFiles(outDir, "*.png"), StringComparer.OrdinalIgnoreCase);

            var options = new ImageExportOptions
            {
                ExportRange = ExportRange.SetOfViews,
                FilePath = basePath,
                HLRandWFViewsFileType = ImageFileType.PNG,
                ShadowViewsFileType = ImageFileType.PNG,
                ImageResolution = resolution,
                FitDirection = FitDirectionType.Horizontal,
                ZoomType = ZoomFitType.FitToPage,
                PixelSize = Math.Max(256, pixelSize)
            };

            options.SetViewsAndSheets(new List<ElementId> { view.Id });

            try { famDoc.ExportImage(options); }
            catch { return false; }

            // ✅ Revit peut écrire avec un léger délai -> on attend que quelque chose apparaisse
            string picked = null;
            DateTime deadline = DateTime.UtcNow.AddMilliseconds(3000);

            while (DateTime.UtcNow < deadline)
            {
                var after = Directory.EnumerateFiles(outDir, "*.png").ToList();
                var created = after.Where(f => !before.Contains(f)).ToList();

                picked = created.Count > 0
                    ? created.OrderByDescending(File.GetCreationTimeUtc).FirstOrDefault()
                    : after.Where(f => Path.GetFileName(f).StartsWith(baseName, StringComparison.OrdinalIgnoreCase))
                           .OrderByDescending(File.GetCreationTimeUtc)
                           .FirstOrDefault();

                if (!string.IsNullOrWhiteSpace(picked) && File.Exists(picked))
                    break;

                Thread.Sleep(80);
            }

            if (picked == null || !File.Exists(picked))
                return false;

            PreviewImageProcessor.MoveOrReplace(picked, targetPng);

            // ✅ attendre que le fichier final soit lisible (évite "Image manquante")
            WaitForFileReady(targetPng, 4000);

            return File.Exists(targetPng);
        }

        private void PublishImage(string source, string target, PreviewGenerationRequest req, PreviewEntry entry)
        {
            if (req.RejectedType != null || req.CancellationToken.IsCancellationRequested || req.CanPublish?.Invoke() == false) return;
            string family = entry.FamilyPath;
            string digest = PreviewRefresh.RenderedDigest(source);
            if (entry.SourceStamp != PreviewRefresh.Stamp(family))
                throw new IOException(UiLanguage.T("Famille modifiée pendant le rendu. Relancez l’export.",
                    "Family changed during rendering. Run the export again."));

            if (req.SmartRefresh)
            {
                // Relire la preuve juste avant publication, y compris après un long dialogue A/B.
                var state = PreviewRefresh.Assess(family, target, req.FamiliesRoot, req.TargetRoot);
                if (state == PreviewState.Missing) File.Move(source, target);
                else if (state == PreviewState.Stale) File.Replace(source, target, null);
                else
                {
                    SafeLog(req.LogCallback, UiLanguage.T("Image conservée : ", "Image preserved: ") + target);
                    return;
                }
            }
            else if ((_resolvedOverwriteMode ?? req.OverwriteMode) == PreviewOverwriteMode.OverwriteAll)
                PreviewImageProcessor.MoveOrReplace(source, target);
            else
                File.Move(source, target);

            req.Written++;
            try { PreviewRefresh.Record(family, target, entry.SourceStamp, digest, entry.Angle); }
            catch (Exception ex)
            {
                SafeLog(req.LogCallback, UiLanguage.T("Suivi indisponible, image protégée : ",
                    "Tracking unavailable, image protected: ") + target + " — " + ex.Message);
            }
        }

        // ==========================================================
        // Wait helpers (file ready)
        // ==========================================================
        private static void WaitForFileReady(string path, int timeoutMs)
        {
            if (string.IsNullOrWhiteSpace(path)) return;

            var sw = System.Diagnostics.Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                try
                {
                    if (!File.Exists(path))
                    {
                        Thread.Sleep(60);
                        continue;
                    }

                    var fi = new FileInfo(path);
                    if (fi.Length <= 0)
                    {
                        Thread.Sleep(60);
                        continue;
                    }

                    using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                    {
                        if (fs.Length > 0) return;
                    }
                }
                catch
                {
                    Thread.Sleep(80);
                }
            }
        }

        // ==========================================================
        // Overwrite decision
        // ==========================================================
        private bool ShouldWriteTarget(string targetPng, PreviewEntry entry, PreviewGenerationRequest req, UIApplication uiapp)
        {
            if (req.SmartRefresh)
                return PreviewRefresh.CanReplace(entry.FamilyPath, targetPng, req.FamiliesRoot, req.TargetRoot);
            if (!File.Exists(targetPng))
                return true;

            var mode = _resolvedOverwriteMode ?? req.OverwriteMode;

            if (mode == PreviewOverwriteMode.OverwriteAll)
                return true;

            if (mode == PreviewOverwriteMode.SkipExisting)
            {
                SafeLog(req.LogCallback, $"⏭️ Existe déjà (skip) : {Path.GetFileName(targetPng)}");
                return false;
            }

            if (_resolvedOverwriteMode.HasValue)
                return _resolvedOverwriteMode.Value == PreviewOverwriteMode.OverwriteAll;

            var decision = AskUserOverwriteDecision(uiapp, targetPng, req);
            if (decision == null)
            {
                _stopRequested = true;
                return false;
            }

            _resolvedOverwriteMode = decision.Value;

            if (_resolvedOverwriteMode.Value == PreviewOverwriteMode.SkipExisting)
            {
                SafeLog(req.LogCallback, $"⏭️ Existe déjà (skip) : {Path.GetFileName(targetPng)}");
                return false;
            }

            return _resolvedOverwriteMode.Value == PreviewOverwriteMode.OverwriteAll;
        }

        private PreviewOverwriteMode? AskUserOverwriteDecision(UIApplication uiapp, string targetPng, PreviewGenerationRequest req)
        {
            try
            {
                var td = new TaskDialog(UiLanguage.Get("GeneratePreviewlmagesHandler.BIMaestroPreviewExport"))
                {
                    MainInstruction = UiLanguage.Get("GeneratePreviewlmagesHandler.PreviewImagesAlreadyExist"),
                    MainContent = UiLanguage.Format("GeneratePreviewlmagesHandler.Example0WhatWouldYouLikeToDo", (object)Path.GetFileName(targetPng)),
                    CommonButtons = TaskDialogCommonButtons.None,
                    AllowCancellation = true
                };

                td.AddCommandLink(TaskDialogCommandLinkId.CommandLink1, UiLanguage.Get("GeneratePreviewlmagesHandler.OverwriteAllExistingImages"));
                td.AddCommandLink(TaskDialogCommandLinkId.CommandLink2, UiLanguage.Get("GeneratePreviewlmagesHandler.SkipExistingImagesGenerateMissingImagesOnly"));
                td.AddCommandLink(TaskDialogCommandLinkId.CommandLink3, UiLanguage.Get("GeneratePreviewlmagesHandler.Cancel"));

                var res = td.Show();

                if (res == TaskDialogResult.CommandLink1)
                    return PreviewOverwriteMode.OverwriteAll;

                if (res == TaskDialogResult.CommandLink2)
                    return PreviewOverwriteMode.SkipExisting;

                return null;
            }
            catch
            {
                SafeLog(req.LogCallback, UiLanguage.Get("GeneratePreviewlmagesHandler.UnableToDisplayTheDialogExistingImagesWere"));
                return PreviewOverwriteMode.SkipExisting;
            }
        }

        // ==========================================================
        // Paths
        // ==========================================================
        // ==========================================================
        // Progress & logs
        // ==========================================================
        private static void PublishProgress(PreviewGenerationRequest req, int completed, int total, string current, bool isCompleted = false, bool isCanceled = false, string stopReason = null)
        {
            try
            {
                req.ProgressCallback?.Invoke(new PreviewGenerationProgress
                {
                    Completed = completed,
                    Failed = req.Failed,
                    Written = req.Written,
                    Total = total,
                    CurrentFile = current,
                    IsCompleted = isCompleted,
                    IsCanceled = isCanceled,
                    StopReason = stopReason
                });
            }
            catch { }
        }

        private static void SafeLog(Action<string> logger, string message)
        {
            try { logger?.Invoke(message); } catch { }
        }

        // ==========================================================
        // Version check
        // ==========================================================
        private static bool IsSavedInNewerRevitVersion(Autodesk.Revit.ApplicationServices.Application app, string filePath)
        {
            using var bfi = BasicFileInfo.Extract(filePath);
            if (bfi == null) return false;

            if (!int.TryParse(app.VersionNumber, out int appYear)) return false;

            int fileYear = 0;

            try
            {
                var prop = bfi.GetType().GetProperty("SavedInVersion");
                if (prop != null)
                {
                    var v = prop.GetValue(bfi, null);
                    if (v is int vi) fileYear = vi;
                    else if (v is string vs)
                    {
                        var digits = new string(vs.Where(char.IsDigit).ToArray());
                        if (int.TryParse(digits, out int parsed)) fileYear = parsed;
                    }
                }
            }
            catch { }

            if (fileYear <= 0) return false;
            return fileYear > appYear;
        }

        // ==========================================================
        // ThinLines
        // ==========================================================
        private static void TryToggleThinLines(UIApplication uiapp, Action<string> log)
        {
            try
            {
                var cmdId = RevitCommandId.LookupPostableCommandId(PostableCommand.ThinLines);
                if (cmdId != null && uiapp.CanPostCommand(cmdId))
                {
                    uiapp.PostCommand(cmdId);
                    SafeLog(log, "ℹ️ ThinLines: commande envoyée (peut ne pas impacter ExportImage).");
                }
            }
            catch { }
        }

        // ==========================================================
        // FS helpers
        // ==========================================================
        private static void TryDeleteFile(string path)
        {
            try
            {
                if (!string.IsNullOrWhiteSpace(path) && File.Exists(path))
                    File.Delete(path);
            }
            catch { }
        }

        private static void TryDeleteDirectory(string path)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(path) || !Directory.Exists(path)) return;

                for (int i = 0; i < 3; i++)
                {
                    try
                    {
                        Directory.Delete(path, recursive: true);
                        return;
                    }
                    catch
                    {
                        Thread.Sleep(80);
                    }
                }
            }
            catch { }
        }
    }
}
