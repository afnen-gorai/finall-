// Règles pures de la voix (sans navigateur) : choix de la voix, affichage du bouton « Écouter »,
// erreurs de micro qui le masquent. Testées par voiceRules.test.mjs (node --test).

// Une voix par langue de question. Dans chaque groupe, les voix « Natural » / « Online » d'abord.
// - derja : tunisienne (ar-TN), puis maghrébine (ar-DZ, ar-MA, ar-LY), puis saoudienne, puis toute voix arabe ;
// - arabe : saoudienne (ar-SA, arabe standard), puis toute voix arabe ;
// - français : fr-FR, puis tout français.
export const VOICE_PRIORITY = {
  derja: [/^ar[-_]TN/i, /^ar[-_](DZ|MA|LY)/i, /^ar[-_]SA/i, /^ar/i],
  ar: [/^ar[-_]SA/i, /^ar/i],
  fr: [/^fr[-_]FR/i, /^fr/i],
};

export function pickVoice(voices, kind) {
  const quality = (voice) => (/natural|online|neural/i.test(voice.name) ? 0 : 1);
  const byQuality = (list) => [...list].sort((a, b) => quality(a) - quality(b));
  const seen = new Set();
  const candidates = (VOICE_PRIORITY[kind] || VOICE_PRIORITY.fr)
    .flatMap((pattern) => byQuality((voices || []).filter((voice) => pattern.test(voice.lang || ''))))
    .filter((voice) => !seen.has(voice) && seen.add(voice));
  return candidates[0] || null;
}

const hasVoice = (voices, kind) => Boolean(pickVoice(voices, kind));

// Le bouton « Écouter » n'apparaît que si la réponse peut réellement être lue :
// - arabe / derja : une voix du navigateur dont la langue commence par « ar », ou la voix arabe du serveur ;
// - derja en lettres latines : idem (elle est réécrite en lettres arabes), sinon une voix française (version française) ;
// - français : une voix française.
export function canReadAloud({ language, content = '', voices = [], serverArabic = false }) {
  const arabicReadable = hasVoice(voices, 'ar') || serverArabic;
  if (language === 'derja') return arabicReadable || hasVoice(voices, 'fr');
  if (language === 'derja_ar' || language === 'ar' || /[؀-ۿ]/.test(content)) return arabicReadable;
  return hasVoice(voices, 'fr');
}

// Erreurs de micro définitives (refus, absence de micro, contexte non sécurisé) : on masque le bouton
// au lieu d'afficher une erreur bloquante. Les autres (« rien entendu », réseau) sont passagères.
const PERMANENT_MIC_ERRORS = new Set([
  'not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported',
  'NotAllowedError', 'NotFoundError', 'SecurityError', 'NotReadableError', 'unsupported',
]);
export const isPermanentMicError = (code) => PERMANENT_MIC_ERRORS.has(code);
