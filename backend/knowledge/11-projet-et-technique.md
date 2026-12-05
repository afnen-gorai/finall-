# Le projet Arboun : hackathon, technique et démo

## Le hackathon FinAll 2026
Arboun est le projet de l'équipe pour FinAll 2026 – Finance for All, le hackathon organisé par ESPRIT Career Center et INCEPTUM du 4 au 6 décembre 2026, sur le thème de l'inclusion financière. Le pitch dure 3 à 5 minutes : le problème (30 s), la solution avec une démonstration en direct (2 min), l'impact mesurable (30 s), l'architecture technique (30 s), puis la suite et la vision (30 s).

## Pourquoi Arboun : impact et inclusion
Les artisanes tunisiennes reçoivent des commandes mais n'ont pas l'argent pour acheter les matières, et les banques demandent une garantie matérielle qu'elles n'ont pas. Arboun remplace cette garantie par des preuves que l'artisane possède déjà : un bon de commande, des photos de production, une livraison confirmée. L'arboun, un usage commercial tunisien bien connu, engage la boutique. Le financement suit la production lot par lot, ce qui limite le risque de l'institution, et chaque commande honorée construit un passeport de fiabilité qui ouvre l'accès à des financements futurs.

## Architecture technique (stack)
- Frontend : React avec Vite (port 5173).
- Backend : Node.js avec Express (API sur le port 5000, vérification sur /api/health).
- Base de données : MySQL, lancée avec Docker (docker compose).
- Sécurité : comptes avec mot de passe chiffré (bcrypt) et jeton de session JWT ; les routes vérifient le rôle et la propriété des commandes ; les liens boutique et QR sont à usage unique, expirent en 24 heures et sont stockés hachés.
- Paiements : entièrement simulés dans un registre (simulated_payments) ; aucun argent réel ne circule.
- Traçabilité : un journal d'audit (audit_logs) enregistre les actions sensibles (connexions, offres, liens, preuves, décisions du financeur, litiges, changements de rôle), sans jamais stocker de mot de passe ni de jeton.
- Rôles : entrepreneur, financeur et administrateur ; la boutique et le fournisseur agissent par liens sécurisés, sans compte.
- Preuves photo : stockées sur le serveur hors du dossier public ; seul le propriétaire ou le financeur peut les télécharger.

## L'intelligence artificielle dans Arboun
- Assistant IA : le modèle Qwen 3.5 tourne en local avec Ollama ; il répond à partir de la base de connaissances Arboun avec une recherche lexicale BM25. Les questions en arabe sont traduites par Gemini avant la recherche lorsqu'il est disponible ; sinon, les règles principales sont utilisées comme repli « sources seules ».
- Voix : la question vocale est transcrite en local par Whisper (whisper.cpp) et la réponse arabe peut être lue par Piper, en local aussi.
- Vision : l'analyse optionnelle des photos de lots et la lecture des bons de commande utilisent Gemini Flash, uniquement avec le consentement explicite de l'artisane.
- Scores : deux modèles de régression logistique implémentés en JavaScript (acheteur et livraison), entraînés sur des données synthétiques reproductibles (graine 42). Exactitude test : 88,5 % et 87,0 % ; ROC-AUC exportés : 0,954 et 0,948. Données synthétiques, prototype : ces métriques ne prouvent pas de capacité prédictive réelle et les coefficients sont à réapprendre sur le pilote.
- Aide à la revue : des règles déterministes et transparentes pour le financeur.

## La démonstration
La démo comprend `ARB-BAYA-001` (100 sacs brodés pour 4 500 DT, Maison Yasmine Déco à Tunis) et `ARB-BAYA-002` (artisane avec trois livraisons à temps et offre calculée en deux lots). Trois comptes sont créés : `baya.demo@arboun.test`, `deuxlots.demo@arboun.test` et `finance.demo@arboun.test`. Le parcours : l'artisane accepte l'offre calculée ; la boutique bloque l'arboun par son lien ; le financeur approuve le dossier, puis examine les photos des lots ; la boutique confirme enfin la réception. « npm run demo:reset » remet la commande Baya au début, « npm run demo:avance » approuve les lots après le premier avec la décision « avance de démonstration ».

## Installer et lancer le projet
Copier .env.example en .env et le remplir, lancer MySQL avec « docker compose up -d », puis dans backend « npm install » et « npm run dev », et dans frontend « npm install » et « npm run dev ». L'application s'ouvre sur http://localhost:5173. Pour l'assistant IA, installer Ollama et le modèle qwen3.5:9b (plus nomic-embed-text, optionnel). Pour la démo, mettre SEED_DEMO=true et deux mots de passe distincts de 12 caractères minimum, puis lancer « npm run seed:demo ». Les tests se lancent avec « npm test » (et « npm run test:integration » avec MySQL).

## Limites du prototype
- Les paiements sont simulés : aucun transfert d'argent réel, et les reçus ne sont pas des justificatifs bancaires.
- Les litiges sont enregistrés et comptés dans le passeport, mais ils n'entrent pas encore dans le calcul du score acheteur.
- Les scores viennent de données synthétiques générées par l'équipe. Le modèle retrouve en partie les règles de ce générateur ; aucune performance prédictive réelle n'est établie. Les coefficients devront être réappris sur les données du pilote.
- Les fichiers sont stockés localement ; un déploiement réel demandera un stockage privé durable, une institution agréée, un wallet agréé et un assureur partenaires.
