using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Data;
using System.Windows.Input;
using static BIMaestro.Localization.UiLanguage;

namespace Famille
{
    internal partial class FamilyTypePicker : Window
    {
        private readonly List<Row> _rows;
        private readonly bool _forPlacement;
        private readonly bool _embedded;
        private readonly string _familyPath;
        private Row _automatic;
        private bool _batch;

        internal IReadOnlyList<string> SelectedNames =>
            _rows.Where(row => row.Chosen).Select(row => row.Name).ToArray();

        internal FamilyTypePicker(string familyPath, FamilyTypeCatalog catalog, ISet<string> existing,
            bool overwrite, bool forPlacement, string lastType = null, string requestedType = null)
        {
            InitializeComponent();
            _forPlacement = forPlacement;
            Title = T("BIMaestro – Catalogue de types", "BIMaestro – Type catalog");
            _familyPath = familyPath;
            FamilyName.Text = Path.GetFileNameWithoutExtension(familyPath);
            _embedded = catalog.Types.Count == 0;
            Instructions.Text = overwrite
                ? T("Cochez les types à charger. Les valeurs des types existants seront remplacées.",
                    "Check the types to load. Existing type parameter values will be overwritten.")
                : T("Cochez les types à charger ou double-cliquez sur un type. Les valeurs du projet seront conservées.",
                    "Check the types to load or double-click a type. Existing project values will be kept.");
            SearchLabel.Content = T("_Filtrer", "_Filter");
            Search.ToolTip = T("Nom de type ou valeur de paramètre", "Type name or parameter value");
            CheckButton.Content = T("Cocher les résultats", "Check results");
            ClearButton.Content = T("Tout décocher", "Clear all");
            ConfirmButton.Content = overwrite ? T("Recharger", "Reload") : T("Charger", "Load");
            CancelButton.Content = T("Annuler", "Cancel");
            Table.Columns[3].Header = T("État", "Status");
            if (_embedded)
            {
                Title = T("BIMaestro – Type à placer", "BIMaestro – Type to place");
                Instructions.Text = T("Choisissez le type à placer. Une étoile l’ajoute aux favoris de la rosace.",
                    "Choose the type to place. Use the star to add it to your radial menu favorites.");
                CheckButton.Visibility = Visibility.Collapsed;
                ClearButton.Visibility = Visibility.Collapsed;
                ConfirmButton.Content = T("Placer", "Place");
                Table.Columns[2].Width = new DataGridLength(1, DataGridLengthUnitType.Star);
            }

            var prefs = FamilyTypePreferences.Open();
            IEnumerable<string[]> values = _embedded
                ? existing.OrderBy(n => n, StringComparer.CurrentCultureIgnoreCase).Select(n => new[] { n })
                : catalog.Types;
            _rows = values.Select(fields => new Row(catalog.DisplayValues(fields), !catalog.IsAmbiguous(fields[0]),
                existing.Contains(fields[0]), prefs.IsFavorite(familyPath, fields[0]))).ToList();
            var warnings = new List<string>();
            if (!string.IsNullOrEmpty(requestedType) && !catalog.IsAmbiguous(requestedType))
                warnings.Add(string.Format(T("Le favori « {0} » a été renommé ou supprimé. Choisissez un autre type.",
                    "Favorite “{0}” was renamed or removed. Choose another type."), requestedType));
            var conflict = _rows.FirstOrDefault(r => !r.CanChoose && string.Equals(r.Name, requestedType, StringComparison.OrdinalIgnoreCase))
                           ?? _rows.FirstOrDefault(r => !r.CanChoose);
            if (conflict != null)
            {
                var original = catalog.Types.First(fields => fields[0] == conflict.Name);
                int column = Enumerable.Range(1, catalog.Headers.Length - 1)
                    .FirstOrDefault(i => original[i] != conflict.Values[i]);
                if (column > 0)
                {
                    var parts = catalog.Headers[column].Split(new[] { "##" }, StringSplitOptions.None);
                    warnings.Add(string.Format(T("« {0} » a plusieurs valeurs pour {1} ({2}).",
                        "“{0}” has conflicting values for {1} ({2})."), conflict.Name, parts[0] + FormatUnit(parts), conflict.Values[column]));
                }
                warnings.Add(T("Revit charge les types par nom. Donnez un nom distinct à chaque variante grisée dans le fichier TXT.",
                               "Revit loads types by name. Give each dimmed variant a unique name in the TXT file."));
                if (!_rows.Any(r => r.CanChoose))
                {
                    Instructions.Text = T("Aucun type ne peut être chargé tant que le catalogue contient ces doublons.",
                        "No type can be loaded until these duplicate names have been resolved.");
                    CancelButton.Content = T("Fermer", "Close");
                }
            }
            if (catalog.InvalidRows > 0)
                warnings.Add(T("Lignes illisibles ignorées dans le catalogue", "Unreadable catalog rows skipped") + " (" + catalog.InvalidRows + ").");
            if (warnings.Count != 0)
            {
                Warning.Text = string.Join(" ", warnings);
                Warning.Visibility = Visibility.Visible;
            }
            for (int i = 1; i < catalog.Headers.Length; i++)
            {
                string[] parts = catalog.Headers[i].Split(new[] { "##" }, StringSplitOptions.None);
                string unit = FormatUnit(parts);
                Table.Columns.Add(new DataGridTextColumn
                {
                    Header = new TextBlock { Text = parts[0] + unit, ToolTip = catalog.Headers[i], Margin = new Thickness(6, 0, 6, 0) },
                    Binding = new Binding("Values[" + i + "]"),
                    ElementStyle = (Style)FindResource("CellText"),
                    Width = DataGridLength.SizeToHeader, MinWidth = 100, MaxWidth = 280
                });
            }

            Table.ItemsSource = _rows;
            if (string.IsNullOrEmpty(requestedType))
            {
                _automatic = _rows.FirstOrDefault(r => r.CanChoose &&
                    (_rows.Count == 1 || string.Equals(r.Name, lastType, StringComparison.OrdinalIgnoreCase)));
                if (_automatic != null)
                {
                    _automatic.Chosen = true;
                    Loaded += (_, __) =>
                    {
                        if (_automatic != null) Table.ScrollIntoView(_automatic);
                    };
                }
            }
            foreach (var row in _rows) row.PropertyChanged += RowChanged;
            UpdateSummary();
        }

        private void Favorite_Click(object sender, RoutedEventArgs e)
        {
            if (sender is not Button { DataContext: Row row } || !row.CanChoose) return;
            if (FamilyTypePreferences.Open().SetFavorite(_familyPath, row.Name, !row.Favorite))
                row.ToggleFavorite();
            else
                MessageBox.Show(this, T("Impossible d’enregistrer ce favori. Vérifiez le dossier de préférences.",
                    "Could not save this favorite. Check the preferences folder."), Title);
            e.Handled = true;
        }

        private void RowChanged(object sender, PropertyChangedEventArgs e)
        {
            if (_batch || e.PropertyName != nameof(Row.Chosen)) return;
            var selected = (Row)sender;
            // Une coche manuelle doit remplacer la présélection du dernier type.
            if (selected.Chosen && (_embedded || _automatic != null))
            {
                _batch = true;
                foreach (var row in _rows) if (row != selected) row.Chosen = false;
                _batch = false;
            }
            _automatic = null;
            UpdateSummary();
        }

        private static string FormatUnit(string[] parts)
        {
            if (parts.Length < 3 || string.IsNullOrWhiteSpace(parts[2])) return "";
            string unit = parts[2].Trim().ToLowerInvariant();
            string symbol = unit switch
            {
                "millimeters" => "mm", "centimeters" => "cm", "meters" => "m",
                "inches" => "in", "feet" => "ft", "degrees" => "°", _ => unit
            };
            // Les anciens catalogues indiquent parfois « area##millimeters ».
            if (symbol != unit && symbol != "°")
            {
                if (parts[1].Equals("area", StringComparison.OrdinalIgnoreCase)) symbol += "²";
                if (parts[1].Equals("volume", StringComparison.OrdinalIgnoreCase)) symbol += "³";
            }
            return " (" + symbol + ")";
        }

        private void Search_Changed(object sender, TextChangedEventArgs e)
        {
            if (_rows == null) return;
            string term = Search.Text.Trim();
            Table.Items.Filter = item => term.Length == 0 ||
                ((Row)item).Values.Any(v => v.IndexOf(term, StringComparison.CurrentCultureIgnoreCase) >= 0);
            UpdateSummary();
        }

        private void SelectFiltered_Click(object sender, RoutedEventArgs e) => Choose(Table.Items.Cast<Row>(), true);
        private void Clear_Click(object sender, RoutedEventArgs e) => Choose(_rows, false);

        private void Choose(IEnumerable<Row> rows, bool choose)
        {
            _batch = true;
            if (_automatic != null) _automatic.Chosen = false;
            _automatic = null;
            foreach (var row in rows) row.Chosen = choose;
            _batch = false;
            UpdateSummary();
        }

        private void UpdateSummary()
        {
            var names = SelectedNames;
            Summary.Text = string.Format(T("Types visibles  {0} / {1}    ·    Sélection  {2}", "Visible types  {0} / {1}    ·    Selected  {2}"),
                Table.Items.Count, _rows.Count, names.Count);
            Placement.Text = !_forPlacement || names.Count == 0 ? "" : T("À placer — ", "To place — ") + names[0];
            ConfirmButton.IsEnabled = names.Count > 0;
            ClearButton.IsEnabled = names.Count > 0;
            CheckButton.IsEnabled = Table.Items.Cast<Row>().Any(r => r.CanChoose && !r.Chosen);
        }

        private void Row_DoubleClick(object sender, MouseButtonEventArgs e)
        {
            if (sender is DataGridRow { Item: Row row } && row.CanChoose && Table.CurrentColumn is DataGridTextColumn)
            {
                Choose(_rows, false);
                row.Chosen = true;
                DialogResult = true;
            }
        }

        private void Confirm_Click(object sender, RoutedEventArgs e)
        {
            if (SelectedNames.Count > 0) DialogResult = true;
        }

        private sealed class Row : INotifyPropertyChanged
        {
            public event PropertyChangedEventHandler PropertyChanged;
            public string[] Values { get; }
            public string Name => Values[0];
            public bool CanChoose { get; }
            public string Status { get; }
            public bool Favorite { get; private set; }
            public string Star => Favorite ? "★" : "☆";
            public string StarHint => Favorite
                ? T("Retirer ce type des favoris de la rosace", "Remove this type from radial menu favorites")
                : T("Ajouter ce type aux favoris de la rosace", "Add this type to radial menu favorites");
            public void ToggleFavorite()
            {
                Favorite = !Favorite;
                PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(Star)));
                PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(StarHint)));
            }

            private bool _chosen;
            public bool Chosen
            {
                get => _chosen;
                set
                {
                    if (!CanChoose || _chosen == value) return;
                    _chosen = value;
                    PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(Chosen)));
                }
            }

            internal Row(string[] values, bool canChoose, bool loaded, bool favorite)
            {
                Values = values;
                Favorite = favorite;
                CanChoose = canChoose;
                Status = !canChoose ? T("Nom ambigu", "Ambiguous name")
                    : loaded ? T("Dans le projet", "In project") : T("À charger", "New");
            }
        }
    }
}
