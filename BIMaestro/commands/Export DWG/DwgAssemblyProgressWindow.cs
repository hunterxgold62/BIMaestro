using System;
using System.Diagnostics;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Threading;
using BIMaestro.Localization;

namespace Visualisation
{
    /// <summary>
    /// Avancement de l'export assemblé, avec un bouton Annuler. Fenêtre non modale : pendant
    /// l'assemblage AutoCAD, Revit reste utilisable et la fenêtre suit le travail en arrière-plan.
    /// </summary>
    internal sealed class DwgAssemblyProgressWindow : Window
    {
        private readonly TextBlock _title;
        private readonly TextBlock _status;
        private readonly ProgressBar _bar;
        private readonly Button _cancelButton;
        private readonly CancellationTokenSource _cancel = new CancellationTokenSource();
        private bool _finished;

        public CancellationToken Token => _cancel.Token;
        public bool IsCancelled => _cancel.IsCancellationRequested;

        public DwgAssemblyProgressWindow(string setName)
        {
            ThemeManager.EnsureThemeLoaded();
            Resources.MergedDictionaries.Add(new ResourceDictionary
            {
                Source = new Uri("/BIMaestro;component/Themes/BIMaestroTheme.xaml", UriKind.Relative)
            });

            Title = "BIMaestro - Export DWG";
            Width = 520;
            SizeToContent = SizeToContent.Height;
            ResizeMode = ResizeMode.NoResize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            ShowInTaskbar = true;
            SetResourceReference(BackgroundProperty, "App.Background");

            _title = new TextBlock { Text = setName, TextTrimming = TextTrimming.CharacterEllipsis, Margin = new Thickness(0, 0, 0, 6) };
            if (TryFindResource("H2") is Style h2) _title.Style = h2;

            _status = new TextBlock { FontSize = 13, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 10), MinHeight = 36 };
            _status.SetResourceReference(TextBlock.ForegroundProperty, "Text.Primary");

            _bar = new ProgressBar { Height = 22, Minimum = 0, Maximum = 1, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 12, 0) };

            _cancelButton = new Button { Content = UiLanguage.T("Annuler", "Cancel"), Width = 110 };
            if (TryFindResource("SecondaryButton") is Style secondary) _cancelButton.Style = secondary;
            _cancelButton.Click += (s, e) => RequestCancel();

            var row = new Grid();
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.Children.Add(_bar);
            Grid.SetColumn(_cancelButton, 1);
            row.Children.Add(_cancelButton);

            var stack = new StackPanel();
            stack.Children.Add(_title);
            stack.Children.Add(_status);
            stack.Children.Add(row);

            var card = new Border { Child = stack };
            if (TryFindResource("Card") is Style cardStyle) card.Style = cardStyle;
            else card.Padding = new Thickness(16);

            Content = new Grid { Margin = new Thickness(16), Children = { card } };

            // Au-dessus de Revit sans dépendre de la fenêtre d'export, qui se ferme avant la fin.
            try { new WindowInteropHelper(this).Owner = Process.GetCurrentProcess().MainWindowHandle; } catch { }
        }

        /// <summary>Met à jour l'avancement (fraction de 0 à 1). Appelable depuis n'importe quel fil.</summary>
        public void Report(double fraction, string status)
        {
            if (!Dispatcher.CheckAccess())
            {
                Dispatcher.BeginInvoke(new Action(() => Report(fraction, status)));
                return;
            }
            if (_finished) return;
            _bar.Value = Math.Max(0, Math.Min(1, fraction));
            if (!IsCancelled) _status.Text = status;
        }

        /// <summary>
        /// Laisse WPF traiter les clics (Annuler) entre deux exports Revit, qui bloquent le fil
        /// de l'interface.
        /// </summary>
        public void Pump()
        {
            Dispatcher.Invoke(DispatcherPriority.Background, new Action(() => { }));
        }

        /// <summary>Ferme la fenêtre une fois le travail terminé (sans annuler).</summary>
        public void Finish()
        {
            _finished = true;
            Close();
        }

        private void RequestCancel()
        {
            if (IsCancelled) return;
            _cancel.Cancel();
            _cancelButton.IsEnabled = false;
            _status.Text = UiLanguage.T("Annulation en cours…", "Cancelling…");
        }

        protected override void OnClosing(System.ComponentModel.CancelEventArgs e)
        {
            // Fermer la fenêtre pendant le travail revient à annuler : on attend que le travail
            // s'arrête proprement (AutoCAD arrêté, réglages rétablis) avant de fermer.
            if (!_finished)
            {
                e.Cancel = true;
                RequestCancel();
            }
            base.OnClosing(e);
        }
    }
}
