# FinAll 2026 – Finance for All

Hackathon ESPRIT Career Center × INCEPTUM, 4-6 décembre 2026.

## Stack
React (Vite) · Node/Express · MySQL · Docker

## Démarrage (chaque coéquipier)
```bash
git clone <URL_DU_REPO> && cd finall-team
cp .env.example .env          # puis remplir
docker compose up -d          # MySQL
cd backend && npm install && npm run dev
cd ../frontend && npm install && npm run dev
```
Front : http://localhost:5173 · API : http://localhost:5000/api/health

## Préparer une démo locale
Pour les bases existantes, appliquer les migrations **une seule fois et dans l’ordre** depuis `backend/`, une commande par fichier : `npm run migrate -- 001`, puis `002`, `003`, `004`, `005`, `006`, `007`, `008`, `009`, `010`, `011`, `012`, `013`, `014`, `015`, `016` et `017`. Chaque invocation applique uniquement le fichier SQL dont le nom commence par le numéro fourni. La migration 011 remplace les anciens liens partagés par des liens séparés à durée limitée ; les anciens liens cessent alors de fonctionner. La migration 012 ajoute le suivi des livraisons fournisseur par QR. La migration 013 ajoute les notifications internes pour les événements de commande et de revue. La migration 014 conserve le statut de chaque opération du journal. La migration 015 ajoute le rôle administrateur, le journal d’audit (`audit_logs`) et les litiges (`order_disputes`). La migration 016 ajoute l’historique des simulations agricoles (`agri_simulations`). La migration 017 conserve la preuve OCR du bon et met en cache l’avis IA du financeur. Les volumes neufs reçoivent le schéma complet via `backend/schema.sql`.

Dans `.env`, renseigner `SEED_DEMO=true` ainsi que deux mots de passe **différents** de 12 caractères minimum : `DEMO_ENTREPRENEUR_PASSWORD` et `DEMO_FINANCE_PASSWORD`. Puis lancer depuis `backend/` :

```bash
npm run seed:demo
```

Le seed crée ou met à jour `baya.demo@arboun.test` (entrepreneuse) et `finance.demo@arboun.test` (financeur) à partir des mots de passe configurés, puis prépare la commande `ARB-BAYA-001` : 100 sacs brodés pour 4 500 DT, achetés par Maison Yasmine Déco à Tunis et fournis par un fournisseur d’alfa. Il supprime les autres commandes et photos du compte de démonstration Baya ainsi que les commandes et preuves des comptes de test `integration-*`. Le passeport affiche les commandes terminées et leurs dates réelles, sans score de solvabilité ; les litiges ne sont pas suivis dans ce prototype. L’offre affiche un coût de financement de 225 DT et un net de 1 275 DT pour Baya. Les mots de passe doivent être distincts. Le script est interdit en production et affiche les adresses des comptes traités, jamais leurs mots de passe.

Pour rejouer ce parcours, toujours depuis `backend/`, deux raccourcis sont disponibles ; ils refusent de s’exécuter sans `SEED_DEMO=true` et sont interdits en production :

```bash
npm run demo:reset
npm run demo:avance
```

`demo:reset` remet `ARB-BAYA-001` au début, supprime ses preuves, fichiers photo, décisions de revue et paiements simulés, nettoie les commandes et preuves des comptes de test `integration-*`, et révoque ses anciens liens boutique. Le passeport n’affiche alors aucune commande terminée ; créez un nouveau lien d’arboun pour la prochaine démo. `demo:avance` exige que Baya ait accepté l’offre, que l’arboun soit bloqué, que le financeur ait approuvé le dossier et que le lot 1 soit déjà approuvé ; il approuve les lots 2–4 avec la décision « avance de démonstration », enregistre les versements simulés par lot et laisse la boutique confirmer la réception. Ces lots sont distingués des lots approuvés par le financeur après examen photo.

Parcours boutique : Baya accepte l’offre dans le détail de sa commande ; la boutique ouvre le lien d’arboun sans compte et bloque l’arboun ; le financeur approuve le dossier dans « Dossiers et preuves ». Aucun versement fournisseur ou à Baya ne part avant ces trois conditions. Elles déclenchent 750 DT de matières pour le lot 1. Chaque lot approuvé verse 150 DT à Baya et finance 750 DT de matières pour le lot suivant, sauf après le lot 4. Pour chaque lot financé, Baya peut générer un QR à partager avec le fournisseur ; celui-ci confirme la livraison des matières à Baya sans compte. Le QR expire après 24 h, est à usage unique et révocable. Cette confirmation sert au suivi et ne modifie ni ne bloque les paiements ou le dépôt des photos. Le total des matières reste 3 000 DT. L’exposition cumulée affichée au financeur évolue à 750, 1 650, 2 550, 3 450 puis 3 600 DT. Après approbation des quatre lots, générez un nouveau lien de réception à usage unique ; il ne remplace pas l’étape de confirmation de l’arboun et expire après 24 h. Aucun paiement réel n’est effectué.

Le portefeuille « Mon portefeuille » est en lecture seule : ses montants sont calculés depuis `simulated_payments` et l’état du dossier, jamais depuis l’analyse. À la confirmation de réception, le journal enregistre aussi la libération de l’arboun séquestré. La ligne de couverture d’assurance est une information d’état à montant nul, pas un décaissement.

L’entrée « Historique » présente le journal réel des opérations simulées aux rôles entrepreneur et financeur, avec leur identifiant, date, commande, montant, type, statut et contrepartie. Chaque ligne propose un reçu imprimable, enregistrable en PDF depuis le navigateur ; il rappelle qu’il s’agit d’une opération simulée, pas d’un justificatif bancaire.

Parcours de démonstration : connectez-vous comme entrepreneuse pour consulter le passeport, accepter l’offre et ouvrir « Mon portefeuille ». Puis connectez-vous comme financeur pour approuver le dossier. Dans « Revue des preuves », téléchargez les photos et examinez les repères avant d’approuver ou refuser les lots. Après confirmation de réception, le passeport présente les données réelles disponibles sur la commande terminée : livraison prévue et constatée, éventuel retard, confirmation boutique et dernière preuve téléchargeable. Les litiges ne sont pas enregistrés dans cette version et sont signalés comme non suivis, jamais comme zéro. Le récapitulatif peut être imprimé ou enregistré en PDF à l’initiative de l’entrepreneuse ; il ne constitue ni une note de solvabilité ni une garantie de financement. Pour tester le dépôt utilisateur, vous pouvez téléverser une image JPG/PNG/WEBP (5 Mo maximum) sur un lot actif.

## Tests API avec MySQL
Les tests d’intégration créent des comptes à adresses aléatoires `@arboun.test`, puis les suppriment avec leurs commandes et fichiers de preuve à la fin. Ils ne modifient pas les commandes existantes. Utiliser un schéma local mis à jour avec `backend/schema.sql` ou les seize migrations, démarrer MySQL, puis lancer depuis `backend/` :

```bash
npm run test:integration
```

Le runner refuse les serveurs non locaux et `NODE_ENV=production`. Si la connexion MySQL locale utilise `caching_sha2_password` sans TLS et signale `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`, `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true` peut être activé **uniquement** pour `localhost`, `127.0.0.1` ou `::1` ; ne pas activer ce paramètre sur un serveur distant. La suite standard `npm test` exclut ces tests réseau et exécute seulement les tests autonomes.

## Prototype Arboun
Le frontend permet de créer un compte ou de se connecter, puis de créer et consulter les demandes enregistrées dans MySQL. Le jeton de session est conservé dans `sessionStorage`. Les preuves photo sont téléversées et conservées dans `backend/uploads/proofs/`, hors du répertoire servi statiquement ; le téléchargement exige le jeton du propriétaire de la commande. Formats acceptés : JPG, PNG et WEBP, jusqu’à 5 Mo.

Un espace financeur permet de consulter les preuves en attente, de télécharger les fichiers, puis d’approuver ou refuser une étape avec un commentaire. L’approbation avance l’étape dans une transaction MySQL ; le refus exige un motif et permet à l’entrepreneur de soumettre une nouvelle photo. Les décisions sont rattachées au compte financeur.

Chaque nouvelle commande précise le type d’article et la quantité attendue. Pour Baya, l’analyse compare la photo à la quantité du lot (25), pas au total de la commande (100). Au dépôt d’une photo, l’entrepreneur peut choisir une revue manuelle sans transmission externe ou consentir explicitement à son analyse par Gemini Flash. L’API enregistre le consentement avant l’appel ; en cas de réponse 429/503 ou de délai dépassé, elle réessaie une fois après 3 secondes. Les analyses réussies sont mises en cache par empreinte SHA-256, y compris au-delà de `demo:reset`. Une panne laisse la preuve disponible pour examen manuel, avec un motif lisible et un bouton de nouvelle tentative pour le financeur si l’entrepreneur avait consenti. Le financeur voit le résultat et une suggestion indicative (écart nul si moins de 10 articles attendus, sinon tolérance de 10 % arrondie vers le bas, correspondance déclarée et confiance d’au moins 0,7), mais décide seul. Le niveau gratuit Gemini peut utiliser les contenus transmis pour améliorer les produits Google : cet avertissement est affiché avant le consentement. Créez une clé dans [Google AI Studio](https://aistudio.google.com/apikey) et placez-la dans `VISION_API_KEY` du `.env` racine ; la clé n’est utilisée que par l’API. `VISION_MODEL` vaut par défaut `gemini-3.6-flash`. Sans clé, l’analyse reste indisponible et le dépôt fonctionne.

La lecture photographique d’un bon de commande est distincte : après consentement explicite, l’image est envoyée à Gemini pour extraire les champs du document. Les valeurs sont modifiables avant l’enregistrement ; la quantité, le prix unitaire, le montant et les dates sont contrôlés, et la saisie manuelle reste disponible si la lecture échoue. Une extraction OCR validée et l’empreinte SHA-256 de la photo sont liées à la commande par une preuve signée. Le financeur voit aussi un avis IA par dossier Baya, construit à partir de sept contrôles déterministes et mis en cache jusqu’à leur changement ; il ne bloque pas l’approbation et ne remplace pas la décision du financeur. Chaque photo de preuve est aussi identifiée par son empreinte SHA-256 ; une empreinte déjà rencontrée signale seulement un doublon possible au financeur, sans bloquer ni influencer sa décision.

Les dossiers affichent aussi deux scores explicables : un modèle de régression logistique pour l’acheteur et un pour la livraison. Ils sont entraînés sur 1 000 données synthétiques reproductibles (graine 42), avec leurs métriques et coefficients exportés dans `backend/models/`. Au seuil de classification de 0,5, sur la partition de test de 200 exemples (20 %), l’exactitude est de **88,5 % pour l’acheteur (177/200)** et de **87,0 % pour la livraison (174/200)**. Ces résultats mesurent uniquement des données synthétiques et ne représentent pas une performance vérifiée sur des dossiers réels. Depuis `backend/`, `npm run scores:train` régénère ces fichiers. Pour l’acheteur, « retard_moyen_jours : nombre moyen de jours de retard après l’échéance convenue ». Pour `ARB-BAYA-001`, le profil acheteur utilisé par le modèle est de 6 ans d’ancienneté, 14 commandes honorées, un retard moyen de 0 jour et aucun retard ; Baya, sans historique de livraison, reçoit le plancher 65. L’endpoint `GET /api/orders/:reference/analysis` fournit scores, explications, conseil et barème indicatif. Une artisane sans historique n’est pas notée par le modèle de livraison. L’interface indique : « Modèle entraîné sur données synthétiques, prototype ». Ces résultats sont des repères prototypes, pas une décision automatique ; le financeur reste responsable de sa décision. L’analyse ne modifie pas le parcours de paiement ni les montants simulés. Les paiements de la commande Baya sont consignés comme événements simulés et n’initient aucun transfert d’argent réel. Les fichiers stockés localement conviennent au prototype ; un déploiement réel devra utiliser un stockage privé durable.

## API des commandes
Le backend fournit `POST /api/register`, `POST /api/login`, `GET /api/me`, `GET /api/orders`, `GET /api/orders/:reference/analysis` et `POST /api/orders`. Les routes de commandes et de preuves nécessitent un jeton Bearer. Une photo de bon de commande avec consentement explicite s’envoie au champ `document` de `POST /api/order-documents/analyze`, qui renvoie aussi une preuve OCR signée à transmettre à `POST /api/orders` avec les champs relus. Une preuve de production s’envoie au champ `proof` de `POST /api/orders/:reference/proofs`, puis se télécharge via `GET /api/orders/:reference/proofs/:proofId/file`. Les routes vérifient la propriété de la commande ; le rôle financeur peut télécharger les preuves pour les examiner.

`GET /api/transactions` expose le journal des opérations simulées : l’entrepreneur ne voit que celles de ses commandes et le financeur peut consulter l’ensemble du journal. Les statuts « bloqué en séquestre », « confirmé » et « libéré » sont enregistrés avec chaque opération.

Pour le parcours Baya, `POST /api/orders/:reference/shop-link` génère un lien public à partager, et `POST /api/orders/:reference/shop-link/revoke` révoque les liens encore actifs ; créer un nouveau lien révoque aussi les précédents. `POST /api/orders/:reference/lots/:lotNumber/delivery-qr` génère le QR d’une livraison de matières déjà financée, et `POST /api/orders/:reference/lots/:lotNumber/delivery-qr/revoke` le révoque. Les liens QR sont à usage unique, expirent après 24 heures et sont stockés sous forme hachée. Les routes publiques `/api/public/supplier-delivery/:token` permettent au fournisseur de consulter et confirmer la livraison ; cette confirmation est un suivi et ne modifie pas les paiements ni le parcours de preuves. `POST /api/orders/:reference/accept-offer` enregistre l’acceptation de Baya. Les routes sans compte `GET /api/public/shop/:token`, `POST /api/public/shop/:token/confirm-arboun` et `POST /api/public/shop/:token/confirm-receipt` présentent et confirment les étapes de la boutique. Les liens d’arboun et de réception sont distincts, à usage unique, expirent après 24 heures et sont stockés sous forme hachée. Le financeur consulte et approuve les dossiers via `GET /api/review/baya-orders` et `POST /api/review/baya-orders/:reference/approve`. Les répétitions d’une confirmation utilisée sont refusées. Les preuves de production sont liées à un lot, et chaque approbation finance uniquement le lot correspondant dans le registre simulé.

Les routes `GET /api/review/proofs` et `POST /api/review/proofs/:proofId/decision` sont réservées au rôle `finance`. L’inscription publique crée toujours un compte `entrepreneur`. Pour accorder le rôle à un compte désigné par l’équipe, exécuter manuellement `UPDATE users SET role = 'finance' WHERE email = 'adresse-de-lequipe@example.com';` dans MySQL ; ne jamais ajouter un champ de rôle au formulaire d’inscription.

Les tables `orders`, `shop_confirmation_links`, `order_proofs`, `order_production_lots`, `simulated_payments`, `supplier_delivery_qrs`, `notifications`, `buyer_score_profiles`, `buyer_ai_reviews`, `audit_logs`, `order_disputes` et `agri_simulations` sont créées par `backend/schema.sql` lors de la première initialisation du volume MySQL. Pour une base existante, appliquer les migrations manquantes une seule fois et dans l’ordre indiqué plus haut. Pour utiliser l’application, MySQL et l’API doivent être démarrés avant Vite ; le proxy `/api` est défini dans `frontend/vite.config.js`.

## Administration, journal d’audit et litiges
- **Administrateur** : créer un compte par l’inscription, puis depuis `backend/` : `npm run admin:grant -- adresse@exemple.com` (seule façon d’obtenir ce rôle). Le menu « Utilisateurs » donne ou retire le rôle financeur ; un administrateur ne peut modifier ni son propre rôle ni celui d’un autre administrateur. Routes : `GET /api/admin/users`, `POST /api/admin/users/:userId/role`, `GET /api/admin/audit?action=&reference=&limit=`.
- **Journal d’audit** (`backend/src/audit.js`) : connexions et échecs, création de compte, commande, offre, liens boutique, QR fournisseur, confirmations boutique et fournisseur, preuves, approbation du dossier, décisions et réanalyses, litiges, changements de rôle. Les mots de passe et jetons ne sont jamais écrits ; une panne du journal ne bloque pas l’action.
- **Litiges** (`backend/src/disputes.js`, menu « Litiges ») : l’entrepreneuse signale un problème sur ses commandes (motif qualité, quantité, retard, paiement ou autre), le financeur peut aussi en signaler, et seul le financeur clôture (résolu ou rejeté, explication obligatoire). Notifications dans les deux sens. Le passeport compte les litiges ; sans la migration 015, il affiche « Non suivis » plutôt qu’un zéro. Les litiges ne modifient pas automatiquement le score acheteur. `npm run demo:reset` efface ceux de `ARB-BAYA-001`. Routes : `GET /api/disputes`, `POST /api/orders/:reference/disputes`, `POST /api/disputes/:disputeId/resolve`.

## Assistant IA (Qwen + Ollama + RAG)
L’entrée « Assistant IA » du menu ouvre un chat qui répond en français, en arabe ou en derja tunisienne sur le parcours Arboun (arboun, lots, montants, preuves, passeport) et sur l’état des commandes de l’utilisateur connecté. Chaque réponse cite ses sources ; si les documents ne suffisent pas, l’assistant dit qu’il ne sait pas. Il ne décide d’aucun financement et ne déclenche aucun paiement.

Installation sur la machine qui lance le backend (Windows, macOS ou Linux) :

```bash
# 1. Installer Ollama : https://ollama.com/download (il démarre tout seul en arrière-plan)
ollama pull qwen3.5:9b          # ~6,6 Go, meilleur en derja ; machine modeste : qwen2.5:7b (~4,7 Go)
ollama pull nomic-embed-text    # optionnel, améliore la recherche
ollama run qwen3.5:9b "Bonjour"  # test rapide (Ctrl+D pour quitter)
```

Puis ajouter dans `.env` les variables `OLLAMA_URL`, `OLLAMA_MODEL`, `OLLAMA_EMBED_MODEL` et `OLLAMA_TIMEOUT_MS` (voir `.env.example`) et redémarrer l’API. Avec un autre modèle (`qwen2.5:7b`), changer `OLLAMA_MODEL` ; pour Qwen3 / Qwen3.5, le backend désactive le mode « réflexion » (`think: false`). Aucune migration MySQL n’est nécessaire.

Fonctionnement :
- `backend/src/llm.js` appelle l’API locale d’Ollama (`/api/chat`, `/api/embed`, `/api/tags`) avec délai maximal, limites de taille et messages d’erreur lisibles.
- `backend/knowledge/arboun.json` contient 26 passages vérifiés contre les règles du projet. `backend/src/knowledge.js` les recherche lexicalement avec BM25 et synonymes derja/arabe. Une question en arabe est traduite en français par Gemini avant la recherche ; si la traduction échoue, les passages des règles principales sont utilisés.
- Le chat de l’interface appelle `POST /api/assistant/agent` (jeton Bearer requis). Le backend suit un ordre fixe : lit les commandes de l’entrepreneuse ou sa dernière simulation agricole, cherche au plus trois passages, ajoute les données météo déjà calculées si la question est agricole, puis fait un seul appel de rédaction à Qwen via Ollama. Le modèle ne calcule aucun montant et une réponse qui contient un chiffre absent du contexte vérifié est remplacée par un repli explicite. Sous chaque réponse, l’interface affiche les étapes, les passages consultés et « Réponse générée par IA ». `GET /api/assistant/status` indique si Ollama et le modèle sont disponibles. Limite : 12 questions par minute et par compte, 1 000 caractères par question.
- `backend/src/rag.js` conserve également l’index BM25 des fiches Markdown utilisé par le chat conversationnel historique (`POST /api/assistant`).
- Langue de réponse : celle de la question (français, derja en lettres latines, derja en lettres arabes, arabe). Pour la derja et l’arabe, la question est reformulée en français, le modèle répond en français à partir des sources, puis la réponse est traduite (exemples de derja dans `backend/src/assistant.js`). Une traduction qui change un montant, est tronquée ou contient des caractères parasites est refaite (3 essais) ; en dernier recours, l’assistant s’excuse dans la langue de la question et donne la réponse française. La réponse contient alors aussi `answerFr` et `translation` (`ok`, `ok_minor` ou `rejected`).
- Si Ollama est éteint ou trop lent, la route ne plante pas : elle renvoie `mode: "sources_only"` avec les passages les plus pertinents, et l’interface affiche « Mode hors ligne ».

Sur un processeur sans carte graphique, une réponse de `qwen3.5:9b` peut prendre 30 à 90 secondes : lancez une première question avant la démo pour charger le modèle en mémoire.

### Voix (question et réponse orales)
Sur la page « Assistant IA », le bouton 🎤 enregistre la question (Français ou Derja / عربي) ; l’enregistrement s’arrête seul après un silence et la question part toute seule. Le bouton 🔊 lit la réponse, et une question posée à la voix est lue automatiquement.

Transcription (recommandé pour la derja) : lancer le service Python faster-whisper décrit dans [`voice-service/README.md`](voice-service/README.md) (`pip install -r requirements.txt`, puis `uvicorn app:app --host 127.0.0.1 --port 8001`) et renseigner `WHISPER_URL` dans `.env`. Le micro envoie l’audio à `POST /api/voice/transcribe` (jeton requis), qui le transmet à ce service (modèle medium par défaut, `language="ar"` ; amorce derja optionnelle, voir les essais). Si le service est arrêté, repli sur whisper.cpp ci-dessous. Résultats : [`docs/VOICE-TESTS.md`](docs/VOICE-TESTS.md).

Secours whisper.cpp : si Whisper est installé sur le backend, l’audio (WAV 16 kHz mono, converti dans le navigateur) est transcrit localement par `POST /api/assistant/transcribe?lang=ar|fr` (jeton requis, 90 s maximum), avec un vocabulaire derja / Arboun en amorce ; la voix ne quitte pas la machine. Sinon, le navigateur utilise la reconnaissance de Chrome ou Edge (audio envoyé à Google ou Microsoft, et derja mal reconnue). Installer Whisper (Windows, version processeur) :

```bash
mkdir -p backend/tools/whisper && cd backend/tools/whisper
curl -L -o w.zip https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip
unzip w.zip && rm w.zip                  # whisper-cli.exe (éventuellement dans Release/)
curl -L -O https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin   # ~574 Mo
```

Autres emplacements : `WHISPER_PATH`, `WHISPER_MODEL`, `WHISPER_THREADS`. `GET /api/assistant/status` indique `serverTranscription`.

Lecture : voix du navigateur si elle existe, choisie dans l’ordre ar-TN, puis ar-SA, puis toute voix arabe pour une réponse en arabe ou en derja (Edge propose des voix tunisiennes), sinon voix arabe locale Piper servie par `POST /api/assistant/speech` (jeton requis, renvoie un WAV). La derja en lettres latines n’est lisible par aucune voix : le bouton lit alors la version française. Installer Piper sur la machine du backend (Windows) :

```bash
mkdir -p backend/tools/piper/voices && cd backend/tools
curl -L -o piper.zip https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip
unzip piper.zip && rm piper.zip          # crée backend/tools/piper/piper.exe
cd piper/voices
curl -L -O https://huggingface.co/rhasspy/piper-voices/resolve/main/ar/ar_JO/kareem/medium/ar_JO-kareem-medium.onnx
curl -L -O https://huggingface.co/rhasspy/piper-voices/resolve/main/ar/ar_JO/kareem/medium/ar_JO-kareem-medium.onnx.json
```

Autres emplacements : variables `PIPER_PATH` et `PIPER_VOICE_AR`. `backend/tools/` est ignoré par Git. `GET /api/assistant/status` indique `serverVoices.ar`.

## Règles Git : Pull → Branch → Commit → Push → PR
```bash
git pull origin main
git checkout -b feature/nom
git add . && git commit -m "message clair"
git push origin feature/nom   # puis Pull Request sur GitHub
```
- Une branche par fonctionnalité, `main` reste fonctionnel
- Petits commits fréquents
- Chacun son périmètre (frontend / backend / ai)
- Jamais de `.env` dans Git

## Règlement (rappel)
- Leader unique du 4 au 6 déc. ; leader présent à chaque checkpoint
- Code source partagé intégralement, pas de copie d'autres équipes
- Interdit de vendre ou négocier commercialement la solution
- Pitch devant le jury obligatoire (dim. 9h30-12h)
