# Remerciements Ko-fi de BIMaestro

Le site fonctionne hors ligne avec une mention de déconnexion du registre. Sur HTTP(S), il lit uniquement GET /api/soutiens au chargement. Sans serveur, une mention d’indisponibilité remplace la liste. Une panne du registre ne bloque pas Ko-fi.

## Mise en service

1. Créer une base D1 Cloudflare dédiée et renseigner son identifiant à la place du repère dans wrangler.jsonc. Appliquer schema.sql à cette base. Le serveur et le dossier prototypes/soutien sont servis sur la même origine. Le fichier .assetsignore exclut les documents et captures.
2. Dans [les réglages Ko-fi](https://ko-fi.com/manage/webhooks), récupérer le jeton de vérification. Créer le secret KOFI_TOKEN dans le Worker via le tableau de bord Cloudflare. Ne jamais le placer dans le HTML, Git ou un message. Vérifier la devise, les montants proposés et l’option mensuelle sur le compte.
3. Déployer le Worker avec ses ressources statiques sur le domaine choisi. Donner à Ko-fi l’adresse HTTPS de ce domaine suivie de /api/kofi. Tester d’abord sur une base d’essai, avec un pseudo fictif. Vérifier le format réel des champs, la longueur du corps transmise par Cloudflare et le retour HTTP 200. Le serveur attend un formulaire URL-encodé, un champ data JSON et un corps de 32 Kio au plus.
4. Confirmer le parcours pour un paiement ponctuel et une souscription avant de modifier le lien du plugin. Une notification sans la phrase exacte est acceptée et ignorée. L’activation n’importe pas les anciens paiements.

## Données et retrait

Seuls les événements Donation ou Subscription publics avec la phrase dédiée sont admis. Le jeton est vérifié côté serveur. Les notifications contiennent des données de paiement. Ne pas journaliser le corps des requêtes. Le code conserve seulement le pseudo, sa clé normalisée, la date d’accord et l’état de publication. Les noms de paiement, e-mails, montants et messages bruts ne sont pas enregistrés. La liste ne suit pas l’état de l’abonnement. Deux personnes choisissant le même pseudo partagent une entrée.

Sur demande via Ko-fi, vérifier la demande auprès du soutien et masquer le pseudo avec une requête paramétrée `UPDATE credits SET visible = 0 WHERE key = ?` en utilisant sa clé normalisée en minuscules. Cette mise en retrait empêche les réapparitions automatiques. Une suppression définitive est possible avec `DELETE FROM credits WHERE key = ?` mais ne bloque pas une nouvelle livraison. Définir avant publication le contact, la durée de conservation et la procédure de modération. Les pseudos sont déclaratifs et ne prouvent pas une identité.

## Contrôle local

Exécuter worker.test.mjs avec Node 22.18 ou ultérieur. Les tests emploient SQLite en mémoire et des requêtes simulées. Ils couvrent le jeton erroné, l’absence d’accord, les messages privés, les saisies invalides, les doublons, les abonnements, le masquage et le contenu du JSON public. Aucune dépendance de production à installer dans la page.

[Documentation du webhook Ko-fi](https://help.ko-fi.com/hc/en-us/articles/360004162298-Does-Ko-fi-have-an-API-or-webhook)
