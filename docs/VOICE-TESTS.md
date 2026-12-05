# Essais vocaux en derja (branche feature/voice-derja)

Date : 5 décembre 2026. Machine : PC portable Windows 11, processeur 16 cœurs, RTX 4060 8 Go (occupée par Qwen 3.5).
Service : `voice-service/` (faster-whisper 1.2.1, `language="ar"`, `beam_size=5`, filtre VAD), sur **processeur** (int8).

> **Limite importante.** Aucune voix tunisienne réelle n'était disponible pour ces essais : les 3 phrases ont été
> prononcées par la voix de synthèse Piper `ar_JO-kareem` (accent jordanien). Les résultats doivent être confirmés
> avec de vrais locuteurs tunisiens (voix d'hommes et de femmes, différentes régions).

> **Note.** Ces mesures datent de la version à 4 langues de réponse. Depuis, l'assistant ne répond plus qu'en français ou
> en arabe standard : une question en derja est comprise, mais la réponse est en arabe. L'amorce et `WHISPER_PROMPT` ont été retirés.

## Phrases testées

| # | Phrase dite | Durée |
|---|---|---|
| P1 | شنوّة العربون وقدّاش ؟ (chnowa el arboun w 9addech) | 2,7 s |
| P2 | وقتاش ناخو الفلوس متاعي ؟ (wa9tech nekhou el flous mta3i) | 3,3 s |
| P3 | كيفاش نبعث التصويرة متاع اللوط ؟ (kifech nab3ath et-taswira mta3 el lot) | 3,7 s |

## 1. Transcription : large-v3 et medium, avec et sans amorce derja

Amorce testée (`initial_prompt`) : `chnowa, 9addech, n7eb, l'arboun, el commande, el lot, el boutique, flous, mta3i, barcha, behi`.

| # | large-v3 avec amorce | large-v3 sans amorce | medium avec amorce | medium sans amorce |
|---|---|---|---|---|
| P1 | شنوة العربون وقداش (8,8 s) | شنوة العربون وقداش (7,6 s) | شنوة العربون وقداش (12,0 s*) | شنوة العربون وقداش (4,6 s) |
| P2 | وقتاش الناخ الفلوس متاعي (8,3 s) | وقتاش الناخ الفلوس متاعي (7,6 s) | وقتاش النخ الفلوس متاعي (10,3 s*) | وقتاش النخو الفلوس متاعي (4,8 s) |
| P3 | … متاع اللطي (9,2 s) | … متاع اللطي (8,6 s) | … متاع الوطيء (5,8 s*) | … متاع الوطيء (5,1 s) |

\* mesures medium faites pendant qu'un autre test utilisait le processeur : temps gonflés. Mesure à vide (route backend complète,
tableau 2) : **4,6 à 4,8 s** par phrase avec medium sans amorce.

**Constats**
- P1 est transcrite parfaitement partout. P2 et P3 gardent la même petite erreur quel que soit le réglage
  (« ناخو » → « الناخ / النخو », « اللوط » → « اللطي / الوطيء ») ; l'étape de reformulation de l'assistant les rattrape (tableau 2).
- **L'amorce derja ne change aucune transcription** sur large-v3, et n'en améliore aucune sur medium ; elle ralentit
  (+1 s sur large-v3, jusqu'à 2x sur medium). Hypothèse : amorce en lettres latines alors que la sortie est en lettres arabes.
- **large-v3 dépasse 5 s par phrase** sur processeur (7,6 à 9,2 s), sans meilleure transcription que medium sur ces phrases.

**Décision** : `medium`, **sans amorce** (`WHISPER_MODEL=medium`). L'amorce a depuis été retirée du service.
Sur carte graphique (bibliothèques CUDA installées, mémoire libre), large-v3 deviendrait rapide : à réévaluer.

## 2. Chaîne complète : micro → `/api/voice/transcribe` → Qwen 3.5 → réponse en derja

Audio envoyé à la route backend (jeton requis), puis texte transcrit envoyé à `/api/assistant` comme question dictée (`voice: "ar-TN"`).

| # | Transcription (4,6–4,8 s) | Langue | Réponse (derja en lettres arabes) | Juste ? |
|---|---|---|---|---|
| P1 | شنوة العربون وقداش | derja_ar | « العربون هو تسبقة مجمّدة من طرف البوتيك… 10 %… 450 DT » (17,2 s) | ✅ 10 %, 450 DT |
| P2 | وقتاش النخو الفلوس متاعي | derja_ar | « …150 DT لكل لوط مقبول (يعني 600 DT…)… و 675 DT وقت تسلّم البوتيك الكوموند… 1 275 DT » (12,3 s) | ✅ après correction (voir ci-dessous) |
| P3 | كيفاش نبعث التصويرة متاع الوطيء؟ | derja_ar | « …« Mes commandes »… JPG, PNG أو WEBP أقل من 5 Mo… الممول هو إلّي يقرّر » (12,1 s) | ✅ formats, 5 Mo, décision du financeur |

Lecture de la réponse : la réponse est désormais en arabe standard, lue par une voix arabe (ar-SA d'abord). La route
`/api/assistant/speech-text`, qui réécrivait la derja latine en lettres arabes, a été supprimée.

## Problèmes trouvés et corrigés pendant les essais

1. **PyAV 19** (installé par défaut) faisait planter faster-whisper 1.2 à chaque transcription
   (`unexpected keyword argument 'metadata_errors'`) : `voice-service/requirements.txt` fixe `av<16`.
2. **Exemples derja dans le prompt principal** : Qwen recopiait l'exemple au lieu de rédiger le brouillon en français
   (P1 et P2), ce qui retirait la référence du contrôle des montants. Les 3 exemples Baya sont maintenant dans le prompt
   de l'étape qui écrit la derja ; le prompt principal garde la règle derja et impose le brouillon en français.
3. **P2 imprécise** (« la rémunération ne sort qu'à la livraison ») : il manquait une fiche « Quand Baya reçoit-elle son
   argent ? » dans `backend/knowledge/02-flux-financiers.md`. Ajoutée ; la réponse est maintenant juste.

## À faire avec de vrais locuteurs

- Rejouer P1–P3 et 10 questions libres avec 3 à 5 voix tunisiennes réelles (micro du PC portable, pièce normale).
- Comparer medium et large-v3 et noter les résultats ici.
- Vérifier la voix de lecture ar-SA dans Edge et le repli sur une autre voix arabe.
