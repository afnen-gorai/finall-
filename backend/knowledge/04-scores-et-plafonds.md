# Scores, nombre de lots et plafonds

## Les deux scores
- Le score de livraison répond à la question : l'artisane tiendra-t-elle le délai ? Il contribue au nombre de lots et au plafond de financement.
- Le score de l'acheteur répond à la question : la boutique paiera-t-elle à l'échéance ? Il détermine le taux d'arboun et la prime d'assurance.
Ce sont deux régressions logistiques implémentées en JavaScript et entraînées sur 1 000 données synthétiques (graine 42). Sur 200 exemples de test, l'exactitude est de 88,5 % pour l'acheteur et 87,0 % pour la livraison ; les ROC-AUC exportés sont 0,954 et 0,948. Données synthétiques, prototype : les métriques reflètent les règles du générateur, pas une capacité prédictive réelle. Les explications sont indicatives ; le financeur décide seul.

## Artisane sans historique : le score plancher 65
Une artisane sans historique de livraison n'est pas notée par le modèle : le plancher 65 est appliqué. L'absence d'historique ne doit pas être présentée comme une prédiction observée.
Pour `ARB-BAYA-001`, la boutique Maison Yasmine Déco (6 ans, 14 commandes honorées, zéro retard) obtient un score acheteur de 88. Le score livraison de Baya est le plancher 65 ; l'offre de référence utilise quatre lots et le barème acheteur d'au moins 80 donne un arboun de 10 % et une prime de 2 %.

## Passer de 4 lots à 2 lots
Un score de livraison d'au moins 80, au moins deux livraisons à temps et une commande comparable déjà honorée ouvrent le passage à 2 lots. Pour le profil de démonstration `ARB-BAYA-002`, chaque lot comprend 1 500 DT de matières et 300 DT de rémunération ; les montants proviennent de son offre, ils ne sont pas une règle universelle. Aucune hausse n'est automatique : l'offre doit être acceptée puis approuvée par le financeur.

## Règles de décision (la première qui s'applique l'emporte)
1. Document incohérent non résolu ou données essentielles invalides : dossier bloqué, à corriger.
2. Score de livraison < 50, score acheteur < 50 ou plafond dépassé : non éligible, motif et conseil affichés.
3. Score de livraison 50 à 64 : 4 lots, matières par lot payées en deux tranches égales (375 DT chacune pour le profil Baya).
4. Score ≥ 80, au moins 2 livraisons à temps et commande comparable déjà honorée : 2 lots.
5. Autres scores ≥ 65, dont première commande de ce montant : 4 lots.
L'éligibilité ne vaut pas approbation : l'institution décide ensuite.

## Plafonds d'exposition
Le plafond retenu est le plus bas des deux côtés : plafond = min(plafond artisane, plafond acheteur).
Côté artisane : nouvelle sans historique 3 600 DT ; au moins 1 livraison honorée 6 000 DT ; au moins 2 livraisons à temps et score ≥ 80 : 12 000 DT ; signal négatif ou score < 50 : 0.
Côté acheteur : nouveau, inconnu ou score 50–64 : 1 500 DT ; connu avec score ≥ 65 : 6 000 DT ; score ≥ 80 : 12 000 DT ; score < 50 : 0.
Exemple Baya : min(3 600 ; 12 000) = 3 600 DT. Deux parties nouvelles ont un plafond de 1 500 DT ; le besoin de matières plus rémunération qui dépasse ce montant est refusé.
