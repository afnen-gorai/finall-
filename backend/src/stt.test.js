const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createSttService, createTranscribeHandler, cleanTranscript, audioContextFor } = require('./stt');

const silent = { info() {}, warn() {} };

const fakeRes = () => {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
};

// WAV minimal valide (en-tête RIFF/WAVE + silence).
const wav = () => {
  const buffer = Buffer.alloc(2044);
  buffer.write('RIFF', 0, 'ascii');
  buffer.write('WAVE', 8, 'ascii');
  return buffer;
};

// Faux whisper-cli : imprime le texte voulu sur stdout et mémorise les arguments.
const fakeWhisper = (calls, stdout) => (_bin, args) => {
  calls.push(args);
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  setImmediate(() => { child.stdout.emit('data', stdout); child.emit('close', 0); });
  return child;
};

const tempInstall = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arboun-stt-test-'));
  const binaryPath = path.join(dir, 'whisper-cli.exe');
  const modelPath = path.join(dir, 'model.bin');
  fs.writeFileSync(binaryPath, '');
  fs.writeFileSync(modelPath, '');
  return { binaryPath, modelPath };
};

test('la transcription est nettoyée des marqueurs de Whisper', () => {
  assert.equal(cleanTranscript(' [BLANK_AUDIO]\n قدّاش باش نربح (musique) من الكوموند؟ \n'), 'قدّاش باش نربح من الكوموند؟');
});

test('le contexte audio suit la durée du message', () => {
  assert.equal(audioContextFor(Buffer.alloc(44 + 32000 * 3)), 384, '3 s : minimum');
  assert.equal(audioContextFor(Buffer.alloc(44 + 32000 * 12)), 664, '12 s');
  assert.equal(audioContextFor(Buffer.alloc(44 + 32000 * 60)), 1500, '60 s : plafond de 30 s par fenêtre');
});

test('Whisper est appelé en arabe (recherche rapide), et en français sur demande', async () => {
  const calls = [];
  const stt = createSttService({ ...tempInstall(), spawnImpl: fakeWhisper(calls, ' قدّاش باش نربح؟\n'), logger: silent });
  assert.equal(await stt.transcribe(wav(), 'ar'), 'قدّاش باش نربح؟');
  assert.equal(calls[0][calls[0].indexOf('-l') + 1], 'ar');
  assert.equal(calls[0][calls[0].indexOf('-bs') + 1], '1');
  assert.ok(!calls[0].includes('--prompt'));
  assert.ok(!calls[0].includes('-ac'), 'contexte audio complet par défaut : plus fiable sur une vraie voix');
  await stt.transcribe(wav(), 'fr');
  assert.equal(calls[1][calls[1].indexOf('-l') + 1], 'fr');
});

test('POST /api/assistant/transcribe : texte, audio invalide, outil absent, rien compris', async () => {
  const install = tempInstall();
  const handler = (stdout, options = install) => createTranscribeHandler({
    getStt: () => createSttService({ ...options, spawnImpl: fakeWhisper([], stdout), logger: silent }),
    logger: silent,
  });

  const ok = fakeRes();
  await handler('wa9tech nekhou flous')({ userId: 1, body: wav(), query: { lang: 'ar' } }, ok);
  assert.deepEqual(ok.body, { text: 'wa9tech nekhou flous' });

  const invalid = fakeRes();
  await handler('x')({ userId: 2, body: Buffer.from('pas un wav'), query: {} }, invalid);
  assert.equal(invalid.statusCode, 400);

  const missing = fakeRes();
  await handler('x', { binaryPath: 'absent.exe', modelPath: 'absent.bin' })({ userId: 3, body: wav(), query: {} }, missing);
  assert.equal(missing.statusCode, 503);

  const empty = fakeRes();
  await handler('[BLANK_AUDIO]')({ userId: 4, body: wav(), query: {} }, empty);
  assert.equal(empty.statusCode, 422);
});
