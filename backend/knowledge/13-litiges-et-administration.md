# Litiges, administration et journal d'audit

## Signaler un litige (artisane)
Dans le menu, « Litiges » permet de signaler un problème sur une de ses commandes. On choisit la commande, un motif (qualité, quantité, retard, paiement ou autre) et on décrit le problème en au moins 10 caractères. Le financeur est prévenu par une notification. Le litige reste « ouvert » jusqu'à sa décision ; sa réponse s'affiche sous le litige et une notification prévient l'artisane.

## Traiter un litige (financeur)
Le financeur voit tous les litiges dans « Litiges », les ouverts en premier. Il peut aussi en signaler un sur une commande. Il clôture chaque litige en le marquant « résolu » ou « rejeté », avec une explication obligatoire. Un litige clôturé ne peut pas être rouvert ni modifié. L'assistant IA ne tranche jamais un litige : il oriente vers le financeur ou un conseiller.

## Les litiges dans le passeport
Le passeport de fiabilité compte les litiges signalés sur les commandes, ouverts et clôturés. Un litige n'est pas une condamnation : il montre qu'un problème a été signalé et comment il a été traité. Les litiges ne modifient pas automatiquement le score acheteur ni les montants.

## L'administrateur
L'administrateur gère les rôles depuis « Utilisateurs » : il peut donner ou retirer le rôle financeur à un compte, sans passer par la base de données. Il ne peut pas modifier son propre rôle ni celui d'un autre administrateur. Le rôle administrateur ne se donne jamais depuis l'interface : il s'attribue en console avec « npm run admin:grant -- adresse@exemple.com », sur un compte déjà créé.

## Le journal d'audit
Le « Journal d'audit », réservé à l'administrateur, trace qui a fait quelle action sensible, quand, et sur quelle commande : création de compte, connexion et échec de connexion, nouvelle commande, offre acceptée, liens boutique et QR fournisseur, confirmations de la boutique et du fournisseur, dépôt de preuve, approbation du dossier, décisions sur les preuves, litiges et changements de rôle. On peut filtrer par type d'action ou par référence de commande. Les mots de passe et jetons ne sont jamais enregistrés. Une panne du journal ne bloque pas l'action de l'utilisateur.
