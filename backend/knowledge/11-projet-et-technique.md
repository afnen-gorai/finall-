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
- Assistant IA : le modèle Qwen 3.5 tourne en local avec Ollama ; il répond à partir de la base de connaissances Arboun (RAG : recherche par mots-clés BM25 et embeddings nomic-embed-text) et cite ses sources.
- Voix : la question vocale est transcrite en local par Whisper (whisper.cpp) et la réponse arabe peut être lue par Piper, en local aussi.
- Vision : l'analyse optionnelle des photos de lots et la lecture des bons de commande utilisent Gemini Flash, uniquement avec le consentement explicite de l'artisane.
- Scores : deux modèles de régression logistique (acheteur et livraison), entraînés sur des données synthétiques reproductibles (graine 42), avec explications. Ce sont des repères de prototype, pas des décisions automatiques.
- Aide à la revue : des règles déterministes et transparentes pour le financeur.

## La démonstration
La démo suit la commande ARB-BAYA-001 : 100 sacs brodés pour 4 500 DT, achetés par Maison Yasmine Déco à Tunis, avec un fournisseur d'alfa. Deux comptes de démonstration sont créés : baya.demo@arboun.test (entrepreneuse) et finance.demo@arboun.test (financeur). Le parcours : Baya consulte son passeport et accepte l'offre ; la boutique bloque l'arboun par son lien ; le financeur approuve le dossier, puis examine les photos des lots ; la boutique confirme enfin la réception. Deux commandes servent à rejouer la démo : « npm run demo:reset » remet la commande au début, « npm run demo:avance » approuve les lots 2 à 4 après le lot 1 (avance de démonstration).

## Installer et lancer le projet
Copier .env.example en .env et le remplir, lancer MySQL avec « docker compose up -d », puis dans backend « npm install » et « npm run dev », et dans frontend « npm install » et « npm run dev ». L'application s'ouvre sur http://localhost:5173. Pour l'assistant IA, installer Ollama et le modèle qwen3.5:9b (plus nomic-embed-text, optionnel). Pour la démo, mettre SEED_DEMO=true et deux mots de passe distincts de 12 caractères minimum, puis lancer « npm run seed:demo ». Les tests se lancent avec « npm test » (et « npm run test:integration » avec MySQL).

## Limites du prototype
- Les paiements sont simulés : aucun transfert d'argent réel, et les reçus ne sont pas des justificatifs bancaires.
- Les litiges sont enregistrés et comptés dans le passeport, mais ils n'entrent pas encore dans le calcul du score acheteur.
- Les scores viennent de données synthétiques.
- Les fichiers sont stockés localement ; un déploiement réel demandera un stockage privé durable, une institution agréée, un wallet agréé et un assureur partenaires.
