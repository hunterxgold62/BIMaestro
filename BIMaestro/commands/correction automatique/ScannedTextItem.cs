namespace ScanTextRevit
{
    /// <summary>
    /// Origine d'un texte relu. Seuls les textes (TextNote) sont corrigeables depuis l'audit :
    /// une étiquette assemble plusieurs paramètres et le reste porte souvent des termes techniques.
    /// </summary>
    public enum TextSourceKind
    {
        Unknown,
        TextNote,
        Tag,
        Parameter,
        Schedule,
        Revision
    }

    /// <summary>
    /// Contient le texte scanné et l'identifiant de l'élément source.
    /// </summary>
    public class ScannedTextItem
    {
        public string Text { get; set; }
        public string ElementId { get; set; }
        public TextSourceKind Kind { get; set; }
    }
}
