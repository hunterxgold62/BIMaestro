using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using System.Text;
using static BIMaestro.Localization.UiLanguage;

namespace BIMaestro.Discovery
{
    internal sealed class Activity
    {
        internal readonly string Id, Title, Exercise, Keywords;
        internal Activity(string id, string title, string exercise = null, string keywords = "")
        {
            Id = id;
            Title = title;
            Exercise = exercise;
            Keywords = keywords;
        }

        // Only expose controls whose Revit command works with no active document.
        internal static bool WithoutDocument(string id) => OpensSettings(id) ||
            id is "BIMaestro_Exemple" or "NOTE_MAJ" or "ContactCommand" or "SupportCommand";

        internal static bool OpensSettings(string id) =>
            id is "Couleur de projet" or "HomeAppearanceTest" or "PropertiesAppearance" or "CustomizeRibbon";

        internal static readonly Activity[] All =
        {
            new Activity("HighlightElementsByCategories", T("Filtrer les éléments par catégorie", "Filter by category")),
            new Activity("OpenSheetFromViewButton", T("Passer de la vue à sa feuille", "Switch between a view and sheet"), keywords: "ouvrir la vue du plan feuille viewport aller retour"),
            new Activity("Export Nomenclature", T("Exporter des nomenclatures", "Export schedules")),
            new Activity("Sélection d'objet", T("Sélectionner les objets similaires", "Select similar objects")),
            new Activity("ViewTemplateTransfer", T("Transférer un gabarit de vue", "Transfer a view template"), "view-template"),
            new Activity("ViewThumbnailBatch", T("Prévisualiser les vues", "Preview views")),
            new Activity("ExportDwgBatch", T("Exporter en DWG", "Export DWG"), keywords: "autocad feuille lot exporter plan dwg"),
            new Activity("GetPaintedMaterialsButton", T("Identifier le matériau d’une face", "Identify a face material"), keywords: "peinture mur couche composition épaisseur matériau face"),
            new Activity("ReorientViewButton", T("Orienter la vue 3D sur une face", "Align a 3D view to a face")),
            new Activity("StepToRevit", T("Créer une famille depuis un STEP", "Create a family from STEP")),
            new Activity("PublishMepWebCommand", T("Partager la maquette sur le web", "Share the model online"), keywords: "envoyer client lien navigateur publication"),
            new Activity("WebStorageCommand", T("Gérer les maquettes en ligne", "Manage online models")),
            new Activity("ImportMepWebCommand", T("Importer un fichier du web", "Import a web file")),
            new Activity("ManageSiteCommand", T("Gérer le quartier importé", "Manage surroundings")),
            new Activity("RevitGameCommand", T("Visiter la maquette en 3D", "Walk through the model")),
            new Activity("ResérvationAuto", T("Créer des réservations", "Create openings"), "reservation", keywords: "trou percement ouverture mur dalle"),
            new Activity("Bride auto", T("Ajouter des brides", "Add flanges"), keywords: "poser bride tuyau canalisation"),
            new Activity("Choix bride", T("Choisir la bride par défaut", "Choose the default flange")),
            new Activity("Suppression de brides", T("Retirer des brides", "Remove flanges")),
            new Activity("dynamo 1", T("Lancer le script Dynamo 1", "Run Dynamo script 1")),
            new Activity("dynamo 2", T("Lancer le script Dynamo 2", "Run Dynamo script 2")),
            new Activity("dynamo 3", T("Lancer le script Dynamo 3", "Run Dynamo script 3")),
            new Activity("dynamo 4", T("Lancer le script Dynamo 4", "Run Dynamo script 4")),
            new Activity("dynamo 5", T("Lancer le script Dynamo 5", "Run Dynamo script 5")),
            new Activity("dynamo réglage", T("Configurer les scripts Dynamo", "Configure Dynamo scripts")),
            new Activity("GestionExcelCmd", T("Modifier une nomenclature avec Excel", "Edit a schedule in Excel"), "excel", keywords: "importer exporter tableau excel planning"),
            new Activity("MepBooster", T("Orienter une vanne ou un raccord", "Rotate a valve or fitting"), "mep-booster", keywords: "tourner pivoter rotation coude té robinet accessoire raccord tuyau"),
            new Activity("PipeSystemColors", T("Colorer les réseaux", "Color pipe systems")),
            new Activity("Surcharges vues", T("Modifier l’affichage des éléments", "Override element graphics")),
            new Activity("ElementRenamerButton", T("Renommer et numéroter les éléments", "Rename and number elements"), "organizer", keywords: "organisateur numérotation fenêtre feuille renommer"),
            new Activity("PhaseQuickEditButton", T("Modifier les phases", "Edit phases")),
            new Activity("Purge du plan", T("Nettoyer le projet", "Clean up the project")),
            new Activity("CodexChat", T("Créer une famille avec l’IA", "Create a family with AI")),
            new Activity("CommunityFamilies", T("Parcourir la bibliothèque commune", "Browse the shared library")),
            new Activity("ScanText", T("Vérifier les textes des plans", "Check drawing text")),
            new Activity("RealisticViewImage", T("Créer un rendu IA depuis une vue", "Generate an AI rendering"), keywords: "rendu plan IA coupe 3D image réaliste"),
            new Activity("PipeLengthByDiameterV2", T("Mesurer les réseaux et compter les raccords", "Measure systems and count fittings"), "pipe-calculation", keywords: "longueur quantité métré eau tuyau gaine diamètre canalisation calcul volume"),
            new Activity("Qui a fait ça ?", T("Retrouver qui a modifié un élément", "Find who changed an element"), "history", keywords: "objet supprimé déplacé suppression historique auteur retrouver qui a fait ça"),
            new Activity("ElementHistoryHoverToggle", T("Voir le dernier changement d’un objet", "Show the last change")),
            new Activity("AnalysePoidsButton", T("Repérer les familles et imports volumineux", "Find large families and imports"), keywords: "poids taille RVT performance alléger maquette lourd lente lenteur"),
            new Activity("Temps par projet", T("Consulter le temps par projet", "Review time per project"), keywords: "dossier fichier central local temps modélisé"),
            new Activity("Suivi maquette collaboratif", T("Suivre les ouvertures de maquettes", "Track model activity")),
            new Activity("Clash 3D", T("Détecter les collisions en 3D", "Detect clashes in 3D"), "clash-3d", keywords: "interférence conflit détection croisement clash"),
            new Activity("FamilyBrowser", T("Trouver et charger une famille", "Find and load a family"), "family-browser", keywords: "navigateur bibliothèque dossier mobilier famille charger insérer IA"),
            new Activity("Rosace", T("Ouvrir la rosace des familles", "Open the family wheel")),
            new Activity("FamilyTools", T("Ouvrir les outils de famille", "Open family tools"), keywords: "éditeur paramètres unités traduction IA"),
            new Activity("ConvertSharedToFamily", T("Convertir les paramètres partagés", "Convert shared parameters")),
            new Activity("PurgeFamilyParameters", T("Purger les paramètres de famille", "Purge family parameters")),
            new Activity("Familytraduction", T("Traduire les paramètres", "Translate parameters")),
            new Activity("FamilyViewtraduction", T("Traduire les vues et les feuilles", "Translate views and sheets"), keywords: "traduction IA famille projet"),
            new Activity("Export d'unité", T("Exporter les unités du projet", "Export project units")),
            new Activity("Import d'unité", T("Importer les unités du projet", "Import project units")),
            new Activity("Couleur de projet", T("Personnaliser les couleurs de Revit", "Customize Revit colors"), "colors"),
            new Activity("Couleur de maquette", T("Réinitialiser les couleurs", "Reset colors")),
            new Activity("HomeAppearanceTest", T("Personnaliser l’accueil Revit", "Customize Revit Home")),
            new Activity("PropertiesAppearance", T("Personnaliser les propriétés", "Customize Properties")),
            new Activity("papa Noël", T("Décorer le ruban pour Noël", "Decorate the ribbon")),
            new Activity("ViewDeckToggle", T("Afficher les miniatures des onglets", "Show tab thumbnails")),
            new Activity("BIMaestro_Exemple", T("Visiter le site BIMaestro", "Visit the BIMaestro website"), keywords: "exemple guide navigateur site web"),
            new Activity("CreateDemoProject", T("Choisir un exercice guidé", "Choose a guided exercise"), keywords: "tutoriel démo parcours maquette essai guidé"),
            new Activity("NOTE_MAJ", T("Consulter les nouveautés", "See what’s new")),
            new Activity("Snake", T("Jouer à Snake", "Play Snake")),
            new Activity("FlappyBird", T("Jouer à Flappy Bird", "Play Flappy Bird")),
            new Activity("CustomizeRibbon", T("Configurer le ruban et le profil", "Customize ribbon and profile"), keywords: "options réglages préférences"),
            new Activity("ContactCommand", T("Contacter Paul Lemert", "Contact Paul Lemert")),
            new Activity("RadialMenuButtonsCommand", T("Ouvrir la rosace de commandes", "Open the command wheel")),
            new Activity("SupportCommand", T("Soutenir BIMaestro", "Support BIMaestro")),
        };

        internal static readonly (string Name, string[] Keys)[] Sections =
        {
            (T("Travailler sur les réseaux", "Work on MEP systems"), new[] { "MepBooster", "ResérvationAuto", "Bride auto", "PipeLengthByDiameterV2", "PipeSystemColors", "Choix bride", "Suppression de brides" }),
            (T("Organiser les vues et les objets", "Organize views and objects"), new[] { "OpenSheetFromViewButton", "ElementRenamerButton", "HighlightElementsByCategories", "Surcharges vues", "ViewTemplateTransfer", "ReorientViewButton", "Sélection d'objet", "PhaseQuickEditButton", "FamilyViewtraduction" }),
            (T("Contrôler et nettoyer", "Check and clean up"), new[] { "Clash 3D", "ScanText", "GetPaintedMaterialsButton", "AnalysePoidsButton", "Purge du plan" }),
            (T("Créer et charger des familles", "Create and load families"), new[] { "FamilyBrowser", "CodexChat", "StepToRevit", "FamilyTools", "CommunityFamilies", "Rosace", "ConvertSharedToFamily", "PurgeFamilyParameters", "Familytraduction" }),
            (T("Présenter et partager", "Present and share"), new[] { "RealisticViewImage", "PublishMepWebCommand", "RevitGameCommand", "ExportDwgBatch", "ImportMepWebCommand", "WebStorageCommand", "ManageSiteCommand" }),
            (T("Échanger des données et automatiser", "Exchange data and automate"), new[] { "GestionExcelCmd", "Export Nomenclature", "Export d'unité", "Import d'unité", "dynamo réglage", "dynamo 1", "dynamo 2", "dynamo 3", "dynamo 4", "dynamo 5" }),
            (T("Suivre le projet", "Track the project"), new[] { "Temps par projet", "Qui a fait ça ?", "Suivi maquette collaboratif", "ElementHistoryHoverToggle" }),
            (T("Personnaliser Revit", "Customize Revit"), new[] { "Couleur de projet", "PropertiesAppearance", "HomeAppearanceTest", "ViewDeckToggle", "CustomizeRibbon", "ViewThumbnailBatch", "Couleur de maquette", "RadialMenuButtonsCommand" }),
            (T("Exercices, aide et bonus", "Exercises, help and extras"), new[] { "CreateDemoProject", "BIMaestro_Exemple", "NOTE_MAJ", "ContactCommand", "SupportCommand", "papa Noël", "Snake", "FlappyBird" }),
        };

        internal static Activity ForExercise(string id) =>
            string.IsNullOrEmpty(id) ? null : All.FirstOrDefault(t => t.Exercise == id);

        internal static Activity Find(string id) => All.FirstOrDefault(t => t.Id == id);
        internal static string Normalize(string s)
        {
            var result = new StringBuilder();
            foreach (char ch in (s ?? "").Normalize(NormalizationForm.FormD).ToLowerInvariant())
            {
                if (CharUnicodeInfo.GetUnicodeCategory(ch) == UnicodeCategory.NonSpacingMark) continue;
                result.Append(char.IsLetterOrDigit(ch) ? ch : ' ');
            }
            return result.ToString();
        }

        internal static IEnumerable<Activity> Search(string query)
        {
            var words = Normalize(query).Split(new[]{' '}, StringSplitOptions.RemoveEmptyEntries)
                .Where(x => x.Length > 2 || x == "ia" || x == "3d" || x.All(char.IsDigit)).ToArray();
            if (words.Length == 0) words = new[] { Normalize(query).Trim() };
            return All.Where(t =>
            {
                string text = Normalize(t.Title + " " + t.Id + " " + t.Keywords + " " + AppUI.CommandLabel(t.Id) + " " + AppUI.OriginalLabel(t.Id));
                return words.All(word => text.Contains(word));
            });
        }
    }
}
