using System.Collections.Generic;
using System.Linq;
using Autodesk.Revit.UI;
using BIMaestro.Discovery;
using BIMaestro.Localization;
using BIMaestro.RibbonLayout;
using Modification;

public partial class AppUI
{
    private static void Place(RibbonPanel panel, string path, string key)
    {
        var t = Tool(key);
        AddPushButton(panel, t.id, t.label, path, t.command, t.icon, t.help);
    }

    public static List<RibbonPanelDefinition> BuildDefaultRibbonDefinitions(string assemblyPath)
    {
        if (DiscoveryState.Classic)
        {
            var original = ClassicPanels(assemblyPath);
            original.Add(new RibbonPanelDefinition("BIMaestro", new[] { DiscoveryColumn(assemblyPath, RibbonPlan.Panels[0].Columns[0]) }));
            return original;
        }

        return RibbonPlan.Panels.Select(panel => new RibbonPanelDefinition(panel.Name,
            panel.Columns.Select(column => DiscoveryColumn(assemblyPath, column)))).ToList();
    }

    private static RibbonItemDefinition DiscoveryColumn(string path, RibbonPlan.Slot[] column)
    {
        string Label(RibbonPlan.Slot slot) => slot.MenuLabel ?? Tool(slot.Id).label;
        var title = string.Join(" / ", column.Select(slot => Label(slot).Replace('\n', ' ').Trim()));
        return new RibbonItemDefinition(column[0].Id, title, panel =>
        {
            if (column.Length == 1)
            {
                var slot = column[0];
                if (slot.Commands.Length == 1) Place(panel, path, slot.Id);
                else AddSplitButton(panel, slot.Id, Label(slot), path, slot.Commands.Select(Tool).ToList());
                return;
            }

            RibbonItemData Data(RibbonPlan.Slot slot)
            {
                if (slot.IsMenu) return new PulldownButtonData(slot.Id, slot.MenuLabel);
                var t = Tool(slot.Id);
                if (slot.Commands.Length > 1) return new SplitButtonData(slot.Id, t.label);
                RegisterButtonDefinition(t.id, t.label, t.command, t.icon);
                return CreatePushButtonData(t.id, t.label, path, t.command, t.icon, t.help);
            }

            var items = panel.AddStackedItems(Data(column[0]), Data(column[1]), Data(column[2]));
            for (int i = 0; i < items.Count; i++)
            {
                var slot = column[i];
                if (items[i] is SplitButton split)
                {
                    ConfigureSplitButton(split, path, slot.Commands.Select(Tool).ToList(), null, null);
                }
                else if (items[i] is PulldownButton menu)
                {
                    menu.Image = LoadBitmapFromResource(slot.Icon, 16);
                    menu.LargeImage = LoadBitmapFromResource(slot.Icon, 32);
                    foreach (string key in slot.Commands)
                    {
                        var t = Tool(key);
                        RegisterButtonDefinition(t.id, t.label, t.command, t.icon);
                        var child = menu.AddPushButton(CreatePushButtonData(t.id, t.label, path, t.command, t.icon, t.help));
                        RegisterButtonInstance(t.id, child);
                        RegisterButtonCommandId(t.id, TryGetCommandId(child));
                    }
                }
                else if (items[i] is PushButton button)
                {
                    RegisterButtonInstance(slot.Id, button);
                    RegisterButtonCommandId(slot.Id, TryGetCommandId(button));
                }
            }
        });
    }

    internal static string PanelTitle(string name) =>
        RibbonPlan.Panels.FirstOrDefault(p => p.Name == name)?.Title ?? UiLanguage.T(name);

    private static List<RibbonPanelDefinition> ClassicPanels(string assemblyPath)
    {
        return new List<RibbonPanelDefinition>
        {
            new RibbonPanelDefinition("Outils de Visualisation", new List<RibbonItemDefinition>
            {
                new RibbonItemDefinition("HighlightElementsByCategories", "Sélection d'éléments", panel => Place(panel, assemblyPath, "HighlightElementsByCategories")),
                new RibbonItemDefinition("OpenSheetFromViewButton", "Ouvrir la vue du Plan", panel => Place(panel, assemblyPath, "OpenSheetFromViewButton")),
                new RibbonItemDefinition("Export Nomenclature", "Nomencl. / Sélection / Gabarit", panel => AddStackedPushButtons(
                    panel,
                    assemblyPath,
                    Tool("Export Nomenclature"),
                    Tool("Sélection d'objet"),
                    Tool("ViewTemplateTransfer"))),
                new RibbonItemDefinition("Boutons de Visualisation", "Boutons de Visualisation", panel => AddStackedVisualizationButtons(
            panel,
            assemblyPath,

            Tool("ViewThumbnailBatch"),
            Tool("ExportDwgBatch"),
            ("GetPaintedMaterialsButton", "Peinture", new List<(string, string, string, string, string)>
            {
                Tool("GetPaintedMaterialsButton"),
                Tool("ReorientViewButton")
            })

        )),

            }),

            new RibbonPanelDefinition("Beta", new List<RibbonItemDefinition>
            {
                new RibbonItemDefinition("StepToRevit", "De STEP à Revit", panel => Place(panel, assemblyPath, "StepToRevit")),
                new RibbonItemDefinition(
                    "RevitGameCommand",
                    "Partager sur le web",
                    panel => AddSplitButton(panel, "RevitGameCommand",
                        UiLanguage.T("Partager\nsur le web", "Share\non the web"), assemblyPath,
                        new List<(string, string, string, string, string)>
                        {
                            Tool("PublishMepWebCommand"),
                            Tool("WebStorageCommand"),
                            Tool("ImportMepWebCommand"),
#if REVIT2025_OR_GREATER || REVIT2024
                            Tool("ManageSiteCommand"),
#endif
                            Tool("RevitGameCommand")
                        }))
            }),

             new RibbonPanelDefinition("Modification", new List<RibbonItemDefinition>
            {
                new RibbonItemDefinition("ResérvationAuto", "Auto Réservation", panel => Place(panel, assemblyPath, "ResérvationAuto")),
                new RibbonItemDefinition("Bride auto", "Bride auto", panel => AddSplitButton(panel, "Bride auto", "Bride\nauto", assemblyPath, new List<(string, string, string, string, string)>
                {
                    Tool("Bride auto"),
                    Tool("Choix bride"),
                    Tool("Suppression de brides")
                })),
                new RibbonItemDefinition("Dynamo auto", "Dynamo Auto", panel => AddSplitButton(panel, "Dynamo auto", "Dynamo\nAuto", assemblyPath, new List<(string, string, string, string, string)>
                {
                    Tool("dynamo 1"),
                    Tool("dynamo 2"),
                    Tool("dynamo 3"),
                    Tool("dynamo 4"),
                    Tool("dynamo 5"),
                    Tool("dynamo réglage"),
                })),
                new RibbonItemDefinition("GestionExcelCmd", "Gestion Excel", panel => Place(panel, assemblyPath, "GestionExcelCmd")),
                new RibbonItemDefinition("MepBooster", "MEP Booster", panel => AddSplitButton(panel, "MepBooster", "MEP Booster\nOFF", assemblyPath, new List<(string, string, string, string, string)>
                {
                    Tool("MepBooster"),
                    Tool("PipeSystemColors")
                })),
                new RibbonItemDefinition("ModificationQuickTools", "Outils rapides", panel => AddStackedModificationButtons(
                        panel,
                        assemblyPath,
                        Tool("Surcharges vues"),
                        ("OrganisateurSplit", "Organisateur", new List<(string, string, string, string, string)>
                        {
                            Tool("ElementRenamerButton"),
                            Tool("PhaseQuickEditButton")
                        }),
                        Tool("Purge du plan")
                    )),
             }),

            new RibbonPanelDefinition("Outils IA", new List<RibbonItemDefinition>
            {
                new RibbonItemDefinition("CodexChat", "Famille IA", panel => AddSplitButton(panel, "CodexChat", "Famille IA", assemblyPath, new List<(string, string, string, string, string)>
                {
                    Tool("CodexChat"),
                    Tool("CommunityFamilies")
                })),
                new RibbonItemDefinition("ScanText", "Audit IA", panel => Place(panel, assemblyPath, "ScanText")),
                new RibbonItemDefinition("RealisticViewImage", "Rendu plan IA", panel => Place(panel, assemblyPath, "RealisticViewImage"))            }),
           new RibbonPanelDefinition("Analyse", new List<RibbonItemDefinition>
            {
                new RibbonItemDefinition("PipeLengthByDiameterV2", "Calcul des canalisations", panel => Place(panel, assemblyPath, "PipeLengthByDiameterV2")),
                new RibbonItemDefinition("Qui a fait ça ?", "Qui a fait ça ??", panel => AddSplitButton(panel, "Qui a fait ça ?", "Qui a fait ça ?", assemblyPath, new List<(string, string, string, string, string)>
                {
                    Tool("Qui a fait ça ?"),
                    Tool("ElementHistoryHoverToggle")
                }, keepDefaultCurrentButton: true, fixedDisplayText: "Qui a fait ça ?")),
                new RibbonItemDefinition("AnalysePoidsButton", "Analyse de Poids", panel => Place(panel, assemblyPath, "AnalysePoidsButton")),

                new RibbonItemDefinition("Temps par projet", "Temps par projet", panel => AddSplitButton(panel, "Temps par projet", "Temps par\nprojet", assemblyPath, new List<(string, string, string, string, string)>
                {
                    Tool("Temps par projet"),
                   Tool("Suivi maquette collaboratif")
                })),

                new RibbonItemDefinition("Clash 3D", "Clash 3D", panel => Place(panel, assemblyPath, "Clash 3D"))
            }),

                new RibbonPanelDefinition("Spécifique aux familles", new List<RibbonItemDefinition>
            {
                new RibbonItemDefinition("FamilyBrowser", "Navigateur de Familles", panel => AddSplitButton(panel, "FamilyBrowser", "Famille", assemblyPath, new List<(string, string, string, string, string)>
                {
                    Tool("FamilyBrowser"),
                    Tool("Rosace")
                }, "Navigateur de Familles", "Mint_browser.png", keepDefaultCurrentButton: true, fixedDisplayText: "Famille")),
                new RibbonItemDefinition("FamilyTools", "Outils famille", panel => AddSplitButton(panel, "FamilyTools", "Outils\nfamille", assemblyPath, new List<(string, string, string, string, string)>
                {
                    Tool("FamilyTools"),
                    Tool("ConvertSharedToFamily"),
                    Tool("PurgeFamilyParameters"),
                    Tool("Familytraduction"),
                    Tool("FamilyViewtraduction"),
                    Tool("Export d'unité"),
                    Tool("Import d'unité")
                }, "Outils famille", "Mint_family.png", keepDefaultCurrentButton: true, fixedDisplayText: "Outils\nfamille"))
            }),

           new RibbonPanelDefinition("Couleur et information", new List<RibbonItemDefinition>
            {
                new RibbonItemDefinition("Changement de couleur", "Couleurs et onglets", panel => AddColorAndDeckButtons(panel, assemblyPath, new List<(string, string, string, string, string)>
                {
                    Tool("Couleur de projet"),
                    Tool("Couleur de maquette"),
                    Tool("HomeAppearanceTest"),
                    Tool("PropertiesAppearance"),
                    Tool("papa Noël"),
                    Tool("ViewDeckToggle"),
                    Tool("BIMaestro_Exemple"),
                })),
                new RibbonItemDefinition("CreateDemoProject", "Maquette d’essai", panel => Place(panel, assemblyPath, "CreateDemoProject")),

                new RibbonItemDefinition("InfoStack", "Infos empilées", panel => AddStackedInfoButtons(
                    panel,
                    assemblyPath,
                    Tool("NOTE_MAJ"),
                    ("JeuxSplit", "Snake", new List<(string, string, string, string, string)>
                    {
                        Tool("Snake"),
                        Tool("FlappyBird")
                    }),
                    ("CustomizeRibbon", "Option", new List<(string, string, string, string, string)>
                    {
                        Tool("CustomizeRibbon"),
                        Tool("ContactCommand"),
                        Tool("RadialMenuButtonsCommand")
                    })
                )),

                new RibbonItemDefinition(
                    "SupportCommand",
                    "Soutenir",
                    panel => Place(panel, assemblyPath, "SupportCommand"))
            })
        };
    }

}
