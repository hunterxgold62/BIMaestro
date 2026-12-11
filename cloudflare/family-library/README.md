# Bibliothèque communautaire Famille IA

## Renouvellement Cloudflare du quota partagé

- Worker de production `bimaestro-family-library`, déclencheur quotidien à 09:20 UTC. Jusqu'au 19, la cible est le 27 du mois en cours. À partir du 20, la cible est le 27 du mois suivant. Une échéance plus lointaine reste valable.
- La variable secrète `QUOTA_ANALYTICS_TOKEN` contient un jeton propriétaire du compte, limité à `Account Analytics Read`. Le Worker lit les statistiques de R2, D1 et Workers et les compare aux marges de la politique. Il utilise sa liaison D1 existante pour une mise à jour conditionnelle de `verified_until`.
- Les compteurs cumulatifs ne sont pas recalés et les limites restent à 100 Go pour le stockage partagé et 80 % pour les autres compteurs. Le contrôle échoue si les mesures sont absentes ou si la marge est insuffisante. Rechercher `quota_renewal_current`, `quota_renewal_renewed` et `quota_renewal_failed` dans les journaux du Worker.
- Le déclencheur et le raccordement des statistiques se vérifient dans Cloudflare. Les tests SQLite couvrent la prolongation conditionnelle et la conservation des réservations, y compris si une écriture concurrente fait changer la marge disponible.

## Quota commun installé le 23 novembre 2026

- Deux Workers déployés progressivement, sans mise en maintenance : maquettes `87b16697-f2a8-4587-90a6-65c6a1c36652`, bibliothèque `1dd12a44-e0ab-4025-95c5-94257b6c4198`. Leurs bindings CATALOG pointent sur la même base D1 ; QUOTA_ENABLED et LIBRARY_ENABLED sont confirmés à true après propagation.
- Migration additive 0007 appliquée ; quota_policy.scope=account, enabled=1, threshold_percent=80. Échéance conservée : **2026-12-27T00:00:00.000Z**. Aucun compteur diminué, aucun plafond augmenté, aucun abonnement ou Cron Trigger ajouté.
- Rapprochement Analytics à 13:40 UTC : trois buckets, stockage conservateur 187 255 008 octets (somme des maxima de charge utile et métadonnées sur 31 jours), 387 opérations A et 1 628 B sur cette fenêtre ; 352 invocations Workers, 70 lectures D1 et 2 écritures sur 48 heures ; une seule base D1 de 49 152 octets. Ces fenêtres dépassent volontairement les périodes quotidiennes et le cycle mensuel actuel.
- Les observations globales ont été **ajoutées** aux réserves historiques, avec marges supplémentaires pour l'administration : cela double compte volontairement certains usages. Après rapprochement : R2 octets=224862745, A=554, B=3862, requêtes=3326, lectures D1=739910, écritures D1=46050, octets D1=835584. Preuves locales : output/account-quota-audit-2026-11-23.json et output/quota-staging/baseline-record.json. Les réserves d'écritures représentent 46,05 % du quota de référence, sous la fermeture à 80 %.
- L'API abonnements et l'inventaire R2 répondent 403 avec la session limitée ; ces permissions n'ont pas été élargies. L'inventaire des trois buckets et le forfait Workers Free actif ont été confirmés dans le tableau de bord connecté le même jour. R2 Paid reste l'abonnement existant à l'usage, avec montant facturable affiché nul ; aucun changement de plan.
- Les tarifs officiels R2/D1/Workers ci-dessous ont été relus le 23 novembre et restent compatibles avec les plafonds codés. Le quota commun protège les accès R2 des deux Workers, y compris téléchargements, téléversements, HEAD et LIST ; les accès directs administratifs ou futurs services restent à rapprocher lors de chaque contrôle mensuel.
- **34 tests Node/SQLite réussis**, dont concurrence réelle de huit connexions entre familles et maquettes, derniers budgets partagés, refus avant R2, erreurs et corps invalides sans remboursement. Après déploiement : catalogue HTTP 200, 26 familles Revit 2025 ; réservation observée +1 requête, +256 lectures, +1 écriture. Bindings et politique relus en production. Aucun nouveau téléversement ni téléchargement de maquette authentifié effectué pendant ce contrôle.
- Exploitation : account-audit.mjs est en lecture seule ; account-maintenance.mjs migrate est idempotent et seed refuse toute répétition après scope=account. Ne pas relancer seed ni utiliser les modes pause/resume sans demande explicite de maintenance. Les sauvegardes des anciennes sources sont conservées dans output/quota-staging/.

## Contrôle mensuel du 20 novembre 2026

- Contrôle effectué dans le tableau de bord Cloudflare connecté, sans PowerShell et sans nouveau jeton. Les accès directs Node/Wrangler restent bloqués par la résolution DNS ; le navigateur permet néanmoins le contrôle et la mise à jour D1.
- Forfait Workers Free actif confirmé dans les abonnements ; R2 Paid est l'abonnement de stockage existant, avec consommation facturable affichée à 0 USD. Aucun abonnement modifié.
- Inventaire : deux Workers, une seule base D1 et trois buckets R2. Workers : 828 invocations sur les dernières 24 heures (796 maquette, 32 bibliothèque), zéro erreur sur l'accueil du compte. D1 : 49,15 kB stockés ; l'aperçu des dernières 24 heures indique 281 lignes lues et 18 écrites (les graphiques peuvent présenter un décalage de rafraîchissement).
- R2 : 135,34 MB stockés actuellement (familles 29,13 MB, maquettes 89,58 MB, maquettes-test 16,63 MB). Facturation novembre : 0,13 GB-month, 16 opérations A et 711 B, 0 USD. L'aperçu R2 du cycle du 20 novembre au 20 décembre indique séparément 191 opérations A et 514 B ; ces périodes et sources ne sont pas assimilées.
- Compteurs conservateurs avant renouvellement : r2_bytes=37607737 ; r2_a=67 ; r2_b=2058 ; worker_requests=2782 ; d1_reads=712192 ; d1_writes=44512 ; d1_bytes=720896. Tous sous le seuil de 80 % ; le compteur le plus élevé est d1_writes à 44,512 % du quota de référence.
- Tarifs et limites officiels R2, D1 et Workers revérifiés le 20 novembre : les allocations utilisées par la politique restent compatibles. Les observations du tableau de bord ne constituent pas un plafond global de facturation et ne garantissent pas l'usage futur des autres services.
- Mise à jour conditionnelle en production de la seule colonne verified_until : ancienne valeur 2026-11-27T00:00:00.000Z, nouvelle valeur **2026-12-27T00:00:00.000Z**. Condition atomique sur enabled=1, threshold_percent=80, ancienne date, types et plafonds des compteurs, avec marge pour une requête de catalogue supplémentaire. Aucun compteur remis à zéro, aucun plafond modifié.
- Relecture D1 : enabled=1, threshold_percent=80 et nouvelle échéance confirmés. Catalogue public vérifié dans le navigateur après mise à jour : réponse JSON exploitable, 26 familles compatibles Revit 2025, nextCursor=null. Aucun téléchargement de fichier effectué pendant ce contrôle.
- Prochain contrôle prévu le 20 décembre ; validation jusqu'au 27 décembre 2026 à 00:00 UTC (01:00 à Paris). La section du 27 octobre ci-dessous est l'historique de l'intervention précédente.

## Intervention du 27 octobre 2026

- Incident confirmé en production : `GET /v1/families` répondait HTTP 429 `quota_exceeded`. La cause était `quota_policy.verified_until = 2026-10-20T00:00:00.000Z`, expiré ; aucun compteur de la bibliothèque n'avait atteint son plafond.
- Compteurs avant intervention : 36 858 028 octets R2 réservés, 65 opérations A, 1 481 opérations B, 1 999 requêtes, 511 744 lectures D1, 31 984 écritures D1 et 704 512 octets D1 réservés. Les 29 familles étaient présentes et `ready` ; taille réelle D1 : 49 152 octets.
- Rapprochement du compte par l'API Analytics : trois buckets R2, maximum récent cumulé de 124 779 642 octets ; depuis le 1er octobre, 29 PutObject, 29 HeadObject, 2 DeleteObjects et 1 761 GetObject. Du 26 octobre à 00:00 au 27 octobre à 13:00 UTC : 38 requêtes Workers, zéro erreur. D1 depuis le 26 octobre : 123 lignes lues, zéro écriture avant intervention. Les métriques Analytics sont une observation, pas un plafond de facturation.
- Tarifs gratuits revérifiés dans les documentations officielles Workers, D1 et R2 ci-dessous. L'accès OAuth aux abonnements est refusé (HTTP 403) : aucun changement d'abonnement effectué et le plan Free n'a pas pu être reconfirmé par cette API.
- Correction en production : seule l'échéance a été renouvelée au **27 novembre 2026 à 00:00 UTC** (01:00 à Paris), par mise à jour conditionnelle sur l'ancienne échéance et sur les compteurs sous leurs plafonds. Aucun compteur remis à zéro, aucun seuil relevé.
- Vérification publique après correction : catalogue HTTP 200, 25 familles compatibles Revit 2025 ; téléchargement RFA HTTP 200 (1 093 632 octets), taille et SHA-256 conformes ; aperçu PNG HTTP 200 (62 180 octets). Ces lectures de contrôle consomment normalement leurs réservations et le téléchargement incrémente son compteur.
- Le prochain renouvellement exige un nouveau rapprochement du compte. Choix final de l'utilisateur : conserver le blocage à 80 % et la validation mensuelle via Codex, sans contrôle autonome sur Cloudflare. Le suivi « Contrôle bibliothèque BIMaestro », identifiant `contr-le-biblioth-que-bimaestro`, est actif dans ce chat le **20 de chaque mois à 09:00 Europe/Paris**. Il vérifie les usages de tout le compte et les tarifs, puis prolonge la validation jusqu'au **27 du mois suivant à 00:00 UTC** uniquement si les marges de sécurité le permettent, sans raccourcir une échéance existante plus lointaine. Cela laisse une semaine après le contrôle suivant, même pour les mois de 31 jours. Aucun compteur ni plafond n'est modifié. Il signale les renouvellements, les anomalies et les interventions nécessaires ; les contrôles inchangés restent silencieux. Ce suivi dépend de l'exécution de l'application Codex et de l'accès Cloudflare existant ; aucun Cron Trigger ni nouveau jeton n'a été déployé.

## État au 20 septembre 2026

- Service déployé : https://bimaestro-family-library.bimaestro-community.workers.dev
- R2 `bimaestro-families`, Standard, WEUR, accès public direct désactivé.
- D1 `bimaestro-family-catalog` : `1918916c-c5cb-4165-8db2-0532291d859c`.
- Workers Free confirmé par capture utilisateur ; aucun abonnement ajouté.
- Aucun dialogue automatique après création : partage manuel depuis Famille IA ou le bouton indépendant « Bibliothèque commune ».
- Tout RFA compatible peut être proposé, avec choix personnelle/IA et inspection de sa version enregistrée. Interface WPF avec catégories, cartes, fiche et « Mes publications ».
- SHA-256 vérifié avant chargement, cache local réutilisé, 20 000 000 octets maximum par fichier, aucun retry automatique.
- Les nouvelles publications extraient automatiquement l’aperçu Revit et l’envoient en PNG séparément du RFA (1 Mo maximum). Les cartes et la fiche détaillée l’affichent ; les anciennes publications restent compatibles avec un emplacement neutre tant qu’elles n’ont pas été republiées par leur propriétaire.
- Compatibilité : un client Revit 2025 voit les familles 2023, 2024 et 2025 ; les versions ultérieures sont exclues. Le paramètre API `revitVersion` est un maximum inclusif, avec minimum 2023.
- Chaque fiche expose `downloadCount`, affiché dans la fenêtre WPF. Incrément atomique lors de la remise d'un fichier par le serveur ; ce n'est ni un nombre d'utilisateurs uniques ni une confirmation de transfert entièrement reçu. Le cache local ne l'incrémente pas. Les compteurs commencent à zéro à l'installation de la migration ; les anciens téléchargements ne sont pas reconstitués.
- Compilation Debug et Release2024 réussie. Interface native Revit non exercée pendant cette session.

## Propriété et retrait

Identité locale aléatoire de 256 bits par endpoint, protégée par DPAPI dans le profil Windows et conservée avant publication. Seul son SHA-256 est stocké côté serveur, jamais exposé au catalogue. La perte de cette identité ou un changement d'ordinateur empêche de retrouver automatiquement les droits de retrait.

`X-Owner-Token` identifie le propriétaire ; `X-Family-Origin` vaut `personal` ou `ai`. Le catalogue expose `origin` et `isOwner`, avec filtres `origin` et `mine=1`. Un doublon ne transfère jamais la propriété. Les anciennes publications restent sans propriétaire, d'origine inconnue ; leur retrait nécessite une intervention administrative.

`DELETE /v1/families/{id}` retire uniquement une publication possédée par cette identité : fiche masquée et nouveaux téléchargements bloqués. Les copies déjà téléchargées et transferts commencés restent disponibles. Le fichier reste privé dans R2, sans remboursement des compteurs. Le retrait reste soumis aux quotas.

La migration `migrations/0004_family_previews.sql` doit être appliquée une seule fois avant le Worker avec miniatures. La suite locale compte 21 tests Node/SQLite, couvrant notamment propriété, doublons, retrait, recherche, contrôle PNG et droits d’ajout d’un aperçu.

## Garde-fous

Budget demandé : **0 EUR**. Refuser une opération avant de dépasser **80 %** du quota gratuit. Une indisponibilité est préférable à un dépassement.

`quota.js` réserve atomiquement les coûts dans D1 avant tout accès R2. Les envois simultanés et en cours sont comptés. Les réservations restent comptées après un échec, un doublon ou un crash. Les plafonds sont également bornés par les constantes du code.

| Compteur | Plafond à 80 % |
|---|---:|
| R2 fichiers | 8 000 000 000 octets |
| R2 classe A | 800 000 opérations |
| R2 classe B | 8 000 000 opérations |
| Requêtes métier admises | 80 000 |
| Budget conservateur D1 lectures | 4 000 000 lignes |
| Budget conservateur D1 écritures | 80 000 lignes |
| Budget conservateur D1 de cette base | 400 000 000 octets |

**Tous les compteurs sont cumulatifs, sans remise à zéro automatique**, même pour les quotas fournisseur quotidiens ou mensuels. Depuis le 23 novembre, la bibliothèque réserve 256 lectures D1 par requête et les écritures selon le parcours : 1 pour catalogue/versions/aperçu téléchargé, 2 pour téléchargement RFA/modification/retrait/aperçu envoyé, 16 pour dépôt de famille. Les maquettes réservent 16 lectures et 1 écriture D1 par opération. Ce sont des coûts bornés par le code, sans multiplicateur arbitraire x5. Les anciennes réservations x16 restent acquises. Le stockage D1 réserve 16 Ko par tentative de dépôt de famille et 64 Ko initiaux. Chaque objet R2 envoyé réserve aussi 4 096 octets pour sa clé et ses métadonnées ; les marqueurs des maquettes sont comptés séparément. Ces budgets conservateurs ne sont pas les métriques de facturation réelles.

Les sources effectives sont `quota_policy` et `quota_state`, communs aux deux Workers. `library_configuration.budget_policy` est un historique descriptif. L'ouverture nécessite le flag du service à true, `scope=account`, `enabled=1` et une vérification non expirée. Le rapprochement du 23 novembre couvre trois buckets, une base D1 et deux Workers ; toute nouvelle ressource impose un réexamen.

La vérification expire le **27 décembre 2026 à 00:00 UTC** après renouvellement du 20 novembre décrit ci-dessus : le service se fermera sans renouvellement après contrôle du compte et des tarifs. Le suivi Codex décrit ci-dessus doit examiner le renouvellement le 20 décembre. Ne jamais remettre les compteurs à zéro ou reporter l'échéance sans rapprocher l'usage réel de tout le compte.

## Tests

21 tests Node/SQLite réussis : chaque compteur à 1 % et 80 %, huit connexions SQLite concurrentes, absence d'accès R2 après refus, flux trop grand/tronqué ou bloqué (délai de 90 secondes), politique invalide/expirée, crash, doublons, compatibilité des versions, miniatures et comptage des téléchargements concurrents.

Test réel Cloudflare :
1. Seuil temporaire 1 %, ajout d'une réservation **fictive** de 100 000 000 octets.
2. Dépôt tenté de 446 464 octets : **HTTP 429 quota_exceeded**, zéro famille ajoutée, zéro écriture R2 réservée.
3. Retrait du seul delta fictif, préservation des autres compteurs, retour à 80 %.
4. Dépôt réel de la fixture native Revit 2024 « BIMaestro - Famille de test » : **HTTP 201**.
5. Catalogue puis téléchargement HTTP 200, octets identiques et SHA-256 vérifié.

SHA-256 : `cea870d747ea2d132773c816355891a119e0413dd40e810c0cfba05f318834ae`.
Volume réellement stocké : **446 464 octets**, une écriture et une lecture R2 pour cet aller-retour. Les 100 Mo n'ont jamais été téléversés.

Commande locale : `node --test cloudflare/family-library/test/*.test.js` (Node 22.18+, SQLite intégré).

## Exploitation

Le schéma est additif. L’adresse publique `workers.dev` est activée dans `wrangler.jsonc`, tandis que l’accès métier reste contrôlé par `LIBRARY_ENABLED` et par le verrou D1. `build-api-deployment.mjs --enabled` produit une requête MCP Cloudflare multipart sans credentials ; il n'envoie rien lui-même.

Installation existante : vérifier `PRAGMA table_info(shared_families)`, appliquer les migrations manquantes dans l’ordre et notamment `migrations/0004_family_previews.sql` avant le déploiement du Worker. Le schéma neuf contient déjà toutes les colonnes.

Fermeture immédiate : `UPDATE quota_policy SET enabled=0 WHERE id=1;`. Pour couper aussi les lectures D1, redéployer avec `LIBRARY_ENABLED=false` ou désactiver workers.dev.

`live-test.mjs blocked` attend un refus ; `live-test.mjs roundtrip` transmet uniquement la fixture native dont le chemin est fixé, la recherche puis contrôle son téléchargement. Ces commandes font de vrais accès réseau. Le test blocked ne prépare pas le faux compteur : effectuer cette préparation en fenêtre contrôlée et retirer uniquement le delta fictif ensuite.

## Limites de la garantie

- Aucun plafond global natif Cloudflare à 0 EUR n'a été vérifié. Les alertes de budget ne coupent pas la facturation.
- Les requêtes refusées consomment encore Workers et parfois D1. Le code déjà invoqué ne peut empêcher leur arrivée à 80 %. Workers/D1 doivent rester sur Free pour leur arrêt natif.
- Autres applications, accès d'administration, changements manuels et tarifs échappent aux compteurs de la bibliothèque. Toute nouvelle ressource nécessite un réexamen des quotas partagés ; ces garde-fous ne garantissent pas la facture entière du compte.
- Le serveur vérifie taille, signature du conteneur et intégrité, mais ne lance pas Revit pour vérifier la géométrie. Aucun statut « validé » n'est attribué automatiquement.
- Les lignes pending après échec restent conservées pour investigation, sans réécriture automatique.

Sources : [R2](https://developers.cloudflare.com/r2/pricing/), [Workers](https://developers.cloudflare.com/workers/platform/limits/), [D1 tarifs](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limites](https://developers.cloudflare.com/d1/platform/limits/), [facturation](https://developers.cloudflare.com/billing/understand/usage-based-billing/).
