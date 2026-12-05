# Service vocal Arboun (faster-whisper)

Petit service Python qui transcrit la voix (derja tunisienne, arabe, français) **sur la machine du backend**.
Il écoute uniquement sur `127.0.0.1:8001` ; le navigateur ne l'appelle jamais directement : il passe par
`POST /api/voice/transcribe` du backend Node (jeton requis).

## Installer (une seule fois)

Python 3.10 à 3.12 recommandé.

```bash
cd voice-service
py -3.12 -m venv .venv                     # Windows (macOS / Linux : python3 -m venv .venv)
.venv\Scripts\activate                     # macOS / Linux : source .venv/bin/activate
pip install -r requirements.txt
```

`requirements.txt` installe faster-whisper, FastAPI, Uvicorn et python-multipart, et fixe **PyAV < 16** : avec PyAV 16 ou plus, faster-whisper 1.2 plante à chaque transcription (`unexpected keyword argument 'metadata_errors'`).

## Lancer

```bash
cd voice-service
.venv\Scripts\activate
uvicorn app:app --host 127.0.0.1 --port 8001
```

Au premier lancement, le modèle est téléchargé (medium ≈ 1,5 Go ; large-v3 ≈ 3 Go), puis gardé en cache.
Vérifier : http://127.0.0.1:8001/health. Dans `.env` (racine) : `WHISPER_URL=http://127.0.0.1:8001`.

## Réglages (variables d'environnement)

| Variable | Défaut | Rôle |
|---|---|---|
| `WHISPER_MODEL` | `medium` | `large-v3` sur carte graphique (sur processeur : ~8 s par phrase, sans gain mesuré en derja) |
| `WHISPER_DEVICE` | `auto` | `cuda` (carte NVIDIA), `cpu`, ou `auto` (essaie la carte, sinon le processeur) |
| `WHISPER_COMPUTE_TYPE` | `int8` (cpu) / `int8_float16` (cuda) | précision des calculs |
| `WHISPER_THREADS` | automatique | cœurs du processeur utilisés |
| `WHISPER_PROMPT` | vide (désactivée) | `derja` active l'amorce `chnowa, 9addech, n7eb, l'arboun…` ; autre valeur = amorce personnalisée. Aux essais, elle ne changeait aucune transcription et ralentissait |

Sur carte NVIDIA, faster-whisper a besoin de cuBLAS 12 et cuDNN 9 (`pip install nvidia-cublas-cu12 nvidia-cudnn-cu12`) ;
sans elles, `auto` bascule sur le processeur. Attention : Qwen occupe déjà la mémoire de la carte.

Si ce service est arrêté, le backend se rabat sur whisper.cpp (`backend/tools/whisper`) s'il est installé.
Résultats des essais : `docs/VOICE-TESTS.md`.
