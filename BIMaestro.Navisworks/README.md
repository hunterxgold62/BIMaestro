# BIMaestro Navisworks — V1

Module .NET Framework 4.8 x64 indépendant, sans référence au projet Revit.
Binaires distincts pour Manage/Simulate **2025, 2026 et 2027**, compilés avec les API installées.
Freedom n'est pas pris en charge. Les autres années ne sont pas déclarées compatibles.

## Comparer en 3D

Dans le ruban BIMaestro, ouvrir **Comparer en 3D** sur la première version et choisir
**Enregistrer comme référence**. Ouvrir la nouvelle version, relancer le comparateur,
puis choisir le fichier `.bimcompare`. Si les deux modèles sont déjà chargés,
les choisir directement dans **Avant** et **Après**. Une source par côté évite
les collisions de numéros entre fichiers d’une fédération.

Le fichier local contient les libellés, identifiants, centres et dimensions en pieds
des objets visibles. Le conserver avec les données du projet. Aucune publication
web ni écriture de maquette. Les vues en coupe ne découpent pas ces volumes.
Vérifier le repère et la visibilité avant de conclure à une suppression. Le
rapprochement est limité aux identifiants uniques. Un changement interne qui
conserve le même type, la même catégorie et la même enveloppe peut passer inaperçu.

Le moteur partagé avec Revit propose une vue des écarts, le balayage, les filtres,
le CSV et Direct3D 11 avec repli logiciel. Distribuer les DLL SharpDX avec le module.
Pour la recette, comparer deux copies renommées puis déplacer cinq occurrences de
250 mm et masquer un élément dans la seconde copie. Vérifier les filtres, le balayage,
le retour au rendu logiciel et le rechargement du document suivant.

## Compilation et installation

Depuis la racine du dépôt :

```powershell
./Installer/Build-Navisworks.ps1
./BIMaestro.Navisworks/Tests/ReferencePath.Tests.ps1
& 'C:\Program Files (x86)\Inno Setup 6\ISCC.exe' '/OInstaller\Output' '/FBIMaestroInstaller-Navisworks-V1' 'BIMaestro\BIMaestro 22 à 27.iss'
```

Le projet figure dans la solution, mais sa compilation est volontairement décochée dans
les configurations globales : construire Revit ne nécessite pas d'installer le SDK Navisworks.
Le script dédié compile les trois versions requises par l’installeur.
En l’absence de Manage 2026, la compilation peut utiliser l’API 23 de Freedom 2026 et les interfaces COM incorporées depuis Manage 2025. Le pont COM est alors chargé depuis Manage ou Simulate à l’exécution. Freedom ne peut pas héberger le plugin.
Pour compiler individuellement avec Simulate ou un autre emplacement, définir
`/p:NavisworksInstallDir=...` et `/p:NavisworksYear=...` avec MSBuild.

Les deux scripts Inno Setup existants incluent le module via `Installer/Navisworks.Files.iss`.
L’installeur principal propose les trois années après le choix de Revit. Seules les installations Manage et Simulate détectées aux emplacements standard sont précochées.
Les originaux transparents de 512 px sont dans UI/Icons/Sources. Le ruban utilise les rendus 16 et 32 px de UI/Icons.
Les fichiers Navisworks installés sont suivis et supprimés par la désinstallation Inno Setup.
Les DLL Autodesk ne sont pas redistribuées.

Destination par utilisateur :

```text
%APPDATA%\Autodesk\ApplicationPlugins\BIMaestro.Navisworks.bundle\
  PackageContents.xml
  Contents\2025\BIMaestro.Navisworks.dll
  Contents\2025\fr-FR\BIMaestroRibbon.xaml
  Contents\2025\en-US\BIMaestroRibbon.xaml
  Contents\2026\BIMaestro.Navisworks.dll
  Contents\2026\fr-FR\BIMaestroRibbon.xaml
  Contents\2026\en-US\BIMaestroRibbon.xaml
  Contents\2027\BIMaestro.Navisworks.dll
  Contents\2027\fr-FR\BIMaestroRibbon.xaml
  Contents\2027\en-US\BIMaestroRibbon.xaml
```

Les installeurs générés se trouvent dans `Installer/Output`. Leur génération n'installe
pas le plugin sur le poste. Fermer Navisworks avant d'exécuter l'installeur.

## Publication web

Dans un NWF ou NWD enregistré, ouvrir **Publier sur le web**. Cocher les maquettes, puis cliquer sur **Charger la sélection**. La fenêtre indique le poids estimé par maquette et le volume total à transférer. Si la sélection change, la charger à nouveau. Les maquettes déjà préparées sont réutilisées pendant la session.

Comme dans BIMaestro pour Revit, l’identifiant est lu dans Revit.ini ou, à défaut, repris du compte Windows. Vérifier l’espace disponible avec **Actualiser le quota**, puis cliquer sur **Publier**. La limite de transfert est de 1 Go (1 000 Mo), dans la limite du stockage disponible partagé avec Revit. Chaque fichier du paquet est limité à 48 Mio. Les liens de consultation et d’édition permettent de partager la révision. Pour les conserver, republier avec le même identifiant depuis le même emplacement.

L’export prend les objets visibles des maquettes cochées et leurs couleurs. Il récupère les noms, catégories, types, niveaux et identifiants présents dans Navisworks. Les maillages d’un même objet BIM sont associés à sa fiche. Le mode marche part d’une dalle identifiée près du point de vue quand elle est disponible. Les plans de coupe, textures, lignes, nuages de points et résultats de clash ne sont pas exportés.

## Test dans Navisworks

1. Utiliser une copie de travail d'un NWF enregistré contenant deux NWC, des Clash Tests
   (Manage), Search Sets, sélections, points de vue et apparences. Noter leur état initial.
2. Installer puis démarrer Navisworks 2025, 2026 ou 2027. Ouvrir le NWF et vérifier l'onglet
   **BIMaestro**, panneau **BIMaestro**, boutons **Modifier les liens** et **Publier sur le web**.
3. Vérifier que les chemins affichés correspondent aux fichiers ajoutés (NWC, pas RVT source).
4. Sélectionner une référence, choisir un nouveau fichier de la même maquette.
   Le remplacement et l'actualisation sont déclenchés immédiatement.
5. Si le succès est confirmé, contrôler le nouveau chemin et la géométrie, les autres liens,
   les tests/sets et apparences. Enregistrer avec Ctrl+S, fermer et rouvrir le NWF pour
   confirmer la persistance du chemin et des données.
6. Tester aussi annulation, même chemin, fichier déjà ajouté, chemin UNC, deux fichiers
   homonymes dans des dossiers différents, fichier cible illisible et document NWD/vide.
7. Tester une référence devenue introuvable **après son chargement** et un fichier initial
   toujours accessible : une absence de résolution doit produire un avertissement, jamais
   une confirmation de remplacement. Les sources doivent rester à leur emplacement.

## Méthode et limites connues

- L'inventaire utilise `Document.Models` et `Model.FileName`. `SourceFileName` désigne
  parfois le fichier d'export et ne convient pas. Une référence manquante ignorée à
  l'ouverture peut ne pas figurer dans cette collection ; l'inventaire n'est donc pas
  un inventaire garanti de toutes les entrées enregistrées dans le NWF. Les références
  imbriquées/embarquées et cloud ne sont pas prises en charge par cette V1.
- Le service installe temporairement `Application.FileResolving`, restreint le traitement
  au NWF actif et au chemin complet sélectionné, renseigne `ResolvedFileReference`,
  `FileNameToOpen` et `Handled`, puis appelle `Document.UpdateFiles()`.
  Le gestionnaire est retiré en `finally`, y compris en cas d'erreur.
- **Limite fonctionnelle : le remplacement n'est pas garanti pour une référence déjà
  accessible.** `UpdateFiles()` actualise les fichiers modifiés ; il ne garantit pas
  d'émettre `FileResolving`. Il n'existe pas dans l'API consultée de setter public du
  chemin chargé. Si le callback n'est pas appelé, si le parent n'est pas identifié ou
  si le nouveau chemin n'est pas constaté, le module signale le remplacement non validé.
  Il ne renomme/déplace pas les fichiers partagés pour provoquer artificiellement l'événement.
  Cette V1 nécessite donc une recette dans Navisworks avant diffusion et ne constitue
  pas une solution universelle de repointage.
- Aucune suppression/réinsertion de modèle, aucune recréation/réouverture du NWF,
  pas de sauvegarde implicite après le remplacement. L'actualisation s'applique à tout le document et peut
  actualiser d'autres fichiers modifiés. L'API ne fournit pas ici de rollback atomique :
  après une erreur, inspecter le document avant de l'enregistrer.
- Avant chaque réouverture, le NWF est **toujours** enregistré (une copie du fichier disque
  est faite juste avant). Sinon, un remplacement précédent réussi mais non enregistré serait
  perdu : le document rouvert n'est pas signalé comme modifié et la réouverture relirait
  les anciens chemins sur le disque.
- Les données du NWF ne sont pas modifiées directement. La conservation des liens aux
  objets dépend des identifiants et de la structure du nouveau modèle ; les apparences,
  sélections explicites et résultats de clash ne peuvent être garantis à l'identique.
  Les Clash Tests ne sont pas relancés automatiquement.
- Aucune détection automatique de versions de maquettes.

## Vérification effectuée

Compilation réelle contre les API Autodesk installées 2025 et 2027, tests de normalisation
des chemins et compilation des installateurs. Pas de validation interactive effectuée
dans Navisworks : affichage du ruban, résolution effective, sauvegarde/réouverture et
conservation des données restent à vérifier avec la procédure ci-dessus.

Sources : documentation XML officielle installée à côté de `Autodesk.Navisworks.Api.dll`
(`Document.UpdateFiles`, `Model.FileName`, `FileResolvingEventArgs`),
[déploiement Autodesk](https://aps.autodesk.com/marketplace/publisher-center/navisworks-publisher-guidelines),
[ruban Autodesk](https://blog.autodesk.io/custom-ribbon-of-navisworks-part-2/comment-page-1/).

## Fichiers

Créés : ce README, `BIMaestro.Navisworks.csproj`, `Commands/ModifyLinksCommand.cs`,
`UI/ModifyLinksWindow.cs`, `UI/BIMaestroRibbon.xaml`, `Services/LinkService.cs`,
`Services/ReferencePath.cs`, `Tests/ReferencePath.Tests.ps1`,
`Installer/Build-Navisworks.ps1`, `Installer/Navisworks.Files.iss`,
`Installer/Navisworks.PackageContents.xml`, `Installer/.gitignore`.

Modifiés : `BIMaestro.sln`, `BIMaestro/BIMaestro 22 à 27.iss`,
`BIMaestro/BIMaestro 22 à 27 - Bundle.iss`. Le comparateur utilise les sources partagées du projet BIMaestro.
