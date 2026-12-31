# Navigateur de familles BIMaestro

## Du premier clic au placement

Le parcours courant doit rester court. Ouvrir le navigateur, saisir une référence, reconnaître la famille sur sa vignette, puis la placer. Un choix supplémentaire est utile lorsqu’un fichier propose plusieurs types ou qu’une action risque de remplacer des données du projet.

1. **Trouver.** Ctrl+F donne le focus à la recherche. Une référence comme `DN125` peut correspondre au nom d’une famille ou à un type. `type:DN125` limite la recherche aux noms du catalogue. On peut combiner les critères, par exemple `type:DN125 dossier:vannes image:oui`. Le filtre d’image concerne les fichiers d’aperçu de la bibliothèque. Une miniature Windows seule ne suffit pas.
2. **Explorer.** Le passage à la recherche globale garde le texte. Échap dans un champ de recherche rempli efface la requête. F5 actualise la bibliothèque en essayant de retrouver le dossier courant.
3. **Choisir.** Pour `Vanne.rfa`, Revit peut lire les tailles dans `Vanne.txt` placé à côté. La carte indique le nombre de types. Dans le sélecteur, filtrer par nom ou par valeur, puis double-cliquer sur une ligne pour un seul type. Pour en charger plusieurs, cocher les lignes et confirmer. Le libellé « À placer » indique lequel sera placé en premier dans l’ordre du catalogue. Le filtre conserve les cases déjà cochées.
4. **Placer.** Le placement normal conserve les valeurs des types déjà présents dans le projet. Un rechargement ou un chargement de collection autorise leur remplacement. Le chargement de collection ne démarre pas le placement. Sans catalogue, un type unique se place directement. Si la famille contient plusieurs symboles, on peut choisir celui à placer.

## Génération HD automatique

À la connexion d’un dossier, à la réouverture et avec F5, le navigateur commence par afficher les images disponibles et les miniatures intégrées. Il vérifie la bibliothèque en arrière-plan. Les images absentes ou périmées sont rendues dans une session Revit séparée de la même version. Cette session démarre uniquement si des images nécessitent un rendu. Elle utilise de la mémoire et du temps processeur. Le démarrage dépend du poste, de Revit, de ses compléments et des autorisations Autodesk.

- **Avant le lancement.** Le navigateur annonce l’ouverture d’une deuxième fenêtre Revit pendant dix secondes, uniquement si un rendu est requis. Démarrer lance le traitement immédiatement. Plus tard libère le dossier. Reprendre relance la vérification. La fenêtre BIMaestro-HD est réduite une fois son document temporaire identifié. L’écran de démarrage peut rester visible. Ne pas fermer cette session pendant le rendu.
- **Priorité aux cartes visibles.** La liste tient compte du défilement, des résultats groupés, des favoris et des familles utilisées dans les mosaïques des dossiers. La file choisit la prochaine famille à chaque rendu, sans interrompre une famille en cours. Les cartes concernées changent d’image sans perdre la sélection ni la position dans la liste.
- **Pause et reprise.** La commande en bas du navigateur suspend le lot après la famille en cours. Une fois le rendu lancé, fermer le navigateur laisse la session HD active tant que le Revit principal reste ouvert. Rouvrir la même bibliothèque rattache le navigateur au lot en cours. Fermer pendant le préavis ou en pause, changer de bibliothèque, désactiver le rendu ou quitter Revit arrête le lot. Les PNG déjà produits restent disponibles pour la prochaine ouverture.
- **Ressources et estimation.** La file attend si la mémoire disponible descend sous 1 536 Mio au démarrage ou 768 Mio entre deux familles. La reprise demande 384 Mio de marge. Deux mesures du CPU à 93 % ou plus suspendent les demandes jusqu’au retour sous 82 %. Une famille déjà en cours continue. Après deux images produites et la fin du scan, la durée indicative est la moyenne des rendus réussis de cette session multipliée par le nombre restant. Les pauses et le démarrage de Revit sont exclus.
- **Incidents.** Un RFA en échec est mis de côté pendant 24 h sur le poste, pour ce dossier d’images et cette version. Modifier sa taille ou sa date de modification, ou cliquer sur « Réessayer », permet de le retenter immédiatement. Une seule relance est permise dans le lot après confirmation d’un arrêt anormal pendant le traitement. Une fermeture volontaire reste respectée. Au-delà de cinq minutes sans réponse au rendu, BIMaestro demande l’arrêt et laisse quinze secondes à la session. Si elle reste ouverte, le lot s’arrête et le dossier reste réservé jusqu’à sa fermeture. Vérifier la fenêtre BIMaestro-HD avant de réessayer. Aucune fermeture forcée ni validation générale des dialogues.
- **Réglage.** Dans Paramètres → Bibliothèque, décocher « Générer les aperçus HD automatiquement » pour conserver les miniatures et les commandes manuelles. Les tutoriels utilisent leur propre parcours.
- **Dossier de sortie.** Les PNG et leurs fichiers de suivi sont placés dans le dossier d’images en respectant les sous-dossiers de la bibliothèque. Si la sélection du second dossier est annulée, le navigateur utilise le dossier des familles. Pour conserver un dossier de RFA sans fichiers supplémentaires, choisir un dossier d’images distinct.
- **Bibliothèque commune.** Une seule session automatique réserve le dossier d’images avec `.bimaestro-hd.lock`. Tant que ce verrou existe, les autres navigateurs vérifient les aperçus visibles toutes les 1,5 s environ. Ils peuvent ensuite reprendre les images manquantes si la première session s’arrête. Le système de fichiers doit gérer les accès exclusifs. Une synchronisation différée entre deux répliques locales ne garantit pas cette exclusion.
- **Images existantes.** Le traitement automatique utilise toujours la vérification intelligente, même si on a choisi un autre mode pour l’export manuel. Les anciens PNG sans suivi et les images personnalisées sont protégés. Pour les remplacer volontairement, sélectionner les familles et utiliser le menu contextuel.
- **En cas d’erreur.** Vérifier les droits d’écriture dans le dossier d’images et la disponibilité de Revit, puis utiliser « Réessayer ». La session de travail ne prend jamais le relais pour ouvrir les RFA en lot.

Le moteur utilise la copie temporaire d’une petite famille de démonstration intégrée à la DLL comme document actif. Le manifeste et le journal temporaires du traitement sont isolés du dossier des compléments installés.

### Vérifier le résultat sans déplacer les photos

Créer un dossier d’images vide, distinct des familles et des photos habituelles. Dans Paramètres → Bibliothèque → Modifier les chemins, sélectionner la bibliothèque RFA puis **ce dossier vide** lors du second choix. Une photo située à côté d’un RFA reste prioritaire si le miroir est vide. Laisser les deux fenêtres Revit ouvertes pendant le lot. Vérifier les cartes puis appuyer sur F5. La seconde passe doit conserver les aperçus à jour. Pour retrouver les photos habituelles, rétablir leur dossier dans les paramètres. Les rendus d’essai restent dans leur propre dossier.

### Rendu et corrections

- La vue temporaire utilise le niveau Détaillé, l’aperçu de la visibilité et les arêtes au 1/1. Le moteur recherche un support unique dans les familles hébergées à un niveau (mur, sol, toit ou plafond). Le nettoyage des références masque ce support si la famille contient d’autres composants 3D. Si son retrait vide le rendu automatique, un second essai rétablit uniquement la catégorie masquée par BIMaestro. La famille est fermée sans enregistrement. Le traitement ne change jamais le type courant.
- Le premier angle dépend de la catégorie et des proportions. Sur une carte de la bibliothèque, le sous-menu **Aperçu HD** permet de choisir la vue du fichier, la vue standard, une rotation de celle-ci ou le retour au mode automatique. La commande requiert un aperçu généré à jour et l’activation du rendu automatique. Les choix sont partagés avec les personnes qui utilisent le même dossier d’images et ses fichiers de suivi.
- Le contrôle du rendu automatique vérifie le contenu, les bords et les surfaces presque noires ou uniformément blanches. En cas de doute, une seule nouvelle tentative a lieu sans arêtes. Un double échec conserve l’ancien PNG, ou la vignette native si aucun PNG n’existe. Le contrôle ne permet pas de reconnaître toutes les erreurs d’orientation.
- Les images générées avec l’ancien moteur et restées intactes sont actualisées une fois. Le navigateur conserve les images personnalisées. L’export manuel avec remplacement explicite reste distinct.

## Génération manuelle

- **Une famille.** Dans le menu contextuel, ouvrir « Aperçu HD » pour générer une image ou comparer deux vues. « Enregistrer l’image sous… » copie le fichier de la bibliothèque dans son format d’origine. Les angles sont proposés uniquement pour un rendu BIMaestro à jour avec le mode automatique actif.
- **Une sélection.** Sélectionner plusieurs familles de la bibliothèque active, puis utiliser le clic droit et « Générer les aperçus HD… ». Si un PNG existe déjà, la décision de remplacement porte sur le lot. Pour tester, commencer par une seule famille.
- **Une bibliothèque.** Ouvrir **Paramètres → Export manuel**. Vérifier les deux dossiers, puis utiliser **Lancer l’export 3D**. Les boutons « Choisir… » s’appliquent à l’export. « Modifier les chemins… » change la bibliothèque utilisée par le navigateur.
- **Actualisation intelligente.** Activée par défaut pour les lots hors tutoriel. Le navigateur compte les aperçus manquants, périmés, à jour et protégés avant de proposer le nombre de familles à ouvrir. Quand tout est à jour ou protégé, aucun RFA ne doit être ouvert. Le clic droit est une régénération explicite, distincte du mode intelligent.
- **Rénover les anciennes images.** Les PNG sans historique sont protégés, y compris les anciens exports BIMaestro. Pour les remplacer, sélectionner les familles concernées et choisir « Générer les aperçus HD… », ou désactiver le mode intelligent et confirmer le remplacement pour le lot. Un PNG du bon sous-dossier miroir prend la priorité sur un JPEG sans modifier celui-ci.
- **Comparer deux orientations.** La comparaison est facultative hors tutoriel. Le mode courant cadre et publie automatiquement une vue par famille. L’export ouvre les fichiers dans Revit à la demande. Faire défiler les cartes ne lance pas cette tâche en lot.

Les gros traits noirs qui suivent les faces sont compatibles avec un affichage ombré avec arêtes et des symboles de connecteurs. Une image seule ne permet pas de déduire la technique de son auteur. Le réglage corrigé agit sur la vue avant export. Effacer les pixels noirs après coup ferait aussi disparaître une poignée ou un matériau sombre.

Le moteur demande une vue ombrée avec arêtes au 1/1, désactive les silhouettes et les lignes cachées, active le lissage et masque les annotations et connecteurs quand la vue le permet. Il demande 2 400 pixels à Revit, calcule l’opacité des aperçus 3D transparents par différence entre deux exports de la même vue temporaire sur fond blanc puis noir (repli sur le détourage par les bords si les fonds ne se distinguent pas), recadre et réduit l’image en conservant ses proportions dans un carré de 512 pixels. Les couleurs intérieures et les éléments noirs restent utiles. Une famille 2D seule ou une géométrie invisible peut ne pas fournir d’aperçu 3D exploitable.

Sur les cinq familles CVC essayées dans Revit 2024, le simple masquage laissait encore apparaître des symboles MEP. BIMaestro retire donc temporairement les connecteurs du document en mémoire. Si Revit lui signale que cette opération supprimerait aussi de la géométrie du modèle, il annule la suppression et revient au masquage. Après export, le groupe de transactions est annulé et la famille fermée sans enregistrement. Une famille déjà ouverte est ignorée. L’image est préparée avant remplacement pour protéger l’aperçu précédent en cas d’échec. Les anciens visuels sans fichier de suivi restent protégés.

## Revue du code et des points de friction

Les modules ci-dessous sont dans [le dossier du navigateur](../../BIMaestro/commands/Dossier%20famille/).

| Étape | Amélioration et point de vigilance | Code à consulter |
| --- | --- | --- |
| Ouverture et dossiers | Un index partagé, une arborescence développée à la demande et une lecture progressive évitent les parcours redondants. Une branche interdite ne masque plus les branches lisibles. | `FamilyBrowserCommand.cs`, `FamilyBrowserPlugin.xaml.cs`, `FamilyIndexService.cs` |
| Découverte des fichiers | Le même filtre exclut les sauvegardes, fichiers temporaires et fichiers auxiliaires des listes, recherches, favoris, collections, rosace et exports. Aucun fichier source n’est supprimé. | `FamilyLibraryFiles.cs`, `FamilyBrowserPlugin.Ia.cs`, `roue de gta/RadialMenuCommand.cs` |
| Recherche et nouveautés | Les noms des types sont disponibles avant les métadonnées plus lentes. La recherche groupée ajoute les cartes par pages de 60. Le suivi des nouveautés et mises à jour tient compte des parcours incomplets. | `FamilyIndexService.cs`, `FamilyFreshnessTracker.cs`, `FamilyBrowserPlugin.xaml.cs` |
| Affichage | Les boutons 3D et leurs actions sur les cartes ont été retirés. Priorité au bon sous-dossier miroir, puis au voisin du RFA, puis à l’ancien dossier à plat. Un fichier illisible laisse sa chance au suivant. Le cache des vignettes est borné. | `FamilyBrowserPlugin.xaml`, `ImageResolver.cs`, `image native de revit/BrowserThumbnails.cs`, `ThumbnailCache.cs` |
| Export | Le choix A/B devient facultatif. L’export traite une famille à la fois, permet l’annulation entre opérations et garde une trace des problèmes. Le rendu, le détourage et la réduction sont séparés. | `Photo auto/GeneratePreviewlmagesHandler.cs`, `PreviewImageProcessor.cs`, `PreviewBackground.cs`, `PreviewResampler.cs` |
| Lecture des variantes | Le lecteur accepte plusieurs encodages et le séparateur de l’en-tête. Les simples notes sont ignorées. Des lignes différentes portant le même nom rendent ce nom ambigu. Le sélecteur empêche de le choisir. | `FamilyTypeCatalog.cs`, `FamilyTypePicker.xaml.cs` |
| Chargement | Les commandes et la rosace utilisent le même chargeur. Le choix précède la transaction. Revit interprète les unités et charge chaque nom avec `LoadFamilySymbol`. Si une ligne échoue, l’opération de cette famille peut être annulée sans charger arbitrairement sa première variante. | `BrowserFamilyLoader.cs`, `LoadFamilyHandler.cs`, `ReloadFamilyHandler.cs`, `LoadCollectionHandler.cs`, `RadialPlaceFamilyHandler.cs` |

**Convention importante.** La fin de nom `.0001.rfa` désigne ici n’importe quels quatre chiffres après un point. Une vraie référence nommée `Porte.2025.rfa` sera donc masquée elle aussi. `Porte 2025.rfa` et `Porte.0001.v2.rfa` restent visibles.

## Retrouver un type et éviter les erreurs

- **Favoris par type.** Dans le sélecteur, cliquer sur l’étoile d’une ligne. La rosace propose les couples famille et type dans « Types favoris ». Un clic utilise directement le type épinglé, un clic droit permet de le retirer. Si ce nom a disparu ou est ambigu, le sélecteur redemande un choix explicite. Les favoris historiques par famille sont conservés.
- **Dernier choix par projet.** À la prochaine ouverture du sélecteur, le type demandé en dernier dans ce projet est présélectionné. Double-cliquer sur un autre type change ce choix. Le souvenir est écrit lorsque Revit accepte la demande de placement, même si la pose est ensuite annulée. Les projets sans chemin restent en mémoire. Les préférences persistantes sont dans `FamilyTypes.json`, avec une limite de 500 choix récents.
- **Diagnostic.** Dans Paramètres, choisir « Diagnostic de la bibliothèque ». Filtrer par anomalie, puis utiliser « Voir le dossier ». L’analyse distingue les noms identiques des copies de contenu identique, les catalogues problématiques, les versions plus récentes et les images manquantes. La couverture des empreintes, versions et images est indiquée. Utiliser F5 puis réexaminer si l’index était incomplet.
- **Familles homonymes.** Le navigateur avertit avant une réutilisation ou un rechargement ambigu et affiche les chemins connus. Un lot contenant deux chemins de même nom est bloqué avant modification. Le chemin du RFA de départ n’est pas toujours disponible dans Revit. Seules les origines vues par le chargeur pendant la session du projet sont confirmées.

Les choix sont regroupés dans `FamilyTypePreferences.cs`, `FamilyTypePicker.xaml.cs` et le dossier de la rosace. Les vérifications communes sont dans `FamilyLibraryDiagnostics.cs`, `FamilyDiagnosticsWindow.xaml.cs` et `FamilyConflictCheck.cs`.

## Fonctionnement de la mise à jour des aperçus

À la première connexion, le navigateur essaie les images de la bibliothèque, le cache puis, par défaut, la vignette déjà enregistrée dans le RFA ou celle fournie par Windows. Les symboles de connecteurs éventuellement imprimés dans cette image sont déjà des pixels. Pour obtenir une autre vue, il faut disposer d’un autre visuel ou demander à Revit de refaire le rendu. Le mode HD automatique réutilise le rendu du dossier miroir et complète les images manquantes.

`Photo auto/PreviewRefresh.cs` écrit un petit fichier `.png.bimaestro` à côté de chaque PNG généré. Conserver les deux ensemble. Le fichier associe les chemins de la famille et de l’image, la taille et la date du RFA, l’empreinte du contenu PNG, l’angle choisi et la version du moteur. La date et la taille évitent de relire des gigaoctets de RFA. Une modification de RFA qui conserve strictement ces deux propriétés nécessite un export explicite.

| Situation | Décision du mode intelligent |
| --- | --- |
| Aucun visuel externe disponible | Créer une image |
| PNG généré intact, date ou taille du RFA modifiée ou nouvelle version du moteur | Refaire le rendu |
| PNG généré intact et source inchangée | Ne pas ouvrir la famille |
| PNG retouché, suivi absent, illisible ou associé à un autre chemin | Protéger le PNG |
| PNG absent, mais image personnalisée voisine, dans le miroir ou dans le dossier à plat | Conserver ce visuel |

La décision est revue juste avant la publication, y compris après un choix A/B. Un lot interrompu se reprend en relançant la même action. Une migration vers une autre lettre de lecteur ou un autre chemin réseau peut rendre des empreintes non reconnues. Ces images restent protégées.

### Familles à plusieurs niveaux de détail

Les rendus HD automatiques et manuels utilisent le niveau **Détaillé** et **Aperçu de la visibilité activé** dans la vue 3D temporaire de la famille. Le moteur vérifie ces deux réglages juste avant chaque export, y compris les variantes A et B. Les préférences globales de Revit restent inchangées. Le cadrage de la vue normalisée utilise les éléments de cette vue, pour qu’un bloc simplifié masqué n’influence pas l’orientation. Si le mode est indisponible ou si le rendu est vide, la génération signale l’échec et conserve le PNG existant.

Le moteur `edges-fine-glass-alpha-v7` déclenche une régénération des anciens aperçus BIMaestro dont le suivi et le contenu concordent. Les PNG personnalisés, retouchés ou sans suivi restent protégés. Un bloc toujours visible en Détaillé dans la famille restera visible sur la vignette. Le moteur ne supprime pas un solide en fonction de sa forme.

#### Vérifier le rendu dans Revit

1. Dans une famille métrique de modèle générique, créer une enveloppe réservée au niveau Faible, un caisson réservé au niveau Moyen et un équipement détaillé comportant 15 solides, dont une grille à huit lames. Ajouter un capot avec le paramètre Visible décoché. Enregistrer cette famille de test.
2. Depuis le projet de test actif, ouvrir le RFA en mémoire. Utiliser la même vue 3D et le même traitement PNG pour les quatre essais. Dans Revit 2024.3.6, le collecteur de la vue donne les résultats suivants.

| Niveau de détail | Aperçu de la visibilité | Extrusions dans la vue | Résultat |
| --- | --- | ---: | --- |
| Détaillé | Désactivé | 18 | Toutes les géométries se superposent. Le grand bloc masque la grille. |
| Faible | Activé | 1 | Le PNG du bloc est identique octet par octet au précédent. |
| Moyen | Activé | 1 | Seul le volume intermédiaire apparaît. |
| Détaillé | Activé | 15 | La grille, les pieds et le raccord sont visibles. |

3. Placer l’ancien PNG à côté de son suivi valide pour le moteur précédent. Connecter le dossier au navigateur et vérifier la mise à jour automatique, puis F5. Comparer les RFA et les images personnalisées octet par octet.

Sur les deux essais du navigateur avec un projet CVC actif, l’image du bloc a été remplacée par la géométrie détaillée. Les quatre autres images manquantes ont été créées. Les 20 PNG personnalisés, les 25 RFA et le projet sont restés identiques octet par octet. La session du projet n’a ouvert aucun RFA. F5 n’a déclenché aucun rendu supplémentaire. Le délai maximal de réponse de l’interface au démarrage a atteint 4,33 s avec une compilation simultanée et 667 ms au passage sans compilation. Lors de ce second passage, le moteur a commencé le premier rendu après 65 s. Pendant les rendus, le délai de réponse au 95e centile était de 81 ms.

Voir les [réglages de visibilité d’une vue de famille dans l’API Revit](https://help.autodesk.com/cloudhelp/2026/ENU/Revit-API-MainReference/files/html/24f8dd9e-c6e5-7c61-84c6-4556f345e7d4.htm).

## Mesures complémentaires

Sur un vrai partage réseau, mesurer la première carte, le délai de recherche et la mémoire après plusieurs longues recherches. Les pages actuelles finissent par s’accumuler. Si les mesures le justifient, recycler les cartes hors écran et conserver la position lors du retour au dossier.

## Contrôles de non-régression

Sous Windows avec Node, Roslyn de Visual Studio 2022 et le kit .NET Framework 4.8, depuis la racine du dépôt, `node scripts/family-browser-tests/run.cjs` vérifie les fichiers, catalogues, images, caches, transparences et réductions. L’option `--plugin-dir BIMaestro/bin/Debug` ajoute les contrôles d’indexation sur un dossier compilé pour Revit 2023 ou 2024 contenant `BIMaestro.dll` et `Newtonsoft.Json.dll`. Le jeu d’essai utilise le dossier temporaire du dépôt et lit la bibliothèque de démonstration.

Avec les DLL Revit installées, le test d’intégration vérifie également les menus WPF hors écran. Définir `BIMAESTRO_TEST_REVIT_DIR` si le dossier d’installation diffère du chemin par défaut.

### Scénarios de reprise et de paramétrage

- `SchedulingTests.cs` injecte des mesures CPU et mémoire et un moteur simulé dans la vraie file. Le test vérifie la reprise après un incident, la limite d’une relance, le respect d’une fermeture volontaire, la mise à l’écart d’un RFA, l’expiration et le réessai. Aucun processus Revit n’est arrêté de force pour ces essais.
- Dans Revit 2024, connecter une copie des familles à un dossier d’images vide avec un projet de test ouvert. Fermer le navigateur après le premier PNG. Attendre deux nouvelles images, le rouvrir et vérifier que le même lot continue sans nouveau compte à rebours. La seconde vérification doit ignorer les images à jour.
- Dans Paramètres, vérifier que les deux chemins de Bibliothèque restent inchangés quand on sélectionne d’autres dossiers dans Export manuel. Contrôler les trois rubriques en thème clair et sombre, y compris le bandeau de lancement, à 900 × 400 et à la taille courante.

### Essais réalisés dans Revit 2024.3.6

Les essais utilisent des copies locales des familles CVC Autodesk et un projet temporaire. Aucun fichier de bibliothèque ni catalogue original n’a été enregistré.

| Essai | Résultat observé |
| --- | --- |
| Deux unités VAV, un caisson de désenfumage, une CTA et un caisson VMC | Pour chacune, comparaison de la vignette du RFA (128 × 128 sur cet échantillon), des deux anciens exports et du nouveau PNG 512 × 512. Les cinq nouveaux exports sont débarrassés des symboles de connecteurs. Les cinq RFA sont restés identiques octet par octet. |
| Trois passages du mode intelligent, avec comptage des événements Revit `DocumentOpened` | 5 ouvertures et 5 créations au départ, 0 ouverture et 0 écriture ensuite. Après changement de date de deux copies de RFA et remplacement manuel d’un de leurs PNG, 1 ouverture et 1 régénération. Le PNG personnalisé est resté intact. Aucun document de test encore ouvert à la fin. |
| Chargement, réutilisation et placement de types nommés | Deux puissances d’échangeur (41 et 65 kW), deux plénums (250x250-125 et 250x250-150) et deux silencieux. Six placements et contrôle des connecteurs, puis annulation des changements dans le projet de test. |
| Ambiguïté du catalogue de silencieux | Le fichier TXT d’origine utilise deux fois le même nom pour des largeurs différentes. Le sélecteur bloque l’ambiguïté et précise les valeurs. Sur une copie du TXT où la largeur a été ajoutée au nom, la mesure dans Revit donne bien 100 puis 200 mm. BIMaestro ne renomme aucune ligne du catalogue. |

Le test de placement appelle le chargeur commun et vérifie aussi la mémorisation et les favoris par type. Un parcours complet des clics dans la rosace, la collection et les boîtes de dialogue reste à vérifier en situation réelle. Les compilations pour les autres versions de Revit ne remplacent pas ces essais.

### Export HD avec un projet actif

Sous Revit 2024.3.6, le journal d’un essai démarré depuis l’accueil, sans document actif, contenait 36 exceptions `NullReferenceException` dans le gestionnaire `DocumentChanged` de `Revit ProjectBrowser`. Elles coïncidaient avec cinq transactions et une annulation par rendu sur six rendus. Le journal d’un autre essai en contenait également avant la première activation du projet, indépendamment du rendu. Il s’agit du gestionnaire désigné dans le journal. Celui-ci ne donne pas la ligne fautive du code Autodesk.

Avec un projet CVC actif et le même jeu de fichiers, les trois passages ont produit 5, 0 et 1 image, sans exception de ce gestionnaire. Aucun événement de modification du projet. Les 18 messages de conflit de versions d’assemblages, dont une référence à `System.Net.Http` dans BIMaestro, sont présents dans les deux configurations. Les compter séparément pour reproduire le diagnostic.

Le générateur vérifie le document actif au démarrage puis à chaque reprise du lot. Si le dernier document a été fermé, il arrête le traitement et invite à en rouvrir un. Les aperçus déjà publiés sont conservés. Une relance en mode intelligent reprend les rendus encore nécessaires. Le test de démarrage à vide vérifie le message, zéro ouverture de famille et zéro écriture avant de lancer les rendus avec un projet actif.

### Essai de lecture pendant le rendu dans une autre session

Cet essai initial, antérieur à l’intégration, utilisait un prototype local. Deux sessions de Revit 2024.3.6 avaient chacune leur propre copie de projet CVC ouverte. Le test simule la connexion du dossier, appelle le lecteur de miniatures de BIMaestro et utilise son générateur HD pour remplir le dossier miroir depuis l’autre session. Le lecteur vérifie l’arrivée des PNG et de leur suivi environ toutes les 300 ms.

| Observation dans la session de travail | Mesure |
| --- | --- |
| Lecture initiale sur disque local | 5 miniatures intégrées en 66 ms |
| Premier puis dernier PNG HD lu après le signal de connexion | 5 s puis 31 s |
| Ouvertures de familles dans cette session | 0 |
| Vérifications du projet par événement externe pendant le premier lot | 29, projet inchangé |
| Minuterie WPF réglée sur 100 ms sur le fil de l’interface | 290 intervalles, médiane 110 ms, 95e centile 124 ms, maximum 128 ms |

Le test mesure la disponibilité de l’interface et la lecture des images. Il ne chronomètre ni la création des cartes à l’écran, ni le lancement des sessions, ni une commande interactive de modélisation. Il ne prédit pas les temps sur un partage distant ou un poste saturé. Le premier rendu exige toujours de lire la géométrie dans Revit. Pour une bibliothèque commune, un seul poste de rendu peut publier les PNG pour tous les lecteurs. Garder des chemins stables pour ce poste et conserver le fichier de suivi à côté de chaque PNG.

### Recette du navigateur intégré dans Revit 2024.3.6

Le test ouvre la vraie fenêtre WPF dans Revit avec un projet CVC actif et un profil de préférences isolé. Le premier dossier contient 25 familles déjà illustrées, le deuxième contient les mêmes familles avec 20 PNG personnalisés et 5 images manquantes. La sélection des chemins est fournie au gestionnaire de la fenêtre pour reproduire une connexion sans automatiser le dialogue Windows. La DLL du navigateur démarre elle-même la session de rendu.

1. À l’ouverture du premier dossier, vérifier qu’aucune session de rendu ne démarre. Passer par Paramètres et changer les deux chemins. Vérifier le retour à l’onglet Dossiers et l’affichage des miniatures natives.
2. Descendre immédiatement en fin de liste. Parmi les cartes 21 à 25, les 24 et 25 n’ont pas d’image. Le premier RFA traité doit être le 24, même si les premiers fichiers du dossier sont aussi éligibles.
3. Demander la pause durant le 24. Remonter en début de liste et attendre plus de quatre secondes après sa publication. Le nombre d’images générées doit rester à un pendant la pause.
4. Reprendre. L’ordre observé est 24 → 01 → 02 → 03 → 25. Vérifier que les 25 cartes ont leur image externe sans actualisation manuelle, puis relancer avec F5. Aucun nouveau rendu ne doit être demandé.
5. Contrôler les événements `DocumentOpened` et `DocumentChanged` du Revit de travail. Comparer les 25 RFA, les 20 PNG d’origine et le projet RVT octet par octet. Vérifier les dimensions des cinq nouveaux PNG, la fin des deux journaux, l’absence d’exception `Revit ProjectBrowser` et la libération du verrou de publication.

Le coût du lancement d’une deuxième session est inclus dans cet essai. Sur ce poste, la première image est parue 35,5 s après la connexion, la cinquième après 51,9 s, dont une pause de 4,3 s après la première publication. Pour 95 % des sollicitations envoyées au fil d’interface, le délai de réponse ne dépassait pas 60 ms avant la connexion, 70 ms pendant le démarrage et 61 ms pendant les rendus. Les 51 vérifications du projet n’ont relevé aucune modification. Le test ne mesure pas une commande de modélisation. Ces mesures locales ne garantissent pas le même débit sur un serveur, avec de grandes familles ou en cours de modélisation.

Deux lecteurs du même dossier ont aussi été testés sur le même poste. Le navigateur a lancé le rendu et une deuxième instance de `AutoPreviewSession` a demandé les cinq cartes dans un autre ordre. Elle a reçu la 24 pendant la pause, puis les quatre autres, sans démarrer de rendu ni écrire de PNG. Il s’agit d’un test local de concurrence, sans serveur SMB.

Pendant les compilations des autres cibles, le démarrage du moteur a coïncidé avec un délai isolé de 1 564 ms sur le fil de l’interface. Le premier PNG est arrivé à 52,8 s et le dernier à 74,3 s. Une fois le rendu commencé, le délai maximal mesuré était de 85 ms. Le test ne permet pas d’attribuer le délai isolé à une cause précise.

Sur la version finale, le même test à deux lecteurs, sans compilation simultanée, a donné la première HD en 36,8 s et la cinquième en 53,5 s, pause de 4,2 s incluse. Le journal de la session secondaire indique un pic de mémoire de 1 038 Mo. Le délai des sollicitations de l’interface au 95e centile était de 58 ms avant la connexion, 52 ms pendant le démarrage et 46 ms pendant les rendus. Les maxima respectifs ont atteint 190, 293 et 83 ms. Un délai de 312 ms a été relevé lors du contrôle F5. Les 54 vérifications dans la session de travail sont passées. Ces sondes mesurent la disponibilité de l’interface WPF, pas la durée d’une commande de modélisation.

### Fichiers à consulter

| Rôle | Fichiers |
| --- | --- |
| Préférences, cartes visibles et réception des PNG | `FamilyBrowserPlugin.AutoPreviews.cs`, `FamilyBrowserPlugin.xaml`, `FamilyBrowserPlugin.xaml.cs` |
| File et vérification des images | `Photo auto/AutoPreviewQueue.cs`, `Photo auto/AutoPreviewSession.cs`, `Photo auto/PreviewRefresh.cs` |
| Lancement privé, communication locale et fin de session | `Photo auto/PreviewWorkerClient.cs`, `Photo auto/PreviewWorkerApplication.cs` |
| Publication du rendu, marquage d’une seule ligne de l’index | `Photo auto/GeneratePreviewlmagesHandler.cs`, `FamilyIndexService.cs` |

### Vérifications complémentaires avant diffusion

| Scénario | Résultat attendu |
| --- | --- |
| Caisson CVC avec piquages, objet blanc et objet noir | Les piquages physiques restent visibles, les axes et arêtes parasites disparaissent si masquables, les matériaux restent lisibles sur fond clair et sombre. |
| Étoile sur un type, réouverture puis changement de projet et renommage du type | La rosace accède au bon type. La présélection reste distincte entre projets et un type renommé exige un nouveau choix. |
| Deux fichiers de même nom et deux copies identiques sous des noms différents | Le diagnostic distingue les deux cas. Un lot ambigu est bloqué et l’annulation de l’alerte ne modifie pas le projet. |
| Vanne avec TXT, un type présent et deux absents | Contrôler le type placé et ses dimensions réelles, les valeurs du projet conservées au placement, puis le remplacement volontaire au rechargement. Refaire depuis la rosace et une collection. |
| Famille déjà ouverte, famille 2D, version plus récente, export annulé et cible en lecture seule | Le document déjà ouvert reste intact. Les anciens PNG restent disponibles si le nouveau rendu échoue. Le bilan permet de retrouver les cas ignorés. |
| Partage lent avec un dossier refusé, deux familles homonymes et un PNG personnalisé | Les autres dossiers restent utilisables. Vérifier les aperçus des deux sous-dossiers, le retour au dossier avec F5 et la conservation du PNG personnalisé. |

Documentation Autodesk sur [les catalogues de types](https://help.autodesk.com/cloudhelp/2023/FRA/Revit-Customize/files/GUID-FFA71D72-D4C5-416D-BF65-1757657C3CE9.htm) et [les options d’affichage de la vue](https://help.autodesk.com/cloudhelp/2023/ENU/Revit-DocumentPresent/files/GUID-6AFBA7D1-D5BC-4B80-B889-B6D2409CA875.htm).

### Rendus 3D et 2D dans Revit 2024

- Le gabarit basé sur une face peut contenir un support extrudé sans catégorie. Seul le gabarit standard de 8 × 8 × 1 pieds, centré sous le niveau de référence et accompagné de géométrie, est reconnu. Le paramètre de visibilité est modifié dans la famille temporaire, sans enregistrement.
- Les profils utilisent leurs courbes de détail natives. Un tracé de section reste ainsi disponible lorsque Revit interdit une vue 3D.
- Les accessoires et raccords de canalisation utilisent un trait de projection de poids 1 dans la vue temporaire. Cette opération ne modifie pas les épaisseurs de lignes de la maquette.
- Dans la seule session HD et pendant le traitement d’une famille, les avertissements de suppression d’un type invalide entraînent une tentative d’annulation de la transaction et l’abandon du rendu concerné. Les avertissements Revit d’occurrences identiques au même emplacement (`DuplicateInstances`) sont acquittés dans cette session sans suppression d’éléments. Les autres boîtes de dialogue ne sont pas validées automatiquement.

### Cadrage et familles hébergées

Le cadrage tient compte de la densité de la silhouette et recentre légèrement les objets asymétriques. Seules quelques poussières isolées peuvent être écartées. Les objets étroits gardent leurs proportions pendant la réduction.

En mode automatique, une famille hébergée avec des éléments de détail et sans autre composant 3D identifié peut être représentée par son propre symbole. Le moteur recherche une élévation perpendiculaire au mur ou un plan horizontal, en mode Détaillé avec aperçu de la visibilité. Le rendu 3D avec support reste disponible si la vue de détail est absente, indisponible ou inexploitable. Ce choix ne remplace ni un angle imposé ni une comparaison A/B.

### Comparer un lot à des photos manuelles

Depuis la racine du dépôt, avec Node, Visual Studio 2022 et le kit .NET Framework 4.8 installés, exécuter

```text
node scripts/family-browser-tests/compare-previews.cjs "Dossier RFA" "Photos manuelles" "Rendus HD" "rapport.html" "Anciens rendus"
```

Le dernier dossier est facultatif. Choisir un nouveau nom de fichier HTML à l’extérieur des bibliothèques. Les dossiers d’images reprennent l’arborescence et le nom du RFA avec l’extension PNG. Les sauvegardes numérotées sont ignorées. La comparaison lit les fichiers sans lancer Revit, sans écrire dans les dossiers sources et sans fabriquer les images absentes. Utiliser un dossier de rendus distinct, en particulier si les photos personnalisées sont prioritaires dans le navigateur. Les PNG du dossier de rendus sont pris tels quels, sans contrôle de leur provenance.

Ouvrir le fichier local dans un navigateur. Les photos et les rendus sont intégrés au rapport, à conserver en local si ces données sont confidentielles. Les écarts de silhouette, de luminosité, de marge et de densité guident une revue visuelle. Un gain en miroir ou en rotation suggère une orientation possible, sans déterminer la face réelle. La ressemblance sur fond blanc ne pénalise pas un fond transparent comparé à un blanc pur. Les objets blancs peuvent donc exiger une vérification visuelle sur fond gris. Aucun score n’entraîne de remplacement automatique.
