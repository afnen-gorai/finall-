# Pitch Arboun (3–5 min)

## Problème — 30 s
Les artisanes peuvent recevoir une commande sans disposer de la trésorerie nécessaire pour acheter les matières. Un crédit classique peut être difficile d’accès lorsque l’activité et les commandes ne sont pas encore documentées.

## Solution et démonstration — 2 min
Arboun relie un bon de commande vérifié, l’arboun bloqué par la boutique et des preuves de production examinées par un financeur. Le moteur calcule une offre à partir du montant, du coût des matières, des scores, de l’historique et du plafond des deux parties ; l’offre est versionnée et figée à l’acceptation.

Dans le profil Baya, le score acheteur de Maison Yasmine Déco est 88 et le score livraison de Baya démarre au plancher 65. L’offre de référence produit quatre lots et conserve les montants de démonstration : arboun 450 DT, coût de financement 225 DT, rémunération brute totale 1 275 DT, solde 675 DT et reste acheteur 4 050 DT. Un second profil, avec trois livraisons à temps et un score livraison d’au moins 80, illustre le financement en deux lots.

Les trois conditions restent obligatoires avant le premier versement : acceptation de l’offre, arboun bloqué et approbation du financeur. Les preuves peuvent être déposées par lot, avec une preuve de mi-lot quand les matières sont fractionnées. Un litige ouvert suspend les nouveaux versements et renvoie le dossier en revue humaine. Tous les paiements du prototype sont simulés.

## Impact mesurable — 30 s
Le prototype suit l’exposition réelle à partir du registre des paiements, distingue les offres et les tranches par lot, et conserve les preuves ainsi que les décisions. Le passeport présente des faits observés sur les commandes ; il ne constitue ni une note de solvabilité ni une garantie de financement.

## Architecture technique — 30 s
Le frontend est en React avec Vite ; l’API métier est en Node.js et Express, avec MySQL. Les scores acheteur et livraison sont deux régressions logistiques entraînées et exécutées en JavaScript. L’assistant utilise Qwen via Ollama local et un RAG lexical BM25 ; Gemini traduit les questions arabes avant la recherche quand il est configuré, et le repli conserve les sources vérifiées si un service IA échoue.

## Limites des modèles — réponse prête
« Les modèles ont été entraînés sur des données synthétiques générées par l’équipe. Un ROC-AUC proche de 0,95 signifie surtout qu’ils retrouvent les règles du générateur ; ce n’est pas une preuve de performance prédictive réelle. Les coefficients et les seuils devront être réappris et évalués sur les données du pilote, et la décision reste humaine. »

Sur la partition de test synthétique de 200 exemples, au seuil 0,5, l’exactitude est de 88,5 % pour le modèle acheteur (177/200) et de 87,0 % pour le modèle livraison (174/200). Les ROC-AUC exportés sont respectivement 0,954 et 0,948. **Données synthétiques, prototype.**

## Suite — 30 s
La suite est de tester le parcours avec une institution financière et des artisanes pilotes, de vérifier les règles et les montants sur des données consenties, puis de réentraîner les scores avant toute utilisation décisionnelle réelle.
