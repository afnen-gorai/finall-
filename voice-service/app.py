"""Service local de reconnaissance vocale (faster-whisper) pour Arboun.

Il n'écoute que sur 127.0.0.1 : seul le backend Node l'appelle (route POST /api/voice/transcribe).
La voix ne quitte jamais la machine.

Lancement : voir voice-service/README.md
"""

import logging
import os
import tempfile
import time

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from faster_whisper import WhisperModel

# medium par défaut : sur processeur, aussi précis que large-v3 sur nos phrases derja, ~2x plus rapide
# (large-v3 : ~8 s par phrase, au-dessus de la limite de 5 s). Voir docs/VOICE-TESTS.md.
MODEL_NAME = os.getenv("WHISPER_MODEL", "medium")
DEVICE = os.getenv("WHISPER_DEVICE", "auto")  # auto | cpu | cuda
COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "")  # vide = int8 (cpu) / int8_float16 (cuda)
CPU_THREADS = int(os.getenv("WHISPER_THREADS", "0"))  # 0 = choix automatique
MAX_AUDIO_BYTES = 10 * 1024 * 1024

# Amorce de vocabulaire derja. DÉSACTIVÉE par défaut : aux essais (docs/VOICE-TESTS.md), elle ne change
# aucune transcription et ralentit (jusqu'à 2x sur medium). WHISPER_PROMPT=derja l'active ;
# toute autre valeur sert d'amorce personnalisée.
DEFAULT_DERJA_PROMPT = "chnowa, 9addech, n7eb, l'arboun, el commande, el lot, el boutique, flous, mta3i, barcha, behi"
_prompt_setting = os.getenv("WHISPER_PROMPT", "").strip()
DERJA_PROMPT = DEFAULT_DERJA_PROMPT if _prompt_setting.lower() == "derja" else _prompt_setting

logging.basicConfig(level=logging.INFO, format="[voice] %(message)s")
log = logging.getLogger("voice")


def load_model():
    """Charge le modèle sur la carte graphique si possible, sinon sur le processeur."""
    attempts = []
    if DEVICE in ("auto", "cuda"):
        attempts.append(("cuda", COMPUTE_TYPE or "int8_float16"))
    if DEVICE in ("auto", "cpu"):
        attempts.append(("cpu", COMPUTE_TYPE or "int8"))
    last_error = None
    for device, compute_type in attempts:
        try:
            started = time.time()
            model = WhisperModel(MODEL_NAME, device=device, compute_type=compute_type, cpu_threads=CPU_THREADS)
            log.info("modèle %s chargé sur %s (%s) en %.1f s", MODEL_NAME, device, compute_type, time.time() - started)
            return model, device, compute_type
        except Exception as error:  # bibliothèques CUDA absentes, mémoire insuffisante…
            last_error = error
            log.warning("chargement sur %s impossible : %s", device, error)
    raise RuntimeError(f"Impossible de charger le modèle {MODEL_NAME} : {last_error}")


MODEL, MODEL_DEVICE, MODEL_COMPUTE = load_model()

app = FastAPI(title="Arboun voice", docs_url=None, redoc_url=None)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "model": MODEL_NAME,
        "device": MODEL_DEVICE,
        "computeType": MODEL_COMPUTE,
        "derjaPrompt": bool(DERJA_PROMPT),
    }


@app.post("/transcribe")
async def transcribe(audio: UploadFile = File(...), language: str = Form("ar")):
    if language not in ("ar", "fr"):
        raise HTTPException(status_code=400, detail="Langue non prise en charge (ar ou fr).")
    data = await audio.read()
    if not data:
        raise HTTPException(status_code=400, detail="Audio vide.")
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio trop long.")

    # PyAV (inclus avec faster-whisper) décode WAV, WebM, Ogg, MP3… : pas besoin de ffmpeg.
    suffix = os.path.splitext(audio.filename or "")[1] or ".wav"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as handle:
        handle.write(data)
        path = handle.name
    started = time.time()
    try:
        segments, info = MODEL.transcribe(
            path,
            language=language,
            # L'amorce derja ne sert qu'à l'arabe / derja.
            initial_prompt=DERJA_PROMPT if (language == "ar" and DERJA_PROMPT) else None,
            beam_size=5,
            temperature=0.0,
            condition_on_previous_text=False,
            vad_filter=True,  # coupe les silences du début et de la fin
        )
        text = " ".join(segment.text.strip() for segment in segments).strip()
    except Exception as error:
        log.exception("transcription impossible")
        raise HTTPException(status_code=422, detail=f"Audio illisible : {error}") from error
    finally:
        os.unlink(path)

    seconds = time.time() - started
    log.info("%s : %.1f s d'audio transcrits en %.1f s (%d caractères)", language, info.duration, seconds, len(text))
    return {"text": text, "language": language, "audioSeconds": round(info.duration, 2), "seconds": round(seconds, 2)}
