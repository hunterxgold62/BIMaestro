using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using BIMaestro.Welcome;
using static BIMaestro.Localization.UiLanguage;

namespace BIMaestro.Discovery
{
    internal partial class DiscoveryWindow : Window
    {
        private readonly DiscoveryState state = DiscoveryState.Current;
        private readonly Func<string, bool, bool> launch;
        private static readonly Brush Ink = ColorBrush("#11223C"), Teal = ColorBrush("#006C58"),
            Mint = ColorBrush("#D5F4E8"), Slate = ColorBrush("#394E60");
        private static readonly string Assets = Path.Combine(Path.GetDirectoryName(typeof(DiscoveryWindow).Assembly.Location), "Content", "ToolTipExamples");
        private static readonly Lazy<BitmapSource> Sheet = new Lazy<BitmapSource>(() => ReadImage("Discovery.png"));
        private int section = -1;
        private string context, selected;
        private bool document, learning, expanded, suppressSearch, showingHome, favoritesPage, lessonsPage;
        private int suggestionIndex;
        private string[] suggestions;
        private bool Compact => DetailScroll.ActualHeight > 0 && DetailScroll.ActualHeight < 355;
        private List<Activity> choices;
        private readonly Dictionary<string, Button> buttons = new Dictionary<string, Button>();
        private string MatchingContext => state.PreferredSection < 0 ||
            Activity.Sections[state.PreferredSection].Keys.Contains(context) ? context : null;

        internal DiscoveryWindow(Func<string, bool, bool> launch)
        {
            this.launch = launch;
            InitializeComponent();
            Icon = AppUI.CommandIcon("DiscoveryHome", 32);
            MaxHeight = Math.Max(MinHeight, SystemParameters.WorkArea.Height - 28);
            Height = Math.Min(Height, MaxHeight);
            Preferences.Content = T("⚙  Préférences", "⚙  Preferences");
            Placeholder.Text = T("Ex. tourner une vanne, retrouver un objet supprimé, exporter en DWG…", "Try rotating a valve, finding a deleted object or exporting DWG…");
            Search.ToolTip = Placeholder.Text;
            System.Windows.Automation.AutomationProperties.SetName(Search, T("Rechercher un outil", "Search tools"));
            Clear.ToolTip = T("Effacer la recherche", "Clear search");
            Startup.IsChecked = state.ShowHome;
            Startup.Content = T("Afficher au démarrage", "Show at startup");
            Stars.Content = T("★  Mes favoris", "★  Favorites");
            Learn.Content = T("Exercices", "Exercises");
            Invitation.Content = T("Recevoir les nouveautés", "Subscribe to updates");
            Invitation.Visibility = state.CanInvite && WelcomeManager.CanInvite ? Visibility.Visible : Visibility.Collapsed;
            PreviewKeyDown += (_, e) =>
            {
                if (e.Key == Key.Escape)
                {
                    if (showingHome) Close();
                    else Home(null, null);
                    e.Handled = true;
                }
                if (e.Key == Key.K && Keyboard.Modifiers == ModifierKeys.Control)
                { Search.Focus(); Search.SelectAll(); e.Handled = true; }
            };
            DetailScroll.SizeChanged += (_, e) =>
            {
                if (e.HeightChanged)
                    ResizePreview();
            };
            Home(null, null);
        }

        private void ResizePreview()
        {
            if (Detail.Children.OfType<Border>().FirstOrDefault() is Border frame)
            {
                frame.Height = Compact ? 76 : 162;
                frame.Visibility = DetailScroll.ActualHeight < 300 ? Visibility.Collapsed : Visibility.Visible;
            }
        }

        private static Brush ColorBrush(string value)
        {
            var brush = (SolidColorBrush)new BrushConverter().ConvertFromString(value);
            brush.Freeze();
            return brush;
        }

        private static TextBlock Text(string text, double size = 14, Brush color = null, bool bold = false) =>
            new TextBlock { Text = text, Foreground = color ?? Ink, FontSize = size, TextWrapping = TextWrapping.Wrap,
                FontWeight = bold ? FontWeights.SemiBold : FontWeights.Normal, VerticalAlignment = VerticalAlignment.Center };

        private static Button ActionButton(string caption, Action action, bool primary = false)
        {
            var button = new Button { Content = caption, HorizontalContentAlignment = HorizontalAlignment.Center,
                Margin = new Thickness(0, primary ? 10 : 2, 0, 0) };
            if (primary) { button.Background = Teal; button.Foreground = Brushes.White; button.FontSize = 15; }
            if (action != null) button.Click += (_, __) => action();
            return button;
        }

        private Button Row(string key, string title, Action activate, bool large = false)
        {
            var row = new DockPanel();
            var icon = new Image { Width = large ? 24 : 23, Height = large ? 24 : 23,
                Source = AppUI.CommandIcon(key, 56), Margin = new Thickness(0, 0, 13, 0) };
            RenderOptions.SetBitmapScalingMode(icon, BitmapScalingMode.HighQuality);
            row.Children.Add(icon);
            var mark = Text(!large && state.Favorites.Contains(key) ? "★" : "›", 19, Teal);
            DockPanel.SetDock(mark, Dock.Right);
            row.Children.Add(mark);
            row.Children.Add(Text(title, large ? 16 : 15, Ink, true));
            var button = ActionButton(title, activate);
            button.Content = row;
            button.HorizontalContentAlignment = HorizontalAlignment.Stretch;
            button.Padding = new Thickness(10, large ? 5 : 10, 10, large ? 5 : 10);
            System.Windows.Automation.AutomationProperties.SetName(button, title);
            Rows.Children.Add(button);
            Rows.Children.Add(new Border { Background = ColorBrush("#DFE9EB"), Height = 1, Margin = new Thickness(10, 1, 8, 0) });
            return button;
        }

        internal void SetContext(bool open, string suggestion, bool training)
        {
            if (document == open && context == suggestion && learning == training) return;
            document = open;
            context = suggestion;
            learning = training;
            if (showingHome) Recommend();
            else if (selected != null) Present(Activity.Find(selected));
        }

        internal void Notify(string message)
        {
            Status.Text = message;
            Status.Visibility = Visibility.Visible;
        }

        private void Save()
        {
            if (!state.Save()) Notify(T("Impossible de sauvegarder vos préférences.", "Could not save your preferences."));
        }

        private void StartupChanged(object sender, RoutedEventArgs e) { state.ShowHome = Startup.IsChecked == true; Save(); }

        private void Reset(string title, bool home = false, bool keepSearch = false)
        {
            favoritesPage = lessonsPage = false;
            showingHome = home;
            section = -1;
            expanded = false;
            selected = null;
            choices = null;
            buttons.Clear();
            if (!keepSearch)
            {
                suppressSearch = true;
                Search.Text = "";
                suppressSearch = false;
            }
            Placeholder.Visibility = Clear.Visibility = Visibility.Collapsed;
            if (Search.Text.Length == 0) Placeholder.Visibility = Visibility.Visible;
            else Clear.Visibility = Visibility.Visible;
            Back.Content = home ? T("Outils pour Revit", "Tools for Revit") : T("←  Accueil", "←  Home");
            Back.FontSize = home ? 18 : 14;
            More.Visibility = Status.Visibility = Visibility.Collapsed;
            Heading.Text = title;
            Intro.Visibility = home ? Visibility.Visible : Visibility.Collapsed;
            Intro.Text = T("Choisissez une tâche pour découvrir les outils ou essayez un exercice dans une maquette séparée.",
                "Choose a task to explore the tools or try an exercise in a separate model.");
            Rows.Children.Clear();
            MenuScroll.ScrollToTop();
            ClearDetail();
        }

        private void ClearDetail()
        {
            Detail.Children.Clear();
            DetailScroll.ScrollToTop();
        }

        private void Home(object sender, RoutedEventArgs e)
        {
            Reset(T("Bienvenue dans BIMaestro", "Welcome to BIMaestro"), true);
            foreach (var group in Activity.Sections.Select((s, i) => (s, i)))
                Row(group.s.Keys[0], group.s.Name, () => Category(group.i), true);
            More.Visibility = Visibility.Visible;
            More.Content = T("Tous les outils  →", "All tools  →");
            Recommend();
        }

        private void Recommend()
        {
            var pending = Activity.All.FirstOrDefault(x => x.Exercise != null && x.Exercise == state.PendingExercise);
            int focus = state.PreferredSection;
            int recent = Array.FindIndex(Activity.Sections, s => s.Keys.Contains(state.Recent));
            var picks = focus >= 0 ? Activity.Sections[focus].Keys :
                recent >= 0 ? Activity.Sections[recent].Keys :
                new[] { "FamilyBrowser", "MepBooster", "ElementRenamerButton", "Clash 3D", "PublishMepWebCommand" };
            var suggested = picks.Select(Activity.Find).FirstOrDefault(t => !state.Used.Contains(t.Id) && (t.Exercise == null || !state.Completed.Contains(t.Exercise)));
            var first = pending ?? Activity.Find(MatchingContext) ?? suggested ?? Activity.Find(picks[0]);
            suggestionIndex = 0;
            suggestions = new[] { first.Id }.Concat(picks).Distinct().ToArray();
            Present(first);
        }

        private void Category(int index, bool all = false)
        {
            var group = Activity.Sections[index];
            Reset(group.Name);
            section = index;
            expanded = all;
            var keys = group.Keys;
            var initial = keys.Contains(context) ? context : keys[0];
            var visible = keys.Take(5).ToList();
            if (!visible.Contains(initial)) visible[4] = initial;
            List((all ? keys.AsEnumerable() : visible).Select(Activity.Find), initial);
            if (keys.Length > 5)
            {
                More.Content = all ? T("←  Sélection", "←  Highlights") : T("Voir les " + (keys.Length - 5) + " autres outils  →", "Show " + (keys.Length - 5) + " more tools  →");
                More.Visibility = Visibility.Visible;
            }
        }

        private void Expand(object sender, RoutedEventArgs e)
        {
            if (section >= 0) Category(section, !expanded);
            else { Reset(T("Tous les outils", "All tools")); List(Activity.All.OrderBy(t => t.Title)); }
        }

        private void List(IEnumerable<Activity> items, string initial = null)
        {
            choices = items.ToList();
            if (choices.Count == 0)
            {
                Rows.Children.Add(Text(T("Aucun outil trouvé. Essayez un verbe ou un objet.", "No matches. Try a verb or object."), 16));
                Detail.Children.Add(ActionButton(T("Parcourir les outils", "Browse tools"), () => Home(null, null)));
                return;
            }
            foreach (var t in choices)
            {
                var b = Row(t.Id, t.Title, () => Present(t));
                b.ToolTip = AppUI.CommandLabel(t.Id);
                buttons[t.Id] = b;
            }
            Present(choices.FirstOrDefault(x => x.Id == initial) ?? choices[0]);
        }

        private void ClearSearch(object sender, RoutedEventArgs e) => Home(null, null);
        private void SearchChanged(object sender, TextChangedEventArgs e)
        {
            if (suppressSearch || Rows == null) return;
            if (string.IsNullOrWhiteSpace(Search.Text)) { Home(null, null); return; }
            Reset(T("Résultats de recherche", "Search results"), keepSearch: true);
            List(Activity.Search(Search.Text));
        }

        private void Tutorials(object sender, RoutedEventArgs e)
        {
            Reset(T("Exercices sur la maquette d’essai", "Exercises on the practice model"));
            lessonsPage = true;
            List(Activity.All.Where(x => x.Exercise != null), Activity.All.FirstOrDefault(x =>
                x.Exercise != null && x.Exercise == state.PendingExercise)?.Id);
        }

        private void Favorites(object sender, RoutedEventArgs e)
        {
            Reset(T("Mes favoris", "My favorites"));
            favoritesPage = true;
            var items = state.Favorites.Select(Activity.Find).Where(t => t != null).ToList();
            if (items.Count > 0) List(items);
            else
            {
                Rows.Children.Add(Text(T("Cliquez sur l’étoile d’un outil pour le retrouver ici.", "Star a tool to keep it here."), 16));
                Detail.Children.Add(ActionButton(T("Choisir un outil", "Choose a tool"), () => Home(null, null), true));
            }
        }

        private static BitmapImage ReadImage(string file)
        {
            string path = Path.Combine(Assets, file);
            if (!File.Exists(path)) return null;
            var image = new BitmapImage();
            image.BeginInit();
            image.CacheOption = BitmapCacheOption.OnLoad;
            image.UriSource = new Uri(path);
            image.EndInit();
            image.Freeze();
            return image;
        }

        private static ImageSource Illustration(Activity t)
        {
            int cell = t.Id switch
            {
                "MepBooster" => 0, "Bride auto" or "Suppression de brides" or "Choix bride" => 1,
                "Clash 3D" => 2,
                "FamilyBrowser" => 3,
                "ElementRenamerButton" or "OpenSheetFromViewButton" or "ViewTemplateTransfer" => 4,
                "PublishMepWebCommand" or "WebStorageCommand" or "ImportMepWebCommand" => 5, _ => -1
            };
            try
            {
                if (cell >= 0 && Sheet.Value != null)
                {
                    int w = Sheet.Value.PixelWidth / 2, h = Sheet.Value.PixelHeight / 3;
                    return new CroppedBitmap(Sheet.Value, new Int32Rect(cell % 2 * w, cell / 2 * h, w, h));
                }
                if (t.Id is "HomeAppearanceTest" or "Couleur de projet" or "PropertiesAppearance" or "Rosace" or "ViewThumbnailBatch")
                {
                    var image = ReadImage(Path.Combine("..", "Discovery", (t.Id == "Couleur de projet" ? "Appearance" : t.Id) + ".png"));
                    if (image != null) return image;
                }
            }
            catch (Exception ex) { System.Diagnostics.Debug.WriteLine(ex.Message); }
            return AppUI.CommandIcon(t.Id, 96);
        }

        private void Present(Activity t)
        {
            if (t == null) return;
            ClearDetail();
            selected = t.Id;
            foreach (var pair in buttons) pair.Value.Background = pair.Key == selected ? Mint : Brushes.Transparent;
            var header = new DockPanel();
            bool favorite = state.Favorites.Contains(t.Id);
            var star = ActionButton(favorite ? "★" : "☆", () =>
            {
                if (favorite) state.Favorites.Remove(t.Id); else state.Favorites.Add(t.Id);
                Save();
                if (favoritesPage) Favorites(null, null);
                else
                {
                    if (buttons.TryGetValue(t.Id, out var row))
                        ((TextBlock)((DockPanel)row.Content).Children[1]).Text = favorite ? "›" : "★";
                    Present(t);
                }
            });
            star.ToolTip = favorite ? T("Retirer des favoris", "Remove from favorites") : T("Ajouter aux favoris", "Add to favorites");
            System.Windows.Automation.AutomationProperties.SetName(star, (string)star.ToolTip);
            star.FontSize = 21;
            star.Padding = new Thickness(6,0,6,0);
            DockPanel.SetDock(star, Dock.Right);
            if (showingHome && suggestions?.Length > 1)
            {
                var next = ActionButton("→", () =>
                {
                    suggestionIndex = (suggestionIndex + 1) % suggestions.Length;
                    Present(Activity.Find(suggestions[suggestionIndex]));
                });
                next.Padding = new Thickness(7, 0, 7, 0);
                next.FontSize = 19;
                next.ToolTip = T("Découvrir un autre outil", "Discover another tool");
                System.Windows.Automation.AutomationProperties.SetName(next, (string)next.ToolTip);
                DockPanel.SetDock(next, Dock.Right);
                header.Children.Add(next);
            }
            header.Children.Add(star);
            bool pending = t.Exercise != null && state.PendingExercise == t.Exercise;
            bool known = state.Used.Contains(t.Id) || state.Completed.Contains(t.Exercise);
            string label = pending ? T("Exercice interrompu", "Unfinished exercise") +
                (state.LastStep > 0 ? T(" · Étape ", " · Step ") + state.LastStep : "") :
                context == t.Id ? T("Dans cette vue", "In this view") : showingHome && !known ? T("À découvrir", "Discover") : "";
            string command = AppUI.CommandLabel(t.Id);
            header.Children.Add(Text(label.Length == 0 ? command : label + "   ·   " + command, 14, Teal, true));
            Detail.Children.Add(header);

            var picture = new Image { Source = Illustration(t), Stretch = Stretch.Uniform };
            RenderOptions.SetBitmapScalingMode(picture, BitmapScalingMode.HighQuality);
            var frame = new Border { Background = Brushes.White, CornerRadius = new CornerRadius(8),
                Height = Compact ? 76 : 162, Margin = new Thickness(0,7,0,10), Child = picture };
            Detail.Children.Add(frame);
            if (DetailScroll.ActualHeight > 0) ResizePreview();
            Detail.Children.Add(Text(t.Title, 20, Ink, true));
            var help = Text(Guidance(t), 14, Slate);
            help.Margin = new Thickness(0,4,0,0);
            Detail.Children.Add(help);

            bool tutorial = lessonsPage;
            bool canRun = document || Activity.WithoutDocument(t.Id);
            bool training = t.Exercise != null || t.Id == "CreateDemoProject";
            bool showLesson = training && (tutorial || !canRun || (learning && !Activity.WithoutDocument(t.Id)));
            var links = new WrapPanel { HorizontalAlignment = HorizontalAlignment.Center };
            void Offer(string caption, Action action, bool primary)
            {
                var button = ActionButton(caption, action, primary);
                if (primary) Detail.Children.Add(button);
                else links.Children.Add(button);
            }
            if (training)
            {
                var caption = t.Id == "CreateDemoProject" ? (learning ? T("Choisir un exercice", "Choose exercise") : T("Ouvrir la maquette d’essai", "Open practice model")) :
                    pending ? T("Relancer l’exercice", "Restart exercise") :
                    learning ? T("Lancer l’exercice", "Start exercise") : T("Essayer sur la maquette d’essai", "Try on practice model");
                Offer(caption, () => Run(t.Id, true), showLesson || t.Id == "CreateDemoProject");
            }
            if (canRun && t.Id != "CreateDemoProject")
                Offer(t.Id switch
                {
                    "Couleur de projet" => T("Ouvrir les couleurs", "Open colors"),
                    "BIMaestro_Exemple" => T("Ouvrir le site BIMaestro", "Open BIMaestro website"),
                    "ContactCommand" => T("Ouvrir LinkedIn", "Open LinkedIn"),
                    "SupportCommand" => T("Ouvrir Ko-fi", "Open Ko-fi"),
                    "NOTE_MAJ" => T("Ouvrir les nouveautés", "Open release notes"),
                    _ => T("Ouvrir l’outil", "Open tool")
                }, () => Run(t.Id, false), !showLesson);
            Detail.Children.Add(links);
            if (!canRun && t.Id != "CreateDemoProject")
            {
                var note = Text(T("Pour utiliser l’outil, ouvrez votre projet dans Revit.", "To use this tool, open a Revit document."), 13, Slate);
                note.Margin = new Thickness(0,8,0,0);
                Detail.Children.Add(note);
            }
        }

        private static string Guidance(Activity tool) => tool.Id switch
        {
            "FamilyBrowser" => T("Choisissez un dossier, comparez les aperçus et placez la famille choisie dans votre vue.", "Browse a folder, compare previews and place a family in your view."),
            "Couleur de projet" => T("Ouvrez Apparence, choisissez un panneau du ruban et testez une couleur avant de l’enregistrer.", "Open Appearance, select a ribbon panel and preview a color before saving."),
            "MepBooster" => T("Sélectionnez une vanne en plan ou en 3D. Survolez la pastille pour vérifier l’angle, puis cliquez pour appliquer la rotation.", "Select a valve in plan or 3D. Hover over the marker to check the angle, then click to rotate."),
            "Clash 3D" => T("Dans la maquette d’essai, repérez deux collisions, corrigez le croisement de tuyaux, puis relancez le contrôle.", "Find two clashes in the practice model, fix the pipe crossing and check again."),
            "Qui a fait ça ?" => T("Filtrez l’historique par auteur ou par action, puis localisez en 3D l’emplacement d’un objet supprimé.", "Filter history by author or action, then locate a deleted object in 3D."),
            "GestionExcelCmd" => T("Exportez une nomenclature de stationnement, modifiez les numéros dans Excel puis réimportez le fichier pour vérifier les places.", "Export a parking schedule, edit the numbers in Excel, then import it and check the spaces."),
            "ElementRenamerButton" => T("Sélectionnez des éléments et choisissez le paramètre à numéroter. Vérifiez le tri par niveau avant d’appliquer.", "Select elements and a parameter to number. Check the sort order by level before applying."),
            "ViewTemplateTransfer" => T("Dans l’exercice, exportez les réglages des tuyaux rouges de la vue source, puis appliquez-les à la vue cible.", "In the exercise, export the red pipe display from the source view and apply it to the target view."),
            "PipeLengthByDiameterV2" => T("Sélectionnez un réseau et filtrez par système. Comparez les longueurs et les quantités de raccords par diamètre avant l’export Excel.", "Select a network and filter by system. Check lengths and fitting counts by diameter before exporting."),
            "ResérvationAuto" => T("Repérez le passage d’un réseau à travers une paroi. Réglez le jeu autour du réseau et vérifiez la réservation créée.", "Find a penetration through a wall, set the clearance and inspect the opening."),
            "Bride auto" => T("Choisissez le type dans « Choisir la bride par défaut ». Sélectionnez les extrémités, puis lancez la pose.", "Choose a default flange type, select the ends and start placement."),
            "ViewDeckToggle" => T("Ouvrez deux vues dans un projet Revit pour passer de l’une à l’autre par leurs miniatures.", "Open two project views to switch between their thumbnails."),
            _ => AppUI.CommandHelp(tool.Id)
        };

        private void Run(string key, bool training)
        {
            try
            {
                if (!launch(key, training)) Notify(T("Revit est occupé. Réessayez dans un instant.", "Revit is busy. Please try again."));
            }
            catch (Exception ex) { Notify(ex.Message); }
        }

        private void Options(object sender, RoutedEventArgs e)
        {
            Reset(T("Préférences", "Preferences"));
            Rows.Children.Add(Text(T("Que souhaitez-vous découvrir ?", "What would you like to discover?"), 18, Ink, true));
            var combo = new ComboBox { Margin = new Thickness(0,14,12,12), Padding = new Thickness(8),
                ItemsSource = new[]{ T("Tous les domaines", "All areas") }.Concat(Activity.Sections.Select(x => x.Name)),
                SelectedIndex = state.PreferredSection + 1 };
            combo.SelectionChanged += (_, __) => { state.PreferredSection = combo.SelectedIndex - 1; Save(); };
            Rows.Children.Add(combo);
            Rows.Children.Add(Text(T("Ce choix guide les suggestions. Les favoris et la progression restent sur ce poste.",
                "This sets your suggestions. Favorites and progress are stored on this device."), 14, Slate));
            Rows.Children.Add(ActionButton(T("Retour à l’accueil", "Back to Home"), () => Home(null,null), true));
            Detail.Children.Add(Text(T("Disposition du ruban", "Ribbon layout"), 20, Ink, true));
            var classic = new CheckBox { Content = T("Utiliser le ruban classique", "Use the classic ribbon"),
                IsChecked = state.ClassicNextStart, Margin = new Thickness(0,16,0,12) };
            classic.Click += (_, __) =>
            {
                state.ClassicNextStart = classic.IsChecked == true;
                Notify(T("Ce choix s’appliquera au prochain démarrage de Revit.", "The layout changes next time Revit starts."));
                Save();
            };
            Detail.Children.Add(classic);
            Detail.Children.Add(Text(T("Chaque disposition garde son propre ordre de boutons. Redémarrez Revit pour changer de ruban. Le bouton Accueil reste disponible dans les deux versions.",
                "Each layout keeps its own button order. Restart Revit to switch. Both layouts include Home."), 14, Slate));
            Detail.Children.Add(ActionButton(T("Configurer le ruban actuel", "Configure current ribbon"), () => Run("CustomizeRibbon", false), true));
        }

        private void Profile(object sender, RoutedEventArgs e)
        {
            WelcomeManager.Invite(this);
            Invitation.Visibility = Visibility.Collapsed;
        }
    }
}
