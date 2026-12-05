# Scores, nombre de lots et plafonds

## Les deux scores
- Le score de livraison répond à la question : Baya tiendra-t-elle le délai ? Il décide du nombre de lots et du plafond de financement.
- Le score de l'acheteur répond à la question : la boutique paiera-t-elle à l'échéance ? Il décide du taux d'arboun et de la prime d'assurance.
Ce sont deux régressions logistiques entraînées sur des données synthétiques (prototype). Leurs explications affichent les facteurs qui ont le plus pesé. Les scores sont des aides à la décision : le financeur décide seul.

## Artisane sans historique : le score plancher 65
Une artisane sans historique de livraison n'est pas notée par le modèle : elle reçoit un score plancher de 65, qui ouvre un financement en 4 lots et plafonné. L'absence d'historique ne doit pas pénaliser une nouvelle artisane ; seuls les signaux négatifs observés (incident, document incohérent, commande abandonnée) font baisser le score.
Pour la commande de démonstration : score de livraison 65 (plancher), score acheteur de la boutique Maison Yasmine Déco élevé (environ 80 ou plus), donc 4 lots et arboun 10 %.

## Passer de 4 lots à 2 lots
Deux livraisons à temps et un score de livraison d'au moins 80 ouvrent le passage à 2 lots, avec des versements de 1 500 DT de matières et 300 DT de rémunération par lot. Aucune hausse n'est automatique : elle suppose l'historique et l'approbation du financeur.

## Règles de décision (la première qui s'applique l'emporte)
1. Document incohérent non résolu ou données essentielles invalides : dossier bloqué, à corriger.
2. Score de livraison < 50, score acheteur < 50 ou plafond dépassé : non éligible, motif et conseil affichés.
3. Score de livraison 50 à 64 : 4 lots, matières payées en deux tranches de 375 DT.
4. Score ≥ 80, au moins 2 livraisons à temps et montant comparable déjà honoré : 2 lots.
5. Autres scores ≥ 65, dont première commande de ce montant : 4 lots.
L'éligibilité ne vaut pas approbation : l'institution décide ensuite.

## Plafonds d'exposition
Le plafond retenu est le plus bas des deux côtés : plafond = min(plafond artisane, plafond acheteur).
Côté artisane : nouvelle sans historique 3 600 DT ; au moins 1 livraison honorée 6 000 DT ; au moins 2 livraisons à temps et score ≥ 80 : 12 000 DT ; signal négatif ou score < 50 : 0.
Côté acheteur : nouveau, inconnu ou score 50–64 : 1 500 DT ; connu avec score ≥ 65 : 6 000 DT ; score ≥ 80 : 12 000 DT ; score < 50 : 0.
Exemple Baya : min(3 600 ; 6 000) = 3 600 DT. Deux parties nouvelles : 1 500 DT, ce qui borne la commande à environ 1 800 DT.
