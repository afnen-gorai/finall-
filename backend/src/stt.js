// Reconnaissance vocale locale (whisper.cpp) : la voix de l'utilisatrice ne quitte pas la machine du backend.
// Le navigateur envoie un WAV 16 kHz mono ; Whisper le transcrit (l'étape de reformulation rattrape ses petites erreurs).

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const TOOLS_DIR = path.join(__dirname, '..', 'tools', 'whisper');
const MAX_AUDIO_BYTES = 3 * 1024 * 1024; // ~90 s de WAV 16 kHz mono
const TIMEOUT_MS = 60000;

// Pas d'amorce de vocabulaire : à l'essai, elle dégradait la transcription de la derja.
// Contexte audio réduit (1 unité = 20 ms, 1500 = 30 s) : ~2x plus rapide, mais il dégrade la transcription
// d'une vraie voix au micro. Il n'est donc PAS utilisé par défaut (WHISPER_FAST_CONTEXT=true pour l'activer).
const audioContextFor = (wav) => {
  const seconds = Math.max(0, wav.length - 44) / 32000; // WAV 16 kHz, 16 bits, mono
  return Math.min(1500, Math.max(384, Math.ceil(seconds * 50) + 64));
};

class SttUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SttUnavailableError';
  }
}

const findBinary = () => {
  const names = process.platform === 'win32' ? ['whisper-cli.exe', 'main.exe'] : ['whisper-cli', 'main'];
  for (const dir of [TOOLS_DIR, path.join(TOOLS_DIR, 'Release')]) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return path.join(TOOLS_DIR, names[0]);
};

// Nettoie la sortie de Whisper : marqueurs [BLANK_AUDIO], (musique), répétitions d'amorce, espaces.
const cleanTranscript = (text) => String(text || '')
  .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

function createSttService({
  binaryPath = process.env.WHISPER_PATH || findBinary(),
  modelPath = process.env.WHISPER_MODEL || path.join(TOOLS_DIR, 'ggml-large-v3-turbo-q5_0.bin'),
  threads = Number(process.env.WHISPER_THREADS) || Math.max(2, Math.min(14, os.cpus().length - 2)),
  fastContext = process.env.WHISPER_FAST_CONTEXT === 'true',
  spawnImpl = spawn,
  logger = console,
} = {}) {
  const available = () => fs.existsSync(binaryPath) && fs.existsSync(modelPath);

  async function transcribe(wav, lang) {
    if (!Buffer.isBuffer(wav) || wav.length < 1000 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error('Audio WAV invalide.');
    }
    if (wav.length > MAX_AUDIO_BYTES) throw new Error('Message vocal trop long (90 secondes maximum).');
    if (!available()) throw new SttUnavailableError('Reconnaissance vocale locale non installée (voir README, section Voix).');

    const language = lang === 'fr' ? 'fr' : 'ar';
    const input = path.join(os.tmpdir(), `arboun-stt-${crypto.randomUUID()}.wav`);
    await fs.promises.writeFile(input, wav);
    const startedAt = Date.now();
    try {
      const output = await new Promise((resolve, reject) => {
        const child = spawnImpl(binaryPath, [
          '-m', modelPath, '-f', input, '-l', language, '-t', String(threads),
          '-bs', '1', '-bo', '1', ...(fastContext ? ['-ac', String(audioContextFor(wav))] : []), '-nt', '-np',
        ], { cwd: path.dirname(binaryPath), windowsHide: true });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => { child.kill(); reject(new SttUnavailableError('La transcription a pris trop de temps.')); }, TIMEOUT_MS);
        child.stdout?.on('data', (chunk) => { stdout += chunk; });
        child.stderr?.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
        child.on('error', (error) => { clearTimeout(timer); reject(new SttUnavailableError(`Whisper ne démarre pas : ${error.message}`)); });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve(stdout);
          else reject(new SttUnavailableError(`Whisper a échoué (code ${code}). ${stderr.split('\n').filter(Boolean).pop() || ''}`.trim()));
        });
      });
      const text = cleanTranscript(output);
      logger.info?.(`[assistant] transcription ${language} : ${text.length} caractères en ${Date.now() - startedAt} ms`);
      return text;
    } finally {
      fs.promises.unlink(input).catch(() => {});
    }
  }

  return { transcribe, available };
}

function createTranscribeHandler({ getStt, logger = console }) {
  const recentCalls = new Map();
  const PER_MINUTE = 12;

  return async function transcribeRoute(req, res) {
    const now = Date.now();
    const calls = (recentCalls.get(req.userId) || []).filter((time) => now - time < 60000);
    if (calls.length >= PER_MINUTE) return res.status(429).json({ error: 'Trop de messages vocaux. Patientez une minute.' });
    calls.push(now);
    recentCalls.set(req.userId, calls);

    try {
      const text = await getStt().transcribe(req.body, req.query.lang);
      if (!text) return res.status(422).json({ error: 'Je n’ai rien compris. Réessayez en parlant plus près du micro.' });
      return res.json({ text });
    } catch (error) {
      if (error instanceof SttUnavailableError) {
        logger.warn?.(`[assistant] transcription indisponible : ${error.message}`);
        return res.status(503).json({ error: error.message });
      }
      if (/WAV|trop long/.test(error.message)) return res.status(400).json({ error: error.message });
      throw error;
    }
  };
}

module.exports = { createSttService, createTranscribeHandler, cleanTranscript, audioContextFor, SttUnavailableError, MAX_AUDIO_BYTES };
