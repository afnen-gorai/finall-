// Voix de l'assistant : reconnaissance (micro) et synthèse (lecture) via les API du navigateur.
// Chrome et Edge les fournissent ; ailleurs, les boutons vocaux sont masqués.
// Attention : la reconnaissance de Chrome / Edge envoie l'audio aux serveurs de Google / Microsoft.

const Recognition = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

export const canListen = Boolean(Recognition);
export const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

// Langues proposées pour dicter : la derja parlée est transcrite en lettres arabes (ar-TN).
export const LISTEN_LANGUAGES = [
  { code: 'fr-FR', label: 'Français' },
  { code: 'ar-TN', label: 'Derja / عربي' },
];

export function startListening({ lang, onText, onEnd, onError }) {
  const recognition = new Recognition();
  recognition.lang = lang;
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.maxAlternatives = 1;
  let finalText = '';
  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const { transcript } = event.results[i][0];
      if (event.results[i].isFinal) finalText += transcript;
      else interim += transcript;
    }
    onText((finalText + interim).trim());
  };
  recognition.onerror = (event) => {
    const messages = {
      'not-allowed': 'Micro refusé : autorisez le micro pour ce site dans le navigateur.',
      'no-speech': 'Je n’ai rien entendu. Réessayez en parlant près du micro.',
      network: 'La reconnaissance vocale a besoin d’internet.',
      'language-not-supported': 'Cette langue n’est pas reconnue par ce navigateur.',
    };
    if (event.error !== 'aborted') onError(messages[event.error] || `Reconnaissance vocale impossible (${event.error}).`);
  };
  recognition.onend = () => onEnd(finalText.trim());
  recognition.start();
  return () => recognition.abort();
}

export const canRecord = typeof window !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && 'MediaRecorder' in window;

// Encode un AudioBuffer mono en WAV PCM 16 bits.
function encodeWav(buffer) {
  const samples = buffer.getChannelData(0);
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const write = (offset, text) => { for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i)); };
  write(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); write(8, 'WAVE');
  write(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, buffer.sampleRate, true); view.setUint32(28, buffer.sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  write(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }
  return new Blob([view], { type: 'audio/wav' });
}

// Convertit l'enregistrement du navigateur (webm/ogg) en WAV 16 kHz mono, le format de Whisper.
async function toWav16k(blob) {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    return encodeWav(await offline.startRendering());
  } finally {
    context.close();
  }
}

// Enregistre au micro et s'arrête seul après ~1,5 s de silence (ou 30 s maximum).
// onAudio reçoit le WAV 16 kHz ; renvoie une fonction d'arrêt manuel.
export async function startRecording({ onAudio, onLevel, onError }) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (_error) {
    onError('Micro refusé ou introuvable : autorisez le micro pour ce site (icône à gauche de l’adresse) et vérifiez qu’un micro est branché.');
    onAudio(null);
    return () => {};
  }
  const recorder = new MediaRecorder(stream);
  const chunks = [];
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const startedAt = Date.now();
  let spoke = false;
  let lastVoice = Date.now();
  let timer = null;
  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    if (recorder.state !== 'inactive') recorder.stop();
  };

  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  recorder.onstop = async () => {
    stream.getTracks().forEach((track) => track.stop());
    context.close();
    if (!spoke) { onError('Je n’ai rien entendu : le micro ne capte pas de son. Vérifiez le micro choisi par le navigateur (icône à gauche de l’adresse) et parlez plus près.'); onAudio(null); return; }
    try {
      onAudio(await toWav16k(new Blob(chunks, { type: recorder.mimeType })));
    } catch (_error) {
      onError('Enregistrement illisible. Réessayez.');
      onAudio(null);
    }
  };

  // Seuil de voix calibré sur le bruit ambiant des 300 premières ms : un micro faible est entendu,
  // et une pièce bruyante n'empêche pas l'arrêt automatique.
  let noiseFloor = null;
  const calibration = [];
  timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
    onLevel?.(Math.min(1, rms * 10));
    const elapsed = Date.now() - startedAt;
    if (noiseFloor === null) {
      calibration.push(rms);
      if (elapsed >= 300) noiseFloor = Math.min(...calibration);
      return;
    }
    const threshold = Math.max(0.006, noiseFloor * 3);
    if (rms > threshold) { spoke = true; lastVoice = Date.now(); }
    const silentFor = Date.now() - lastVoice;
    if ((spoke && silentFor > 1500) || elapsed > 30000 || (!spoke && elapsed > 10000)) stop();
  }, 100);

  recorder.start();
  return stop;
}

// Texte lisible à voix haute : sans citations [1], puces ni symboles de mise en forme.
export const speakableText = (text) => String(text)
  .replace(/\[\d{1,2}\]/g, '')
  .replace(/[*_#>`]/g, '')
  .replace(/^\s*[-•]\s*/gm, '')
  .replace(/\s+/g, ' ')
  .trim();

const voicesReady = () => new Promise((resolve) => {
  const voices = window.speechSynthesis.getVoices();
  if (voices.length) return resolve(voices);
  const done = () => resolve(window.speechSynthesis.getVoices());
  window.speechSynthesis.addEventListener('voiceschanged', done, { once: true });
  setTimeout(done, 1500);
});

// Voix préférée : tunisienne, puis toute voix arabe ; française pour le français. Les voix « Natural » / « Online » d'abord.
function pickVoice(voices, lang) {
  const quality = (voice) => (/natural|online|neural/i.test(voice.name) ? 0 : 1);
  const candidates = lang === 'ar'
    ? [...voices.filter((v) => /^ar-TN/i.test(v.lang)).sort((a, b) => quality(a) - quality(b)),
      ...voices.filter((v) => /^ar/i.test(v.lang)).sort((a, b) => quality(a) - quality(b))]
    : [...voices.filter((v) => /^fr-FR/i.test(v.lang)).sort((a, b) => quality(a) - quality(b)),
      ...voices.filter((v) => /^fr/i.test(v.lang))];
  return candidates[0] || null;
}

// Que lire, et avec quelle voix, selon la langue de la réponse.
// La derja en lettres latines (« 3 », « 7 », « 9 ») n'est lisible par aucune voix : on lit la version française.
export function speechFor(message) {
  if (message.language === 'derja') return { text: message.answerFr || message.content, lang: 'fr', note: 'lu en français' };
  if (message.language === 'ar' || message.language === 'derja_ar') return { text: message.content, lang: 'ar' };
  if (/[؀-ۿ]/.test(message.content)) return { text: message.content, lang: 'ar' };
  return { text: message.content, lang: 'fr' };
}

let currentAudio = null;

// Lecture d'un audio produit par le serveur (voix Piper locale).
async function playServerSpeech(fetchSpeech, text, lang, { onEnd, onError }) {
  try {
    const blob = await fetchSpeech(speakableText(text), lang);
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    currentAudio = audio;
    const finish = () => { URL.revokeObjectURL(url); if (currentAudio === audio) currentAudio = null; onEnd?.(); };
    audio.onended = finish;
    audio.onerror = () => { onError?.('Lecture audio impossible.'); finish(); };
    audio.onpause = () => { if (!audio.ended) finish(); };
    await audio.play();
  } catch (error) {
    onError?.(error.message || 'Voix du serveur indisponible.');
    onEnd?.();
  }
}

// fetchSpeech (optionnel) : demande l'audio au backend quand le navigateur n'a pas la voix voulue.
export async function speak({ text, lang }, { onEnd, onError, fetchSpeech } = {}) {
  stopSpeaking();
  const voices = await voicesReady();
  const voice = pickVoice(voices, lang);
  if (!voice && lang === 'ar' && fetchSpeech) {
    await playServerSpeech(fetchSpeech, text, lang, { onEnd, onError });
    return;
  }
  if (!voice) {
    onError?.(lang === 'ar'
      ? 'Aucune voix arabe disponible : utilisez Microsoft Edge, ou installez la voix arabe du serveur (README, section Voix).'
      : 'Aucune voix française disponible dans ce navigateur.');
    onEnd?.();
    return;
  }
  const utterance = new SpeechSynthesisUtterance(speakableText(text));
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = lang === 'ar' ? 0.95 : 1;
  utterance.onend = () => onEnd?.();
  utterance.onerror = (event) => { if (event.error !== 'interrupted' && event.error !== 'canceled') onError?.('Lecture vocale impossible.'); onEnd?.(); };
  window.speechSynthesis.speak(utterance);
}

export const stopSpeaking = () => {
  if (currentAudio) { const audio = currentAudio; currentAudio = null; audio.pause(); }
  if (canSpeak) window.speechSynthesis.cancel();
};
