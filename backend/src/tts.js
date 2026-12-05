// Synthèse vocale locale (Piper) pour lire les réponses arabes / derja quand le navigateur
// n'a pas de voix arabe. Tout reste sur la machine du backend : aucun service externe.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const TOOLS_DIR = path.join(__dirname, '..', 'tools', 'piper');
const MAX_SPEECH_CHARS = 1500;
const TIMEOUT_MS = 30000;

class TtsUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TtsUnavailableError';
  }
}

// Texte lisible : sans citations [1], symboles de mise en forme ni retours à la ligne.
const cleanForSpeech = (text) => String(text || '')
  .replace(/\[\d{1,2}\]/g, '')
  .replace(/[*_#>`|]/g, '')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, MAX_SPEECH_CHARS);

function createTtsService({
  piperPath = process.env.PIPER_PATH || path.join(TOOLS_DIR, process.platform === 'win32' ? 'piper.exe' : 'piper'),
  voices = {
    ar: process.env.PIPER_VOICE_AR || path.join(TOOLS_DIR, 'voices', 'ar_JO-kareem-medium.onnx'),
  },
  spawnImpl = spawn,
  logger = console,
} = {}) {
  const voiceFor = (lang) => voices[lang] || null;
  const available = (lang) => Boolean(voiceFor(lang)) && fs.existsSync(piperPath) && fs.existsSync(voiceFor(lang));

  async function synthesize(text, lang) {
    const clean = cleanForSpeech(text);
    if (!clean) throw new Error('Texte vide.');
    if (!available(lang)) throw new TtsUnavailableError(`Voix « ${lang} » non installée sur le serveur (voir README, section Voix).`);

    const output = path.join(os.tmpdir(), `arboun-tts-${crypto.randomUUID()}.wav`);
    const startedAt = Date.now();
    try {
      await new Promise((resolve, reject) => {
        const child = spawnImpl(piperPath, ['--model', voiceFor(lang), '--output_file', output], {
          cwd: path.dirname(piperPath),
          windowsHide: true,
        });
        let stderr = '';
        const timer = setTimeout(() => { child.kill(); reject(new TtsUnavailableError('La synthèse vocale a pris trop de temps.')); }, TIMEOUT_MS);
        child.stderr?.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
        child.on('error', (error) => { clearTimeout(timer); reject(new TtsUnavailableError(`Piper ne démarre pas : ${error.message}`)); });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new TtsUnavailableError(`Piper a échoué (code ${code}). ${stderr.split('\n').filter(Boolean).pop() || ''}`.trim()));
        });
        child.stdin.end(clean, 'utf8');
      });
      const audio = await fs.promises.readFile(output);
      logger.info?.(`[assistant] voix ${lang} : ${clean.length} caractères en ${Date.now() - startedAt} ms`);
      return audio;
    } finally {
      fs.promises.unlink(output).catch(() => {});
    }
  }

  return { synthesize, available };
}

function createSpeechHandler({ getTts, logger = console }) {
  const recentCalls = new Map();
  const PER_MINUTE = 20;

  return async function speech(req, res) {
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const lang = req.body?.lang === 'ar' ? 'ar' : null;
    if (!lang) return res.status(400).json({ error: 'Langue non prise en charge pour la voix du serveur.' });
    if (!text.trim()) return res.status(400).json({ error: 'Texte vide.' });
    if (text.length > 4000) return res.status(400).json({ error: 'Texte trop long pour la lecture vocale.' });

    const now = Date.now();
    const calls = (recentCalls.get(req.userId) || []).filter((time) => now - time < 60000);
    if (calls.length >= PER_MINUTE) return res.status(429).json({ error: 'Trop de lectures vocales. Patientez une minute.' });
    calls.push(now);
    recentCalls.set(req.userId, calls);

    try {
      const audio = await getTts().synthesize(text, lang);
      res.set('Content-Type', 'audio/wav');
      res.set('Cache-Control', 'no-store');
      return res.send(audio);
    } catch (error) {
      if (!(error instanceof TtsUnavailableError)) throw error;
      logger.warn?.(`[assistant] voix indisponible : ${error.message}`);
      return res.status(503).json({ error: error.message });
    }
  };
}

module.exports = { createTtsService, createSpeechHandler, cleanForSpeech, TtsUnavailableError };
