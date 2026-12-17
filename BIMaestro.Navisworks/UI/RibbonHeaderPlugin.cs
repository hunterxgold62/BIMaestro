using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Autodesk.Navisworks.Api.Plugins;
using Autodesk.Windows;
using NavApplication = Autodesk.Navisworks.Api.Application;

namespace BIMaestro.Navisworks.UI
{
    // Navisworks can replace the XAML theme while merging plugin tabs.
    [Plugin("BIMaestro.RibbonHeader", "BIMA", DisplayName = "BIMaestro")]
    public sealed class RibbonHeaderPlugin : EventWatcherPlugin
    {
        private static readonly Brush Mint = Frozen(240, 255, 244);
        private static readonly Brush Ink = Frozen(24, 44, 34);
        private DateTime nextCheck;
        private FrameworkElement header;

        private static Brush Frozen(byte r, byte g, byte b)
        {
            var brush = new SolidColorBrush(Color.FromRgb(r, g, b));
            brush.Freeze();
            return brush;
        }

        public override void OnLoaded() => NavApplication.Idle += OnIdle;

        public override void OnUnloading()
        {
            NavApplication.Idle -= OnIdle;
            header = null;
        }

        private void OnIdle(object sender, EventArgs args)
        {
            if (DateTime.UtcNow < nextCheck) return;
            nextCheck = DateTime.UtcNow.AddSeconds(2);
            try
            {
                var ribbon = ComponentManager.Ribbon;
                if (ribbon == null || !ribbon.CheckAccess() || !ribbon.IsLoaded) return;
                if (header != null && header.IsLoaded && header.IsVisible)
                {
                    if (header is Control control && control.Background != Mint) Paint(header);
                    return;
                }
                header = FindHeader(ribbon);
                if (header != null) Paint(header);
            }
            catch (Exception ex)
            {
                System.Diagnostics.Trace.WriteLine("BIMaestro ribbon: " + ex.Message);
                NavApplication.Idle -= OnIdle;
            }
        }

        private static FrameworkElement FindHeader(DependencyObject node)
        {
            if (node is FrameworkElement element &&
                (element is ListBoxItem || element is TabItem || element is ContentPresenter))
            {
                var content = (element as ContentControl)?.Content ?? (element as ContentPresenter)?.Content;
                var tab = content as RibbonTab ?? element.DataContext as RibbonTab;
                // Never color the large content presenter that hosts the panels.
                if (element.ActualHeight > 0 && element.ActualHeight <= 48 &&
                    element.ActualWidth > 0 && element.ActualWidth <= 240 &&
                    (tab?.Id == "BIMA_TAB" || tab?.Title == "BIMaestro"))
                    return element;
            }
            for (int i = 0; i < VisualTreeHelper.GetChildrenCount(node); i++)
            {
                var match = FindHeader(VisualTreeHelper.GetChild(node, i));
                if (match != null) return match;
            }
            return null;
        }

        private static void Paint(DependencyObject node)
        {
            if (node is Control control)
            {
                control.SetValue(Control.BackgroundProperty, Mint);
                control.SetValue(Control.ForegroundProperty, Ink);
            }
            if (node is Border border) border.SetValue(Border.BackgroundProperty, Mint);
            if (node is TextBlock text)
            {
                text.SetValue(TextBlock.ForegroundProperty, Ink);
                text.SetValue(TextBlock.BackgroundProperty, Mint);
            }
            for (int i = 0; i < VisualTreeHelper.GetChildrenCount(node); i++)
                Paint(VisualTreeHelper.GetChild(node, i));
        }
    }
}
