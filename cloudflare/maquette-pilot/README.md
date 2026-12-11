# Stockage R2 des maquettes MEP

Le Worker `bimaestro-maquette-pilot` sert les fichiers depuis le bucket privé `bimaestro-maquettes`. Le nom historique du Worker est conservé pour ne pas changer son URL. Supabase garde les publications, les liens, les annotations, les réservations, les lots et les notes.

## Protection commune du 23 novembre 2026

Version déployée : `87b16697-f2a8-4587-90a6-65c6a1c36652`. Le binding CATALOG utilise bimaestro-family-catalog, comme la bibliothèque. QUOTA_ENABLED=true est nécessaire en production ; le défaut local false ferme le service. Chaque accès R2 autorisé réserve atomiquement son coût dans le compteur partagé avant de toucher au bucket ; absence de base, politique invalide/expirée ou budget insuffisant bloque l'opération. Seuil conservé à 80 %, validation au 27 décembre 2026 à 00:00 UTC et vérification mensuelle par Codex.

Upload : taille du manifeste + marge de métadonnées de 4 096 octets par objet, marqueur inclus séparément, 1 ou 2 opérations A. Téléchargement : 1 opération B. Vérification : autant de B que de HEAD. Suppression : 1 opération A pour LIST, suppressions gratuites sans remboursement des réserves. Chaque parcours réserve aussi 1 requête Worker, 16 lectures et 1 écriture D1. Les échecs, écrasements et suppressions ne rendent aucun budget ; les compteurs ne sont jamais remis à zéro automatiquement.

Les 34 tests combinés familles/maquettes passent, y compris concurrence entre services et refus avant R2. Après déploiement, bindings et politique relus ; aucun nouveau téléversement ou téléchargement de maquette authentifié réalisé. Le parcours de publication réel avec Revit conserve donc les limites de validation ci-dessous. Détails du rapprochement global et limites de facturation dans ../family-library/README.md. Supabase reste chargé des droits ; cette protection concerne le stockage R2, sans changer les fonctions Supabase.

## État au 23 septembre 2026

- AntibesV2, révision 2 : 15 fichiers, 16 633 642 octets.
- SIGMA 20260729 · 3D Travail, révision 4 : 42 fichiers, 15 520 696 octets.
- Les 57 objets ont été relus depuis R2 et comparés au SHA-256 du manifeste Supabase.
- Le viewer public charge les liens habituels depuis R2, sans paramètre `r2pilot=1`. Test dans Chrome : 15/15 objets AntibesV2 et 42/42 objets SIGMA, aucun fichier de maquette lu depuis Supabase Storage, aucune erreur de page. SIGMA affichait 75 annotations et ses lots.
- Une lecture de l'index SIGMA depuis le Worker n'a pas changé `reserved_download_bytes` dans Supabase.
- Les originaux Supabase des deux révisions sont conservés. Les quatre autres publications de test et leurs fichiers Supabase ont été supprimés à la demande de l'utilisateur.

## Prochaines publications

`GameMepPublishClient` demande `storageBackend = "r2"`. La fonction Supabase crée le brouillon et garde le scénario collaboratif ; le Worker valide le JWT de licence auprès de Supabase, contrôle taille et SHA-256, puis écrit chaque fichier dans R2. Avant d'activer une révision, Supabase demande au Worker de vérifier tous les objets. Une révision incomplète ne devient pas active.

Le code serveur et le Worker sont déployés. La DLL Revit a été compilée en Release, mais son installation locale attend la fermeture de Revit par l'utilisateur. L'ancienne DLL continue de publier vers Supabase ; cela évite de casser une publication pendant la transition. Une publication réelle avec la nouvelle DLL reste à vérifier avant de considérer ce parcours entièrement validé.

`copy-publication.ps1` et `verify-publication.ps1` servent à copier puis à relire une révision existante. Ne pas supprimer les originaux Supabase des deux maquettes sans contrôle explicite de la mise à jour suivante et de ses annotations.


## Mise en service du quota Carte Map

- Appliquer la migration Supabase `mep_license_storage_quota`, puis déployer `mep-share`. Le quota d'une licence couvre les publications actives et les envois réservés. La nouvelle durée de 90 jours court à partir de la première publication réussie ou du remplacement réussi d'une révision. Les partages existants gardent leur échéance jusqu'à une republication ou prolongation.
- Configurer le même secret aléatoire `MEP_CLEANUP_SECRET` dans Supabase et dans le Worker maquette. Son déclencheur horaire appelle le nettoyage à la minute 15. Vérifier un passage réussi dans les journaux du Worker et de Supabase.
- Déployer les deux Workers avec les paramètres de production existants. Ensuite seulement, appliquer `../family-library/activate-r2-100gb.sql` sur leur D1 partagé. Vérifier que la requête renvoie `100000000000` et que les deux Workers acceptent les lectures. Les autres compteurs restent soumis à leur seuil actuel.
- Un refus d'envoi au plafond de 100 Go produit le message `r2_storage_ceiling_reached` dans les journaux Cloudflare du Worker. Le moniteur de production recherche ce message dans les journaux des deux Workers toutes les 15 minutes et notifie par e-mail dès qu'un refus est détecté. Le compteur global conserve les réservations, y compris pour les envois répétés ou interrompus et les fichiers supprimés. Un recalage du compteur nécessite un inventaire du stockage. Le quota par licence rend immédiatement l'espace des publications expirées ou désactivées.


## Vérifications avant publication

1. Vérifier la migration sur un projet de préproduction avant de déployer le Worker. Configurer `MEP_CLEANUP_SECRET` dans les deux services avant le déploiement de `mep-share`, puis déployer le Worker. Le secret autorise le nettoyage Carte Map sur les deux services. La clé de service Supabase reste dans Supabase.
2. Sur un modèle d'essai, publier 600 Mo depuis Navisworks et vérifier les 400 Mo restants dans Revit. Avec une seconde licence, contrôler que le quota et la gestion du partage sont isolés. Vérifier qu'un poste retiré ou une licence désactivée ne peut plus gérer les publications. Vérifier qu'un lien de consultation reste en lecture seule et qu'un lien expiré ne permet plus de récupérer les objets R2.
3. Couper un transfert en préproduction, reprendre le même fichier, puis vérifier qu'une publication incomplète laisse la révision active consultable. Après une annulation, laisser passer le bref délai de protection contre les écritures en cours. Vérifier aussi un nettoyage horaire réussi avec une maquette expirée et conserver l'historique collaboratif attendu.
4. Suivre les échecs du déclencheur horaire, l'événement `r2_storage_ceiling_reached` et la date `verified_until` du compteur D1. La protection existante peut fermer l'accès lorsque cette validation expire ou lorsqu'un autre plafond partagé est atteint. En cas d'incident limité à Carte Map, la variable `QUOTA_ENABLED=false` coupe l'accès aux fichiers via son Worker. Elle laisse les fonctions de gestion et de collaboration Supabase accessibles. Pour désactiver les anciens liens eux-mêmes, révoquer ou désactiver les partages dans Supabase.
5. Le système de licence historique permet l'enregistrement d'un poste à partir d'un identifiant et d'une place libre. Il faut une vérification indépendante du propriétaire à l'enregistrement des postes avant de proposer Carte Map pour des maquettes confidentielles. Les liens privés donnent accès à leur détenteur. Les URL de téléchargement déjà signées des publications historiques Supabase peuvent rester valides jusqu'à leur propre échéance.

Le quota par licence est actif en production avec la migration 20261210082442 et la fonction mep-share v24. Ce déploiement reprend la fonction de production et ajoute le calcul, la réservation et la lecture du solde. Les autres évolutions de la fonction et la migration mep_publication_safety_and_cleanup restent à mettre en service avec le Worker et son secret de nettoyage.

## Rétention de la géométrie en production

La fonction mep-share v25 publie les maquettes pour 90 jours et la migration 20261210145248 prolonge les révisions encore actives. Le quota exclut les révisions arrivées à expiration à leur échéance. Le job Supabase Cron mep-expiry-hourly retire les objets expirés à la minute 15 de chaque heure via une action authentifiée par un secret dédié en Vault. Le futur déclencheur du Worker reste réservé aux envois abandonnés et au nettoyage des données collaboratives arrivées à leur propre échéance.
