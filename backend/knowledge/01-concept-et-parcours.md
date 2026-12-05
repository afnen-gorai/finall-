# Le concept Arboun et le parcours de Baya

## Qu'est-ce qu'Arboun ?
Arboun est une plateforme de préfinancement de commandes pour les artisanes et artisans tunisiens. Elle finance une commande en trois étapes, et chaque étape ne se débloque que sur une preuve que l'artisane a déjà entre les mains : un bon de commande, une photo de production, une livraison.
Le nom vient de « عربون » (arboun), l'acompte qui scelle une commande dans l'usage commercial tunisien.
Arboun n'est pas une banque : la plateforme ne prête pas et ne détient pas les fonds. Une institution agréée prête et porte le risque, un wallet agréé tient le séquestre, un assureur couvre l'impayé. Arboun lit les preuves, calcule les scores et explique les décisions.
Dans le prototype, tous les paiements sont simulés : aucun argent réel ne circule.

## Le problème de Baya
Baya, artisane, reçoit une commande de 100 sacs brodés pour 4 500 DT de la boutique Maison Yasmine Déco à Tunis. Il lui faut 3 000 DT de matières premières (alfa). La banque refuse pour trois raisons : revenus irréguliers, activité peu formalisée, pas de garanties. Sans financement, elle décline la commande et gagne 0 DT.
Baya n'est pas exclue parce qu'elle n'a pas d'argent : elle est exclue parce que le système ne sait pas lire ce qu'elle a déjà entre les mains.

## Étape 1 — La commande est scellée par un arboun
La boutique confirme la commande et bloque 10 % du montant, soit 450 DT, dans un séquestre tenu par le wallet. Ce blocage est l'une des trois conditions du démarrage, avec l'acceptation de l'offre par Baya et l'approbation de l'institution (le financeur). L'arboun seul ne déclenche rien.
Une fois les trois conditions réunies, 750 DT de matières pour le premier lot sont versés directement au fournisseur. L'argent des matières ne passe jamais par les mains de Baya, et la totalité des matières n'est pas avancée d'un coup.

## Étape 2 — La production est prouvée par lots
La commande de 100 sacs est découpée en 4 lots de 25 sacs. Baya photographie chaque lot terminé et dépose la photo dans l'application. Le financeur examine la photo et valide ou refuse le lot.
Chaque lot validé déclenche deux versements : 150 DT pour Baya et 750 DT au fournisseur pour les matières du lot suivant. Après le lot 4, il n'y a plus de matières à financer : seuls les 150 DT de Baya sont versés.
Le financement suit la production lot après lot ; un retard se voit dès le lot 1, pas à l'échéance.

## Étape 3 — La livraison fait naître la créance
La boutique confirme la réception d'un clic, via un lien de réception. La créance existe à ce moment : l'institution la rachète (affacturage), Baya reçoit son solde de 675 DT, la boutique paie 4 050 DT à 45 jours (4 500 DT moins l'arboun de 450 DT déjà bloqué) et l'assurance-crédit couvre l'impayé.
Chaque commande honorée s'ajoute au passeport de fiabilité de Baya.

## Les états d'un dossier
brouillon → analysée → offre acceptée → conditions réunies → production → réception à valider → livrée / solde versé → réglée.
Branches possibles : refusée, suspendue, contestée, annulée. Une transition impossible est refusée par le serveur, pas seulement masquée dans l'interface.
