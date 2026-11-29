# Fin d'abonnement : expiration automatique et rappels

## Ce que fait BoutikBF

| Moment | Ce qui se passe |
|---|---|
| 7 jours avant la fin | Bandeau « se termine dans N jours » dans l'application + email (J-7, J-3, J-1, jour J) |
| Jusqu'à 3 jours après la fin | Délai de grâce : l'accès reste ouvert, bandeau rouge « suspendu dans N jours » + email |
| Au-delà | La boutique repasse à Essentiel et l'accès se ferme (écran de choix de formule) + email « abonnement terminé ». **Toutes les données sont conservées.** |
| Après un paiement | Retour immédiat à la formule payée, et la nouvelle période commence à la fin de la précédente |

La date de fin est **la fin de la dernière période payée** du registre des abonnements. Elle est
calculée à la fois pour les paiements en ligne (GeniusPay) et pour les paiements saisis à la main.

## Les garde-fous

- **Sans date de fin, jamais de rétrogradation automatique.** Si tu enregistres un paiement à la main
  sans remplir « Couvre jusqu'au », la boutique ne sera ni rappelée ni arrêtée. Elle apparaît dans
  **Super admin > Abonnements** avec « Date de fin manquante ».
- Une boutique tant qu'une période payée couvre aujourd'hui n'est **jamais** rétrogradée.
- Les formules **Sur mesure** et les boutiques **suspendues** ne sont jamais touchées automatiquement.
- Un rappel n'est envoyé **qu'une fois** par étape et par période. Si le serveur a manqué des jours,
  seul le rappel le plus urgent part.
- Un rappel qui n'a pas pu partir est réessayé 3 fois, puis abandonné. Un rappel vieux de plus de
  14 jours n'est jamais envoyé.

## Mise en route

### 1. Base de données (obligatoire)
Dans Supabase > SQL Editor, copier et lancer **tout** le fichier
`supabase/APPLIQUER_EXPIRATION_ABONNEMENTS.sql` (relançable sans risque).
Ce fichier suppose que `APPLIQUER_PAIEMENTS_EN_LIGNE.sql` et le registre des abonnements existent déjà.

### 2. Tâche quotidienne (obligatoire pour l'expiration automatique)
Vercel exécute chaque jour à 7 h (UTC, comme Ouagadougou) l'adresse `/api/cron/subscriptions`,
déclarée dans `vercel.json`. Il suffit d'ajouter dans Vercel > Settings > Environment Variables :

| Variable | Valeur |
|---|---|
| `CRON_SECRET` | une longue suite de caractères au hasard (au moins 32) |

Puis redéployer. Sans `CRON_SECRET`, la tâche refuse de s'exécuter (jamais ouverte par défaut).
Le plan gratuit de Vercel autorise une exécution par jour, ce qui suffit.

### 3. Rappels par email (facultatif)
Les rappels sont aussi visibles dans l'application et dans Super admin, avec un message WhatsApp
prêt à envoyer. Pour les envoyer **par email** automatiquement :

1. Créer un compte sur https://resend.com et **vérifier ton domaine** (quelques lignes à ajouter
   chez ton fournisseur de nom de domaine). Sans domaine vérifié, Resend n'envoie qu'à toi-même.
2. Créer une clé d'API.
3. Ajouter dans Vercel : `RESEND_API_KEY` (clé `re_...`), `MAIL_FROM` (par exemple
   `BoutikBF <abonnements@ton-domaine.com>`), et si tu veux `MAIL_REPLY_TO`.
4. `SITE_URL` (adresse publique du site) sert au lien « Ouvrir BoutikBF » des emails.

## Suivre et tester

- **Super admin > Abonnements** : tous les abonnements classés par urgence, dernier rappel, bouton
  WhatsApp, et **« Lancer la vérification maintenant »** pour exécuter la tâche sans attendre 7 h.
- Pour tester : crée une boutique de test, enregistre un paiement avec « Couvre jusqu'au » dans 5 jours,
  puis lance la vérification : le bandeau apparaît chez le propriétaire (et l'email part si configuré).

## Limites connues

- Les emails partent en même temps que la tâche quotidienne (7 h). Un abonnement qui se termine
  « demain » est prévenu le matin même.
- Les rappels WhatsApp ne sont pas automatiques : WhatsApp n'autorise pas l'envoi automatique sans
  son offre professionnelle. Le message est préparé, tu l'envoies en un clic depuis Super admin.
- Un abonnement payé pour une formule, puis passé manuellement à une autre sans nouveau paiement,
  garde la date de fin du dernier paiement, quelle que soit la formule.
