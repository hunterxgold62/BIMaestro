using System;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using Autodesk.Revit.Attributes;
using Autodesk.Revit.DB;
using Autodesk.Revit.UI;
using BIMaestro.Localization;
using Licensing;

namespace BIMaestro.VideoGames
{
    public abstract class RevitMepSceneCommand : BaseTrackedCommand
    {
        protected abstract bool OpensWebShare { get; }

        protected override Result OnExecute(
            ExternalCommandData commandData,
            ref string message,
            ElementSet elements)
        {
            UIApplication application = commandData?.Application;
            UIDocument uiDocument = application?.ActiveUIDocument;
            Document document = uiDocument?.Document;

            if (document == null)
            {
                TaskDialog.Show(UiLanguage.Get("RevitGameCommand.BIMModel"), UiLanguage.Get("RevitGameCommand.OpenARevitModelFirst"));
                return Result.Cancelled;
            }

            if (!(document.ActiveView is View3D view3D) || view3D.IsTemplate)
            {
                TaskDialog.Show(
                    UiLanguage.Get("RevitGameCommand.BIMModel"),
                    OpensWebShare
                        ? UiLanguage.T("Ouvrez la vue 3D que vous souhaitez publier, puis relancez le partage.",
                            "Open the 3D view you want to publish, then run the share command again.")
                        : UiLanguage.Get("RevitGameCommand.DisplayThe3DViewYouWantToExplore"));
                return Result.Cancelled;
            }

            try
            {
                if (!OpensWebShare) Mouse.OverrideCursor = Cursors.Wait;
                // Une seule DLL, compilée avec l'API Revit 2023, est utilisée.
                // Cette détection initialise les adaptations et le diagnostic
                // propres à Maquette BIM sans modifier les autres commandes.
                RevitGameCompatibility.Detect(application);
                GameSceneData scene;
                CancellationToken cancellation;
                using (var preparation = OpensWebShare ? new GameMepPreparationProgress(view3D.Name) : null)
                {
                    cancellation = preparation?.Cancellation ?? CancellationToken.None;
                    Action<string> reportStage = preparation == null ? null : preparation.SetStage;
                    scene = RevitGameSceneExporter.Export(document, view3D, cancellation, reportStage, detectMaintenance: OpensWebShare);
                }
                cancellation.ThrowIfCancellationRequested();
                if (scene.TriangleCount == 0 || (OpensWebShare && scene.WebTiles.Count == 0))
                {
                    TaskDialog.Show(
                        UiLanguage.Get("RevitGameCommand.BIMModel"),
                        UiLanguage.Get("RevitGameCommand.NoVisible3DGeometryWasFoundInThe"));
                    return Result.Cancelled;
                }

                Mouse.OverrideCursor = null;
                if (OpensWebShare)
                {
                    var window = new GameMepShareWindow(scene);
                    new WindowInteropHelper(window) { Owner = application.MainWindowHandle };
                    window.ShowDialog();
                }
                else
                {
                    RevitGameWindowHost.Show(application, scene);
                }
                return Result.Succeeded;
            }
            catch (Autodesk.Revit.Exceptions.OperationCanceledException) { return Result.Cancelled; }
            catch (System.OperationCanceledException) { return Result.Cancelled; }
            catch (Exception exception)
            {
                message = exception.Message;
                TaskDialog.Show(
                    UiLanguage.Get("RevitGameCommand.BIMModel"),
                    UiLanguage.T("La conversion de la vue 3D n'a pas pu être terminée.\n\n" + exception.Message, "The 3D view conversion could not be completed.\n\n" + exception.Message));
                return Result.Failed;
            }
            finally
            {
                Mouse.OverrideCursor = null;
            }
        }
    }

    [Transaction(TransactionMode.Manual)]
    [Regeneration(RegenerationOption.Manual)]
    public sealed class RevitGameCommand : RevitMepSceneCommand
    {
        protected override string ButtonId => "RevitGameCommand";
        protected override bool OpensWebShare => false;
    }

    [Transaction(TransactionMode.Manual)]
    [Regeneration(RegenerationOption.Manual)]
    public sealed class PublishMepWebCommand : RevitMepSceneCommand
    {
        protected override string ButtonId => "PublishMepWebCommand";
        protected override bool OpensWebShare => true;
    }

    [Transaction(TransactionMode.Manual)]
    [Regeneration(RegenerationOption.Manual)]
    public sealed class WebStorageCommand : BaseTrackedCommand
    {
        protected override string ButtonId => "WebStorageCommand";
        protected override Result OnExecute(ExternalCommandData commandData, ref string message, ElementSet elements)
        {
            using var window = new WebStorageWindow(() => Task.FromResult(global::BIMaestroApp.LicenseJwt));
            window.ShowDialog(new WebStorageWindow.Owner(commandData.Application.MainWindowHandle));
            return Result.Succeeded;
        }
    }

    [Transaction(TransactionMode.Manual)]
    [Regeneration(RegenerationOption.Manual)]
    public sealed class ImportMepWebCommand : BaseTrackedCommand
    {
        protected override string ButtonId => "ImportMepWebCommand";
        protected override Result OnExecute(ExternalCommandData commandData, ref string message, ElementSet elements)
        {
            using (var importer = new GameReservationImport())
            {
                return importer.PickAndImport(commandData.Application);
            }
        }
    }

    // The Revit API stays on its command thread. Only this small window uses a
    // separate dispatcher, so the cancel button can respond during CustomExporter.Export.
    internal sealed class GameMepPreparationProgress : IDisposable
    {
        private readonly CancellationTokenSource _cancellation = new CancellationTokenSource();
        private readonly TaskCompletionSource<Dispatcher> _ready =
            new TaskCompletionSource<Dispatcher>(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly Thread _thread;
        private Window _window;
        private TextBlock _stage;
        private bool _finishing;

        public GameMepPreparationProgress(string viewName)
        {
            _thread = new Thread(() => Show(viewName)) { IsBackground = true, Name = "BIMaestro web publication preparation" };
            _thread.SetApartmentState(ApartmentState.STA);
            _thread.Start();
            try { _ready.Task.GetAwaiter().GetResult(); }
            catch { _cancellation.Dispose(); throw; }
        }

        public CancellationToken Cancellation => _cancellation.Token;

        private void Show(string viewName)
        {
            Dispatcher dispatcher = Dispatcher.CurrentDispatcher;
            try
            {
                _stage = new TextBlock
                {
                    Text = UiLanguage.T("Démarrage…", "Starting…"),
                    TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 14)
                };
                var cancel = new Button
                {
                    Content = UiLanguage.T("Annuler", "Cancel"), HorizontalAlignment = HorizontalAlignment.Right,
                    Padding = new Thickness(14, 6, 14, 6), Margin = new Thickness(0, 16, 0, 0)
                };
                void RequestCancellation()
                {
                    if (_cancellation.IsCancellationRequested) return;
                    _cancellation.Cancel();
                    cancel.IsEnabled = false;
                    _stage.Text = UiLanguage.T("Annulation en cours…", "Cancelling…");
                }

                var content = new StackPanel { Margin = new Thickness(22) };
                content.Children.Add(new TextBlock
                {
                    Text = viewName, FontSize = 17, FontWeight = FontWeights.SemiBold,
                    TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 10)
                });
                content.Children.Add(_stage);
                content.Children.Add(new ProgressBar { IsIndeterminate = true, Height = 6, Foreground = Brushes.Turquoise });
                content.Children.Add(cancel);

                _window = new Window
                {
                    Title = UiLanguage.T("Préparation du partage web", "Preparing web sharing"),
                    Width = 440, SizeToContent = SizeToContent.Height, Content = content,
                    WindowStartupLocation = WindowStartupLocation.CenterScreen, ResizeMode = ResizeMode.NoResize,
                    ShowInTaskbar = false, Topmost = true,
                    Background = new SolidColorBrush(System.Windows.Media.Color.FromRgb(14, 23, 28)),
                    Foreground = Brushes.White
                };

                cancel.Click += (_, __) => RequestCancellation();
                _window.PreviewKeyDown += (_, args) =>
                {
                    if (args.Key != Key.Escape) return;
                    args.Handled = true;
                    RequestCancellation();
                };
                _window.Closing += (_, args) =>
                {
                    if (_finishing) return;
                    args.Cancel = true;
                    RequestCancellation();
                };
                _window.Closed += (_, __) => dispatcher.BeginInvokeShutdown(DispatcherPriority.Background);
                _window.Show();
                _ready.TrySetResult(dispatcher);
            }
            catch (Exception exception)
            {
                _ready.TrySetException(exception);
                return;
            }

            Dispatcher.Run();
        }

        public void SetStage(string stage)
        {
            _ready.Task.Result.BeginInvoke(new Action(() =>
            {
                if (!_cancellation.IsCancellationRequested) _stage.Text = stage;
            }));
        }

        public void Dispose()
        {
            _ready.Task.Result.BeginInvoke(new Action(() =>
            {
                _finishing = true;
                _window.Close();
            }));
            _thread.Join();
            _cancellation.Dispose();
        }
    }

    internal static class RevitGameWindowHost
    {
        private static RevitGameWindow _window;

        public static void Show(UIApplication application, GameSceneData scene)
        {
            if (_window != null)
            {
                try { _window.Close(); } catch { }
                _window = null;
            }

            var importer = new GameReservationImport();
            _window = new RevitGameWindow(scene, importer.PickFile);
            _window.Closed += (sender, args) => { importer.Dispose(); _window = null; };

            try
            {
                new WindowInteropHelper(_window) { Owner = application.MainWindowHandle };
            }
            catch { }

            _window.Show();
            _window.Activate();
        }
    }
}
