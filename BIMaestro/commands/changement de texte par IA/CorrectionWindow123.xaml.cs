using System;
using System.Linq;
using System.Text;
using Newtonsoft.Json.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Input;
using IA;              // ← AiClient
using Licensing;      // ← LicenseManager
using BIMaestro.Localization;

namespace IA
{
    public partial class CorrectionWindow : Window
    {
        private const string HelpUrl = "https://www.bimaestro.fr/ia?outil=correction-texte-ia";
        public enum CorrectionDialogResult { None, OK, Cancel }
        public CorrectionDialogResult CorrectionResult { get; set; } = CorrectionDialogResult.None;
        public string CorrectedText { get; private set; } = "";

        private static readonly string[] StyleKeys = { "Classique", "Professionnelle", "Baratin", "Cool", "Personnalisé" };
        private readonly string _originalText;
        private readonly string _jwt;

        public CorrectionWindow(string originalText, string baselineCorrectedText, string jwt)
            : this(originalText, baselineCorrectedText, jwt, null)
        {
        }

        /// <param name="confirmLabel">Libellé du bouton de validation (ex. « Appliquer » depuis l'audit).</param>
        public CorrectionWindow(string originalText, string baselineCorrectedText, string jwt, string confirmLabel)
        {
            ThemeManager.EnsureThemeLoaded();
            InitializeComponent();

            

            // Contexte
            _originalText = originalText;
            _jwt = jwt;

            // Texte initial et proposition de base
            originalTextBox.Text = originalText;
            proposalsListBox.Items.Clear();
            proposalsListBox.Items.Add(CreateListBoxItemFromText(baselineCorrectedText));
            proposalsListBox.SelectedIndex = 0;
            CorrectedText = baselineCorrectedText;
            finalTextBox.Text = baselineCorrectedText;
            if (!string.IsNullOrEmpty(confirmLabel))
                okButton.Content = confirmLabel;

            // Événements UI (le double-clic est déjà relié dans le XAML)
            styleComboBox.SelectionChanged += styleComboBox_SelectionChanged;
            proposalsListBox.SelectionChanged += proposalsListBox_SelectionChanged;
        }

        // La proposition choisie remplit le texte final, que l'utilisateur peut encore retoucher
        // (termes techniques, abréviations) avant de valider.
        private void proposalsListBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (proposalsListBox.SelectedItem is ListBoxItem lbi)
                finalTextBox.Text = GetPlainTextFromListBoxItem(lbi);
        }

        private void HelpButton_Click(object sender, RoutedEventArgs e)
        {
            try
            {
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(HelpUrl) { UseShellExecute = true });
            }
            catch (System.Exception ex)
            {
                MessageBox.Show(UiLanguage.Get("CorrectionWindow123.xaml.UnableToOpenTheHelpPage") + ex.Message, "BIMaestro", MessageBoxButton.OK, MessageBoxImage.Warning);
            }
        }

        private void okButton_Click(object sender, RoutedEventArgs e)
        {
            CorrectedText = (finalTextBox.Text ?? string.Empty).Trim();

            CorrectionResult = CorrectionDialogResult.OK;
            DialogResult = true;
            Close();
        }

        private void cancelButton_Click(object sender, RoutedEventArgs e)
        {
            CorrectionResult = CorrectionDialogResult.Cancel;
            DialogResult = false;
            Close();
        }

        // === On remplace le HttpClient direct par AiClient.SendOpenAI ===
        private async void rephraseButton_Click(object sender, RoutedEventArgs e)
        {
            // Par index : le libellé affiché est traduit en anglais.
            string style = StyleKeys[Math.Max(0, Math.Min(StyleKeys.Length - 1, styleComboBox.SelectedIndex))];
            string custom = customInstructionTextBox.Text.Trim();

            try
            {
                string prompt = GeneratePrompt(_originalText, style, custom);

                // Appel via AiClient
                var jsonDoc = await Task.Run(() =>
    AiClient.SendOpenAI(_jwt, AiClient.TextModel, prompt, 3)
                );

                // Extraction des résultats
                var suggestions = jsonDoc["choices"]?
                    .Select(ch => ch?["message"]?["content"]?.ToString()?.Trim())
                    .Where(s => !string.IsNullOrEmpty(s))
                    .ToList() ?? new System.Collections.Generic.List<string>();
                if (suggestions.Count == 0)
                    return;

                // Affichage
                proposalsListBox.Items.Clear();
                foreach (var s in suggestions)
                    proposalsListBox.Items.Add(CreateListBoxItemFromText(s));
                if (proposalsListBox.Items.Count > 0)
                    proposalsListBox.SelectedIndex = 0;
            }
            catch (InvalidOperationException ex) when (ex.Message == AiClient.QuotaExceededMessage)
            {
                // MessageBox.Show utilise la constante définie dans AiClient
                MessageBox.Show(
                    UiLanguage.IsEnglish ? "Your AI quota has been exceeded." : AiClient.QuotaExceededMessage,
                    UiLanguage.Get("CorrectionWindow123.xaml.QuotaExceeded"),
                    MessageBoxButton.OK,
                    MessageBoxImage.Warning
                );
            }
            catch (InvalidOperationException ex)
            {
                // autres erreurs IA
                MessageBox.Show(ex.Message, UiLanguage.Get("CorrectionWindow123.xaml.AIError"), MessageBoxButton.OK, MessageBoxImage.Error);
            }
            catch (Exception ex)
            {
                // async void : une exception non interceptée ici fermerait Revit.
                MessageBox.Show(ex.Message, UiLanguage.Get("CorrectionWindow123.xaml.AIError"), MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }
        

        private void proposalsListBox_MouseDoubleClick(object sender, MouseButtonEventArgs e)
        {
            if (proposalsListBox.SelectedItem is ListBoxItem sel)
            {
                proposalsListBox.Items.Clear();
                proposalsListBox.Items.Add(sel);
            }
        }

        private void styleComboBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (customInstructionPanel == null) return;
            customInstructionPanel.Visibility =
                (styleComboBox.SelectedIndex == StyleKeys.Length - 1)
                ? Visibility.Visible
                : Visibility.Collapsed;
        }

        

        // === Utilitaires de rendu ===

        private ListBoxItem CreateListBoxItemFromText(string correctedText)
        {
            var lbItem = new ListBoxItem();
            var tblock = new TextBlock { TextWrapping = TextWrapping.Wrap };

            var origWords = _originalText.Split(' ');
            var correctedWords = correctedText.Split(' ');

            for (int i = 0; i < correctedWords.Length; i++)
            {
                string word = correctedWords[i];
                var run = new Run(word + " ");
                if (i < origWords.Length && word != origWords[i])
                    run.FontWeight = FontWeights.Bold;
                tblock.Inlines.Add(run);
            }

            lbItem.Content = tblock;
            return lbItem;
        }

        private string GetPlainTextFromListBoxItem(ListBoxItem lbi)
        {
            if (lbi.Content is TextBlock tb)
            {
                var sb = new StringBuilder();
                foreach (var inline in tb.Inlines)
                    if (inline is Run run)
                        sb.Append(run.Text);
                return sb.ToString().Trim();
            }
            return "";
        }

        

        private string GeneratePrompt(string inputText, string style, string customInstruction)
        {
            if (UiLanguage.IsEnglish)
            {
                return style switch
                {
                    "Professionnelle" => $"Rewrite the following text in a formal, professional style without adding information: {inputText}",
                    "Baratin" => $"Rewrite the following text using sophisticated vocabulary and elaborate phrasing: {inputText}",
                    "Cool" => $"Rewrite the following text in a relaxed, friendly tone: {inputText}",
                    "Personnalisé" => $"Rewrite only according to these instructions, without explanations:\n{customInstruction}\n\n{inputText}",
                    _ => $"Rewrite the following text to make it clearer without adding information: {inputText}",
                };
            }

            return style switch
            {
                "Professionnelle" =>
                    $"Reformulez le texte suivant dans un style formel et professionnel, sans ajouter d’informations : {inputText}",
                "Baratin" =>
                    $"Réécrivez le texte suivant en utilisant un vocabulaire sophistiqué et des tournures élaborées : {inputText}",
                "Cool" =>
                    $"Reformulez le texte suivant avec un ton détendu et convivial : {inputText}",
                "Personnalisé" =>
                    $"Reformulez uniquement selon ces instructions, sans explications :\n{customInstruction}\n\n{inputText}",
                _ => // Classique
                    $"Reformulez le texte suivant pour le rendre plus clair, sans ajouter d’informations : {inputText}",
            };
        }
    }
}
