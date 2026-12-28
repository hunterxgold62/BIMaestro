# Diagnostic des commandes Revit

Exécuter `node scripts/command-diagnostics/run.cjs` depuis la racine avec Visual Studio 2022 ou définir CSC vers csc.exe. Le banc compile le suivi commun, la commande du Navigateur et les méthodes OnExecute et LocalFolder de l’analyse. Les API Revit, WPF, les accès au cache et la collecte sont simulés. Aucun compte réel ne participe.

## Lecture dans Pilotage

Filtrer sur event_kind = command_usage. Dédupliquer par licence, empreinte machine et usage_id avant agrégation, comme v_button_usage_events. Ne jamais regrouper les anciennes lignes sans usage_id sous une clé nulle commune. Les événements operation_result et les tutoriels ne sont pas des lancements.

Pour diagnostic_version = 1, lire diagnostic_kind (succeeded, cancelled, failed ou exception). command_status conserve failed pour les deux derniers cas. Utiliser plugin_version de l’enveloppe et revit_version, view_type, stage du contexte. Pour les anciennes lignes, conserver command_status, ou success à défaut, et reconnaître une ancienne exception par la présence de error sans afficher son contenu. Afficher « Motif non transmis » si cause_code est absent ou inconnu. Ne jamais afficher Message comme motif.

| cause_code | Libellé |
| --- | --- |
| access_denied | Accès refusé |
| unsupported_path | Chemin non pris en charge |
| path_too_long | Chemin trop long |
| io_error | Erreur de lecture ou d’écriture |
| no_document | Aucun document actif |
| catalog_load | Chargement du catalogue impossible |
| window_closed | Fenêtre fermée |
| tutorial_start | Démarrage du tutoriel impossible |
| missing_solid_fill | Motif de remplissage uni introuvable |
| unsupported_filter | Filtre non pris en charge |

## Recette en environnement de test

1. Avec puis sans tutoriel, ouvrir le Navigateur, réduire, relancer, fermer et rouvrir. Annuler la sélection initiale des dossiers et vérifier la réouverture. Simuler un catalogue de formation absent sur une copie de test.
2. Analyser un document non enregistré puis un document cloud. Vérifier que la recherche locale facultative reste possible. Tester un cache inaccessible et un chemin non pris en charge. Contrôler l’étape exacte. Un dossier facultatif ignoré ne doit pas transformer un succès en échec.
3. Dans Pilotage, comparer la même période et la même version avec et sans comptes de test. Vérifier que seuls leurs lancements disparaissent, que les annulations restent séparées, que la retransmission d’un lot ne change pas les totaux et que les événements historiques restent lisibles. Vérifier les outils du filtre « À examiner ».
