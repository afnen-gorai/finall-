// POST /api/voice/transcribe : le navigateur envoie l'audio du micro, le backend le transmet au service
// local faster-whisper (WHISPER_URL, voir voice-service/). Si ce service est arrêté, repli sur whisper.cpp.

const DEFAULT_URL = 'http://127.0.0.1:8001';
const TIMEOUT_MS = 90000;
const HEALTH_TIMEOUT_MS = 1500;

class VoiceServiceError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'VoiceServiceError';
    this.status = status;
  }
}

const isLoopbackUrl = (value) => {
  try {
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(value).hostname.toLowerCase());
  } catch (_error) {
    return false;
  }
};

function createVoiceService({
  whisperUrl = process.env.WHISPER_URL || DEFAULT_URL,
  fallbackStt = null,
  fetchImpl = globalThis.fetch,
  logger = console,
} = {}) {
  const url = String(whisperUrl).replace(/\/+$/, '');
  if (!isLoopbackUrl(url)) logger.warn?.('[voice] WHISPER_URL ne pointe pas vers la machine locale : la voix quittera ce serveur.');

  async function health() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    try {
      const response = await fetchImpl(`${url}/health`, { signal: controller.signal });
      return response.ok ? await response.json() : null;
    } catch (_error) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // Disponible si le service Python répond, ou si whisper.cpp est installé en secours.
  async function available() {
    return Boolean(await health()) || Boolean(fallbackStt?.available());
  }

  async function viaService(audio, language, contentType) {
    const form = new FormData();
    const extension = /webm/.test(contentType) ? 'webm' : /ogg/.test(contentType) ? 'ogg' : 'wav';
    form.append('audio', new Blob([audio], { type: contentType || 'audio/wav' }), `question.${extension}`);
    form.append('language', language);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let response;
    try {
      response = await fetchImpl(`${url}/transcribe`, { method: 'POST', body: form, signal: controller.signal });
    } catch (error) {
      throw new VoiceServiceError(503, error.name === 'AbortError'
        ? 'La transcription a pris trop de temps.'
        : 'Service vocal injoignable.');
    } finally {
      clearTimeout(timer);
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new VoiceServiceError(response.status === 413 ? 413 : 422, data.detail || 'Audio illisible.');
    return String(data.text || '').trim();
  }

  async function transcribe(audio, language, contentType) {
    try {
      return { text: await viaService(audio, language, contentType), engine: 'faster-whisper' };
    } catch (error) {
      const unreachable = error instanceof VoiceServiceError && error.status === 503 && /injoignable/.test(error.message);
      if (!unreachable || !fallbackStt?.available() || !/wav/.test(contentType || 'audio/wav')) throw error;
      logger.warn?.('[voice] service faster-whisper injoignable, repli sur whisper.cpp');
      return { text: await fallbackStt.transcribe(audio, language), engine: 'whisper.cpp' };
    }
  }

  return { transcribe, available, health, url };
}

function createVoiceTranscribeHandler({ getVoice, logger = console }) {
  const recentCalls = new Map();
  const PER_MINUTE = 12;

  return async function voiceTranscribe(req, res) {
    const now = Date.now();
    const calls = (recentCalls.get(req.userId) || []).filter((time) => now - time < 60000);
    if (calls.length >= PER_MINUTE) return res.status(429).json({ error: 'Trop de messages vocaux. Patientez une minute.' });
    calls.push(now);
    recentCalls.set(req.userId, calls);

    if (!Buffer.isBuffer(req.body) || req.body.length < 1000) {
      return res.status(400).json({ error: 'Audio absent ou trop court.' });
    }
    const language = req.query.lang === 'fr' ? 'fr' : 'ar';
    const startedAt = Date.now();
    try {
      const { text, engine } = await getVoice().transcribe(req.body, language, req.get('content-type'));
      logger.info?.(`[voice] ${engine} ${language} : ${text.length} caractères en ${Date.now() - startedAt} ms`);
      if (!text) return res.status(422).json({ error: 'Je n’ai rien compris. Réessayez en parlant plus près du micro.' });
      return res.json({ text, engine });
    } catch (error) {
      const status = error.status || (error.name === 'SttUnavailableError' ? 503 : 500);
      if (status >= 500 && status !== 503) throw error;
      return res.status(status).json({ error: error.message });
    }
  };
}

module.exports = { createVoiceService, createVoiceTranscribeHandler, VoiceServiceError, isLoopbackUrl };
