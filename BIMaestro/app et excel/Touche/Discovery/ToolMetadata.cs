using BIMaestro.Localization;
using Modification;
using BIMaestro.Discovery;

public partial class AppUI
{
    internal static string CommandLabel(string id) =>
        UiLanguage.T(GetRibbonButtonById(id)?.DisplayName ?? Tool(id).label).Replace('\n', ' ').Replace('\r', ' ').Trim();

    internal static string OriginalLabel(string id) => UiLanguage.T(OriginalTool(id).label);

    internal static string CommandHelp(string id) =>
        UiLanguage.T(GetToolTipExampleDescription(id) ?? Tool(id).help);

    internal static System.Windows.Media.ImageSource CommandIcon(string id, int size) =>
        LoadBitmapFromResource(Tool(id).icon, size);

    // One source of truth for both arrangements. Keep Revit command IDs stable.
    private static (string id, string label, string command, string icon, string help) Tool(string key)
    {
        var tool = OriginalTool(key);
        if (!DiscoveryState.Classic)
        {
            tool.label = key switch
            {
                "HighlightElementsByCategories" => UiLanguage.T("Sélection", "Select"),
                "OpenSheetFromViewButton" => UiLanguage.T("Vue ↔\nfeuille", "View ↔\nsheet"),
                "Export Nomenclature" => UiLanguage.T("Exporter une nomenclature", "Export schedule"),
                "Sélection d'objet" => UiLanguage.T("Objets similaires", "Similar objects"),
                "ViewTemplateTransfer" => UiLanguage.T("Gabarit de vue", "View template"),
                "ViewThumbnailBatch" => UiLanguage.T("Miniatures des vues", "View thumbnails"),
                "ExportDwgBatch" => UiLanguage.T("Export DWG", "DWG export"),
                "GetPaintedMaterialsButton" => UiLanguage.T("Matériaux", "Materials"),
                "ReorientViewButton" => UiLanguage.T("Orienter sur une face", "Align to face"),
                "StepToRevit" => UiLanguage.T("STEP vers famille", "STEP to family"),
                "PublishMepWebCommand" => UiLanguage.T("Publier\nWeb", "Publish\nweb"),
                "WebStorageCommand" => UiLanguage.T("Mes maquettes web", "My web models"),
                "ImportMepWebCommand" => UiLanguage.T("Importer du web", "Import from web"),
                "ManageSiteCommand" => UiLanguage.T("Gérer le quartier", "Manage surroundings"),
                "RevitGameCommand" => UiLanguage.T("Visite 3D", "3D walkthrough"),
                "ResérvationAuto" => UiLanguage.T("Réservation\nauto", "Auto\nopenings"),
                "Bride auto" => UiLanguage.T("Bride\nauto", "Auto\nflange"),
                "Choix bride" => UiLanguage.T("Choisir la bride", "Select flange"),
                "Suppression de brides" => UiLanguage.T("Retirer les brides", "Remove flanges"),
                "dynamo réglage" => UiLanguage.T("Configurer Dynamo", "Configure Dynamo"),
                "GestionExcelCmd" => UiLanguage.T("Excel", "Excel"),
                "PipeSystemColors" => UiLanguage.T("Colorer les réseaux", "Color systems"),
                "Surcharges vues" => UiLanguage.T("Surcharges graphiques", "Graphic overrides"),
                "ElementRenamerButton" => UiLanguage.T("Renommer", "Rename"),
                "PhaseQuickEditButton" => UiLanguage.T("Modifier les phases", "Edit phases"),
                "Purge du plan" => UiLanguage.T("Purge projet", "Purge project"),
                "CodexChat" => UiLanguage.T("Famille\nIA", "AI\nfamily"),
                "CommunityFamilies" => UiLanguage.T("Bibliothèque commune", "Shared library"),
                "ScanText" => UiLanguage.T("Audit\ntexte IA", "AI text\nreview"),
                "RealisticViewImage" => UiLanguage.T("Rendu\nIA", "AI\nrender"),
                "PipeLengthByDiameterV2" => UiLanguage.T("Métré\nMEP", "MEP\ntakeoff"),
                "Qui a fait ça ?" => UiLanguage.T("Qui a\nfait ça ?", "Who did\nthis?"),
                "AnalysePoidsButton" => UiLanguage.T("Poids RVT", "RVT size"),
                "Temps par projet" => UiLanguage.T("Temps par\nprojet", "Time per\nproject"),
                "Suivi maquette collaboratif" => UiLanguage.T("Suivi des maquettes", "Model tracking"),
                "Clash 3D" => UiLanguage.T("Clash\n3D", "Clash\n3D"),
                "FamilyBrowser" => UiLanguage.T("Navigateur", "Browser"),
                "Rosace" => UiLanguage.T("Rosace des familles", "Family wheel"),
                "FamilyTools" => UiLanguage.T("Outils\nfamille", "Family\ntools"),
                "ConvertSharedToFamily" => UiLanguage.T("Convertir les paramètres", "Convert parameters"),
                "PurgeFamilyParameters" => UiLanguage.T("Purger les paramètres", "Purge family parameters"),
                "Familytraduction" => UiLanguage.T("Traduire les paramètres IA", "AI parameter translation"),
                "FamilyViewtraduction" => UiLanguage.T("Traduire les vues et feuilles IA", "AI view and sheet translation"),
                "Export d'unité" => UiLanguage.T("Exporter les unités", "Export units"),
                "Import d'unité" => UiLanguage.T("Importer les unités", "Import units"),
                "Couleur de projet" => UiLanguage.T("Couleurs", "Colors"),
                "Couleur de maquette" => UiLanguage.T("Réinitialiser les onglets", "Reset tab colors"),
                "HomeAppearanceTest" => UiLanguage.T("Accueil Revit", "Revit Home"),
                "PropertiesAppearance" => UiLanguage.T("Propriétés", "Properties"),
                "papa Noël" => UiLanguage.T("Noël", "Christmas"),
                "BIMaestro_Exemple" => UiLanguage.T("Site BIMaestro", "BIMaestro website"),
                "CreateDemoProject" => UiLanguage.T("Exercices", "Exercises"),
                "NOTE_MAJ" => UiLanguage.T("Nouveautés", "What’s new"),
                "CustomizeRibbon" => UiLanguage.T("Réglages", "Settings"),
                "RadialMenuButtonsCommand" => UiLanguage.T("Rosace de commandes", "Command wheel"),
                _ => tool.label
            };
        }
        return tool;
    }

    private static (string id, string label, string command, string icon, string help) OriginalTool(string key)
    {
        switch (key)
        {
            case "HighlightElementsByCategories": return ("HighlightElementsByCategories", "Sélection\nd'éléments", "Visualisation.HighlightElementsByCategoriesCommand", "Mint_select.png", "Met en évidence et filtre les éléments de catégories choisies.\r\nRegroupe automatiquement les éléments similaires pour accélérer la sélection et les actions répétitives.");
            case "OpenSheetFromViewButton": return ("OpenSheetFromViewButton", " Ouvrir \nla vue", "Visualisation.OpenSheetFromView", "Mint_sheet.png", UiLanguage.T("Depuis une vue, ouvrez la feuille qui la contient. Depuis la feuille, cliquez sur la fenêtre de vue à ouvrir.", "From a view, open its sheet. On a sheet, pick a viewport to open the view."));
            case "Export Nomenclature": return ("Export Nomenclature", "Exp. nomencl.", "Visualisation.ExportScheduleCommand", "Mint_schedule.png", "Exporte les nomenclatures Revit sélectionnées en fichier Excel ou PDF.");
            case "Sélection d'objet": return ("Sélection d'objet", "Sél. objets", "Visualisation.SelectSimilarCommand", "Mint_similar.png", "Sélectionne des éléments similaires dans le projet");
            case "ViewTemplateTransfer": return ("ViewTemplateTransfer", "Gabarit vue", "BIMaestro.ViewTemplates.ViewTemplateTransferCommand", "Mint_template.png", "Exporte ou importe les réglages complets de la vue active dans un fichier portable entre projets et versions Revit.\r\n\r\nÀ l’import, créez un vrai gabarit Revit nommé ou appliquez les graphismes uniquement à la vue active. L’export des règles et surcharges de filtres est optionnel.");
            case "ViewThumbnailBatch": return ("ViewThumbnailBatch", "Miniature", "BIMaestro.ViewHover.ViewThumbnailBatchCommand", "Mint_preview.png", "Génère les miniatures des vues et permet d’activer ou de désactiver les aperçus au survol dans l’arborescence et les onglets.");
            case "ExportDwgBatch": return ("ExportDwgBatch", "DWG Exp.", "Visualisation.ExportSheetsCommand", "Mint_dwg.png", "Exporte automatiquement plusieurs vues ou feuilles en DWG, en nommant chaque fichier selon le projet et la vue comme pour les PDF.");
            case "GetPaintedMaterialsButton": return ("GetPaintedMaterialsButton", "Peinture", "Visualisation.GetPaintedMaterialsCommand", "Mint_paint.png", UiLanguage.T("Cliquez sur une face pour lire sa peinture et son matériau. Sur un mur, consultez aussi les couches et leurs épaisseurs.", "Pick a face to identify its paint and material. For walls, also inspect layers and thicknesses."));
            case "ReorientViewButton": return ("ReorientViewButton", "Face 3D", "Visualisation.ReorientViewCommand", "Mint_orient.png", "Permet de réorienter une vue 3D active en fonction de la géométrie d'une face sélectionnée.");
            case "StepToRevit": return ("StepToRevit", "De STEP\nà Revit", "BIMaestro.StepToRevit.StepToRevitCommand", "Mint_step.png", "Transforme un fichier CAO fabricant (STEP ou SAT) en famille Revit à 3 niveaux de détail : boîte en Grossier, volumes simples en Moyen, modèle complet en Fin. Cliquez ensuite les raccordements dans l'aperçu 3D. Les familles sont enregistrées dans Documents\\BIMaestro\\De STEP à Revit.");
            case "PublishMepWebCommand": return ("PublishMepWebCommand", UiLanguage.T("Partager\nsur le web", "Share\non the web"), "BIMaestro.VideoGames.PublishMepWebCommand", "PublishWeb.png", UiLanguage.T("Prépare la publication de la vue 3D active sur le site BIMaestro.", "Prepares the active 3D view for publication on the BIMaestro website."));
            case "WebStorageCommand": return ("WebStorageCommand", UiLanguage.T("Mes maquettes WEB", "My web models"), "BIMaestro.VideoGames.WebStorageCommand", "Mint_storage.png", UiLanguage.T("Gérer le stockage partagé entre Revit et Navisworks.", "Manage shared Revit and Navisworks storage."));
            case "ImportMepWebCommand": return ("ImportMepWebCommand", UiLanguage.T("Importer du WEB", "Import from the web"), "BIMaestro.VideoGames.ImportMepWebCommand", "ImportWeb.png", UiLanguage.T("Importer un fichier BIMaestro de site ou de réservations.", "Import a BIMaestro site or openings file."));
            case "ManageSiteCommand": return ("ManageSiteCommand", UiLanguage.T("Gérer le quartier", "Manage surroundings"), "BIMaestro.VideoGames.ManageSiteCommand", "Mint_site.png", UiLanguage.T("Sélectionner, isoler ou masquer le contexte importé dans la vue active.", "Select, isolate or hide imported surroundings in the active view."));
            case "RevitGameCommand": return ("RevitGameCommand", UiLanguage.T("Explorer dans Revit", "Explore in Revit"), "BIMaestro.VideoGames.RevitGameCommand", "Mint_walk.png", UiLanguage.T("Ouvre la visite interactive de la vue 3D dans Revit.", "Opens the interactive walkthrough of the 3D view in Revit."));
            case "ResérvationAuto": return ("ResérvationAuto", " Auto \nRéservation", "Modification.ReservationAutoV3Command", "Mint_opening.png", UiLanguage.T("Créez des réservations au passage des réseaux. Mode automatique sur les murs, mode manuel sur les murs et les sols.", "Create openings for MEP systems. Automatic mode works on walls, manual mode on walls and floors."));
            case "Bride auto": return ("Bride auto", "Bride\nauto", "Modification.AddFlangesAtEnds", "Mint_flange.png","Ajoute automatiquement des brides aux extrémités sélectionnées");
            case "Choix bride": return ("Choix bride", "Choix\nbride", "Modification.PickDefaultFlange", "Mint_choose.png","Permet de choisir la bride par défaut");
            case "Suppression de brides": return ("Suppression de brides", "Suppression\nde brides", "Modification.RemoveFlangesReconnect", "Mint_remove.png","Permet de supprimer les brides");
            case "dynamo 1": return ("dynamo 1", DynamoSettings.GetLabel(0), "Modification.RunDynamo1Command", "Mint_dyn1.png","Lance le script Dynamo n°1.");
            case "dynamo 2": return ("dynamo 2", DynamoSettings.GetLabel(1), "Modification.RunDynamo2Command", "Mint_dyn2.png","Lance le script Dynamo n°2.");
            case "dynamo 3": return ("dynamo 3", DynamoSettings.GetLabel(2), "Modification.RunDynamo3Command", "Mint_dyn3.png","Lance le script Dynamo n°3.");
            case "dynamo 4": return ("dynamo 4", DynamoSettings.GetLabel(3), "Modification.RunDynamo4Command", "Mint_dyn4.png","Lance le script Dynamo n°4.");
            case "dynamo 5": return ("dynamo 5", DynamoSettings.GetLabel(4), "Modification.RunDynamo5Command", "Mint_dyn5.png","Lance le script Dynamo n°5.");
            case "dynamo réglage": return ("dynamo réglage", "Auto dynamo\nréglage", "Modification.ConfigureDynamoButtonCommand", "Mint_dynamo.png","Configure les paramètres Dynamo");
            case "GestionExcelCmd": return ("GestionExcelCmd", "Gestion\nExcel", "ScheduleIO.ScheduleExcelIOCommand", "Mint_excel.png", "Exporter ou importer une nomenclature au format Excel");
            case "MepBooster": return ("MepBooster", "MEP Booster\nOFF", "BIMaestro.MepBooster.MepBoosterCommand", "Mint_valve.png", "Active ou désactive la pastille MEP après 0,2 seconde de sélection stable. Survolez la pastille puis un angle pour voir la rotation. Cliquez pour appliquer ; Échap ferme la rosace. Accessoires, raccords droits, coudes et tés, en plan, coupe et 3D orthographique. Les actions qui déplaceraient un connecteur raccordé sont désactivées.");
            case "PipeSystemColors": return ("PipeSystemColors", "Couleurs\nréseaux", "Visualisation.PipeSystemColorsCommand", "Mint_networks.png", "Colore les canalisations et raccords selon les couleurs des types de systèmes de canalisation.");
            case "Surcharges vues": return ("Surcharges vues", "Surcharges", "Modification.OverrideColorCommand", "Mint_override.png", "Applique ou réinitialise rapidement la demi-teinte, la transparence ou le masquage des éléments sélectionnés dans les vues choisies. Si une feuille est sélectionnée, BIMaestro applique l’action aux vues placées sur cette feuille.");
            case "ElementRenamerButton": return ("ElementRenamerButton", "Organisateur", "Modification.RenameElementsCommand", "Mint_rename.png", "Renomme les éléments sélectionnés avec préfixes, suffixes et numérotation.\r\nSur une feuille, numérote les fenêtres de vue de haut en bas puis de gauche à droite.\r\nTrie aussi les éléments par niveau/emplacement et peut réinitialiser le paramètre texte ciblé.");
            case "PhaseQuickEditButton": return ("PhaseQuickEditButton", "Phases", "Modification.PhaseQuickEditCommand", "Mint_phases.png", "Modifie rapidement la phase de création et la phase de démolition des objets sélectionnés.");
            case "Purge du plan": return ("Purge du plan", "Purge", "Modification.CombinedCleanupCommand", "Mint_clean.png", "Supprime les vues non placées, les familles et les nomenclatures inutilisées afin d'alléger le projet.\r\nUne fenêtre permet de choisir précisément les éléments à purger avant exécution.\r\n");
            case "CodexChat": return ("CodexChat", "Famille IA", "BIMaestro.Codex.CodexCommand", "Mint_ai.png", "Crée et modifie des familles Revit avec Codex ou Claude Code. Lecture du contexte et modifications selon les autorisations du panneau. Bêta.");
            case "CommunityFamilies": return ("CommunityFamilies", "Bibliothèque\ncommune", "BIMaestro.Codex.CodexCommunityCommand", "Mint_library.png", "Parcourt les familles partagées par catégorie, consulte les téléchargements et partage vos familles personnelles ou IA. Retirez vos propres publications depuis Mes publications.");
            case "ScanText": return ("ScanText", "Audit\ntexte IA", "ScanTextRevit.SelectViewsCommand", "Mint_spell.png", UiLanguage.T("Relisez les textes et étiquettes sélectionnés ou choisissez des vues et des feuilles. Validez les corrections une par une.", "Review selected text and tags, or choose views and sheets. Confirm corrections individually."));
            case "RealisticViewImage": return ("RealisticViewImage", "Rendu\nplan IA", "IA.RealisticViewImageCommand", "Mint_render.png", UiLanguage.T("Créez avec l’IA une image de présentation à partir d’un plan, d’une coupe ou d’une vue 3D.", "Generate an AI presentation image from a plan, section or 3D view."));
            case "PipeLengthByDiameterV2": return ("PipeLengthByDiameterV2", "Calcul des\ncanalisations", "Analyse.PipeLengthByDiameterCommandV2", "Mint_length.png", UiLanguage.T("Mesurez les canalisations et les gaines. Comptez les raccords et accessoires et estimez le volume d’eau par diamètre. Export Excel en option.", "Measure pipes and ducts, count fittings and accessories, and estimate water volumes by size. Optionally export to Excel."));
            case "Qui a fait ça ?": return ("Qui a fait ça ?", "Qui a\nfait ça ??", "Analyse.MainCommand", "Mint_history.png", "BETA - Qui a fait ça ? Version historique visuel.\r\n\r\nDans l'esprit du bouton original, cet outil aide à répondre à des questions simples :\r\n- qui a créé ou modifié un élément ?\r\n- qui a créé ou modifié la vue active ?\r\n- qu'est-ce qui a été supprimé, déplacé ou ajouté dans la maquette ?\r\n\r\nCe que fait cette version bêta :\r\n- affiche les suppressions, créations, déplacements, changements de type et modifications de paramètres enregistrés,\r\n- regroupe automatiquement les actions répétées en clusters lisibles,\r\n- permet de filtrer par action, utilisateur ou recherche,\r\n- permet de focaliser un élément, un cluster ou un élément précis dans un cluster,\r\n- visualise les suppressions et déplacements via des aperçus temporaires dans la maquette.\r\n\r\nImportant : l'historique utilise le même dossier actif que le suivi maquette. Si le dossier partagé n'est pas disponible, les journaux peuvent être stockés localement.");
            case "ElementHistoryHoverToggle": return ("ElementHistoryHoverToggle", "Infos objet : OFF", "Analyse.ElementHistoryHoverToggleCommand", "Mint_info.png", "Active l'affichage d'une phrase sur le dernier changement connu après la sélection d'un objet. L'option est désactivée à chaque démarrage de Revit.");
            case "AnalysePoidsButton": return ("AnalysePoidsButton", "Analyse\nde Poids", "Analyse.CommandAnalysePoids", "Mint_weight.png", "Fonctionnalités principales :\r\n1. **Analyse des Familles** :\r\n   - Taille de chaque famille (Mo).\r\n   - Nombre d'instances pour chaque famille.\r\n   - Classement par taille décroissante.\r\n\r\n2. **Analyse des Imports CAO** :\r\n   - Taille des imports (Mo).\r\n   - Types d'éléments analysés : Imports CAO, Lien Revit/IFC.\r\n\r\n3. **Export des Résultats** :\r\n   - Export vers un fichier Excel (BIMaestro_Revit/TailleFamilleRevit).\r\n   - Organisation claire par nom, type, taille et nombre d'instances.\r\n\r\nUtilité :\r\n- Identifier les éléments volumineux dans votre projet.\r\n- Optimiser la performance du modèle en réduisant les familles et les imports inutiles.");
            case "Temps par projet": return ("Temps par projet", "Temps par\nprojet", "BIMaestro.Dashboard.ShowTimeDashboard", "Mint_time.png", UiLanguage.T("Un clic ouvre le tableau de bord du temps par projet. Un double-clic ouvre les dossiers du fichier local et du fichier central si disponibles.", "Click for time per project. Double-click to open the local and central file folders if available."));
            case "Suivi maquette collaboratif": return ("Suivi maquette collaboratif", "Suivi\nmaquette", "Analyse.CollaborativeModelTrackerCommand", "Mint_track.png", "BETA - Suivi collaboratif des maquettes.\r\n\r\nCe que fait le bouton :\r\n- crée et consulte un registre JSON + Excel des maquettes ouvertes,\r\n- journalise automatiquement les ouvertures/fermetures quand BIMaestro est chargé,\r\n- identifie le premier ouvreur comme créateur de référence si la maquette n'est pas encore connue,\r\n- affiche le dossier de stockage actif et permet de choisir un dossier commun serveur si le chemin partagé est indisponible.\r\n\r\nImportant : si aucun dossier commun n'est configuré et que le lecteur partagé est inaccessible, les données sont enregistrées en local dans Documents/BIMaestro_Revit/SuiviMaquettesCollaboratif.");
            case "Clash 3D": return ("Clash 3D", "Clash\n3D", "Analyse.SmartClashCommand", "Mint_clash.png", "Analyse les conflits entre réseaux, bâtiment et liens. Choisissez la maquette, la vue active ou une sélection, puis examinez chaque résultat en 3D.");
            case "FamilyBrowser": return ("FamilyBrowser", "Navigateur\nde Familles", "Famille.FamilyBrowserCommand", "Mint_browser.png", UiLanguage.T("Parcourez, prévisualisez et chargez vos familles. La création par IA et les suggestions de mots-clés sont facultatives.", "Browse, preview and load families. AI creation and keyword suggestions are optional."));
            case "Rosace": return ("Rosace", "Rosace\nfamilles","BIMaestro.UI.RadialMenuCommand", "Mint_radial.png","Rosace des familles à ajouter en raccourci clavier voir raccourci souris.");
            case "FamilyTools": return ("FamilyTools", "Outils\nfamille", "Famille.FamilyToolsCommand", "Mint_family.png", "Regroupe dans une seule fenêtre les outils famille : conversion des paramètres partagés, purge, traduction IA des paramètres et des vues, unités.\r\nChaque outil se lance séparément et affiche son résultat sur place.");
            case "ConvertSharedToFamily": return ("ConvertSharedToFamily", "Convertir\nparamètres", "Famille.ConvertSharedToFamilyParametersCommand", "Mint_convert.png", "Convertit tous les paramètres partagés modifiables de la famille en paramètres de famille (même nom, même groupe et même type instance/type).");
            case "PurgeFamilyParameters": return ("PurgeFamilyParameters", "Purge", "Famille.PurgeFamilyParametersCommand", "Mint_purge.png", "Supprime les paramètres inutilisés d'une famille Revit après vérification des dépendances.\r\nCrée automatiquement une sauvegarde avant nettoyage.");
            case "Familytraduction": return ("Familytraduction", "Traduction\nparamètres IA", "Famille.TraduireParametresFamilleOpenAI", "Mint_translate.png","Traduit en français les noms de paramètres utilisateur d'une famille.\r\nIgnore les paramètres déjà francisés et enregistre les changements de façon sécurisée.");
            case "FamilyViewtraduction": return ("FamilyViewtraduction", "Traduction\nde vues IA","Famille.TraduireVuesFamilleOpenAI", "Mint_views.png", UiLanguage.T("Traduisez en français les noms modifiables des vues et des feuilles du document actif.", "Translate editable view and sheet names in the active document into French."));
            case "Export d'unité": return ("Export d'unité", "Export\nd'unité", "Famille.ExportProjectUnitsCommand", "Mint_unitsout.png","Sauvegarde dans un fichier JSON les unités et leur précision (longueur, surface, volume, angle, etc.) du projet en cours, dans le dossier Mes Documents/BIMaestro_Revit/SauvegardePréférence/Unités.");
            case "Import d'unité": return ("Import d'unité", "Import\nd'unité","Famille.ImportProjectUnitsCommand", "Mint_unitsin.png","Recharge depuis le fichier JSON les unités et leur précision pour appliquer rapidement vos préférences au projet.");
            case "Couleur de projet": return ("Couleur de projet", "Couleurs", "Couleur.ToggleCombinedColoringCommand", "Mint_palette.png","Clic : ouvre la personnalisation des couleurs. Double-clic : active ou désactive les panneaux colorés.");
            case "Couleur de maquette": return ("Couleur de maquette", "Couleur reset", "Couleur.ResetTabItemRandomColorsCommand", "Mint_reset.png","Réinitialise les couleurs appliquées");
            case "HomeAppearanceTest": return ("HomeAppearanceTest", "Accueil\nRevit", "BIMaestro.Home.HomeAppearanceCommand", "Mint_start.png", "Ouvre l’onglet Accueil Revit dans Couleur pour personnaliser la présentation de l’accueil.");
            case "PropertiesAppearance": return ("PropertiesAppearance", "Propriétés", "BIMaestro.PropertiesAppearance.PropertiesAppearanceCommand", "Mint_properties.png", "Ouvre l’onglet Propriétés dans Couleur : texte et fond des groupes ou paramètres, profils généraux, par catégorie ou par type, variantes clair/sombre et aperçu réversible.");
            case "papa Noël": return ("papa Noël", "papa\nNoël", "Couleur.PapanoelCommand", "Mint_winter.png","Fait apparaître des couleurs comme des guirlandes\nDouble clic pour revenir à la normale.\n\nAttention désactiver <couleur Oui/Non> avant activation.");
            case "ViewDeckToggle": return ("ViewDeckToggle", "Onglets : OFF", "BIMaestro.ViewHover.ToggleViewDeckCommand", "Mint_tabs.png", "ON : miniatures dans les onglets. OFF : onglets compacts.\r\nLes aperçus au survol se règlent dans Miniature ou Option > Miniatures.");
            case "BIMaestro_Exemple": return ("BIMaestro_Exemple", "Exemple", "Page.GuideCommand", "Mint_guide.png", UiLanguage.T("Ouvrez le site BIMaestro dans votre navigateur.", "Open the BIMaestro website in your browser."));
            case "CreateDemoProject": return ("CreateDemoProject", "Maquette\nd’essai", "BIMaestro.Tutorials.CreateDemoProjectCommand", "Mint_training.png", UiLanguage.T("Ouvrez une maquette d’essai séparée. Dans cette maquette, choisissez un parcours guidé.", "Open a separate practice model. In that model, choose a guided exercise."));
            case "NOTE_MAJ": return ("NOTE_MAJ", "Note", "Page.MiseAJourCommand", "Mint_news.png", "Page de mise à jour");
            case "Snake": return ("Snake", "Snake", "BIMaestro.Bonus.SnakeCommand", "Mint_snake.png", "Petit jeu Snake :P");
            case "FlappyBird": return ("FlappyBird", "Flappy\nBird", "BIMaestro.Bonus.FlappyBirdCommand", "Mint_bird.png", "Petit jeu Flappy Bird :P");
            case "CustomizeRibbon": return ("CustomizeRibbon", "Option", "BIMaestro.RibbonLayout.RibbonLayoutCommand", "Mint_settings.png", "Configurer le ruban BIMaestro et les paramètres utilisateur.");
            case "ContactCommand": return ("ContactCommand", "Contact", "Page.ContactCommand", "Mint_contact.png", "Ouvre le LinkedIn de Paul Lemert pour envoyer un retour, signaler un bouton qui bloque ou proposer une idée.");
            case "RadialMenuButtonsCommand": return ("RadialMenuButtonsCommand", "Rosace\nBoutons", "BIMaestro.UI.RadialMenuButtonsCommand", "Mint_wheel.png", "Rosace personnalisable de 16 favoris et boutons BIMaestro récents.");
            case "SupportCommand": return ("SupportCommand", "Soutenir", "Page.SupportCommand", "Mint_heart.png", "Vous appréciez BIMaestro ? Ouvrez la page Ko-fi pour soutenir volontairement son développement autour d’un petit café.");
            case "DiscoveryHome": return (key, UiLanguage.T("Accueil", "Home"), typeof(DiscoveryCommand).FullName, "Mint_home.png",
                UiLanguage.T("Trouvez un outil ou lancez un exercice dans la maquette d’essai.", "Find a tool or try an exercise in the practice model."));
            default: throw new System.ArgumentException(key);
        }
    }


}
