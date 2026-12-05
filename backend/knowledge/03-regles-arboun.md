# Règles de l'arboun et conditions de démarrage

## Les trois conditions du démarrage
Aucun versement ne part tant que les trois conditions ne sont pas réunies :
1. L'artisane accepte la version calculée de l'offre dans le détail de sa commande (« Mes commandes »).
2. La boutique bloque l'arboun calculé via son lien.
3. Le financeur approuve le dossier dans son espace « Dossiers et preuves ».
Le backend refuse tout déblocage si une condition manque. L'arboun seul ne déclenche aucun versement : la décision de financement reste humaine et institutionnelle.
L'offre est calculée en millimes, versionnée, et figée à l'acceptation. Toute révision nécessite une nouvelle acceptation.

## Les règles de l'arboun
- La boutique livrée paie le reste calculé : l'arboun est déduit de sa facture.
- Les conditions de perte ou de remboursement de l'arboun relèvent du contrat de la commande.
Pour `ARB-BAYA-001`, l'arboun est de 450 DT sur 4 500 DT et le reste acheteur de 4 050 DT ; ces valeurs sont propres à cette offre.

## Taux d'arboun selon le score de l'acheteur
- Score acheteur ≥ 80 : arboun 10 %, prime d'assurance 2 %.
- Score acheteur 65 à 79 : arboun 15 %, prime 2,5 %.
- Score acheteur 50 à 64 : arboun 20 %, prime 3 %.
- Score acheteur < 50 : pas de financement.

## Le lien boutique
L'artisane génère un lien d'arboun à partager avec la boutique depuis le détail de sa commande. La boutique l'ouvre sans compte, voit le récapitulatif et confirme le blocage de l'arboun. Le lien est à usage unique, expire après 24 heures et peut être révoqué ; créer un nouveau lien révoque les précédents.
Après la validation du nombre de lots prévu par l'offre, l'artisane génère un lien de réception distinct : la boutique l'utilise pour confirmer la réception de la commande.
