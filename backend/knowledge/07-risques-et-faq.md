# Risques et questions fréquentes

## Est-ce un crédit ou de l'affacturage ?
Avant la livraison, c'est un préfinancement de commande, donc un crédit. Après la réception confirmée, la créance existe et l'institution la rachète : là, c'est de l'affacturage. Ce n'est pas un microcrédit classique : on ne demande pas de garantie matérielle à Baya, on lit ses preuves.

## Qu'est-ce qui remplace la garantie matérielle ?
Un mécanisme de réduction progressive du risque, pas une garantie : une preuve de production n'est pas un actif saisissable. L'offre calcule l'arboun, les tranches de matières, la rémunération par lot et un plafond selon les profils. Dans l'exemple Baya, l'exposition initiale est de 750 DT et la rémunération par lot de 150 DT ; d'autres offres peuvent avoir d'autres montants.

## Et si Baya ne livre pas ?
Les matières sont financées selon l'offre figée, sa rémunération n'est versée qu'après la preuve de lot approuvée, et un retard peut être visible pendant la production. Pour l'exemple Baya, l'exposition cumulée avant livraison va de 750 DT au démarrage à 3 600 DT après le quatrième lot. Le prototype ne calcule pas l'indemnisation d'assurance ni l'issue contractuelle d'un défaut de livraison.

## Et si la boutique ne paie pas ?
Le prototype ne calcule ni ne verse d'indemnité d'assurance en cas d'impayé ; les conditions de couverture doivent être confirmées avec un partenaire.

## Et si la boutique annule ?
Le prototype n'automatise pas la perte ou le remboursement de l'arboun en cas d'annulation ; cela relève d'une revue humaine et des conditions contractuelles.

## Et si le bon de commande est faux ?
Le taux d'arboun dépend du score acheteur ; pour Baya il est de 10 %. Le blocage ne prouve pas à lui seul l'authenticité du bon : la vérification d'identité des parties n'est pas implémentée dans le prototype.

## Et si la photo est truquée ?
Empreinte anti-doublon, horodatage et contrôle par le chargé de clientèle. La validation humaine reste possible à tout moment, et le contrôle final est la réception confirmée par la boutique.

## Litige sur la qualité
Le solde calculé (675 DT dans l'exemple Baya) n'est versé qu'après la réception confirmée par la boutique. Un litige ouvert suspend tout nouveau versement jusqu'à sa clôture par le financeur avec une explication.

## Lire le bon de commande (OCR)
Baya peut photographier son bon de commande : après consentement, l'IA extrait acheteur, matricule fiscal, article, quantité, prix unitaire, montant et dates. Les valeurs sont modifiables avant l'enregistrement, et la saisie manuelle reste toujours possible si la lecture échoue.
