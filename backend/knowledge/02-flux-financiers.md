# Flux financiers, coût et montants

## Exemple chiffré : commande Baya (4 500 DT)
Ces montants illustrent l'offre calculée de `ARB-BAYA-001` ; une autre commande reçoit ses propres montants et son propre nombre de lots.
- Confirmation : la boutique bloque 450 DT d'arboun dans le séquestre du wallet. Exposition de l'institution : 0 DT.
- Démarrage (offre acceptée + arboun bloqué + approbation) : l'institution verse 750 DT au fournisseur pour le lot 1. Exposition : 750 DT.
- Lot 1 prouvé : 150 DT à Baya + 750 DT au fournisseur (lot 2). Exposition : 1 650 DT.
- Lot 2 prouvé : 150 DT à Baya + 750 DT au fournisseur (lot 3). Exposition : 2 550 DT.
- Lot 3 prouvé : 150 DT à Baya + 750 DT au fournisseur (lot 4). Exposition : 3 450 DT.
- Lot 4 prouvé : 150 DT à Baya. Exposition : 3 600 DT.
- Livraison confirmée : l'institution verse le solde de 675 DT à Baya (exposition 4 275 DT) et le séquestre libère l'arboun de 450 DT vers l'institution (exposition 3 825 DT).
- 45 jours après : la boutique paie 4 050 DT à l'institution. Le dossier est soldé.

## Combien gagne Baya ?
Baya reçoit 600 DT pendant la production (4 lots × 150 DT) et 675 DT à la livraison, soit 1 275 DT au total. Ses 3 000 DT de matières sont payés directement au fournisseur.
Les 1 275 DT sont la rémunération brute calculée pour cette offre : transport, électricité, emballages et son propre travail restent à déduire.

## Combien coûte le financement ?
Le financement coûte 225 DT pour cette offre, soit 5 % de la commande : 135 DT de frais (3 %) et 90 DT de prime d'assurance (2 %). Ce coût est affiché avant l'acceptation. Rapporté à ce qui reste après achat des matières, il représente environ 15 %.
Le taux d'arboun (10 %), les frais (3 %) et la prime (2 %) sont des hypothèses de démonstration, à caler avec le partenaire financier.

## Formules de calcul
P = montant de la commande ; M = coût des matières ; A = arboun = P × taux d'arboun ; F = frais = P × (3 % + taux de prime) ; R = P − M − F (rémunération nette).
T = rémunération versée pendant la production = min(R ; 40 % × (P − M)). Solde à la livraison = R − T. Reste à payer par l'acheteur = P − A.
Pour Baya : P = 4 500, M = 3 000, F = 225, R = 1 275, T = 600, solde = 675, reste acheteur = 4 050.

## Exposition de l'institution
Exposition initiale : 750 DT au lieu de 3 000 DT, soit 75 % de moins. Exposition maximale avant livraison : 3 600 DT.
Le fractionnement abaisse l'exposition initiale et rend un échec visible dès le lot 1, mais il ne plafonne pas la perte maximale : l'institution ne récupère rien avant la livraison.
Côté institution : 4 275 DT sortis, 4 500 DT rentrés ; les 225 DT d'écart rémunèrent l'institution, l'assureur (90 DT) et la plateforme Arboun (commission d'environ 35 DT).

## Étape 3 — Quand Baya reçoit-elle son argent ?
Baya est payée en deux temps. Pendant la production : 150 DT à chaque lot validé par le financeur, soit 600 DT pour les 4 lots ; chaque versement arrive dès que la photo du lot est approuvée, sans attendre la livraison. À la livraison : 675 DT, versés quand la boutique confirme la réception de la commande. Au total : 1 275 DT bruts. L'argent des matières (750 DT par lot) ne passe pas par Baya : il est versé directement au fournisseur.
