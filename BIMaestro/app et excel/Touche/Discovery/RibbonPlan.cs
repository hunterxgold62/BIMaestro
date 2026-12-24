using System.Linq;
using static BIMaestro.Localization.UiLanguage;

namespace BIMaestro.Discovery
{
    // One column is either a large action or three compact controls.
    // Only the four menu-only controls have a separate ID and no default action.
    internal static class RibbonPlan
    {
        internal sealed class Slot
        {
            internal readonly string Id, MenuLabel, Icon;
            internal readonly string[] Commands;
            internal bool IsMenu => MenuLabel != null;

            internal Slot(string id, string label, string icon, string[] commands)
            {
                Id = id;
                MenuLabel = label;
                Icon = icon;
                Commands = commands;
            }
        }

        internal sealed class Panel
        {
            internal readonly string Name, English, ColorKey;
            internal readonly int Color;
            internal readonly Slot[][] Columns;
            internal string Title => T(Name, English);

            internal Panel(string name, string english, string colorKey, int color, params Slot[][] columns)
            {
                Name = name;
                English = english;
                // Keep the seven previous palette keys so a saved color follows its panel.
                ColorKey = colorKey;
                Color = color;
                Columns = columns;
            }
        }

        private static Slot Button(params string[] ids) => new Slot(ids[0], null, null, ids);
        private static Slot[] Large(params string[] ids) => new[] { Button(ids) };
        private static Slot Menu(string id, string fr, string en, string icon, params string[] ids) =>
            new Slot(id, T(fr, en), icon, ids);

        internal static readonly Panel[] Panels =
        {
            new Panel("Découvrir", "Discover", "Outils IA", 0xF9E6A1,
                Large("DiscoveryHome"),
                Large("CreateDemoProject")),
            new Panel("Vues et objets", "Views and objects", "Outils de Visualisation", 0xCFE6F8,
                Large("OpenSheetFromViewButton", "ReorientViewButton", "ViewTemplateTransfer", "ViewThumbnailBatch", "Surcharges vues"),
                Large("HighlightElementsByCategories", "Sélection d'objet"),
                Large("ElementRenamerButton", "PhaseQuickEditButton")),
            new Panel("Réseaux MEP", "MEP systems", "Modification", 0xFFCE94,
                Large("MepBooster", "PipeSystemColors"),
                Large("ResérvationAuto"),
                Large("Bride auto", "Choix bride", "Suppression de brides"),
                Large("PipeLengthByDiameterV2")),
            new Panel("Contrôle et entretien", "Check and maintain", "Analyse", 0xACE9CB,
                Large("Clash 3D"),
                new[]
                {
                    Button("GetPaintedMaterialsButton"),
                    Button("AnalysePoidsButton"),
                    Button("Purge du plan")
                }),
            new Panel("Familles", "Families", "Spécifique aux familles", 0xA7DFF9,
                Large("FamilyBrowser", "Rosace", "CommunityFamilies", "StepToRevit"),
                Large("FamilyTools", "ConvertSharedToFamily", "PurgeFamilyParameters")),
            new Panel("Atelier IA", "AI workshop", "Atelier IA", 0xDBC6FB,
                Large("CodexChat", "Familytraduction"),
                Large("ScanText", "FamilyViewtraduction"),
                Large("RealisticViewImage")),
            new Panel("Données", "Data", "Données", 0xFFD1C2,
                Large("GestionExcelCmd", "Export Nomenclature"),
                new[]
                {
                    Button("ExportDwgBatch"),
                    Menu("DiscoveryUnits", "Unités", "Units", "Mint_units.png", "Export d'unité", "Import d'unité"),
                    Menu("DiscoveryDynamo", "Dynamo", "Dynamo", "Mint_dynamoMenu.png", "dynamo 1", "dynamo 2", "dynamo 3", "dynamo 4", "dynamo 5", "dynamo réglage")
                }),
            new Panel("Partage", "Sharing", "Beta", 0xF4C8EB,
                Large("PublishMepWebCommand", "ImportMepWebCommand", "WebStorageCommand", "ManageSiteCommand", "RevitGameCommand")),
            new Panel("Suivi", "Tracking", "Suivi", 0xFBE4A9,
                Large("Qui a fait ça ?", "ElementHistoryHoverToggle"),
                Large("Temps par projet", "Suivi maquette collaboratif")),
            new Panel("Interface et aide", "Interface and help", "Couleur et information", 0xCBD7FB,
                Large("Couleur de projet", "PropertiesAppearance", "HomeAppearanceTest", "ViewDeckToggle", "Couleur de maquette"),
                new[]
                {
                    Button("CustomizeRibbon", "RadialMenuButtonsCommand"),
                    Menu("DiscoveryHelp", "Aide", "Help", "Mint_help.png", "BIMaestro_Exemple", "NOTE_MAJ", "ContactCommand", "SupportCommand"),
                    Menu("DiscoveryBonus", "Bonus", "Extras", "Mint_bonus.png", "papa Noël", "Snake", "FlappyBird")
                })
        };

        // Used by the training pointer and command lookup, including nested commands.
        internal static readonly Slot[] Slots =
            Panels.SelectMany(panel => panel.Columns).SelectMany(column => column).ToArray();

        internal static Slot Owner(string id) =>
            Slots.FirstOrDefault(slot => slot.Commands.Contains(id));
    }
}
