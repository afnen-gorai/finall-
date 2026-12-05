import test from 'node:test';
import assert from 'node:assert/strict';
import { canReadAloud, isPermanentMicError, pickVoice } from './voiceRules.mjs';

const voice = (name, lang) => ({ name, lang });
const edge = [
  voice('Microsoft Hedi Online (Natural) - Arabic (Tunisia)', 'ar-TN'),
  voice('Microsoft Hamed Online (Natural) - Arabic (Saudi Arabia)', 'ar-SA'),
  voice('Microsoft Denise Online (Natural) - French (France)', 'fr-FR'),
];
const chromeWindowsFr = [voice('Microsoft Hortense - French (France)', 'fr-FR'), voice('Google français', 'fr-FR')];

test('la voix suit la langue : derja → ar-TN, arabe → ar-SA, français → fr-FR', () => {
  assert.equal(pickVoice(edge, 'derja').lang, 'ar-TN');
  assert.equal(pickVoice(edge, 'ar').lang, 'ar-SA');
  assert.equal(pickVoice(edge, 'fr').lang, 'fr-FR');
  assert.equal(pickVoice([voice('X', 'ar-SA')], 'derja').lang, 'ar-SA', 'derja sans voix tunisienne : repli ar-SA');
  assert.equal(pickVoice(chromeWindowsFr, 'derja'), null);
});

test('« Écouter » n’apparaît que si une voix peut lire la réponse', () => {
  // Navigateur avec voix arabe : affiché pour l'arabe et la derja.
  assert.equal(canReadAloud({ language: 'derja_ar', content: 'العربون', voices: edge }), true);
  // Sans voix « ar » dans le navigateur ni voix du serveur : pas de bouton pour une réponse arabe.
  assert.equal(canReadAloud({ language: 'derja_ar', content: 'العربون', voices: chromeWindowsFr }), false);
  assert.equal(canReadAloud({ language: 'ar', content: 'نعم', voices: [] }), false);
  // … sauf si la voix arabe locale du serveur (Piper) est installée.
  assert.equal(canReadAloud({ language: 'derja_ar', content: 'العربون', voices: chromeWindowsFr, serverArabic: true }), true);
  // Derja latine : lue en derja si une voix arabe existe, sinon en français.
  assert.equal(canReadAloud({ language: 'derja', content: 'el arboun', voices: chromeWindowsFr }), true);
  assert.equal(canReadAloud({ language: 'derja', content: 'el arboun', voices: [] }), false);
  // Français.
  assert.equal(canReadAloud({ language: 'fr', content: 'Bonjour', voices: chromeWindowsFr }), true);
  assert.equal(canReadAloud({ language: 'fr', content: 'Bonjour', voices: [] }), false);
});

test('micro refusé ou absent : erreur définitive (bouton masqué), « rien entendu » : passagère', () => {
  for (const code of ['not-allowed', 'NotAllowedError', 'NotFoundError', 'audio-capture', 'unsupported']) {
    assert.equal(isPermanentMicError(code), true, code);
  }
  for (const code of ['no-speech', 'network', 'aborted', 'silence']) {
    assert.equal(isPermanentMicError(code), false, code);
  }
});
