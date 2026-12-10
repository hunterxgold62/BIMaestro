namespace ScanTextRevit
{
    /// <summary>
    /// Représente une correction retournée par l'IA.
    /// </summary>
    public class CorrectionItem
    {
        /// <summary>
        /// Numéro de ligne dans l'entrée (défini par l'IA).
        /// </summary>
        public int LineNumber { get; set; }
        public string OriginalText { get; set; }
        public string CorrectedText { get; set; }
        public string Explanation { get; set; }
        /// <summary>
        /// "Mineur" si la correction concerne uniquement la ponctuation ou les espaces, 
        /// "Erreur" si c'est une véritable faute.
        /// </summary>
        public string Category { get; set; }
        /// <summary>
        /// Identifiant de l'élément Revit source.
        /// </summary>
        public string ElementId { get; set; }

        /// <summary>
        /// Identifiant de la vue ou feuille où se trouve le texte.
        /// </summary>
        public string ViewId { get; set; }

        /// <summary>
        /// Phrase exacte lue dans Revit (avant passage par l'IA), utilisée pour retrouver le texte à corriger.
        /// </summary>
        public string SourceText { get; set; }

        /// <summary>
        /// Origine du texte : seul un TextNote peut être corrigé depuis l'audit.
        /// </summary>
        public TextSourceKind SourceKind { get; set; }

        /// <summary>
        /// Texte réellement appliqué dans Revit (null tant que rien n'a été appliqué).
        /// </summary>
        public string AppliedText { get; set; }
    }
}
