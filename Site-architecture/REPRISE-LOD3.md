# Site · point de reprise LoD3

Branche expérimentale `test/site-lod3-v8`. Elle conserve les changements de reconnaissance des façades et d'import Revit, depuis les essais V8 jusqu'au quartier de 250 m. Aucune fusion avec le module classique et aucun déploiement.

## Reconstituer le visualiseur d'essai

Le visualiseur de référence est la révision `20adbfed1d3618cdedfb105418957d84ac9b1601` du projet Site du 28 décembre 2026. La copie de référence se trouvait dans le répertoire de travail local `production/.sites-checkout`. Le projet `viewer-web` de ce dépôt est antérieur à Site.

1. Préparer une **copie de travail indépendante** de la révision de référence, hors du dossier de ce dépôt.
2. Depuis cette copie, lancer `git apply --check` puis `git apply` avec le chemin absolu du [correctif](Integration-Site.patch). Il contient les 19 modifications à appliquer aux fichiers existants. Ces changements ont été vérifiés en comparant chaque fichier reconstruit avec son original expérimental.
3. Copier les nouveaux fichiers de [Site](../.sites/bimaestro-site-local) dans cette copie, en conservant les chemins relatifs. Ce dossier du dépôt contient uniquement les ajouts du chantier LoD3.
4. Installer les dépendances depuis le verrou npm de la version de référence. Pour rejouer les essais historiques, respecter les chemins relatifs entre les dossiers `.sites` et `Site-architecture` dans une arborescence de travail séparée. Le dossier final du visualiseur complet doit s'appeler `.sites/bimaestro-site-local`.

Le script de construction de la page de lecture partagée accepte les origines HTTPS autorisées dans la variable d'environnement `SITE_READER_ORIGINS`, séparées par des espaces. Aucune configuration de publication n'est fournie. Les identifiants des tests de publication sont fictifs et le libellé de l'adresse de test a été généralisé.

## Composants à retrouver

| Emplacement | Rôle |
| --- | --- |
| [Import Revit](../BIMaestro/commands/Jeux%20vidéos/Maquette%20jouable/GameSiteImport.cs) | Lecture des solides et des éléments de façade |
| [Moteur](../.sites/bimaestro-site-local/lib) | Détection, segmentation, géométrie, contrôle des indices, tests unitaires |
| [Essais du visualiseur](../.sites/bimaestro-site-local/scripts/site-250) | Préparation et contrôle des pages de test |
| [Photo unique](../.sites/campus-monovue) | Entrée de cour, à partir d'une photographie sélectionnée manuellement |
| [Ensemble du campus](../.sites/campus-ensemble) | Géométrie, hypothèses de restitution et comparaison de variantes |
| [Modèle et multivue](../.sites/campus-ia) | Reconnaissance, apprentissage et validation |
| [Quartier de 250 m](../.sites/quartier-ia) | Sections de façades, recalage, portails, LiDAR et export IFC |

## Contrôles

Le contrôle synthétique des grands portails fonctionne depuis la racine sans dépendance npm.

```text
node .sites/quartier-ia/gateway-test.cjs
```

Dans la copie **complète** du visualiseur avec Node.js 22.13 ou plus récent, lancer les tests ciblés.

```text
npm ci
npm test -- lib/site-facade- lib/site-mask lib/site-panorama- lib/site-street
```

Avant la mise en pause, les 41 suites ont réussi, soit 199 tests. Le détecteur de portails droits a réussi 6 cas positifs et 39 cas négatifs synthétiques.

## Données locales et limites

L'archive locale conserve les sources intégrales, les fichiers de travail et un inventaire SHA-256. Les maquettes RVT, échanges BIMaestro, observations géolocalisées, photos, relevés, sorties IFC, pages autonomes, dépendances installées et configurations de services sont absents de cette branche. Les scripts qui lisent ces ressources nécessitent les fichiers locaux aux emplacements relatifs indiqués dans leurs sources. Les archives IGN et Panoramax externes restent séparées.

Le quartier de Paris comprend 238 volumes et 402 arbres. Le bilan initial conserve 45 baies antérieures et un passage connu. Sur les deux murs étudiés à l'arrière des ateliers, les points LiDAR ne couvrent que 239 des 1 344 cases du bandeau de mesure. Aucune nouvelle baie arrière n'a été validée. Les profondeurs estimées sont des hypothèses. Le résultat ne constitue pas un relevé LoD3 complet.

Les deux panoramas de contrôle de Lyon ont donné 18 découpes lors du rejeu local. Une forme de portail ne justifie pas à elle seule une traversée de cour. La recherche Panoramax réelle sur Paris et la dernière version de l'IFC dans Revit restent à vérifier.
