using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;

namespace BIMaestro.ModelLoading
{
    internal static class ModelOpeningTips
    {
        internal sealed class Tip
        {
            internal readonly string Id, Title, Message;
            internal readonly bool IsSupport;
            internal Tip(string id, string title, string message, bool isSupport = false) { IsSupport = isSupport; Id = id; Title = title; Message = message; }
        }

        // Short, local tips based on the ribbon's existing tools. No telemetry or network lookup.
        private static readonly Tip[] Items =
        {
            new Tip("active-time", "Votre temps est déjà suivi", "Votre suivi du temps tient déjà compte des périodes d’inactivité."),
            new Tip("time-dashboard", "Retrouvez vos sessions", "« Temps par projet » rassemble vos sessions et votre temps actif par maquette."),
            new Tip("cached-preview", "Un aperçu sans nouveau calcul", "L’image affichée ici provient de vos aperçus enregistrés, sans nouveau calcul 3D pendant l’ouverture."),
            new Tip("schedule-excel", "Vos nomenclatures et Excel", "« Gestion Excel » permet d’exporter ou d’importer une nomenclature au format Excel."),
            new Tip("view-overrides", "Une sélection, plusieurs vues", "« Surcharges » applique la demi-teinte, la transparence ou le masquage dans les vues choisies."),
            new Tip("sheet-overrides", "Les surcharges depuis une feuille", "Dans « Surcharges », sélectionner une feuille permet de cibler les vues placées sur cette feuille."),
            new Tip("rename", "Renommer sans tout ressaisir", "L’Organisateur renomme les éléments sélectionnés avec préfixes, suffixes et numérotation."),
            new Tip("viewport-numbers", "Numéroter les vues d’une feuille", "Sur une feuille, l’Organisateur peut numéroter les fenêtres de vue de haut en bas, puis de gauche à droite."),
            new Tip("phases", "Ajustez rapidement les phases", "L’outil « Phases » modifie la phase de création et la phase de démolition des objets sélectionnés."),
            new Tip("cleanup-choice", "Choisir ce que l’on purge", "La purge BIMaestro permet de choisir les vues non placées, familles et nomenclatures à supprimer."),
            new Tip("pipe-lengths", "Des quantités par diamètre", "« Calcul des canalisations » regroupe les longueurs par diamètre et permet d’exporter les résultats dans Excel."),
            new Tip("pipe-filter", "Ciblez le système à quantifier", "Le calcul des canalisations propose un filtre par type de système et peut inclure les gaines."),
            new Tip("weight-analysis", "Repérez les familles volumineuses", "« Analyse de Poids » classe les familles par taille et indique leur nombre d’instances."),
            new Tip("history-filter", "Retrouvez une action enregistrée", "Dans « Qui a fait ça ? », filtrez l’historique par action, utilisateur ou recherche."),
            new Tip("history-selection", "Le dernier changement connu", "L’option « Infos objet » affiche le dernier changement enregistré après la sélection d’un objet."),
            new Tip("clash-scope", "Un contrôle des conflits ciblé", "« Clash 3D » peut analyser la maquette, la vue active ou une sélection, puis présenter les résultats en 3D."),
            new Tip("family-favorites", "Retrouvez vos familles favorites", "Le Navigateur de Familles propose une recherche, des aperçus et des favoris pour retrouver vos contenus."),
            new Tip("family-radial", "Vos familles en rosace", "La rosace des familles peut être associée à un raccourci clavier ou à un raccourci souris."),
            new Tip("units-save", "Gardez vos réglages d’unités", "Les outils « Unités » enregistrent et rechargent les unités du projet ainsi que leur précision."),
            new Tip("properties-look", "Une palette Propriétés à votre goût", "La personnalisation des Propriétés permet de modifier le texte et le fond des groupes ou paramètres."),
            new Tip("text-correction", "Gardez la main sur les corrections", "« Corr. IA » permet de valider, modifier ou ignorer chaque suggestion sur les textes sélectionnés."),
            new Tip("text-audit", "Un audit texte plus ciblé", "Pour accélérer l’Audit IA, sélectionnez seulement les vues ou feuilles dont vous voulez contrôler les textes."),
            new Tip("dynamo-buttons", "Vos scripts Dynamo à portée de main", "Les boutons Dynamo Auto sont configurables pour lancer vos scripts habituels depuis le ruban."),
            new Tip("similar", "Retrouvez les objets similaires", "Dans « Sélection d’objet », choisissez un élément de référence pour retrouver les objets similaires du projet."),
            new Tip("mep-angle", "Vérifiez l’angle avant de tourner", "Sur la pastille MEP Booster, survolez un angle pour prévisualiser la rotation avant de cliquer."),
            new Tip("pipe-colors", "Distinguez les réseaux d’un coup d’œil", "Dans la vue active, appliquez les couleurs des systèmes aux canalisations et à leurs raccords."),
            new Tip("ribbon-colors", "Un double-clic pour changer le ruban", "Double-cliquez sur « Couleur de projet » pour activer ou désactiver les couleurs des panneaux du ruban."),
            new Tip("view-tabs", "Repérez une vue parmi vos onglets", "Activez les miniatures des vues dans les onglets. Pour gagner de la place, revenez aux onglets compacts."),
            new Tip("community", "Une famille vous manque ?", "Parcourez la bibliothèque communautaire par catégorie pour retrouver les familles partagées par d’autres utilisateurs."),
            new Tip("family-translate", "Traduisez les paramètres d’une famille", "Dans l’éditeur de familles, traduisez les noms des paramètres utilisateur en français. Les noms déjà en français sont conservés."),
            new Tip("opening-links", "Consultez les liens pendant l’ouverture", "Quand « Fichiers liés » apparaît en bas de cette fenêtre, cliquez dessus pour consulter les liens de la maquette."),
            new Tip("default-flange", "Choisissez votre bride par défaut", "Dans « Bride auto », l’option « Choix bride » permet de sélectionner la bride utilisée par défaut.")
        };

        private static readonly Tip[] Support =
        {
            new Tip("support-help", "Le petit coup de pouce", "BIMaestro est gratuit et compte bien le rester ! Si cet outil vous fait gagner du temps au quotidien, un petit don serait un grand coup de pouce pour son développement.", true),
            new Tip("support-coffee", "Le café du développeur", "BIMaestro vous fait gagner du temps ? Offrez un café à son développeur ! Chaque don, même modeste, contribue à faire évoluer cet outil gratuit.", true),
            new Tip("support-project", "Le soutien au projet", "Derrière BIMaestro, il y a des centaines d’heures de développement et beaucoup de passion. L’outil est gratuit, mais votre soutien est précieux pour la suite de l’aventure.", true),
            new Tip("support-future", "Les futures fonctionnalités", "Vous aimez BIMaestro ? Aidez-le à aller encore plus loin ! Vos dons contribuent au développement de nouvelles fonctionnalités accessibles gratuitement à tous.", true),
            new Tip("support-time", "Le temps gagné", "Quelques minutes économisées chaque jour, des heures gagnées chaque année… Si BIMaestro vous facilite la vie, pensez à soutenir son développement par un petit don.", true),
            new Tip("support-humor", "Une pause café ?", "BIMaestro est gratuit, mais son développeur fonctionne encore au café et aux bonnes intentions ! Un petit don pour recharger les batteries ?", true)
        };

        private const int SupportInterval = 6;
        private static int _openings, _nextSupport;
        private static readonly object Gate = new object();
        private static readonly Random Random = new Random();
        private static readonly Queue<int> Bag = new Queue<int>();
        private static string _lastId, _statePath;
        private static Task _save = Task.CompletedTask;
        internal static int Count => Items.Length;

        // Called once on the opening UI worker, before its dispatcher accepts document events.
        internal static void Initialize(string statePath)
        {
            lock (Gate)
            {
                _statePath = statePath;
                _lastId = null;
                _openings = 0;
                _nextSupport = Random.Next(Support.Length);
                try
                {
                    // Older installations stored only the last green tip ID.
                    var state = File.Exists(statePath) ? File.ReadAllLines(statePath) : Array.Empty<string>();
                    if (state.Length > 0) _lastId = state[0].Trim();
                    if (state.Length > 1 && int.TryParse(state[1], out int count) && count >= 0 && count < SupportInterval)
                        _openings = count;
                    if (state.Length > 2 && int.TryParse(state[2], out int index) && index >= 0 && index < Support.Length)
                        _nextSupport = index;
                }
                catch { }
                Bag.Clear();
            }
        }

        internal static Tip Next()
        {
            lock (Gate)
            {
                bool support = ++_openings == SupportInterval;
                if (!support && Bag.Count == 0)
                {
                    var order = new int[Items.Length];
                    for (int i = 0; i < order.Length; i++) order[i] = i;
                    for (int i = order.Length - 1; i > 0; i--)
                    {
                        int other = Random.Next(i + 1), swap = order[i]; order[i] = order[other]; order[other] = swap;
                    }
                    // Also avoid a repeat at a shuffle boundary or after restarting Revit.
                    if (order.Length > 1 && Items[order[0]].Id == _lastId)
                    {
                        int other = Random.Next(1, order.Length), swap = order[0]; order[0] = order[other]; order[other] = swap;
                    }
                    foreach (int index in order) Bag.Enqueue(index);
                }
                Tip tip;
                if (support)
                {
                    _openings = 0;
                    tip = Support[_nextSupport];
                    _nextSupport = (_nextSupport + 1) % Support.Length;
                }
                else
                {
                    tip = Items[Bag.Dequeue()];
                    _lastId = tip.Id;
                }
                if (!string.IsNullOrEmpty(_statePath))
                {
                    string file = _statePath;
                    var state = new[] { _lastId, _openings.ToString(), _nextSupport.ToString() };
                    // Keep disk writes ordered and away from the opening/repainting threads.
                    _save = _save.ContinueWith(_ =>
                    {
                        try { Directory.CreateDirectory(Path.GetDirectoryName(file)); File.WriteAllLines(file, state); }
                        catch { }
                    }, TaskScheduler.Default);
                }
                return tip;
            }
        }
    }
}
